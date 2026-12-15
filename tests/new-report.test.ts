import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { zh } from "../lib/i18n/zh";
import { en } from "../lib/i18n/en";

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

test("POST /reports sends the trimmed description (no kind: the backend picks), the request id and the interface language", async () => {
  const { list } = load();
  const calls = respond(202, { id: "rpt_1", kind: "market", subject: "AI video", status: "generating", conversation_id: "conv_1", run_id: "run_1", created_at: "2026-12-04T00:00:00Z" });
  const report = await list.createReport({ description: "  AI video tools for shops  ", request_id: "req-1", locale: "zh" });
  assert.equal(calls[0].url, "https://api.example.com/api/v1/reports");
  assert.equal(calls[0].init?.method, "POST");
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), { description: "AI video tools for shops", request_id: "req-1", locale: "zh" });
  assert.deepEqual([report.id, report.status], ["rpt_1", "generating"]);
});

test("why a new report did not start: a 400 is a description it cannot use (with the backend's reason when given); 402, 409 and 503 keep their details", async () => {
  const { list, helpers } = load();
  const refusal = async (status: number, data: unknown) => {
    respond(status, data);
    try {
      await list.createReport({ description: "notion", request_id: "r" });
    } catch (error) {
      return helpers.newReportError(error);
    }
    assert.fail("not refused");
  };
  assert.deepEqual(await refusal(400, null), { code: "INVALID" });
  assert.deepEqual(await refusal(400, { code: "SUBJECT_UNCLEAR", message: " 看不出要分析谁。 " }), { code: "INVALID", message: "看不出要分析谁。" });
  assert.deepEqual(await refusal(400, { message: "" }), { code: "INVALID" });
  assert.deepEqual(await refusal(402, { code: "INSUFFICIENT_CREDITS", need: 20, balance: 5 }), { code: "INSUFFICIENT_CREDITS", need: 20, balance: 5 });
  assert.deepEqual(await refusal(409, { code: "BUSY", conversation_id: "conv_9", run_id: "run_9" }), { code: "BUSY", conversationId: "conv_9", runId: "run_9" });
  assert.deepEqual(await refusal(503, { code: "MODEL_UNAVAILABLE" }), { code: "MODEL_UNAVAILABLE" });
  assert.deepEqual(helpers.newReportError(new Error("network")), { code: "generic" });
});

test("what is checked before sending: something typed, at most 200 characters", () => {
  const { helpers } = load();
  assert.equal(helpers.subjectProblem("   "), "empty");
  // Up to the backend's 2000 characters (maxReportDescription), counted as it counts them (code points).
  assert.equal(helpers.DESCRIPTION_MAX, 2000);
  assert.equal(helpers.subjectProblem("视".repeat(352)), null);
  assert.equal(helpers.subjectProblem("视".repeat(2000)), null);
  assert.equal(helpers.subjectProblem("😀".repeat(2000)), null);
  assert.equal(helpers.subjectProblem("a".repeat(2001)), "long");
  assert.equal(helpers.subjectProblem("raycast.com"), null);
});

