import assert from "node:assert/strict";
import { test } from "node:test";
import type { Message } from "../lib/api/agent";
import { activeRunMessage, titleFromQuestion, fromStored, getSeedConversations, messagesFromServer, type ChatMessage } from "../lib/data/chat";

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

test("demo: one seeded chat is a scheduled request answered with the monitor offer alone", () => {
  for (const locale of ["zh", "en"] as const) {
    const seeds = getSeedConversations(locale);
    const scheduled = seeds.find((c) => c.id === "c-schedule");
    assert.ok(scheduled, locale);
    assert.equal(scheduled.messages.length, 2);
    const offer = scheduled.messages[1];
    assert.ok(offer.role === "ai" && offer.type === "monitor_offer");
    assert.deepEqual([offer.offer.subject, offer.offer.schedule, offer.offer.hour], ["Pingward / StatusCake", "daily", 9]);
    assert.ok(offer.offer.prompt.includes("Pingward"));
    assert.deepEqual(seeds.filter((c) => c.id !== "c-schedule").map((c) => c.id).sort(), ["c-market", "c-product"]);
  }
});

test("an answer followed by its monitor offer loads in that order; an offer alone has no reply", () => {
  const messages = messagesFromServer([
    msg(3, { type: "monitor_offer", content: "", payload: { subject: "Raycast", prompt: "Raycast 有什么新讨论" } }),
    msg(1, { role: "user", content: "最近有人在讨论 Raycast 吗" }),
    msg(2, { content: "有几条新帖子。", run_id: "run_1" }),
    msg(4, { role: "user", content: "每天早上 9 点提醒我 Linear 的新讨论" }),
    msg(5, { type: "monitor_offer", content: "", payload: { subject: "Linear", prompt: "Linear 的新讨论", schedule: "daily", hour: 9, minute: 0 } }),
    // Without the fields it needs: left out.
    msg(6, { type: "monitor_offer", content: "", payload: { subject: "x" } }),
  ]);
  assert.deepEqual(messages.map((m) => (m.role === "ai" ? `ai:${m.type}` : m.role)), ["user", "ai:text", "ai:monitor_offer", "user", "ai:monitor_offer"]);
  const offer = messages[4];
  assert.ok(offer.role === "ai" && offer.type === "monitor_offer");
  assert.deepEqual(offer.offer, { subject: "Linear", prompt: "Linear 的新讨论", schedule: "daily", hour: 9, minute: 0 });
  // The saved message is what a monitor made from the card names (offer_message_id); none was made yet.
  assert.deepEqual([offer.offerMessageId, offer.monitor], [messages[4].id, null]);
});

test("demo chats saved before #45 keep their monitor offers in the new shape", () => {
  const [chat] = fromStored([
    {
      id: "c-1",
      updatedAt: 1,
      messages: [
        { id: "u", role: "user", text: "每天提醒我看看 HN" },
        { id: "o", role: "ai", type: "monitor_offer", question: "每天提醒我看看 HN", prefill: { prompt: "看看 HN", schedule: "daily", channels: [] } },
        { id: "bad", role: "ai", type: "monitor_offer", question: "x", prefill: { channels: [] } },
      ] as unknown as ChatMessage[],
    },
  ]);
  assert.deepEqual(chat.messages.map((m) => m.id), ["u", "o"]);
  assert.deepEqual(chat.messages[1], { id: "o", role: "ai", type: "monitor_offer", offer: { subject: "看看 HN", prompt: "看看 HN", schedule: "daily" }, monitor: null });
  assert.deepEqual(fromStored(null as unknown as []), []);
  // A new-shape offer keeps its saved message and the monitor made from it (an old `at` is dropped); a broken entry is dropped on its own.
  const [kept] = fromStored([
    { id: "c-2", updatedAt: 1, messages: [null, { id: "n", role: "ai", type: "monitor_offer", offer: { subject: "Raycast", prompt: "p" }, at: 5, offerMessageId: "msg_1", monitor: { id: "rcfg_1", deleted: true } }] as unknown as ChatMessage[] },
    null as unknown as never,
  ]);
  assert.deepEqual(kept.messages, [{ id: "n", role: "ai", type: "monitor_offer", offer: { subject: "Raycast", prompt: "p" }, offerMessageId: "msg_1", monitor: { id: "rcfg_1", deleted: true } }]);
});

test("a run still going when the conversation is opened becomes the message it is writing", () => {
  const run = { id: "run_9", conversation_id: "conv_1", input_message_id: "msg_3", provider: "agent", model: "", created_at: "2026-12-03T00:00:00Z" };
  const report = activeRunMessage({ ...run, status: "running", purpose: "report", report_kind: "product", subject: "raycast.com" });
  assert.ok(report && report.role === "report");
  assert.deepEqual([report.kind, report.subject, report.runId, report.status, report.steps], ["product", "raycast.com", "run_9", "running", []]);
  const reply = activeRunMessage({ ...run, status: "queued", purpose: "reply" });
  assert.ok(reply && reply.role === "ai" && reply.type === "text");
  assert.deepEqual([reply.text, reply.runId, reply.status], ["", "run_9", "running"]);
  // A report run without a kind the page knows is followed as a reply; a finished run is not followed.
  assert.ok(activeRunMessage({ ...run, status: "running", purpose: "report", report_kind: "weird" })?.role === "ai");
  assert.equal(activeRunMessage({ ...run, status: "completed", purpose: "reply" }), null);
  assert.equal(activeRunMessage(null), null);
});

test("a new conversation is named after the start of its first question, like the backend does", () => {
  assert.equal(titleFromQuestion("  Raycast 这个产品怎么样\n第二行"), "Raycast 这个产品怎么样");
  assert.equal(titleFromQuestion("问".repeat(61)), `${"问".repeat(60)}…`);
  assert.equal(titleFromQuestion("问".repeat(60)), "问".repeat(60));
});

test("a run that ended between reading the conversation and its messages is not shown twice", () => {
  const run = { id: "run_9", conversation_id: "conv_1", input_message_id: "msg_3", provider: "agent", model: "", created_at: "2026-12-03T00:00:00Z", status: "running" as const, purpose: "reply" };
  const question = msg(1, { role: "user", content: "?", run_id: "run_9" });
  // Only the question is saved: the run is still writing its reply.
  assert.ok(activeRunMessage(run, [question]));
  // Its reply was saved in the meantime: nothing to follow.
  assert.equal(activeRunMessage(run, [question, msg(2, { content: "Answer.", run_id: "run_9" })]), null);
  // The same for a report, and for a run that only made an offer.
  const report = { ...run, purpose: "report", report_kind: "product", subject: "raycast.com" };
  assert.ok(activeRunMessage(report, [msg(3, { type: "report_request", role: "user", run_id: "run_9" })]));
  assert.equal(activeRunMessage(report, [msg(4, { type: "report", run_id: "run_9", payload: { report_id: "rpt_1", kind: "product" } })]), null);
  assert.equal(activeRunMessage(run, [msg(5, { type: "report_offer", run_id: "run_9", payload: { kind: "product", subject: "x.com" } })]), null);
  // Another run's reply does not count.
  assert.ok(activeRunMessage(run, [msg(6, { content: "Earlier.", run_id: "run_8" })]));
});
