import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

// The business API layer (lib/api/*): demo builds answer from lib/data without a request,
// real builds ask the API and map its answers onto the page types.

const originalFetch = globalThis.fetch;

type Layer = {
  api: typeof import("../lib/api");
  client: typeof import("../lib/api/client");
  niches: typeof import("../lib/api/niches");
  agent: typeof import("../lib/api/agent");
  reports: typeof import("../lib/api/reports");
};

function loadLayer({ demo = false } = {}): Layer {
  process.env.NEXT_PUBLIC_API_BASE_URL = "https://api.example.com/api/v1";
  if (demo) process.env.NEXT_PUBLIC_DEMO_MODE = "true";
  else delete process.env.NEXT_PUBLIC_DEMO_MODE;
  for (const mod of ["../lib/env", "../lib/api", "../lib/auth", "../lib/demo", "../lib/api/client", "../lib/api/niches", "../lib/api/agent", "../lib/api/reports"]) {
    delete require.cache[require.resolve(mod)];
  }
  return {
    api: require("../lib/api"),
    client: require("../lib/api/client"),
    niches: require("../lib/api/niches"),
    agent: require("../lib/api/agent"),
    reports: require("../lib/api/reports"),
  };
}

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}

function recordFetch(respond: (url: string, init?: RequestInit) => Response) {
  const calls: { url: string; init?: RequestInit }[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    return respond(String(input), init);
  }) as typeof fetch;
  return calls;
}

test("demo builds answer from demo data and never call the API", async () => {
  const { niches } = loadLayer({ demo: true });
  const calls = recordFetch(() => {
    throw new Error("no request in demo mode");
  });
  assert.ok((await niches.listNiches({ locale: "en" })).items.length > 0);
  assert.equal(calls.length, 0);
});

test("without the trend library the API's 404 means coming soon, not demo data", async () => {
  const { niches, api } = loadLayer();
  recordFetch(() => jsonResponse(404, { code: 404, msg: "not found", data: null }));
  const error = await niches.listNiches({ locale: "en", track: "saas" }).catch((failure: unknown) => failure);
  assert.ok(niches.isComingSoon(error));
  assert.equal(niches.isComingSoon(new api.ApiError("boom", 500, 500)), false);
  assert.equal(niches.isComingSoon(new TypeError("offline")), false);
});

test("the trend list asks for the reader's language and filters", async () => {
  const { niches } = loadLayer();
  const calls = recordFetch(() => jsonResponse(200, { code: 200, data: { items: [], total: 0 } }));
  await niches.listNiches({ locale: "zh", track: "saas" });
  assert.equal(calls[0].url, "https://api.example.com/api/v1/niches?locale=zh&track=saas");
});

test("sending a message accepts the bare 202 answer and keeps refusals as ApiError with their code", async () => {
  const { agent, client } = loadLayer();
  const sent = { message: { id: "m1" }, run: { id: "r1", status: "queued" } };
  const calls = recordFetch(() => jsonResponse(202, sent));
  assert.deepEqual(await agent.sendMessage("c1", "hello", "req-1"), sent);
  assert.equal(calls[0].url, "https://api.example.com/api/v1/agent/platform/conversations/c1/messages");
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), { content: "hello", request_id: "req-1" });
  await agent.sendMessage("c1", "hello", "req-2", "zh");
  assert.deepEqual(JSON.parse(String(calls[1].init?.body)), { content: "hello", request_id: "req-2", locale: "zh" });

  recordFetch(() => jsonResponse(409, { code: 409, msg: "busy", data: { code: "BUSY", run_id: "r0" } }, { "x-request-id": "rid-9" }));
  const error = await agent.sendMessage("c1", "again").catch((failure: unknown) => failure);
  assert.equal(client.errorCode(error), "BUSY");
  assert.equal((error as { status: number }).status, 409);
  assert.equal((error as { requestId: string }).requestId, "rid-9");
});

test("a shared report that is gone is null, other failures are errors", async () => {
  const { reports } = loadLayer();
  const calls = recordFetch(() => jsonResponse(200, { code: 200, data: { kind: "keyword", report: { id: "rep1", kind: "keyword" }, hidden: { nextSteps: 3 } } }));
  assert.equal((await reports.getSharedReport("abc", "en"))?.hidden?.nextSteps, 3);
  assert.equal(calls[0].url, "https://api.example.com/api/v1/shared-reports/abc");
  recordFetch(() => jsonResponse(404, { code: 404, msg: "not found", data: null }));
  assert.equal(await reports.getSharedReport("abc", "en"), null);
  recordFetch(() => jsonResponse(500, { code: 500, msg: "boom", data: null }));
  await assert.rejects(reports.getSharedReport("abc", "en"));
});

test("calls only the API can answer are refused in demo builds", async () => {
  const { agent } = loadLayer({ demo: true });
  await assert.rejects(agent.listConversations());
});


test("a delete refused while it is still being written (an older backend): BUSY, REPORT_GENERATING or a bare 409; nothing else", () => {
  const { api, client } = loadLayer();
  const refused = (status: number, data: unknown) => client.refusedWhileGenerating(new api.ApiError("x", status, status, data));
  assert.equal(refused(409, { code: "BUSY", conversation_id: "c1", run_id: "r1" }), true);
  assert.equal(refused(409, { code: "REPORT_GENERATING" }), true);
  assert.equal(refused(409, null), true);
  assert.equal(refused(409, { code: "DUPLICATE" }), false);
  assert.equal(refused(404, null), false);
  assert.equal(refused(500, null), false);
  assert.equal(client.refusedWhileGenerating(new Error("offline")), false);
});

test("a card's changes are saved on its message with PATCH (task #52); a refusal keeps its code", async () => {
  const { agent, api } = loadLayer();
  const saved = { id: "m9", type: "monitor_offer", payload: "{}" };
  const calls = recordFetch((url, init) => (init?.method === "PATCH" && url.endsWith("/m9") ? jsonResponse(200, { code: 200, data: { message: saved } }) : jsonResponse(409, { code: 409, msg: "used", data: { error: "CARD_USED" } })));
  assert.deepEqual(await agent.saveCardDraft("c1", "m9", { monitor: { frequency: "daily" } }), saved);
  assert.equal(calls[0].url, "https://api.example.com/api/v1/agent/platform/conversations/c1/messages/m9");
  assert.equal(calls[0].init?.method, "PATCH");
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), { monitor: { frequency: "daily" } });
  await agent.saveCardDraft("c1", "m8", { subject: "Notion" }).catch((error: unknown) => {
    assert.ok(error instanceof api.ApiError);
    assert.equal(error.status, 409);
  });
  assert.deepEqual(JSON.parse(String(calls[1].init?.body)), { subject: "Notion" });
});
