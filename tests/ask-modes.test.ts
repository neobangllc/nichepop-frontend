import assert from "node:assert/strict";
import { test } from "node:test";

// The three modes of the Ask AI box (owner, 2026-12-11; docs/frontend-api.md "问 AI 三个模式"): the
// mode kept on each question, the choices under a follow-up question, the cards to confirm that can be
// changed before they are confirmed, and the demo analyst playing all of it.

import { ApiError } from "../lib/api";
import type { Message, RunEvent } from "../lib/api/agent";
import { demoSendMessage } from "../lib/data/agent-demo";
import { monitorPrefillHref, offerSettings, parseMonitorPrefill, readMonitorOffer, settingsPrefill } from "../lib/data/ask-intents";
import { readMode, readQuickReplies } from "../lib/data/ask-modes";
import { applyRunEvent, isEmptyReply, messagesFromServer, newRun, type ChatMessage } from "../lib/data/chat";
import { monitorCardProblem } from "../lib/data/monitor-offer";
import { offerProblem, startProblem } from "../lib/data/report-offer";
import { reportStartError } from "../lib/data/run-error";
import { zh } from "../lib/i18n/zh";

const message = (over: Partial<Message>): Message => ({ id: "m", conversation_id: "c", sequence: 1, role: "user", content: "", status: "completed", type: "text", created_at: "", ...over });

test("a question's mode: report and monitor are kept, anything else is Ask AI", () => {
  assert.equal(readMode("report"), "report");
  assert.equal(readMode("monitor"), "monitor");
  assert.equal(readMode("ask"), "ask");
  assert.equal(readMode(undefined), "ask");
  assert.equal(readMode("REPORT"), "ask");
  assert.deepEqual(readQuickReplies([" 整个赛道 ", "Mem", "Mem", "", 3, "Reflect"]), ["整个赛道", "Mem", "Reflect"]);
  assert.deepEqual(readQuickReplies(null), []);
});

test("saved messages: the question's mode (on the message or in its payload) and the reply's choices", () => {
  const out = messagesFromServer([
    message({ id: "q1", sequence: 1, content: "notion.com", mode: "report" }),
    message({ id: "q2", sequence: 2, content: "AI 笔记", payload: { mode: "report" } }),
    message({ id: "a2", sequence: 3, role: "assistant", content: "你想看整个赛道，还是某一个产品？", payload: { status: "completed", credits_charged: 0, quick_replies: ["整个赛道", "Mem"] } }),
    message({ id: "q3", sequence: 4, content: "随便问问", mode: "ask" }),
    message({ id: "o1", sequence: 5, role: "assistant", type: "report_offer", payload: { kind: "product", subject: "notion.com", estimate_credits: [20, 20], kinds: ["product", "market"] }, report_id: "" }),
  ]);
  assert.deepEqual(out[0], { id: "q1", role: "user", text: "notion.com", mode: "report" });
  assert.equal(out[1].role === "user" && "mode" in out[1] ? out[1].mode : undefined, "report");
  const reply = out[2];
  assert.ok(reply.role === "ai" && reply.type === "text");
  assert.deepEqual(reply.quickReplies, ["整个赛道", "Mem"]);
  assert.equal(reply.points, 0);
  // Ask AI questions carry no tag.
  assert.deepEqual(out[3], { id: "q3", role: "user", text: "随便问问" });
  // The saved offer is the one a report started from it names.
  const offer = out[4];
  assert.ok(offer.role === "ai" && offer.type === "offer");
  assert.equal(offer.offerMessageId, "o1");
});

test("live: message.completed brings the choices; a reply with only choices still shows; a report offer names its saved message", () => {
  let messages: ChatMessage[] = [{ id: "a", role: "ai", type: "text", text: "", sources: [], ...newRun() }];
  const ev = (type: RunEvent["type"], data: unknown, id = "1") => ({ id, type, data }) as RunEvent;
  messages = applyRunEvent(messages, "a", ev("message.completed", { content: "多久看一次？", quick_replies: ["每天", "每周一", "每 6 小时"] }));
  messages = applyRunEvent(messages, "a", ev("run.completed", { credits_charged: 0 }, "2"));
  const reply = messages[0];
  assert.ok(reply.role === "ai" && reply.type === "text");
  assert.deepEqual(reply.quickReplies, ["每天", "每周一", "每 6 小时"]);
  assert.equal(isEmptyReply({ ...reply, text: "" }), false);

  let next: ChatMessage[] = [{ id: "b", role: "ai", type: "text", text: "", sources: [], ...newRun() }];
  next = applyRunEvent(next, "b", ev("report.offer", { kind: "product", subject: "notion.com", estimate_credits: [20, 20], kinds: ["product", "market"], message_id: "saved-offer" }));
  const offer = next[1];
  assert.ok(offer.role === "ai" && offer.type === "offer");
  assert.equal(offer.offerMessageId, "saved-offer");
});

