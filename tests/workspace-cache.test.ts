import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import {
  CACHE_LIMITS,
  CONVERSATION_CACHE_MAX_BYTES,
  CONVERSATION_CACHE_MAX_ENTRIES,
  WORKSPACE_CACHE_TOTAL_MAX_BYTES,
  deleteAccountLruEntriesWhere,
  deleteAccountLruEntry,
  deleteConversationCache,
  filterDeletedReports,
  forgetWorkspaceCaches,
  isReportDeleted,
  markReportsDeleted,
  readAccountCache,
  readAccountLruCache,
  readConversationCache,
  readUsageCache,
  removeReportsFromConversationCache,
  renameConversationCache,
  sanitizeConversationForCache,
  workspaceCacheUsedBytes,
  workspaceKeys,
  writeAccountCache,
  writeAccountLruCache,
  writeConversationCache,
  writeUsageCache,
} from "../lib/data/workspace-cache";
import { chatListKey, writeChatListCache } from "../lib/data/chat-list";
import type { Conversation } from "../lib/data/chat";
import type { Usage } from "../lib/account";
import {
  CHAT_LIST_KEY,
  CONVERSATIONS_CACHE_KEY,
  FEISHU_BINDING_CACHE_KEY,
  MONITOR_DETAILS_CACHE_KEY,
  MONITOR_RUN_DETAILS_CACHE_KEY,
  MONITOR_RUNS_CACHE_KEY,
  MONITORS_LIST_CACHE_KEY,
  REPORT_DETAILS_CACHE_KEY,
  REPORTS_LIST_CACHE_KEY,
  USAGE_CACHE_KEY,
  WORKSPACE_BROWSER_CACHE_KEYS,
} from "../lib/storageKeys";

class MemoryStorage {
  readonly data = new Map<string, string>();
  quotaBytes: number | null = null;
  blocked = false;

  getItem(key: string) {
    if (this.blocked) throw new Error("SecurityError");
    return this.data.has(key) ? this.data.get(key)! : null;
  }
  setItem(key: string, value: string) {
    if (this.blocked) throw new Error("SecurityError");
    if (this.quotaBytes !== null && value.length > this.quotaBytes) {
      throw new Error("QuotaExceededError");
    }
    this.data.set(key, value);
  }
  removeItem(key: string) {
    if (this.blocked) throw new Error("SecurityError");
    this.data.delete(key);
  }
}

const A = "user-a";
const B = "user-b";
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

const sampleUsage: Usage = {
  plan: "pro",
  period_start: "2026-12-01T00:00:00Z",
  period_end: "2027-01-01T00:00:00Z",
  credits: { balance: 420, monthly: 1000, used_this_month: 580, expiring: 0 },
  monitors: { used: 2, limit: 5 },
  x_posts: { used: 10, limit: 100 },
  api_keys: { used: 0, limit: 0 },
  check_every: "6h",
  limits: { plan: "pro", monthly_credits: 1000, monitors: 5, mentions: true, x_posts: 100, realtime: true, api_keys: 0, agent_units: 100 },
};

test("single-value account cache isolates accounts, validates data, and respects canWrite / maxBytes", () => {
  const store = new MemoryStorage();
  assert.equal(writeAccountCache(store, FEISHU_BINDING_CACHE_KEY, A, { bound: true, app_id: "cli_1" }, { now: 100 }), true);
  assert.deepEqual(readAccountCache(store, FEISHU_BINDING_CACHE_KEY, A), { data: { bound: true, app_id: "cli_1" }, savedAt: 100 });

  // Signed out reads nothing without removing A's cache.
  assert.equal(readAccountCache(store, FEISHU_BINDING_CACHE_KEY, ""), undefined);
  assert.ok(store.getItem(FEISHU_BINDING_CACHE_KEY));

  // Another account reads nothing and drops A's entry.
  assert.equal(readAccountCache(store, FEISHU_BINDING_CACHE_KEY, B), undefined);
  assert.equal(store.getItem(FEISHU_BINDING_CACHE_KEY), null);

  // Late write blocked by canWrite never touches storage.
  assert.equal(writeAccountCache(store, FEISHU_BINDING_CACHE_KEY, A, { bound: true }, { canWrite: () => false }), false);
  assert.equal(store.getItem(FEISHU_BINDING_CACHE_KEY), null);

  // Oversized payload is skipped cleanly.
  assert.equal(writeAccountCache(store, FEISHU_BINDING_CACHE_KEY, A, { big: "x".repeat(500) }, { maxBytes: 100 }), false);
  assert.equal(store.getItem(FEISHU_BINDING_CACHE_KEY), null);
});

