import assert from "node:assert/strict";
import { test } from "node:test";

// The demo analyst (lib/data/agent-demo.ts) plays "answer first, then suggest" (backend #46, frontend #43)
// with the same events the backend streams, folded by the page's applyRunEvent.

import type { RunEvent } from "../lib/api/agent";
import { demoSendMessage, demoSubject } from "../lib/data/agent-demo";
import { applyRunEvent, isEmptyReply, newRun, type ChatMessage } from "../lib/data/chat";

test("demo: what a message is about", () => {
  assert.deepEqual(demoSubject("PagePulse 这个产品怎么样"), { kind: "product", name: "PagePulse", subject: "pagepulse.dev" });
  assert.deepEqual(demoSubject("How is pagepulse.dev doing?"), { kind: "product", name: "pagepulse.dev", subject: "pagepulse.dev" });
  assert.deepEqual(demoSubject("AI 视频生成这个赛道还能进吗？"), { kind: "market", name: "AI 视频生成", subject: "AI 视频生成" });
  assert.deepEqual(demoSubject("给我出一份 AI 视频生成赛道的报告"), { kind: "market", name: "AI 视频生成", subject: "AI 视频生成" });
  assert.deepEqual(demoSubject("AI 视频生成工具怎么样")?.kind, "market");
  assert.deepEqual(demoSubject("给我出一份 AI 视频生成的报告")?.name, "AI 视频生成");
  assert.deepEqual(demoSubject("跨境电商这个市场怎么样")?.name, "跨境电商");
  assert.deepEqual(demoSubject("Make me a report on the AI video market")?.name, "AI video");
  assert.equal(demoSubject("展开说说，分析一下"), undefined);
});

async function ask(conversationId: string, content: string, previous: ChatMessage[] = []) {
  const events: RunEvent[] = [];
  let messages: ChatMessage[] = [...previous, { id: `u-${previous.length}`, role: "user", text: content }, { id: `a-${previous.length}`, role: "ai", type: "text", text: "", sources: [], ...newRun() }];
  const replyId = `a-${previous.length}`;
  await demoSendMessage(conversationId, content, {
    locale: "zh",
    onEvent: (event) => {
      events.push(event);
      messages = applyRunEvent(messages, replyId, event);
    },
  });
  const added = messages.slice(previous.length + 1);
  return { events: events.map((e) => e.type), added, messages, charged: (events.at(-1) as Extract<RunEvent, { type: "run.completed" }>).data.credits_charged };
}

const shape = (messages: ChatMessage[]) => messages.map((m) => (m.role === "ai" ? (m.type === "offer" ? `offer:${m.kind}` : m.type) : m.role));

test("demo: a question about what is new is answered, then a monitor suggested once; a request on a schedule gets the monitor offer alone", async () => {
  const recent = await ask("t-m1", "最近有人在讨论 Raycast 吗");
  assert.deepEqual(recent.events.filter((t) => t !== "message.delta"), ["run.created", "run.started", "tool.started", "tool.completed", "tool.started", "tool.completed", "message.completed", "monitor.offer", "run.completed"]);
  assert.deepEqual(shape(recent.added), ["text", "monitor_offer"]);
  const card = recent.added[1];
  assert.ok(card.role === "ai" && card.type === "monitor_offer");
  assert.deepEqual(card.offer, { subject: "Raycast", prompt: "Raycast 有什么新讨论和新动态" });
  assert.equal(recent.charged, 5);

  // The same subject again: only answered. Never a report and a monitor in one reply.
  const again = await ask("t-m1", "Raycast 最近有什么新动态？", recent.messages);
  assert.deepEqual(shape(again.added), ["text"]);
  const product = await ask("t-m2", "PagePulse 最近有人在讨论吗");
  assert.deepEqual(shape(product.added), ["text", "monitor_offer"]);

  const explicit = await ask("t-m3", "每天早上 9 点提醒我 Raycast 的新讨论");
  assert.deepEqual(explicit.events, ["run.created", "run.started", "monitor.offer", "run.completed"]);
  assert.deepEqual(shape(explicit.added), ["text", "monitor_offer"]);
  assert.ok(isEmptyReply(explicit.added[0]));
  const alone = explicit.added[1];
  assert.ok(alone.role === "ai" && alone.type === "monitor_offer");
  assert.deepEqual(alone.offer, { subject: "Raycast", prompt: "Raycast 的新讨论", schedule: "daily", hour: 9, minute: 0 });
  assert.equal(explicit.charged, 0);

  // A general question about what is new names nothing to watch: only answered.
  const general = await ask("t-m5", "最近有什么好做的方向");
  assert.deepEqual(shape(general.added).filter((x) => x === "monitor_offer"), []);
  const english = await ask("t-m6", "Anything new on Linear lately?");
  const englishCard = english.added[1];
  assert.ok(englishCard?.role === "ai" && englishCard.type === "monitor_offer" && englishCard.offer.subject === "Linear");
  // Asked for a report on what is new: a report, not a monitor.
  const report = await ask("t-m4", "给我出一份 PagePulse 最近动态的报告");
  assert.deepEqual(shape(report.added), ["text", "offer:product"]);
});

