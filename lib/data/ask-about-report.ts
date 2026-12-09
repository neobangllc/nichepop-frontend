import type { QueryClient } from '@tanstack/react-query'
import { ApiError } from '../api'
import { errorCode } from '../api/client'
import type { ReportRow } from '../api/report-list'
import type { ChatMessage } from './chat'
import { CHAT_LIST_ROOT } from './chat-list'
import { workspaceKeys } from './workspace-cache'
import { DEMO_MODE } from '../demo'

/**
 * A report and the Ask AI conversation it was written in (owner's rule, 2026-12-09): while a report is
 * not done it belongs to its conversation, so deleting the conversation stops and deletes it too
 * (nothing is charged for it); once it is done it stands on its own, and deleting the conversation
 * leaves it. "Ask AI" on a report opens its conversation, or a new one holding the report when that
 * conversation is gone.
 */

/** What "Ask AI" on a report leads to. */
export type AskAboutReport =
  /** Open this conversation (`/ask?c=…`). `created`: the backend may have made it just now, so the chat list is read again. */
  | { kind: 'open'; conversationId: string; created: boolean }
  /** 409 REPORT_NOT_READY: it did not come out (or is not done) and its conversation is gone; it can be generated again. */
  | { kind: 'notReady' }
  /** The backend has no such report (deleted, say in another tab): nothing to open. */
  | { kind: 'gone' }
  /** Anything else: shown as an error. */
  | { kind: 'error'; error: unknown }

/**
 * Asks the backend for the conversation to ask AI about report `report` in (`POST /reports/:id/conversation`).
 * An older backend without that address answers a bare 404 (no JSON envelope, the router's own page):
 * then the report's own `conversation_id` is opened as before (when it has one). A 404 the new
 * backend writes (a JSON envelope: no such report of this reader's) is `gone`.
 */
export async function askAboutReport(
  report: { id: string; conversation_id?: string },
  open: (id: string) => Promise<{ conversation_id: string }>,
): Promise<AskAboutReport> {
  try {
    const { conversation_id } = await open(report.id)
    if (conversation_id) return { kind: 'open', conversationId: conversation_id, created: conversation_id !== report.conversation_id }
    return report.conversation_id ? { kind: 'open', conversationId: report.conversation_id, created: false } : { kind: 'error', error: new Error('no conversation') }
  } catch (error) {
    if (errorCode(error) === 'REPORT_NOT_READY') return { kind: 'notReady' }
    if (error instanceof ApiError && error.status === 404) {
      if (!routeMissing(error)) return { kind: 'gone' }
      if (report.conversation_id) return { kind: 'open', conversationId: report.conversation_id, created: false }
    }
    return { kind: 'error', error }
  }
}

/**
 * A 404 that is the router's own (an older backend without the address): no JSON envelope came back,
 * so lib/api.ts made up the message `http 404` and there is no data. One the backend wrote has an
 * envelope (its own message, maybe `data.code: NOT_FOUND`).
 */
const routeMissing = (error: ApiError) => error.message === 'http 404' && error.data == null && !errorCode(error)

/**
 * Whether a report shows 'Ask AI': always in live builds once it is done (ready or failed); not while it
 * is still being written, when there is nothing to ask about yet. Demo builds unchanged: only rows with
 * a conversation of their own.
 */
export const showsAskAI = (report: { status: string; conversation_id?: string }, demo = DEMO_MODE) =>
  demo ? Boolean(report.conversation_id && report.conversation_id !== 'demo') : report.status !== 'generating'

/** A report still being written or waiting for a slot, by id and/or by its run. */
export interface LiveReport {
  id?: string
  runId?: string
}

/**
 * The reports of conversation `conversationId` still being written or waiting for a slot, as far as
 * this visit knows: report cards still running in its messages (when it was opened), and `generating`
 * rows of the Reports list that name it. Deleting the conversation stops and deletes these.
 */
export function liveReportsOf(conversationId: string, messages: readonly ChatMessage[], rows: readonly ReportRow[]): LiveReport[] {
  const found: LiveReport[] = []
  const add = (r: LiveReport) => {
    const known = found.find((f) => (r.id && f.id === r.id) || (r.runId && f.runId === r.runId))
    if (!known) return void found.push(r)
    known.id ??= r.id
    known.runId ??= r.runId
  }
  for (const m of messages) {
    if (m.role === 'report' && m.status === 'running' && !m.deleted && (m.reportId || m.runId)) add({ id: m.reportId, runId: m.runId })
  }
  for (const row of rows) {
    if (row.kind !== 'daily' && row.status === 'generating' && row.conversation_id === conversationId) add({ id: row.id, runId: row.run_id })
  }
  return found
}

