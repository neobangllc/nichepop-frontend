import assert from "node:assert/strict";
import { test } from "node:test";

import { readMonitorOffer, offerSettings } from "../lib/data/ask-intents";
import { siteOf, targetFromInput, targetLabel, targetParts, targetsFromLabels } from "../lib/data/monitor-targets";
import { sameSchedule, scheduleAsked } from "../lib/data/monitor-offer";
import { zh } from "../lib/i18n/zh";
import { en } from "../lib/i18n/en";

// Task #46 B (owner 2026-12-15): what a monitor watches shows its website in the tag
// (「nichepop · nichepop.app」), no field of its own; changed by removing the tag and typing it again.

test("a target's tag: the website alone when it says the name, else the name and its website, or the name alone (task #52)", () => {
  // The website says the name (case, spaces and punctuation aside; the name is the website or its first part).
  for (const name of ["nichepop", "nichepop.app", "NichePop", "Niche Pop", "www.nichepop.app"]) {
    assert.equal(targetLabel({ name, domain: "nichepop.app" }), "nichepop.app", name);
  }
  assert.equal(targetLabel({ name: "Vercel", domain: "vercel.com" }), "vercel.com");
  assert.equal(targetLabel({ name: "vercel", domain: "www.vercel.com" }), "www.vercel.com");
  assert.deepEqual(targetParts({ name: "Vercel", domain: "vercel.com" }), { domain: "vercel.com" });
  // It does not: both, so a wrong match shows.
  assert.equal(targetLabel({ name: "Copilot", domain: "github.com" }), "Copilot · github.com");
  assert.equal(targetLabel({ name: "nichepop", domain: "nichepop-blog.com" }), "nichepop · nichepop-blog.com");
  assert.equal(targetLabel({ name: "app", domain: "nichepop.app" }), "app · nichepop.app");
  assert.deepEqual(targetParts({ name: "Copilot", domain: "github.com" }), { name: "Copilot", domain: "github.com" });
  // No website: the name alone; a name of punctuation only is never said by a website.
  assert.equal(targetLabel({ name: "AI 视频生成" }), "AI 视频生成");
  assert.equal(targetLabel({ name: "AI 笔记工具" }), "AI 笔记工具");
  assert.equal(targetLabel({ name: "··", domain: "x.com" }), "·· · x.com");
});

test("the tag is only shown so: a kept tag keeps its name, removing and typing works as before (task #52)", () => {
  const current = [{ name: "Vercel", domain: "vercel.com" }, { name: "Copilot", domain: "github.com" }];
  assert.deepEqual(targetsFromLabels(current.map(targetLabel), current), current);
  // Vercel's tag removed; nichepop.app typed: its name is the website's first part, shown as the website alone.
  const typed = targetFromInput("nichepop.app")!;
  assert.equal(targetLabel(typed), "nichepop.app");
  assert.deepEqual(targetsFromLabels(["Copilot · github.com", targetLabel(typed)], current), [current[1], { name: "nichepop", domain: "nichepop.app" }]);
  // Typed as 「NichePop · nichepop.app」: its tag shows the website alone, the name typed is kept (the tag box looks it up among what was typed).
  const named = targetFromInput("NichePop · nichepop.app")!;
  assert.equal(targetLabel(named), "nichepop.app");
  assert.deepEqual(targetsFromLabels(["nichepop.app"], [...current, named]), [{ name: "NichePop", domain: "nichepop.app" }]);
});

