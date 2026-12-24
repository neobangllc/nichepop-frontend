import { ApiError } from '../api'
import { errorCode, refusedWhileGenerating } from '../api/client'
import { charCount } from '../composer-keys'
import type { Locale } from '../i18n'

/**
 * A new report from the Reports page (frontend #55): the reader describes what they want to see in one
 * box, and `POST /reports` writes it (2026-12-12: no kind to pick; the backend decides how to write it,
 * and says why when it cannot tell who to analyse). Ask AI is the other way in.
 */

/** Only these two kinds are made now; keyword and idea reports made before can still be opened. */
export type NewReportKind = 'product' | 'market'
export const NEW_REPORT_KINDS: NewReportKind[] = ['product', 'market']

export const isNewReportKind = (kind: unknown): kind is NewReportKind => kind === 'product' || kind === 'market'

/**
 * The longest description `POST /reports` takes, in characters (backend `maxReportDescription`, Unicode
 * code points); longer is refused with a plain 400. The box says so before sending (2026-12-15: it used
 * to cut pasted text at 250 without a word, and refuse over 200).
 */
export const DESCRIPTION_MAX = 2000

export interface NewReportRequest {
  /** What the reader wants to see, as they wrote it (2026-12-12): the backend works out who to analyse and how. */
  description: string
  /** Sending the same id again returns the first request's report: nothing is written or charged twice. */
  request_id: string
  locale?: Locale
  /**
   * 「是，生成」 to the backend's question (2026-12-14, rule 12): the `kind` and `subject` it named with
   * 409 `CONFIRM_SUBJECT`, sent back as they came (with its `description`). The report is then written on
   * them, without reading the description again.
   */
  kind?: string
  subject?: string
  /** 「是，生成」: what the backend's question said it would be compared with (rule 14), sent back as it came. */
  compare_with?: string[]
  /**
   * An answer to the backend's 「没找到…的网站」 question (409 `ASK_SITE`, rule 14), only on a request an
   * older page kept to send again. Since task #46 D the dialog sends the changed description alone.
   */
  earlier?: string
  asked?: string
}

/** What 「是，生成」 sends back: the backend's own `kind`, `subject` and `description` (rule 12). */
export interface ConfirmedSubject {
  kind?: string
  subject?: string
  description?: string
  /** Who it is compared with, as the question says (rule 14); [] or absent when no one. */
  compare_with?: string[]
}

/**
 * A site the backend offers when the name does not match one (owner 2026-12-24: 「ins」, 「notoin」, 「ig」):
 * 400 `SUBJECT_UNCLEAR` with `data.candidates`. Picking one puts its `domain` in the box; nothing is sent.
 */
export interface SubjectCandidate {
  name: string
  domain: string
}

/** The usable candidates in a 400's `data.candidates`: a domain is needed; the name falls back to it; each domain once. */
export function readCandidates(raw: unknown): SubjectCandidate[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: SubjectCandidate[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const { name, domain } = item as { name?: unknown; domain?: unknown }
    const site = typeof domain === 'string' ? domain.trim() : ''
    if (!site || seen.has(site.toLowerCase())) continue
    seen.add(site.toLowerCase())
    const label = typeof name === 'string' ? name.trim() : ''
    out.push({ name: label || site, domain: site })
  }
  return out
}

/** How a candidate reads on its button: 「Instagram · instagram.com」, or the domain alone when the name adds nothing. */
export const candidateLabel = (candidate: SubjectCandidate) =>
  candidate.name.toLowerCase() === candidate.domain.toLowerCase() ? candidate.domain : `${candidate.name} · ${candidate.domain}`

/**
 * What is left of a refusal once the reader changes the description: what was said about that
 * description (its reason, its candidates, a question about it) goes; anything else stays.
 */
export const failureAfterEdit = (failure: NewReportError | null): NewReportError | null =>
  failure?.code === 'INVALID' || failure?.code === 'CONFIRM_SUBJECT' || failure?.code === 'ASK_SITE' ? null : failure

