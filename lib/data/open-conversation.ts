import type { ConversationDetail, Message } from '../api/agent'
import { messagesFromServer, type ChatMessage } from './chat'

export interface SavedConversation {
  detail: ConversationDetail
  /** The messages as the server sent them (a run still going is read from them). */
  saved: Message[]
  /** The messages as the page shows them. */
  messages: ChatMessage[]
}

/**
 * Reads a saved conversation when it is opened: the conversation (its title and a run still going) and
 * its messages. Each report card comes with the report as it is now (`report` of its message); the
 * card reads the report itself (its body too) by id afterwards (lib/data/report-card.ts), so a report
 * that cannot be read is never taken for a failed one.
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
  },
  stillSameAccount: () => boolean,
): Promise<SavedConversation | null> {
  const [detail, saved] = await Promise.all([api.getConversation(id), api.listMessages(id)])
  if (!stillSameAccount()) return null
  return { detail, saved, messages: messagesFromServer(saved) }
}

/**
 * Whether the reader is still the account a conversation was opened for (`token`): the session this
 * browser holds right now (`readToken`, read from storage, which another tab writes before this page
 * hears of it), and anything else the page knows (`also`). Signed out, or another account: no.
 */
export const sameAccountAs = (token: string, readToken: () => string | undefined, also: () => boolean = () => true) => () =>
  Boolean(token) && readToken() === token && also()

