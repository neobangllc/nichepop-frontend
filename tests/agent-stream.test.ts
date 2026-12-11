import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

// The Ask AI page follows a run over server-sent events (backend docs/agent-platform.md) and folds
// each event into the message it belongs to (lib/data/chat.ts).

import { applyRunEvent, failRun, isEmptyReply, isHiddenReply, isOffer, newRun, runPhase, shownNotices, stepDetail, WRITING_AFTER_MS, type ChatMessage } from "../lib/data/chat";
import type { RunEvent } from "../lib/api/agent";
import { followRun, readSse, StreamLostError } from "../lib/api/run-stream";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function body(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
}

const sse = (id: number, type: string, data: unknown) => `id: ${id}\nevent: ${type}\ndata: ${JSON.stringify(data)}\n\n`;

test("SSE: events split across chunks, CRLF lines, keep-alive comments and multi-line data", async () => {
  const stream = body(['id: 1\r\nevent: run.created\r\nda', 'ta: {"run_id":"r1"}\r\n\r\n: keep-alive\n\n', "id: 2\nevent: message.delta\ndata: {\"delta\":\ndata: \"hi\"}\n\n"]);
  const seen = [];
  for await (const message of readSse(stream)) seen.push(message);
  assert.deepEqual(seen, [
    { id: "1", event: "run.created", data: '{"run_id":"r1"}' },
    { id: "2", event: "message.delta", data: '{"delta":\n"hi"}' },
  ]);
});

test("a dropped stream is picked up after the last event it showed, until the run ends", async () => {
  const types: string[] = [];
  const reopened: [string, string][] = [];
  const first = new Response(body([sse(1, "run.created", { run_id: "run_7" }), sse(2, "tool.started", { id: "t1", tool: "serp_top" })]));
  await followRun(first, {
    onMessage: (message) => types.push(message.type),
    reopen: async (runId, after) => {
      reopened.push([runId, after]);
      return new Response(body([sse(3, "tool.completed", { id: "t1", tool: "serp_top" }), sse(4, "run.completed", { credits_charged: 1 })]));
    },
    wait: async () => {},
  });
  assert.deepEqual(reopened, [["run_7", "2"]]);
  assert.deepEqual(types, ["run.created", "tool.started", "tool.completed", "run.completed"]);
});

test("a stream that drops before the run is known, or keeps dropping, is lost", async () => {
  const noRun = new Response(body([": keep-alive\n\n"]));
  await assert.rejects(followRun(noRun, { onMessage: () => {}, reopen: async () => new Response(null), wait: async () => {} }), StreamLostError);

  let reopens = 0;
  const started = new Response(body([sse(1, "run.created", { run_id: "run_8" })]));
  await assert.rejects(
    followRun(started, { onMessage: () => {}, reopen: async () => (reopens++, new Response(body([]))), retries: 2, wait: async () => {} }),
    StreamLostError,
  );
  assert.equal(reopens, 2);
});

