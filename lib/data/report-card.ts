import type { AnyReport, ReportAction, ReportSnapshot } from '../api/report-list'
import { reportActions } from '../api/report-list'
import type { RadarReport } from '../types'
import { queuePlace, type ChatMessage, type RunError } from './chat'

/**
 * A report card in a conversation is a window on one report (owner's skeleton, 2026-12-09): it shows
 * the report as the backend has it, the same as its row on the Reports page, and offers the same
 * actions. What it shows comes from, freshest first: the report read by id (GET /reports/:id, polled
 * while it is being written; the same cache entry as its page on the Reports page, so stopping or
 * generating it again there shows here), then the snapshot read with the conversation. The run this
 * page follows only adds the lookups as they happen; it never decides the report's state.
 */

type ReportMessage = Extract<ChatMessage, { role: 'report' }>

export type CardView =
  /** The report was deleted: "This report was deleted". */
  | { kind: 'deleted' }
  /** "Generate" was clicked and the backend has not named the report yet. */
  | { kind: 'starting'; queuePosition?: number }
  /** The start was refused before any report was made (no points, busy…): nothing exists, nothing was charged. */
  | { kind: 'refused'; error: RunError }
  /** The report could not be read (and nothing read before says what it is): read it again. */
  | { kind: 'unreadable' }
  | {
      kind: 'report'
      status: 'generating' | 'ready' | 'failed' | 'canceled'
      /** Waiting for a slot: its place, 1 starts next. */
      queuePosition?: number
      actions: ReportAction[]
      /** `failed` only. */
      failureCode?: string
      /** `ready`: the report, once read. */
      body?: RadarReport
      /** `ready` but its body could not be read (not a 404): read it again, never generate it again. */
      bodyError?: boolean
    }

/** What the card knows of the report read by id: `undefined` not read yet, `null` there is no such report (404). */
export interface LiveReport {
  data: AnyReport | null | undefined
  /** The last read failed (not a 404). */
  error?: boolean
}

const STATUSES = ['generating', 'ready', 'failed', 'canceled'] as const
type Status = (typeof STATUSES)[number]
const isStatus = (value: unknown): value is Status => typeof value === 'string' && (STATUSES as readonly string[]).includes(value)

export function cardView(message: ReportMessage, live: LiveReport = { data: undefined }): CardView {
  if (message.deleted || live.data === null) return { kind: 'deleted' }
  if (!message.reportId) {
    if (message.status === 'running') return { kind: 'starting', ...(message.queuePosition ? { queuePosition: message.queuePosition } : {}) }
    return { kind: 'refused', error: message.error ?? { code: 'generic' } }
  }
  const read = live.data && live.data.kind !== 'daily' ? live.data.oneOff : undefined
  const snapshot: ReportSnapshot | undefined = read ?? message.snapshot
  if (!snapshot || !isStatus(snapshot.status)) {
    // Nothing read yet. A run this page follows is the report being written; a report delivered on
    // this page (report.completed) is shown as it came until it is read.
    if (message.status === 'running') return { kind: 'report', status: 'generating', actions: [], ...(message.queuePosition ? { queuePosition: message.queuePosition } : {}) }
    if (live.error) return { kind: 'unreadable' }
    if (message.report) return { kind: 'report', status: 'ready', actions: [], body: message.report }
    return { kind: 'starting' }
  }
  const status = snapshot.status
  const actions = reportActions(snapshot)
  if (status === 'generating') {
    // The place in the queue: the report's, else the run's while this page follows it.
    const queuePosition = queuePlace(snapshot.queue_position) ?? (message.status === 'running' ? message.queuePosition : undefined)
    return { kind: 'report', status, actions, ...(queuePosition ? { queuePosition } : {}) }
  }
  if (status === 'failed') return { kind: 'report', status, actions, failureCode: snapshot.failure_code || 'generic' }
  if (status === 'canceled') return { kind: 'report', status, actions }
  const body = read?.report ?? message.report
  return { kind: 'report', status, actions, ...(body ? { body } : live.error ? { bodyError: true } : {}) }
}

/** The view is a report being written or waiting for a slot, or about to be. */
export const isGenerating = (view: CardView) => view.kind === 'starting' || (view.kind === 'report' && view.status === 'generating')

/** Whether the reader can take an offer: it has no report yet (as the backend says), and is not being taken now. */
export const offerOpen = (offer: Extract<ChatMessage, { type: 'offer' }>) => !offer.reportId && !offer.starting

/**
 * What keeps the conversation from taking a question now (step one of the skeleton: a conversation
 * whose report is being written cannot be asked anything yet): a reply being written, a report, or
 * nothing.
 */
export function askBlockedBy(messages: readonly ChatMessage[], views: ReadonlyMap<string, CardView>): 'reply' | 'report' | null {
  if (messages.some((m) => m.role === 'ai' && m.type === 'text' && m.status === 'running')) return 'reply'
  for (const m of messages) {
    if (m.role !== 'report') continue
    const view = views.get(m.id) ?? cardView(m)
    if (isGenerating(view)) return 'report'
  }
  return null
}

/** The run id of a report being written, from the report read by id; else the card's own. */
export function currentRunId(message: ReportMessage, live: LiveReport): string | undefined {
  const read = live.data && live.data.kind !== 'daily' ? live.data.oneOff : undefined
  return read?.run_id || message.runId
}
