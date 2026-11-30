import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

// The scheduled reports' API layer (lib/api/daily-reports.ts, frontend#23).

const originalFetch = globalThis.fetch;

type Layer = { reports: typeof import("../lib/api/daily-reports") };

function loadLayer({ demo = false } = {}): Layer {
  process.env.NEXT_PUBLIC_API_BASE_URL = "https://api.example.com/api/v1";
  if (demo) process.env.NEXT_PUBLIC_DEMO_MODE = "true";
  else delete process.env.NEXT_PUBLIC_DEMO_MODE;
  for (const mod of ["../lib/env", "../lib/api", "../lib/auth", "../lib/demo", "../lib/api/client", "../lib/data/daily-reports", "../lib/api/daily-reports"]) {
    delete require.cache[require.resolve(mod)];
  }
  return { reports: require("../lib/api/daily-reports") };
}

function envelope(status: number, data: unknown, msg = "ok") {
  return new Response(JSON.stringify({ code: status, msg, data }), { status, headers: { "content-type": "application/json" } });
}

function recordFetch(respond: (url: string, init?: RequestInit) => Response) {
  const calls: { url: string; init?: RequestInit }[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    return respond(String(input), init);
  }) as typeof fetch;
  return calls;
}

afterEach(() => {
  globalThis.fetch = originalFetch;
  delete process.env.NEXT_PUBLIC_DEMO_MODE;
});

test("no config yet: the 404 NOT_FOUND of config and today becomes null", async () => {
  const { reports } = loadLayer();
  recordFetch(() => envelope(404, { code: "NOT_FOUND" }, "not found"));
  assert.equal(await reports.getReportConfig(), null);
  assert.equal(await reports.getTodayReport(), null);
  assert.equal(await reports.getReport("rpt_missing"), null);
});

test("other failures are not mistaken for a missing config", async () => {
  const { reports } = loadLayer();
  recordFetch(() => envelope(500, null, "boom"));
  await assert.rejects(reports.getReportConfig());
});

test("history pages by created_at and tolerates a null list", async () => {
  const { reports } = loadLayer();
  const calls = recordFetch(() => envelope(200, { reports: null }));
  assert.deepEqual(await reports.listReports({ limit: 30, before: "2026-11-29T01:00:12Z" }), []);
  const url = new URL(calls[0].url);
  assert.equal(url.pathname, "/api/v1/reports");
  assert.equal(url.searchParams.get("limit"), "30");
  assert.equal(url.searchParams.get("before"), "2026-11-29T01:00:12Z");
});

test("marking a post sends PATCH with the state; an empty state clears it", async () => {
  const { reports } = loadLayer();
  const calls = recordFetch(() => envelope(200, { item_id: "itm_1", state: "" }));
  await reports.setItemState("rpt_1", "itm_1", "ignored");
  await reports.setItemState("rpt_1", "itm_1", "");
  assert.equal(calls[0].url, "https://api.example.com/api/v1/reports/rpt_1/items/itm_1");
  assert.equal(calls[0].init?.method, "PATCH");
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), { state: "ignored" });
  assert.deepEqual(JSON.parse(String(calls[1].init?.body)), { state: "" });
});

test("a 400 INVALID names the field that is wrong", async () => {
  const { reports } = loadLayer();
  recordFetch(() => envelope(400, { code: "INVALID", field: "competitors[1].name" }, "competitors[1].name: is required"));
  const error = await reports
    .saveReportConfig({
      brand: { name: "PagePulse" },
      competitors: [{ name: "Pingward" }, { name: "" }],
      keywords: ["uptime"],
      platforms: ["x"],
      post_languages: ["en"],
      locale: "zh",
      frequency: "daily",
      hour: 9,
      timezone: "UTC",
    })
    .catch((e: unknown) => e);
  assert.equal(reports.invalidField(error), "competitors[1].name");
});

test("demo builds answer from demo data without a request, and keep marks for the visit", async () => {
  const { reports } = loadLayer({ demo: true });
  const calls = recordFetch(() => envelope(500, null));
  const today = await reports.getTodayReport();
  assert.ok(today?.report);
  const lead = today.report.content.leads.items[0];
  await reports.setItemState(today.report.id, lead.id, "handled");
  const again = await reports.getTodayReport();
  assert.equal(again?.report?.content.leads.items[0].state, "handled");
  assert.ok((await reports.listReports({ limit: 5 })).length === 5);
  assert.equal(calls.length, 0);
});
