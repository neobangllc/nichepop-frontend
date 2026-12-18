import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

// The 12-18 retest batch, third part (frontend): the lines of the made and draft monitor cards on one
// baseline (rule 1), and the choices among same-named monitors drawn with the question (rule 2).

const read = (...parts: string[]) => readFileSync(path.join(process.cwd(), ...parts), "utf8");

function load() {
  process.env.NEXT_PUBLIC_API_BASE_URL = "https://api.example.com/api/v1";
  delete process.env.NEXT_PUBLIC_DEMO_MODE;
  for (const mod of ["../lib/env", "../lib/api", "../lib/auth", "../lib/demo", "../lib/api/client", "../lib/api/agent", "../lib/data/chat"]) {
    delete require.cache[require.resolve(mod)];
  }
  return require("../lib/data/chat") as typeof import("../lib/data/chat");
}

type Msg = import("../lib/data/chat").ChatMessage;
const question = "有 2 个叫「Notion」的监控，要改哪一个？\n\n";
const answer = "Linear 最近在 X 上讨论最多的是新的路线图功能。";
const labels = ["Notion · 每天 09:00", "Notion · 每周一 09:00 · notion.so"];
const monitorChoices = [
  { label: labels[0], monitor_id: "rmon_1" },
  { label: labels[1], monitor_id: "rmon_2", message_id: "msg_9" },
];

function run(events: { type: string; data: Record<string, unknown> }[]) {
  const chat = load();
  let messages: Msg[] = [{ id: "m1", role: "ai", type: "text", text: "", sources: [], ...chat.newRun() }];
  const states: Msg[] = [];
  for (const [i, event] of events.entries()) {
    messages = chat.applyRunEvent(messages, "m1", { id: String(i + 1), ...event } as never);
    states.push(messages[0]);
  }
  return { chat, states };
}

const text = (m: Msg) => {
  assert.ok(m.role === "ai" && m.type === "text");
  return m;
};

test("rule 2: the choices come with the program's question, under it, while the answer is still written", () => {
  const { chat, states } = run([
    { type: "message.delta", data: { delta: question, program: true, quick_replies: labels, monitor_choices: monitorChoices } },
    { type: "message.delta", data: { delta: "Linear 最近" } },
    { type: "message.delta", data: { delta: "在 X 上讨论最多的是新的路线图功能。" } },
  ]);
  const first = text(states[0]);
  assert.equal(first.status, "running");
  assert.deepEqual(first.quickReplies, labels);
  // Mid-stream: the question, then (where the choices sit) the model's answer.
  const mid = text(states[2]);
  assert.deepEqual(mid.quickReplies, labels);
  assert.deepEqual(chat.replySections(mid.text, mid.leadText), { lead: question.trimEnd(), rest: answer });
});

test("rule 2: message.completed decides; the same choices are not drawn twice, and none stay when it has none", () => {
  const content = question + answer;
  const { chat, states } = run([
    { type: "message.delta", data: { delta: question, program: true, quick_replies: labels } },
    { type: "message.delta", data: { delta: answer } },
    { type: "message.completed", data: { content, quick_replies: labels, lead_text: question.trimEnd() } },
    { type: "run.completed", data: { credits_charged: 0 } },
  ]);
  const done = text(states[3]);
  assert.deepEqual(done.quickReplies, labels);
  assert.deepEqual(chat.replySections(done.text, done.leadText), { lead: question.trimEnd(), rest: answer });
  // The same as read after a reload.
  const saved = chat.messagesFromServer([
    { id: "u1", conversation_id: "c1", sequence: 1, role: "user", content: "把 Notion 改成每天，顺便 Linear 最近怎么样", status: "completed", type: "text", created_at: "2026-12-18T09:00:00Z" },
    { id: "a1", conversation_id: "c1", run_id: "r1", sequence: 2, role: "assistant", content, status: "completed", type: "text", payload: { status: "completed", credits_charged: 0, sources: [], steps: [], notices: [], quick_replies: labels, lead_text: question.trimEnd(), monitor_choices: monitorChoices }, created_at: "2026-12-18T09:00:05Z" },
  ]);
  const reloaded = text(saved.find((m) => m.id === "a1")!);
  assert.deepEqual(reloaded.quickReplies, done.quickReplies);
  assert.deepEqual(chat.replySections(reloaded.text, reloaded.leadText), chat.replySections(done.text, done.leadText));

  // Completed without choices: none are left from the stream.
  const { states: none } = run([
    { type: "message.delta", data: { delta: question, program: true, quick_replies: labels } },
    { type: "message.completed", data: { content: question.trim() } },
  ]);
  assert.equal(text(none[1]).quickReplies, undefined);
  // A round that saved no reply (no message.completed): what streamed goes, choices too.
  const { states: unsaved } = run([
    { type: "message.delta", data: { delta: question, program: true, quick_replies: labels } },
    { type: "run.completed", data: { credits_charged: 0 } },
  ]);
  assert.equal(text(unsaved[1]).text, "");
  assert.equal(text(unsaved[1]).quickReplies, undefined);
});

