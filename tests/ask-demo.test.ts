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

test("demo: answer then suggest, follow-ups and repeats only answered, an explicit request only suggested", async () => {
  const product = await ask("t-1", "PagePulse 这个产品怎么样");
  assert.deepEqual(product.events.filter((t) => t !== "message.delta"), ["run.created", "source.added", "source.added", "message.completed", "report.offer", "run.completed"]);
  assert.deepEqual(shape(product.added), ["text", "offer:product"]);
  const reply = product.added[0];
  assert.ok(reply.role === "ai" && reply.type === "text");
  assert.equal(reply.status, "done");
  assert.equal(reply.points, 1);
  assert.match(reply.text, /pagepulse\.dev/);
  // The answer never mentions what a lookup cost.
  assert.doesNotMatch(reply.text, /扣|美元|USD/);

  const followUp = await ask("t-1", "展开说说，分析一下", product.messages);
  assert.deepEqual(shape(followUp.added), ["text"]);
  assert.equal(followUp.charged, 1);

  const again = await ask("t-1", "PagePulse 的定价贵不贵？", followUp.messages);
  assert.deepEqual(shape(again.added), ["text"]);

  const market = await ask("t-2", "AI 视频生成这个赛道还能进吗？");
  assert.deepEqual(shape(market.added), ["text", "offer:market"]);

  // A question about a report is a question: answered.
  const aboutReport = await ask("t-4", "PagePulse 的报告里说流量涨了，为什么？");
  assert.equal(shape(aboutReport.added)[0], "text");

  const explicit = await ask("t-3", "给我出一份 PagePulse 的报告");
  assert.deepEqual(explicit.events, ["run.created", "report.offer", "run.completed"]);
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
  assert.equal(pricing.report_analysis, 20);
  assert.deepEqual([pricing.estimates.product, pricing.estimates.market], [[20, 20], [20, 20]]);
  assert.equal(zh.ask.estimate(20, 20), "20 点");
  assert.equal(en.ask.estimate(20, 20), "20 points");
  assert.equal(zh.ask.estimate(5, 7), "预计 5–7 点");
});
