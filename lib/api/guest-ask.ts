import { ApiError, apiRequest } from '../api'
import { clearSessionIfToken } from '../auth'
import { apiUrl } from '../env'
import type { Locale } from '../i18n'
import type { RunEvent } from './agent'
import { readSse, StreamLostError } from './run-stream'

export type GuestSession = {
  guest_token: string
  conversation_id: string
  remaining: number
  expires_at: string
}

/**
 * A completed guest turn, with its receipt. `payload` (2026-12-15): the reply's steps, sources and notices
 * as a JSON string, kept exactly as the server sent it and sent back exactly so (the receipt signs it);
 * turns from before it have none.
 */
export type GuestTurn = {
  request_id: string
  content: string
  answer: string
  receipt: string
  payload?: string
  /** Sent only: what the reader set on this turn's cards when they clicked one as a guest (not signed by the receipt). */
  card_edits?: GuestCardEdit[]
}

/**
 * A card of a turn as the reader left it when they clicked 「生成报告」「建监控」「更多设置」 as a guest
 * (2026-12-15, agreed with the backend): found by `message_id` when the event had one, else by `index`
 * (its place among the turn's cards of its type, in the order they came). A report card only changes its
 * subject; a monitor card sends the body of POST /reports/monitors (without offer_message_id).
 */
export type GuestCardEdit = {
  type: 'report_offer' | 'monitor_offer'
  index: number
  message_id?: string
  subject?: string
  monitor?: Record<string, unknown>
}

export type GuestQuestion = { request_id: string; content: string; locale: Locale }

/**
 * The site's free questions for today are all used (429, with `retry_after_seconds`; task #46, from the
 * guest joint run): not "too many requests". The name is the backend's, kept here in one place.
 */
export const GUEST_DAILY_LIMIT = 'GUEST_DAILY_LIMIT'

export class GuestAskError extends Error {
  /** `status`: the HTTP status it came with, when it was an HTTP refusal (an import's 403 or 422 is not retried). */
  constructor(readonly code: string, readonly remaining?: number, readonly retryAfterSeconds?: number, readonly status?: number) {
    super(code)
  }
}

function guestError(code: unknown, remaining?: unknown, retryAfterSeconds?: unknown, status?: number) {
  return new GuestAskError(
    typeof code === 'string' && code.startsWith('GUEST_') ? code : 'GUEST_FAILED',
    typeof remaining === 'number' ? remaining : undefined,
    typeof retryAfterSeconds === 'number' && retryAfterSeconds > 0 ? retryAfterSeconds : undefined,
    status,
  )
}

export async function createGuestSession(): Promise<GuestSession> {
  try {
    const session = await apiRequest<GuestSession>('/agent/guest/session', {
      method: 'POST', json: {}, signal: AbortSignal.timeout(15_000),
    })
    if (!session?.guest_token || !session.conversation_id || typeof session.remaining !== 'number') throw new StreamLostError()
    return session
  } catch (error) {
    if (!(error instanceof ApiError)) throw error
    const data = error.data as { error?: unknown; remaining?: unknown; retry_after_seconds?: unknown } | null
    // With its HTTP status: a proxy's 502/503 before the server is tried again (task #104 follow-up, 12-25).
    throw guestError(data?.error ?? error.message, data?.remaining, data?.retry_after_seconds, error.status)
  }
}

/**
 * The events a guest's answer streams as a signed-in reply's do (2026-12-15: the same analyst, the same
 * lookups): its place in the queue, its steps, its sources, its text and the report or monitor cards under it. The page folds them into a reply
 * with applyRunEvent; the stored answer is message.completed's.
 */
const GUEST_RUN_EVENTS = new Set<string>([
  'run.queued', 'run.started', 'tool.started', 'tool.completed', 'run.notice', 'message.delta', 'source.added', 'message.completed',
  'report.offer', 'monitor.offer',
])

/**
 * How long the stream may stay silent before it counts as lost. Not a limit on the answer: the server
 * sends keep-alive comments while it waits in the queue or looks things up, so only a dead connection
 * goes this long without a byte.
 */
export const GUEST_IDLE_MS = 60_000

/**
 * How long the server may take to answer a question at all (its response headers): it says
 * `: connected` at once, so a request still unanswered after this never got through (12-25).
 */
export const GUEST_CONNECT_MS = 15_000

/**
 * The stream's bytes as they come, the watchdog `touch`ed on each (keep-alive comments included). `cut`
 * ends it as lost, even when the connection itself never says so.
 */
function watched(body: ReadableStream<Uint8Array>, touch: () => void) {
  let cut: () => void = () => undefined
  const readable = body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    start(controller) {
      cut = () => controller.error(new StreamLostError())
    },
    transform(chunk, controller) {
      touch()
      controller.enqueue(chunk)
    },
  }))
  return { readable, cut: () => cut() }
}