test("LRU account cache evicts oldest entries, deletes by key/predicate, and handles quota/disabled storage", () => {
  const store = new MemoryStorage();
  writeAccountLruCache(store, REPORT_DETAILS_CACHE_KEY, A, "r1:zh", { id: "r1" }, { maxEntries: 2, now: 10 });
  writeAccountLruCache(store, REPORT_DETAILS_CACHE_KEY, A, "r2:zh", { id: "r2" }, { maxEntries: 2, now: 20 });
  writeAccountLruCache(store, REPORT_DETAILS_CACHE_KEY, A, "r3:zh", { id: "r3" }, { maxEntries: 2, now: 30 });

  // r1 was evicted; r2 and r3 remain.
  assert.equal(readAccountLruCache(store, REPORT_DETAILS_CACHE_KEY, A, "r1:zh"), undefined);
  assert.deepEqual(readAccountLruCache(store, REPORT_DETAILS_CACHE_KEY, A, "r2:zh")?.data, { id: "r2" });
  assert.deepEqual(readAccountLruCache(store, REPORT_DETAILS_CACHE_KEY, A, "r3:zh")?.data, { id: "r3" });

  // Delete single entry and predicate entries.
  deleteAccountLruEntry(store, REPORT_DETAILS_CACHE_KEY, A, "r2:zh");
  assert.equal(readAccountLruCache(store, REPORT_DETAILS_CACHE_KEY, A, "r2:zh"), undefined);
  assert.deepEqual(readAccountLruCache(store, REPORT_DETAILS_CACHE_KEY, A, "r3:zh")?.data, { id: "r3" });

  writeAccountLruCache(store, MONITOR_RUN_DETAILS_CACHE_KEY, A, "m1:run1", { id: "run1" }, { maxEntries: 5, now: 1 });
  writeAccountLruCache(store, MONITOR_RUN_DETAILS_CACHE_KEY, A, "m1:run2", { id: "run2" }, { maxEntries: 5, now: 2 });
  writeAccountLruCache(store, MONITOR_RUN_DETAILS_CACHE_KEY, A, "m2:run1", { id: "run3" }, { maxEntries: 5, now: 3 });
  deleteAccountLruEntriesWhere(store, MONITOR_RUN_DETAILS_CACHE_KEY, A, (k) => k.startsWith("m1:"));
  assert.equal(readAccountLruCache(store, MONITOR_RUN_DETAILS_CACHE_KEY, A, "m1:run1"), undefined);
  assert.equal(readAccountLruCache(store, MONITOR_RUN_DETAILS_CACHE_KEY, A, "m1:run2"), undefined);
  assert.deepEqual(readAccountLruCache(store, MONITOR_RUN_DETAILS_CACHE_KEY, A, "m2:run1")?.data, { id: "run3" });

  // QuotaExceededError trims older entries and retries once; disabled storage degrades silently.
  store.quotaBytes = 120;
  assert.equal(writeAccountLruCache(store, MONITOR_DETAILS_CACHE_KEY, A, "m1:zh", { a: 1 }, { maxEntries: 5, now: 1 }), true);
  assert.equal(writeAccountLruCache(store, MONITOR_DETAILS_CACHE_KEY, A, "m2:zh", { a: 2 }, { maxEntries: 5, now: 2 }), true);
  assert.deepEqual(readAccountLruCache(store, MONITOR_DETAILS_CACHE_KEY, A, "m2:zh")?.data, { a: 2 });

  store.blocked = true;
  assert.equal(writeAccountCache(store, USAGE_CACHE_KEY, A, sampleUsage), false);
  assert.equal(readAccountCache(store, USAGE_CACHE_KEY, A), undefined);
  assert.equal(writeAccountLruCache(store, REPORT_DETAILS_CACHE_KEY, A, "r9:zh", { id: "r9" }, { maxEntries: 2 }), false);
  assert.equal(readAccountLruCache(store, REPORT_DETAILS_CACHE_KEY, A, "r9:zh"), undefined);
});

