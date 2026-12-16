import assert from "node:assert/strict";
import { test } from "node:test";

import type { ReportMonitor } from "../lib/api/report-monitors";
import { linkMonitorOffer, messagesFromServer } from "../lib/data/chat";
import { demoScheduleOffer, detectSchedule } from "../lib/data/ask-demo-schedule";
import { isMade, monitorOfferPrefill, offerMonitorOf, offerMonitorView, readOfferMonitor, monitorPrefillHref, parseMonitorPrefill, readMonitorOffer, scheduleText } from "../lib/data/ask-intents";
import { zh } from "../lib/i18n/zh";
import { en } from "../lib/i18n/en";

// Ask AI (backend #46, frontend #45): the backend suggests a monitor (`monitor.offer`); the card
// opens /monitors/new prefilled. detectSchedule is only the demo's stand-in for the backend's rule.

test("a daily reminder with a time and a channel", () => {
  assert.deepEqual(detectSchedule("每天早上9点提醒我看看Reddit上有没有人在找Notion替代品，发到飞书"), {
    prompt: "看看Reddit上有没有人在找Notion替代品",
    schedule: "daily",
    hour: 9,
    minute: 0,
    channels: ["feishu"],
  });
});

test("afternoon times, half hours and Chinese numerals", () => {
  const p = detectSchedule("每天下午三点半帮我总结一下 X 上关于 Cursor 的讨论");
  assert.equal(p?.schedule, "daily");
  assert.equal(p?.hour, 15);
  assert.equal(p?.minute, 30);
  assert.equal(p?.prompt, "总结一下 X 上关于 Cursor 的讨论");
});

test("weekly on a weekday, both channels", () => {
  const p = detectSchedule("每周一上午10点把竞品 Linear 的动态发到飞书和邮箱");
  assert.equal(p?.schedule, "weekly");
  assert.deepEqual(p?.weekdays, [1]);
  assert.equal(p?.hour, 10);
  assert.deepEqual(p?.channels, ["feishu", "email"]);
  assert.equal(p?.prompt, "把竞品 Linear 的动态");
});

test("every N hours", () => {
  const p = detectSchedule("每6小时帮我盯一下 Hacker News 上提到 pagepulse.dev 的帖子");
  assert.equal(p?.schedule, "hourly");
  assert.equal(p?.every, 6);
  assert.equal(p?.hour, undefined);
  assert.equal(p?.prompt, "盯一下 Hacker News 上提到 pagepulse.dev 的帖子");
});

test("workdays are a weekly schedule on Monday to Friday", () => {
  const p = detectSchedule("每个工作日晚上8点给我发一份 AI 视频赛道的简报");
  assert.deepEqual(p?.weekdays, [1, 2, 3, 4, 5]);
  assert.equal(p?.hour, 20);
});

test("a time of day alone suggests an hour", () => {
  assert.equal(detectSchedule("每天早上提醒我看看 Product Hunt 新品")?.hour, 9);
  assert.equal(detectSchedule("每天提醒我看看 Product Hunt 新品")?.hour, undefined);
});

test("English requests", () => {
  assert.deepEqual(detectSchedule("Remind me every morning at 8:30am to check Reddit for people looking for Notion alternatives, via email"), {
    prompt: "check Reddit for people looking for Notion alternatives",
    schedule: "daily",
    hour: 8,
    minute: 30,
    channels: ["email"],
  });
  const weekly = detectSchedule("Send me a summary of Linear's launches every Monday at 10");
  assert.equal(weekly?.schedule, "weekly");
  assert.deepEqual(weekly?.weekdays, [1]);
  assert.equal(weekly?.hour, 10);
  assert.equal(weekly?.prompt, "a summary of Linear's launches");
  assert.equal(detectSchedule("notify me every 4 hours about new posts mentioning cursor on lark")?.every, 4);
});

test("定时 without a time is still a schedule", () => {
  const p = detectSchedule("定时帮我看看小红书上关于露营的热点");
  assert.equal(p?.schedule, undefined);
  assert.equal(p?.prompt, "看看小红书上关于露营的热点");
});