export async function askAsGuest(
  session: GuestSession,
  question: GuestQuestion,
  history: GuestTurn[],
  onEvent: (event: RunEvent) => void,
  idleMs = GUEST_IDLE_MS,
  /** Called once the server has answered this request (its headers, or a GUEST_ refusal): it got through (12-25). */
  onResponse: () => void = () => undefined,
  connectMs = GUEST_CONNECT_MS,
): Promise<{ turn: GuestTurn; remaining: number }> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  let cut = () => undefined as void
  let answered = false
  const lose = () => {
    controller.abort(new StreamLostError())
    cut()
  }
  const touch = () => {
    clearTimeout(timer)
    timer = setTimeout(lose, answered ? idleMs : Math.min(idleMs, connectMs))
  }
  touch()
  // The browser says the network went: lost now, not after a minute of silence (12-25).
  const offline = typeof window !== 'undefined' && typeof window.addEventListener === 'function' ? window : undefined
  offline?.addEventListener('offline', lose)
  try {
    const response = await fetch(apiUrl('/agent/guest/messages'), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${session.guest_token}`,
        Accept: 'text/event-stream',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ...question, history }),
      cache: 'no-store',
      signal: controller.signal,
    })
    if (!response.ok) {
      const envelope = await response.json().catch(() => null)
      const code = envelope?.data?.error ?? envelope?.msg
      // Not the server's own words (a proxy's error page): not taken as having got through.
      if (typeof code !== 'string' || !code.startsWith('GUEST_')) throw new StreamLostError()
      onResponse()
      throw guestError(code, envelope?.data?.remaining, envelope?.data?.retry_after_seconds, response.status)
    }
    answered = true
    onResponse()
    if (!response.body) throw new StreamLostError()
    touch()
    const stream = watched(response.body, touch)
    cut = stream.cut
    const body = stream.readable
    // The answer comes with message.completed; the cards under it after it (as a signed-in reply's), then run.completed.
    let result: { turn: GuestTurn; remaining: number } | undefined
    try {
      for await (const event of readSse(body)) {
        let data: Record<string, unknown>
        try {
          data = JSON.parse(event.data)
        } catch {
          continue
        }
        if (GUEST_RUN_EVENTS.has(event.event)) onEvent({ id: event.id, type: event.event, data } as RunEvent)
        if (event.event === 'run.failed') throw guestError(data.code, data.remaining)
        if (event.event === 'run.completed' && result) return result
        if (event.event === 'message.completed'
          && data.conversation_id === session.conversation_id
          && data.request_id === question.request_id
          && typeof data.user_content === 'string'
          && typeof data.content === 'string'
          && typeof data.receipt === 'string' && data.receipt
          && typeof data.remaining === 'number') {
          const payload = typeof data.payload === 'string' && data.payload ? { payload: data.payload } : {}
          result = {
            turn: { request_id: data.request_id, content: data.user_content, answer: data.content, receipt: data.receipt, ...payload },
            remaining: data.remaining,
          }
        }
      }
    } catch (error) {
      // Lost after the answer and its receipt came: the answer is whole; only a card after it may be missing.
      if (result && !(error instanceof GuestAskError)) return result
      throw error
    } finally {
      void body.cancel().catch(() => undefined)
    }
    if (result) return result
    throw new StreamLostError()
  } catch (error) {
    // Silent too long: the connection is taken as lost (the server keeps the answer for the same request ID).
    if (controller.signal.aborted && !(error instanceof GuestAskError)) throw new StreamLostError()
    throw error
  } finally {
    clearTimeout(timer)
    offline?.removeEventListener('offline', lose)
  }
}

/**
 * Moves the guest conversation into the signed-in account (any account, 2026-12-15): the first account
 * to import it claims it, the same account again gets the same conversation. The guest token's own
 * 401 (GUEST_INVALID: expired) is not the account's session expiring, so the session is kept then.
 */
export async function importGuestChat(authToken: string, guestToken: string, history: GuestTurn[]): Promise<string> {
  try {
    const result = await apiRequest<{ conversation_id: string }>('/agent/platform/guest-import', {
      method: 'POST',
      authToken,
      json: { guest_token: guestToken, history },
      signal: AbortSignal.timeout(20_000),
      keepSessionOn401: true,
    })
    if (typeof result?.conversation_id !== 'string' || !result.conversation_id) throw new StreamLostError()
    return result.conversation_id
  } catch (error) {
    if (!(error instanceof ApiError)) throw error
    const data = error.data as { error?: unknown } | null
    const code = typeof data?.error === 'string' ? data.error : error.message
    if (typeof code === 'string' && code.startsWith('GUEST_')) throw new GuestAskError(code, undefined, undefined, error.status)
    if (error.status === 401 || error.code === 401) clearSessionIfToken(authToken)
    // Refused for good without a guest code: said by its status alone.
    if (error.status === 403 || error.status === 422) throw new GuestAskError('GUEST_IMPORT_REFUSED', undefined, undefined, error.status)
    throw error
  }
}