test("forgetWorkspaceCaches wipes memory and browser caches for other accounts or on sign-out", () => {
  const store = new MemoryStorage();
  const client = newClient();

  client.setQueryData(workspaceKeys.reports(A, "zh"), [{ id: "rep-a" }]);
  client.setQueryData(workspaceKeys.reports(B, "zh"), [{ id: "rep-b" }]);
  client.setQueryData(workspaceKeys.accountResource(A, "credit-balance"), { balance: 100 });
  client.setQueryData(workspaceKeys.accountResource(B, "credit-balance"), { balance: 200 });
  client.setQueryData(chatListKey(A), [{ id: "c1", updatedAt: 1 }]);
  writeChatListCache(store, A, [{ id: "c1", updatedAt: 1 }]);
  writeUsageCache(store, A, sampleUsage);
  writeAccountLruCache(store, REPORTS_LIST_CACHE_KEY, A, "zh", [{ id: "rep-a" }], { maxEntries: 2 });
  writeAccountLruCache(store, MONITORS_LIST_CACHE_KEY, A, "zh", { monitors: [], limits: {} }, { maxEntries: 2 });
  writeAccountLruCache(store, MONITOR_RUNS_CACHE_KEY, A, "m1", [], { maxEntries: 5 });

  // Switch to B: A's memory and browser caches are dropped, B's memory cache stays.
  forgetWorkspaceCaches(client, store, B);
  assert.equal(client.getQueryData(workspaceKeys.reports(A, "zh")), undefined);
  assert.deepEqual(client.getQueryData(workspaceKeys.reports(B, "zh")), [{ id: "rep-b" }]);
  assert.equal(client.getQueryData(workspaceKeys.accountResource(A, "credit-balance")), undefined);
  assert.deepEqual(client.getQueryData(workspaceKeys.accountResource(B, "credit-balance")), { balance: 200 });
  assert.equal(client.getQueryData(chatListKey(A)), undefined);
  assert.equal(store.getItem(CHAT_LIST_KEY), null);
  assert.equal(store.getItem(USAGE_CACHE_KEY), null);
  assert.equal(store.getItem(REPORTS_LIST_CACHE_KEY), null);
  assert.equal(store.getItem(MONITORS_LIST_CACHE_KEY), null);
  assert.equal(store.getItem(MONITOR_RUNS_CACHE_KEY), null);

  // Sign out: B's caches are also dropped.
  writeUsageCache(store, B, sampleUsage);
  forgetWorkspaceCaches(client, store, "");
  assert.equal(client.getQueryData(workspaceKeys.reports(B, "zh")), undefined);
  assert.equal(client.getQueryData(workspaceKeys.accountResource(B, "credit-balance")), undefined);
  assert.equal(store.getItem(USAGE_CACHE_KEY), null);
  client.clear();
});

test("conversation content cache strips in-flight running messages and isolates accounts", () => {
  const store = new MemoryStorage();
  const conv: Conversation = {
    id: "conv-1",
    title: "Coffee shops",
    updatedAt: 1000,
    remote: false,
    messages: [
      { id: "m1", role: "user", text: "Analyze coffee shops" },
      { id: "m2", role: "ai", type: "text", text: "Done answer", sources: ["https://example.com"], steps: [], notices: [], points: 3, refunded: 0, status: "done" },
      { id: "m3", role: "user", text: "Follow up" },
      { id: "m4", role: "ai", type: "text", text: "Partial...", sources: [], steps: [], notices: [], points: 0, refunded: 0, status: "running", runId: "run-99", queuePosition: 2 },
    ],
  };

  const sanitized = sanitizeConversationForCache(conv);
  assert.ok(sanitized);
  assert.equal(sanitized.messages.length, 3);
  assert.equal(sanitized.messages.some((m) => m.id === "m4"), false);

  // Demo and remote conversations are never cached.
  assert.equal(sanitizeConversationForCache({ ...conv, demo: true }), null);
  assert.equal(sanitizeConversationForCache({ ...conv, remote: true }), null);

  assert.equal(writeConversationCache(store, A, conv), true);
  const readA = readConversationCache(store, A, "conv-1");
  assert.equal(readA?.messages.length, 3);
  assert.equal(readA?.title, "Coffee shops");

  // Account B cannot read A's conversation and clears it.
  assert.equal(readConversationCache(store, B, "conv-1"), undefined);
  assert.equal(store.getItem(CONVERSATIONS_CACHE_KEY), null);

  // Deleting a conversation removes it from browser cache.
  writeConversationCache(store, A, conv);
  deleteConversationCache(store, A, "conv-1");
  assert.equal(readConversationCache(store, A, "conv-1"), undefined);
});