/** Why a new report did not start. */
export type NewReportError =
  /**
   * 400: the backend cannot tell who to analyse (or the text is empty / too long). `message`: its reason,
   * written for the reader (`data.message`), shown as it is; absent, the page's own words.
   */
  | { code: 'INVALID'; message?: string; candidates?: SubjectCandidate[] }
  /** 402: `need` points, `balance` left. */
  | { code: 'INSUFFICIENT_CREDITS'; need?: number; balance?: number }
  /** 409: a reply or a report of this account is still being written. */
  | { code: 'BUSY'; conversationId?: string; runId?: string }
  /** 409 on a retry: the report is neither failed nor stopped any more (another tab retried it, say); it is read again, nothing is shown. */
  | { code: 'REPORT_NOT_FAILED' }
  /**
   * 409 on a retry (step two): another report of the same kind and subject is being written in its
   * conversation (`reportId`); the one retried is left as it was. Generate it again once that one is done.
   */
  | { code: 'REPORT_SUBJECT_GENERATING'; reportId?: string }
  /** No answer within NEW_REPORT_TIMEOUT_MS: it may or may not have started; trying again with the same request id makes it once. */
  | { code: 'TIMEOUT' }
  | { code: 'MODEL_UNAVAILABLE' | 'QUOTA_EXCEEDED' | 'generic' }
  /**
   * 409 (2026-12-14, rule 12): who to analyse was worked out, not written by the reader (a product's
   * website, a kind of product named by the AI, one taken from earlier on): asked first, nothing made or
   * charged. `message`: the question, for the reader («是要分析 Notion（notion.com）吗？»); `confirmed`: the
   * `kind`, `subject` and `description` to send back with 「是，生成」; `options`: the two choices' words
   * (「是，生成」「换一个」); `askWho`: what to ask after 「换一个」 (「分析谁」).
   */
  | { code: 'CONFIRM_SUBJECT'; message?: string; confirmed: ConfirmedSubject; options?: [string, string]; askWho?: string }
  /**
   * 409 (2026-12-15, rule 14): a product the AI does not know, whose site it could not find. Nothing
   * made or charged; the backend asks for its website or what it does (`message`, shown in red under the
   * description, task #46 D). The reader adds it to the description and sends the whole of it again.
   */
  | { code: 'ASK_SITE'; message?: string; product?: string; description?: string }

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

/** A retry or a stop refused with 404: the report is gone (deleted in another tab, say). */
export const reportGone = (error: unknown) => error instanceof ApiError && error.status === 404

export function newReportError(error: unknown): NewReportError {
  if (error instanceof NewReportTimeout) return { code: 'TIMEOUT' }
  const code = errorCode(error)
  const data = error instanceof ApiError ? (error.data as { need?: number; balance?: number; conversation_id?: string; run_id?: string; report_id?: string } | null) : null
  if (code === 'INSUFFICIENT_CREDITS') return { code, need: data?.need, balance: data?.balance }
  if (code === 'REPORT_SUBJECT_GENERATING') return { code, reportId: data?.report_id || undefined }
  if (code === 'BUSY') return { code, conversationId: data?.conversation_id || undefined, runId: data?.run_id || undefined }
  if (code === 'MODEL_UNAVAILABLE' || code === 'QUOTA_EXCEEDED' || code === 'REPORT_NOT_FAILED') return { code }
  if (code === 'CONFIRM_SUBJECT') {
    const asked = (error instanceof ApiError ? error.data : null) as Record<string, unknown> | null
    const text = (key: string) => (typeof asked?.[key] === 'string' && (asked[key] as string).trim() ? (asked[key] as string).trim() : undefined)
    const message = text('message')
    const askWho = text('ask_who')
    const confirmed: ConfirmedSubject = {}
    for (const key of ['kind', 'subject', 'description'] as const) {
      const value = text(key)
      if (value) confirmed[key] = value
    }
    const compare = Array.isArray(asked?.compare_with) ? asked.compare_with.filter((c): c is string => typeof c === 'string' && c.trim() !== '').map((c) => c.trim()) : []
    if (compare.length) confirmed.compare_with = compare
    const raw = Array.isArray(asked?.options) ? asked.options.filter((o): o is string => typeof o === 'string' && o.trim() !== '').map((o) => o.trim()) : []
    const options: [string, string] | undefined = raw.length === 2 ? [raw[0], raw[1]] : undefined
    return { code, ...(message ? { message } : {}), confirmed, ...(options ? { options } : {}), ...(askWho ? { askWho } : {}) }
  }
  if (code === 'ASK_SITE') {
    const asked = (error instanceof ApiError ? error.data : null) as Record<string, unknown> | null
    const text = (key: string) => (typeof asked?.[key] === 'string' && (asked[key] as string).trim() ? (asked[key] as string).trim() : undefined)
    const message = text('message'), product = text('product'), description = text('description')
    return { code, ...(message ? { message } : {}), ...(product ? { product } : {}), ...(description ? { description } : {}) }
  }
  // A description the backend cannot use: a 400, with its reason for the reader when it gives one.
  if (error instanceof ApiError && error.status === 400) {
    const data = error.data as { message?: unknown; candidates?: unknown } | null
    const message = data?.message
    const candidates = readCandidates(data?.candidates)
    return {
      code: 'INVALID',
      ...(typeof message === 'string' && message.trim() ? { message: message.trim() } : {}),
      ...(candidates.length ? { candidates } : {}),
    }
  }
  return { code: 'generic' }
}