test("the price comes from GET /pricing; not enough points only when both the balance and the price are known", () => {
  const { helpers } = load();
  assert.equal(helpers.reportPrice({ report_analysis: 20, estimates: { product: [20, 20] } }), 20);
  assert.equal(helpers.reportPrice({ report_analysis: 18, estimates: {} }), 18);
  // No flat price: the most either kind may cost (the backend picks the kind).
  assert.equal(helpers.reportPrice({ estimates: { product: [10, 20], market: [10, 25] } }), 25);
  assert.equal(helpers.reportPrice(null), null);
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
  helpers.savePending(key, { description: "raycast.com", request_id: "req-1", locale: "en" }, "user-a", now, storage);
  assert.deepEqual(helpers.readPending(key, "user-a", now + 1_000, storage), { description: "raycast.com", request_id: "req-1", locale: "en", sent_at: now, user_id: "user-a" });
  // Sent with 「是，生成」 (rule 12): what was confirmed is kept, so the resend is not asked about again.
  helpers.savePending("confirmed", { description: "看看 Notion", request_id: "req-c", locale: "zh", kind: "product", subject: "notion.com" }, "user-a", now, storage);
  assert.deepEqual(helpers.readPending("confirmed", "user-a", now + 1_000, storage), { description: "看看 Notion", request_id: "req-c", locale: "zh", kind: "product", subject: "notion.com", sent_at: now, user_id: "user-a" });
  // Clearing another request leaves this one.
  helpers.clearPending(key, "req-other", storage);
  assert.ok(storage.getItem(key));
  helpers.clearPending(key, "req-1", storage);
  assert.equal(storage.getItem(key), null);
  helpers.savePending(key, { description: "AI video", request_id: "req-2" }, "user-a", 0, storage);
  assert.equal(helpers.readPending(key, "user-a", helpers.PENDING_TTL_MS + 1, storage), null);
  assert.equal(storage.getItem(key), null);
  // Malformed, or saved before requests carried their account: dropped.
  storage.setItem(key, JSON.stringify({ kind: "keyword", subject: "x", request_id: "r", sent_at: 0, user_id: "user-a" }));
  assert.equal(helpers.readPending(key, "user-a", 1, storage), null);
  storage.setItem(key, JSON.stringify({ kind: "product", subject: "x.com", request_id: "r", sent_at: now }));
  assert.equal(helpers.readPending(key, "user-a", now, storage), null);
  // Kept by the page before 2026-12-12 (a kind and a subject): sent again with the subject as its description.
  storage.setItem(key, JSON.stringify({ kind: "product", subject: "x.com", request_id: "r-old", sent_at: now, user_id: "user-a" }));
  assert.deepEqual(helpers.readPending(key, "user-a", now, storage), { description: "x.com", request_id: "r-old", sent_at: now, user_id: "user-a" });
});

