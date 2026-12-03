import assert from "node:assert/strict";
import { test } from "node:test";

import type { ReportMonitor } from "../lib/api/report-monitors";
import { demoScheduleOffer, detectSchedule } from "../lib/data/ask-demo-schedule";
import { monitorFor, monitorOfferPrefill, monitorPrefillHref, parseMonitorPrefill, readMonitorOffer } from "../lib/data/ask-intents";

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
  assert.deepEqual(monitorOfferPrefill({ subject: "x", prompt: "p", schedule: "daily", hour: 20, minute: 30 }), { prompt: "p", schedule: "daily", hour: 20, minute: 30, channels: [] });
  assert.deepEqual(monitorOfferPrefill({ subject: "x", prompt: "p", schedule: "hourly", every: 6 }), { prompt: "p", schedule: "hourly", every: 6, channels: [] });
  const href = monitorPrefillHref(monitorOfferPrefill({ subject: "Raycast", prompt: "Raycast 有什么新讨论" }));
  assert.deepEqual(Object.fromEntries(new URL(href, "https://x.test").searchParams), { from: "ask", prompt: "Raycast 有什么新讨论", schedule: "daily", hour: "9", minute: "0" });
});

test("a monitor offer is done once a monitor watches its subject", () => {
  const monitor = (id: string, name: string, question: string, targets: string[] = []) =>
    ({ id, name, settings: { question, targets: targets.map((t) => ({ name: t })) } }) as unknown as ReportMonitor;
  const monitors = [monitor("m1", "Notion 替代品", "Reddit 上有没有人在找 Notion 替代品"), monitor("m2", "竞品", "价格变化", ["Pingward", "StatusCake"])];
  assert.equal(monitorFor({ subject: "notion", prompt: "p" }, monitors)?.id, "m1");
  assert.equal(monitorFor({ subject: "Pingward / StatusCake", prompt: "p" }, monitors)?.id, "m2");
  assert.equal(monitorFor({ subject: "Pingward / UptimeRobot", prompt: "p" }, monitors), undefined);
  assert.equal(monitorFor({ subject: "Raycast", prompt: "p" }, monitors), undefined);
  assert.equal(monitorFor({ subject: "Raycast", prompt: "p" }, []), undefined);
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
  assert.equal(demoScheduleOffer("PagePulse 这个产品怎么样"), null);
});
