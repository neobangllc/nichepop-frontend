import assert from "node:assert/strict";
import { test } from "node:test";

// A run is read by one stream for the whole workspace (lib/data/run-followers.ts): leaving the Ask AI
// page and coming back, or a reading closed and picked up again, never reads it twice.

import type { RunEvent } from "../lib/api/agent";
import { followRun } from "../lib/api/run-stream";
import { applyRunEvent, newRun, type ChatMessage } from "../lib/data/chat";
import { RunFollowers, type FollowStart } from "../lib/data/run-followers";

/** A run on the server: its events so far, and the readings open on it. */
function fakeRun() {
  const events: RunEvent[] = [];
  const listeners = new Set<() => void>();
  let open = 0;
  let maxOpen = 0;
  let starts = 0;
  const afters: (string | undefined)[] = [];
  const push = (type: string, data: unknown) => {
    events.push({ id: String(events.length + 1), type, data } as RunEvent);
    for (const listener of listeners) listener();
  };
  /** A reading: the events after `after`, then live until run.completed or until it is closed. */
  const start = ({ signal, onEvent, after }: FollowStart) => {
    starts++;
    afters.push(after);
    open++;
    maxOpen = Math.max(maxOpen, open);
    let next = after ? Number(after) : 0;
    return new Promise<void>((resolve) => {
      const finish = () => {
        listeners.delete(deliver);
        open--;
        resolve();
      };
      const deliver = () => {
        if (signal.aborted) return;
        while (next < events.length) {
          const event = events[next++];
          onEvent(event);
          if (["run.completed", "run.canceled", "run.failed"].includes(event.type)) return finish();
        }
      };
      signal.addEventListener("abort", finish, { once: true });
      listeners.add(deliver);
      deliver();
    });
  };
  return { push, start, stats: () => ({ open, maxOpen, starts, afters }) };
}

function reader() {
  let messages: ChatMessage[] = [{ id: "m", role: "ai", type: "text", text: "", sources: [], ...newRun() }];
  const ends: string[] = [];
  const errors: unknown[] = [];
  return {
    handlers: {
      onEvent: (event: RunEvent) => {
        messages = applyRunEvent(messages, "m", event);
      },
      onError: (error: unknown) => errors.push(error),
      onEnd: (last: string) => ends.push(last),
    },
    message: () => messages[0] as Extract<ChatMessage, { type: "text" }>,
    ends,
    errors,
  };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

test("leaving the page and coming back N times: still one stream, and the reply is not repeated", async () => {
  const run = fakeRun();
  const followers = new RunFollowers();
  const r = reader();
  run.push("run.created", { run_id: "run_1" });
  run.push("message.delta", { delta: "Hello" });
  const done = followers.follow("c1", "m", run.start, r.handlers);
  await tick();
  // Each return to the page asks again for the running message: it is already being read.
  for (let i = 0; i < 5; i++) {
    assert.equal(followers.isFollowing("m"), true);
    await followers.follow("c1", "m", run.start, r.handlers);
    run.push("message.delta", { delta: ` ${i}` });
    await tick();
  }
  // The text as it streamed, not repeated; then the backend's saved text ends it (message.completed).
  assert.equal(r.message().text, "Hello 0 1 2 3 4");
  run.push("message.completed", { content: "Hello 0 1 2 3 4" });
  run.push("run.completed", { credits_charged: 1 });
  await done;
  assert.deepEqual([run.stats().starts, run.stats().maxOpen, run.stats().open], [1, 1, 0]);
  assert.equal(r.message().text, "Hello 0 1 2 3 4");
  assert.equal(r.message().status, "done");
  assert.deepEqual(r.ends, ["run.completed"]);
  assert.equal(followers.isFollowing("m"), false);
});

test("a reading closed and picked up again N times continues after the last event shown", async () => {
  const run = fakeRun();
  const followers = new RunFollowers();
  const r = reader();
  run.push("run.created", { run_id: "run_1" });
  run.push("credits.refunded", { credits: 0 });
  let reading = followers.follow("c1", "m", run.start, r.handlers);
  await tick();
  for (let i = 0; i < 4; i++) {
    run.push("message.delta", { delta: `${i}` });
    await tick();
    followers.close("c1");
    await reading;
    assert.equal(followers.isFollowing("m"), false);
    // Something happens while nobody reads it; coming back shows it once.
    run.push("message.delta", { delta: "." });
    reading = followers.follow("c1", "m", run.start, r.handlers);
    await tick();
  }
  run.push("run.canceled", { credits_refunded: 3 });
  await reading;
  const stats = run.stats();
  assert.equal(stats.maxOpen, 1);
  assert.equal(stats.starts, 5);
  assert.deepEqual(stats.afters, [undefined, "3", "5", "7", "9"]);
  assert.equal(r.message().text, "0.1.2.3.");
  // The refund is counted once, not once per reading.
  assert.equal(r.message().refunded, 3);
  // A closed reading is not an error and does not end anything: only the last one ends.
  assert.deepEqual([r.errors.length, r.ends], [0, ["run.canceled"]]);
});

test("a reading with no event yet is not closed: without the run id it could not be picked up", async () => {
  const run = fakeRun();
  const followers = new RunFollowers();
  const r = reader();
  const reading = followers.follow("c1", "m", run.start, r.handlers);
  followers.close("c1");
  followers.close("other");
  assert.equal(followers.isFollowing("m"), true);
  run.push("run.created", { run_id: "run_1" });
  run.push("run.completed", {});
  await reading;
  assert.deepEqual(r.ends, ["run.completed"]);
});

test("closing every reading (another account) forgets them; a failed reading reports its error", async () => {
  const run = fakeRun();
  const followers = new RunFollowers();
  const r = reader();
  run.push("run.created", { run_id: "run_1" });
  const reading = followers.follow("c1", "m", run.start, r.handlers);
  await tick();
  followers.closeAll();
  await reading;
  assert.equal(followers.lastEventId("m"), undefined);
  assert.deepEqual([r.errors.length, r.ends.length], [0, 0]);

  const failed = reader();
  await followers.follow("c1", "m2", async () => Promise.reject(new Error("402")), failed.handlers);
  assert.equal((failed.errors[0] as Error).message, "402");
  assert.deepEqual(failed.ends, [""]);
});

function body(chunks: string[], keepOpen = false): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      if (!keepOpen) controller.close();
    },
  });
}
const sse = (id: number, type: string, data: unknown) => `id: ${id}\nevent: ${type}\ndata: ${JSON.stringify(data)}\n\n`;

