import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

// 「再试一次」 under a reply (task #52, issue 11): the same question again in place, never a second copy
// of it, never run or charged twice. Driven here against a fake backend that keeps each request_id once,
// as the real one does (POST …/messages `previousRequest`; POST …/runs/:id/retry).

import type { ChatMessage } from "../lib/data/chat";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function load() {
  process.env.NEXT_PUBLIC_API_BASE_URL = "https://api.example.com/api/v1";
  delete process.env.NEXT_PUBLIC_DEMO_MODE;
  for (const mod of ["../lib/env", "../lib/api", "../lib/auth", "../lib/demo", "../lib/api/client", "../lib/api/agent", "../lib/data/chat", "../lib/data/run-error", "../lib/data/reply-retry"]) {
    delete require.cache[require.resolve(mod)];
  }
  return {
    chat: require("../lib/data/chat") as typeof import("../lib/data/chat"),
    runError: (require("../lib/data/run-error") as typeof import("../lib/data/run-error")).runError,
    retry: require("../lib/data/reply-retry") as typeof import("../lib/data/reply-retry"),
  };
}

const encoder = new TextEncoder();
const sse = (id: number, type: string, data: unknown) => `id: ${id}\nevent: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
const stream = (events: string[]) =>
  new Response(
    new ReadableStream({
      start(controller) {
        for (const event of events) controller.enqueue(encoder.encode(event));
        controller.close();
      },
    }),
    { headers: { "content-type": "text/event-stream" } },
  );
const refusal = (status: number, data: Record<string, unknown>) => new Response(JSON.stringify({ code: status, msg: String(data.code), data }), { status, headers: { "content-type": "application/json" } });

type Outcome = "answer" | "fail";

/**
 * The backend as far as retrying goes: a message is stored once per request_id and its run started
 * once (`started`); the same request_id again hands back that run's events from the start. A run that
 * failed or was stopped runs again in place, once per request_id.
 * `network`: "ok"; "down" (nothing arrives); "lost" (it arrives and is done, but the answer is lost).
 */
function fakeBackend() {
  const state = {
    network: "ok" as "ok" | "down" | "lost",
    next: "answer" as Outcome,
    started: 0,
    messages: [] as { requestId: string; runId: string }[],
    runs: new Map<string, { status: "completed" | "failed" | "canceled"; text: string; question: string }>(),
    retries: new Map<string, string>(),
    refuseRetry: undefined as Response | undefined,
    calls: [] as string[],
  };
  const events = (runId: string) => {
    const run = state.runs.get(runId)!;
    return run.status === "completed"
      ? [sse(1, "run.created", { run_id: runId }), sse(2, "message.delta", { delta: run.text }), sse(3, "message.completed", { content: run.text }), sse(4, "run.completed", {})]
      : [sse(1, "run.created", { run_id: runId }), sse(2, "run.failed", { code: "PROVIDER_ERROR" })];
  };
  const start = (question: string) => {
    state.started++;
    const runId = `run_${state.started}`;
    const ok = state.next === "answer";
    state.runs.set(runId, { status: ok ? "completed" : "failed", text: ok ? `answer to ${question}` : "", question });
    return runId;
  };
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    state.calls.push(`${init?.method ?? "GET"} ${url.replace("https://api.example.com/api/v1/agent/platform", "")}`);
    if (state.network === "down") throw new TypeError("Failed to fetch");
    const body = init?.body ? (JSON.parse(String(init.body)) as { request_id?: string; content?: string }) : {};
    let runId: string | undefined;
    let answer: Response | undefined;
    if (url.endsWith("/conversations/c1/messages")) {
      const kept = state.messages.find((m) => m.requestId === body.request_id);
      runId = kept?.runId ?? start(body.content ?? "");
      if (!kept) state.messages.push({ requestId: body.request_id!, runId });
    } else if (url.includes("/retry")) {
      const of = decodeURIComponent(url.split("/runs/")[1].split("/")[0]);
      if (state.refuseRetry) return state.refuseRetry;
      runId = state.retries.get(body.request_id!);
      if (!runId) {
        const run = state.runs.get(of);
        const latest = state.messages.find((m) => m.runId === of);
        if (!run || run.status === "completed" || !latest) {
          const now = state.messages.find((m) => m.runId === of || [...state.retries.values()].includes(m.runId))?.runId;
          return refusal(409, { code: "RUN_NOT_RETRYABLE", run_id: now ?? of });
        }
        runId = start(run.question);
        latest.runId = runId;
        state.retries.set(body.request_id!, runId);
      }
    } else if (url.includes("/events")) {
      runId = decodeURIComponent(url.split("/runs/")[1].split("/")[0]);
    }
    if (!runId) answer = new Response(null, { status: 404 });
    if (state.network === "lost") throw new TypeError("network changed");
    return answer ?? stream(events(runId!));
  }) as typeof fetch;
  return state;
}

/** The Ask AI page as far as one reply goes: its messages, and 「再试一次」 as the page does it. */
function page(mod: ReturnType<typeof load>, text = "Reddit 上的人怎么评价 Notion AI？" + "很长的一段话".repeat(50)) {
  let messages: ChatMessage[] = [
    { id: "q1", role: "user", text },
    { id: "a1", role: "ai", type: "text", text: "", sources: [], requestId: "req-1", ...mod.chat.newRun() },
  ];
  const reply = () => messages.find((m) => m.id === "a1") as Extract<ChatMessage, { type: "text" }>;
  const update = (fn: (m: Extract<ChatMessage, { type: "text" }>) => Extract<ChatMessage, { type: "text" }>) => {
    messages = messages.map((m) => (m.id === "a1" && m.role === "ai" && m.type === "text" ? fn(m) : m));
  };
  const follow = async (start: (options: import("../lib/api/agent").StreamOptions) => Promise<void>) => {
    try {
      await start({ onEvent: (event) => (messages = mod.chat.applyRunEvent(messages, "a1", event)) });
    } catch (error) {
      messages = mod.chat.failRun(messages, "a1", mod.runError(error));
    }
  };
  let n = 0;
  return {
    get messages() {
      return messages;
    },
    reply,
    async send() {
      const { streamMessage } = require("../lib/api/agent") as typeof import("../lib/api/agent");
      await follow((options) =>
        streamMessage("c1", text, "req-1", options).catch((error: unknown) => {
          if (mod.retry.refusedOutright(error)) update((m) => mod.retry.forgetRequest(m, { kind: "resend", requestId: "req-1" }));
          throw error;
        }),
      );
    },
    /** One click on 「再试一次」: what it planned. */
    async retry() {
      const plan = mod.retry.replyRetry(reply(), () => `fresh-${++n}`);
      if (!plan) return null;
      update((m) => mod.retry.restartReply(m, plan));
      await follow(
        mod.retry.retryStream(plan, { conversationId: "c1", text, mode: "ask" }, {
          refused: () => update((m) => mod.retry.forgetRequest(m, plan)),
          moved: (runId) => update((m) => ({ ...m, runId, retryOf: undefined })),
        }),
      );
      return plan;
    },
  };
}

const quiet = () => {
  const warn = console.warn;
  console.warn = () => {};
  return () => (console.warn = warn);
};

test("offline: the question goes once whatever the clicks; the answer that arrived meanwhile is shown, not asked again", async () => {
  const restore = quiet();
  const mod = load();
  const backend = fakeBackend();
  const ask = page(mod);
  // Sent as the network went: it arrived and was answered, but the page heard nothing.
  backend.network = "lost";
  await ask.send();
  assert.equal(ask.reply().status, "failed");
  assert.equal(ask.reply().error?.code, "OFFLINE");
  // Still offline: three clicks, each the same request again, each failing in place.
  backend.network = "down";
  for (let i = 0; i < 3; i++) {
    assert.deepEqual(await ask.retry(), { kind: "resend", requestId: "req-1" });
    assert.equal(ask.reply().status, "failed");
  }
  // Back online: the same request again, and the backend hands back the answer it already made.
  backend.network = "ok";
  assert.deepEqual(await ask.retry(), { kind: "resend", requestId: "req-1" });
  assert.equal(ask.reply().status, "done");
  assert.match(ask.reply().text, /^answer to Reddit/);
  assert.equal(backend.started, 1, "processed (and charged) once");
  assert.equal(backend.messages.length, 1, "one question stored");
  // One question, one reply on the page: nothing added.
  assert.deepEqual(ask.messages.map((m) => m.id), ["q1", "a1"]);
  restore();
});

test("a run that failed runs again in place; a retry lost on the way goes again with the same request_id", async () => {
  const restore = quiet();
  const mod = load();
  const backend = fakeBackend();
  const ask = page(mod);
  backend.next = "fail";
  await ask.send();
  assert.equal(ask.reply().status, "failed");
  assert.equal(ask.reply().runId, "run_1");

  // The retry reaches the backend, which starts the new run, but the answer is lost.
  backend.next = "answer";
  backend.network = "lost";
  const first = await ask.retry();
  assert.deepEqual(first, { kind: "rerun", runId: "run_1", requestId: "fresh-1" });
  assert.equal(ask.reply().status, "failed");
  // Clicked again (twice): the same retry, not a third run.
  backend.network = "down";
  assert.deepEqual(await ask.retry(), first);
  backend.network = "ok";
  assert.deepEqual(await ask.retry(), first);
  assert.equal(ask.reply().status, "done");
  assert.equal(ask.reply().runId, "run_2");
  assert.equal(backend.started, 2, "the first run and one retry");
  assert.equal(backend.messages.length, 1);
  assert.deepEqual(ask.messages.map((m) => m.id), ["q1", "a1"]);
  assert.equal(backend.calls.filter((call) => call === "POST /conversations/c1/messages").length, 1, "the question is never sent again");
  restore();
});

test("a retry refused outright (4xx) takes a new request_id next time, and still never sends the question again", async () => {
  const restore = quiet();
  const mod = load();
  const backend = fakeBackend();
  const ask = page(mod);
  backend.next = "fail";
  await ask.send();
  backend.refuseRetry = refusal(409, { code: "BUSY", conversation_id: "c1", run_id: "run_x" });
  assert.deepEqual(await ask.retry(), { kind: "rerun", runId: "run_1", requestId: "fresh-1" });
  assert.equal(ask.reply().error?.code, "BUSY");
  assert.equal(ask.reply().runId, "run_1");
  backend.refuseRetry = undefined;
  backend.next = "answer";
  assert.deepEqual(await ask.retry(), { kind: "rerun", runId: "run_1", requestId: "fresh-2" });
  assert.equal(ask.reply().status, "done");
  assert.equal(backend.calls.filter((call) => call === "POST /conversations/c1/messages").length, 1);
  restore();
});

test("run again already (another tab): RUN_NOT_RETRYABLE names the run, which is read instead", async () => {
  const restore = quiet();
  const mod = load();
  const backend = fakeBackend();
  const ask = page(mod);
  backend.next = "fail";
  await ask.send();
  // Another tab ran it again; it answered.
  backend.next = "answer";
  const other = await fetch("https://api.example.com/api/v1/agent/platform/runs/run_1/retry", { method: "POST", body: JSON.stringify({ request_id: "other-tab" }) });
  await other.text();
  assert.equal(backend.started, 2);
  await ask.retry();
  assert.equal(ask.reply().status, "done");
  assert.equal(ask.reply().runId, "run_2");
  assert.equal(backend.started, 2, "not run a third time");
  restore();
});

test("planning: a lost stream is read again, a stopped run runs again, nothing while it is written or done", () => {
  const mod = load();
  const base = { id: "a1", role: "ai" as const, type: "text" as const, text: "", sources: [] };
  const fresh = () => "new";
  assert.equal(mod.retry.replyRetry({ ...base, ...mod.chat.newRun() }, fresh), null);
  assert.equal(mod.retry.replyRetry({ ...base, ...mod.chat.newRun(), status: "done" }, fresh), null);
  assert.deepEqual(mod.retry.replyRetry({ ...base, ...mod.chat.newRun(), status: "failed", runId: "r1", error: { code: "STREAM_LOST" } }, fresh), { kind: "resume", runId: "r1" });
  assert.deepEqual(mod.retry.replyRetry({ ...base, ...mod.chat.newRun(), status: "canceled", runId: "r1", error: { code: "CANCELLED" } }, fresh), { kind: "rerun", runId: "r1", requestId: "new" });
  assert.deepEqual(mod.retry.replyRetry({ ...base, ...mod.chat.newRun(), status: "failed", runId: "r1", error: { code: "TIMEOUT" } }, fresh), { kind: "rerun", runId: "r1", requestId: "new" });
  // Loaded after a reload: no request_id of its own, a run of its own.
  assert.deepEqual(mod.retry.replyRetry({ ...base, ...mod.chat.newRun(), status: "failed", runId: "r9", error: { code: "PROVIDER_ERROR" } }, fresh), { kind: "rerun", runId: "r9", requestId: "new" });
  // A stopped reply's half-written text goes when it is written again.
  const restarted = mod.retry.restartReply({ ...base, ...mod.chat.newRun(), text: "half", status: "canceled", runId: "r1", final: true }, { kind: "rerun", runId: "r1", requestId: "x" });
  assert.equal(restarted.text, "");
  assert.equal(restarted.status, "running");
  assert.equal(restarted.runId, undefined);
  assert.deepEqual(restarted.retryOf, { runId: "r1", requestId: "x" });
});

test("the retry endpoint: POST …/runs/:id/retry with the request_id and the reader's language, as a stream", async () => {
  load();
  const agent = require("../lib/api/agent") as typeof import("../lib/api/agent");
  const calls: { url: string; init?: RequestInit }[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    return stream([sse(1, "run.created", { run_id: "run_2" }), sse(2, "run.completed", {})]);
  }) as typeof fetch;
  const seen: string[] = [];
  await agent.streamRetry("run_1", "req-9", { onEvent: (event) => seen.push(event.type), locale: "zh" });
  assert.equal(calls[0].url, "https://api.example.com/api/v1/agent/platform/runs/run_1/retry");
  assert.equal(calls[0].init?.method, "POST");
  assert.equal((calls[0].init?.headers as Record<string, string>).Accept, "text/event-stream");
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), { request_id: "req-9", locale: "zh" });
  assert.deepEqual(seen, ["run.created", "run.completed"]);
});