test("sending streams the reply from POST .../messages; a refusal keeps its code", async () => {
  process.env.NEXT_PUBLIC_API_BASE_URL = "https://api.example.com/api/v1";
  delete process.env.NEXT_PUBLIC_DEMO_MODE;
  for (const mod of ["../lib/env", "../lib/api", "../lib/auth", "../lib/demo", "../lib/api/client", "../lib/api/agent", "../lib/api/reports"]) {
    delete require.cache[require.resolve(mod)];
  }
  const agent: typeof import("../lib/api/agent") = require("../lib/api/agent");
  const reports: typeof import("../lib/api/reports") = require("../lib/api/reports");
  const client: typeof import("../lib/api/client") = require("../lib/api/client");

  const calls: { url: string; init?: RequestInit }[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    return new Response(body([sse(1, "run.created", { run_id: "r1" }), sse(2, "message.delta", { delta: "Hello" }), sse(3, "unknown.event", {}), sse(4, "run.completed", {})]), {
      headers: { "content-type": "text/event-stream" },
    });
  }) as typeof fetch;
  const events: RunEvent[] = [];
  await agent.streamMessage("c1", "how do I pick a niche?", "req-1", { onEvent: (event) => events.push(event) });
  assert.equal(calls[0].url, "https://api.example.com/api/v1/agent/platform/conversations/c1/messages");
  assert.equal(calls[0].init?.method, "POST");
  assert.equal((calls[0].init?.headers as Record<string, string>).Accept, "text/event-stream");
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), { content: "how do I pick a niche?", request_id: "req-1", mode: "ask" });
  assert.deepEqual(events.map((e) => e.type), ["run.created", "message.delta", "run.completed"]);

  await reports.streamReport("c1", "keyword", "driftbound codes", "req-2", { onEvent: () => {} });
  assert.equal(calls[1].url, "https://api.example.com/api/v1/agent/platform/conversations/c1/reports");
  assert.deepEqual(JSON.parse(String(calls[1].init?.body)), { kind: "keyword", subject: "driftbound codes", request_id: "req-2" });

  // The reader's language goes with a message and a report (backend #168).
  await agent.streamMessage("c1", "Raycast", "req-4", { onEvent: () => {}, locale: "zh" });
  assert.deepEqual(JSON.parse(String(calls[2].init?.body)), { content: "Raycast", request_id: "req-4", mode: "ask", locale: "zh" });
  await reports.streamReport("c1", "product", "raycast.com", "req-5", { onEvent: () => {}, locale: "en" });
  assert.deepEqual(JSON.parse(String(calls[3].init?.body)), { kind: "product", subject: "raycast.com", request_id: "req-5", locale: "en" });

  // The box's mode goes with the question (2026-12-11); a card's report names the offer it came from.
  await agent.streamMessage("c1", "notion.com", "req-6", { onEvent: () => {} }, "report");
  assert.deepEqual(JSON.parse(String(calls[4].init?.body)), { content: "notion.com", request_id: "req-6", mode: "report" });
  await reports.streamReport("c1", "market", "AI 笔记", "req-7", { onEvent: () => {} }, { offerMessageId: "msg-offer" });
  assert.deepEqual(JSON.parse(String(calls[5].init?.body)), { kind: "market", subject: "AI 笔记", request_id: "req-7", offer_message_id: "msg-offer" });

  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ code: 402, msg: "not enough credits", data: { code: "INSUFFICIENT_CREDITS", need: 7, balance: 3 } }), {
      status: 402,
      headers: { "content-type": "application/json" },
    })) as typeof fetch;
  const error = await reports.streamReport("c1", "keyword", "x", "req-3", { onEvent: () => {} }).catch((failure: unknown) => failure);
  assert.equal(client.errorCode(error), "INSUFFICIENT_CREDITS");
  assert.deepEqual((error as { data: unknown }).data, { code: "INSUFFICIENT_CREDITS", need: 7, balance: 3 });
});

let seq = 0;
const ev = <T extends RunEvent["type"]>(type: T, data: Extract<RunEvent, { type: T }>["data"]) => ({ id: String(++seq), type, data }) as RunEvent;

test("a reply streams its text, its lookups and their charges, and its sources", () => {
  let messages: ChatMessage[] = [{ id: "m1", role: "ai", type: "text", text: "", sources: [], ...newRun() }];
  const events = [
    ev("run.created", { run_id: "r1" }),
    ev("tool.started", { id: "t1", tool: "nichepop.keyword_metrics", detail: '{"keyword":"uptime monitor"}' }),
    ev("credits.charged", { tool: "keyword_metrics", credits: 1, credits_charged: 1 }),
    ev("tool.completed", { id: "t1", tool: "nichepop.keyword_metrics" }),
    ev("message.delta", { delta: "Demand is " }),
    ev("message.delta", { delta: "steady." }),
    ev("source.added", { url: "https://example.com" }),
    ev("source.added", { url: "https://example.com" }),
    ev("run.notice", { code: "ROUND_LIMIT" }),
    ev("message.completed", { content: "Demand is steady." }),
    ev("run.completed", { credits_charged: 2 }),
  ];
  for (const event of events) messages = applyRunEvent(messages, "m1", event);
  const reply = messages[0];
  assert.ok(reply.role === "ai" && reply.type === "text");
  assert.equal(reply.runId, "r1");
  assert.equal(reply.text, "Demand is steady.");
  assert.deepEqual(reply.steps, [{ id: "t1", tool: "nichepop.keyword_metrics", detail: "uptime monitor", status: "done", credits: 1 }]);
  assert.deepEqual(reply.sources, ["https://example.com"]);
  assert.deepEqual(reply.notices, ["ROUND_LIMIT"]);
  assert.equal(reply.status, "done");
  assert.equal(reply.points, 2);
});

