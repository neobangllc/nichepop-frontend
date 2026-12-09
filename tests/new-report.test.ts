import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

// "New report" on the Reports page and deleting from the list (frontend #55): lib/data/new-report.ts
// and the calls in lib/api/report-list.ts.

const originalFetch = globalThis.fetch;

function load({ demo = false } = {}) {
  process.env.NEXT_PUBLIC_API_BASE_URL = "https://api.example.com/api/v1";
  if (demo) process.env.NEXT_PUBLIC_DEMO_MODE = "true";
  else delete process.env.NEXT_PUBLIC_DEMO_MODE;
  for (const mod of ["../lib/env", "../lib/api", "../lib/auth", "../lib/demo", "../lib/api/client", "../lib/api/agent", "../lib/data/daily-reports", "../lib/data/new-report", "../lib/api/report-list"]) {
    delete require.cache[require.resolve(mod)];
  }
  return {
    list: require("../lib/api/report-list") as typeof import("../lib/api/report-list"),
    helpers: require("../lib/data/new-report") as typeof import("../lib/data/new-report"),
    api: require("../lib/api") as typeof import("../lib/api"),
  };
}

type Call = { url: string; init?: RequestInit };

function respond(status: number, data: unknown, calls: Call[] = []) {
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify({ code: status === 202 ? 200 : status, msg: "ok", data }), { status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return calls;
}

class MemoryStorage {
  values = new Map<string, string>();
  getItem(key: string) {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.values.set(key, value);
  }
  removeItem(key: string) {
    this.values.delete(key);
  }
}

afterEach(() => {
  globalThis.fetch = originalFetch;
  delete process.env.NEXT_PUBLIC_DEMO_MODE;
});

test("POST /reports sends the kind, the trimmed subject, the request id and the interface language", async () => {
  const { list } = load();
  const calls = respond(202, { id: "rpt_1", kind: "market", subject: "AI video", status: "generating", conversation_id: "conv_1", run_id: "run_1", created_at: "2026-12-04T00:00:00Z" });
  const report = await list.createReport({ kind: "market", subject: "  AI video  ", request_id: "req-1", locale: "zh" });
  assert.equal(calls[0].url, "https://api.example.com/api/v1/reports");
  assert.equal(calls[0].init?.method, "POST");
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), { kind: "market", subject: "AI video", request_id: "req-1", locale: "zh" });
  assert.deepEqual([report.id, report.status], ["rpt_1", "generating"]);
});

test("why a new report did not start: a plain 400 is a subject it cannot use; 402, 409 and 503 keep their details", async () => {
  const { list, helpers } = load();
  const refusal = async (status: number, data: unknown) => {
    respond(status, data);
    try {
      await list.createReport({ kind: "product", subject: "notion", request_id: "r" });
    } catch (error) {
      return helpers.newReportError(error);
    }
    assert.fail("not refused");
  };
  assert.deepEqual(await refusal(400, null), { code: "INVALID" });
  assert.deepEqual(await refusal(402, { code: "INSUFFICIENT_CREDITS", need: 20, balance: 5 }), { code: "INSUFFICIENT_CREDITS", need: 20, balance: 5 });
  assert.deepEqual(await refusal(409, { code: "BUSY", conversation_id: "conv_9", run_id: "run_9" }), { code: "BUSY", conversationId: "conv_9", runId: "run_9" });
  assert.deepEqual(await refusal(503, { code: "MODEL_UNAVAILABLE" }), { code: "MODEL_UNAVAILABLE" });
  assert.deepEqual(helpers.newReportError(new Error("network")), { code: "generic" });
});

test("what is checked before sending: something typed, at most 200 characters", () => {
  const { helpers } = load();
  assert.equal(helpers.subjectProblem("   "), "empty");
  assert.equal(helpers.subjectProblem("a".repeat(201)), "long");
  assert.equal(helpers.subjectProblem("视".repeat(200)), null);
  assert.equal(helpers.subjectProblem("raycast.com"), null);
});

