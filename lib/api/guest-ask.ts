import { ApiError, apiRequest } from '../api'
import { apiUrl } from '../env'
import type { Locale } from '../i18n'
import { readSse, StreamLostError } from './run-stream'

export type GuestSession = {
  guest_token: string
  conversation_id: string
  remaining: number
  expires_at: string
}

export type GuestTurn = {
  request_id: string
  content: string
  answer: string
  receipt: string
}

export type GuestQuestion = { request_id: string; content: string; locale: Locale }

export class GuestAskError extends Error {
  constructor(readonly code: string, readonly remaining?: number, readonly retryAfterSeconds?: number) {
    super(code)
  }
}

function guestError(code: unknown, remaining?: unknown, retryAfterSeconds?: unknown) {
  return new GuestAskError(
    typeof code === 'string' && code.startsWith('GUEST_') ? code : 'GUEST_FAILED',
    typeof remaining === 'number' ? remaining : undefined,
    typeof retryAfterSeconds === 'number' && retryAfterSeconds > 0 ? retryAfterSeconds : undefined,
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
    throw guestError(data?.error ?? error.message, data?.remaining, data?.retry_after_seconds)
  }
}

export async function askAsGuest(
  session: GuestSession,
  question: GuestQuestion,
  history: GuestTurn[],
  onDelta: (delta: string) => void,
): Promise<{ turn: GuestTurn; remaining: number }> {
  const response = await fetch(apiUrl('/agent/guest/messages'), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${session.guest_token}`,
      Accept: 'text/event-stream',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ ...question, history }),
    cache: 'no-store',
    signal: AbortSignal.timeout(180_000),
  })
  if (!response.ok) {
    const envelope = await response.json().catch(() => null)
    const code = envelope?.data?.error ?? envelope?.msg
    if (typeof code !== 'string' || !code.startsWith('GUEST_')) throw new StreamLostError()
    throw guestError(code, envelope?.data?.remaining, envelope?.data?.retry_after_seconds)
  }
  if (!response.body) throw new StreamLostError()
  try {
    for await (const event of readSse(response.body)) {
      const data = JSON.parse(event.data)
      if (event.event === 'message.delta' && typeof data.delta === 'string') onDelta(data.delta)
      if (event.event === 'run.failed') throw guestError(data.code, data.remaining)
      if (event.event === 'message.completed'
        && data.conversation_id === session.conversation_id
        && data.request_id === question.request_id
        && typeof data.user_content === 'string'
        && typeof data.content === 'string'
        && typeof data.receipt === 'string' && data.receipt
        && typeof data.remaining === 'number') {
        return {
          turn: { request_id: data.request_id, content: data.user_content, answer: data.content, receipt: data.receipt },
          remaining: data.remaining,
        }
      }
    }
  } finally {
    void response.body.cancel().catch(() => undefined)
  }
  throw new StreamLostError()
}

export async function importGuestChat(authToken: string, guestToken: string, history: GuestTurn[]): Promise<string> {
  const result = await apiRequest<{ conversation_id: string }>('/agent/platform/guest-import', {
    method: 'POST',
    authToken,
    json: { guest_token: guestToken, history },
    signal: AbortSignal.timeout(20_000),
  })
  if (typeof result?.conversation_id !== 'string' || !result.conversation_id) throw new StreamLostError()
  return result.conversation_id
}
