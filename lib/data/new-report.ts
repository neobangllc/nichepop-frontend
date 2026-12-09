import { ApiError } from '../api'
import { errorCode, isRouteMissing, refusedWhileGenerating } from '../api/client'
import type { Locale } from '../i18n'

/**
 * A new report from the Reports page (frontend #55): the reader knows what they want, picks a kind
 * and names the product or the market, and `POST /reports` writes it (backend docs/agent-reports.md,
 * "一次性报告"). Ask AI is the other way in, for when they are not sure yet.
 */

/** Only these two kinds are made now; keyword and idea reports made before can still be opened. */
export type NewReportKind = 'product' | 'market'
export const NEW_REPORT_KINDS: NewReportKind[] = ['product', 'market']

export const isNewReportKind = (kind: unknown): kind is NewReportKind => kind === 'product' || kind === 'market'

/** The backend refuses a subject longer than this (in characters). */
export const SUBJECT_MAX = 200

export interface NewReportRequest {
  kind: NewReportKind
  subject: string
  /** Sending the same id again returns the first request's report: nothing is written or charged twice. */
  request_id: string
  locale?: Locale
}

/** Why a new report did not start. */
export type NewReportError =
  /** 400: the subject is not a product (a domain or a product name) or is empty / too long. */
  | { code: 'INVALID' }
  /** 402: `need` points, `balance` left. */
  | { code: 'INSUFFICIENT_CREDITS'; need?: number; balance?: number }
  /** 409: a reply or a report of this account is still being written. */
  | { code: 'BUSY'; conversationId?: string; runId?: string }
  /** 409 on a retry: the report is not failed any more (another tab retried it, say); it is read again, nothing is shown. */
  | { code: 'REPORT_NOT_FAILED' }
  /** No answer within NEW_REPORT_TIMEOUT_MS: it may or may not have started; trying again with the same request id makes it once. */
  | { code: 'TIMEOUT' }
  | { code: 'MODEL_UNAVAILABLE' | 'QUOTA_EXCEEDED' | 'generic' }

/** How long "Generate report" waits for `POST /reports` to answer (it answers at once when the report starts). */
export const NEW_REPORT_TIMEOUT_MS = 30_000

export class NewReportTimeout extends Error {
  constructor() {
    super('POST /reports did not answer in time')
    this.name = 'NewReportTimeout'
  }
}

/** Rejects with NewReportTimeout when `promise` has not settled after `ms`; the request itself goes on. */
export function withTimeout<T>(promise: Promise<T>, ms = NEW_REPORT_TIMEOUT_MS): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new NewReportTimeout()), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

/** A retry refused with a 404 the backend wrote: the report is gone (deleted in another tab, say). */
export const retriedReportGone = (error: unknown) => error instanceof ApiError && error.status === 404 && !isRouteMissing(error)

export function newReportError(error: unknown): NewReportError {
  if (error instanceof NewReportTimeout) return { code: 'TIMEOUT' }
  const code = errorCode(error)
  const data = error instanceof ApiError ? (error.data as { need?: number; balance?: number; conversation_id?: string; run_id?: string } | null) : null
  if (code === 'INSUFFICIENT_CREDITS') return { code, need: data?.need, balance: data?.balance }
  if (code === 'BUSY') return { code, conversationId: data?.conversation_id || undefined, runId: data?.run_id || undefined }
  if (code === 'MODEL_UNAVAILABLE' || code === 'QUOTA_EXCEEDED' || code === 'REPORT_NOT_FAILED') return { code }
  // The backend answers a subject it cannot use with a plain 400 and no code.
  if (error instanceof ApiError && error.status === 400) return { code: 'INVALID' }
  return { code: 'generic' }
}

/** What can be checked before sending: something typed, and not too long. The backend checks the rest. */
export function subjectProblem(subject: string): 'empty' | 'long' | null {
  const text = subject.trim()
  if (!text) return 'empty'
  if ([...text].length > SUBJECT_MAX) return 'long'
  return null
}