test("the price comes from GET /pricing; not enough points only when both the balance and the price are known", () => {
  const { helpers } = load();
  assert.equal(helpers.reportPrice({ report_analysis: 20, estimates: { product: [20, 20] } }, "product"), 20);
  assert.equal(helpers.reportPrice({ report_analysis: 18, estimates: {} }, "market"), 18);
  assert.equal(helpers.reportPrice(null, "market"), null);
  assert.equal(helpers.canAfford(19, 20), false);
  assert.equal(helpers.canAfford(20, 20), true);
  assert.equal(helpers.canAfford(null, 20), true);
  assert.equal(helpers.canAfford(0, null), true);
});

test("a request kept until its answer: read back while recent, dropped when old or when another tab's newer one is cleared", () => {
  const { helpers } = load();
  const storage = new MemoryStorage();
  const key = "pending";
  const now = Date.now();
  helpers.savePending(key, { kind: "product", subject: "raycast.com", request_id: "req-1", locale: "en" }, "user-a", now, storage);
  assert.equal(helpers.readPending(key, "user-a", now + 1_000, storage)?.request_id, "req-1");
  // Clearing another request leaves this one.
  helpers.clearPending(key, "req-other", storage);
  assert.ok(storage.getItem(key));
  helpers.clearPending(key, "req-1", storage);
  assert.equal(storage.getItem(key), null);
  helpers.savePending(key, { kind: "market", subject: "AI video", request_id: "req-2" }, "user-a", 0, storage);
  assert.equal(helpers.readPending(key, "user-a", helpers.PENDING_TTL_MS + 1, storage), null);
  assert.equal(storage.getItem(key), null);
  // Malformed, or saved before requests carried their account: dropped.
  storage.setItem(key, JSON.stringify({ kind: "keyword", subject: "x", request_id: "r", sent_at: 0, user_id: "user-a" }));
  assert.equal(helpers.readPending(key, "user-a", 1, storage), null);
  storage.setItem(key, JSON.stringify({ kind: "product", subject: "x.com", request_id: "r", sent_at: now }));
  assert.equal(helpers.readPending(key, "user-a", now, storage), null);
});

test("a request one account left unanswered is never sent by another account on the same browser", () => {
  const { helpers } = load();
  const storage = new MemoryStorage();
  const now = Date.now();
  helpers.savePending("pending", { kind: "product", subject: "raycast.com", request_id: "req-a" }, "user-a", now, storage);
  assert.equal(helpers.readPending("pending", "user-b", now + 1_000, storage), null);
  // Dropped, so it does not come back for anyone.
  assert.equal(helpers.readPending("pending", "user-a", now + 2_000, storage), null);
});

test("signing out, or signing in as another account, drops the unanswered request", () => {
  const values = new Map<string, string>();
  const g = globalThis as unknown as { window?: unknown };
  const had = "window" in g;
  g.window = {
    localStorage: { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => void values.set(k, v), removeItem: (k: string) => void values.delete(k) },
    dispatchEvent: () => true,
  };
  try {
    for (const mod of ["../lib/storageKeys", "../lib/auth"]) delete require.cache[require.resolve(mod)];
    const auth = require("../lib/auth") as typeof import("../lib/auth");
    const { PENDING_REPORT_KEY } = require("../lib/storageKeys") as typeof import("../lib/storageKeys");
    const session = (id: string) => ({ token: `t-${id}`, expires_at: new Date(Date.now() + 3_600_000).toISOString(), user: { id, email: `${id}@example.com` } });
    auth.writeSession(session("a"));
    values.set(PENDING_REPORT_KEY, "{}");
    auth.writeSession(session("a"));
    assert.ok(values.has(PENDING_REPORT_KEY), "the same account keeps it");
    auth.writeSession(session("b"));
    assert.ok(!values.has(PENDING_REPORT_KEY), "another account drops it");
    values.set(PENDING_REPORT_KEY, "{}");
    auth.writeSession(null);
    assert.ok(!values.has(PENDING_REPORT_KEY), "signing out drops it");
  } finally {
    if (!had) delete g.window;
  }
});