test("answer first, then suggest: the reply stays, the offer goes under it once, and the reply still ends with its cost", () => {
  const offer = { kind: "product" as const, subject: "pagepulse.dev", estimate_credits: [7, 10] as [number, number], kinds: ["product" as const, "market" as const] };
  let messages: ChatMessage[] = [
    { id: "q", role: "user", text: "PagePulse 这个产品怎么样" },
    { id: "m1", role: "ai", type: "text", text: "", sources: [], ...newRun() },
  ];
  for (const event of [
    ev("run.created", { run_id: "r1" }),
    ev("message.delta", { delta: "PagePulse is " }),
    ev("message.delta", { delta: "growing." }),
    ev("source.added", { url: "https://pagepulse.dev/pricing" }),
    ev("message.completed", { content: "PagePulse is growing." }),
    ev("report.offer", offer),
    // A repeated offer (a reconnect replays events after the last one shown) is not shown twice.
    ev("report.offer", offer),
    ev("run.completed", { credits_charged: 1 }),
  ]) {
    messages = applyRunEvent(messages, "m1", event);
  }
  assert.deepEqual(messages.map((m) => m.id), ["q", "m1", "m1-offer-product:pagepulse.dev"]);
  const [, reply, card] = messages;
  assert.ok(reply.role === "ai" && reply.type === "text");
  assert.deepEqual([reply.text, reply.sources, reply.status, reply.points, reply.runId], ["PagePulse is growing.", ["https://pagepulse.dev/pricing"], "done", 1, "r1"]);
  assert.deepEqual(card, { id: "m1-offer-product:pagepulse.dev", role: "ai", type: "offer", offer, kind: "product" });

  // A later message is not pushed out of order: the offer goes right under its reply.
  const later: ChatMessage[] = [
    { id: "m2", role: "ai", type: "text", text: "Answer.", sources: [], ...newRun() },
    { id: "next", role: "user", text: "next" },
  ];
  assert.deepEqual(applyRunEvent(later, "m2", ev("report.offer", offer)).map((m) => m.id), ["m2", "m2-offer-product:pagepulse.dev", "next"]);
  // Two subjects in one run: two offers, in the order they came.
  const market = { ...offer, kind: "market" as const, subject: "uptime monitoring" };
  const both = applyRunEvent(applyRunEvent(later, "m2", ev("report.offer", offer)), "m2", ev("report.offer", market));
  assert.deepEqual(both.map((m) => m.id), ["m2", "m2-offer-product:pagepulse.dev", "m2-offer-market:uptime monitoring", "next"]);

  // A reply that failed or was stopped after the offer keeps both, as the saved conversation does.
  const stopped = applyRunEvent(applyRunEvent(later, "m2", ev("report.offer", offer)), "m2", ev("run.canceled", { code: "CANCELLED" }));
  assert.deepEqual(stopped.map((m) => (m.role === "ai" && m.type === "text" ? `text:${m.status}` : m.id)), ["text:canceled", "m2-offer-product:pagepulse.dev", "next"]);
});

