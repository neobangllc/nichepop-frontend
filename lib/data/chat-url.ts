/** The address of an open chat in Ask AI: the sidebar and links point at it, and a reload opens it again. */
export const chatPath = (conversationId: string) => `/ask?c=${encodeURIComponent(conversationId)}`

/**
 * Writes the chat into the address bar at once, before anything is sent in it (report-rare B-1,
 * 2026-12-12): a reload a moment after sending then opens that chat (its report and reply already on
 * their way) instead of an empty new one, where the reader might send the same thing again. The
 * router's own replace is a transition and may land too late; the browser's address is changed now.
 * Next's history state is passed back as it is, so the router does not take this as a navigation of
 * its own: the page calls router.replace with the same address right after, which brings the router
 * (and useSearchParams) along.
 */
export function pinChat(conversationId: string, history: Pick<History, 'replaceState' | 'state'> | undefined = typeof window === 'undefined' ? undefined : window.history) {
  history?.replaceState(history.state, '', chatPath(conversationId))
}