test("a request that does not answer in time is given up on (the request itself is not stopped)", async () => {
  const { helpers } = load();
  const never = new Promise<never>(() => undefined);
  await assert.rejects(helpers.withTimeout(never, 20), (error) => error instanceof helpers.NewReportTimeout);
  assert.deepEqual(helpers.newReportError(new helpers.NewReportTimeout()), { code: "TIMEOUT" });
  assert.equal(await helpers.withTimeout(Promise.resolve(7), 20), 7);
});

test("deleting several: one call each; already gone counts as deleted, the rest are listed with why", async () => {
  const { helpers, api } = load();
  const asked: string[] = [];
  const outcome = await helpers.deleteEach(["a", "b", "c", "d"], async (id) => {
    asked.push(id);
    if (id === "b") throw new api.ApiError("being written", 409, 409, { code: "REPORT_GENERATING" });
    if (id === "c") throw new api.ApiError("not found", 404, 404, null);
    if (id === "d") throw new Error("offline");
  });
  assert.deepEqual(asked, ["a", "b", "c", "d"]);
  assert.deepEqual(outcome.deleted, ["a", "c"]);
  assert.deepEqual(outcome.failed, [
    { id: "b", code: "REPORT_GENERATING" },
    { id: "d", code: "generic" },
  ]);
});

test("deleting while it is being written: an older backend's 409 (REPORT_GENERATING, BUSY, or a bare 409) is one code", async () => {
  const { helpers, api } = load();
  const outcome = await helpers.deleteEach(["a", "b", "c", "d"], async (id) => {
    if (id === "a") throw new api.ApiError("being written", 409, 409, { code: "REPORT_GENERATING" });
    if (id === "b") throw new api.ApiError("busy", 409, 409, { code: "BUSY", conversation_id: "conv_1", run_id: "run_1" });
    if (id === "c") throw new api.ApiError("conflict", 409, 409, null);
    throw new api.ApiError("server", 500, 500, null);
  });
  assert.deepEqual(outcome.deleted, []);
  assert.deepEqual(outcome.failed.map((f) => f.code), ["REPORT_GENERATING", "REPORT_GENERATING", "REPORT_GENERATING", "generic"]);
});

test("demo: a report still being written is deleted too (the backend stops it first)", async () => {
  const { list } = load({ demo: true });
  const before = await list.listAllReports({}, "en");
  const writing = before.find((r) => r.status === "generating");
  assert.ok(writing);
  await list.deleteReport(writing.id);
  assert.equal((await list.listAllReports({}, "en")).some((r) => r.id === writing.id), false);
  assert.equal(await list.getAnyReport(writing.id, "en"), null);
});

test("DELETE /reports/:id is called for each report", async () => {
  const { list } = load();
  const calls = respond(200, { status: "deleted" });
  await list.deleteReport("rpt_1");
  assert.equal(calls[0].url, "https://api.example.com/api/v1/reports/rpt_1");
  assert.equal(calls[0].init?.method, "DELETE");
});

test("why a report failed is read from its run's events, once", async () => {
  const { list } = load();
  let reads = 0;
  globalThis.fetch = (async (url: string) => {
    reads++;
    assert.equal(String(url), "https://api.example.com/api/v1/agent/platform/runs/run_7/events");
    const body = `id: 1\nevent: run.started\ndata: {}\n\nid: 2\nevent: run.failed\ndata: {"code":"TIMEOUT","credits_refunded":0}\n\n`;
    return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
  }) as typeof fetch;
  assert.deepEqual(await list.reportFailure("run_7"), { code: "TIMEOUT", refunded: 0 });
  assert.deepEqual(await list.reportFailure("run_7"), { code: "TIMEOUT", refunded: 0 });
  assert.equal(reads, 1);
});

