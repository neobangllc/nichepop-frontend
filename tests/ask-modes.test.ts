import assert from "node:assert/strict";
import { test } from "node:test";

// The report and monitor modes of the Ask AI box (owner, 2026-12-12, second version; docs/frontend-api.md
// "报告 / 监控模式"): the mode kept on each message and where it stands when a chat is opened, the report
// started at once (report.started, run.completed mode_done), the monitor card changed in place, the cards
// that can be changed before they are confirmed, and the demo analyst playing all of it.

import { ApiError } from "../lib/api";
import type { Message, RunEvent } from "../lib/api/agent";
import { demoResumeReport, demoSendMessage } from "../lib/data/agent-demo";
import { monitorPrefillHref, offerSettings, parseMonitorPrefill, readMonitorOffer, settingsPrefill } from "../lib/data/ask-intents";
import { modeOnLoad, modeOnOpen, readMode, readQuickReplies, toggleMode } from "../lib/data/ask-modes";
import { applyRunEvent, isEmptyReply, isHiddenReply, messagesFromServer, newRun, type ChatMessage } from "../lib/data/chat";
import { markDemoCardBuilt } from "../lib/data/demo-offer-cards";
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

  assert.equal(offerProblem(zh, { code: "INVALID" }, "product"), zh.dailyReports.create.errors.INVALID);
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

test("demo, report mode: a clear subject starts the report at once and ends the mode; an unclear one is asked about once, free, and the answer starts it", async () => {
  const clear = await demo("modes-1", "notion.com", "report");
  const started = clear.events.find((e) => e.type === "report.started")?.data as { message_id: string; report_id: string; run_id: string; kind: string; subject: string };
  assert.ok(started);
  assert.equal(started.subject, "notion.com");
  assert.ok(!clear.types.includes("report.offer"));
  assert.ok(!clear.types.includes("message.delta"));
  assert.deepEqual(clear.events.at(-1)?.data, { credits_charged: 0, report_id: started.report_id, mode_done: true });

  // The report's own run, as a card read with the conversation follows it.
  const run: RunEvent[] = [];
  await demoResumeReport(started.run_id, { locale: "zh", onEvent: (event) => run.push(event) });
  assert.ok(run.some((e) => e.type === "report.completed"));
  assert.equal(run.at(-1)?.type, "run.completed");

  const unclear = await demo("modes-2", "帮我看看", "report");
  assert.ok(!unclear.types.includes("report.started"));
  assert.match(unclear.completed?.content ?? "", /想看哪个产品，或者哪一类产品？比如 notion.com 或 AI 笔记工具。/);
  assert.equal(unclear.charged, 0);
  assert.ok(!(unclear.events.at(-1)?.data as { mode_done?: boolean }).mode_done);
  const answered = await demo("modes-2", "AI 视频生成", "report");
  assert.ok(answered.types.includes("report.started"));
  assert.equal(answered.charged, 0);
});

test("demo, monitor mode: a description brings a prefilled card; until it is built what is said next changes that card in place; once built a new one comes", async () => {
  const first = await demo("modes-3", "帮我盯着 Reddit 上关于 Notion 的讨论", "monitor");
  const card = first.events.find((e) => e.type === "monitor.offer")?.data as { message_id: string; platforms: string[]; schedule?: string };
  assert.ok(card?.message_id);
  assert.deepEqual(card.platforms, ["reddit"]);
  assert.equal(card.schedule, undefined); // every day at 09:00 on the card
  assert.equal(first.charged, 0);

  const changed = await demo("modes-3", "改成每周一，再加上 X", "monitor");
  const again = changed.events.find((e) => e.type === "monitor.offer")?.data as { message_id: string; platforms: string[]; schedule?: string; weekdays?: number[] };
  assert.equal(again.message_id, card.message_id);
  assert.equal(again.schedule, "weekly");
  assert.deepEqual(again.platforms, ["reddit", "x"]);
  assert.equal(changed.charged, 0);

  markDemoCardBuilt(card.message_id);
  const next = await demo("modes-3", "再盯一下 Linear", "monitor");
  const fresh = next.events.find((e) => e.type === "monitor.offer")?.data as { message_id: string };
  assert.notEqual(fresh.message_id, card.message_id);

  const nothing = await demo("modes-4", "嗯", "monitor");
  assert.ok(!nothing.types.includes("monitor.offer"));
  assert.match(nothing.completed?.content ?? "", /想盯什么/);
});