test("a stream picked up after an event reopens after the last one read, and closing it ends quietly", async () => {
  // Picked up after event 4 (no run.created comes again): a drop reopens after event 5.
  const reopened: string[] = [];
  const seen: string[] = [];
  await followRun(new Response(body([sse(5, "message.delta", { delta: "a" })])), {
    runId: "run_1",
    after: "4",
    onMessage: (m) => seen.push(m.id),
    reopen: async (runId, after) => {
      reopened.push(`${runId}:${after}`);
      return new Response(body([sse(6, "run.completed", {})]));
    },
    wait: async () => {},
  });
  assert.deepEqual([seen, reopened], [["5", "6"], ["run_1:5"]]);

  // Closed while the stream is open: no reopening, no error.
  const controller = new AbortController();
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(encoder.encode(sse(1, "run.created", { run_id: "run_2" })));
      // Aborting the fetch errors its body, as a browser does.
      controller.signal.addEventListener("abort", () => c.error(new DOMException("aborted", "AbortError")));
    },
  });
  let reopens = 0;
  await followRun(new Response(stream), {
    signal: controller.signal,
    onMessage: () => controller.abort(),
    reopen: async () => {
      reopens++;
      return new Response(null);
    },
    wait: async () => {},
  });
  assert.equal(reopens, 0);
});

test("a deleted conversation: every reading of it is closed, one with no event yet too, quietly and for good", async () => {
  const run = fakeRun();
  const other = fakeRun();
  const followers = new RunFollowers();
  const r = reader();
  const o = reader();
  // One with events, one with none yet (queued, say), and one of another conversation.
  run.push("run.created", { run_id: "run_1" });
  const reading = followers.follow("c1", "m", run.start, r.handlers);
  const waiting = followers.follow("c1", "m2", fakeRun().start, reader().handlers);
  const elsewhere = followers.follow("c2", "m3", other.start, o.handlers);
  await tick();
  assert.equal(followers.drop("c1"), true);
  assert.equal(followers.isFollowing("m"), false);
  assert.equal(followers.isFollowing("m2"), false);
  assert.equal(followers.isFollowing("m3"), true);
  await reading;
  await waiting;
  // Nothing more is reported for it: no end, no error, and nowhere to pick it up from.
  run.push("run.canceled", {});
  assert.deepEqual(r.ends, []);
  assert.deepEqual(r.errors, []);
  assert.equal(followers.lastEventId("m"), undefined);
  assert.equal(followers.drop("c1"), false);
  other.push("run.completed", {});
  await elsewhere;
  assert.deepEqual(o.ends, ["run.completed"]);
});

