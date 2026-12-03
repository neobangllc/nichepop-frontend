import { ApiError } from '../api'
import { errorCode } from '../api/client'
import { StreamLostError } from '../api/run-stream'
import type { RunError } from './chat'

/** Why a send or a report did not start, or its stream was lost (app/(workspace)/ask). */
export function runError(error: unknown): RunError {
  if (error instanceof StreamLostError) return { code: 'STREAM_LOST' }
  const code = errorCode(error)
  const data = error instanceof ApiError ? (error.data as { need?: number; balance?: number; conversation_id?: string; run_id?: string; conversation_deleted?: boolean } | null) : null
  // The first message of a conversation refused: the backend deleted the conversation with it (#169).
  if (code === 'INSUFFICIENT_CREDITS') return { code, need: data?.need, balance: data?.balance, ...(data?.conversation_deleted === true ? { conversationDeleted: true } : {}) }
  if (code === 'BUSY') return { code, conversationId: data?.conversation_id, runId: data?.run_id }
  return { code: code || 'generic' }
}
