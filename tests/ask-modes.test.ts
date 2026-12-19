import assert from "node:assert/strict";
import { test } from "node:test";

// The report and monitor modes of the Ask AI box (owner, 2026-12-12, second version; docs/frontend-api.md
// "报告 / 监控模式"): the mode kept on each message and where it stands when a chat is opened, the report
// started at once (report.started, run.completed mode_done), the monitor card ending the mode (2026-12-14 rule 11), the cards
// that can be changed before they are confirmed, and the demo analyst playing all of it.

import { ApiError } from "../lib/api";
import type { Message, RunEvent } from "../lib/api/agent";
import { demoResumeReport, demoSendMessage } from "../lib/data/agent-demo";
import { monitorPrefillHref, offerSettings, parseMonitorPrefill, readMonitorOffer, readOfferMonitor, settingsPrefill } from "../lib/data/ask-intents";
import { isModeCard, modeOfTurn, modeOnLoad, modeOnOpen, readMode, readQuickReplies, toggleMode } from "../lib/data/ask-modes";
import { applyRunEvent, fromStored, isEmptyReply, isHiddenReply, messagesFromServer, newRun, type ChatMessage, type Conversation } from "../lib/data/chat";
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

test("demo, monitor mode: each description brings its own prefilled card and ends the mode; an earlier card is never changed; nothing named is asked about once and the mode goes on", async () => {
  const first = await demo("modes-3", "帮我盯着 Reddit 上关于 Notion 的讨论", "monitor");
  const card = first.events.find((e) => e.type === "monitor.offer")?.data as { message_id: string; platforms: string[]; schedule?: string };
  assert.ok(card?.message_id);
  assert.deepEqual(card.platforms, ["reddit"]);
  assert.equal(card.schedule, undefined); // every day at 09:00 on the card
  assert.equal(first.charged, 0);
  assert.deepEqual(first.events.at(-1)?.data, { credits_charged: 0, message_id: card.message_id, mode_done: true });

  // Not built, and a new sentence in the monitor mode: a new card, not the old one changed (2026-12-14, rule 11).
  const next = await demo("modes-3", "每周一盯一下 Linear，再加上 X", "monitor");
  const fresh = next.events.find((e) => e.type === "monitor.offer")?.data as { message_id: string; schedule?: string; platforms: string[] };
  assert.notEqual(fresh.message_id, card.message_id);
  assert.equal(fresh.schedule, "weekly");
  assert.deepEqual(fresh.platforms, ["x"]);
  assert.equal((next.events.at(-1)?.data as { mode_done?: boolean }).mode_done, true);

  const nothing = await demo("modes-4", "嗯", "monitor");
  assert.ok(!nothing.types.includes("monitor.offer"));
  assert.match(nothing.completed?.content ?? "", /想盯什么/);
  assert.ok(!(nothing.events.at(-1)?.data as { mode_done?: boolean }).mode_done);
});

test("demo, report mode, rules 12 and 15: a site the model only guessed (no search) is asked about first, with 「是，生成」「换一个」, free, the mode on; 「是，生成」 starts what was asked, 「换一个」 asks who, anything else is a new description", async () => {
  const asked = await demo("modes-12", "看看 Statusly", "report");
  assert.ok(!asked.types.includes("report.started"));
  assert.equal(asked.completed?.content, "是要分析 Statusly（statusly.io）吗？");
  assert.deepEqual(asked.completed?.quick_replies, ["是，生成", "换一个"]);
  assert.equal(asked.charged, 0);
  assert.ok(!(asked.events.at(-1)?.data as { mode_done?: boolean }).mode_done);
  const yes = await demo("modes-12", "是，生成", "report");
  const started = yes.events.find((e) => e.type === "report.started")?.data as { subject: string };
  assert.equal(started?.subject, "statusly.io");
  assert.equal((yes.events.at(-1)?.data as { mode_done?: boolean }).mode_done, true);

  await demo("modes-12b", "看看 Statusly", "report");
  const other = await demo("modes-12b", "换一个", "report");
  assert.ok(!other.types.includes("report.started"));
  assert.match(other.completed?.content ?? "", /想看哪个产品/);

  await demo("modes-12c", "看看 Statusly", "report");
  const fresh = await demo("modes-12c", "notion.com", "report");
  assert.equal((fresh.events.find((e) => e.type === "report.started")?.data as { subject: string }).subject, "notion.com");
  // Written out: no question.
  const written = await demo("modes-12d", "pagepulse.dev", "report");
  assert.ok(written.types.includes("report.started"));
  // Rule 15: a product whose site a search found starts at once, and so does a comparison with a main subject.
  const found = await demo("modes-15a", "看看 PagePulse", "report");
  assert.equal((found.events.find((e) => e.type === "report.started")?.data as { subject: string }).subject, "pagepulse.dev");
  const compared = await demo("modes-15b", "PagePulse 和 Pingward 比一下", "report");
  assert.equal((compared.events.find((e) => e.type === "report.started")?.data as { subject: string }).subject, "pagepulse.dev");
});

