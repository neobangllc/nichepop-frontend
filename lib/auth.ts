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
    try {
      window.localStorage.removeItem(SESSION_KEY);
    } catch {
      // Storage blocked or unavailable.
    }
    forgetAccountData();
    emit(SESSION_EVENT);
    return null;
  }

  return session;
}

export function writeSession(session: AuthSession | null): void {
  if (!isBrowser()) {
    return;
  }

  if (!session) {
    try {
      window.localStorage.removeItem(SESSION_KEY);
    } catch {
      // Storage blocked or unavailable.
    }
    forgetAccountData();
    emit(SESSION_EVENT);
    return;
  }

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

export function clearSessionIfToken(token: string): boolean {
  if (!isBrowser()) {
    return false;
  }

  const session = readSession();
  if (!session || session.token !== token) {
    return false;
  }

  writeSession(null);
  return true;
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