test("rule 2: monitor_choices alone give the buttons' labels; other deltas bring none", () => {
  const chat = load();
  assert.deepEqual(chat.streamedChoices({ program: true, monitor_choices: monitorChoices }), labels);
  assert.deepEqual(chat.streamedChoices({ program: true, quick_replies: labels }), labels);
  // Only the program's question brings them.
  assert.deepEqual(chat.streamedChoices({ quick_replies: labels }), []);
  assert.deepEqual(chat.streamedChoices({ program: true }), []);
  assert.deepEqual(chat.streamedChoices({ program: true, monitor_choices: [{ monitor_id: "x" }, null, { label: " " }] }), []);
  // A model delta after them leaves them in place.
  const { states } = run([
    { type: "message.delta", data: { delta: question, program: true, monitor_choices: monitorChoices } },
    { type: "message.delta", data: { delta: answer } },
  ]);
  assert.deepEqual(text(states[1]).quickReplies, labels);
});

test("rule 2: the page shows choices whatever the reply's state, clickable once it is not being written", () => {
  const page = read("app", "(workspace)", "ask", "page.tsx");
  // Running, done, stopped or failed: shown when the reply has them (only under the latest question's reply).
  assert.match(page, /const quick = latest && message\.quickReplies\?\.length \? message\.quickReplies : \[\]/);
  // A reply being written blocks asking (askBlockedBy): the buttons are there, not yet sent on a click.
  assert.match(page, /onQuickReply=\{props\.readOnly \|\| props\.blocked \? undefined : choose\}/);
});

test("rule 2 (#288): stopped or failed after the question, the question and its choices stay, and can be clicked", () => {
  for (const ending of ["run.canceled", "run.failed"] as const) {
    const { states } = run([
      { type: "message.delta", data: { delta: question, program: true, quick_replies: labels, monitor_choices: monitorChoices, monitor_choice_sentence: "把 Notion 改成每天" } },
      { type: "message.delta", data: { delta: "Linear 最近" } },
      { type: ending, data: { code: ending === "run.failed" ? "PROVIDER_ERROR" : "CANCELLED" } },
    ]);
    const ended = text(states[2]);
    assert.equal(ended.status, ending === "run.failed" ? "failed" : "canceled");
    assert.deepEqual(ended.quickReplies, labels);
    assert.ok(ended.text.startsWith(question.trimEnd()));
    // Nothing is being written any more: asking (and so a click on a choice) is open again.
    const { askBlockedBy } = require("../lib/data/report-card") as typeof import("../lib/data/report-card");
    assert.equal(askBlockedBy([ended]), null);
  }
  // Reloaded: the stopped / failed reply as saved (backend #288), its choices with it.
  const chat = load();
  for (const status of ["canceled", "failed"] as const) {
    const saved = chat.messagesFromServer([
      { id: "u1", conversation_id: "c1", sequence: 1, role: "user", content: "把 Linear 和 Notion 都改成每天，另外 Linear 最近有什么更新", status: "completed", type: "text", created_at: "2026-12-18T09:00:00Z" },
      { id: "a1", conversation_id: "c1", run_id: "r1", sequence: 2, role: "assistant", content: question.trimEnd(), status: "completed", type: "text", payload: { status, credits_charged: 0, sources: [], steps: [], notices: [], quick_replies: labels, monitor_choices: monitorChoices, monitor_choice_sentence: "把 Notion 改成每天" }, created_at: "2026-12-18T09:00:05Z" },
    ]);
    const reply = text(saved.find((m) => m.id === "a1")!);
    assert.equal(reply.status, status);
    assert.deepEqual(reply.quickReplies, labels);
  }
});

test("rule 1: the cards' lines name and value on one baseline, tag lines as tall as text lines", () => {
  const card = read("components", "chat", "monitor-offer-card.tsx");
  // Both grids (made and draft) align each line on the baseline, no per-kind padding guess on the label.
  const grids = card.match(/grid grid-cols-\[4\.5rem_minmax\(0,1fr\)\] [^"]*/g) ?? [];
  assert.equal(grids.length, 2);
  for (const grid of grids) {
    assert.match(grid, /items-baseline/);
    assert.doesNotMatch(grid, /items-start/);
  }
  assert.doesNotMatch(card, /still \? "pt-0\.5" : "pt-1\.5"/);
  // The made card: text lines are 24px (leading-6), the tags exactly as tall (h-6, no vertical padding).
  assert.match(grids[0], /leading-6/);
  const chip = card.slice(card.indexOf("function Chips"), card.indexOf("function StateTag"));
  assert.match(chip, /inline-flex h-6 [^"]*items-center/);
  assert.doesNotMatch(chip, /py-0\.5/);
});

test("rule 2 (review): only the question so far, the cursor shows under its choices", () => {
  const page = read("app", "(workspace)", "ask", "page.tsx");
  assert.match(page, /\) : lead \? \(\s*\/\/[^\n]*\n\s*running && <span className="inline-block h-3\.5 w-1\.5 animate-pulse/);
});
