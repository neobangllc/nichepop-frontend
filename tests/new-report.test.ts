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
  helpers.savePending(key, { kind: "product", subject: "raycast.com", request_id: "req-1", locale: "en" }, now, storage);
  assert.equal(helpers.readPending(key, now + 1_000, storage)?.request_id, "req-1");
  // Clearing another request leaves this one.
  helpers.clearPending(key, "req-other", storage);
  assert.ok(storage.getItem(key));
  helpers.clearPending(key, "req-1", storage);
  assert.equal(storage.getItem(key), null);
  helpers.savePending(key, { kind: "market", subject: "AI video", request_id: "req-2" }, 0, storage);
  assert.equal(helpers.readPending(key, helpers.PENDING_TTL_MS + 1, storage), null);
  assert.equal(storage.getItem(key), null);
  storage.setItem(key, JSON.stringify({ kind: "keyword", subject: "x", request_id: "r", sent_at: 0 }));
  assert.equal(helpers.readPending(key, 1, storage), null);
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

test("demo: a new report is listed as generating at once, the same request id makes it once, and it is ready after a while", async () => {
  const { list } = load({ demo: true });
  const first = await list.createReport({ kind: "product", subject: "raycast.com", request_id: "demo-req-1", locale: "zh" });
  const again = await list.createReport({ kind: "product", subject: "raycast.com", request_id: "demo-req-1", locale: "zh" });
  assert.equal(first.id, again.id);
  assert.equal(first.status, "generating");
  const rows = await list.listAllReports({}, "zh");
  assert.equal(rows.filter((r) => r.id === first.id).length, 1);
  assert.equal(rows[0].id, first.id);
  // Being written: it cannot be deleted yet.
  await assert.rejects(list.deleteReport(first.id), (error: { status?: number; data?: { code?: string } }) => error.status === 409 && error.data?.code === "REPORT_GENERATING");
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