test("a report that timed out before it ever started waited too long in the queue (backend #156)", async () => {
  const { list } = load();
  globalThis.fetch = (async () => {
    const body = `id: 1\nevent: run.created\ndata: {"run_id":"run_8"}\n\nid: 2\nevent: run.queued\ndata: {"run_id":"run_8","position":2}\n\nid: 3\nevent: run.failed\ndata: {"code":"TIMEOUT","credits_refunded":0}\n\n`;
    return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
  }) as typeof fetch;
  assert.deepEqual(await list.reportFailure("run_8"), { code: "QUEUE_TIMEOUT", refunded: 0 });
});

test("the list and the detail keep a queued report's place", async () => {
  const { list } = load();
  const calls = respond(200, { reports: [{ id: "rpt_q", kind: "market", status: "generating", queue_position: 3, created_at: "2026-12-07T00:00:00Z", subject: "AI video" }] });
  const rows = await list.listAllReports();
  assert.equal(calls.length, 1);
  assert.equal(rows[0].queue_position, 3);
});

test("demo: a new report is listed as generating at once, the same request id makes it once, and it is ready after a while", async () => {
  const { list } = load({ demo: true });
  const first = await list.createReport({ kind: "product", subject: "raycast.com", request_id: "demo-req-1", locale: "zh" });
  const again = await list.createReport({ kind: "product", subject: "raycast.com", request_id: "demo-req-1", locale: "zh" });
  assert.equal(first.id, again.id);
  assert.equal(first.status, "generating");
  const rows = await list.listAllReports({}, "zh");
  assert.equal(rows.filter((r) => r.id === first.id).length, 1);
  assert.equal(rows[0].id, first.id);
  const realNow = Date.now;
  Date.now = () => realNow() + list.DEMO_WRITE_MS + 1;
  try {
    const ready = await list.getAnyReport(first.id, "zh");
    assert.ok(ready && ready.kind === "product");
    assert.equal(ready.oneOff.status, "ready");
    assert.equal(ready.oneOff.report?.query, "raycast.com");
    await list.deleteReport(first.id);
    assert.equal(await list.getAnyReport(first.id, "zh"), null);
  } finally {
    Date.now = realNow;
  }
});

test("demo: the failed example says why", async () => {
  const { list } = load({ demo: true });
  const failed = (await list.listAllReports({}, "en")).find((r) => r.status === "failed");
  assert.ok(failed?.run_id);
  assert.equal((await list.reportFailure(failed.run_id))?.code, "TIMEOUT");
});

test("a request cut off by the page going away is kept for the next visit; one the reader saw end is not", () => {
  const { helpers, api } = load();
  const aborted = Object.assign(new Error("The user aborted a request."), { name: "AbortError" });
  const offline = new TypeError("Failed to fetch");
  // Leaving: the browser aborted it, the reader saw nothing.
  assert.equal(helpers.keepPending(aborted, true), true);
  assert.equal(helpers.keepPending(offline, true), true);
  // Staying: the reader saw the error in the dialog.
  assert.equal(helpers.keepPending(aborted, false), false);
  assert.equal(helpers.keepPending(offline, false), false);
  // The server answered, or the wait ran out: shown to the reader, even if the page then went away.
  assert.equal(helpers.keepPending(new api.ApiError("boom", 500, 500, null), true), false);
  assert.equal(helpers.keepPending(new helpers.NewReportTimeout(), true), false);
});

test("a request sent again: refusals say why; no clear answer is 'not confirmed', never 'nothing charged'", () => {
  const { helpers, api } = load();
  assert.deepEqual(helpers.resendOutcome(new api.ApiError("credits", 402, 402, { code: "INSUFFICIENT_CREDITS", need: 20, balance: 3 })), { kind: "refused", error: { code: "INSUFFICIENT_CREDITS", need: 20, balance: 3 } });
  assert.equal(helpers.resendOutcome(new api.ApiError("busy", 409, 409, { code: "BUSY" })).kind, "refused");
  assert.equal(helpers.resendOutcome(new api.ApiError("bad", 400, 400, null)).kind, "refused");
  assert.equal(helpers.resendOutcome(new helpers.NewReportTimeout()).kind, "unsure");
  assert.equal(helpers.resendOutcome(new api.ApiError("boom", 500, 500, null)).kind, "unsure");
  assert.equal(helpers.resendOutcome(new TypeError("Failed to fetch")).kind, "unsure");
});