test("questions are not schedules", () => {
  for (const text of [
    "AI 视频生成这个赛道还能进吗？",
    "pagepulse.dev 现在怎么样？",
    "每天有多少人搜 notion alternative？",
    "How many people search for notion daily?",
    "展开说说，分析一下",
    "notion 的日活是多少",
    "What's in the daily report?",
    "每天的报告几点发？",
    "Is a weekly digest worth it for my product?",
  ]) {
    assert.equal(detectSchedule(text), null, text);
  }
});

test("the prefill goes through the URL and back", () => {
  const prefill = detectSchedule("每周一上午10点把竞品 Linear 的动态发到飞书和邮箱")!;
  const href = monitorPrefillHref(prefill);
  assert.ok(href.startsWith("/monitors/new?from=ask&"));
  const back = parseMonitorPrefill(new URL(href, "https://x.test").searchParams);
  assert.deepEqual(back, prefill);
});

test("parsing drops values outside the contract", () => {
  const back = parseMonitorPrefill(new URLSearchParams("prompt=x&schedule=monthly&hour=25&weekdays=1,9,1&every=0&channels=feishu,slack"));
  assert.deepEqual(back, { prompt: "x", channels: ["feishu"], weekdays: [1] });
  assert.equal(parseMonitorPrefill(new URLSearchParams("name=foo")), null);
});

test("a monitor offer keeps the contract's fields and drops the rest", () => {
  assert.deepEqual(readMonitorOffer({ subject: " Raycast ", prompt: "Raycast 有什么新讨论", schedule: "daily", hour: 9, minute: 0, weekdays: [1], every: 6, extra: 1 }), {
    subject: "Raycast",
    prompt: "Raycast 有什么新讨论",
    schedule: "daily",
    hour: 9,
    minute: 0,
  });
  assert.deepEqual(readMonitorOffer({ subject: "Linear", prompt: "p", schedule: "weekly", hour: 10, weekdays: [1, 1, 9, 3] }), { subject: "Linear", prompt: "p", schedule: "weekly", hour: 10, weekdays: [1, 3] });
  assert.deepEqual(readMonitorOffer({ subject: "HN", prompt: "p", schedule: "hourly", hour: 3, every: 6 }), { subject: "HN", prompt: "p", schedule: "hourly", every: 6 });
  assert.deepEqual(readMonitorOffer({ subject: "x", prompt: "p", schedule: "monthly", hour: 24, minute: 5 }), { subject: "x", prompt: "p" });
  // Both of subject and prompt are needed.
  for (const bad of [null, "x", {}, { subject: "x" }, { prompt: "p" }, { subject: " ", prompt: "p" }, { subject: 1, prompt: "p" }]) assert.equal(readMonitorOffer(bad), null);
});

test("a monitor offer prefills the form: every day at 09:00 without a schedule", () => {
  assert.deepEqual(monitorOfferPrefill({ subject: "Raycast", prompt: "Raycast 有什么新讨论" }), { prompt: "Raycast 有什么新讨论", schedule: "daily", hour: 9, minute: 0, channels: [] });
  assert.deepEqual(monitorOfferPrefill({ subject: "x", prompt: "p", schedule: "weekly", weekdays: [1] }), { prompt: "p", schedule: "weekly", hour: 9, minute: 0, weekdays: [1], channels: [] });
  // The minute is kept (rule 3).
  assert.deepEqual(monitorOfferPrefill({ subject: "x", prompt: "p", schedule: "daily", hour: 20, minute: 30 }), { prompt: "p", schedule: "daily", hour: 20, minute: 30, channels: [] });
  assert.deepEqual(monitorOfferPrefill({ subject: "x", prompt: "p", schedule: "hourly", every: 6 }), { prompt: "p", schedule: "hourly", every: 6, channels: [] });
  // What the form would pick on its own is set, so the card says what the form shows: Monday for a weekly one;
  // an hourly one without an interval keeps the form's (the card says "every few hours").
  assert.deepEqual(monitorOfferPrefill({ subject: "x", prompt: "p", schedule: "weekly" }).weekdays, [1]);
  assert.deepEqual(monitorOfferPrefill({ subject: "x", prompt: "p", schedule: "hourly" }), { prompt: "p", schedule: "hourly", channels: [] });
  const href = monitorPrefillHref(monitorOfferPrefill({ subject: "Raycast", prompt: "Raycast 有什么新讨论" }));
  assert.deepEqual(Object.fromEntries(new URL(href, "https://x.test").searchParams), { from: "ask", prompt: "Raycast 有什么新讨论", schedule: "daily", hour: "9", minute: "0" });
  // The card it came from goes along, and comes back on the form (sent as offer_message_id).
  const fromCard = monitorPrefillHref(monitorOfferPrefill({ subject: "Raycast", prompt: "p" }, "msg_7"));
  assert.equal(new URL(fromCard, "https://x.test").searchParams.get("offer"), "msg_7");
  assert.equal(parseMonitorPrefill(new URL(fromCard, "https://x.test").searchParams)?.offerMessageId, "msg_7");
});

