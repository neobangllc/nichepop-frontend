import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { ApiError } from "../lib/api";
import { isReplyRunMessage, isRunMessage, newRun, type ChatMessage } from "../lib/data/chat";
import {
  changeListFirst,
  deleteFailureKind,
  deleteWaitsForServer,
  removeAfterServer,
  withoutDeleted,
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
import { getDictionary } from "../lib/i18n";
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
  const renaming = changeListFirst(client, A, "c1", (list) => renameInList(list, "c1", "Cat beds"), () => server.promise);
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
  await changeListFirst(client, A, "c1", (list) => renameInList(list, "c1", "Cat beds"), async () => undefined);
  assert.equal(client.getQueryData<ChatSummary[]>(chatListKey(A))?.[0].title, "Cat beds");
  client.clear();
});

test("a failed rollback does not undo a later change", async () => {
  const client = newClient();
  client.setQueryData(chatListKey(A), listA);
  const first = deferred<void>();
  const renaming = changeListFirst(client, A, "c1", (list) => renameInList(list, "c1", "One"), () => first.promise);
  await new Promise((resolve) => setTimeout(resolve, 0));
  await changeListFirst(client, A, "c1", (list) => renameInList(list, "c1", "Two"), async () => undefined);
  first.reject(new Error("refused"));
  await assert.rejects(renaming);
  assert.equal(client.getQueryData<ChatSummary[]>(chatListKey(A))?.[0].title, "Two");
  client.clear();
});