test("asked for a report outright, the empty reply keeps its run but is not shown, and nothing is charged", () => {
  const offer = { kind: "keyword" as const, subject: "driftbound codes", estimate_credits: [5, 7] as [number, number], kinds: ["keyword" as const, "idea" as const] };
  let messages: ChatMessage[] = [{ id: "m1", role: "ai", type: "text", text: "", sources: [], ...newRun() }];
  messages = applyRunEvent(messages, "m1", ev("run.created", { run_id: "r1" }));
  messages = applyRunEvent(messages, "m1", ev("report.offer", offer));
  // Until the run ends the reply is still the running message: the stop button stays.
  assert.ok(messages[0].role === "ai" && messages[0].type === "text" && messages[0].status === "running");
  for (const event of [ev("run.completed", { credits_charged: 0 }), ev("report.offer", offer)]) messages = applyRunEvent(messages, "m1", event);
  const [reply, card] = messages;
  assert.equal(messages.length, 2);
  assert.ok(reply.role === "ai" && reply.type === "text");
  assert.deepEqual([reply.status, reply.points, isEmptyReply(reply)], ["done", 0, true]);
  // Only product and market reports are offered now: a subject the backend files under keyword (or idea) is offered as a market report.
  assert.deepEqual(card, { id: "m1-offer-keyword:driftbound codes", role: "ai", type: "offer", offer, kind: "market" });

  // Deltas that arrive after the offer still land in the reply, which then shows.
  const late = applyRunEvent(applyRunEvent([{ id: "m", role: "ai", type: "text", text: "", sources: [], ...newRun() }], "m", ev("report.offer", offer)), "m", ev("message.delta", { delta: "Hi" }));
  assert.ok(!isEmptyReply(late[0]));
  // A stopped one shows that it stopped.
  const stopped = applyRunEvent(applyRunEvent([{ id: "m", role: "ai", type: "text", text: "", sources: [], ...newRun() }], "m", ev("report.offer", offer)), "m", ev("run.canceled", {}));
  assert.ok(!isEmptyReply(stopped[0]));
});

