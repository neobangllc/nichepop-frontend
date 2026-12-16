import type { AnyReport, ReportAction, ReportSnapshot } from '../api/report-list'
import { reportActions } from '../api/report-list'
import type { RadarReport } from '../types'
import { followUpOf, queuePlace, startMayHaveHappened, type ChatMessage, type RunError } from './chat'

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
  /** The start's answer was lost before the backend named the report: it may exist. Read the conversation again. */
  | { kind: 'lost' }
  /** The backend says a status this page does not know (old data): shown as is, with a link to it; it blocks nothing. */
  | { kind: 'unknown' }
  /** A saved card the conversation sent without the report's state: being read (blocks nothing). */
  | { kind: 'loading' }
  /** The report could not be read (and nothing read before says what it is): read it again. */
  | { kind: 'unreadable' }
  | {
      kind: 'report'
      status: 'generating' | 'ready' | 'failed' | 'canceled'
      /** Waiting for a slot: its place, 1 starts next. */
      queuePosition?: number
      actions: ReportAction[]
      /** Its latest run, once the report has been read by id. */
      runId?: string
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
    // Stopped before the backend named it (demo builds, whose cards stop their run).
    if (message.status === 'canceled') return { kind: 'refused', error: { code: 'canceled' } }
    if (message.status === 'done' && message.report) return { kind: 'report', status: 'ready', actions: [], body: message.report }
    if (message.status === 'failed' && !startMayHaveHappened(message.error, message.runId)) return { kind: 'refused', error: message.error! }
    return { kind: 'lost' }
  }
  const read = live.data && live.data.kind !== 'daily' ? live.data.oneOff : undefined
  const snapshot: ReportSnapshot | undefined = read ?? message.snapshot
  if (snapshot && !isStatus(snapshot.status)) return { kind: 'unknown' }
  if (!snapshot) {
    // Nothing read yet. A run this page follows is the report being written; a report delivered on
    // this page (report.completed) is shown as it came until it is read.
    if (message.status === 'running') return { kind: 'report', status: 'generating', actions: [], ...(message.queuePosition ? { queuePosition: message.queuePosition } : {}) }
    if (live.error) return { kind: 'unreadable' }
    if (message.report) return { kind: 'report', status: 'ready', actions: [], body: message.report }
    return { kind: 'loading' }
  }
  const status = snapshot.status as Status // checked above
  const actions = reportActions(snapshot)
  const run = read?.run_id ? { runId: read.run_id } : {}
  if (status === 'generating') {
    // The place in the queue: the report's, else the run's while this page follows it.
    const queuePosition = queuePlace(snapshot.queue_position) ?? (message.status === 'running' ? message.queuePosition : undefined)
    return { kind: 'report', status, actions, ...run, ...(queuePosition ? { queuePosition } : {}) }
  }
  if (status === 'failed') return { kind: 'report', status, actions, ...run, failureCode: snapshot.failure_code || 'generic' }
  if (status === 'canceled') return { kind: 'report', status, actions, ...run }
  const body = read?.report ?? message.report
  return { kind: 'report', status, actions, ...run, ...(body ? { body } : live.error ? { bodyError: true } : {}) }
}

/**
 * The 「下一步建议」 drawn under a report card: its report's latest follow-ups, once the report is
 * written. None while it is written (or written again), once it failed, was stopped or deleted.
 */
export function followUpUnder(messages: readonly ChatMessage[], card: ReportMessage, view: CardView | undefined) {
  return view?.kind === 'report' && view.status === 'ready' ? followUpOf(messages, card.reportId) : undefined
}

/** The view is a report being written or waiting for a slot, or about to be. */
export const isGenerating = (view: CardView) => view.kind === 'starting' || (view.kind === 'report' && view.status === 'generating')

/** Whether the reader can take an offer: it has no report yet (as the backend says), and is not being taken now. */
export const offerOpen = (offer: Extract<ChatMessage, { type: 'offer' }>) => !offer.reportId && !offer.starting

/**
 * What keeps the conversation from taking a question now: a reply being written (one reply at a time;
 * the backend answers 409 BUSY to a second). A report being written does not (step two of the
 * skeleton): it runs on its own, and the conversation goes on beside it.
 */
export function askBlockedBy(messages: readonly ChatMessage[]): 'reply' | null {
  return messages.some((m) => m.role === 'ai' && m.type === 'text' && m.status === 'running') ? 'reply' : null
}

/**
 * The run of a report being written that this page can read, once the report has been read by id
 * (the snapshot read with the conversation does not name it, and the card's own run may be an earlier
 * one: the report was generated again elsewhere). Nothing until then.
 */
export function currentRunId(_message: ReportMessage, live: LiveReport): string | undefined {
  const read = live.data && live.data.kind !== 'daily' ? live.data.oneOff : undefined
  return read?.run_id || undefined
}

/** GET /reports/:id said the report is ready but brought no body: the card counts it as a failed read. */
export class ReportBodyMissing extends Error {
  constructor(id: string) {
    super(`report ${id} is ready but came without its body`)
    this.name = 'ReportBodyMissing'
  }
}

/** A report read that says ready but carries no body to show. */
export const missingBody = (read: AnyReport | null) => Boolean(read && read.kind !== 'daily' && read.oneOff.status === 'ready' && !read.oneOff.report)

/**
 * An offer whose report was deleted (task #52, owner 2026-12-16): as if none was made from it. The
 * backend unlinks them (the offer's report_id goes); until the conversation is read again, the report's
 * card here says it is gone. The offer shows its saved draft, to change and generate again.
 */
export function offerReopened(offer: Extract<ChatMessage, { type: 'offer' }>, messages: readonly ChatMessage[], views: ReadonlyMap<string, CardView>): boolean {
  if (!offer.reportId || offer.starting) return false
  return messages.some((m) => m.role === 'report' && m.reportId === offer.reportId && views.get(m.id)?.kind === 'deleted')
}