test("rule 12 in the chat: the question to confirm is a reply with two choices; the report button stays on, and after a reload too, choices and all", () => {
  const ev = (type: RunEvent["type"], data: unknown, id: string) => ({ id, type, data }) as RunEvent;
  let live: ChatMessage[] = [{ id: "q", role: "user", text: "看看 Notion", mode: "report" }, { id: "a", role: "ai", type: "text", text: "", sources: [], ...newRun() }];
  live = applyRunEvent(live, "a", ev("message.completed", { content: "是要分析 Notion（notion.com）吗？", quick_replies: ["是，生成", "换一个"] }, "1"));
  live = applyRunEvent(live, "a", ev("run.completed", { credits_charged: 0, mode_done: false }, "2"));
  const reply = live[1];
  assert.ok(reply.role === "ai" && reply.type === "text");
  assert.deepEqual([reply.quickReplies, reply.modeDone], [["是，生成", "换一个"], undefined]);
  assert.equal(modeOnOpen(live), "report");
  const saved = messagesFromServer([
    message({ id: "q", role: "user", content: "看看 Notion", mode: "report" }),
    message({ id: "a", role: "assistant", content: "是要分析 Notion（notion.com）吗？", payload: { quick_replies: ["是，生成", "换一个"] } }),
  ]);
  const again = saved[1];
  assert.ok(again.role === "ai" && again.type === "text");
  assert.deepEqual(again.quickReplies, ["是，生成", "换一个"]);
  assert.equal(modeOnOpen(saved), "report");
});

test("rule 13: a sentence in Ask AI changes the latest draft card in place; only the parts it changed take the new values, what the reader changed by hand stays", async () => {
  const { applyCardEdit, readChangedParts } = await import("../lib/data/monitor-offer");
  assert.deepEqual(readChangedParts(["hour", "weekdays", "schedule", "platforms", "nonsense", 3]), ["schedule", "platforms"]);
  assert.deepEqual(readChangedParts(undefined), []);
  assert.deepEqual(readChangedParts([]), []);
  // Changed, but under names this page does not know: the whole card takes the new values.
  assert.equal(readChangedParts(["frequency"]).length, 7);
  const before = offerSettings({ subject: "Notion", prompt: "Notion 的讨论", platforms: ["reddit"] }, "zh", "Asia/Shanghai");
  // By hand on the card: a keyword added, and email only.
  const byHand = { ...before, keywords: ["定价"], channels: ["email" as const] };
  const fresh = offerSettings({ subject: "Notion", prompt: "Notion 的讨论", platforms: ["reddit", "x"], schedule: "weekly", hour: 9, minute: 0, weekdays: [1] }, "zh", "Asia/Shanghai");
  const after = applyCardEdit(byHand, fresh, ["schedule", "platforms"]);
  assert.deepEqual([after.frequency, after.weekdays, after.hour, after.platforms], ["weekly", [1], 9, ["reddit", "x"]]);
  assert.deepEqual([after.keywords, after.channels], [["定价"], ["email"]]);
});