test("deleting a conversation drops only its reply streams; an independent report run keeps going", async () => {
  const replyRun = fakeRun();
  const queuedReplyRun = fakeRun();
  const reportRun = fakeRun();
  const followers = new RunFollowers();
  const replyReader = reader();
  const queuedReplyReader = reader();
  const reportEnds: string[] = [];
  const reportErrors: unknown[] = [];
  let reportEvents = 0;

  replyRun.push("run.created", { run_id: "run_reply" });
  reportRun.push("run.created", { run_id: "run_report" });

  const replyReading = followers.follow("c1", "m-reply", replyRun.start, replyReader.handlers, "reply");
  const queuedReplyReading = followers.follow("c1", "m-queued-reply", queuedReplyRun.start, queuedReplyReader.handlers, "reply");
  const reportReading = followers.follow(
    "c1",
    "m-report",
    reportRun.start,
    {
      onEvent: () => {
        reportEvents++;
      },
      onError: (error) => reportErrors.push(error),
      onEnd: (last) => reportEnds.push(last),
    },
    "report",
  );
  await tick();

  // Closing only the reply kind leaves report streams alone (including queued replies with no event yet).
  assert.equal(followers.drop("c1", "reply"), true);
  assert.equal(followers.isFollowing("m-reply"), false);
  assert.equal(followers.isFollowing("m-queued-reply"), false);
  assert.equal(followers.isFollowing("m-report"), true);
  assert.equal(followers.drop("c1", "reply"), false);
  await replyReading;
  await queuedReplyReading;
  assert.deepEqual(replyReader.ends, []);
  assert.deepEqual(replyReader.errors, []);

  // The report continues independently to completion without being canceled or errored.
  reportRun.push("run.completed", { credits_charged: 20 });
  await reportReading;
  assert.equal(followers.isFollowing("m-report"), false);
  assert.deepEqual(reportErrors, []);
  assert.deepEqual(reportEnds, ["run.completed"]);
  assert.ok(reportEvents >= 2);
});

test("stopping one message's reading closes its stream quietly and forgets where it was; others go on", async () => {
  const run = fakeRun();
  const other = fakeRun();
  const followers = new RunFollowers();
  const a = reader();
  const b = reader();
  const readingA = followers.follow("c1", "m", run.start, a.handlers, "report");
  const readingB = followers.follow("c1", "n", other.start, b.handlers, "report");
  run.push("run.created", { run_id: "run_1" });
  await tick();
  followers.stop("m");
  await readingA;
  assert.equal(followers.isFollowing("m"), false);
  assert.equal(followers.lastEventId("m"), undefined);
  assert.equal(run.stats().open, 0);
  run.push("run.completed", {});
  assert.deepEqual([a.ends, a.errors], [[], []]);
  assert.equal(followers.isFollowing("n"), true);
  other.push("run.completed", {});
  await readingB;
  assert.deepEqual(b.ends, ["run.completed"]);
});

test("a tab in the background: closeShown closes the readings that have shown an event, keeping where they were; one with no event yet stays open", async () => {
  const shown = fakeRun();
  const quiet = fakeRun();
  const followers = new RunFollowers();
  const a = reader();
  const b = reader();
  const readingA = followers.follow("c1", "m", shown.start, a.handlers);
  const readingB = followers.follow("c2", "n", quiet.start, b.handlers, "report");
  shown.push("run.created", { run_id: "run_1" });
  shown.push("message.delta", { delta: "Hello" });
  await tick();
  followers.closeShown();
  await readingA;
  assert.equal(followers.isFollowing("m"), false);
  assert.equal(followers.lastEventId("m"), "2");
  assert.deepEqual([a.ends, a.errors], [[], []]);
  assert.equal(followers.isFollowing("n"), true);
  // Shown again: read from after the last event, the text not repeated.
  const again = followers.follow("c1", "m", shown.start, a.handlers);
  shown.push("message.delta", { delta: " world" });
  await tick();
  assert.equal(a.message().text, "Hello world");
  shown.push("message.completed", { content: "Hello world" });
  shown.push("run.completed", {});
  await again;
  assert.equal(shown.stats().afters.at(-1), "2");
  assert.equal(a.message().text, "Hello world");
  quiet.push("run.completed", {});
  await readingB;
});
