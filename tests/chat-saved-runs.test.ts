import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError } from "../lib/api";
import type { Message, RunEvent } from "../lib/api/agent";
import { StreamLostError } from "../lib/api/run-stream";
import { applyRunEvent, getSeedConversations, isHiddenReply, messagesFromServer, newRun, savedReply, type ChatMessage } from "../lib/data/chat";
import { runError } from "../lib/data/run-error";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { zh } from "../lib/i18n/zh";
import { en } from "../lib/i18n/en";

// Backend #169 (PR #175): a saved reply carries its run in `payload`, so a reloaded conversation shows
// its lookups, sources, points and how it ended, as it looked when it streamed.

const base = { conversation_id: "conv_1", created_at: "2026-12-03T00:00:00Z" };
const msg = (sequence: number, rest: Partial<Message>): Message => ({ id: `msg_${sequence}`, sequence, role: "assistant", content: "", type: "text", status: "completed", ...base, ...rest });
const question = msg(1, { role: "user", content: "Raycast 最近收到的好评主要是什么？" });

// The example in the backend PR.
const completed = {
  status: "completed",
  credits_charged: 1,
  credits_refunded: 0,
  sources: ["https://news.ycombinator.com/item?id=50361293", "https://github.com/raycast/extensions/issues/33317"],
  steps: [
    { id: "item_2", tool: "nichepop.hn_search", detail: "Raycast", status: "done", credits: 0 },
    { id: "item_5", tool: "apify.reddit-scraper", detail: "Raycast", status: "stopped", credits: 0 },
  ],
  notices: [],
};

const reply = (messages: ChatMessage[]) => {
  const found = messages.find((m) => m.role === "ai" && m.type === "text");
  assert.ok(found && found.role === "ai" && found.type === "text");
  return found;
};

test("a completed reply comes back with its steps, sources and points", () => {
  const messages = messagesFromServer([question, msg(2, { content: "Raycast 最近收到的好评主要集中在……", run_id: "run_1", payload: completed })]);
  const answer = reply(messages);
  assert.equal(answer.text, "Raycast 最近收到的好评主要集中在……");
  assert.deepEqual([answer.status, answer.points, answer.refunded, answer.runId, answer.error], ["done", 1, 0, "run_1", undefined]);
  assert.deepEqual(answer.sources, completed.sources);
  assert.deepEqual(answer.steps, [
    { id: "item_2", tool: "nichepop.hn_search", detail: "Raycast", status: "done", credits: 0 },
    // Stopped in a run the reader did not stop: cut by the research budget (#189), shown as skipped (#190).
    { id: "item_5", tool: "apify.reddit-scraper", detail: "Raycast", status: "skipped", credits: 0 },
  ]);
  assert.deepEqual(answer.notices, []);
  assert.equal(isHiddenReply(messages, 1), false);
});

test("a saved reply reads like the same run did live", () => {
  let seq = 0;
  const ev = <T extends RunEvent["type"]>(type: T, data: Extract<RunEvent, { type: T }>["data"]) => ({ id: String(++seq), type, data }) as RunEvent;
  const events = [
    ev("run.created", { run_id: "run_1" }),
    ev("tool.started", { id: "item_1", tool: "nichepop.keyword_metrics", detail: '{"keyword":"uptime monitor"}' }),
    ev("credits.charged", { tool: "keyword_metrics", credits: 2, credits_charged: 2 }),
    ev("tool.completed", { id: "item_1", tool: "nichepop.keyword_metrics" }),
    ev("tool.started", { id: "item_2", tool: "web_search", detail: "https://www.raycast.com/pricing?ref=x" }),
    ev("tool.completed", { id: "item_2", tool: "web_search", error: "blocked" }),
    ev("tool.started", { id: "item_3", tool: "dataforseo.dfs_labs", detail: "ranked_keywords · notion.com" }),
    ev("tool.completed", { id: "item_3", tool: "dataforseo.dfs_labs", outcome: "limited" }),
    ev("run.notice", { code: "RESEARCH_STOPPED" }),
    ev("message.delta", { delta: "Answer." }),
    ev("source.added", { url: "https://a.example" }),
    ev("source.added", { url: "https://a.example" }),
    ev("message.completed", { content: "Answer." }),
    ev("run.completed", { credits_charged: 3 }),
  ];
  let live: ChatMessage[] = [{ id: "m", role: "ai", type: "text", text: "", sources: [], ...newRun() }];
  for (const event of events) live = applyRunEvent(live, "m", event);

  // What the backend saves for that run: detail already taken out of the JSON, sources once each.
  const saved = messagesFromServer([
    msg(2, {
      id: "m",
      content: "Answer.",
      run_id: "run_1",
      payload: {
        status: "completed",
        credits_charged: 3,
        credits_refunded: 0,
        sources: ["https://a.example", "https://a.example"],
        steps: [
          { id: "item_1", tool: "nichepop.keyword_metrics", detail: "uptime monitor", status: "done", credits: 2 },
          { id: "item_2", tool: "web_search", detail: "https://www.raycast.com/pricing?ref=x", status: "error", credits: 0 },
          { id: "item_3", tool: "dataforseo.dfs_labs", detail: "ranked_keywords · notion.com", status: "stopped", credits: 0 },
        ],
        notices: ["RESEARCH_STOPPED"],
      },
    }),
  ]);
  assert.deepEqual(saved, live);
});

