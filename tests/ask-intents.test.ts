import assert from "node:assert/strict";
import { test } from "node:test";

import { detectSchedule, monitorPrefillHref, parseMonitorPrefill } from "../lib/data/ask-intents";

// Ask AI (backend #46): requests for something on a schedule become a monitor offer.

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
