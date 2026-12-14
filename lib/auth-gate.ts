/**
 * The action a signed-out reader asked for while the sign-in dialog is open (hooks/use-auth-gate.tsx).
 *
 * The dialog closes itself right after an in-page sign-in (components/LoginDialog.tsx calls onSignedIn,
 * then onClose), before the page has re-rendered as signed in. Closing it then must keep the action, so
 * it runs once the page sees the account; closing it without signing in drops it. (Before 2026-12-14 the
 * close dropped it either way: "登录后运行这次分析" then ran nothing.)
 */
export class GatedAction {
  private action: (() => void) | null = null
  private signedIn = false
  private owner = ""

  /**
   * Holds the action until the reader signs in. A later one replaces it. `owner`: the account whose
   * session expired, when it did (hooks/use-account.tsx `lapsedUser`); another account signing in does
   * not get the action.
   */
  hold(action: () => void, owner = ""): void {
    this.action = action
    this.signedIn = false
    this.owner = owner
  }

  /** The dialog signed the reader in: the action waits for the page to see the account. */
  signIn(): void {
    this.signedIn = true
  }

  /** The dialog closed: without a sign-in, the action is dropped. */
  close(): void {
    if (!this.signedIn) this.action = null
  }

  /**
   * The page sees the account `user`: the action to run, once (null when there is none, or it was
   * asked for under another account whose session expired: dropped).
   */
  take(user = ""): (() => void) | null {
    const action = this.owner && this.owner !== user ? null : this.action
    this.action = null
    this.signedIn = false
    this.owner = ""
    return action
  }

  get waiting(): boolean {
    return this.action !== null
  }
}
