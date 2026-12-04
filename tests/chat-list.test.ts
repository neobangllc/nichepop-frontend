import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import {
  changeListFirst,
  chatListKey,
  chatListQueryOptions,
  forgetChatLists,
  readChatListCache,
  removeFromList,
  renameInList,
  summariesFromPage,
  writeChatListCache,
  type ChatSummary,
} from "../lib/data/chat-list";
import { CHAT_LIST_KEY } from "../lib/storageKeys";

class MemoryStorage {
  readonly data = new Map<string, string>();
  getItem(key: string) {
    return this.data.has(key) ? this.data.get(key)! : null;
  }
  setItem(key: string, value: string) {
    this.data.set(key, value);
  }
  removeItem(key: string) {
    this.data.delete(key);
  }
}

const A = "user-a";
const B = "user-b";
const listA: ChatSummary[] = [
  { id: "c1", title: "Pet beds", updatedAt: 2 },
  { id: "c2", title: "Desk lamps", updatedAt: 1 },
];
const fresh: ChatSummary[] = [{ id: "c3", title: "Yoga mats", updatedAt: 3 }, ...listA];

const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

test("a reload shows the account's last list at once, then the fresh one", async () => {
  const store = new MemoryStorage();
  writeChatListCache(store, A, listA, 1000);
  const client = newClient();
  const server = deferred<ChatSummary[]>();
  let calls = 0;
  const observer = new QueryObserver(client, chatListQueryOptions(A, () => store, () => {
    calls++;
    return server.promise;
  }));
  const seen: (ChatSummary[] | undefined)[] = [];
  const unsubscribe = observer.subscribe((result) => seen.push(result.data));

  // Cache hit: the kept list, before the API has answered, and the API is asked anyway.
  assert.deepEqual(observer.getCurrentResult().data, listA);
  assert.equal(observer.getCurrentResult().isPending, false);
  assert.equal(calls, 1);

  server.resolve(fresh);
  await server.promise;
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(observer.getCurrentResult().data, fresh);
  assert.deepEqual(seen.at(-1), fresh);
  unsubscribe();
  client.clear();
});

test("another account's or a signed-out reader never gets the kept list", () => {
  const store = new MemoryStorage();
  writeChatListCache(store, A, listA);

  // Signed out: nothing is read, and A's copy stays for A.
  assert.equal(readChatListCache(store, ""), undefined);
  assert.ok(store.getItem(CHAT_LIST_KEY));
  const signedOut = new QueryObserver(newClient(), chatListQueryOptions("", () => store, async () => fresh));
  assert.equal(signedOut.getCurrentResult().data, undefined);

  // B: nothing from A, and A's copy is gone.
  const client = newClient();
  const observer = new QueryObserver(client, chatListQueryOptions(B, () => store, () => new Promise<ChatSummary[]>(() => undefined)));
  assert.equal(observer.getCurrentResult().data, undefined);
  assert.equal(observer.getCurrentResult().isPending, true);
  assert.equal(store.getItem(CHAT_LIST_KEY), null);
  client.clear();
});

test("a broken copy is dropped", () => {
  const store = new MemoryStorage();
  store.setItem(CHAT_LIST_KEY, "{not json");
  assert.equal(readChatListCache(store, A), undefined);
  assert.equal(store.getItem(CHAT_LIST_KEY), null);
  store.setItem(CHAT_LIST_KEY, JSON.stringify({ owner: A, savedAt: 1, items: [{ id: 7 }] }));
  assert.equal(readChatListCache(store, A), undefined);
  assert.equal(store.getItem(CHAT_LIST_KEY), null);
});

test("switching accounts or signing out forgets the lists in memory and in the browser", () => {
  const store = new MemoryStorage();
  const client = newClient();
  client.setQueryData(chatListKey(A), listA);
  client.setQueryData(chatListKey(B), fresh);
  writeChatListCache(store, A, listA);

  // B signed in: A's list goes, B's stays.
  forgetChatLists(client, store, B);
  assert.equal(client.getQueryData(chatListKey(A)), undefined);
  assert.deepEqual(client.getQueryData(chatListKey(B)), fresh);
  assert.equal(store.getItem(CHAT_LIST_KEY), null);

  // The current account's own copy is kept.
  writeChatListCache(store, B, fresh);
  forgetChatLists(client, store, B);
  assert.ok(store.getItem(CHAT_LIST_KEY));

  // Signed out: everything goes.
  forgetChatLists(client, store, "");
  assert.equal(client.getQueryData(chatListKey(B)), undefined);
  assert.equal(store.getItem(CHAT_LIST_KEY), null);
});