test("rule 13 live: monitor.offer naming a draft card here with `changed` updates it where it is (no new card), counts the change once, and marks the turn's reply as a change of the card", () => {
  const ev = (type: RunEvent["type"], data: unknown, id: string) => ({ id, type, data }) as RunEvent;
  let messages: ChatMessage[] = [
    { id: "mo", role: "ai", type: "monitor_offer", offer: { subject: "Notion", prompt: "p", platforms: ["reddit"] }, offerMessageId: "mo", monitor: null },
    { id: "q", role: "user", text: "改成每周一，再加上 X" },
    { id: "a", role: "ai", type: "text", text: "", sources: [], ...newRun() },
  ];
  const changedEvent = ev("monitor.offer", { subject: "Notion", prompt: "p", platforms: ["reddit", "x"], schedule: "weekly", weekdays: [1], message_id: "mo", changed: ["schedule", "weekdays", "platforms"] }, "1");
  messages = applyRunEvent(messages, "a", changedEvent);
  // Replayed: applied once.
  const again = applyRunEvent(messages, "a", changedEvent);
  assert.equal(again, messages);
  messages = applyRunEvent(messages, "a", ev("message.completed", { content: "已把卡片改成每周一 09:00；在哪看：Reddit、X。" }, "2"));
  messages = applyRunEvent(messages, "a", ev("run.completed", { credits_charged: 0 }, "3"));
  assert.equal(messages.filter((m) => m.role === "ai" && m.type === "monitor_offer").length, 1);
  const card = messages[0];
  assert.ok(card.role === "ai" && card.type === "monitor_offer");
  assert.deepEqual([card.offer.schedule, card.offer.platforms, card.edit], ["weekly", ["reddit", "x"], { n: 1, changed: ["schedule", "platforms"] }]);
  const reply = messages[2];
  assert.ok(reply.role === "ai" && reply.type === "text");
  assert.deepEqual([reply.cardEdit, reply.points, reply.text], [true, 0, "已把卡片改成每周一 09:00；在哪看：Reddit、X。"]);

  // Already so: the card stays, the reply is still one about the card.
  let same: ChatMessage[] = [messages[0], { id: "b", role: "ai", type: "text", text: "", sources: [], ...newRun() }];
  same = applyRunEvent(same, "b", ev("monitor.offer", { subject: "Notion", prompt: "p", platforms: ["reddit", "x"], schedule: "weekly", weekdays: [1], message_id: "mo", changed: [] }, "1"));
  assert.equal(same[0], messages[0]);
  assert.ok(same[1].role === "ai" && same[1].type === "text" && same[1].cardEdit);
  // Without `changed` (the turn that made it, replayed), or once built: nothing changes.
  const plain = applyRunEvent([messages[0], { id: "c", role: "ai", type: "text", text: "", sources: [], ...newRun() }], "c", ev("monitor.offer", { subject: "X", prompt: "p", message_id: "mo" }, "1"));
  assert.equal(plain[0], messages[0]);
  const built: ChatMessage = { ...(messages[0] as Extract<ChatMessage, { type: "monitor_offer" }>), monitor: readOfferMonitor({ id: "rcfg", name: "Notion", schedule: { frequency: "daily" }, status: "active" }) };
  const kept = applyRunEvent([built, { id: "d", role: "ai", type: "text", text: "", sources: [], ...newRun() }], "d", changedEvent);
  assert.equal(kept[0], built);
});