test("a monitor offer goes under its reply like a report offer, once, and asked for outright stands alone", () => {
  const offer = { subject: "Raycast", prompt: "Raycast 有什么新讨论" };
  let messages: ChatMessage[] = [
    { id: "q", role: "user", text: "最近有人在讨论 Raycast 吗" },
    { id: "m1", role: "ai", type: "text", text: "", sources: [], ...newRun() },
    { id: "later", role: "user", text: "next" },
  ];
  for (const event of [
    ev("run.created", { run_id: "r1" }),
    ev("message.delta", { delta: "有几条。" }),
    ev("message.completed", { content: "有几条新帖子。" }),
    ev("monitor.offer", offer),
    // Replayed after a reconnect: not shown twice.
    ev("monitor.offer", { ...offer }),
    ev("run.completed", { credits_charged: 1 }),
  ]) {
    messages = applyRunEvent(messages, "m1", event);
  }
  assert.deepEqual(messages.map((m) => m.id), ["q", "m1", "m1-offer-monitor:Raycast", "later"]);
  const [, reply, card] = messages;
  assert.ok(reply.role === "ai" && reply.type === "text");
  assert.deepEqual([reply.text, reply.status, reply.points, isEmptyReply(reply)], ["有几条新帖子。", "done", 1, false]);
  assert.ok(card.role === "ai" && card.type === "monitor_offer");
  // No monitor made from it yet; the event named no saved message, so none is sent on create.
  assert.deepEqual(card, { id: "m1-offer-monitor:Raycast", role: "ai", type: "monitor_offer", offer, monitor: null });
  // The live event names the message it was saved as: that is what a monitor made from the card sends (rule 1).
  const named = applyRunEvent([{ id: "m2", role: "ai", type: "text", text: "", sources: [], ...newRun() }], "m2", ev("monitor.offer", { ...offer, message_id: "msg_42" } as never));
  assert.ok(named[1].role === "ai" && named[1].type === "monitor_offer" && named[1].offerMessageId === "msg_42");
  assert.ok(isOffer(card));

  // An offer without its subject or prompt is not shown; the reply goes on.
  assert.equal(applyRunEvent(messages, "m1", ev("monitor.offer", { subject: "", prompt: "x" } as never)), messages);

  // Only an offer the page cannot read, and no answer: no empty bubble once the run ends; while it runs, "getting started" shows.
  let bad: ChatMessage[] = [{ id: "q", role: "user", text: "每天提醒我" }, { id: "m4", role: "ai", type: "text", text: "", sources: [], ...newRun() }];
  bad = applyRunEvent(bad, "m4", ev("run.created", { run_id: "r4" }));
  bad = applyRunEvent(bad, "m4", ev("monitor.offer", { subject: "Raycast" } as never));
  assert.equal(bad.length, 2);
  assert.equal(isHiddenReply(bad, 1), false);
  bad = applyRunEvent(bad, "m4", ev("run.completed", { credits_charged: 0 }));
  assert.equal(isHiddenReply(bad, 1), true);
  // A stopped or failed one still shows how it ended; one with text always shows.
  assert.equal(isHiddenReply(applyRunEvent(bad, "m4", ev("run.canceled", {})), 1), false);
  assert.equal(isHiddenReply(messages, 1), false);

  // Ended with no text and no lookups, but charged, with a notice or with sources: it shows, with its points and a retry.
  const ended = (...events: RunEvent[]) =>
    events.reduce<ChatMessage[]>((list, event) => applyRunEvent(list, "m5", event), [{ id: "q5", role: "user", text: "?" }, { id: "m5", role: "ai", type: "text", text: "", sources: [], ...newRun() }]);
  assert.equal(isHiddenReply(ended(ev("run.completed", { credits_charged: 1 })), 1), false);
  assert.equal(isHiddenReply(ended(ev("run.notice", { code: "CREDIT_CAP" }), ev("run.completed", { credits_charged: 0 })), 1), false);
  // The research limit is only for the record (backend #190): it does not keep an empty reply on the page.
  assert.equal(isHiddenReply(ended(ev("run.notice", { code: "RESEARCH_STOPPED" }), ev("run.completed", { credits_charged: 0 })), 1), true);
  assert.equal(isHiddenReply(ended(ev("source.added", { url: "https://x.test" }), ev("run.completed", { credits_charged: 0 })), 1), false);
  assert.equal(isHiddenReply(ended(ev("run.completed", { credits_charged: 0 })), 1), true);
  // Charged with an offer under it: it shows too, so the points are not lost.
  assert.equal(isHiddenReply(applyRunEvent(ended(ev("run.completed", { credits_charged: 1 })), "m5", ev("monitor.offer", offer)), 1), false);

  // Asked for something on a schedule: the offer alone, the empty reply done and not charged.
  let alone: ChatMessage[] = [{ id: "m2", role: "ai", type: "text", text: "", sources: [], ...newRun() }];
  for (const event of [ev("run.created", { run_id: "r2" }), ev("monitor.offer", { ...offer, schedule: "daily", hour: 9, minute: 0 }), ev("run.completed", { credits_charged: 0 })]) {
    alone = applyRunEvent(alone, "m2", event);
  }
  assert.deepEqual(alone.map((m) => m.id), ["m2", "m2-offer-monitor:Raycast"]);
  // The card stands for the empty reply, while it runs and after.
  assert.equal(isHiddenReply(alone, 0), true);
  assert.ok(isEmptyReply(alone[0]));
  assert.ok(alone[0].role === "ai" && alone[0].type === "text" && alone[0].points === 0);
  // Stopped or failed before anything else: the reply shows how it ended, with the offer under it.
  const stopped = applyRunEvent(alone, "m2", ev("run.canceled", { code: "CANCELLED" }));
  assert.ok(!isEmptyReply(stopped[0]));
  const failed = applyRunEvent(applyRunEvent([{ id: "m3", role: "ai", type: "text", text: "", sources: [], ...newRun() }], "m3", ev("monitor.offer", offer)), "m3", ev("run.failed", { code: "TIMEOUT" }));
  assert.deepEqual(failed.map((m) => m.id), ["m3", "m3-offer-monitor:Raycast"]);
  assert.ok(!isEmptyReply(failed[0]));
});