test("a monitor card's plan: read from the backend, prefilled on the card, carried whole to the form", () => {
  const offer = readMonitorOffer({
    subject: "AI 笔记工具",
    prompt: "Reddit 上关于 AI 笔记工具的讨论",
    schedule: "daily",
    hour: 9,
    targets: [{ name: "AI 笔记工具" }, { name: "Notion AI", domain: "notion.so" }, { name: "" }, "Mem"],
    keywords: ["找替代品", ""],
    platforms: ["reddit", "myspace"],
    channels: ["feishu", "sms"],
  });
  assert.ok(offer);
  assert.deepEqual(offer.targets, [{ name: "AI 笔记工具" }, { name: "Notion AI", domain: "notion.so" }, { name: "Mem" }]);
  assert.deepEqual(offer.keywords, ["找替代品"]);
  assert.deepEqual(offer.platforms, ["reddit"]);
  assert.deepEqual(offer.channels, ["feishu"]);

  const settings = offerSettings(offer, "zh", "Asia/Shanghai");
  assert.equal(settings.name, "AI 笔记工具");
  assert.equal(settings.question, "Reddit 上关于 AI 笔记工具的讨论");
  assert.deepEqual([settings.frequency, settings.hour, settings.minute], ["daily", 9, 0]);
  assert.deepEqual(settings.channels, ["feishu"]);
  assert.equal(settings.timezone, "Asia/Shanghai");

  // 「更多设置」: the form gets the card's plan as it is, and opens on it.
  const link = parseMonitorPrefill(new URL(monitorPrefillHref(settingsPrefill({ ...settings, keywords: ["找替代品", "求推荐"] }, "offer-1")), "https://x.test").searchParams);
  assert.ok(link);
  assert.equal(link.offerMessageId, "offer-1");
  assert.equal(link.name, "AI 笔记工具");
  assert.deepEqual(link.targets, settings.targets);
  assert.deepEqual(link.keywords, ["找替代品", "求推荐"]);
  assert.deepEqual(link.platforms, ["reddit"]);
  assert.deepEqual(link.channels, ["feishu"]);
  assert.deepEqual([link.schedule, link.hour, link.minute], ["daily", 9, 0]);
});

test("a monitor card from an older backend watches its subject, on the default platforms, on every channel that is connected", () => {
  const offer = readMonitorOffer({ subject: "Raycast", prompt: "Raycast 有什么新讨论", schedule: "hourly", every: 6 });
  assert.ok(offer);
  const settings = offerSettings(offer, "en", "UTC");
  assert.deepEqual(settings.targets, [{ name: "Raycast" }]);
  assert.deepEqual(settings.keywords, []);
  assert.deepEqual(settings.platforms, ["x", "reddit", "linkedin"]);
  assert.deepEqual([settings.frequency, settings.every_hours], ["hourly", 6]);
  assert.deepEqual(settings.channels, ["email", "feishu"]);
});

test("「建监控」 is held on the card when there is nothing to watch, no platform, no day, or it runs faster than the plan", () => {
  const offer = readMonitorOffer({ subject: "Raycast", prompt: "Raycast" });
  assert.ok(offer);
  const base = offerSettings(offer, "zh", "UTC");
  assert.equal(monitorCardProblem(base), null);
  assert.deepEqual(monitorCardProblem({ ...base, targets: [] }), { code: "plan" });
  assert.deepEqual(monitorCardProblem({ ...base, platforms: [] }), { code: "platforms" });
  assert.deepEqual(monitorCardProblem({ ...base, frequency: "weekly", weekdays: [] }), { code: "weekdays" });
  assert.deepEqual(monitorCardProblem({ ...base, frequency: "hourly", every_hours: 1 }, 6), { code: "TOO_FREQUENT" });
});