test("rule 13 after a reload and on run.completed: a reply naming the card it changed (card_edit_message_id) is one about the card; others are not", () => {
  const saved = messagesFromServer([
    message({ id: "q", role: "user", content: "改成每周一" }),
    message({ id: "a", role: "assistant", content: "已把卡片改成每周一 09:00。", payload: { status: "completed", credits_charged: 0, card_edit_message_id: "mo" } }),
    message({ id: "q2", role: "user", content: "Notion 的竞品？" }),
    message({ id: "b", role: "assistant", content: "主要有 …", payload: { status: "completed", credits_charged: 1 } }),
  ]);
  const edited = saved.find((m) => m.id === "a");
  const plain = saved.find((m) => m.id === "b");
  assert.ok(edited?.role === "ai" && edited.type === "text" && plain?.role === "ai" && plain.type === "text");
  assert.deepEqual([edited.cardEdit, edited.points], [true, 0]);
  assert.equal(plain.cardEdit, undefined);

  const ev = (type: RunEvent["type"], data: unknown, id: string) => ({ id, type, data }) as RunEvent;
  let live: ChatMessage[] = [{ id: "c", role: "ai", type: "text", text: "", sources: [], ...newRun() }];
  live = applyRunEvent(live, "c", ev("message.completed", { content: "卡片没有变化。推送渠道没有改：飞书还没连上。" }, "1"));
  live = applyRunEvent(live, "c", ev("run.completed", { credits_charged: 0, card_edit_message_id: "mo" }, "2"));
  assert.ok(live[0].role === "ai" && live[0].type === "text");
  assert.deepEqual([live[0].cardEdit, live[0].points], [true, 0]);
});

test("demo, rule 13: in Ask AI a sentence naming a time or platforms changes the latest draft card, free, with the reply written from the difference; once built, no", async () => {
  const made = await demo("modes-13", "帮我盯着 Reddit 上关于 Notion 的讨论", "monitor");
  const card = made.events.find((e) => e.type === "monitor.offer")?.data as { message_id: string };
  const ask = async (content: string) => {
    const events: RunEvent[] = [];
    await demoSendMessage("modes-13", content, { locale: "zh", onEvent: (event) => events.push(event) }, "ask");
    return events;
  };
  const changed = await ask("改成每周一，再加上 X");
  const edit = changed.find((e) => e.type === "monitor.offer")?.data as { message_id: string; changed: string[]; schedule: string; platforms: string[] };
  assert.equal(edit.message_id, card.message_id);
  assert.deepEqual([edit.changed, edit.schedule, edit.platforms], [["schedule", "platforms"], "weekly", ["reddit", "x"]]);
  assert.equal((changed.find((e) => e.type === "message.completed")?.data as { content: string }).content, "已把卡片改成每周一 09:00；在哪看：Reddit、X。");
  assert.equal((changed.at(-1)?.data as { credits_charged: number }).credits_charged, 0);
  const same = await ask("改成每周一，再加上 X");
  assert.match((same.find((e) => e.type === "message.completed")?.data as { content: string }).content, /^卡片已经是每周一 09:00；在哪看：Reddit、X，没有变化。$/);
  const { markDemoCardBuilt } = await import("../lib/data/demo-offer-cards");
  markDemoCardBuilt(card.message_id);
  const after = await ask("改成每周二");
  assert.ok(!after.some((e) => e.type === "monitor.offer"));
});

test("rule 13 on the page: the card keeps its place and what was changed by hand (key without its values), and a reply that only changed a card says nothing was charged", async () => {
  const { readFileSync } = await import("node:fs");
  const path = await import("node:path");
  const page = readFileSync(path.join(process.cwd(), "app/(workspace)/ask/page.tsx"), "utf8");
  assert.match(page, /<MonitorOfferCard key=\{`\$\{message\.id\}:\$\{message\.offerMessageId \?\? ""\}`\}[^>]*edit=\{message\.edit\}/);
  assert.match(page, /message\.points === 0 && message\.cardEdit && <p[^>]*>\{ta\.notCharged\}/);
  const card = readFileSync(path.join(process.cwd(), "components/chat/monitor-offer-card.tsx"), "utf8");
  assert.match(card, /setS\(\(previous\) => applyCardEdit\(previous, offerSettings\(offer, locale, browserZone\(\)\), edit\.changed\)\)/);
  // A card read again with the chat (no change counted) counts afresh, so the next change still applies by parts.
  assert.match(card, /\} else if \(!edit && seen\.n !== 0\) \{[\s\S]*?setSeen\(\{ n: 0, offer: offerKey \}\)/);
  const { zh } = await import("../lib/i18n/zh");
  assert.equal(zh.ask.notCharged, "没有扣点");
});