test("a stopped reply keeps its half-written text and shows it was stopped", () => {
  const messages = messagesFromServer([
    question,
    msg(2, {
      content: "Raycast 最近",
      status: "canceled",
      run_id: "run_1",
      payload: {
        status: "canceled",
        error: { code: "CANCELLED", message: "canceled by user" },
        credits_charged: 1,
        credits_refunded: 1,
        sources: [],
        steps: [{ id: "item_2", tool: "nichepop.hn_search", detail: "Raycast", status: "stopped", credits: 0 }],
        notices: [],
      },
    }),
  ]);
  const answer = reply(messages);
  assert.deepEqual([answer.text, answer.status, answer.error?.code, answer.points, answer.refunded], ["Raycast 最近", "canceled", "CANCELLED", 1, 1]);
  assert.deepEqual(answer.steps.map((s) => s.status), ["stopped"]);
  assert.equal(isHiddenReply(messages, 1), false);
});

test("a stopped or failed reply with no text still shows, with why it ended", () => {
  const messages = messagesFromServer([
    question,
    msg(2, { status: "canceled", run_id: "run_1", payload: { status: "canceled", error: { code: "CANCELLED" }, credits_charged: 0, credits_refunded: 0, sources: [], steps: [], notices: [] } }),
    msg(3, { role: "user", content: "再试一次" }),
    msg(4, { status: "failed", run_id: "run_2", payload: { status: "failed", error: { code: "TIMEOUT", message: "timed out" }, credits_refunded: 1, steps: [{ id: "item_1", tool: "web_search", detail: "x" }] } }),
    // Fields missing or broken: the end still reads, with the backend's defaults.
    msg(5, { status: "failed", run_id: "run_3", payload: { status: "failed", steps: [null, { id: "z" }, "x"], sources: "nope", credits_charged: -3 } }),
    msg(6, { status: "canceled", run_id: "run_4", payload: { status: "canceled", error: "x" } }),
  ]);
  const replies = messages.filter((m) => m.role === "ai" && m.type === "text");
  assert.equal(replies.length, 4);
  const [stopped, failed, broken, canceled] = replies;
  assert.ok(stopped.role === "ai" && stopped.type === "text" && failed.role === "ai" && failed.type === "text");
  assert.ok(broken.role === "ai" && broken.type === "text" && canceled.role === "ai" && canceled.type === "text");
  assert.deepEqual([stopped.text, stopped.status, stopped.error?.code, stopped.refunded], ["", "canceled", "CANCELLED", 0]);
  // A step not finished when the run failed failed with it.
  assert.deepEqual([failed.status, failed.error?.code, failed.refunded, failed.steps[0].status], ["failed", "TIMEOUT", 1, "error"]);
  assert.deepEqual([broken.status, broken.error?.code, broken.steps, broken.sources, broken.points], ["failed", "PROVIDER_ERROR", [], [], 0]);
  assert.deepEqual([canceled.status, canceled.error?.code], ["canceled", "CANCELLED"]);
  for (const message of replies) assert.equal(isHiddenReply(messages, messages.indexOf(message)), false);
});

