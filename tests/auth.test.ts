import assert from "node:assert/strict";
import { test } from "node:test";

type Listener = () => void;

class MemoryStorage {
  private readonly data = new Map<string, string>();

  get length() {
    return this.data.size;
  }

  clear() {
    this.data.clear();
  }

  getItem(key: string) {
    return this.data.has(key) ? this.data.get(key)! : null;
  }

  key(index: number) {
    return Array.from(this.data.keys())[index] ?? null;
  }

  removeItem(key: string) {
    this.data.delete(key);
  }

  setItem(key: string, value: string) {
    this.data.set(key, value);
  }
}

function installWindow() {
  const listeners = new Map<string, Set<Listener>>();
  const windowMock = {
    localStorage: new MemoryStorage(),
    addEventListener(name: string, listener: Listener) {
      if (!listeners.has(name)) {
        listeners.set(name, new Set());
      }
      listeners.get(name)!.add(listener);
    },
    removeEventListener(name: string, listener: Listener) {
      listeners.get(name)?.delete(listener);
    },
    dispatchEvent(event: Event) {
      for (const listener of listeners.get(event.type) ?? []) {
        listener();
      }
      return true;
    }
  };

  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: windowMock
  });

  return windowMock;
}

function clearWindow() {
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: undefined
  });
}

function loadAuthModule() {
  const modPath = require.resolve("../lib/auth");
  delete require.cache[modPath];
  return require("../lib/auth") as typeof import("../lib/auth");
}

test("auth helpers are no-ops during SSR", () => {
  clearWindow();
  const auth = loadAuthModule();

  assert.equal(auth.readSession(), null);
  assert.equal(auth.readReferralCode(), "");
  assert.equal(auth.writeReferralCode(" ABC "), "ABC");
});

test("writeSession persists valid sessions and emits a session event", () => {
  const windowMock = installWindow();
  const auth = loadAuthModule();
  let emitted = 0;

  windowMock.addEventListener(auth.SESSION_EVENT, () => {
    emitted += 1;
  });

  const session = {
    token: "jwt-token",
    expires_at: new Date(Date.now() + 60_000).toISOString(),
    user: { id: "user_1", email: "user@example.com" }
  };

  auth.writeSession(session);

  assert.deepEqual(auth.readSession(), session);
  assert.equal(windowMock.localStorage.length, 1);
  assert.equal(emitted, 1);
});

test("readSession clears expired sessions and emits only once", () => {
  const windowMock = installWindow();
  const auth = loadAuthModule();
  let emitted = 0;

  windowMock.addEventListener(auth.SESSION_EVENT, () => {
    emitted += 1;
  });

  auth.writeSession({
    token: "expired",
    expires_at: new Date(Date.now() - 60_000).toISOString(),
    user: { id: "user_2", email: "expired@example.com" }
  });
  emitted = 0;

  assert.equal(auth.readSession(), null);
  assert.equal(windowMock.localStorage.getItem(auth.SESSION_KEY), null);
  assert.equal(emitted, 1);

  assert.equal(auth.readSession(), null);
  assert.equal(emitted, 1);
});

test("clearSessionIfToken does not clear a newer session", () => {
  const windowMock = installWindow();
  const auth = loadAuthModule();
  auth.writeSession({
    token: "new-token",
    expires_at: new Date(Date.now() + 60_000).toISOString(),
    user: { id: "user_3", email: "new@example.com" }
  });

  assert.equal(auth.clearSessionIfToken("old-token"), false);
  assert.equal(auth.readSession()?.token, "new-token");
  assert.equal(auth.clearSessionIfToken("new-token"), true);
  assert.equal(windowMock.localStorage.getItem(auth.SESSION_KEY), null);
});

const liveSession = (token = "jwt", userId = "user_1") => ({
  token,
  expires_at: new Date(Date.now() + 60_000).toISOString(),
  user: { id: userId, email: `${userId}@example.com` }
});

