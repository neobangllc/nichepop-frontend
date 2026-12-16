/**
 * The referral rewards as the backend gives them (internal/bootstrap/host_hooks.go): 200 points each when
 * the friend signs up and 200 each on their first paid subscription. Change with the backend.
 */
export const REFERRAL_REWARD = { signup: { you: 200, friend: 200 }, payment: { you: 200, friend: 200 } }

/** Set in this tab when a sign-up starts on the invite page, so the page knows a new account came from it (Google sign-in leaves and comes back). */
export const INVITE_SIGNUP_KEY = "nichepop.invite-signup"

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">

export function markInviteSignup(storage: Store | null): void {
  try {
    storage?.setItem(INVITE_SIGNUP_KEY, "1")
  } catch {
    // Storage blocked: an email sign-up still stays on the page and is seen there.
  }
}

/** Whether a sign-up started on the invite page in this tab; reading it forgets it. */
export function takeInviteSignup(storage: Store | null): boolean {
  try {
    const marked = storage?.getItem(INVITE_SIGNUP_KEY) === "1"
    storage?.removeItem(INVITE_SIGNUP_KEY)
    return marked
  } catch {
    return false
  }
}

/** The invite link in the inviter's language: a friend opening it reads the page in that language (task #55, item 12). */
export function inviteLinkIn(link: string, locale: "en" | "zh"): string {
  if (!link) return link
  try {
    const url = new URL(link)
    if (locale === "zh") url.searchParams.set("lang", "zh")
    else url.searchParams.delete("lang")
    return url.toString()
  } catch {
    return link
  }
}
