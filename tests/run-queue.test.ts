import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

// Backend #156: past the site's limit of replies and reports at once, a run waits in a queue
// (run.queued, `queue_position`) before run.started; a run that waits too long fails with TIMEOUT
// before it ever started, uncharged. The page shows the wait and tells that timeout apart.

import type { Message, Run, RunEvent } from "../lib/api/agent";
import { activeRunMessage, applyRunEvent, failRun, messagesFromServer, newRun, QUEUE_TIMEOUT, queuePlace, savedReply, type ChatMessage, type RunMessage } from "../lib/data/chat";

let seq = 0;
const ev = <T extends RunEvent["type"]>(type: T, data: Extract<RunEvent, { type: T }>["data"]) => ({ id: String(++seq), type, data }) as RunEvent;
const reply = (): ChatMessage[] => [{ id: "m", role: "ai", type: "text", text: "", sources: [], ...newRun() }];
const report = (): ChatMessage[] => [{ id: "r", role: "report", kind: "product", subject: "raycast.com", ...newRun() }];
const play = (messages: ChatMessage[], id: string, events: RunEvent[]) => events.reduce((list, event) => applyRunEvent(list, id, event), messages);
const run = (messages: ChatMessage[], id = "m") => messages.find((m) => m.id === id) as RunMessage;

test("queued 3 → 2 → 1, then it starts and runs as usual", () => {
  let messages = play(reply(), "m", [ev("run.created", { run_id: "run_1" }), ev("run.queued", { run_id: "run_1", position: 3 })]);
  assert.equal(run(messages).queuePosition, 3);
  assert.equal(run(messages).status, "running");
  messages = play(messages, "m", [ev("run.queued", { run_id: "run_1", position: 2 }), ev("run.queued", { run_id: "run_1", position: 1 })]);
  assert.equal(run(messages).queuePosition, 1);
  messages = play(messages, "m", [ev("run.started", { run_id: "run_1" })]);
  assert.equal(run(messages).queuePosition, undefined);
  assert.equal(run(messages).started, true);
  messages = play(messages, "m", [ev("message.delta", { delta: "Hi." }), ev("run.completed", { credits_charged: 1 })]);
  const done = run(messages);
  assert.deepEqual([done.status, done.points, done.queuePosition, done.error], ["done", 1, undefined, undefined]);
});

test("a run that waited too long and never started is a queue timeout, not a slow answer", () => {
  const messages = play(reply(), "m", [ev("run.created", { run_id: "run_1" }), ev("run.queued", { run_id: "run_1", position: 4 }), ev("run.failed", { code: "TIMEOUT", credits_refunded: 0 })]);
  const failed = run(messages);
  assert.deepEqual([failed.status, failed.error?.code, failed.refunded, failed.queuePosition], ["failed", QUEUE_TIMEOUT, 0, undefined]);

  // A report the same way.
  const card = run(play(report(), "r", [ev("run.created", { run_id: "run_2" }), ev("run.failed", { code: "TIMEOUT" })]), "r");
  assert.equal(card.error?.code, QUEUE_TIMEOUT);
});

test("a TIMEOUT after the run started stays a TIMEOUT", () => {
  const messages = play(reply(), "m", [ev("run.created", { run_id: "run_1" }), ev("run.queued", { run_id: "run_1", position: 2 }), ev("run.started", { run_id: "run_1" }), ev("run.failed", { code: "TIMEOUT" })]);
  assert.equal(run(messages).error?.code, "TIMEOUT");
});

test("stopped while queued: stopped, nothing charged, no place left", () => {
  const messages = play(reply(), "m", [ev("run.created", { run_id: "run_1" }), ev("run.queued", { run_id: "run_1", position: 2 }), ev("run.canceled", { code: "CANCELLED", credits_refunded: 0 })]);
  const stopped = run(messages);
  assert.deepEqual([stopped.status, stopped.error?.code, stopped.refunded, stopped.queuePosition], ["canceled", "CANCELLED", 0, undefined]);
});

test("a place that comes late, after an end, or is not a place is ignored", () => {
  const started = play(reply(), "m", [ev("run.created", { run_id: "run_1" }), ev("run.started", { run_id: "run_1" }), ev("run.queued", { run_id: "run_1", position: 5 })]);
  assert.equal(run(started).queuePosition, undefined);
  const ended = play(reply(), "m", [ev("run.canceled", { code: "CANCELLED" }), ev("run.queued", { run_id: "run_1", position: 5 })]);
  assert.equal(run(ended).queuePosition, undefined);
  for (const position of [0, -1, 2.5, NaN, null, "3"]) {
    const odd = play(reply(), "m", [ev("run.queued", { run_id: "run_1", position: position as number })]);
    assert.equal(run(odd).queuePosition, undefined, String(position));
  }
  assert.deepEqual([queuePlace(1), queuePlace(12), queuePlace(0), queuePlace(undefined)], [1, 12, undefined, undefined]);
});

test("a refused or lost run leaves the queue", () => {
  const queued = play(reply(), "m", [ev("run.queued", { run_id: "run_1", position: 3 })]);
  const lost = run(failRun(queued, "m", { code: "STREAM_LOST" }));
  assert.deepEqual([lost.status, lost.queuePosition], ["failed", undefined]);
});