test("usage cache validates shape and isolates accounts", () => {
  const store = new MemoryStorage();
  assert.equal(writeUsageCache(store, A, sampleUsage), true);
  assert.deepEqual(readUsageCache(store, A)?.data, sampleUsage);
  assert.equal(readUsageCache(store, B), undefined);
  assert.equal(store.getItem(USAGE_CACHE_KEY), null);

  // Corrupted usage object is dropped.
  store.setItem(USAGE_CACHE_KEY, JSON.stringify({ owner: A, savedAt: 1, data: { bad: true } }));
  assert.equal(readUsageCache(store, A), undefined);
  assert.equal(store.getItem(USAGE_CACHE_KEY), null);
});

test("lib/auth.ts clears every workspace browser cache key on sign-out, account switch, and session expiry", () => {
  const values = new Map<string, string>();
  const g = globalThis as unknown as { window?: unknown };
  const had = "window" in g;
  const before = g.window;
  g.window = {
    localStorage: {
      getItem: (k: string) => values.get(k) ?? null,
      setItem: (k: string, v: string) => void values.set(k, v),
      removeItem: (k: string) => void values.delete(k),
    },
    dispatchEvent: () => true,
  };
  try {
    delete require.cache[require.resolve("../lib/auth")];
    const auth = require("../lib/auth") as typeof import("../lib/auth");
    const session = (id: string, ms = 3_600_000) => ({
      token: `t-${id}`,
      expires_at: new Date(Date.now() + ms).toISOString(),
      user: { id, email: `${id}@example.com` },
    });
    const seedAll = (owner: string) => {
      for (const k of WORKSPACE_BROWSER_CACHE_KEYS) {
        values.set(k, JSON.stringify({ owner, savedAt: 1, data: {} }));
      }
    };

    auth.writeSession(session("a"));
    seedAll("a");
    auth.writeSession(session("b"));
    for (const k of WORKSPACE_BROWSER_CACHE_KEYS) {
      assert.equal(values.has(k), false, `account switch must clear ${k}`);
    }

    seedAll("b");
    auth.writeSession(null);
    for (const k of WORKSPACE_BROWSER_CACHE_KEYS) {
      assert.equal(values.has(k), false, `sign-out must clear ${k}`);
    }

    values.set("go-modules.quickstart-nextjs.session", JSON.stringify(session("c", -1000)));
    seedAll("c");
    assert.equal(auth.readSession(), null);
    for (const k of WORKSPACE_BROWSER_CACHE_KEYS) {
      assert.equal(values.has(k), false, `expired session must clear ${k}`);
    }
  } finally {
    if (had) g.window = before;
    else delete g.window;
  }
});

test("TanStack Query shows cached data immediately with isFetchedAfterMount=false until fresh backend response arrives", async () => {
  const store = new MemoryStorage();
  const cachedList = { monitors: [{ id: "m1" }], limits: { monitors: 1, used: 1, min_interval_hours: 24 } };
  const freshList = { monitors: [{ id: "m1" }], limits: { monitors: 5, used: 1, min_interval_hours: 6 } };
  writeAccountLruCache(store, MONITORS_LIST_CACHE_KEY, A, "zh", cachedList, { maxEntries: 2, now: 1000 });

  const client = newClient();
  const server = deferred<typeof freshList>();
  const observer = new QueryObserver(client, {
    queryKey: workspaceKeys.monitors(A, "zh"),
    queryFn: () => server.promise,
    staleTime: 0,
    initialData: () => readAccountLruCache<typeof cachedList>(store, MONITORS_LIST_CACHE_KEY, A, "zh")?.data,
    initialDataUpdatedAt: () => readAccountLruCache<typeof cachedList>(store, MONITORS_LIST_CACHE_KEY, A, "zh")?.savedAt,
  });
  const unsub = observer.subscribe(() => undefined);

  // Cached data shows immediately with no loading state, but isFetchedAfterMount is false so gating won't trust old limits.
  const initial = observer.getCurrentResult();
  assert.deepEqual(initial.data, cachedList);
  assert.equal(initial.isPending, false);
  assert.equal(initial.isFetchedAfterMount, false);

  server.resolve(freshList);
  await server.promise;
  await new Promise((r) => setTimeout(r, 0));

  const updated = observer.getCurrentResult();
  assert.deepEqual(updated.data, freshList);
  assert.equal(updated.isFetchedAfterMount, true);

  unsub();
  client.clear();
});