test("the report a request made is found in the list by kind and subject, made since it was sent", () => {
  const { helpers } = load();
  const sentAt = Date.parse("2026-12-04T10:00:00Z");
  const rows = [
    { kind: "product", subject: "raycast.com", created_at: "2026-12-04T10:00:05Z" },
    { kind: "market", subject: "AI video", created_at: "2026-12-03T10:00:00Z" },
  ];
  assert.equal(helpers.listedSince(rows, { kind: "product", subject: "https://www.Raycast.com/" }, sentAt), true);
  assert.equal(helpers.listedSince(rows, { kind: "market", subject: "raycast.com" }, sentAt), false);
  // An older report on the same subject is not this one.
  assert.equal(helpers.listedSince(rows, { kind: "market", subject: "AI video" }, sentAt), false);
});

test("only product and market reports with a valid subject can be retried directly", () => {
  const { helpers } = load();
  assert.equal(helpers.canRetryReport({ kind: "product", subject: "raycast.com" }), true);
  assert.equal(helpers.canRetryReport({ kind: "market", subject: "AI video" }), true);
  assert.equal(helpers.canRetryReport({ kind: "keyword", subject: "ai notes" }), false);
  assert.equal(helpers.canRetryReport({ kind: "idea", subject: "receipt scanner" }), false);
  assert.equal(helpers.canRetryReport({ kind: "daily", subject: "2026-12-01" }), false);
  assert.equal(helpers.canRetryReport({ kind: "product", subject: "   " }), false);
  assert.equal(helpers.canRetryReport({ kind: "product", subject: "a".repeat(201) }), false);
  assert.equal(helpers.canRetryReport({ kind: "product" }), false);
});

test("retrying a failed report creates the new one, then silently deletes the old one without blocking", async () => {
  const { helpers } = load();
  const order: string[] = [];
  const created = await helpers.retryFailedReport(
    "rpt_old",
    { kind: "product", subject: "raycast.com", request_id: "req-retry-1", locale: "zh" },
    {
      create: async (req) => {
        order.push(`create:${req.kind}:${req.subject}:${req.request_id}:${req.locale}`);
        return { id: "rpt_new", status: "generating" };
      },
      remove: async (id) => {
        order.push(`delete:${id}`);
      },
    },
  );
  assert.deepEqual(created, { id: "rpt_new", status: "generating" });
  assert.deepEqual(order, ["create:product:raycast.com:req-retry-1:zh", "delete:rpt_old"]);
});

test("silent delete failure or hang never blocks returning the new report", async () => {
  const { helpers } = load();
  // Async rejection on delete.
  const first = await helpers.retryFailedReport(
    "rpt_old_1",
    { kind: "market", subject: "AI video", request_id: "req-1" },
    {
      create: async () => ({ id: "rpt_new_1" }),
      remove: async () => {
        throw new Error("delete failed");
      },
    },
  );
  assert.equal(first.id, "rpt_new_1");

  // Synchronous throw on delete.
  const second = await helpers.retryFailedReport(
    "rpt_old_2",
    { kind: "market", subject: "AI video", request_id: "req-2" },
    {
      create: async () => ({ id: "rpt_new_2" }),
      remove: () => {
        throw new Error("sync delete error");
      },
    },
  );
  assert.equal(second.id, "rpt_new_2");

  // Hanging delete never delays resolving.
  const third = await helpers.retryFailedReport(
    "rpt_old_3",
    { kind: "market", subject: "AI video", request_id: "req-3" },
    {
      create: async () => ({ id: "rpt_new_3" }),
      remove: () => new Promise<void>(() => undefined),
    },
  );
  assert.equal(third.id, "rpt_new_3");
});