/** Every Reports-list row this visit holds for `owner` (any locale, deduplicated by id). */
export function cachedReportRows(client: QueryClient, owner: string): ReportRow[] {
  if (!owner) return []
  const rows = new Map<string, ReportRow>()
  for (const [, data] of client.getQueriesData<ReportRow[]>({ queryKey: workspaceKeys.reportsAll(owner) })) {
    for (const row of data ?? []) if (!rows.has(row.id)) rows.set(row.id, row)
  }
  return [...rows.values()]
}

/**
 * After conversation `conversationId` was deleted: its reports that were still being written are gone
 * with it (the backend stopped and deleted them, charging nothing). They leave the Reports list at once
 * (no more polling for them), their detail is forgotten, and the list is read again from the server,
 * which settles it either way (an older backend that let them run on lists them again).
 * Returns the reports taken out.
 */
export function dropConversationReports(client: QueryClient, owner: string, conversationId: string, messages: readonly ChatMessage[] = []): LiveReport[] {
  if (!owner) return []
  const live = liveReportsOf(conversationId, messages, cachedReportRows(client, owner))
  const ids = new Set(live.flatMap((r) => (r.id ? [r.id] : [])))
  const runs = new Set(live.flatMap((r) => (r.runId ? [r.runId] : [])))
  const gone = (row: ReportRow) => row.kind !== 'daily' && row.status === 'generating' && (ids.has(row.id) || (row.run_id !== undefined && runs.has(row.run_id)) || row.conversation_id === conversationId)
  // A list read still on its way would bring them back.
  void client.cancelQueries({ queryKey: workspaceKeys.reportsAll(owner) })
  client.setQueriesData<ReportRow[]>({ queryKey: workspaceKeys.reportsAll(owner) }, (rows) => (rows && rows.some(gone) ? rows.filter((row) => !gone(row)) : rows))
  for (const id of ids) {
    void client.cancelQueries({ queryKey: workspaceKeys.reportAnyLocale(owner, id) })
    client.removeQueries({ queryKey: workspaceKeys.reportAnyLocale(owner, id) })
  }
  void client.invalidateQueries({ queryKey: workspaceKeys.reportsAll(owner) })
  return live
}

/**
 * Reads the Ask AI chat list again ("Ask AI" on a report may have shown or made a conversation);
 * resolves once it has been read, or after `waitMs` at most (the read goes on).
 */
export function refreshChatList(client: QueryClient, waitMs = Infinity): Promise<void> {
  const read = client.invalidateQueries({ queryKey: CHAT_LIST_ROOT }).catch(() => undefined)
  if (!Number.isFinite(waitMs)) return read
  return Promise.race([read, new Promise<void>((resolve) => setTimeout(resolve, waitMs))])
}

/**
 * The reports of conversation `conversationId` still being written, read afresh from the latest page of
 * the Reports list (`list`): what this visit holds of that list may be old. Null when it cannot be read,
 * or has not answered after `waitMs`.
 */
export async function readLiveReports(conversationId: string, list: () => Promise<ReportRow[]>, waitMs = Infinity): Promise<LiveReport[] | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const late = new Promise<null>((resolve) => {
      if (Number.isFinite(waitMs)) timer = setTimeout(() => resolve(null), waitMs)
    })
    const rows = await Promise.race([list(), late])
    return rows ? liveReportsOf(conversationId, [], rows) : null
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

/**
 * A report card that was generated again further down the same conversation: it failed, or its record
 * was deleted (retrying a failed report deletes the failed one), and a later card has the same kind and
 * subject. It is not shown, so the conversation does not hold the failed attempt next to the new one.
 */
export function supersededReport(messages: readonly ChatMessage[], message: ChatMessage): boolean {
  if (message.role !== 'report' || !(message.deleted || message.status === 'failed')) return false
  const same = (m: ChatMessage) => m.role === 'report' && m.kind === message.kind && m.subject.trim().toLowerCase() === message.subject.trim().toLowerCase()
  const at = messages.findIndex((m) => m.id === message.id)
  return at >= 0 && messages.slice(at + 1).some(same)
}