test("a delete leaves the list at once and comes back when the server refuses", async () => {
  const client = newClient();
  client.setQueryData(chatListKey(A), listA);
  const server = deferred<void>();
  const removing = changeListFirst(client, A, "c2", (list) => removeFromList(list, "c2"), () => server.promise);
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

test("quick renames: an earlier one the server confirms late never puts its name back", async () => {
  const client = newClient();
  client.setQueryData(chatListKey(A), listA);
  const title = () => client.getQueryData<ChatSummary[]>(chatListKey(A))?.[0].title;
  const first = deferred<void>();
  const second = deferred<void>();
  const one = changeListFirst(client, A, "c1", (list) => renameInList(list, "c1", "R3-mid"), () => first.promise);
  await new Promise((resolve) => setTimeout(resolve, 0));
  const two = changeListFirst(client, A, "c1", (list) => renameInList(list, "c1", "R3-final"), () => second.promise);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(title(), "R3-final");
  // Seen at every step: never the earlier name again.
  const seen: (string | undefined)[] = [];
  const unsubscribe = client.getQueryCache().subscribe(() => seen.push(title()));
  first.resolve();
  await one;
  assert.equal(title(), "R3-final");
  second.resolve();
  await two;
  assert.equal(title(), "R3-final");
  assert.ok(!seen.includes("R3-mid"), `seen: ${seen.join(", ")}`);
  unsubscribe();
  client.clear();
});

test("quick renames: the list is read again only once none is waiting for the server", async () => {
  const client = newClient();
  let server = "R3-mid";
  let reads = 0;
  const observer = new QueryObserver(client, { queryKey: chatListKey(A), queryFn: async () => { reads++; return renameInList(listA, "c1", server); }, staleTime: Infinity });
  const unsubscribe = observer.subscribe(() => undefined);
  await new Promise((resolve) => setTimeout(resolve, 0));
  reads = 0;
  const first = deferred<void>();
  const second = deferred<void>();
  const one = changeListFirst(client, A, "c1", (list) => renameInList(list, "c1", "R3-mid"), () => first.promise);
  const two = changeListFirst(client, A, "c1", (list) => renameInList(list, "c1", "R3-final"), () => second.promise);
  await new Promise((resolve) => setTimeout(resolve, 0));
  first.resolve();
  await one;
  await new Promise((resolve) => setTimeout(resolve, 0));
  // The server has not saved the second name yet: reading now would bring "R3-mid" back.
  assert.equal(reads, 0);
  server = "R3-final";
  second.resolve();
  await two;
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(reads, 1);
  assert.equal(client.getQueryData<ChatSummary[]>(chatListKey(A))?.[0].title, "R3-final");
  unsubscribe();
  client.clear();
});

test("deleting the open chat or one still answering waits for the server; others leave at once", () => {
  const run = (status: "running" | "done") => ({ id: `m-${status}`, role: "ai" as const, type: "text" as const, text: "", sources: [], steps: [], notices: [], points: 0, refunded: 0, status });
  const idle = { id: "c1", messages: [{ id: "q", role: "user" as const, text: "hi" }, run("done")] };
  const answering = { id: "c2", messages: [{ id: "q", role: "user" as const, text: "hi" }, run("running")] };
  assert.equal(deleteWaitsForServer(idle, "c1"), true);
  assert.equal(deleteWaitsForServer(idle, "c9"), false);
  assert.equal(deleteWaitsForServer(idle, null), false);
  assert.equal(deleteWaitsForServer(answering, null), true);
});

test("a delete that waits for the server keeps the chat listed until it answers, and keeps it when refused", async () => {
  const client = newClient();
  client.setQueryData(chatListKey(A), listA);
  const ids = () => client.getQueryData<ChatSummary[]>(chatListKey(A))?.map((c) => c.id);
  const refused = deferred<void>();
  const removing = removeAfterServer(client, A, "c2", () => refused.promise);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(ids(), ["c1", "c2"]);
  refused.reject(new Error("BUSY"));
  await assert.rejects(removing, /BUSY/);
  assert.deepEqual(ids(), ["c1", "c2"]);
  await removeAfterServer(client, A, "c2", async () => undefined);
  assert.deepEqual(ids(), ["c1"]);
  client.clear();
});

test("a conversation the backend deleted (no points) stays out of a list read before it was deleted", () => {
  assert.deepEqual(withoutDeleted(listA, ["c1"])?.map((c) => c.id), ["c2"]);
  assert.equal(withoutDeleted(listA, []), listA);
  assert.equal(withoutDeleted(undefined, ["c1"]), undefined);
});

test("deleteFailureKind maps older-backend 409 BUSY / bare 409 to inline deleteBusy, others to delete", () => {
  assert.equal(deleteFailureKind(new ApiError("busy", 409, 409, { code: "BUSY", conversation_id: "c1", run_id: "r1" })), "deleteBusy");
  assert.equal(deleteFailureKind(new ApiError("conflict", 409, 409, null)), "deleteBusy");
  assert.equal(deleteFailureKind(new ApiError("conflict", 409, 409, { code: "DUPLICATE" })), "delete");
  assert.equal(deleteFailureKind(new ApiError("server", 500, 500, null)), "delete");
  assert.equal(deleteFailureKind(new Error("offline")), "delete");
});

test("isReplyRunMessage matches only reply runs, never report runs", () => {
  const reply: ChatMessage = { id: "m1", role: "ai", type: "text", text: "", sources: [], ...newRun() };
  const report: ChatMessage = { id: "m2", role: "report", kind: "product", subject: "x", ...newRun() };
  const user: ChatMessage = { id: "m3", role: "user", text: "hi" };
  assert.equal(isRunMessage(reply), true);
  assert.equal(isRunMessage(report), true);
  assert.equal(isReplyRunMessage(reply), true);
  assert.equal(isReplyRunMessage(report), false);
  assert.equal(isReplyRunMessage(user), false);
});

test("sidebar chat delete confirms in AlertDialog, says unfinished reports stop with it, and report delete keeps confirmation", () => {
  const root = process.cwd();
  const chatList = readFileSync(path.join(root, "components/workspace/chat-list.tsx"), "utf8");
  assert.match(chatList, /<AlertDialog\b/);
  assert.match(chatList, /setConfirming\(true\)/);
  assert.match(chatList, /isReplyRunMessage\(m\)\s*&&\s*m\.status\s*===\s*"running"/);
  assert.match(chatList, /tw\.deleteStopsReports/);
  // Known from this visit first, else the latest reports are read once.
  assert.match(chatList, /liveReports\(conversation\.id\)/);
  assert.match(chatList, /readLiveReports\(conversation\.id/);
  assert.match(chatList, /setRefused\(refusedWhileGenerating\(error\)\s*\?\s*"running"\s*:\s*"other"\)/);
  assert.match(chatList, /onFailed\(\{\s*id,\s*kind:\s*deleteFailureKind\(error\)\s*\}\)/);

  // Reports still confirm before deleting (both list dialog and detail page inline confirmation).
  const reportHistory = readFileSync(path.join(root, "components/daily-reports/report-history.tsx"), "utf8");
  assert.match(reportHistory, /<AlertDialog\b/);
  assert.match(reportHistory, /t\.deleteGenerating/);
  assert.match(reportHistory, /t\.list\.deleteConfirmGenerating/);

  // Deleting a conversation closes every reading of it (reports too) and takes its unfinished reports
  // out of the Reports list, without marking them deleted for good (an older backend lets them run on).
  const chatStore = readFileSync(path.join(root, "components/workspace/chat-store.tsx"), "utf8");
  assert.match(chatStore, /runs\.current\.drop\(id\)/);
  const removeBlock = chatStore.slice(chatStore.indexOf("const removeConversation"), chatStore.indexOf("const renameConversation"));
  assert.match(removeBlock, /dropConversationReports\(client, owner, id, messages\)/);
  assert.doesNotMatch(removeBlock, /forgetReports|markReportsDeleted/);

  // Copy: chat delete dialog clarifies only replies stop and reports continue; report confirm copy intact.
  for (const locale of ["zh", "en"] as const) {
    const dict = getDictionary(locale);
    assert.equal(typeof dict.workspace.deleteConfirm, "string");
    assert.match(dict.workspace.deleteTextRunning("X"), locale === "zh" ? /回答/ : /reply/i);
    assert.match(dict.workspace.deleteTextQueued("X"), locale === "zh" ? /回答/ : /reply/i);
    assert.match(dict.workspace.deleteStopsReports, locale === "zh" ? /正在生成的报告.*一并停止.*不扣点/ : /report.*stops.*nothing is charged/i);
    assert.equal(typeof dict.workspace.deleteBusy, "string");
    assert.equal(typeof dict.workspace.deleteBusyRestored, "string");
    assert.equal(typeof dict.dailyReports.list.deleteGenerating, "string");
    assert.equal(typeof dict.dailyReports.list.deleteConfirmGenerating, "string");
  }
});
