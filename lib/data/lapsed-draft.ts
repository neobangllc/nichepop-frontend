/**
 * The unsent question in the Ask AI box while the session has expired (hooks/use-account.tsx `lapsed`),
 * or while a guest is asked to sign in (their fourth question, 2026-12-15).
 * Signing in with Google leaves the page and comes back to it, so the box would come back empty: the
 * question waits in this tab's sessionStorage, with the page it was typed on, and goes back in the box
 * when the same account is signed in on that page again (never under another account). An email sign-in
 * stays on the page and keeps the box.
 */

export const LAPSED_DRAFT_KEY = 'nichepop.lapsed-draft'
/** Kept by a guest, not an account: any account signing in gets it back (a lapsed account not known is "", for nobody). */
export const GUEST_DRAFT = '*guest'

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

/** Keeps `draft` typed on `where` by the account `user` whose session expired; an empty draft forgets it. */
export function keepLapsedDraft(storage: Store | null, where: string, draft: string, user = ''): void {
  if (!storage) return
  try {
    if (draft.trim()) storage.setItem(LAPSED_DRAFT_KEY, JSON.stringify({ where, draft, user }))
    else storage.removeItem(LAPSED_DRAFT_KEY)
  } catch {
    // Storage blocked or full: the box still has it while the page is open.
  }
}

/**
 * The question kept for `where` and the account `user`, once ("" when none, or it was typed on another
 * page or by another account). One a guest typed (kept as GUEST_DRAFT, 2026-12-15) goes to whichever
 * account signs in: a guest signing in keeps the box (boxOwnerChanged).
 */
export function takeLapsedDraft(storage: Store | null, where: string, user: string): string {
  if (!storage) return ''
  try {
    const raw = storage.getItem(LAPSED_DRAFT_KEY)
    if (raw === null) return ''
    storage.removeItem(LAPSED_DRAFT_KEY)
    const kept = JSON.parse(raw) as { where?: unknown; draft?: unknown; user?: unknown }
    return kept.where === where && (kept.user === user || kept.user === GUEST_DRAFT) && Boolean(user) && typeof kept.draft === 'string' ? kept.draft : ''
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

/**
 * The text in the Ask AI box belongs to an account (the signed-in one, or the one whose session expired;
 * "" for a guest). Whether moving from `before` to `after` takes the box from its account, so the box and
 * any kept question are cleared: another account taking over, or the account signing out (`after` is ""
 * and the session did not just expire, `lapsed`). A guest signing in, the same account signing in again,
 * or the session expiring keeps it.
 */
export function boxOwnerChanged(before: string, after: string, lapsed = false): boolean {
  if (!before || before === after) return false
  return Boolean(after) || !lapsed
}