test("only the intervals monitors run at are offered: another is dropped, never changed (rule 3)", () => {
  for (const every of [1, 2, 3, 4, 6, 8, 12]) assert.equal(readMonitorOffer({ subject: "x", prompt: "p", schedule: "hourly", every })?.every, every);
  for (const every of [5, 7, 10, 23, 24]) assert.equal(readMonitorOffer({ subject: "x", prompt: "p", schedule: "hourly", every })?.every, undefined, String(every));
  assert.equal(parseMonitorPrefill(new URLSearchParams("prompt=x&schedule=hourly&every=5"))?.every, undefined);
  assert.equal(parseMonitorPrefill(new URLSearchParams("prompt=x&schedule=hourly&every=8"))?.every, 8);
  assert.equal(demoScheduleOffer("每 5 小时提醒我 Linear 的新讨论")?.every, undefined);
});

test("the card shows the monitor made from it as the backend says, never a guess (rule 1)", () => {
  const msg = (seq: number, monitor: unknown) => ({ id: `msg_${seq}`, conversation_id: "c", role: "assistant", sequence: seq, status: "done", type: "monitor_offer", content: "", payload: { subject: "Raycast", prompt: "Raycast 有什么新讨论" }, created_at: "2026-12-10T00:00:00Z", monitor }) as never;
  const [none, made, gone, odd] = messagesFromServer([
    msg(1, null),
    msg(2, { id: "rcfg_1", name: "Raycast", schedule: { frequency: "daily", hour: 9, minute: 30 }, status: "paused", paused_reason: "user" }),
    msg(3, { id: "rcfg_2", deleted: true }),
    msg(4, { name: "no id" }),
  ]);
  for (const m of [none, made, gone, odd]) assert.ok(m.role === "ai" && m.type === "monitor_offer");
  if (none.role !== "ai" || none.type !== "monitor_offer" || made.role !== "ai" || made.type !== "monitor_offer" || gone.role !== "ai" || gone.type !== "monitor_offer" || odd.role !== "ai" || odd.type !== "monitor_offer") return;
  // The saved message is the card's id to send on create.
  assert.equal(made.offerMessageId, "msg_2");
  assert.equal(none.monitor, null);
  // An older snapshot: its name, schedule and state only (`partial`).
  assert.ok(isMade(made.monitor) && made.monitor.partial);
  if (!isMade(made.monitor)) return;
  assert.deepEqual([made.monitor.id, made.monitor.name, made.monitor.settings.frequency, made.monitor.settings.hour, made.monitor.settings.minute, made.monitor.status, made.monitor.paused_reason], ["rcfg_1", "Raycast", "daily", 9, 30, "paused", "user"]);
  assert.deepEqual(gone.monitor, { id: "rcfg_2", deleted: true });
  assert.equal(odd.monitor, null);
  assert.equal(readOfferMonitor(undefined), null);
  // The monitor's own interval is shown as it is, even one outside today's choices (an old monitor).
  const old = readOfferMonitor({ id: "m", name: "n", schedule: { frequency: "hourly", every_hours: 5 }, status: "active" });
  assert.ok(isMade(old) && old.settings.every_hours === 5);

  // A fresh list says how the monitor is now, or that it is gone; a cached one changes nothing.
  const now = { id: "rcfg_1", name: "Raycast 动态", status: "active", settings: { frequency: "hourly", hour: 9, minute: 0, every_hours: 6 } } as unknown as ReportMonitor;
  assert.equal(offerMonitorView(made.monitor, { monitors: [now], fresh: true }), now);
  assert.deepEqual(offerMonitorView(made.monitor, { monitors: [], fresh: true }), { id: "rcfg_1", deleted: true });
  assert.deepEqual(offerMonitorView(made.monitor, { monitors: [], fresh: false }), made.monitor);
  assert.equal(offerMonitorView(none.monitor, { monitors: [now], fresh: true }), null);

  // Made from the card in this visit: the card shows it at once.
  const linked = linkMonitorOffer([made, none], "msg_1", offerMonitorOf(now));
  assert.ok(linked[1].role === "ai" && linked[1].type === "monitor_offer" && isMade(linked[1].monitor) && linked[1].monitor.id === "rcfg_1");
  assert.equal(linkMonitorOffer([made], "msg_9", offerMonitorOf(now))[0], made);
});

