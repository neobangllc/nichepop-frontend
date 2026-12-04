import type { ConversationDetail, Message } from '../api/agent'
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
 * its messages, and the body of each report in it (one that cannot be read shows as failed).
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
      } catch {
        return { ...message, status: 'failed' as const, error: { code: 'generic' } }
      }
    }),
  )
  if (!stillSameAccount()) return null
  return { detail, saved, messages: filled }
}
