import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { MonitorSettings, PlanSuggestion } from "../lib/api/report-monitors";
import { readPlanReply } from "../lib/data/monitor-plan";
import { scheduleAsked } from "../lib/data/monitor-offer";

// Task #46: POST /reports/monitors/plan reads a sentence as Ask AI's monitor card does (sites, a
// question back, how often); /monitors/new uses what it adds, and behaves as before without it.

const current: MonitorSettings = {
  name: "", question: "q", targets: [], keywords: [], platforms: ["x"], locale: "zh",
  frequency: "daily", hour: 9, minute: 0, weekdays: [1], every_hours: 6, timezone: "Asia/Shanghai", channels: ["email"],
};
const plan = (extra: Partial<PlanSuggestion> = {}): PlanSuggestion => ({ targets: [{ name: "nichepop", domain: "https://www.nichepop.app/" }], keywords: ["定价"], platforms: ["reddit"], summary: "我理解你想盯 nichepop。", ...extra });

test("an old reply (no new fields): the plan as before, the time left alone", () => {
  const read = readPlanReply(plan(), current);
  assert.ok("patch" in read);
  assert.deepEqual(read.patch, { targets: [{ name: "nichepop", domain: "nichepop.app" }], keywords: ["定价"], platforms: ["reddit"] });
  assert.equal(read.summary, "我理解你想盯 nichepop。");
  assert.equal(read.scheduleAsked, undefined);
});

test("how often, when the sentence said so: prefilled; one monitors cannot run at says what was asked for, until changed by hand", () => {
  const weekly = readPlanReply(plan({ schedule: "weekly", hour: 8, minute: 0, weekdays: [1] }), current);
  assert.ok("patch" in weekly);
  assert.deepEqual([weekly.patch.frequency, weekly.patch.hour, weekly.patch.minute, weekly.patch.weekdays], ["weekly", 8, 0, [1]]);
  const changed = readPlanReply(plan({ schedule: "hourly", every: 6, schedule_asked: "每 5 小时" }), current);
  assert.ok("patch" in changed);
  assert.deepEqual([changed.patch.frequency, changed.patch.every_hours, changed.scheduleAsked], ["hourly", 6, "每 5 小时"]);
  const form = { ...current, ...changed.patch };
  assert.equal(scheduleAsked(changed.scheduleAsked, form, form), "每 5 小时");
  assert.equal(scheduleAsked(changed.scheduleAsked, { ...form, every_hours: 8 }, form), null);
  // An interval monitors do not run at is dropped, never changed here.
  const odd = readPlanReply(plan({ schedule: "hourly", every: 5 }), current);
  assert.ok("patch" in odd);
  assert.equal(odd.patch.every_hours, 6);
});

test("a question back (only 「竞品」, or nothing to watch): said under the sentence, the form left alone", () => {
  assert.deepEqual(readPlanReply(plan({ targets: [], summary: "", question: " 想盯哪个产品的竞品？ " }), current), { ask: "想盯哪个产品的竞品？" });
  const form = readFileSync(join(process.cwd(), "components/report-monitors/monitor-form.tsx"), "utf8");
  // In red under the sentence, as a missing sentence is; no move to the second step.
  assert.match(form, /if \("ask" in read\) \{[\s\S]{0,200}?setErrors\(\{ question: read\.ask \}\)[\s\S]{0,80}?return\s*\}/);
  assert.match(form, /\{errors\.question && \(\s*<p role="alert" className="text-sm text-destructive">/);
  // The card's sentence under 「接收时间」.
  assert.match(form, /dict\.ask\.monitorOffer\.scheduleChanged\(stillAsked, describeSchedule\(s, t\.schedule\)\)/);
  assert.match(form, /\{scheduleNote && <p className="text-xs text-muted-foreground">\{scheduleNote\}<\/p>\}/);
});
