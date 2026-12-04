import { CHAT_LIST_KEY, PENDING_REPORT_KEY } from "./storageKeys";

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
 * What this browser keeps for one account and must not carry over to the next: a report request
 * that was still on its way (lib/data/new-report.ts) and the conversation list (lib/data/chat-list.ts).
 * Cleared on sign-out and when the account changes.
 */
function forgetAccountData(): void {
  window.localStorage.removeItem(PENDING_REPORT_KEY);
  window.localStorage.removeItem(CHAT_LIST_KEY);
}

export function readSession(): AuthSession | null {
  if (!isBrowser()) {
    return null;
  }

  const rawSession = window.localStorage.getItem(SESSION_KEY);
  const session = safeParse<AuthSession>(rawSession);
  if (!session?.token || !session?.expires_at || !session.user?.id) {
    if (rawSession !== null) {
      window.localStorage.removeItem(SESSION_KEY);
      forgetAccountData();
      emit(SESSION_EVENT);
    }
    return null;
  }

  const expiresAt = new Date(session.expires_at);
  if (Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= Date.now()) {
    window.localStorage.removeItem(SESSION_KEY);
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
    window.localStorage.removeItem(SESSION_KEY);
    forgetAccountData();
    emit(SESSION_EVENT);
    return;
  }

  const previous = safeParse<AuthSession>(window.localStorage.getItem(SESSION_KEY));
  if (previous?.user?.id && previous.user.id !== session.user?.id) forgetAccountData();
  window.localStorage.setItem(SESSION_KEY, JSON.stringify(session));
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