test("when retrying fails (credits, quota, network, timeout), the old failed report is NOT deleted", async () => {
  const { helpers, api } = load();
  const deleted: string[] = [];
  const remove = async (id: string) => {
    deleted.push(id);
  };
  const errors = [
    new api.ApiError("credits", 402, 402, { code: "INSUFFICIENT_CREDITS", need: 20, balance: 5 }),
    new api.ApiError("quota", 429, 429, { code: "QUOTA_EXCEEDED" }),
    new api.ApiError("busy", 409, 409, { code: "BUSY", conversation_id: "conv_1" }),
    new Error("network down"),
  ];
  for (const err of errors) {
    await assert.rejects(
      helpers.retryFailedReport(
        "rpt_old",
        { kind: "product", subject: "raycast.com", request_id: "req-fail" },
        { create: async () => { throw err; }, remove },
      ),
    );
  }
  await assert.rejects(
    helpers.retryFailedReport(
      "rpt_old",
      { kind: "product", subject: "raycast.com", request_id: "req-timeout" },
      { create: () => new Promise<never>(() => undefined), remove, timeoutMs: 15 },
    ),
    (error) => error instanceof helpers.NewReportTimeout,
  );
  assert.deepEqual(deleted, []);
});

test("retrying never deletes if the returned report has the same id as the old one", async () => {
  const { helpers } = load();
  const deleted: string[] = [];
  const created = await helpers.retryFailedReport(
    "rpt_same",
    { kind: "product", subject: "raycast.com", request_id: "req-same" },
    {
      create: async () => ({ id: "rpt_same" }),
      remove: async (id) => {
        deleted.push(id);
      },
    },
  );
  assert.equal(created.id, "rpt_same");
  assert.deepEqual(deleted, []);
});

test("demo: retrying the failed report creates a generating report and silently removes the old failed one", async () => {
  const { list, helpers } = load({ demo: true });
  const failed = (await list.listAllReports({}, "zh")).find((r) => r.status === "failed");
  assert.ok(failed && helpers.canRetryReport(failed));
  const created = await helpers.retryFailedReport(
    failed.id,
    { kind: failed.kind, subject: failed.subject.trim(), request_id: "demo-retry-1", locale: "zh" },
    { create: list.createReport, remove: list.deleteReport },
  );
  assert.notEqual(created.id, failed.id);
  assert.equal(created.status, "generating");
  // Let microtask settle for demo deleteReport.
  await Promise.resolve();
  assert.equal(await list.getAnyReport(failed.id, "zh"), null);
  const rows = await list.listAllReports({}, "zh");
  assert.equal(rows.some((r) => r.id === failed.id), false);
  assert.equal(rows.some((r) => r.id === created.id), true);
});

/* ---------- Retrying a failed report in place: POST /reports/:id/retry (2026-12-09) ---------- */

test("retry in place: POST /reports/:id/retry with the request id; the same report comes back being written, nothing is created or deleted", async () => {
  const { list, helpers } = load();
  const calls = respond(202, { id: "rpt_failed", kind: "product", subject: "obsidian", status: "generating", run_id: "run_new", conversation_id: "conv_1", created_at: "2026-12-01T00:00:00Z" });
  const touched: string[] = [];
  const retried = await helpers.retryFailedReport(
    "rpt_failed",
    { kind: "product", subject: "obsidian", request_id: "req-1" },
    { retry: list.retryReport, create: async () => { touched.push("create"); return { id: "x" } as never; }, remove: async () => { touched.push("remove"); } },
  );
  assert.equal(retried.id, "rpt_failed");
  assert.equal(retried.status, "generating");
  assert.equal(retried.run_id, "run_new");
  assert.deepEqual(touched, []);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://api.example.com/api/v1/reports/rpt_failed/retry");
  assert.equal(calls[0].init?.method, "POST");
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), { request_id: "req-1" });
});

test("retry in place: clicked twice (same request id), one run: the backend answers the same report both times", async () => {
  const { helpers } = load();
  const runs = new Map<string, { id: string; run_id: string }>();
  const retry = async (id: string, requestId: string) => {
    if (!runs.has(id)) runs.set(id, { id, run_id: `run_${requestId}` });
    return runs.get(id)!;
  };
  const deps = { retry, create: async () => { throw new Error("never"); }, remove: async () => undefined };
  const request = { kind: "product" as const, subject: "obsidian", request_id: "req-same" };
  const [a, b] = await Promise.all([helpers.retryFailedReport("rpt_f", request, deps), helpers.retryFailedReport("rpt_f", request, deps)]);
  assert.deepEqual(a, b);
  assert.equal(runs.size, 1);
});