test("typing a website brings it; a name is a name; a tag reads back to its target", () => {
  assert.deepEqual(targetFromInput("nichepop.app"), { name: "nichepop", domain: "nichepop.app" });
  assert.deepEqual(targetFromInput(" https://www.Notion.so/product?x=1 "), { name: "notion", domain: "notion.so" });
  assert.deepEqual(targetFromInput("Notion AI"), { name: "Notion AI" });
  assert.deepEqual(targetFromInput("AI 笔记工具"), { name: "AI 笔记工具" });
  assert.deepEqual(targetFromInput("Notion · notion.so"), { name: "Notion", domain: "notion.so" });
  // A dot alone does not make a website, nor does a framework's name (review of task #46).
  assert.deepEqual(targetFromInput("v1.2"), { name: "v1.2" });
  assert.deepEqual(targetFromInput("Next.js"), { name: "Next.js" });
  assert.deepEqual(targetFromInput("Node.js"), { name: "Node.js" });
  // Written as a website, it is one.
  assert.deepEqual(targetFromInput("https://vuejs.org"), { name: "vuejs", domain: "vuejs.org" });
  assert.deepEqual(targetFromInput("socket.io"), { name: "socket", domain: "socket.io" });
  assert.equal(targetFromInput("   "), null);
  assert.equal(siteOf("hello world.com"), "");
});

test("the tag box: kept tags keep their target, a new one is read from what was typed, a removed one goes", () => {
  const current = [{ name: "Notion", domain: "notion.so" }, { name: "Obsidian" }];
  assert.deepEqual(targetsFromLabels(["notion.so", "nichepop.app"], current), [
    { name: "Notion", domain: "notion.so" },
    { name: "nichepop", domain: "nichepop.app" },
  ]);
  // Its website changed: the tag removed and typed again as a website.
  assert.deepEqual(targetsFromLabels(["Obsidian", "notion.com"], current), [{ name: "Obsidian" }, { name: "notion", domain: "notion.com" }]);
});

test("a card's targets keep their website as a host; one that is not a website is dropped", () => {
  const offer = readMonitorOffer({ subject: "nichepop", prompt: "盯 nichepop", targets: [{ name: "nichepop", domain: "https://www.nichepop.app/" }, { name: "Foo", domain: "not a site" }] });
  assert.deepEqual(offer?.targets, [{ name: "nichepop", domain: "nichepop.app" }, { name: "Foo" }]);
  // A site the backend found is kept, whatever it ends in (docs.rs); only what is typed in the box is read as a name.
  assert.deepEqual(readMonitorOffer({ subject: "docs", prompt: "盯 docs.rs", targets: [{ name: "docs.rs", domain: "docs.rs" }] })?.targets, [{ name: "docs.rs", domain: "docs.rs" }]);
});

test("a frequency monitors cannot run at: the card says what it runs at instead, until the reader changes it", () => {
  const offer = readMonitorOffer({ subject: "nichepop", prompt: "每 5 小时看看 nichepop", schedule: "hourly", every: 6, schedule_asked: " 每 5 小时 " });
  assert.equal(offer?.schedule_asked, "每 5 小时");
  const card = offerSettings(offer!, "zh", "Asia/Shanghai");
  assert.equal(scheduleAsked(offer!.schedule_asked, card, card), "每 5 小时");
  assert.equal(zh.ask.monitorOffer.scheduleChanged("每 5 小时", "每 6 小时"), "不支持每 5 小时，已改为每 6 小时。");
  assert.equal(en.ask.monitorOffer.scheduleChanged("every 5 hours", "Every 6 hours"), "Every 5 hours isn't supported; changed to every 6 hours.");
  // Changed by hand: it is the reader's own, nothing is said.
  assert.equal(scheduleAsked(offer!.schedule_asked, { ...card, every_hours: 8 }, card), null);
  assert.equal(scheduleAsked(offer!.schedule_asked, { ...card, frequency: "daily" }, card), null);
  // Nothing asked: nothing said.
  assert.equal(scheduleAsked(undefined, card, card), null);
  assert.equal(readMonitorOffer({ subject: "x", prompt: "y", schedule_asked: "  " })?.schedule_asked, undefined);
});

test("the same how-often: its time and days count, the interval only when hourly", () => {
  const base = offerSettings(readMonitorOffer({ subject: "x", prompt: "y", schedule: "weekly", hour: 9, minute: 0, weekdays: [1] })!, "zh", "UTC");
  assert.ok(sameSchedule(base, { ...base, every_hours: 3 }));
  assert.ok(!sameSchedule(base, { ...base, weekdays: [1, 3] }));
  assert.ok(!sameSchedule(base, { ...base, minute: 30 }));
});
