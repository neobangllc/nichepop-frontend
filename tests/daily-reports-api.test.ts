import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

// What a monitor's run finds (lib/api/daily-reports.ts): marking its posts.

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