test("deleted reports (including generating) never return from in-flight polls or browser cache", () => {
  const store = new MemoryStorage();
  const client = newClient();

  // Suppose a list poll was in flight and returns a report that was just deleted (even if generating).
  markReportsDeleted(A, ["rep-gen-1"]);
  assert.equal(isReportDeleted(A, "rep-gen-1"), true);
  assert.equal(isReportDeleted(B, "rep-gen-1"), false);

  const pollResult = [
    { id: "rep-gen-1", status: "generating" },
    { id: "rep-done-2", status: "ready" },
  ];
  const filtered = filterDeletedReports(A, pollResult);
  assert.deepEqual(filtered.map((r) => r.id), ["rep-done-2"]);

  // Persisting only settled + non-deleted rows ensures a reload never resurrects deleted or generating rows.
  writeAccountLruCache(store, REPORTS_LIST_CACHE_KEY, A, "zh", filtered, { maxEntries: 2 });
  const reloaded = readAccountLruCache<typeof filtered>(store, REPORTS_LIST_CACHE_KEY, A, "zh")?.data;
  assert.deepEqual(reloaded?.map((r) => r.id), ["rep-done-2"]);

  // Account switch / sign-out clears deleted-id tracking for the old account.
  forgetWorkspaceCaches(client, store, B);
  assert.equal(isReportDeleted(A, "rep-gen-1"), false);
  client.clear();
});

test("disabled localStorage (SecurityError) never throws in forgetWorkspaceCaches, canWrite, or auth", () => {
  const store = new MemoryStorage();
  store.blocked = true;
  const client = newClient();

  assert.doesNotThrow(() => forgetWorkspaceCaches(client, store, A));
  assert.doesNotThrow(() => forgetWorkspaceCaches(client, store, ""));
  assert.equal(
    writeAccountCache(store, USAGE_CACHE_KEY, A, sampleUsage, {
      canWrite: () => {
        throw new Error("SecurityError");
      },
    }),
    false,
  );
  assert.equal(
    writeAccountLruCache(store, REPORT_DETAILS_CACHE_KEY, A, "r1:zh", { id: "r1" }, {
      maxEntries: 2,
      canWrite: () => {
        throw new Error("SecurityError");
      },
    }),
    false,
  );
  client.clear();
});

test("renaming a cached conversation updates its stored title and deleting removes it", () => {
  const store = new MemoryStorage();
  const conv: Conversation = {
    id: "conv-rename",
    title: "Old title",
    updatedAt: 1000,
    remote: false,
    messages: [{ id: "m1", role: "user", text: "Hello" }],
  };
  writeConversationCache(store, A, conv);
  renameConversationCache(store, A, "conv-rename", "New title");
  assert.equal(readConversationCache(store, A, "conv-rename")?.title, "New title");

  deleteConversationCache(store, A, "conv-rename");
  assert.equal(readConversationCache(store, A, "conv-rename"), undefined);
});