test("「生成报告」 is held on the card for an empty or long subject, or a fresh balance below the price; refusals are said on it", () => {
  assert.equal(startProblem("notion.com", 20, 30), null);
  assert.equal(startProblem("notion.com", 20, null), null);
  assert.deepEqual(startProblem("  ", 20, 30), { code: "empty" });
  assert.deepEqual(startProblem("x".repeat(201), 20, 30), { code: "long" });
  assert.deepEqual(startProblem("notion.com", 20, 5), { code: "INSUFFICIENT_CREDITS", need: 20, balance: 5 });

  assert.equal(offerProblem(zh, { code: "INVALID" }, "product"), zh.dailyReports.create.errors.INVALID.product);
  assert.equal(offerProblem(zh, { code: "REPORT_SUBJECT_GENERATING" }, "market"), "这个主题的报告正在生成，等它完成后再重新生成。");
  assert.equal(offerProblem(zh, { code: "INSUFFICIENT_CREDITS", need: 20, balance: 5 }, "product"), "点数不够：这份报告需要 20 点，你现在可用 5 点。");
  assert.equal(offerProblem(zh, { code: "empty" }, "market"), "用一句话描述这个赛道。");
  assert.equal(offerProblem(zh, { code: "SOMETHING_NEW" }, "market"), "出错了，请稍后再试。");

  // The backend's plain 400 for a subject it cannot use is a refusal, not a start whose answer was lost.
  assert.deepEqual(reportStartError(new ApiError("a product report needs the product's domain", 400, 400, null)), { code: "INVALID" });
  assert.deepEqual(reportStartError(new ApiError("bad", 400, 400, { code: "VALIDATION_ERROR" })), { code: "INVALID" });
  assert.deepEqual(reportStartError(new ApiError("no", 402, 402, { code: "INSUFFICIENT_CREDITS", need: 20, balance: 3 })), { code: "INSUFFICIENT_CREDITS", need: 20, balance: 3 });
  assert.deepEqual(reportStartError(new ApiError("busy", 409, 409, { code: "REPORT_SUBJECT_GENERATING" })), { code: "REPORT_SUBJECT_GENERATING" });
});

async function demo(conversationId: string, content: string, mode: "report" | "monitor") {
  const events: RunEvent[] = [];
  await demoSendMessage(conversationId, content, { locale: "zh", onEvent: (event) => events.push(event) }, mode);
  const types = events.map((e) => e.type);
  const completed = events.find((e) => e.type === "message.completed")?.data as { content: string; quick_replies?: string[] } | undefined;
  const charged = (events.find((e) => e.type === "run.completed")?.data as { credits_charged?: number }).credits_charged;
  return { events, types, completed, charged };
}

test("demo, report mode: a bare subject gets the card alone; an unclear one is asked about with choices; the choice brings the card", async () => {
  const bare = await demo("modes-1", "notion.com", "report");
  assert.ok(bare.types.includes("report.offer"));
  assert.ok(!bare.types.includes("message.delta"));
  assert.equal(bare.charged, 0);

  // The same subject again: no second card, it says the card is above.
  const again = await demo("modes-1", "notion.com", "report");
  assert.ok(!again.types.includes("report.offer"));
  assert.match(again.completed?.content ?? "", /上面已有/);

  const unclear = await demo("modes-2", "AI 笔记", "report");
  assert.ok(!unclear.types.includes("report.offer"));
  assert.deepEqual(unclear.completed?.quick_replies, ["整个赛道", "Notion AI", "Mem", "Reflect"]);
  assert.equal(unclear.charged, 0);
  const chosen = await demo("modes-2", "整个赛道", "report");
  const offer = chosen.events.find((e) => e.type === "report.offer")?.data as { kind: string; subject: string };
  assert.equal(offer.kind, "market");
  assert.equal(chosen.charged, 0);
});

test("demo, monitor mode: what to watch without how often is asked, with choices; the answer brings the prefilled card, nothing charged", async () => {
  const asked = await demo("modes-3", "帮我盯着 Reddit 上关于 AI 笔记工具的讨论", "monitor");
  assert.deepEqual(asked.completed?.quick_replies, ["每天", "每周一", "每 6 小时"]);
  assert.ok(!asked.types.includes("monitor.offer"));
  assert.equal(asked.charged, 0);
  const daily = await demo("modes-3", "每天", "monitor");
  const offer = readMonitorOffer(daily.events.find((e) => e.type === "monitor.offer")?.data);
  assert.ok(offer);
  assert.equal(offer.schedule, "daily");
  assert.deepEqual(offer.platforms, ["reddit"]);
  assert.ok(offer.targets?.length);
  assert.equal(daily.charged, 0);
});