test("the mode buttons: one click on, another off; neither on is Ask AI", () => {
  assert.equal(toggleMode("ask", "report"), "report");
  assert.equal(toggleMode("report", "report"), "ask");
  assert.equal(toggleMode("report", "monitor"), "monitor");
  assert.equal(toggleMode("monitor", "monitor"), "ask");
});

test("live: report.started puts the report's card under the turn at once, once; run.completed mode_done marks the turn, whose empty reply is not shown", () => {
  const ev = (type: RunEvent["type"], data: unknown, id: string) => ({ id, type, data }) as RunEvent;
  let messages: ChatMessage[] = [{ id: "q", role: "user", text: "notion.com", mode: "report" }, { id: "a", role: "ai", type: "text", text: "", sources: [], ...newRun() }];
  messages = applyRunEvent(messages, "a", ev("report.started", { message_id: "rm", report_id: "r1", run_id: "run-r", kind: "product", subject: "notion.com" }, "1"));
  // Replayed: nothing new.
  messages = applyRunEvent(messages, "a", ev("report.started", { message_id: "rm", report_id: "r1", run_id: "run-r", kind: "product", subject: "notion.com" }, "1"));
  messages = applyRunEvent(messages, "a", ev("run.completed", { credits_charged: 0, report_id: "r1", mode_done: true }, "2"));
  assert.deepEqual(messages.map((m) => m.id), ["q", "a", "rm"]);
  const card = messages[2];
  assert.ok(card.role === "report");
  assert.deepEqual([card.reportId, card.runId, card.status, card.subject], ["r1", "run-r", "running", "notion.com"]);
  const reply = messages[1];
  assert.ok(reply.role === "ai" && reply.type === "text");
  assert.equal(reply.modeDone, true);
  assert.equal(isHiddenReply(messages, 1), true);
  assert.equal(modeOnOpen(messages), "ask");

  // The same report already shown here (being written): no second card.
  let same: ChatMessage[] = [card, { id: "b", role: "ai", type: "text", text: "", sources: [], ...newRun() }];
  same = applyRunEvent(same, "b", ev("report.started", { message_id: "other", report_id: "r1" }, "1"));
  assert.equal(same.length, 2);

  // The same subject still being written: words, mode_done, and the report already here.
  let pointed: ChatMessage[] = [card, { id: "d", role: "ai", type: "text", text: "", sources: [], ...newRun() }];
  pointed = applyRunEvent(pointed, "d", ev("message.completed", { content: "上面那份还在生成。" }, "1"));
  pointed = applyRunEvent(pointed, "d", ev("run.completed", { credits_charged: 0, report_id: "r1", mode_done: true }, "2"));
  assert.ok(pointed[1].role === "ai" && pointed[1].type === "text");
  assert.deepEqual([pointed[1].modeDone, pointed[1].modeReportId, pointed[1].text], [true, "r1", "上面那份还在生成。"]);

  // Not enough points: the words, and a way to get points; the mode stays on.
  let short: ChatMessage[] = [{ id: "e", role: "ai", type: "text", text: "", sources: [], ...newRun() }];
  short = applyRunEvent(short, "e", ev("message.completed", { content: "点数不够", refused: { code: "INSUFFICIENT_CREDITS", need: 20, balance: 3 } }, "1"));
  short = applyRunEvent(short, "e", ev("run.completed", { credits_charged: 0, mode_done: false }, "2"));
  assert.ok(short[0].role === "ai" && short[0].type === "text");
  assert.deepEqual([short[0].needsPoints, short[0].modeDone], [true, undefined]);

  // A turn that asked who to analyse: no mode_done.
  let asked: ChatMessage[] = [{ id: "c", role: "ai", type: "text", text: "", sources: [], ...newRun() }];
  asked = applyRunEvent(asked, "c", ev("message.completed", { content: "想看哪个产品？" }, "1"));
  asked = applyRunEvent(asked, "c", ev("run.completed", { credits_charged: 0 }, "2"));
  assert.ok(asked[0].role === "ai" && asked[0].type === "text");
  assert.equal(asked[0].modeDone, undefined);
});