test("a chat from before #254, whose last monitor-mode sentence changed the card above it in place (nothing saved after it), opens with the button off; a question about what to watch, or a reply still being written, keeps it on", () => {
  const card: ChatMessage = { id: "mo", role: "ai", type: "monitor_offer", offer: { subject: "Notion", prompt: "p" }, offerMessageId: "mo", monitor: null };
  const first: ChatMessage = { id: "q1", role: "user", text: "盯着 Notion", mode: "monitor" };
  const changedInPlace: ChatMessage = { id: "q2", role: "user", text: "改成每周一", mode: "monitor" };
  assert.equal(modeOnOpen([first, card, changedInPlace]), "ask");
  // Built since, or not: the same.
  assert.equal(modeOnOpen([first, { ...card, monitor: readOfferMonitor({ id: "rcfg", name: "Notion", schedule: { frequency: "weekly" }, status: "active" }) } as ChatMessage, changedInPlace]), "ask");
  // As saved: the card-only turns kept no text.
  const saved = messagesFromServer([
    message({ id: "q1", role: "user", content: "盯着 Notion", mode: "monitor" }),
    message({ id: "mo", role: "assistant", type: "monitor_offer", payload: { subject: "Notion", prompt: "p", schedule: "weekly", weekdays: [1] }, monitor: null }),
    message({ id: "q2", role: "user", content: "改成每周一", mode: "monitor" }),
  ]);
  assert.equal(modeOnOpen(saved), "ask");

  // The analyst asked what to watch (its words after the sentence): on, card above or not.
  const asked: ChatMessage = { id: "a", role: "ai", type: "text", text: "想盯什么？", sources: [], status: "done", steps: [], notices: [], points: 0, refunded: 0 };
  assert.equal(modeOnOpen([first, card, { ...changedInPlace, text: "帮我盯一下" }, asked]), "monitor");
  assert.equal(modeOnOpen([{ ...changedInPlace, text: "帮我盯一下" }, asked]), "monitor");
  // A monitor-mode sentence whose reply is still being written: on until it ends.
  assert.equal(modeOnOpen([first, card, changedInPlace, { id: "r", role: "ai", type: "text", text: "", sources: [], ...newRun() }]), "monitor");
  // No card anywhere and nothing after (sent, not answered yet): on, as before.
  assert.equal(modeOnOpen([first]), "monitor");
});