test("replies saved before #169 show as before: text only, empty ones left out", () => {
  const messages = messagesFromServer([question, msg(2, { content: "Old answer.", run_id: "run_1", payload: {} }), msg(3, { content: "", payload: {} }), msg(4, { content: "No payload." })]);
  assert.deepEqual(
    messages.map((m) => (m.role === "ai" && m.type === "text" ? [m.text, m.status, m.points, m.steps.length, m.sources.length] : m.role)),
    ["user", ["Old answer.", "done", 0, 0, 0], ["No payload.", "done", 0, 0, 0]],
  );
  assert.equal(savedReply({}), null);
  assert.equal(savedReply({ status: "running" }), null);
  assert.equal(savedReply(null), null);
  // Backend main saved AIsa's quote with the steps, and a session ID as the lookup's detail: neither is shown.
  const aisa = savedReply({
    status: "completed",
    steps: [
      { id: "q", tool: "aisa.batch_quote", status: "done" },
      { id: "u", tool: "aisa.batch_use", detail: "ses_4a7c2045-cd60-42f7-9d39-a252622c95c8", status: "done" },
    ],
  });
  assert.deepEqual(aisa?.steps.map((s) => [s.id, s.detail]), [["u", ""]]);
});

test("a reply that only carried an offer stays hidden once saved", () => {
  const messages = messagesFromServer([
    question,
    msg(2, { run_id: "run_1", payload: { status: "completed", credits_charged: 0, credits_refunded: 0, sources: [], steps: [], notices: [] } }),
    msg(3, { type: "report_offer", run_id: "run_1", payload: { kind: "product", subject: "raycast.com", estimate_credits: [20, 20], kinds: ["product", "market"] } }),
  ]);
  assert.deepEqual(messages.map((m) => (m.role === "ai" ? `ai:${m.type}` : m.role)), ["user", "ai:text", "ai:offer"]);
  assert.equal(isHiddenReply(messages, 1), true);
});

test("a first message refused for points says the backend deleted its conversation", () => {
  const refused = (data: unknown) => new ApiError("not enough credits", 402, 402, data);
  assert.deepEqual(runError(refused({ code: "INSUFFICIENT_CREDITS", need: 1, balance: 0, conversation_deleted: true })), { code: "INSUFFICIENT_CREDITS", need: 1, balance: 0, conversationDeleted: true });
  // Older backends, and a conversation with messages already: kept.
  assert.deepEqual(runError(refused({ code: "INSUFFICIENT_CREDITS", need: 1, balance: 0 })), { code: "INSUFFICIENT_CREDITS", need: 1, balance: 0 });
  assert.equal(runError(refused({ code: "INSUFFICIENT_CREDITS", conversation_deleted: "yes" })).conversationDeleted, undefined);
  assert.deepEqual(runError(new ApiError("busy", 409, 409, { code: "BUSY", conversation_id: "c", run_id: "r" })), { code: "BUSY", conversationId: "c", runId: "r" });
  assert.deepEqual(runError(new StreamLostError()), { code: "STREAM_LOST" });
  assert.deepEqual(runError(new Error("x")), { code: "generic" });
  // Problems the reader can act on, said as such (#190 review): offline, too many tries, too long.
  assert.deepEqual(runError(new TypeError("Failed to fetch")), { code: "OFFLINE" });
  assert.deepEqual(runError(new ApiError("http 429", 429, 429)), { code: "RATE_LIMITED" });
  assert.deepEqual(runError(new ApiError("content exceeds 20000 characters", 400, 400)), { code: "TOO_LONG" });
  assert.deepEqual(runError(new ApiError("bad request", 400, 400)), { code: "generic" });
});

test("demo: the seeded answers carry their lookups and points, as a saved reply does", () => {
  for (const locale of ["zh", "en"] as const) {
    for (const chat of getSeedConversations(locale).filter((c) => c.id !== "c-schedule")) {
      const answer = reply(chat.messages);
      assert.deepEqual([answer.status, answer.points, answer.steps.length], ["done", 1, 2], `${locale} ${chat.id}`);
      assert.ok(answer.steps.every((s) => s.status === "done" && s.detail));
      assert.ok(answer.sources.length > 0);
    }
  }
});