test("a report collects its steps, then the report and its follow-ups; a failed one shows the refund", () => {
  let messages: ChatMessage[] = [{ id: "r", role: "report", kind: "keyword", subject: "driftbound codes", ...newRun() }, { id: "later", role: "user", text: "next" }];
  const report = { id: "rpt_1", kind: "keyword", query: "driftbound codes" } as never;
  for (const event of [
    ev("tool.started", { id: "a", tool: "serp_top", detail: '{"keyword":"driftbound codes"}' }),
    ev("tool.started", { id: "b", tool: "serp_top", detail: '{"keyword":"driftbound wiki"}' }),
    ev("credits.charged", { tool: "serp_top", credits: 1, credits_charged: 1 }),
    ev("tool.completed", { id: "b", tool: "serp_top" }),
    ev("tool.completed", { id: "a", tool: "serp_top", error: "serp_top limit reached: at most 6 serp_top calls per reply" }),
    ev("report.completed", { report_id: "rpt_1", report }),
    ev("report.followup", { report_id: "rpt_1", follow_ups: ["Who ranks now?"] }),
    ev("report.followup", { report_id: "rpt_1", follow_ups: ["Who ranks now?"] }),
    ev("run.completed", { report_id: "rpt_1", credits_charged: 3 }),
  ]) {
    messages = applyRunEvent(messages, "r", event);
  }
  const [done, followUp, later] = messages;
  assert.ok(done.role === "report");
  assert.deepEqual(done.steps.map((s) => [s.id, s.status, s.credits]), [["a", "skipped", 0], ["b", "done", 1]]);
  assert.equal(done.report, report);
  assert.equal(done.reportId, "rpt_1");
  assert.equal(done.points, 3);
  assert.deepEqual(followUp, { id: "r-followup", role: "ai", type: "followup", kind: "keyword", reportId: "rpt_1", followUps: ["Who ranks now?"] });
  assert.equal(later.id, "later");

  let failed: ChatMessage[] = [{ id: "r", role: "report", kind: "idea", subject: "x", ...newRun() }];
  failed = applyRunEvent(failed, "r", ev("tool.started", { id: "a", tool: "reddit_search" }));
  failed = applyRunEvent(failed, "r", ev("run.failed", { code: "TIMEOUT", credits_refunded: 4 }));
  failed = applyRunEvent(failed, "r", ev("credits.refunded", { credits: 1 }));
  const [ended] = failed;
  assert.ok(ended.role === "report");
  assert.equal(ended.status, "failed");
  assert.deepEqual(ended.error, { code: "TIMEOUT" });
  assert.equal(ended.refunded, 5);
  assert.equal(ended.steps[0].status, "error");
});

test("a run refused before it started fails with the reason; a finished one is left alone", () => {
  const running: ChatMessage[] = [{ id: "m", role: "ai", type: "text", text: "", sources: [], ...newRun() }];
  const [refused] = failRun(running, "m", { code: "INSUFFICIENT_CREDITS", need: 7, balance: 3 });
  assert.ok(refused.role === "ai" && refused.type === "text" && refused.status === "failed");
  assert.deepEqual(refused.error, { code: "INSUFFICIENT_CREDITS", need: 7, balance: 3 });

  const finished = applyRunEvent(running, "m", ev("run.completed", {}));
  assert.equal(failRun(finished, "m", { code: "STREAM_LOST" })[0], finished[0]);
});

test("a step reads as its keyword or query, not its JSON", () => {
  assert.equal(stepDetail('{"keyword":"driftbound codes","limit":20}'), "driftbound codes");
  assert.equal(stepDetail('{"site":"a.com","competitor":"b.com"}'), "a.com");
  assert.equal(stepDetail("best uptime tools"), "best uptime tools");
  assert.equal(stepDetail(""), "");
  assert.equal(stepDetail("x".repeat(100)).length, 80);
});