test("live: a monitor.offer naming a card already here changes that card in place; a new one goes under its turn", () => {
  const ev = (type: RunEvent["type"], data: unknown, id: string) => ({ id, type, data }) as RunEvent;
  let messages: ChatMessage[] = [{ id: "a", role: "ai", type: "text", text: "", sources: [], ...newRun() }];
  messages = applyRunEvent(messages, "a", ev("monitor.offer", { subject: "Notion", prompt: "Notion 的讨论", platforms: ["reddit"], message_id: "mo" }, "1"));
  messages = [...messages, { id: "q2", role: "user", text: "改成每周一", mode: "monitor" }, { id: "b", role: "ai", type: "text", text: "", sources: [], ...newRun() }];
  messages = applyRunEvent(messages, "b", ev("monitor.offer", { subject: "Notion", prompt: "Notion 的讨论", platforms: ["reddit"], schedule: "weekly", weekdays: [1], message_id: "mo" }, "1"));
  messages = applyRunEvent(messages, "b", ev("run.completed", { credits_charged: 0 }, "2"));
  const cards = messages.filter((m) => m.role === "ai" && m.type === "monitor_offer");
  assert.equal(cards.length, 1);
  const card = cards[0];
  assert.ok(card.role === "ai" && card.type === "monitor_offer");
  assert.deepEqual([card.offerMessageId, card.offer.schedule, card.offer.weekdays], ["mo", "weekly", [1]]);
  // The turn that changed it shows nothing of its own.
  assert.equal(isHiddenReply(messages, messages.findIndex((m) => m.id === "b")), true);
  // Not built: still in the monitor mode when the chat is opened again; built, it is over.
  assert.equal(modeOnOpen(messages), "monitor");
  const built = messages.map((m) => (m.role === "ai" && m.type === "monitor_offer" ? { ...m, monitor: { id: "rcfg", name: "Notion", schedule: { frequency: "daily" as const }, status: "active" as const } } : m));
  assert.equal(modeOnOpen(built as ChatMessage[]), "ask");
});