export function newRequestId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `req-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

/** The price of a report from GET /pricing: the top of the kind's estimate, else the flat report price. */
export function reportPrice(pricing: { report_analysis?: number; estimates?: Partial<Record<string, [number, number]>> } | null | undefined, kind: NewReportKind): number | null {
  const estimate = pricing?.estimates?.[kind]
  if (estimate) return estimate[1]
  return typeof pricing?.report_analysis === 'number' ? pricing.report_analysis : null
}

/** Starting needs the price in the balance; an unknown balance or price does not block (the server checks again). */
export const canAfford = (balance: number | null, price: number | null) => balance === null || price === null || balance >= price

/* ---------- A request sent but not answered yet ---------- */

/**
 * A request is kept from just before it is sent until the reader sees what became of it: only while it
 * is in flight. When the page is reloaded or closed in between, the browser aborts the request; the
 * record is then kept (see keepPending), and the Reports page sends it again once with the same request
 * id: the backend returns the report the first one started (or starts it, if the first never arrived),
 * so nothing is lost or made twice. Any answer the reader sees, an error included, clears it: an error
 * they have seen is theirs to retry (or not), never sent again behind their back. It belongs to the
 * account that sent it (`user_id`): another account never sends it.
 */
export type PendingRequest = NewReportRequest & { sent_at: number; user_id: string }

/* The page is going away (a reload, a closed tab, another site): set on beforeunload / pagehide, before
   the browser aborts what is still in flight; cleared when the page is shown again from the cache. */
let leaving = false
let watching = false

/** Starts noting when the page is going away (once per page; does nothing outside a browser). */
export function watchLeaving() {
  if (watching || typeof window === 'undefined') return
  watching = true
  const away = () => {
    leaving = true
  }
  window.addEventListener('beforeunload', away)
  window.addEventListener('pagehide', away)
  window.addEventListener('pageshow', () => {
    leaving = false
  })
}

export const isLeavingPage = () => leaving

/**
 * Whether a request that ended with `error` stays recorded for the next visit: only when the page was
 * going away and the request got no answer from the server (the browser aborted it, so the reader saw
 * nothing). An answer from the server (an ApiError), a timeout, or a failure while the page stays are
 * all shown to the reader, and the record goes.
 */
export function keepPending(error: unknown, pageLeaving: boolean): boolean {
  return pageLeaving && !(error instanceof ApiError) && !(error instanceof NewReportTimeout)
}

/**
 * What became of a request sent again on the next visit, for the page to say:
 * - `refused`: the backend said no before starting it (no points, busy, not a product, quota, down):
 *   nothing was made or charged, and why.
 * - `unsure`: no clear answer (a timeout, a lost connection, a server error): it may have started, so
 *   the page says to look at the list rather than to make it again.
 */
export type ResendOutcome = { kind: 'refused'; error: NewReportError } | { kind: 'unsure' }

const REFUSALS = new Set(['INVALID', 'INSUFFICIENT_CREDITS', 'BUSY', 'QUOTA_EXCEEDED', 'MODEL_UNAVAILABLE'])

export function resendOutcome(error: unknown): ResendOutcome {
  const reason = newReportError(error)
  return REFUSALS.has(reason.code) ? { kind: 'refused', error: reason } : { kind: 'unsure' }
}

/** Whether the list now has the report a request (sent at `sentAt`) made: same kind and subject, made since. */
export function listedSince(rows: { kind: string; subject?: string; created_at: string }[], request: { kind: string; subject: string }, sentAt: number): boolean {
  // A product subject may come back as its domain (https://www.Raycast.com/ → raycast.com): compare loosely.
  const bare = (text: string) => text.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/+$/, '')
  const wanted = bare(request.subject)
  return rows.some((row) => row.kind === request.kind && Date.parse(row.created_at) >= sentAt - 60_000 && bare(row.subject ?? '') === wanted)
}

/** After this long an unanswered request is dropped rather than sent again. */
export const PENDING_TTL_MS = 10 * 60_000

type KeyStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

function store(): KeyStore | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

export function savePending(key: string, request: NewReportRequest, userId: string, now = Date.now(), storage = store()) {
  try {
    storage?.setItem(key, JSON.stringify({ ...request, sent_at: now, user_id: userId }))
  } catch {
    // Storage can be full or blocked: the request still goes out, only a reload in between loses it.
  }
}

export function clearPending(key: string, requestId: string, storage = store()) {
  try {
    const raw = storage?.getItem(key)
    const pending = raw ? (JSON.parse(raw) as Partial<PendingRequest>) : null
    // Another tab may have sent a newer one since.
    if (!pending || pending.request_id === requestId) storage?.removeItem(key)
  } catch {
    // Nothing to clear.
  }
}

/**
 * The request this account sent that never got its answer, if it is recent enough to send again.
 * One sent by another account is left alone (and dropped): it is never sent with this account.
 */
export function readPending(key: string, userId: string, now = Date.now(), storage = store()): PendingRequest | null {
  try {
    const raw = storage?.getItem(key)
    if (!raw) return null
    const value = JSON.parse(raw) as Partial<PendingRequest>
    if (!isNewReportKind(value.kind) || typeof value.subject !== 'string' || typeof value.request_id !== 'string' || typeof value.sent_at !== 'number' || typeof value.user_id !== 'string' || !value.user_id) {
      storage?.removeItem(key)
      return null
    }
    if (value.user_id !== userId || now - value.sent_at > PENDING_TTL_MS) {
      storage?.removeItem(key)
      return null
    }
    return value as PendingRequest
  } catch {
    return null
  }
}

/* ---------- Retrying a failed report ---------- */

/** Whether a failed report can be retried directly via `POST /reports` (product or market, with a valid subject). */
export function canRetryReport(report: { kind: unknown; subject?: unknown }): report is { kind: NewReportKind; subject: string } {
  return isNewReportKind(report.kind) && typeof report.subject === 'string' && subjectProblem(report.subject) === null
}

/**
 * Retries a failed report. With `retry` (`POST /reports/:id/retry`, 2026-12-09) it is retried in place:
 * the same report, its id unchanged, being written again in its own conversation. An older backend
 * without that address (a bare 404), and demo builds (no `retry`), do what was done before: start a new
 * report with the same kind and subject and, once accepted, silently delete the old failed record (a
 * failed delete never blocks opening the new report). Whatever is refused leaves the failed one as it is.
 */
export async function retryFailedReport<T extends { id: string }>(
  oldId: string,
  request: NewReportRequest,
  deps: {
    retry?: (id: string, requestId: string) => Promise<T>
    create: (request: NewReportRequest) => Promise<T>
    remove: (id: string) => Promise<void>
    timeoutMs?: number
  },
): Promise<T> {
  if (deps.retry) {
    try {
      return await withTimeout(deps.retry(oldId, request.request_id), deps.timeoutMs)
    } catch (error) {
      if (!isRouteMissing(error)) throw error
    }
  }
  const created = await withTimeout(deps.create(request), deps.timeoutMs)
  if (created.id !== oldId) {
    try {
      void Promise.resolve(deps.remove(oldId)).catch(() => undefined)
    } catch {
      // Silent delete failure must never block opening the new report.
    }
  }
  return created
}

/* ---------- Deleting several ---------- */

export interface DeleteOutcome {
  deleted: string[]
  /** The ones not deleted and why: REPORT_GENERATING (an older backend refused one still being written, 409 REPORT_GENERATING or BUSY), NOT_FOUND (already gone) or another error. */
  failed: { id: string; code: string }[]
}

/**
 * Deletes reports one at a time (the backend deletes one per call). One that is already gone counts
 * as deleted; the others that fail are listed, so the page can say which are still there.
 */
export async function deleteEach(ids: string[], remove: (id: string) => Promise<void>): Promise<DeleteOutcome> {
  const outcome: DeleteOutcome = { deleted: [], failed: [] }
  for (const id of ids) {
    try {
      await remove(id)
      outcome.deleted.push(id)
    } catch (error) {
      // Still being written, refused by an older backend (409 REPORT_GENERATING, or BUSY): one code for the page.
      const code = refusedWhileGenerating(error) ? 'REPORT_GENERATING' : errorCode(error) || (error instanceof ApiError && error.status === 404 ? 'NOT_FOUND' : 'generic')
      if (code === 'NOT_FOUND') outcome.deleted.push(id)
      else outcome.failed.push({ id, code })
    }
  }
  return outcome
}