test("reports deleted on the Reports page: their cards say so, one still running stops running, others stay as they were", async () => {
  const { markReportsDeleted } = await import("../lib/data/chat");
  type M = import("../lib/data/chat").ChatMessage;
  const done: M = { id: "a", role: "report", kind: "product", subject: "x", reportId: "rpt_1", ...newRun(), status: "done", runId: "run_a" };
  const writing: M = { id: "b", role: "report", kind: "market", subject: "y", ...newRun(), runId: "run_b", queuePosition: 4 };
  const other: M = { id: "c", role: "report", kind: "market", subject: "z", reportId: "rpt_9", ...newRun(), status: "done" };
  const reply: M = { id: "d", role: "ai", type: "text", text: "hi", sources: [], ...newRun(), runId: "run_b" };
  const messages = [done, writing, other, reply];
  const marked = markReportsDeleted(messages, [{ id: "rpt_1" }, { id: "rpt_2", runId: "run_b" }]);
  const [a, b, c, d] = marked;
  assert.ok(a.role === "report" && a.deleted === true && a.status === "done");
  assert.ok(b.role === "report" && b.deleted === true && b.status === "canceled" && b.queuePosition === undefined);
  assert.equal(c, other);
  assert.equal(d, reply);
  // Nothing matches: the very same list, so nothing re-renders or is saved again.
  assert.equal(markReportsDeleted(messages, [{ id: "rpt_x", runId: "run_x" }]), messages);
  assert.equal(markReportsDeleted(marked, [{ id: "rpt_1" }]), marked);
});

test("task #46 A: a web search step shows what it searched, and the pages it found when the backend names them, live and after a reload", () => {
  const ev = (type: RunEvent["type"], data: unknown) => ({ id: type, type, data }) as RunEvent;
  const events: RunEvent[] = [
    ev("run.created", { run_id: "run_1" }),
    // The backend knows what was searched only when it is done: started without a detail, completed with it.
    ev("tool.started", { id: "ws_1", tool: "web_search", detail: "" }),
    ev("tool.completed", { id: "ws_1", tool: "web_search", detail: '{"query":"nichepop 官网"}', urls: ["https://www.nichepop.app/", "https://nichepop.app/", "ftp://x", 3, "https://news.example/a", "https://www.nichepop.app/"] }),
    ev("tool.started", { id: "ws_2", tool: "web_search", detail: '{"query":"nichepop 新闻"}' }),
    ev("tool.completed", { id: "ws_2", tool: "web_search" }),
    ev("message.completed", { content: "Answer." }),
    ev("run.completed", { credits_charged: 1 }),
  ];
  let live: ChatMessage[] = [{ id: "m", role: "ai", type: "text", text: "", sources: [], ...newRun() }];
  for (const event of events) live = applyRunEvent(live, "m", event);
  const answer = reply(live);
  assert.deepEqual(
    answer.steps.map((step) => [step.tool, step.detail, step.status, step.pages]),
    [
      ["web_search", "nichepop 官网", "done", ["https://www.nichepop.app/", "https://nichepop.app/", "https://news.example/a"]],
      ["web_search", "nichepop 新闻", "done", undefined],
    ],
  );
  const saved = reply(
    messagesFromServer([
      msg(2, {
        id: "m",
        content: "Answer.",
        payload: { status: "completed", credits_charged: 1, sources: [], notices: [], steps: [{ id: "ws_1", tool: "web_search", detail: "nichepop 官网", status: "done", urls: ["https://www.nichepop.app/", "javascript:alert(1)"] }] },
      }),
    ]),
  );
  assert.deepEqual(saved.steps[0].pages, ["https://www.nichepop.app/"]);
});

