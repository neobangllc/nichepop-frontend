/** The address of an open chat in Ask AI: the sidebar and links point at it, and a reload opens it again. */
export const chatPath = (conversationId: string) => `/ask?c=${encodeURIComponent(conversationId)}`

type HistoryLike = Pick<History, 'replaceState' | 'pushState'>
const browserHistory = (): HistoryLike | undefined => (typeof window === 'undefined' ? undefined : window.history)

/**
 * Writes the chat into the address bar at once, before anything is sent in it (report-rare B-1,
 * 2026-12-12): a reload a moment after sending then opens that chat (its report and reply already on
 * their way) instead of an empty new one, where the reader might send the same thing again.
 *
 * Through the browser's history with no state of its own: the app router (Next 14.1+) takes such a
 * change as its own address at once (useSearchParams follows, nothing is fetched from the server). Not
 * router.replace: that waits for the server, up to seconds on a slow one, the page meanwhile on the new
 * chat's empty screen, and it may land after the reader has gone on to 「新对话」, taking them back
 * (joint run, 2026-12-14).
 */
export function pinChat(conversationId: string, history: Pick<History, 'replaceState'> | undefined = browserHistory()) {
  history?.replaceState(null, '', chatPath(conversationId))
}

/**
 * A link from Ask AI to another of its chats, or to a new one (「新对话」), followed at once (joint run,
 * 2026-12-14): the chat lives in the address only (the page reads it on the client), so the address is
 * changed through the browser's history, as pinChat does, instead of a router navigation that waits for
 * the server. Until that wait was over the page still sent what the reader typed into the chat they had
 * just left. Only a plain click while on Ask AI; anything else (a new tab, another page) is the link's
 * own. True when it was followed here.
 */
export function followChatLink(
  event: { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; defaultPrevented: boolean; preventDefault: () => void },
  href: string,
  pathname: string | null,
  history: Pick<History, 'pushState'> | undefined = browserHistory(),
): boolean {
  if (!history || pathname !== '/ask' || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false
  event.preventDefault()
  history.pushState(null, '', href)
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(CHAT_LINK_EVENT))
  return true
}

/**
 * Fired when a chat link was followed (followChatLink): the reader went to another chat, or to a new
 * one, even when the address did not change (「新对话」 on a new chat). A send still waiting for its new
 * conversation then does not move the page to it.
 */
export const CHAT_LINK_EVENT = 'nichepop:chat-link'