test("rule 14 in the chat: 「没找到…的网站」 is a plain reply (clarify mode:report-site) that leaves the report button on, live and after a reload; the demo asks it, and a website answer starts the report", async () => {
  const ev = (type: RunEvent["type"], data: unknown, id: string) => ({ id, type, data }) as RunEvent;
  let live: ChatMessage[] = [{ id: "q", role: "user", text: "看看 nichepop", mode: "report" }, { id: "a", role: "ai", type: "text", text: "", sources: [], ...newRun() }];
  live = applyRunEvent(live, "a", ev("message.completed", { content: "没找到 nichepop 的网站，发一下网址，或者说一句它是做什么的。" }, "1"));
  live = applyRunEvent(live, "a", ev("run.completed", { credits_charged: 0, mode_done: false }, "2"));
  assert.equal(modeOnOpen(live), "report");
  const saved = messagesFromServer([
    message({ id: "q", role: "user", content: "看看 nichepop", mode: "report" }),
    message({ id: "a", role: "assistant", content: "没找到 nichepop 的网站，发一下网址，或者说一句它是做什么的。", payload: { status: "completed", credits_charged: 0, clarify: "mode:report-site" } }),
  ]);
  assert.equal(modeOnOpen(saved), "report");

  const asked = await demo("modes-14", "帮我看看 Nichepop 这个产品", "report");
  assert.equal(asked.completed?.content, "没找到 Nichepop 的网站，发一下网址，或者说一句它是做什么的。");
  assert.ok(!asked.types.includes("report.started"));
  assert.ok(!(asked.events.at(-1)?.data as { mode_done?: boolean }).mode_done);
  const answered = await demo("modes-14", "nichepop.com", "report");
  assert.equal((answered.events.find((e) => e.type === "report.started")?.data as { subject: string }).subject, "nichepop.com");
  await demo("modes-14b", "帮我看看 Nichepop 这个产品", "report");
  const what = await demo("modes-14b", "利基市场调研工具", "report");
  assert.equal(what.completed?.content, "按「利基市场调研工具」这一类来写，可以吗？");
  assert.deepEqual(what.completed?.quick_replies, ["是，生成", "换一个"]);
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

test("live: a monitor card ends the monitor mode (mode_done), built or not; a card already here is never changed by a later turn, and each new one goes under its own turn", () => {
  const ev = (type: RunEvent["type"], data: unknown, id: string) => ({ id, type, data }) as RunEvent;
  let messages: ChatMessage[] = [{ id: "q1", role: "user", text: "盯着 Notion", mode: "monitor" }, { id: "a", role: "ai", type: "text", text: "", sources: [], ...newRun() }];
  messages = applyRunEvent(messages, "a", ev("monitor.offer", { subject: "Notion", prompt: "Notion 的讨论", platforms: ["reddit"], message_id: "mo" }, "1"));
  messages = applyRunEvent(messages, "a", ev("run.completed", { credits_charged: 0, message_id: "mo", mode_done: true }, "2"));
  const at = messages.findIndex((m) => m.id === "a");
  const reply = messages[at];
  assert.ok(reply.role === "ai" && reply.type === "text");
  assert.equal(reply.modeDone, true);
  assert.equal(modeOfTurn(messages, "a"), "monitor");
  // The card is what ended the turn: nothing to read again, and the empty reply is not shown.
  assert.equal(isModeCard(messages[at + 1]), true);
  assert.equal(isHiddenReply(messages, at), true);
  // Not built, and opened again: the mode is over all the same.
  assert.equal(modeOnOpen(messages), "ask");

  // The same saved card again (a replayed event, or a backend changing it in place): left as it is.
  messages = [...messages, { id: "q2", role: "user", text: "每周一盯 Linear", mode: "monitor" }, { id: "b", role: "ai", type: "text", text: "", sources: [], ...newRun() }];
  messages = applyRunEvent(messages, "b", ev("monitor.offer", { subject: "Notion", prompt: "Notion 的讨论", platforms: ["reddit"], schedule: "weekly", weekdays: [1], message_id: "mo" }, "1"));
  let cards = messages.filter((m) => m.role === "ai" && m.type === "monitor_offer");
  assert.equal(cards.length, 1);
  assert.ok(cards[0].role === "ai" && cards[0].type === "monitor_offer");
  assert.equal(cards[0].offer.schedule, undefined);
  // Asked again before its card came: still in the monitor mode.
  assert.equal(modeOnOpen(messages), "monitor");

  // A new card of its own: under its turn, the first one kept as it was.
  messages = applyRunEvent(messages, "b", ev("monitor.offer", { subject: "Linear", prompt: "Linear 的讨论", schedule: "weekly", weekdays: [1], message_id: "mo2" }, "2"));
  messages = applyRunEvent(messages, "b", ev("run.completed", { credits_charged: 0, message_id: "mo2", mode_done: true }, "3"));
  cards = messages.filter((m) => m.role === "ai" && m.type === "monitor_offer");
  assert.deepEqual(cards.map((m) => (m.role === "ai" && m.type === "monitor_offer" ? m.offerMessageId : "")), ["mo", "mo2"]);
  assert.ok(messages.findIndex((m) => m.id === "b") < messages.findIndex((m) => m.role === "ai" && m.type === "monitor_offer" && m.offerMessageId === "mo2"));
  assert.equal(modeOnOpen(messages), "ask");
});

test("a turn's mode: that of the reader's message it answers; a report's card or a monitor card is what a mode-ending turn brings", () => {
  const done = { sources: [], status: "done" as const, steps: [], notices: [], points: 0, refunded: 0 };
  const messages: ChatMessage[] = [
    { id: "a0", role: "ai", type: "text", text: "hi", ...done },
    { id: "q", role: "user", text: "notion.com", mode: "report" },
    { id: "a", role: "ai", type: "text", text: "", ...done },
    { id: "q2", role: "user", text: "hi" },
    { id: "b", role: "ai", type: "text", text: "", ...done },
  ];
  assert.equal(modeOfTurn(messages, "a"), "report");
  assert.equal(modeOfTurn(messages, "b"), "ask");
  assert.equal(modeOfTurn(messages, "a0"), "ask");
  assert.equal(isModeCard({ id: "r", role: "report", kind: "product", subject: "x", ...newRun() }), true);
  assert.equal(isModeCard(messages[0]), false);
  assert.equal(isModeCard(undefined), false);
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
  // The card came after that turn, not built, saved with mode_done: the mode ended with it (2026-12-14, rule 11).
  const saved = messagesFromServer([
    message({ id: "q", role: "user", content: "盯着 Linear", mode: "monitor" }),
    message({ id: "mo2", role: "assistant", type: "monitor_offer", payload: { subject: "Linear", prompt: "p", mode_done: true }, monitor: null }),
  ]);
  const card = saved.find((m) => m.id === "mo2");
  assert.ok(card?.role === "ai" && card.type === "monitor_offer");
  assert.equal(card.modeDone, true);
  assert.equal(modeOnOpen(saved), "ask");
  // Also read from the message itself.
  assert.equal(modeOnOpen(messagesFromServer([message({ id: "q", role: "user", content: "x", mode: "monitor" }), message({ id: "mo3", role: "assistant", type: "monitor_offer", payload: { subject: "Linear", prompt: "p" }, mode_done: true })])), "ask");
  // A card saved before rule 11 has no mode_done: a card after the latest monitor-mode message ends it all
  // the same, built (it was off before the upgrade) or not (joint run, 2026-12-14).
  const old = messagesFromServer([
    message({ id: "q", role: "user", content: "盯着 Linear", mode: "monitor" }),
    message({ id: "mo4", role: "assistant", type: "monitor_offer", payload: { subject: "Linear", prompt: "p" }, monitor: null }),
  ]);
  assert.equal(modeOnOpen(old), "ask");
  const oldBuilt = messagesFromServer([
    message({ id: "q", role: "user", content: "盯着 Linear", mode: "monitor" }),
    message({ id: "mo5", role: "assistant", type: "monitor_offer", payload: { subject: "Linear", prompt: "p" }, monitor: { id: "rcfg_1", name: "Linear", schedule: { frequency: "daily", hour: 9 }, status: "active" } }),
  ]);
  assert.equal(modeOnOpen(oldBuilt), "ask");
  // Kept in the browser's copy of the chat, so opening it from there says the same.
  assert.equal(modeOnOpen(fromStored([{ id: "c", messages: saved } as unknown as Conversation])[0].messages), "ask");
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
  // An empty channel list is the reader's choice of none (task #52, joint run), kept as it is; only a card
  // without the field offers every channel, the card dropping those that cannot deliver once that is known.
  assert.deepEqual(settings.channels, []);
  const none = readMonitorOffer({ subject: "Linear", prompt: "Linear 的新讨论" });
  assert.deepEqual(offerSettings(none!, "zh", "UTC").channels, ["email", "feishu"]);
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
  // mode_done turns off the mode that turn was sent in (a report's or a monitor's), not one picked since.
  assert.match(page, /const turnMode = modeOfTurn\(liveActive\.messages, modeDoneReply\.id\)\s*setMode\(\(current\) => \(current !== "ask" && current === turnMode \? "ask" : current\)\)/);
  assert.match(page, /if \(seenChat !== activeId\) \{\s*setSeenChat\(activeId\)\s*setPickedIn\(null\)/);
});

test("a reload right after sending stays on the chat: its address is written before the message goes out (report-rare B-1)", async () => {
  const { chatPath, pinChat } = await import("../lib/data/chat-url");
  const calls: [unknown, string, string | URL | null | undefined][] = [];
  // No state of its own: the app router takes it as its address at once (joint run 2026-12-14), no router.replace after it.
  pinChat("conv 1", { replaceState: (data, unused, url) => void calls.push([data, unused, url]) });
  assert.deepEqual(calls, [[null, "", "/ask?c=conv%201"]]);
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
  assert.ok(!page.includes("router.replace(chatPath("));
});

test("「新对话」 or another chat while on Ask AI is followed at once through the browser's history, so what is typed next goes to the chat on screen (joint run 2026-12-14)", async () => {
  const { followChatLink } = await import("../lib/data/chat-url");
  const pushed: (string | URL | null | undefined)[] = [];
  const history = { pushState: (_data: unknown, _unused: string, url?: string | URL | null) => void pushed.push(url) };
  const click = (over: Partial<{ button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; defaultPrevented: boolean }> = {}) => {
    const event = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, defaultPrevented: false, prevented: false, preventDefault() { this.prevented = true } };
    return Object.assign(event, over);
  };
  const plain = click();
  assert.equal(followChatLink(plain, "/ask", "/ask", history), true);
  assert.equal(plain.prevented, true);
  assert.deepEqual(pushed, ["/ask"]);
  // A new tab, another page, or outside a browser: the link's own navigation.
  for (const [event, pathname] of [[click({ metaKey: true }), "/ask"], [click({ ctrlKey: true }), "/ask"], [click({ button: 1 }), "/ask"], [click(), "/reports"], [click({ defaultPrevented: true }), "/ask"]] as const) {
    assert.equal(followChatLink(event, "/ask", pathname, history), false);
    assert.equal(event.prevented, false);
  }
  assert.equal(followChatLink(click(), "/ask", "/ask", undefined), false);
  assert.equal(pushed.length, 1);

  // The sidebar's 「新对话」 and its chats use it; a new chat starts on Ask AI, whatever the chat left was in.
  const { readFileSync } = await import("node:fs");
  const path = await import("node:path");
  const read = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8");
  assert.match(read("components/workspace/workspace-shell.tsx"), /followChatLink\(e, "\/ask", pathname\)/);
  assert.match(read("components/workspace/chat-list.tsx"), /followChatLink\(e, chatPath\(conversation\.id\), pathname\)/);
  assert.match(read("app/(workspace)/ask/page.tsx"), /setPickedIn\(null\)\s*\/\/[^\n]*\n\s*if \(!activeId\) setMode\("ask"\)/);
  // A chat link followed is announced, even when the address stays /ask; a send still waiting for its new
  // conversation then does not move the page to it.
  const events: string[] = [];
  const listener = (e: Event) => void events.push(e.type);
  const { CHAT_LINK_EVENT } = await import("../lib/data/chat-url");
  const g = globalThis as unknown as { window?: unknown };
  const before = g.window;
  const target = new EventTarget();
  g.window = target;
  try {
    target.addEventListener(CHAT_LINK_EVENT, listener);
    assert.equal(followChatLink(click(), "/ask", "/ask", history), true);
    assert.deepEqual(events, [CHAT_LINK_EVENT]);
  } finally {
    if (before === undefined) delete g.window;
    else g.window = before;
  }
  const page = read("app/(workspace)/ask/page.tsx");
  assert.match(page, /const linksBefore = chatLinks\.current/);
  assert.match(page, /if \(id !== activeId && chatLinks\.current === linksBefore && window\.location\.pathname === "\/ask"\) \{\n\s+setCarry\(\{ from: activeId, to: id \}\)\n\s+pinChat\(id\)/);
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
