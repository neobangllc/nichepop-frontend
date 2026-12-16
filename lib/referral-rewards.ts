/**
 * The referral rewards as the backend gives them (internal/bootstrap/host_hooks.go): 200 points each when
 * the friend signs up and 200 each on their first paid subscription. Change with the backend.
 */
export const REFERRAL_REWARD = { signup: { you: 200, friend: 200 }, payment: { you: 200, friend: 200 } }

/**
 * Set in this tab when a sign-up starts on the invite page, so the page knows a new account came from it
 * (Google sign-in leaves and comes back to /invite, lib/oauth-flow.ts). Kept for a while only: a sign-up
 * given up and done later elsewhere is not welcomed as the invitation's.
 */
export const INVITE_SIGNUP_KEY = "nichepop.invite-signup"
const INVITE_SIGNUP_MS = 30 * 60 * 1000

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">

export function markInviteSignup(storage: Store | null, now = Date.now()): void {
  try {
    storage?.setItem(INVITE_SIGNUP_KEY, String(now))
  } catch {
    // Storage blocked: an email sign-up still stays on the page and is seen there.
  }
}

/** Whether a sign-up started on the invite page in this tab lately; reading it forgets it. */
export function takeInviteSignup(storage: Store | null, now = Date.now()): boolean {
  try {
    const at = Number(storage?.getItem(INVITE_SIGNUP_KEY) ?? NaN)
    storage?.removeItem(INVITE_SIGNUP_KEY)
    return Number.isFinite(at) && at <= now && now - at < INVITE_SIGNUP_MS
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
