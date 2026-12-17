import { ApiError } from '../api'
import { errorCode, isNetworkError, isSignedOut } from '../api/client'
import { StreamLostError } from '../api/run-stream'
import type { RunError } from './chat'

/**
 * Points of the balance held for the account's other replies and reports still being written or
 * waiting (backend #156): a 402's `balance` is what is left beside them, while the sidebar and
 * GET /usage show the whole balance. 0 when the two agree or either is unknown.
 */
export function heldPoints(available: number | undefined, balance: number | null | undefined): number {
  if (typeof available !== 'number' || typeof balance !== 'number' || !Number.isFinite(available) || !Number.isFinite(balance)) return 0
  return balance > available ? balance - available : 0
}

/** Why a send or a report did not start, or its stream was lost (app/(workspace)/ask). */
export function runError(error: unknown): RunError {
  // The backend's own words stay in the console (#190): the page shows the code's plain sentence.
  if (typeof window !== 'undefined') console.warn('[nichepop] run failed', error)
  if (error instanceof StreamLostError) return { code: 'STREAM_LOST' }
  if (isNetworkError(error)) return { code: 'OFFLINE' }
  // Not "出错了": the session expired; the page says so and the question goes back in the box.
  if (isSignedOut(error)) return { code: 'SIGNED_OUT' }
  const code = errorCode(error)
  const data = error instanceof ApiError ? (error.data as { need?: number; balance?: number; conversation_id?: string; run_id?: string; conversation_deleted?: boolean } | null) : null
  // The first message of a conversation refused: the backend deleted the conversation with it (#169).
  if (code === 'INSUFFICIENT_CREDITS') return { code, need: data?.need, balance: data?.balance, ...(data?.conversation_deleted === true ? { conversationDeleted: true } : {}) }
  if (code === 'BUSY') return { code, conversationId: data?.conversation_id, runId: data?.run_id }
  if (code) return { code }
  if (error instanceof ApiError && error.status === 429) return { code: 'RATE_LIMITED' }
  // The backend refuses a question over 20 000 characters with a plain 400 (`content exceeds 20000 characters`).
  if (error instanceof ApiError && error.status === 400 && /exceeds \d+ characters/i.test(error.message)) return { code: 'TOO_LONG' }
  return { code: 'generic' }
}

/**
 * Why a report did not start from its card (POST …/conversations/:id/reports): as runError, and the
 * backend's plain 400 for a subject it cannot use (not a product, empty, too long) is `INVALID`, a
 * refusal shown on the card, never taken for a start whose answer was lost.
 */
export function reportStartError(error: unknown): RunError {
  const problem = runError(error)
  // Any 400 is the subject (as on the Reports page, lib/data/new-report.ts), but a question too long for the box.
  if (error instanceof ApiError && error.status === 400 && problem.code !== 'TOO_LONG') return { code: 'INVALID' }
  return problem
}

/**
 * A conversation's first message refused, and the conversation deleted with it (backend #169: 402 for
 * want of points): nothing was made, so the page stays as it was, the question back in the box (#64).
 */
export function refusedNewChat(error: unknown): boolean {
  return error instanceof ApiError && Boolean((error.data as { conversation_deleted?: unknown } | null)?.conversation_deleted === true)
}
