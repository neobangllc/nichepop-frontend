import type { ConversationDetail, Message } from '../api/agent'
import { ApiError } from '../api'
import type { RadarReport } from '../types'
import { messagesFromServer, type ChatMessage } from './chat'

export interface SavedConversation {
  detail: ConversationDetail
  /** The messages as the server sent them (a run still going is read from them). */
  saved: Message[]
  /** The messages as the page shows them, report bodies filled in. */
  messages: ChatMessage[]
}

/**
 * Reads a saved conversation when it is opened: the conversation (its title and a run still going),
 * its messages, and the body of each report in it (one that cannot be read shows as failed, one that
 * was deleted as deleted).
 *
 * `stillSameAccount` is asked after each wait: when the reader signed out or another account signed
 * in meanwhile (another tab, say), what came back belongs to the previous account and is dropped
 * (null), and no more is asked for on its behalf.
 */
export async function loadSavedConversation(
  id: string,
  api: {
    getConversation: (id: string) => Promise<ConversationDetail>
    listMessages: (id: string) => Promise<Message[]>
    getReport: (id: string) => Promise<{ report: RadarReport }>
  },
  stillSameAccount: () => boolean,
): Promise<SavedConversation | null> {
  const [detail, saved] = await Promise.all([api.getConversation(id), api.listMessages(id)])
  if (!stillSameAccount()) return null
  const filled = await Promise.all(
    messagesFromServer(saved).map(async (message) => {
      if (message.role !== 'report' || !message.reportId || message.report) return message
      try {
        return { ...message, report: (await api.getReport(message.reportId)).report }
      } catch (error) {
        // 404: the report was deleted (the Reports page); the card says so.
        if (isNotFound(error)) return { ...message, deleted: true }
        return { ...message, status: 'failed' as const, error: { code: 'generic' } }
      }
    }),
  )
  if (!stillSameAccount()) return null
  return { detail, saved, messages: filled }
}

/**
 * Whether the reader is still the account a conversation was opened for (`token`): the session this
 * browser holds right now (`readToken`, read from storage, which another tab writes before this page
 * hears of it), and anything else the page knows (`also`). Signed out, or another account: no.
 */
export const sameAccountAs = (token: string, readToken: () => string | undefined, also: () => boolean = () => true) => () =>
  Boolean(token) && readToken() === token && also()

const isNotFound = (error: unknown) => error instanceof ApiError && error.status === 404
