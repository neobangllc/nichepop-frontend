import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

// The 12-18 retest batch, second part: the program's question and its choices first (rule 1), and
// /channels?tab=feishu reached signed out (rule 6). Rules 2–5 are in monitor-channels and feishu-setup.

const read = (...parts: string[]) => readFileSync(path.join(process.cwd(), ...parts), "utf8");

function load() {
  process.env.NEXT_PUBLIC_API_BASE_URL = "https://api.example.com/api/v1";
  delete process.env.NEXT_PUBLIC_DEMO_MODE;
  for (const mod of ["../lib/env", "../lib/api", "../lib/auth", "../lib/demo", "../lib/api/client", "../lib/api/agent", "../lib/data/chat"]) {
    delete require.cache[require.resolve(mod)];
  }
  return { chat: require("../lib/data/chat") as typeof import("../lib/data/chat") };
}

const lead = "已把「Linear」的监控从每 6 小时改成每天 09:00。\n\n有 2 个叫「Notion」的监控，要改哪一个？\n\n";
const answer = "Linear 最近在 X 上讨论最多的是新的路线图功能。";
const content = lead + answer;
const choices = ["Notion · 每天 09:00", "Notion · 每周一 09:00 · notion.so"];

function streamed(events: { type: string; data: Record<string, unknown> }[]) {
  const { chat } = load();
  let messages: import("../lib/data/chat").ChatMessage[] = [{ id: "m1", role: "ai", type: "text", text: "", sources: [], ...chat.newRun() }];
  for (const [i, event] of events.entries()) messages = chat.applyRunEvent(messages, "m1", { id: String(i + 1), ...event } as never);
  const m = messages[0];
  assert.ok(m.role === "ai" && m.type === "text");
  return m;
}

test("rule 1: the program's question, then its choices, then the rest; the same live and after a reload", () => {
  const { chat } = load();
  // Live: the program's deltas are marked `program`; message.completed brings lead_text.
  const live = streamed([
    { type: "message.delta", data: { delta: lead, program: true } },
    { type: "message.delta", data: { delta: answer } },
    { type: "message.completed", data: { content, quick_replies: choices, lead_text: lead.trimEnd() } },
    { type: "run.completed", data: { credits_charged: 1 } },
  ]);
  // lead_text is the prefix without the blank lines after it.
  assert.equal(live.leadText, lead.trimEnd());
  assert.deepEqual(chat.replySections(live.text, live.leadText), { lead: lead.trimEnd(), rest: answer });
  // While streaming, the program's text goes first even when it comes after some of the model's.
  const { chat: c2 } = load();
  let live2: import("../lib/data/chat").ChatMessage[] = [{ id: "m1", role: "ai", type: "text", text: "", sources: [], ...c2.newRun() }];
  live2 = c2.applyRunEvent(live2, "m1", { id: "1", type: "message.delta", data: { delta: "Linear 最近" } } as never);
  live2 = c2.applyRunEvent(live2, "m1", { id: "2", type: "message.delta", data: { delta: "已改好。", program: true } } as never);
  live2 = c2.applyRunEvent(live2, "m1", { id: "3", type: "message.delta", data: { delta: "\n\n", program: true } } as never);
  live2 = c2.applyRunEvent(live2, "m1", { id: "4", type: "message.delta", data: { delta: "很热闹。" } } as never);
  const mid = live2[0];
  assert.ok(mid.role === "ai" && mid.type === "text");
  assert.equal(mid.text, "已改好。\n\nLinear 最近很热闹。");
  // Without the blank line sent as program text, one is put between them all the same.
  let live3: import("../lib/data/chat").ChatMessage[] = [{ id: "m1", role: "ai", type: "text", text: "", sources: [], ...c2.newRun() }];
  live3 = c2.applyRunEvent(live3, "m1", { id: "1", type: "message.delta", data: { delta: "Linear 最近" } } as never);
  live3 = c2.applyRunEvent(live3, "m1", { id: "2", type: "message.delta", data: { delta: "已改好。", program: true } } as never);
  assert.ok(live3[0].role === "ai" && live3[0].type === "text" && live3[0].text === "已改好。\n\nLinear 最近");
  // Done without lead_text (only a monitor change, or the program wrote it all): no lead, as after a reload.
  const marked = streamed([
    { type: "message.delta", data: { delta: lead, program: true } },
    { type: "message.completed", data: { content: lead.trim() } },
  ]);
  assert.equal(marked.leadText, undefined);
  // Reloaded: payload.lead_text, the same sections.
  const saved = chat.messagesFromServer([
    { id: "u1", conversation_id: "c1", sequence: 1, role: "user", content: "把 Notion 改成每天，顺便 Linear 最近怎么样", status: "completed", type: "text", created_at: "2026-12-18T09:00:00Z" },
    { id: "a1", conversation_id: "c1", run_id: "r1", sequence: 2, role: "assistant", content, status: "completed", type: "text", payload: { status: "completed", credits_charged: 1, sources: [], steps: [], notices: [], quick_replies: choices, lead_text: lead.trimEnd() }, created_at: "2026-12-18T09:00:05Z" },
  ]);
  const reloaded = saved.find((m) => m.id === "a1");
  assert.ok(reloaded && reloaded.role === "ai" && reloaded.type === "text");
  assert.equal(reloaded.leadText, live.leadText);
  assert.deepEqual(reloaded.quickReplies, live.quickReplies);
  assert.deepEqual(chat.replySections(reloaded.text, reloaded.leadText), chat.replySections(live.text, live.leadText));
});