const activeRun = (rest: Partial<Run>): Run => ({ id: "run_9", conversation_id: "conv_1", input_message_id: "msg_1", status: "queued", purpose: "reply", provider: "codex", model: "x", created_at: "2026-12-07T00:00:00Z", ...rest });

test("a reloaded conversation shows its queued run as queued at once", () => {
  assert.equal(activeRunMessage(activeRun({ queue_position: 3 }))?.queuePosition, 3);
  const queuedReport = activeRunMessage(activeRun({ purpose: "report", report_kind: "market", subject: "AI video", queue_position: 1 }));
  assert.ok(queuedReport && queuedReport.role === "report");
  assert.equal(queuedReport.queuePosition, 1);
  // Not waited a heartbeat yet (no place), or running: shown as getting started.
  assert.equal(activeRunMessage(activeRun({}))?.queuePosition, undefined);
  assert.equal(activeRunMessage(activeRun({ status: "running", queue_position: 3 }))?.queuePosition, undefined);
  // Replaying its events from the start then moves it along and starts it.
  const reloaded = activeRunMessage(activeRun({ queue_position: 3 })) as ChatMessage;
  const after = run(play([reloaded], reloaded.id, [ev("run.created", { run_id: "run_9" }), ev("run.queued", { run_id: "run_9", position: 3 }), ev("run.queued", { run_id: "run_9", position: 2 })]), reloaded.id);
  assert.equal(after.queuePosition, 2);
});

const savedFailure = (message: string): Message => ({
  id: "msg_2",
  sequence: 2,
  conversation_id: "conv_1",
  role: "assistant",
  content: "",
  type: "text",
  status: "failed",
  created_at: "2026-12-07T00:00:00Z",
  run_id: "run_1",
  payload: { status: "failed", error: { code: "TIMEOUT", message }, credits_charged: 0, credits_refunded: 0, steps: [], sources: [], notices: [] },
});

test("a saved reply that timed out in the queue reads as a queue timeout; one that ran slow does not", () => {
  const queued = messagesFromServer([savedFailure("too many replies and reports are being written right now; it did not start in time. Send it again later")])[0] as RunMessage;
  assert.deepEqual([queued.status, queued.error?.code], ["failed", QUEUE_TIMEOUT]);
  const slow = messagesFromServer([savedFailure("the reply took too long")])[0] as RunMessage;
  assert.equal(slow.error?.code, "TIMEOUT");
  assert.equal(savedReply({ status: "failed", error: { code: "TIMEOUT" } })?.error?.code, "TIMEOUT");
});

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

test("the stream passes run.queued on to the page", async () => {
  process.env.NEXT_PUBLIC_API_BASE_URL = "https://api.example.com/api/v1";
  delete process.env.NEXT_PUBLIC_DEMO_MODE;
  for (const mod of ["../lib/env", "../lib/api", "../lib/demo", "../lib/api/client", "../lib/api/agent"]) delete require.cache[require.resolve(mod)];
  const agent = require("../lib/api/agent") as typeof import("../lib/api/agent");
  const sse = (id: number, type: string, data: unknown) => `id: ${id}\nevent: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
  globalThis.fetch = (async () =>
    new Response(sse(1, "run.created", { run_id: "run_1" }) + sse(2, "run.queued", { run_id: "run_1", position: 3 }) + sse(3, "run.started", { run_id: "run_1" }) + sse(4, "run.completed", {}), {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    })) as typeof fetch;
  const types: string[] = [];
  await agent.resumeRun("run_1", { onEvent: (event) => types.push(event.type) });
  assert.deepEqual(types, ["run.created", "run.queued", "run.started", "run.completed"]);
});

test("a place only goes down: an older, larger place replayed after a reload is not shown", () => {
  const messages = play(reply(), "m", [ev("run.queued", { run_id: "run_1", position: 12 }), ev("run.queued", { run_id: "run_1", position: 17 }), ev("run.queued", { run_id: "run_1", position: 9 })]);
  assert.equal(run(messages).queuePosition, 9);
});

test("points spent elsewhere while it waited: INSUFFICIENT_CREDITS without the refusal's numbers", () => {
  const failed = run(play(reply(), "m", [ev("run.queued", { run_id: "run_1", position: 2 }), ev("run.failed", { code: "INSUFFICIENT_CREDITS", credits_refunded: 0 })]));
  assert.deepEqual([failed.status, failed.error?.code, failed.error?.need], ["failed", "INSUFFICIENT_CREDITS", undefined]);
});

test("the backend's queue message decides a TIMEOUT when it is there; without it, whether the run started", () => {
  const queuedMessage = "too many replies and reports are being written right now; it did not start in time. Send it again later";
  // No run.started seen (a lost write), but the message says the run ran out of time: a real TIMEOUT.
  const slow = run(play(reply(), "m", [ev("run.failed", { code: "TIMEOUT", error: "the reply took too long" })]));
  assert.equal(slow.error?.code, "TIMEOUT");
  const queued = run(play(reply(), "m", [ev("run.started", { run_id: "run_1" }), ev("run.failed", { code: "TIMEOUT", error: queuedMessage })]));
  assert.equal(queued.error?.code, QUEUE_TIMEOUT);
});