test("a request one account left unanswered is never sent by another account on the same browser", () => {
  const { helpers } = load();
  const storage = new MemoryStorage();
  const now = Date.now();
  helpers.savePending("pending", { description: "raycast.com", request_id: "req-a" }, "user-a", now, storage);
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

test("why a report failed and what may be done with it come from the report itself (failure_code, actions): no run events are read", async () => {
  const { list } = load();
  const calls = respond(200, {
    reports: [
      { id: "rpt_f", kind: "product", status: "failed", failure_code: "QUEUE_TIMEOUT", actions: ["retry", "delete", "bogus"], created_at: "2026-12-07T00:00:00Z", subject: "raycast.com", run_id: "run_7" },
      { id: "rpt_s", kind: "market", status: "canceled", actions: ["retry", "delete"], created_at: "2026-12-06T00:00:00Z", subject: "AI video" },
      { id: "rpt_old", kind: "market", status: "failed", created_at: "2026-12-05T00:00:00Z", subject: "AI video" },
    ],
  });
  const rows = await list.listAllReports();
  assert.equal(calls.length, 1);
  assert.equal(list.failureCode(rows[0]), "QUEUE_TIMEOUT");
  // Only the actions the page knows; none when the backend sent none (old data is not guessed at).
  assert.deepEqual(list.reportActions(rows[0]), ["retry", "delete"]);
  assert.equal(list.allows(rows[1], "retry"), true);
  assert.equal(list.allows(rows[1], "stop"), false);
  assert.deepEqual(list.reportActions(rows[2]), []);
  assert.equal(list.failureCode(rows[2]), "generic");
  // A code only means something on a failed report.
  assert.equal(list.failureCode({ status: "canceled", failure_code: "TIMEOUT" }), "generic");
  assert.equal("reportFailure" in list, false);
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
  const first = await list.createReport({ description: "raycast.com", request_id: "demo-req-1", locale: "zh" });
  const again = await list.createReport({ description: "raycast.com", request_id: "demo-req-1", locale: "zh" });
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

test("demo: the failed example says why, and every demo row carries what may be done with it", async () => {
  const { list } = load({ demo: true });
  const rows = await list.listAllReports({}, "en");
  const failed = rows.find((r) => r.status === "failed");
  assert.equal(failed && list.failureCode(failed), "TIMEOUT");
  assert.deepEqual(list.reportActions(failed), ["retry", "delete"]);
  assert.deepEqual(list.reportActions(rows.find((r) => r.status === "generating")), ["stop", "delete"]);
  assert.deepEqual(list.reportActions(rows.find((r) => r.status === "ready")), ["delete", "ask_ai"]);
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

test("the report a request made is found in the list: a report made since it was sent, with this description when the row brings one", () => {
  const { helpers } = load();
  const sentAt = Date.parse("2026-12-04T10:00:00Z");
  const older = [{ kind: "market", subject: "AI video", created_at: "2026-12-03T10:00:00Z" }];
  assert.equal(helpers.listedSince(older, { description: "AI video" }, sentAt), false);
  assert.equal(helpers.listedSince([...older, { kind: "product", subject: "raycast.com", created_at: "2026-12-04T10:00:05Z" }], { description: "看看 Raycast" }, sentAt), true);
  // A monitor's run made meanwhile is not it; nor a report made from another description.
  assert.equal(helpers.listedSince([{ kind: "daily", created_at: "2026-12-04T10:00:05Z" }], { description: "x" }, sentAt), false);
  assert.equal(helpers.listedSince([{ kind: "market", description: "AI 视频", created_at: "2026-12-04T10:00:05Z" }], { description: "看看 Raycast" }, sentAt), false);
  assert.equal(helpers.listedSince([{ kind: "market", description: "AI 视频", created_at: "2026-12-04T10:00:05Z" }], { description: " AI 视频 " }, sentAt), true);
});

test("demo: a description the demo cannot place is refused with a reason to show, as the backend's 400", async () => {
  const { list, helpers } = load({ demo: true });
  await assert.rejects(list.createReport({ description: "随便看看", request_id: "demo-unclear", locale: "zh" }), (error) => {
    const reason = helpers.newReportError(error);
    return reason.code === "INVALID" && Boolean(reason.message?.includes("分析谁"));
  });
});

test("rule 12: who to analyse worked out, not written, is asked first (409 CONFIRM_SUBJECT with the question, kind, subject, description, the two choices and the 「分析谁」 question); 「是，生成」 sends kind, subject and description back", async () => {
  const { list, helpers, api } = load();
  respond(409, { code: "CONFIRM_SUBJECT", message: " 是要分析 Notion（notion.com）吗？ ", kind: "product", subject: "notion.com", description: "看看 Notion", options: ["是，生成", "换一个"], ask_who: "想看哪个产品？" });
  let asked: ReturnType<typeof helpers.newReportError> | undefined;
  try {
    await list.createReport({ description: "看看 Notion", request_id: "r1", locale: "zh" });
  } catch (error) {
    asked = helpers.newReportError(error);
  }
  assert.deepEqual(asked, { code: "CONFIRM_SUBJECT", message: "是要分析 Notion（notion.com）吗？", confirmed: { kind: "product", subject: "notion.com", description: "看看 Notion" }, options: ["是，生成", "换一个"], askWho: "想看哪个产品？" });
  // Bare: still a question to confirm (the page's own words and choices).
  respond(409, { code: "CONFIRM_SUBJECT", options: ["only one"] });
  await assert.rejects(list.createReport({ description: "Notion", request_id: "r2" }), (error) => JSON.stringify(helpers.newReportError(error)) === JSON.stringify({ code: "CONFIRM_SUBJECT", confirmed: {} }));

  // 「是，生成」: the same request id may be sent again, with what the backend named.
  const calls = respond(202, { id: "rpt_2", kind: "product", subject: "notion.com", status: "generating", created_at: "2026-12-14T00:00:00Z" });
  await list.createReport({ description: "看看 Notion", request_id: "r1", locale: "zh", kind: "product", subject: "notion.com" });
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), { description: "看看 Notion", request_id: "r1", locale: "zh", kind: "product", subject: "notion.com" });
  // A request kept from before leaving the page and asked about when sent again made nothing: refused.
  assert.equal(helpers.resendOutcome(new api.ApiError("confirm", 409, 409, { code: "CONFIRM_SUBJECT" })).kind, "refused");
});

test("demo, rules 12 and 15: a site the model only guessed is asked about first; confirmed, it is made on what was asked; a website written out starts at once", async () => {
  const { list, helpers } = load({ demo: true });
  let asked: ReturnType<typeof helpers.newReportError> | undefined;
  try {
    await list.createReport({ description: "看看 Statusly", request_id: "demo-confirm-1", locale: "zh" });
  } catch (error) {
    asked = helpers.newReportError(error);
  }
  assert.ok(asked?.code === "CONFIRM_SUBJECT");
  assert.equal(asked.message, "是要分析 Statusly（statusly.io）吗？");
  assert.deepEqual(asked.options, ["是，生成", "换一个"]);
  assert.ok(asked.askWho?.includes("哪个产品"));
  const made = await list.createReport({ description: asked.confirmed.description ?? "", request_id: "demo-confirm-1", locale: "zh", kind: asked.confirmed.kind, subject: asked.confirmed.subject });
  assert.deepEqual([made.kind, made.subject], ["product", "statusly.io"]);
  const direct = await list.createReport({ description: "pagepulse.dev", request_id: "demo-confirm-3", locale: "zh" });
  assert.equal(direct.subject, "pagepulse.dev");
  // Rule 15: a site a search found (a known product's name) starts at once.
  const found = await list.createReport({ description: "看看 PagePulse", request_id: "demo-confirm-4", locale: "zh" });
  assert.equal(found.subject, "pagepulse.dev");
});

test("the new report dialog: a question to confirm shows its two choices in place of 「生成报告」; 「是，生成」 sends what the backend named, 「换一个」 goes back to the box with the 「分析谁」 question", async () => {
  const { readFileSync } = await import("node:fs");
  const path = await import("node:path");
  const dialog = readFileSync(path.join(process.cwd(), "components/daily-reports/new-report-dialog.tsx"), "utf8");
  assert.match(dialog, /const asking = failure\?\.code === "CONFIRM_SUBJECT" \? failure : null/);
  assert.match(dialog, /onClick=\{\(\) => void submit\(asking\.confirmed\)\}/);
  assert.match(dialog, /onClick=\{backToBox\}/);
  assert.match(dialog, /setAskWho\(asking\?\.askWho \?\? t\.askWho\)/);
  assert.match(dialog, /\{fieldError \?\? askWho \?\? t\.hint\}/);
  assert.match(dialog, /\{asking \? null : short \?/);
  assert.match(dialog, /description: confirm\?\.description \?\? text\.trim\(\)/);
  // A confirmed send that failed is tried again with what was confirmed; a new description drops it.
  assert.match(dialog, /const submit = async \(confirm: ConfirmedSubject \| undefined = confirmed\.current\) => \{\s*if \(sending\.current\) return\s*confirmed\.current = confirm/);
  assert.match(dialog, /setProblem\(null\)\s*confirmed\.current = undefined/);
  assert.match(dialog, /if \(failure\?\.code === "INVALID" \|\| failure\?\.code === "CONFIRM_SUBJECT" \|\| failure\?\.code === "ASK_SITE"\) setFailure\(null\)/);
  const { zh } = await import("../lib/i18n/zh");
  assert.deepEqual([zh.dailyReports.create.confirmYes, zh.dailyReports.create.confirmOther], ["是，生成", "换一个"]);
});

test("rule 14: the confirmation names who it is compared with (compare_with), sent back with 「是，生成」; no site found is asked about (409 ASK_SITE), and the answer goes with the description and the question", async () => {
  const { list, helpers, api } = load();
  respond(409, { code: "CONFIRM_SUBJECT", message: "是要分析 PagePulse（pagepulse.dev），和 Pingward 比吗？", kind: "product", subject: "pagepulse.dev", description: "PagePulse 和 Pingward 比一下", compare_with: ["Pingward", " ", 3], options: ["是，生成", "换一个"] });
  let asked: ReturnType<typeof helpers.newReportError> | undefined;
  try {
    await list.createReport({ description: "PagePulse 和 Pingward 比一下", request_id: "r1", locale: "zh" });
  } catch (error) {
    asked = helpers.newReportError(error);
  }
  assert.ok(asked?.code === "CONFIRM_SUBJECT");
  assert.deepEqual(asked.confirmed, { kind: "product", subject: "pagepulse.dev", description: "PagePulse 和 Pingward 比一下", compare_with: ["Pingward"] });
  let calls = respond(202, { id: "rpt_1", kind: "product", subject: "pagepulse.dev", status: "generating", created_at: "" });
  await list.createReport({ description: "PagePulse 和 Pingward 比一下", request_id: "r1", locale: "zh", kind: "product", subject: "pagepulse.dev", compare_with: ["Pingward"] });
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)).compare_with, ["Pingward"]);
  // Without anyone to compare with: no compare_with is sent.
  calls = respond(202, { id: "rpt_2", kind: "product", subject: "notion.so", status: "generating", created_at: "" });
  await list.createReport({ description: "Notion", request_id: "r2", kind: "product", subject: "notion.so" });
  assert.equal("compare_with" in JSON.parse(String(calls[0].init?.body)), false);

  respond(409, { code: "ASK_SITE", message: " 没找到 nichepop 的网站，发一下网址，或者说一句它是做什么的。 ", product: "nichepop", description: "看看 nichepop" });
  let site: ReturnType<typeof helpers.newReportError> | undefined;
  try {
    await list.createReport({ description: "看看 nichepop", request_id: "r3", locale: "zh" });
  } catch (error) {
    site = helpers.newReportError(error);
  }
  assert.deepEqual(site, { code: "ASK_SITE", message: "没找到 nichepop 的网站，发一下网址，或者说一句它是做什么的。", product: "nichepop", description: "看看 nichepop" });
  calls = respond(202, { id: "rpt_3", kind: "product", subject: "nichepop.com", status: "generating", created_at: "" });
  await list.createReport({ description: "nichepop.com", request_id: "r4", locale: "zh", earlier: "看看 nichepop", asked: "没找到 nichepop 的网站，发一下网址，或者说一句它是做什么的。" });
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), { description: "nichepop.com", request_id: "r4", locale: "zh", earlier: "看看 nichepop", asked: "没找到 nichepop 的网站，发一下网址，或者说一句它是做什么的。" });
  // Asked when sent again after leaving the page: made nothing, refused.
  assert.equal(helpers.resendOutcome(new api.ApiError("site", 409, 409, { code: "ASK_SITE" })).kind, "refused");
  // Kept for after a reload with its question, or with what it compared with.
  const storage = new MemoryStorage();
  helpers.savePending("p", { description: "nichepop.com", request_id: "r4", earlier: "看看 nichepop", asked: "q" }, "u", 1, storage);
  assert.deepEqual(helpers.readPending("p", "u", 2, storage), { description: "nichepop.com", request_id: "r4", earlier: "看看 nichepop", asked: "q", sent_at: 1, user_id: "u" });
  helpers.savePending("c", { description: "d", request_id: "r5", kind: "product", subject: "pagepulse.dev", compare_with: ["Pingward"] }, "u", 1, storage);
  assert.deepEqual(helpers.readPending("c", "u", 2, storage)?.compare_with, ["Pingward"]);
});

test("demo, rules 14, 15 and 17 (task #46 C, D): an unknown product is asked about; the description changed to carry its website, or to say what it is, starts it; nothing usable is 分析谁; two products side by side start at once under their names; a found comparison starts, a guessed one is confirmed with who it is compared with", async () => {
  const { list, helpers } = load({ demo: true });
  const ask = async (request: Parameters<typeof list.createReport>[0]) => {
    try {
      return { made: await list.createReport(request) };
    } catch (error) {
      return { error: helpers.newReportError(error) };
    }
  };
  const first = await ask({ description: "帮我看看 Nichepop 这个产品", request_id: "d14-1", locale: "zh" });
  assert.ok(first.error?.code === "ASK_SITE");
  assert.equal(first.error.message, "没找到 Nichepop 的网站，发一下网址，或者说一句它是做什么的。");
  assert.equal(first.error.product, "Nichepop");
  // Task #46 D: the whole changed description comes again, no `earlier` or `asked`.
  const bySite = await ask({ description: "帮我看看 Nichepop 这个产品，nichepop.com", request_id: "d14-2", locale: "zh" });
  assert.equal(bySite.made?.subject, "nichepop.com");
  const byWhat = await ask({ description: "分析 Vexorlumi 这个产品，一个 AI 记账工具", request_id: "d14-3", locale: "zh" });
  assert.equal(byWhat.made?.subject, "Vexorlumi");
  const nothing = await ask({ description: "嗯", request_id: "d14-4", locale: "zh" });
  assert.equal(nothing.error?.code, "INVALID");
  // Rule 17 (task #46 C): no main one, both named: it starts at once, titled with the two names.
  const pair = await ask({ description: "Figma 和 Sketch 选哪个", request_id: "d17-1", locale: "zh" });
  assert.equal(pair.made?.subject, "Figma 和 Sketch");
  const pairEn = await ask({ description: "Figma or Sketch for a small team?", request_id: "d17-2", locale: "en" });
  assert.equal(pairEn.made?.subject, "Figma and Sketch");
  // Rule 15: a comparison with a main subject whose site a search found starts at once; one guessed is
  // confirmed, and the question says who it is compared with.
  const compare = await ask({ description: "PagePulse 和 Pingward 比一下", request_id: "d14-5", locale: "zh" });
  assert.equal(compare.made?.subject, "pagepulse.dev");
  const guessed = await ask({ description: "Statusly 和 Pingward 比一下", request_id: "d14-6", locale: "zh" });
  assert.ok(guessed.error?.code === "CONFIRM_SUBJECT");
  assert.equal(guessed.error.message, "是要分析 Statusly（statusly.io），和 Pingward 比吗？");
  assert.deepEqual(guessed.error.confirmed.compare_with, ["Pingward"]);
});

test("the new report dialog, task #46 D: 「没找到网站」 shows in red under the description, as 「看不出分析谁」 does; no answer box, no 「你写的 / 改描述」; the changed description is sent whole, without earlier/asked; one send at a time", async () => {
  const { readFileSync } = await import("node:fs");
  const path = await import("node:path");
  const dialog = readFileSync(path.join(process.cwd(), "components/daily-reports/new-report-dialog.tsx"), "utf8");
  // The same red line under the box as an unclear subject, with the backend's words.
  // The words are the page's own (the backend's `message` is for Ask AI and Feishu, where the reader answers it), with the product's name.
  assert.match(dialog, /failure\?\.code === "INVALID" \? \(failure\.message \?\? t\.errors\.INVALID\) : failure\?\.code === "ASK_SITE" \? t\.askSite\(failure\.product\) : null/);
  assert.equal(zh.dailyReports.create.askSite("vexorlumi"), "没找到 vexorlumi 的网站。在描述里补上网址，或者写一句它是做什么的。");
  assert.equal(zh.dailyReports.create.askSite(), "没找到它的网站。在描述里补上网址，或者写一句它是做什么的。");
  assert.equal(en.dailyReports.create.askSite("vexorlumi"), "Couldn't find vexorlumi's website. Add its address to the description, or say what it does.");
  assert.equal(en.dailyReports.create.askSite(), "Its website couldn't be found. Add its address to the description, or say what it does.");
  assert.match(dialog, /if \(reason\.code === "INVALID" \|\| reason\.code === "ASK_SITE"\) setTimeout\(\(\) => input\.current\?\.focus\(\), 0\)/);
  // Changing the description takes the line away.
  assert.match(dialog, /if \(failure\?\.code === "INVALID" \|\| failure\?\.code === "CONFIRM_SUBJECT" \|\| failure\?\.code === "ASK_SITE"\) setFailure\(null\)/);
  // Nothing of the answer box is left, and nothing is sent besides the description.
  for (const gone of ["earlier", "asked:", "answerBox", "editDescription", "siteYours", "siteAnswer", "siteSend", "new-report-site-answer"]) assert.ok(!dialog.includes(gone), gone);
  assert.match(dialog, /const key = text\.trim\(\)/);
  assert.match(dialog, /\.\.\.\(confirm\?\.compare_with\?\.length \? \{ compare_with: confirm\.compare_with \} : \{\}\)/);
  assert.match(dialog, /if \(sending\.current\) return/);
});

test("cancelling a new report drops its request (joint run 2026-12-15): the signal reaches fetch, and an aborted request makes nothing; a 202 that came first stays", async () => {
  const { list } = load();
  const seen: (AbortSignal | null | undefined)[] = [];
  globalThis.fetch = ((_url: string, init?: RequestInit) => {
    seen.push(init?.signal);
    return new Promise<Response>((resolve, reject) => {
      const answer = setTimeout(() => resolve(new Response(JSON.stringify({ code: 200, msg: "ok", data: { id: "rpt_x", status: "generating" } }), { status: 202, headers: { "content-type": "application/json" } })), 50);
      init?.signal?.addEventListener("abort", () => {
        clearTimeout(answer);
        reject(new DOMException("aborted", "AbortError"));
      });
    });
  }) as typeof fetch;
  // Cancelled while the backend reads: rejected, nothing comes back.
  const controller = new AbortController();
  const cancelled = list.createReport({ description: "看看 Superlist", request_id: "c1" }, { signal: controller.signal });
  controller.abort();
  await assert.rejects(cancelled, (error) => (error as Error).name === "AbortError");
  assert.equal(seen[0], controller.signal);
  // Answered 202 before any cancel: the report has started and is returned.
  const kept = new AbortController();
  const made = await list.createReport({ description: "看看 Superlist", request_id: "c2" }, { signal: kept.signal });
  kept.abort();
  assert.equal(made.id, "rpt_x");
});

test("the new report dialog drops its request on Cancel, Esc, a click outside, the close button or leaving the page, and the reports page reads the list again in case it had just started; nothing is kept to send again", async () => {
  const { readFileSync } = await import("node:fs");
  const path = await import("node:path");
  const dialog = readFileSync(path.join(process.cwd(), "components/daily-reports/new-report-dialog.tsx"), "utf8");
  // Every close of the dialog (Cancel, Esc, outside, ×) goes through close(), which aborts.
  assert.match(dialog, /const close = \(\) => \{\s*closed\.current = true\s*abandonRequest\(inFlight, abandonedHook\.current\)\s*onClose\(\)/);
  assert.match(dialog, /<Dialog open onOpenChange=\{\(next\) => !next && close\(\)\}>/);
  assert.match(dialog, /<button type="button" onClick=\{close\}/);
  // Leaving the page unmounts it: the same.
  assert.match(dialog, /return \(\) => abandonRequest\(request, hook\.current\)/);
  // Every send (the description, the answer to the site question, 「是，生成」) carries the signal.
  assert.match(dialog, /const started = createReport\(sent, \{ signal: controller\.signal \}\)/);
  assert.match(dialog, /if \(controller\.signal\.aborted \|\| closed\.current\) return/);
  // No longer kept to be sent again on the next visit.
  assert.ok(!/savePending\(/.test(dialog));
  // The button shows it is on its way while the backend reads (5–20 s).
  assert.match(dialog, /\{busy \? <Loader2 className="h-3\.5 w-3\.5 animate-spin" \/>/);
  const page = readFileSync(path.join(process.cwd(), "components/daily-reports/pages.tsx"), "utf8");
  assert.match(page, /onAbandoned=\{\(\) => \{\s*void refresh\(\)/);
  // An old record sent again is dropped when the page is left, too.
  assert.match(page, /const sent = createReport\(pending, \{ signal: controller\.signal \}\)/);
  assert.match(page, /useEffect\(\(\) => \(\) => resendAbort\.current\?\.abort\(\), \[\]\)/);
});

/* ---------- Generating a failed or stopped report again, in place: POST /reports/:id/retry ---------- */

test("retry in place: POST /reports/:id/retry with the request id; the same report comes back being written", async () => {
  const { list, helpers } = load();
  const calls = respond(202, { id: "rpt_failed", kind: "product", subject: "obsidian", status: "generating", actions: ["stop", "delete"], run_id: "run_new", conversation_id: "conv_1", created_at: "2026-12-01T00:00:00Z" });
  const retried = await helpers.retryInPlace("rpt_failed", "req-1", (id, request) => list.retryReport(id, request));
  assert.equal(retried.id, "rpt_failed");
  assert.equal(retried.status, "generating");
  assert.equal(retried.run_id, "run_new");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://api.example.com/api/v1/reports/rpt_failed/retry");
  assert.equal(calls[0].init?.method, "POST");
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), { request_id: "req-1" });
});

test("retry in place refused (402, 409 not failed, 409 busy, a bare 404, another error, timeout): it rejects and nothing else is made or deleted", async () => {
  const { list, helpers, api } = load();
  // Every refusal, an old router's bare 404 included, is one call to /retry and nothing more.
  const errors = [
    new api.ApiError("credits", 402, 402, { code: "INSUFFICIENT_CREDITS", need: 20, balance: 5 }),
    new api.ApiError("conflict", 409, 409, { code: "REPORT_NOT_FAILED" }),
    new api.ApiError("busy", 409, 409, { code: "BUSY" }),
    new api.ApiError("http 404", 404, 404, undefined),
    new Error("offline"),
  ];
  for (const error of errors) {
    let calls = 0;
    await assert.rejects(helpers.retryInPlace("rpt_f", "r", async () => { calls++; throw error; }), (e) => e === error);
    assert.equal(calls, 1);
  }
  const calls: Call[] = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return new Response("404 page not found", { status: 404, headers: { "content-type": "text/plain" } });
  }) as typeof fetch;
  await assert.rejects(helpers.retryInPlace("rpt_old", "r", (id, request) => list.retryReport(id, request)));
  assert.deepEqual(calls.map((c) => `${c.init?.method} ${c.url}`), ["POST https://api.example.com/api/v1/reports/rpt_old/retry"]);
  await assert.rejects(helpers.retryInPlace("rpt_f", "r", () => new Promise<never>(() => undefined), 15), (e) => e instanceof helpers.NewReportTimeout);
  assert.deepEqual(helpers.newReportError(errors[0]), { code: "INSUFFICIENT_CREDITS", need: 20, balance: 5 });
  assert.deepEqual(helpers.newReportError(errors[1]), { code: "REPORT_NOT_FAILED" });
  assert.equal("retryFailedReport" in helpers, false);
  assert.equal("canRetryReport" in helpers, false);
});

test("a retry or a stop refused with 404 means the report is gone", () => {
  const { helpers, api } = load();
  assert.equal(helpers.reportGone(new api.ApiError("not found", 404, 404, { code: "NOT_FOUND" })), true);
  assert.equal(helpers.reportGone(new api.ApiError("http 404", 404, 404, undefined)), true);
  assert.equal(helpers.reportGone(new api.ApiError("credits", 402, 402, { code: "INSUFFICIENT_CREDITS" })), false);
});

/* ---------- Stopping a report: POST /reports/:id/stop ---------- */

test("stop: POST /reports/:id/stop, answered with the report stopped (canceled) and what may be done with it now", async () => {
  const { list } = load();
  const calls = respond(200, { id: "rpt_g", kind: "market", subject: "AI video", status: "canceled", actions: ["retry", "delete"], created_at: "2026-12-01T00:00:00Z" });
  const stopped = await list.stopReport("rpt_g");
  assert.equal(stopped.status, "canceled");
  assert.deepEqual(list.reportActions(stopped), ["retry", "delete"]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://api.example.com/api/v1/reports/rpt_g/stop");
  assert.equal(calls[0].init?.method, "POST");
});

test("stop refused with 409 REPORT_NOT_RUNNING keeps its code (the page reads the report again)", async () => {
  const { list } = load();
  const { errorCode } = require("../lib/api/client") as typeof import("../lib/api/client");
  respond(409, { code: "REPORT_NOT_RUNNING" });
  await assert.rejects(list.stopReport("rpt_r"), (e) => errorCode(e) === "REPORT_NOT_RUNNING");
});

test("demo: stop, then generate again in place, then ready; stopping or generating again in the wrong state is refused like the backend", async () => {
  const { list } = load({ demo: true });
  const { errorCode } = require("../lib/api/client") as typeof import("../lib/api/client");
  const made = await list.createReport({ description: "linear.app", request_id: "demo-stop-1", locale: "en" });
  assert.equal(made.status, "generating");
  const stopped = await list.stopReport(made.id, "en");
  assert.equal(stopped.status, "canceled");
  assert.deepEqual(list.reportActions(stopped), ["retry", "delete"]);
  // Stopping again answers the same; the list shows it stopped, in its place.
  assert.equal((await list.stopReport(made.id, "en")).status, "canceled");
  assert.equal((await list.listAllReports({}, "en")).find((r) => r.id === made.id)?.status, "canceled");
  const again = await list.retryReport(made.id, "req-x", "en");
  assert.equal(again.id, made.id);
  assert.equal(again.status, "generating");
  const realNow = Date.now;
  Date.now = () => realNow() + list.DEMO_WRITE_MS + 1;
  try {
    const ready = await list.getAnyReport(made.id, "en");
    assert.ok(ready && ready.kind !== "daily");
    assert.equal(ready.oneOff.status, "ready");
    assert.ok(ready.oneOff.report);
    await assert.rejects(list.stopReport(made.id, "en"), (e) => errorCode(e) === "REPORT_NOT_RUNNING");
    await assert.rejects(list.retryReport(made.id, "req-y", "en"), (e) => errorCode(e) === "REPORT_NOT_FAILED");
  } finally {
    Date.now = realNow;
  }
});
