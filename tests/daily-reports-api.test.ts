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

test("a suggestion from the domain: queued on POST (202), then polled by id", async () => {
  const { reports } = loadLayer();
  const queued = { id: "sug_1", domain: "pagepulse.dev", status: "queued", suggestion: null, demo: false, reused: false, created_at: "2026-12-01T02:00:00Z" };
  const calls: { url: string; init?: RequestInit }[] = [];
  // The backend keeps the envelope's code 200 on a 202.
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    if (init?.method === "POST") return new Response(JSON.stringify({ code: 200, msg: "ok", data: queued }), { status: 202, headers: { "content-type": "application/json" } });
    return envelope(200, { ...queued, status: "ready", suggestion: { brand: { name: "PagePulse" }, competitors: [], keywords: ["uptime monitoring"], platforms: ["x"], post_languages: ["en"], locale: "zh" } });
  }) as typeof fetch;
  const first = await reports.requestSuggestion({ domain: "pagepulse.dev", locale: "zh" });
  assert.equal(first.status, "queued");
  assert.equal(reports.suggestionDone(first), false);
  assert.equal(new URL(calls[0].url).pathname, "/api/v1/reports/config/suggestions");
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), { domain: "pagepulse.dev", locale: "zh" });
  const ready = await reports.getSuggestion("sug_1");
  assert.equal(new URL(calls[1].url).pathname, "/api/v1/reports/config/suggestions/sug_1");
  assert.equal(reports.suggestionDone(ready), true);
  assert.equal(ready.suggestion?.brand.name, "PagePulse");
});

test("a fourth new domain in a day is TOO_MANY", async () => {
  const { reports } = loadLayer();
  recordFetch(() => envelope(429, { code: "TOO_MANY" }, "at most 3 new domains a day"));
  const error = await reports.requestSuggestion({ domain: "d.com", locale: "en" }).catch((e: unknown) => e);
  assert.equal(reports.isTooManySuggestions(error), true);
});

test("demo builds suggest at once without the API", async () => {
  const { reports } = loadLayer({ demo: true });
  const calls = recordFetch(() => envelope(500, null));
  const s = await reports.requestSuggestion({ domain: "https://www.Acme.io/", locale: "en" });
  assert.equal(s.status, "ready");
  assert.equal(s.demo, true);
  assert.equal(s.suggestion?.brand.domain, "acme.io");
  assert.ok((s.suggestion?.competitors.length ?? 0) >= 2);
  assert.equal((await reports.getSuggestion(s.id)).id, s.id);
  assert.equal(calls.length, 0);
});
