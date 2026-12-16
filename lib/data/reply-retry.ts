import { ApiError } from '../api'
import { errorCode } from '../api/client'
import { resumeRun, streamMessage, streamRetry, type StreamOptions } from '../api/agent'
import type { AskMode } from './ask-modes'
import { LOST_START_CODES, newRun, type ChatMessage } from './chat'

/**
 * 「再试一次」 under a reply that did not come (task #52, issue 11): the same question again in place,
 * never a second copy of it. What it does depends on how far the first try got:
 *
 * - `resend`: the backend never answered the send (no run named): POST …/messages again with the same
 *   `request_id`. Had it arrived after all, the backend hands back that message and its run, from the
 *   start (one message, charged once; a result already there shows at once).
 * - `resume`: the run was named but its stream was lost: its events are read again from the start.
 * - `rerun`: the run ended failed or stopped: POST …/runs/:runId/retry runs the same question again in
 *   place. Its `request_id` is kept (`retryOf`) until the new run is named or the backend refuses it
 *   outright, so a retry that did arrive is not run twice.
 *
 * A `request_id` refused outright (a 4xx) is not used again: the next click takes a new one.
 */
export type ReplyRetry = { kind: 'resend'; requestId: string } | { kind: 'resume'; runId: string } | { kind: 'rerun'; runId: string; requestId: string }

type Reply = Extract<ChatMessage, { role: 'ai'; type: 'text' }>

export function replyRetry(reply: Reply, fresh: () => string): ReplyRetry | null {
  if (reply.status === 'running' || reply.status === 'done') return null
  const runId = reply.runId
  if (!runId) {
    // A retry of a run sent and not answered (no new run named): the same one again.
    if (reply.retryOf) return { kind: 'rerun', runId: reply.retryOf.runId, requestId: reply.retryOf.requestId }
    return { kind: 'resend', requestId: reply.requestId ?? fresh() }
  }
  // Named but lost on the way (or never told how it ended): it may have gone on; read it.
  if (reply.status === 'failed' && (!reply.error || LOST_START_CODES.includes(reply.error.code))) return { kind: 'resume', runId }
  return { kind: 'rerun', runId, requestId: fresh() }
}

/** The reply as the retry starts: the failure gone, written again from nothing where it was. */
export function restartReply(reply: Reply, plan: ReplyRetry): Reply {
  return {
    id: reply.id,
    role: 'ai',
    type: 'text',
    text: '',
    sources: [],
    ...newRun(),
    // Run again: no run of its own until the new one is named (run.created); the one that failed is
    // not read again meanwhile (a tab shown again reads the reply's run).
    ...(plan.kind === 'resend' ? { requestId: plan.requestId } : plan.kind === 'resume' ? { runId: plan.runId } : {}),
    ...(plan.kind === 'rerun' ? { retryOf: { runId: plan.runId, requestId: plan.requestId } } : {}),
  }
}

/** Refused outright (a 4xx answer): that `request_id` is spent, the next click takes a new one. */
export const refusedOutright = (error: unknown) => error instanceof ApiError && error.status >= 400 && error.status < 500

/** After a refusal of `plan`: the reply forgets the `request_id` that was refused. */
export function forgetRequest(reply: Reply, plan: ReplyRetry): Reply {
  if (plan.kind === 'resend' && reply.requestId === plan.requestId) return { ...reply, requestId: undefined }
  // The run that failed is the reply's again: the next click runs it again with a new id (never a new question).
  if (plan.kind === 'rerun' && reply.retryOf?.requestId === plan.requestId) return { ...reply, retryOf: undefined, runId: reply.runId ?? plan.runId }
  return reply
}

/** 409 RUN_NOT_RETRYABLE names the run the question has now (`data.run_id`): that one is read instead. */
export function currentRunOf(error: unknown): string | undefined {
  if (!(error instanceof ApiError) || error.status !== 409) return undefined
  const data = error.data as { error?: unknown; run_id?: unknown } | null | undefined
  const code = errorCode(error) || (typeof data?.error === 'string' ? data.error : '')
  return code === 'RUN_NOT_RETRYABLE' && typeof data?.run_id === 'string' && data.run_id ? data.run_id : undefined
}

/**
 * How a retry is followed: the stream `plan` opens. `refused`: the backend refused it outright (a 4xx),
 * so its `request_id` is spent (forgetRequest). `moved`: the question has another run now (409
 * RUN_NOT_RETRYABLE: run again in another tab, or this retry arrived after all): that run is read instead.
 */
export function retryStream(
  plan: ReplyRetry,
  question: { conversationId: string; text: string; mode: AskMode },
  on: { refused: () => void; moved: (runId: string) => void },
): (options: StreamOptions) => Promise<void> {
  const refused = (error: unknown): never => {
    if (refusedOutright(error)) on.refused()
    throw error
  }
  return (options) => {
    // From its first event: the reply was emptied to be written again (not from the last one shown before).
    if (plan.kind === 'resume') return resumeRun(plan.runId, options)
    const again = () => streamMessage(question.conversationId, question.text, plan.requestId, options, question.mode)
    if (plan.kind === 'resend') return again().catch(refused)
    return streamRetry(plan.runId, plan.requestId, options, again).catch((error: unknown) => {
      const current = currentRunOf(error)
      if (!current) return refused(error)
      on.moved(current)
      return resumeRun(current, options)
    })
  }
}