/** What can be checked before sending: something typed, and not too long. The backend checks the rest. */
export function subjectProblem(subject: string): 'empty' | 'long' | null {
  const text = subject.trim()
  if (!text) return 'empty'
  if (charCount(text) > DESCRIPTION_MAX) return 'long'
  return null
}

export function newRequestId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `req-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

/**
 * The price of a report from GET /pricing: the flat report price; else the highest top of the kinds'
 * estimates (the kind is the backend's to pick now, so the most it might cost).
 */
export function reportPrice(pricing: { report_analysis?: number; estimates?: Partial<Record<string, [number, number]>> } | null | undefined): number | null {
  if (typeof pricing?.report_analysis === 'number') return pricing.report_analysis
  const tops = NEW_REPORT_KINDS.map((kind) => pricing?.estimates?.[kind]?.[1]).filter((n): n is number => typeof n === 'number')
  return tops.length ? Math.max(...tops) : null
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

// A request sent again that the backend wants confirmed first made nothing: refused too (the reader starts it again from the dialog).
const REFUSALS = new Set(['INVALID', 'INSUFFICIENT_CREDITS', 'BUSY', 'QUOTA_EXCEEDED', 'MODEL_UNAVAILABLE', 'CONFIRM_SUBJECT', 'ASK_SITE'])

export function resendOutcome(error: unknown): ResendOutcome {
  const reason = newReportError(error)
  return REFUSALS.has(reason.code) ? { kind: 'refused', error: reason } : { kind: 'unsure' }
}

/**
 * Whether the list now has the report a request (sent at `sentAt`) made: a report (not a monitor's run)
 * made since, whose saved description is this one. The backend picks the subject, so a row that does
 * not bring its description is taken by when it was made alone.
 */
export function listedSince(rows: { kind: string; subject?: string; description?: string; created_at: string }[], request: { description: string }, sentAt: number): boolean {
  const wanted = request.description.trim()
  return rows.some((row) => row.kind !== 'daily' && Date.parse(row.created_at) >= sentAt - 60_000 && (typeof row.description !== 'string' || row.description.trim() === wanted))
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
    const value = JSON.parse(raw) as Partial<PendingRequest> & { kind?: unknown; subject?: unknown; compare_with?: unknown; earlier?: unknown; asked?: unknown }
    // One kept by the page before 2026-12-12 has a kind and a subject: its subject is its description.
    const description = typeof value.description === 'string' ? value.description : isNewReportKind(value.kind) && typeof value.subject === 'string' ? value.subject : undefined
    if (description === undefined || typeof value.request_id !== 'string' || typeof value.sent_at !== 'number' || typeof value.user_id !== 'string' || !value.user_id) {
      storage?.removeItem(key)
      return null
    }
    if (value.user_id !== userId || now - value.sent_at > PENDING_TTL_MS) {
      storage?.removeItem(key)
      return null
    }
    // Sent with 「是，生成」 (rule 12): what was confirmed goes again with it, so the resend is not asked about again.
    const confirmed = typeof value.description === 'string' && typeof value.kind === 'string' && typeof value.subject === 'string' && value.subject ? { kind: value.kind, subject: value.subject } : {}
    // And what it compared with, or the question it answered (rule 14): the resend is the same request.
    const compare = Array.isArray(value.compare_with) && value.compare_with.every((c) => typeof c === 'string') ? { compare_with: value.compare_with as string[] } : {}
    const answered = typeof value.earlier === 'string' && typeof value.asked === 'string' ? { earlier: value.earlier, asked: value.asked } : {}
    return { description, request_id: value.request_id, sent_at: value.sent_at, user_id: value.user_id, ...(value.locale ? { locale: value.locale } : {}), ...confirmed, ...compare, ...answered }
  } catch {
    return null
  }
}

/* ---------- Generating a failed or stopped report again ---------- */

/**
 * Generates a failed or stopped report again, in place (`POST /reports/:id/retry`): the same report,
 * its id and address unchanged. Nothing else is ever made or deleted: whatever is refused leaves the
 * report as it was. Rejects with NewReportTimeout when the backend has not answered in time.
 */
export function retryInPlace<T>(id: string, requestId: string, retry: (id: string, requestId: string) => Promise<T>, timeoutMs?: number): Promise<T> {
  return withTimeout(retry(id, requestId), timeoutMs)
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
