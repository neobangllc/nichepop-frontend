import { ACCOUNT_DATA_KEYS } from "./storageKeys";

export type SessionUser = {
  id: string;
  email: string;
  username?: string;
  avatar?: string;
  role?: string;
  is_new?: boolean;
};

export type AuthSession = {
  token: string;
  expires_at: string;
  user: SessionUser;
};

export const SESSION_KEY = "go-modules.quickstart-nextjs.session";
const REFERRAL_KEY = "go-modules.quickstart-nextjs.referral-code";
export const SESSION_EVENT = "go-modules.quickstart-nextjs.session-change";
/**
 * Set when the session ended without the reader signing out: the API answered 401 to its token, or
 * its `expires_at` passed. Signing in or out clears it. While it is set this browser's reader has an
 * account and is not signed in: the page says "登录已过期，请重新登录" when it happens
 * (hooks/use-account.tsx) and asks them to sign in rather than ask as a guest. Written before the
 * session is removed, so another tab that hears the removal (a storage event) already finds it.
 */
export const SESSION_EXPIRED_KEY = "nichepop.session-expired";
export const REFERRAL_EVENT = "go-modules.quickstart-nextjs.referral-change";

function isBrowser(): boolean {
  return typeof window !== "undefined";
}

function safeParse<T>(raw: string | null): T | null {
  if (!raw) {
    return null;
  }

  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function emit(name: string): void {
  if (!isBrowser()) {
    return;
  }
  window.dispatchEvent(new Event(name));
}

/**
 * What this browser keeps for one account and must not carry over to the next: a pending report
 * request (lib/data/new-report.ts), the conversation list (lib/data/chat-list.ts), and all
 * workspace browser caches (lib/data/workspace-cache.ts). Cleared on sign-out and account change.
 */
function forgetAccountData(): void {
  for (const key of ACCOUNT_DATA_KEYS) {
    try {
      window.localStorage.removeItem(key);
    } catch {
      // Storage blocked or unavailable: continue clearing the rest.
    }
  }
}

export function readSession(): AuthSession | null {
  if (!isBrowser()) {
    return null;
  }

  let rawSession: string | null = null;
  try {
    rawSession = window.localStorage.getItem(SESSION_KEY);
  } catch {
    return null;
  }
  const session = safeParse<AuthSession>(rawSession);
  if (!session?.token || !session?.expires_at || !session.user?.id) {
    if (rawSession !== null) {
      try {
        window.localStorage.removeItem(SESSION_KEY);
      } catch {
        // Storage blocked or unavailable.
      }
      forgetAccountData();
      emit(SESSION_EVENT);
    }
    return null;
  }

  const expiresAt = new Date(session.expires_at);
  if (Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= Date.now()) {
    endSession(true, session.user.id);
    return null;
  }

  return session;
}

export function writeSession(session: AuthSession | null): void {
  if (!isBrowser()) {
    return;
  }

  if (!session) {
    endSession(false);
    return;
  }

  setExpiredMark(false);

  let previous: AuthSession | null = null;
  try {
    previous = safeParse<AuthSession>(window.localStorage.getItem(SESSION_KEY));
  } catch {
    previous = null;
  }
  if (previous?.user?.id && previous.user.id !== session.user?.id) forgetAccountData();
  try {
    window.localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
    // Storage full or blocked.
  }
  emit(SESSION_EVENT);
}

/**
 * Ends the session if it still holds `token`. By default this is the API refusing the token (401):
 * the session expired, and the page says so. Signing out passes `{ expired: false }`.
 */
export function clearSessionIfToken(token: string, { expired = true }: { expired?: boolean } = {}): boolean {
  if (!isBrowser()) {
    return false;
  }

  const session = readSession();
  if (!session || session.token !== token) {
    return false;
  }

  endSession(expired, session.user.id);
  return true;
}

/** The session ended without the reader signing out, and no one has signed in since (SESSION_EXPIRED_KEY). */
export function readSessionExpired(): boolean {
  if (!isBrowser()) {
    return false;
  }
  try {
    return window.localStorage.getItem(SESSION_EXPIRED_KEY) !== null;
  } catch {
    return false;
  }
}

/**
 * The account whose session expired (SESSION_EXPIRED_KEY): "" when none expired, or it is not known.
 * Signing in as another account must not carry anything of this one's over (an unsent question).
 */
export function readExpiredUser(): string {
  if (!isBrowser()) {
    return "";
  }
  try {
    const user = safeParse<{ user?: unknown }>(window.localStorage.getItem(SESSION_EXPIRED_KEY))?.user;
    return typeof user === "string" ? user : "";
  } catch {
    return "";
  }
}

/**
 * Whether a change of session from `previous` to `next` (what the page had, what storage has now) is the
 * session expiring under the reader: they were signed in, now are not, did not sign out themselves
 * (`signingOut`), and the session ended by expiring (SESSION_EXPIRED_KEY). A page opened after its
 * session expired had no `previous`: it just shows the signed-out page.
 */
export function expiredBetween(previous: AuthSession | null, next: AuthSession | null, signingOut: boolean): boolean {
  return Boolean(previous) && !next && !signingOut && readSessionExpired();
}

function setExpiredMark(expired: boolean, userId = ""): void {
  try {
    if (expired) window.localStorage.setItem(SESSION_EXPIRED_KEY, JSON.stringify({ user: userId, at: new Date().toISOString() }));
    else window.localStorage.removeItem(SESSION_EXPIRED_KEY);
  } catch {
    // Storage blocked or unavailable.
  }
}

/** Removes the session and what this browser kept for its account; `expired` when the reader did not sign out. */
function endSession(expired: boolean, userId = ""): void {
  // The mark goes first: a tab hearing the session's removal reads it at once.
  setExpiredMark(expired, userId);
  try {
    window.localStorage.removeItem(SESSION_KEY);
  } catch {
    // Storage blocked or unavailable.
  }
  forgetAccountData();
  emit(SESSION_EVENT);
}

export function readReferralCode(): string {
  if (!isBrowser()) {
    return "";
  }

  return (window.localStorage.getItem(REFERRAL_KEY) || "").trim();
}

export function writeReferralCode(code: string): string {
  const normalized = code.trim();
  if (!isBrowser()) {
    return normalized;
  }

  if (!normalized) {
    window.localStorage.removeItem(REFERRAL_KEY);
    emit(REFERRAL_EVENT);
    return "";
  }

  window.localStorage.setItem(REFERRAL_KEY, normalized);
  emit(REFERRAL_EVENT);
  return normalized;
}

export function clearReferralCode(): void {
  if (!isBrowser()) {
    return;
  }
  window.localStorage.removeItem(REFERRAL_KEY);
  emit(REFERRAL_EVENT);
}