test("a lookup still running when the reader stops is shown as stopped, one when the run fails as failed", () => {
  const start = (): ChatMessage[] => [{ id: "m", role: "ai", type: "text", text: "", sources: [], ...newRun() }];
  const running = applyRunEvent(applyRunEvent(start(), "m", ev("tool.started", { id: "t1", tool: "nichepop.reddit_search", detail: "raycast" })), "m", ev("tool.started", { id: "t2", tool: "nichepop.x_search", detail: "raycast" }));
  const oneDone = applyRunEvent(running, "m", ev("tool.completed", { id: "t1", tool: "nichepop.reddit_search" }));
  const stopped = applyRunEvent(oneDone, "m", ev("run.canceled", { code: "CANCELLED" }));
  assert.ok(stopped[0].role === "ai" && stopped[0].type === "text");
  assert.deepEqual(stopped[0].steps.map((s) => s.status), ["done", "stopped"]);
  const failed = applyRunEvent(oneDone, "m", ev("run.failed", { code: "PROVIDER_ERROR" }));
  assert.ok(failed[0].role === "ai" && failed[0].type === "text");
  assert.deepEqual(failed[0].steps.map((s) => s.status), ["done", "error"]);
});

test("a page the analyst read is shown as its site and path, not the full URL", () => {
  assert.equal(stepDetail("https://www.raycast.com/pricing"), "raycast.com/pricing");
  assert.equal(stepDetail("https://hn.algolia.com/api/v1/search?tags=comment,story_49187337&hitsPerPage=7"), "hn.algolia.com/api/v1/search");
  assert.equal(stepDetail('{"url":"https://raycast.com/"}'), "raycast.com");
  assert.equal(stepDetail("raycast.com"), "raycast.com");
});

test("steps cut by the research budget are skipped, not failed: backend #189 outcome and older limit errors (#190)", () => {
  const steps = (...events: RunEvent[]) =>
    events.reduce<ChatMessage[]>((list, event) => applyRunEvent(list, "m", event), [{ id: "m", role: "ai", type: "text", text: "", sources: [], ...newRun() }])[0] as Extract<ChatMessage, { role: "ai"; type: "text" }>;
  const reply = steps(
    ev("tool.started", { id: "a", tool: "dataforseo.dfs_labs", detail: "ranked_keywords · notion.com" }),
    ev("tool.completed", { id: "a", tool: "dataforseo.dfs_labs" }),
    ev("tool.started", { id: "b", tool: "aisa.x" }),
    ev("tool.completed", { id: "b", tool: "aisa.x", outcome: "limited" }),
    ev("tool.started", { id: "c", tool: "aisa.community" }),
    ev("tool.completed", { id: "c", tool: "aisa.community", outcome: "stopped" }),
    // An older backend: the time limit's error, and a tool's own call limit.
    ev("tool.started", { id: "d", tool: "nichepop.serp_top" }),
    ev("tool.completed", { id: "d", tool: "nichepop.serp_top", error: "stopped: the time for looking data up was over" }),
    ev("tool.started", { id: "e", tool: "nichepop.x_search" }),
    ev("tool.completed", { id: "e", tool: "nichepop.x_search", error: "x_search limit reached: at most 3 x_search calls per reply. Do not call it again" }),
    // A real failure stays an error (shown neutrally by the page).
    ev("tool.started", { id: "f", tool: "dataforseo.dfs_serp" }),
    ev("tool.completed", { id: "f", tool: "dataforseo.dfs_serp", error: "MCP error -32001: Request timed out" }),
    ev("run.notice", { code: "RESEARCH_STOPPED" }),
    ev("run.completed", { credits_charged: 1 }),
  );
  assert.deepEqual(reply.steps.map((step) => step.status), ["done", "skipped", "skipped", "skipped", "skipped", "error"]);
  assert.deepEqual(reply.notices, ["RESEARCH_STOPPED"]);
  assert.deepEqual(shownNotices(["RESEARCH_STOPPED", "ROUND_LIMIT", "CREDIT_CAP"]), ["CREDIT_CAP"]);
});