test("a session refused by the API (401) is marked expired; signing out is not", () => {
  installWindow();
  const auth = loadAuthModule();

  auth.writeSession(liveSession("a"));
  assert.equal(auth.clearSessionIfToken("a"), true);
  assert.equal(auth.readSessionExpired(), true);
  // Which account expired: another one signing in gets nothing of it.
  assert.equal(auth.readExpiredUser(), "user_1");

  // Signing in again clears the mark.
  auth.writeSession(liveSession("b"));
  assert.equal(auth.readSessionExpired(), false);

  // Signing out (logout's own clear, then writeSession(null)) never marks it.
  assert.equal(auth.clearSessionIfToken("b", { expired: false }), true);
  assert.equal(auth.readSessionExpired(), false);
  auth.writeSession(liveSession("c"));
  auth.writeSession(null);
  assert.equal(auth.readSessionExpired(), false);
});

test("a session whose time ran out is marked expired", () => {
  const windowMock = installWindow();
  const auth = loadAuthModule();
  auth.writeSession({ ...liveSession(), expires_at: new Date(Date.now() - 1_000).toISOString() });
  assert.equal(auth.readSessionExpired(), false);

  assert.equal(auth.readSession(), null);
  assert.equal(auth.readSessionExpired(), true);
  assert.equal(auth.readExpiredUser(), "user_1");
  assert.equal(windowMock.localStorage.getItem(auth.SESSION_KEY), null);

  // Kept across reloads until the reader signs in or out.
  assert.equal(auth.readSession(), null);
  assert.equal(auth.readSessionExpired(), true);
  auth.writeSession(liveSession("again"));
  assert.equal(auth.readSessionExpired(), false);
});

test("signing out after a 401 leaves no mark (writeSession(null) clears it)", () => {
  installWindow();
  const auth = loadAuthModule();
  auth.writeSession(liveSession("revoked"));
  // apiRequest's own 401 handling clears with the default (expired) before logout() catches it.
  auth.clearSessionIfToken("revoked");
  assert.equal(auth.readSessionExpired(), true);
  auth.writeSession(null);
  assert.equal(auth.readSessionExpired(), false);
});

test("the expired mark is written before the session is removed, so other tabs see it with the removal", () => {
  const windowMock = installWindow();
  const auth = loadAuthModule();
  auth.writeSession(liveSession("a"));
  const order: string[] = [];
  const storage = windowMock.localStorage;
  const setItem = storage.setItem.bind(storage);
  const removeItem = storage.removeItem.bind(storage);
  storage.setItem = (key: string, value: string) => {
    order.push(`set ${key}`);
    setItem(key, value);
  };
  storage.removeItem = (key: string) => {
    order.push(`remove ${key}`);
    removeItem(key);
  };
  auth.clearSessionIfToken("a");
  assert.ok(order.indexOf(`set ${auth.SESSION_EXPIRED_KEY}`) >= 0);
  assert.ok(order.indexOf(`set ${auth.SESSION_EXPIRED_KEY}`) < order.indexOf(`remove ${auth.SESSION_KEY}`));
});

test("expiredBetween: only a signed-in page losing its session to an expiry, not a sign-out or a fresh visit", () => {
  installWindow();
  const auth = loadAuthModule();
  const session = liveSession();
  auth.writeSession(session);
  auth.clearSessionIfToken(session.token);

  assert.equal(auth.expiredBetween(session, null, false), true);
  // Signing out in this tab.
  assert.equal(auth.expiredBetween(session, null, true), false);
  // Opened after the session had already expired: nothing private was on screen, no notice.
  assert.equal(auth.expiredBetween(null, null, false), false);
  // Still (or again) signed in.
  assert.equal(auth.expiredBetween(session, liveSession("new"), false), false);

  // Signed out (another tab's sign-out clears the mark): no notice.
  auth.writeSession(liveSession("x"));
  auth.writeSession(null);
  assert.equal(auth.expiredBetween(session, null, false), false);
});

test("referral helpers trim, persist, clear, and emit", () => {
  const windowMock = installWindow();
  const auth = loadAuthModule();
  let emitted = 0;

  windowMock.addEventListener(auth.REFERRAL_EVENT, () => {
    emitted += 1;
  });

  assert.equal(auth.writeReferralCode(" REF123 "), "REF123");
  assert.equal(auth.readReferralCode(), "REF123");

  auth.clearReferralCode();

  assert.equal(auth.readReferralCode(), "");
  assert.equal(windowMock.localStorage.length, 0);
  assert.equal(emitted, 2);
});