test("demo: answer then suggest, follow-ups and repeats only answered, an explicit request only suggested", async () => {
  const product = await ask("t-1", "PagePulse 这个产品怎么样");
  assert.deepEqual(product.events.filter((t) => t !== "message.delta"), ["run.created", "run.started", "tool.started", "tool.completed", "tool.started", "tool.completed", "source.added", "source.added", "message.completed", "report.offer", "run.completed"]);
  assert.deepEqual(shape(product.added), ["text", "offer:product"]);
  const reply = product.added[0];
  assert.ok(reply.role === "ai" && reply.type === "text");
  assert.equal(reply.status, "done");
  assert.equal(reply.points, 5);
  // Its lookups show as steps, as a real reply's do (and as the saved reply keeps them, backend #169).
  assert.deepEqual(reply.steps.map((step) => [step.detail, step.status]), [["PagePulse", "done"], ["PagePulse", "done"]]);
  assert.match(reply.text, /pagepulse\.dev/);
  // The answer never mentions what a lookup cost.
  assert.doesNotMatch(reply.text, /扣|美元|USD/);

  const followUp = await ask("t-1", "展开说说，分析一下", product.messages);
  assert.deepEqual(shape(followUp.added), ["text"]);
  // A follow-up goes on from what was found: no new lookups.
  assert.ok(!followUp.events.includes("tool.started"));
  assert.equal(followUp.charged, 5);

  const again = await ask("t-1", "PagePulse 的定价贵不贵？", followUp.messages);
  assert.deepEqual(shape(again.added), ["text"]);

  const market = await ask("t-2", "AI 视频生成这个赛道还能进吗？");
  assert.deepEqual(shape(market.added), ["text", "offer:market"]);

  // A question about a report is a question: answered.
  const aboutReport = await ask("t-4", "PagePulse 的报告里说流量涨了，为什么？");
  assert.equal(shape(aboutReport.added)[0], "text");

  const explicit = await ask("t-3", "给我出一份 PagePulse 的报告");
  assert.deepEqual(explicit.events, ["run.created", "run.started", "report.offer", "run.completed"]);
  // The reply stays, empty and done (the page does not show it), with the offer under it.
  assert.deepEqual(shape(explicit.added), ["text", "offer:product"]);
  assert.ok(isEmptyReply(explicit.added[0]));
  assert.equal(explicit.charged, 0);
});

test("demo prices are the backend's flat ones, and a flat estimate reads as one price", async () => {
  const { demoPricing } = await import("../lib/data/agent-demo");
  const { zh } = await import("../lib/i18n/zh");
  const { en } = await import("../lib/i18n/en");
  const pricing = demoPricing();
  assert.equal(pricing.flat, true);
  assert.equal(pricing.reply, 5);
  assert.equal(pricing.report_analysis, 20);
  assert.deepEqual([pricing.estimates.product, pricing.estimates.market], [[20, 20], [20, 20]]);
  assert.equal(zh.ask.estimate(20, 20), "20 点");
  assert.equal(en.ask.estimate(20, 20), "20 points");
  assert.equal(zh.ask.estimate(5, 7), "预计 5–7 点");
});