test("joint run of task #46, item 5: the same page at another #anchor is one page, under a step and among the sources, live and after a reload", () => {
  const ev = (type: RunEvent["type"], data: unknown) => ({ id: type, type, data }) as RunEvent;
  const doc = "https://cursor.com/docs/models-and-pricing.md";
  const events: RunEvent[] = [
    ev("tool.started", { id: "ws_1", tool: "web_search", detail: "" }),
    ev("tool.completed", { id: "ws_1", tool: "web_search", detail: "cursor pricing", urls: [`${doc}#1`, `${doc}#2`, "https://cursor.com/pricing"] }),
    ev("source.added", { url: `${doc}#1` }),
    ev("source.added", { url: `${doc}#2` }),
    ev("source.added", { url: "https://cursor.com/pricing" }),
    ev("message.completed", { content: "Answer." }),
    ev("run.completed", { credits_charged: 1 }),
  ];
  let live: ChatMessage[] = [{ id: "m", role: "ai", type: "text", text: "", sources: [], ...newRun() }];
  for (const event of events) live = applyRunEvent(live, "m", event);
  const answer = reply(live);
  assert.deepEqual(answer.steps[0].pages, [doc, "https://cursor.com/pricing"]);
  assert.deepEqual(answer.sources, [doc, "https://cursor.com/pricing"]);
  const saved = reply(
    messagesFromServer([
      msg(2, { id: "m", content: "Answer.", payload: { status: "completed", credits_charged: 1, sources: [`${doc}#1`, `${doc}#2`], notices: [], steps: [{ id: "ws_1", tool: "web_search", detail: "cursor pricing", status: "done", urls: [`${doc}#1`, `${doc}#2`] }] } }),
    ]),
  );
  assert.deepEqual(saved.steps[0].pages, [doc]);
  assert.deepEqual(saved.sources, [doc]);
});

test("joint run of task #46, item 1: a web search the backend did not make is no success, and says why, live and after a reload", () => {
  const ev = (type: RunEvent["type"], data: unknown) => ({ id: type, type, data }) as RunEvent;
  const events: RunEvent[] = [
    ev("tool.started", { id: "ws_4", tool: "web_search", detail: "" }),
    ev("tool.completed", { id: "ws_4", tool: "web_search", detail: "zentrivo founder", error: "limit" }),
    ev("tool.started", { id: "ws_5", tool: "web_search", detail: "" }),
    ev("tool.completed", { id: "ws_5", tool: "web_search", detail: "linear changelog", error: "unavailable" }),
    // Another tool's error is no search refusal.
    ev("tool.started", { id: "x_1", tool: "nichepop.hn_search", detail: "Linear" }),
    ev("tool.completed", { id: "x_1", tool: "nichepop.hn_search", error: "limit" }),
    ev("message.completed", { content: "Answer." }),
    ev("run.completed", { credits_charged: 1 }),
  ];
  let live: ChatMessage[] = [{ id: "m", role: "ai", type: "text", text: "", sources: [], ...newRun() }];
  for (const event of events) live = applyRunEvent(live, "m", event);
  assert.deepEqual(
    reply(live).steps.map((step) => [step.detail, step.status, step.refused]),
    [
      ["zentrivo founder", "error", "limit"],
      ["linear changelog", "error", "unavailable"],
      ["Linear", "error", undefined],
    ],
  );
  const saved = reply(
    messagesFromServer([
      msg(2, {
        id: "m",
        content: "Answer.",
        payload: {
          status: "completed", credits_charged: 1, sources: [], notices: [],
          steps: [
            { id: "ws_4", tool: "web_search", detail: "zentrivo founder", status: "error", refused: "limit" },
            { id: "ws_5", tool: "web_search", detail: "linear changelog", status: "error", refused: "unavailable" },
            { id: "ws_6", tool: "web_search", detail: "older", status: "error" },
          ],
        },
      }),
    ]),
  );
  assert.deepEqual(saved.steps.map((step) => [step.status, step.refused]), [["error", "limit"], ["error", "unavailable"], ["error", undefined]]);
  // The words: limit reached, unavailable, or (saved without a reason) not searched; never a tick.
  assert.equal(zh.ask.searchRefused.limit, "已到上限，没有搜");
  assert.equal(zh.ask.searchRefused.unavailable, "搜索暂不可用");
  assert.equal(zh.ask.searchRefused.other, "没有搜");
  assert.equal(en.ask.searchRefused.limit, "limit reached, not searched");
  const view = readFileSync(join(process.cwd(), "components/chat/run-steps.tsx"), "utf8");
  assert.match(view, /const failed = isWebSearch\(step\.tool\) \? t\.ask\.searchRefused\[step\.refused \?\? "other"\] : t\.ask\.stepFailed/);
  assert.match(view, /status === "done" \? \(\s*<Check/);
});