test("rule 1: no lead_text, the choices stay under the whole answer; only a monitor change, nothing moves", () => {
  const { chat } = load();
  const plain = streamed([
    { type: "message.delta", data: { delta: "要分析谁？" } },
    { type: "message.completed", data: { content: "要分析谁？", quick_replies: ["是，生成", "换一个"] } },
  ]);
  assert.equal(plain.leadText, undefined);
  assert.deepEqual(chat.replySections(plain.text, plain.leadText), { lead: "", rest: "要分析谁？" });
  // A lead the text does not start with (or blank) is not used.
  assert.deepEqual(chat.replySections("别的回答", "已把"), { lead: "", rest: "别的回答" });
  assert.equal(chat.readLeadText("  "), undefined);
  assert.equal(chat.readLeadText(42), undefined);
  // message.completed saying lead_text: "" wins over what streamed: the reload has none either.
  const cleared = streamed([
    { type: "message.delta", data: { delta: "已改好。", program: true } },
    { type: "message.completed", data: { content: "已改好。", lead_text: "" } },
  ]);
  assert.equal(cleared.leadText, undefined);
  // The reply view: the choices go under the lead only when there are choices; otherwise one text.
  const page = read("app", "(workspace)", "ask", "page.tsx");
  assert.match(page, /replySections\(message\.text, quickReplies\.length > 0 \? message\.leadText : undefined\)/);
  assert.match(page, /\{lead && choices\}/);
  assert.match(page, /\{!lead && choices\}/);
});

test("rule 6: /channels?tab=feishu signed out asks to sign in there and comes back to it", () => {
  delete require.cache[require.resolve("../lib/oauth-flow")];
  const { resolveSignInDestination } = require("../lib/oauth-flow") as typeof import("../lib/oauth-flow");
  assert.equal(resolveSignInDestination("/channels?tab=feishu"), "/channels?tab=feishu");
  // Email sign-in closes the dialog on the same page; the page is behind the sign-in gate, Feishu its first tab.
  const page = read("components", "channels", "channels-page.tsx");
  assert.match(page, /<AccountGate page="channels">/);
  assert.match(page, /params\.get\("tab"\) === "email" \? "email" : "feishu"/);
});
