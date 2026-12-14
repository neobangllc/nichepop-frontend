/**
 * The unsent question in the Ask AI box while the session has expired (hooks/use-account.tsx `lapsed`).
 * Signing in with Google leaves the page and comes back to it, so the box would come back empty: the
 * question waits in this tab's sessionStorage, with the page it was typed on, and goes back in the box
 * when the reader is signed in on that page again. An email sign-in stays on the page and keeps the box.
 */

export const LAPSED_DRAFT_KEY = 'nichepop.lapsed-draft'

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export function keepLapsedDraft(storage: Store | null, where: string, draft: string): void {
  if (!storage) return
  try {
    if (draft.trim()) storage.setItem(LAPSED_DRAFT_KEY, JSON.stringify({ where, draft }))
    else storage.removeItem(LAPSED_DRAFT_KEY)
  } catch {
    // Storage blocked or full: the box still has it while the page is open.
  }
}

/** The question kept for `where`, once ("" when none, or it was typed on another page). */
export function takeLapsedDraft(storage: Store | null, where: string): string {
  if (!storage) return ''
  try {
    const raw = storage.getItem(LAPSED_DRAFT_KEY)
    if (raw === null) return ''
    storage.removeItem(LAPSED_DRAFT_KEY)
    const kept = JSON.parse(raw) as { where?: unknown; draft?: unknown }
    return kept.where === where && typeof kept.draft === 'string' ? kept.draft : ''
  } catch {
    return ''
  }
}

export function tabStorage(): Store | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage
  } catch {
    return null
  }
}
