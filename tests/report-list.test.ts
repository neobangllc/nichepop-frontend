import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

// The Reports list (lib/api/report-list.ts): scheduled and one-off reports in one list (backend #155).

const originalFetch = globalThis.fetch;

function loadLayer({ demo = false } = {}): typeof import("../lib/api/report-list") {
  process.env.NEXT_PUBLIC_API_BASE_URL = "https://api.example.com/api/v1";
  if (demo) process.env.NEXT_PUBLIC_DEMO_MODE = "true";
  else delete process.env.NEXT_PUBLIC_DEMO_MODE;
  for (const mod of ["../lib/env", "../lib/api", "../lib/auth", "../lib/demo", "../lib/api/client", "../lib/data/daily-reports", "../lib/api/report-list"]) {
    delete require.cache[require.resolve(mod)];
  }
  return require("../lib/api/report-list");
}

function respondWith(status: number, data: unknown) {
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ code: status, msg: "ok", data }), { status, headers: { "content-type": "application/json" } })) as typeof fetch;
}

afterEach(() => {
  globalThis.fetch = originalFetch;
  delete process.env.NEXT_PUBLIC_DEMO_MODE;
});

test("a list row without a kind (a backend before #155) is a scheduled report", async () => {
  const layer = loadLayer();
  respondWith(200, {
    reports: [
      { id: "rpt_1", status: "ready", date: "2026-12-01", counts: { leads: 2 }, created_at: "2026-12-01T01:00:00Z" },
      { id: "rpt_2", kind: "market", status: "generating", subject: "AI video", conversation_id: "conv_1", run_id: "run_1", created_at: "2026-12-01T00:00:00Z" },
    ],
  });
  const rows = await layer.listAllReports();
  assert.deepEqual(rows.map((r) => [r.id, r.kind, r.status]), [["rpt_1", "daily", "ready"], ["rpt_2", "market", "generating"]]);
});

test("one report: scheduled and one-off answers are told apart by kind, 404 is null", async () => {
  const layer = loadLayer();
  respondWith(200, { id: "rpt_1", date: "2026-12-01", status: "ready", content: {} });
  assert.equal((await layer.getAnyReport("rpt_1"))?.kind, "daily");
  respondWith(200, { id: "rpt_2", kind: "product", subject: "pagepulse.dev", status: "ready", report: { kind: "product" }, conversation_id: "conv_1", created_at: "2026-12-01T00:00:00Z" });
  const oneOff = await layer.getAnyReport("rpt_2");
  assert.ok(oneOff && oneOff.kind !== "daily");
  assert.deepEqual([oneOff.kind, oneOff.oneOff.subject], ["product", "pagepulse.dev"]);
  respondWith(404, { code: "NOT_FOUND" });
  assert.equal(await layer.getAnyReport("rpt_missing"), null);
});

test("demo: product and market reports and nothing a monitor made, one being written and one failed, newest first, each with a report to open", async () => {
  const layer = loadLayer({ demo: true });
  const rows = await layer.listAllReports({}, "zh");
  for (const kind of ["product", "market"]) assert.ok(rows.some((r) => r.kind === kind), kind);
  assert.ok(!rows.some((r) => r.kind === "daily"));
  assert.ok(rows.some((r) => r.status === "generating") && rows.some((r) => r.status === "failed"));
  assert.deepEqual(rows.map((r) => r.created_at), [...rows.map((r) => r.created_at)].sort().reverse());
  for (const row of rows.filter((r) => r.status === "ready")) {
    const report = await layer.getAnyReport(row.id, "zh");
    assert.ok(report, row.id);
    if (report.kind !== "daily") assert.ok(report.oneOff.report, row.id);
  }
  // A deleted report leaves the list and can no longer be opened.
  const gone = rows.find((r) => r.status === "ready")!;
  await layer.deleteReport(gone.id);
  assert.ok(!(await layer.listAllReports({}, "zh")).some((r) => r.id === gone.id));
  assert.equal(await layer.getAnyReport(gone.id, "zh"), null);
});

test("Ask AI on a report: POST /reports/:id/conversation, the conversation id read from the envelope", async () => {
  const layer = loadLayer();
  const calls: { url: string; method: string }[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), method: init?.method ?? "GET" });
    return new Response(JSON.stringify({ code: 200, msg: "ok", data: { conversation_id: "conv_new" } }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  assert.deepEqual(await layer.conversationForReport("rpt 1"), { conversation_id: "conv_new" });
  assert.deepEqual(calls, [{ url: "https://api.example.com/api/v1/reports/rpt%201/conversation", method: "POST" }]);
});

test("Ask AI on a report: 409 REPORT_NOT_READY comes through with its code", async () => {
  const layer = loadLayer();
  const { errorCode } = require("../lib/api/client") as typeof import("../lib/api/client");
  respondWith(409, { code: "REPORT_NOT_READY" });
  await assert.rejects(layer.conversationForReport("rpt_failed"), (error: unknown) => errorCode(error) === "REPORT_NOT_READY");
});

test("Ask AI through the real client: an older backend's bare router 404 falls back to the report's conversation; the new backend's JSON 404 is gone", async () => {
  const layer = loadLayer();
  const { askAboutReport } = require("../lib/data/ask-about-report") as typeof import("../lib/data/ask-about-report");
  globalThis.fetch = (async () => new Response("404 page not found", { status: 404, headers: { "content-type": "text/plain" } })) as typeof fetch;
  assert.deepEqual(await askAboutReport({ id: "rpt_1", conversation_id: "conv_1" }, layer.conversationForReport), { kind: "open", conversationId: "conv_1", created: false });
  globalThis.fetch = (async () => new Response(JSON.stringify({ code: 404, msg: "not found" }), { status: 404, headers: { "content-type": "application/json" } })) as typeof fetch;
  assert.deepEqual(await askAboutReport({ id: "rpt_1", conversation_id: "conv_1" }, layer.conversationForReport), { kind: "gone" });
});

test("a new report sends conversation_id only when one is given (retrying a failed report in its conversation)", async () => {
  const layer = loadLayer();
  const bodies: unknown[] = [];
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({ code: 200, msg: "ok", data: { id: "rpt_new", kind: "product", subject: "x", status: "generating", created_at: "" } }), { status: 202, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  await layer.createReport({ kind: "product", subject: " obsidian ", request_id: "req_1" });
  await layer.createReport({ kind: "product", subject: "obsidian", request_id: "req_2", conversation_id: "conv_1" });
  assert.deepEqual(bodies, [
    { kind: "product", subject: "obsidian", request_id: "req_1" },
    { kind: "product", subject: "obsidian", request_id: "req_2", conversation_id: "conv_1" },
  ]);
});