test("the box's mode when a chat is opened: Ask AI, or the mode its latest message was still in", () => {
  assert.equal(modeOnOpen([]), "ask");
  assert.equal(modeOnOpen([{ id: "q", role: "user", text: "hi" }]), "ask");
  // The analyst asked who to analyse: still reporting.
  const asked: ChatMessage[] = [
    { id: "q", role: "user", text: "帮我看看", mode: "report" },
    { id: "a", role: "ai", type: "text", text: "想看哪个产品？", sources: [], status: "done", steps: [], notices: [], points: 0, refunded: 0 },
  ];
  assert.equal(modeOnOpen(asked), "report");
  // A monitor card built earlier, then asked what to watch in a new monitor turn: still in the monitor mode.
  const later: ChatMessage[] = [
    { id: "mo", role: "ai", type: "monitor_offer", offer: { subject: "Notion", prompt: "p" }, offerMessageId: "mo", monitor: { id: "rcfg", deleted: true } },
    { id: "q", role: "user", text: "嗯", mode: "monitor" },
    { id: "a", role: "ai", type: "text", text: "想盯什么？", sources: [], status: "done", steps: [], notices: [], points: 0, refunded: 0 },
  ];
  assert.equal(modeOnOpen(later), "monitor");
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

test("a button clicked while the chat's messages were on their way stands once they come; untouched, the messages set it", async () => {
  // The latest message was plain Ask AI, so the messages alone say Ask AI.
  const loaded: ChatMessage[] = [{ id: "q", role: "user", text: "Notion 的竞品有哪些？" }];
  assert.equal(modeOnLoad(loaded, "monitor", true), "monitor");
  assert.equal(modeOnLoad(loaded, "ask", true), "ask"); // clicked on, then off again: still the reader's
  assert.equal(modeOnLoad(loaded, "monitor", false), "ask");
  // Untouched: the mode the messages left it in.
  const asked: ChatMessage[] = [{ id: "q", role: "user", text: "帮我看看", mode: "report" }, { id: "a", role: "ai", type: "text", text: "想看哪个产品？", sources: [], status: "done", steps: [], notices: [], points: 0, refunded: 0 }];
  assert.equal(modeOnLoad(asked, "ask", false), "report");

  // The page: a click marks the chat it was made in, opening another chat forgets it, and loading asks modeOnLoad.
  const { readFileSync } = await import("node:fs");
  const path = await import("node:path");
  const page = readFileSync(path.join(process.cwd(), "app/(workspace)/ask/page.tsx"), "utf8");
  assert.match(page, /setPickedIn\(\{ chat: activeId \}\)/);
  assert.match(page, /modeOnLoad\(active\.messages, current, pickedIn\?\.chat === activeId\)/);
  assert.match(page, /if \(seenChat !== activeId\) \{\s*setSeenChat\(activeId\)\s*setPickedIn\(null\)/);
});

test("a reload right after sending stays on the chat: its address is written before the message goes out (report-rare B-1)", async () => {
  const { chatPath, pinChat } = await import("../lib/data/chat-url");
  const calls: [unknown, string, string | URL | null | undefined][] = [];
  pinChat("conv 1", { state: { keep: true }, replaceState: (data, unused, url) => void calls.push([data, unused, url]) });
  assert.deepEqual(calls, [[{ keep: true }, "", "/ask?c=conv%201"]]);
  assert.equal(chatPath("c-9"), "/ask?c=c-9");
  // Outside a browser it does nothing.
  pinChat("x", undefined);

  // The page pins it as soon as the conversation exists, before following the send (which posts the message).
  const { readFileSync } = await import("node:fs");
  const path = await import("node:path");
  const page = readFileSync(path.join(process.cwd(), "app/(workspace)/ask/page.tsx"), "utf8");
  const pinned = page.indexOf("pinChat(id)");
  assert.ok(pinned > 0);
  assert.ok(pinned < page.indexOf("streamMessage(conversation, value"));
  assert.ok(page.indexOf("createConversation(titleFromQuestion(value))") < pinned);
});

test("after a reload the 「报告」 button is as it was: a turn that ended the mode with words only (saved mode_done) leaves it off (report-rare B-4)", () => {
  const saved = (mode_done?: unknown, top?: unknown) =>
    messagesFromServer([
      message({ id: "q", sequence: 1, content: "notion.com", mode: "report" }),
      message({ id: "a", sequence: 2, role: "assistant", content: "上面那份 notion.com 的报告还在生成。", payload: { status: "completed", credits_charged: 0, ...(mode_done !== undefined ? { mode_done, report_id: "r1" } : {}) }, ...(top !== undefined ? { mode_done: top } : {}) }),
    ]);
  const ended = saved(true);
  const reply = ended[1];
  assert.ok(reply.role === "ai" && reply.type === "text");
  assert.deepEqual([reply.modeDone, reply.modeReportId], [true, "r1"]);
  assert.equal(modeOnOpen(ended), "ask");
  assert.equal(modeOnOpen(saved(undefined, true)), "ask"); // on the message itself too
  // The analyst asked who to analyse (no mode_done, or false): still reporting.
  assert.equal(modeOnOpen(saved()), "report");
  assert.equal(modeOnOpen(saved(false)), "report");
});