test("deleting a report strips its report body and follow-up from cached conversations in localStorage", () => {
  const store = new MemoryStorage();
  const conv: Conversation = {
    id: "conv-with-report",
    title: "SaaS ideas",
    updatedAt: 2000,
    remote: false,
    messages: [
      { id: "m1", role: "user", text: "Analyze SaaS market" },
      { id: "m2", role: "ai", type: "text", text: "Here is a summary.", sources: [], steps: [], notices: [], points: 2, refunded: 0, status: "done" },
      {
        id: "m3",
        role: "report",
        kind: "market",
        subject: "SaaS",
        reportId: "rep-del-1",
        runId: "run-del-1",
        report: { id: "rep-del-1", kind: "market", query: "SaaS" } as never,
        steps: [],
        notices: [],
        points: 20,
        refunded: 0,
        status: "done",
      },
      { id: "m4", role: "ai", type: "followup", kind: "market", reportId: "rep-del-1", followUps: ["Next?"] },
      {
        id: "m5",
        role: "report",
        kind: "product",
        subject: "Other",
        reportId: "rep-keep-2",
        runId: "run-keep-2",
        report: { id: "rep-keep-2", kind: "product", query: "Other" } as never,
        steps: [],
        notices: [],
        points: 20,
        refunded: 0,
        status: "done",
      },
    ],
  };

  assert.equal(writeConversationCache(store, A, conv), true);
  // Deleting rep-del-1 removes m3 (report) and m4 (followup), keeping m1, m2, and unrelated m5.
  removeReportsFromConversationCache(store, A, ["rep-del-1"]);
  const after = readConversationCache(store, A, "conv-with-report");
  assert.ok(after);
  assert.deepEqual(after.messages.map((m) => m.id), ["m1", "m2", "m5"]);

  // Deleting by runId also strips the matching report message.
  removeReportsFromConversationCache(store, A, [], ["run-keep-2"]);
  const afterRunDel = readConversationCache(store, A, "conv-with-report");
  assert.deepEqual(afterRunDel?.messages.map((m) => m.id), ["m1", "m2"]);

  // Marked-deleted reports are also stripped on read/sanitize so late writes cannot resurrect them.
  markReportsDeleted(A, ["rep-del-1"]);
  const sanitized = sanitizeConversationForCache(conv, A);
  assert.deepEqual(sanitized?.messages.map((m) => m.id), ["m1", "m2", "m5"]);

  // A generating report deleted in-session (marked deleted: true or tracked by runId without reportId) is never cached.
  const withDeletedGenerating: Conversation = {
    id: "conv-gen-del",
    updatedAt: 200,
    remote: false,
    messages: [
      { id: "g1", role: "user", text: "gen report" },
      { id: "g2", role: "report", kind: "product", subject: "A", status: "canceled", deleted: true, runId: "run-gen-1", steps: [], notices: [], points: 0, refunded: 0 },
      { id: "g3", role: "report", kind: "market", subject: "B", status: "canceled", runId: "run-gen-2", steps: [], notices: [], points: 0, refunded: 0 },
    ],
  };
  markReportsDeleted(A, ["rep-gen-2"], ["run-gen-2"]);
  const sanitizedGen = sanitizeConversationForCache(withDeletedGenerating, A);
  assert.deepEqual(sanitizedGen?.messages.map((m) => m.id), ["g1"]);

  // Clean up deletedReportsByOwner for A.
  forgetWorkspaceCaches(newClient(), store, B);
});

test("workspace cache enforces total byte budget and evicts detail caches instead of crowding out critical storage", () => {
  const store = new MemoryStorage();
  // Critical non-cache key (e.g., pending report) must never be touched by workspace cache eviction.
  store.setItem("myapp_pending_report", JSON.stringify({ request_id: "req-1" }));

  // Fill detail cache near a tight test budget (500 bytes).
  assert.equal(
    writeAccountLruCache(store, REPORT_DETAILS_CACHE_KEY, A, "r1:zh", { body: "x".repeat(250) }, { maxEntries: 3, totalBudgetBytes: 500 }),
    true,
  );
  assert.ok(store.getItem(REPORT_DETAILS_CACHE_KEY));

  // Writing a higher-priority list cache that would exceed the 500-byte total budget evicts REPORT_DETAILS_CACHE_KEY first.
  assert.equal(
    writeAccountLruCache(store, REPORTS_LIST_CACHE_KEY, A, "zh", [{ id: "r2", subject: "y".repeat(200) }], { maxEntries: 2, totalBudgetBytes: 500 }),
    true,
  );
  assert.equal(store.getItem(REPORT_DETAILS_CACHE_KEY), null);
  assert.ok(store.getItem(REPORTS_LIST_CACHE_KEY));
  assert.ok(workspaceCacheUsedBytes(store) <= 500);
  assert.ok(store.getItem("myapp_pending_report"), "critical pending report record stays intact");

  // Default caps stay safely below WORKSPACE_CACHE_TOTAL_MAX_BYTES (~1.5 MB).
  const worstCaseBytes =
    CACHE_LIMITS.reportsListMaxBytes * 2 +
    CACHE_LIMITS.reportDetailsMaxEntries * CACHE_LIMITS.reportDetailsMaxBytes +
    CACHE_LIMITS.monitorsListMaxBytes * 2 +
    CACHE_LIMITS.monitorDetailsMaxEntries * CACHE_LIMITS.monitorDetailsMaxBytes +
    CACHE_LIMITS.monitorRunsMaxEntries * CACHE_LIMITS.monitorRunsMaxBytes +
    CACHE_LIMITS.monitorRunDetailsMaxEntries * CACHE_LIMITS.monitorRunDetailsMaxBytes +
    CONVERSATION_CACHE_MAX_ENTRIES * CONVERSATION_CACHE_MAX_BYTES +
    CACHE_LIMITS.feishuBindingMaxBytes +
    16_000;
  assert.ok(worstCaseBytes <= WORKSPACE_CACHE_TOTAL_MAX_BYTES + 300_000, `worstCaseBytes=${worstCaseBytes}`);
});