test("retry in place refused (402 not enough points, 409 not failed, 409 busy, another error, timeout): nothing else is tried, the failed report stays", async () => {
  const { helpers, api } = load();
  const touched: string[] = [];
  const deps = (error: unknown) => ({
    retry: async () => { throw error; },
    create: async () => { touched.push("create"); return { id: "x" }; },
    remove: async () => { touched.push("remove"); },
  });
  const credits = new api.ApiError("credits", 402, 402, { code: "INSUFFICIENT_CREDITS", need: 20, balance: 5 });
  await assert.rejects(helpers.retryFailedReport("rpt_f", { kind: "product", subject: "x", request_id: "r" }, deps(credits)), (e) => {
    assert.deepEqual(helpers.newReportError(e), { code: "INSUFFICIENT_CREDITS", need: 20, balance: 5 });
    return true;
  });
  const notFailed = new api.ApiError("conflict", 409, 409, { code: "REPORT_NOT_FAILED" });
  await assert.rejects(helpers.retryFailedReport("rpt_f", { kind: "product", subject: "x", request_id: "r" }, deps(notFailed)), (e) => {
    assert.deepEqual(helpers.newReportError(e), { code: "REPORT_NOT_FAILED" });
    return true;
  });
  // A 404 the backend wrote (no such report of this reader's) is not an older backend: no fallback.
  for (const error of [new api.ApiError("busy", 409, 409, { code: "BUSY" }), new api.ApiError("not found", 404, 404, null), new Error("offline")]) {
    await assert.rejects(helpers.retryFailedReport("rpt_f", { kind: "product", subject: "x", request_id: "r" }, deps(error)));
  }
  await assert.rejects(
    helpers.retryFailedReport("rpt_f", { kind: "product", subject: "x", request_id: "r" }, { retry: () => new Promise<never>(() => undefined), create: async () => ({ id: "x" }), remove: async () => undefined, timeoutMs: 15 }),
    (e) => e instanceof helpers.NewReportTimeout,
  );
  assert.deepEqual(touched, []);
  // The copy for "not failed any more" exists in both languages (it is not shown, but typed).
  const { getDictionary } = require("../lib/i18n") as typeof import("../lib/i18n");
  for (const locale of ["zh", "en"] as const) assert.equal(typeof getDictionary(locale).dailyReports.create.errors.REPORT_NOT_FAILED, "string");
});

test("an older backend without /retry (a bare router 404): a new report is made and the failed one deleted, as before", async () => {
  const { list, helpers } = load();
  const order: string[] = [];
  globalThis.fetch = (async () => new Response("404 page not found", { status: 404, headers: { "content-type": "text/plain" } })) as typeof fetch;
  const created = await helpers.retryFailedReport(
    "rpt_old",
    { kind: "market", subject: "AI video", request_id: "req-old" },
    {
      retry: list.retryReport,
      create: async (req) => { order.push(`create:${req.request_id}`); return { id: "rpt_new" } as never; },
      remove: async (id) => { order.push(`delete:${id}`); },
    },
  );
  assert.equal(created.id, "rpt_new");
  assert.deepEqual(order, ["create:req-old", "delete:rpt_old"]);
});

test("a retry refused with the backend's own 404 means the report is gone; an older backend's bare 404 does not", async () => {
  const { helpers, api } = load();
  assert.equal(helpers.retriedReportGone(new api.ApiError("not found", 404, 404, null)), true);
  assert.equal(helpers.retriedReportGone(new api.ApiError("http 404", 404, 404, undefined)), false);
  assert.equal(helpers.retriedReportGone(new api.ApiError("credits", 402, 402, { code: "INSUFFICIENT_CREDITS" })), false);
});