test("a lost stream leaves no step spinning, and a provider's own rate limit is not taken for the research limit (#190)", () => {
  let list: ChatMessage[] = [{ id: "m", role: "ai", type: "text", text: "", sources: [], ...newRun() }];
  list = applyRunEvent(list, "m", ev("tool.started", { id: "a", tool: "aisa.x" }));
  list = applyRunEvent(list, "m", ev("tool.started", { id: "b", tool: "dataforseo.dfs_serp" }));
  list = applyRunEvent(list, "m", ev("tool.completed", { id: "b", tool: "dataforseo.dfs_serp", error: "upstream rate limit reached, retry later" }));
  list = failRun(list, "m", { code: "STREAM_LOST" });
  const reply = list[0] as Extract<ChatMessage, { role: "ai"; type: "text" }>;
  assert.deepEqual(reply.steps.map((step) => step.status), ["skipped", "error"]);
  assert.equal(stepDetail("ranked_keywords · notion.com"), "notion.com");
  assert.equal(stepDetail("Notion AI · reviews"), "Notion AI · reviews");
});

test("backend main's AIsa quote and schema calls are not steps, and session IDs are never shown (#190)", () => {
  let messages: ChatMessage[] = [{ id: "m", role: "ai", type: "text", text: "", sources: [], ...newRun() }];
  for (const event of [
    ev("tool.started", { id: "s", tool: "aisa.search", detail: "reddit notion" }),
    ev("tool.completed", { id: "s", tool: "aisa.search" }),
    ev("tool.started", { id: "q", tool: "aisa.batch_quote", detail: "" }),
    ev("tool.completed", { id: "q", tool: "aisa.batch_quote" }),
    ev("tool.started", { id: "u", tool: "aisa.batch_use", detail: "ses_4a7c2045-cd60-42f7-9d39-a252622c95c8" }),
    ev("tool.completed", { id: "u", tool: "aisa.batch_use" }),
    ev("tool.started", { id: "g", tool: "aisa.batch_get_schema" }),
  ]) {
    messages = applyRunEvent(messages, "m", event);
  }
  const reply = messages[0];
  assert.ok(reply.role === "ai" && reply.type === "text");
  assert.deepEqual(reply.steps.map((s) => [s.tool, s.detail, s.status]), [["aisa.batch_use", "", "done"]]);
  assert.equal(stepDetail("ses_4a7c2045-cd60-42f7-9d39-a252622c95c8 · notion"), "notion");
  assert.equal(stepDetail("run_435ed63e-11aa-4bcd-9f00-1234567890ab"), "");
  assert.equal(stepDetail("4a7c2045-cd60-42f7-9d39-a252622c95c8"), "");
  assert.equal(stepDetail("ses_abc123def"), "");
  // What was looked up stays.
  assert.equal(stepDetail("notion vs obsidian"), "notion vs obsidian");
  assert.equal(stepDetail("site_pages"), "site_pages");
  // Words joined by `_` are what was looked up, not ids (#190 round 2).
  assert.equal(stepDetail("call_center software"), "call_center software");
  assert.equal(stepDetail("session_replay tools"), "session_replay tools");
  assert.equal(stepDetail("batch_cooking recipes"), "batch_cooking recipes");
  assert.equal(stepDetail("batch_cooking2024 ideas"), "batch_cooking2024 ideas");
  assert.equal(stepDetail("run_club apps · notion"), "run_club apps · notion");
  assert.equal(stepDetail("req_01hx7k2m9qz8v3c4b5n6 · notion"), "notion");
});

test("the step line between lookups: still looking, then writing it up after a lull, answering once text comes (#190 round 2)", () => {
  const phase = (over: Partial<Parameters<typeof runPhase>[0]>) => runPhase({ running: true, looking: false, writing: false, lull: false, ...over });
  assert.equal(phase({ looking: true }), "looking");
  assert.equal(phase({ looking: true, writing: true }), "looking");
  assert.equal(phase({}), "between");
  // A reply whose text comes only at the end: after the lull it is writing up, not still looking things up.
  assert.equal(phase({ lull: true }), "writing");
  assert.equal(phase({ writing: true }), "answering");
  assert.equal(phase({ running: false, writing: true }), "ended");
  assert.equal(WRITING_AFTER_MS, 8000);
});