test("demo: an explicit request on a schedule is offered as the backend's rule would", () => {
  assert.deepEqual(demoScheduleOffer("每天早上 9 点提醒我 Pingward 和 StatusCake 有没有调价或发新版本，发到飞书"), {
    subject: "Pingward / StatusCake",
    prompt: "Pingward 和 StatusCake 有没有调价或发新版本",
    schedule: "daily",
    hour: 9,
    minute: 0,
  });
  assert.equal(demoScheduleOffer("最近有人在讨论 Raycast 吗"), null);
  assert.equal(demoScheduleOffer("Remind me every Monday at 10 about Linear")?.subject, "Linear");
  assert.equal(demoScheduleOffer("PagePulse 这个产品怎么样"), null);
});

test("demo: what a message names, without the words that start a sentence", async () => {
  const { demoNamed } = await import("../lib/data/ask-demo-schedule");
  assert.equal(demoNamed("Anything new on Linear lately?"), "Linear");
  assert.equal(demoNamed("Did Linear ship anything this week?"), "Linear");
  assert.equal(demoNamed("Lately I feel stuck, any ideas?"), undefined);
  assert.equal(demoNamed("PagePulse lately?"), "PagePulse");
  assert.equal(demoNamed("Raycast 最近怎么样"), "Raycast");
  assert.equal(demoNamed("最近有什么好做的方向"), undefined);
});

test("the minute goes from the card to the form: 下午 3 点半 is 15:30 everywhere (rule 3)", () => {
  const offer = readMonitorOffer({ subject: "Linear", prompt: "Linear 的新动态", schedule: "weekly", hour: 15, minute: 30, weekdays: [1] })!;
  assert.equal(offer.minute, 30);
  const prefill = monitorOfferPrefill(offer);
  assert.equal(scheduleText(zh.ask.monitorOffer, prefill), "每周一 15:30");
  assert.equal(scheduleText(en.ask.monitorOffer, prefill), "Every Mon at 15:30");
  const link = parseMonitorPrefill(new URL(monitorPrefillHref(prefill), "https://x.test").searchParams);
  assert.deepEqual([link?.schedule, link?.hour, link?.minute, link?.weekdays], ["weekly", 15, 30, [1]]);
  // The other shapes, as the card says them.
  assert.equal(scheduleText(zh.ask.monitorOffer, monitorOfferPrefill({ subject: "x", prompt: "p" })), "每天 09:00");
  assert.equal(scheduleText(zh.ask.monitorOffer, monitorOfferPrefill({ subject: "x", prompt: "p", schedule: "hourly" })), "每隔几小时（下一步选）");
  assert.equal(scheduleText(zh.ask.monitorOffer, monitorOfferPrefill({ subject: "x", prompt: "p", schedule: "hourly", every: 8 })), "每 8 小时");
});
