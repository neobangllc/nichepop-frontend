import assert from "node:assert/strict";
import { test } from "node:test";
import type { Message } from "../lib/api/agent";
import { getSeedConversations, messagesFromServer } from "../lib/data/chat";

// A saved conversation as the page shows it, and the demo's scheduled-request example.

const base = { conversation_id: "conv_1", status: "completed", created_at: "2026-12-01T00:00:00Z" };
const msg = (sequence: number, rest: Partial<Message>): Message => ({ id: `msg_${sequence}`, sequence, role: "assistant", content: "", type: "text", ...base, ...rest });

test("saved messages become questions, replies, an offer, the report and its follow-ups", () => {
  const messages = messagesFromServer([
    msg(3, { type: "report_request", role: "user", content: "pagepulse.dev", payload: { kind: "product", subject: "pagepulse.dev" } }),
    msg(1, { role: "user", content: "pagepulse.dev 现在怎么样？" }),
    msg(2, { type: "report_offer", content: "…", payload: { kind: "product", subject: "pagepulse.dev", estimate_credits: [7, 10], kinds: ["product", "market"] } }),
    msg(4, { type: "report", content: "headline", run_id: "run_1", payload: { report_id: "rpt_1", kind: "product", subject: "pagepulse.dev" } }),
    msg(5, { type: "report_followup", content: "Who ranks?\nWhat next?", payload: { report_id: "rpt_1", follow_ups: ["Who ranks?", "What next?"] } }),
    msg(6, { role: "user", content: "Who ranks?" }),
    msg(7, { content: "Three sites." }),
  ]);
  assert.deepEqual(messages.map((m) => (m.role === "ai" ? `ai:${m.type}` : m.role)), ["user", "ai:offer", "report", "ai:followup", "user", "ai:text"]);
  const report = messages[2];
  assert.ok(report.role === "report");
  assert.deepEqual([report.kind, report.subject, report.reportId, report.status, report.report], ["product", "pagepulse.dev", "rpt_1", "done", undefined]);
  const followUp = messages[3];
  assert.ok(followUp.role === "ai" && followUp.type === "followup");
  assert.deepEqual([followUp.reportId, followUp.followUps], ["rpt_1", ["Who ranks?", "What next?"]]);
});

test("an answer followed by its report offer loads in that order, as it streamed", () => {
  const messages = messagesFromServer([
    msg(3, { type: "report_offer", content: "", payload: { kind: "product", subject: "pagepulse.dev", estimate_credits: [7, 10], kinds: ["product", "market"] } }),
    msg(1, { role: "user", content: "PagePulse 这个产品怎么样" }),
    msg(2, { content: "PagePulse is growing.", run_id: "run_1" }),
    msg(4, { role: "user", content: "展开说说，分析一下" }),
    msg(5, { content: "Three moves.", run_id: "run_2" }),
  ]);
  assert.deepEqual(messages.map((m) => (m.role === "ai" ? `ai:${m.type}` : m.role)), ["user", "ai:text", "ai:offer", "user", "ai:text"]);
  const [, reply, offer] = messages;
  assert.ok(reply.role === "ai" && reply.type === "text" && offer.role === "ai" && offer.type === "offer");
  assert.deepEqual([reply.text, reply.status, reply.runId], ["PagePulse is growing.", "done", "run_1"]);
  assert.deepEqual([offer.kind, offer.offer.subject], ["product", "pagepulse.dev"]);
});

test("demo: the seeded report chats answer the question before suggesting the report", () => {
  for (const locale of ["zh", "en"] as const) {
    for (const id of ["c-product", "c-market"]) {
      const chat = getSeedConversations(locale).find((c) => c.id === id);
      assert.ok(chat, `${locale} ${id}`);
      assert.deepEqual(chat.messages.map((m) => (m.role === "ai" ? `ai:${m.type}` : m.role)), ["user", "ai:text", "ai:offer", "report", "ai:followup"]);
      const answer = chat.messages[1];
      assert.ok(answer.role === "ai" && answer.type === "text" && answer.text.length > 100 && answer.sources.length > 0);
    }
  }
});

test("an offer the backend files under keyword is shown as a market offer; unknown shapes are left out", () => {
  const messages = messagesFromServer([
    msg(1, { type: "report_offer", payload: { kind: "keyword", subject: "driftbound codes", estimate_credits: [5, 7] } }),
    msg(2, { type: "report", payload: { kind: "product" } }),
    msg(3, { type: "report_followup", payload: { follow_ups: ["x"] } }),
  ]);
  assert.equal(messages.length, 1);
  assert.ok(messages[0].role === "ai" && messages[0].type === "offer");
  assert.deepEqual([messages[0].kind, messages[0].offer.kinds], ["market", []]);
});

test("demo: one seeded chat is a scheduled request answered with a monitor offer", () => {
  for (const locale of ["zh", "en"] as const) {
    const seeds = getSeedConversations(locale);
    const scheduled = seeds.find((c) => c.id === "c-schedule");
    assert.ok(scheduled, locale);
    const offer = scheduled.messages[1];
    assert.ok(offer.role === "ai" && offer.type === "monitor_offer");
    assert.deepEqual([offer.prefill.schedule, offer.prefill.hour, offer.prefill.channels], ["daily", 9, ["feishu"]]);
    assert.ok(offer.prefill.prompt.includes("Pingward"));
    assert.deepEqual(seeds.filter((c) => c.id !== "c-schedule").map((c) => c.id).sort(), ["c-market", "c-product"]);
  }
});