test("a rename shows at once and goes back when the server refuses", async () => {
  const client = newClient();
  client.setQueryData(chatListKey(A), listA);
  const server = deferred<void>();
  const renaming = changeListFirst(client, A, (list) => renameInList(list, "c1", "Cat beds"), () => server.promise);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(client.getQueryData<ChatSummary[]>(chatListKey(A))?.[0].title, "Cat beds");

  server.reject(new Error("500"));
  await assert.rejects(renaming, /500/);
  assert.deepEqual(client.getQueryData(chatListKey(A)), listA);
  client.clear();
});

test("a rename the server accepts stays", async () => {
  const client = newClient();
  client.setQueryData(chatListKey(A), listA);
  await changeListFirst(client, A, (list) => renameInList(list, "c1", "Cat beds"), async () => undefined);
  assert.equal(client.getQueryData<ChatSummary[]>(chatListKey(A))?.[0].title, "Cat beds");
  client.clear();
});

test("a failed rollback does not undo a later change", async () => {
  const client = newClient();
  client.setQueryData(chatListKey(A), listA);
  const first = deferred<void>();
  const renaming = changeListFirst(client, A, (list) => renameInList(list, "c1", "One"), () => first.promise);
  await new Promise((resolve) => setTimeout(resolve, 0));
  await changeListFirst(client, A, (list) => renameInList(list, "c1", "Two"), async () => undefined);
  first.reject(new Error("refused"));
  await assert.rejects(renaming);
  assert.equal(client.getQueryData<ChatSummary[]>(chatListKey(A))?.[0].title, "Two");
  client.clear();
});

test("a delete leaves the list at once and comes back when the server refuses", async () => {
  const client = newClient();
  client.setQueryData(chatListKey(A), listA);
  const server = deferred<void>();
  const removing = changeListFirst(client, A, (list) => removeFromList(list, "c2"), () => server.promise);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(client.getQueryData<ChatSummary[]>(chatListKey(A))?.map((c) => c.id), ["c1"]);

  server.reject(new Error("BUSY"));
  await assert.rejects(removing, /BUSY/);
  assert.deepEqual(client.getQueryData(chatListKey(A)), listA);
  client.clear();
});

test("the API's conversations become list entries", () => {
  assert.deepEqual(summariesFromPage([{ id: "x", title: "", updated_at: "2026-12-04T00:00:00Z" }]), [
    { id: "x", title: undefined, updatedAt: Date.parse("2026-12-04T00:00:00Z") },
  ]);
  assert.deepEqual(summariesFromPage(null), []);
});

test("signing out, signing in as another account, or the session running out drops the kept list (lib/auth.ts)", () => {
  const values = new Map<string, string>();
  const g = globalThis as unknown as { window?: unknown };
  const had = "window" in g;
  const before = g.window;
  g.window = {
    localStorage: { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => void values.set(k, v), removeItem: (k: string) => void values.delete(k) },
    dispatchEvent: () => true,
  };
  try {
    delete require.cache[require.resolve("../lib/auth")];
    const auth = require("../lib/auth") as typeof import("../lib/auth");
    const session = (id: string, ms = 3_600_000) => ({ token: `t-${id}`, expires_at: new Date(Date.now() + ms).toISOString(), user: { id, email: `${id}@example.com` } });
    const keep = (owner: string) => values.set(CHAT_LIST_KEY, JSON.stringify({ owner, savedAt: 1, items: listA }));

    auth.writeSession(session("a"));
    keep("a");
    auth.writeSession(session("a"));
    assert.ok(values.has(CHAT_LIST_KEY), "the same account keeps it");
    auth.writeSession(session("b"));
    assert.ok(!values.has(CHAT_LIST_KEY), "another account drops it");
    keep("b");
    auth.writeSession(null);
    assert.ok(!values.has(CHAT_LIST_KEY), "signing out drops it");
    values.set("go-modules.quickstart-nextjs.session", JSON.stringify(session("c", -1000)));
    keep("c");
    assert.equal(auth.readSession(), null);
    assert.ok(!values.has(CHAT_LIST_KEY), "an expired session drops it");
  } finally {
    if (had) g.window = before;
    else delete g.window;
  }
});