test("a round that only confirms: text streamed without message.completed is dropped once the run completes (backend #232)", () => {
  const ev = (type: RunEvent["type"], data: unknown, id: string) => ({ id, type, data }) as RunEvent;
  let messages: ChatMessage[] = [{ id: "a", role: "ai", type: "text", text: "", sources: [], ...newRun() }];
  messages = applyRunEvent(messages, "a", ev("message.delta", { delta: "好的，这就给你出卡片" }, "1"));
  messages = applyRunEvent(messages, "a", ev("report.offer", { kind: "product", subject: "notion.com", estimate_credits: [20, 20], kinds: ["product", "market"], message_id: "o" }, "2"));
  messages = applyRunEvent(messages, "a", ev("run.completed", { message_id: "o", credits_charged: 0 }, "3"));
  const reply = messages[0];
  assert.ok(reply.role === "ai" && reply.type === "text");
  assert.equal(reply.text, "");
  assert.equal(reply.status, "done");
  // An empty reply with a card under it is not shown: the card is the answer, as after a reload.
  assert.equal(isEmptyReply(reply), true);

  // A reply that was answered keeps the text the backend saved.
  let answered: ChatMessage[] = [{ id: "b", role: "ai", type: "text", text: "", sources: [], ...newRun() }];
  answered = applyRunEvent(answered, "b", ev("message.delta", { delta: "Notion 个人免费" }, "1"));
  answered = applyRunEvent(answered, "b", ev("message.completed", { content: "Notion 个人免费，Plus 每月 10 美元" }, "2"));
  answered = applyRunEvent(answered, "b", ev("run.completed", { credits_charged: 1 }, "3"));
  assert.ok(answered[0].role === "ai" && answered[0].type === "text");
  assert.equal(answered[0].text, "Notion 个人免费，Plus 每月 10 美元");
  // Stopped or failed: what was written stays, as before.
  let stopped: ChatMessage[] = [{ id: "c", role: "ai", type: "text", text: "", sources: [], ...newRun() }];
  stopped = applyRunEvent(stopped, "c", ev("message.delta", { delta: "写了一半" }, "1"));
  stopped = applyRunEvent(stopped, "c", ev("run.canceled", { code: "CANCELLED" }, "2"));
  assert.ok(stopped[0].role === "ai" && stopped[0].type === "text");
  assert.equal(stopped[0].text, "写了一半");
});

test("a monitor card whose plan came as empty lists (backend #232: the four fields are always there) watches its subject, at 09:00 without a time", () => {
  const offer = readMonitorOffer({ subject: "Linear", prompt: "Linear 的新讨论", targets: [], keywords: [], platforms: [], channels: [] });
  assert.ok(offer);
  const settings = offerSettings(offer, "zh", "UTC");
  assert.deepEqual(settings.targets, [{ name: "Linear" }]);
  assert.deepEqual(settings.keywords, []);
  assert.deepEqual(settings.platforms, ["x", "reddit", "linkedin"]);
  assert.deepEqual([settings.frequency, settings.hour, settings.minute], ["daily", 9, 0]);
  // No channel connected: every channel is offered, and the card drops those that cannot deliver once that is known.
  assert.deepEqual(settings.channels, ["email", "feishu"]);
});

test("a report card stands where its offer was, after a reload too (its request's offer_message_id)", () => {
  const out = messagesFromServer([
    message({ id: "q1", sequence: 1, content: "notion.com", mode: "report" }),
    message({ id: "o1", sequence: 2, role: "assistant", type: "report_offer", payload: { kind: "product", subject: "notion.com", estimate_credits: [20, 20], kinds: [] }, report_id: "r1" }),
    message({ id: "q2", sequence: 3, content: "它的定价贵吗？", mode: "report" }),
    message({ id: "a2", sequence: 4, role: "assistant", content: "Plus 每月 10 美元", payload: { status: "completed", credits_charged: 1 } }),
    message({ id: "rq", sequence: 5, type: "report_request", content: "notion.so", payload: { kind: "product", subject: "notion.so", report_id: "r1", offer_message_id: "o1" } }),
    message({ id: "rc", sequence: 6, role: "assistant", type: "report", content: "notion.so", payload: { kind: "product", subject: "notion.so", report_id: "r1" }, report: { id: "r1", status: "generating", actions: ["stop"] } }),
    message({ id: "fu", sequence: 7, role: "assistant", type: "report_followup", content: "", payload: { report_id: "r1", follow_ups: ["竞品呢？"] } }),
  ]);
  assert.deepEqual(out.map((m) => m.id), ["q1", "o1", "rc", "fu", "q2", "a2"]);
});
