import assert from "node:assert/strict";
import { test } from "node:test";
import { limitPlanName, monitorRoom } from "../lib/monitor-limit";
import { reportMonitorsEn, reportMonitorsZh } from "../lib/i18n/report-monitors";
import { en } from "../lib/i18n/en";
import { zh } from "../lib/i18n/zh";

// A new monitor that does not fit the plan is refused up front (#60), by the backend's own numbers.

test("room for a monitor follows the backend's limit and used count", () => {
  assert.equal(monitorRoom({ monitors: 1, used: 1 }), "full");
  assert.equal(monitorRoom({ monitors: 1, used: 2 }), "full");
  assert.equal(monitorRoom({ monitors: 5, used: 4 }), "room");
  assert.equal(monitorRoom({ monitors: 0, used: 0 }), "none");
  // -1: no limit. Unknown limits do not hold the reader back; the save is checked anyway.
  assert.equal(monitorRoom({ monitors: -1, used: 40 }), "room");
  assert.equal(monitorRoom(null), "room");
  assert.equal(monitorRoom(undefined), "room");
});

test("the prompt names the plan as the pages do, the backend's plan first", () => {
  assert.equal(limitPlanName({ plan: "free" }, "free", zh.usage.planNames), "免费版");
  assert.equal(limitPlanName({ plan: "growth" }, "free", en.usage.planNames), "Growth");
  assert.equal(limitPlanName({}, "starter", en.usage.planNames), "Starter");
  assert.equal(limitPlanName({}, "pro", en.usage.planNames), "Growth", "the template's pro is sold as Growth");
  assert.equal(limitPlanName({ plan: "enterprise" }, "free", en.usage.planNames), "enterprise");
});

test("both languages say the plan, how many it includes and how many are used", () => {
  assert.equal(reportMonitorsZh.limit.text("免费版", 1, 1), "当前套餐（免费版）可以建 1 个监控，已经用了 1 个。升级套餐可以建更多；也可以删掉不再需要的监控。");
  assert.match(reportMonitorsEn.limit.text("Free", 1, 1), /^Your Free plan includes 1 monitor, and 1 is set up\./);
  assert.match(reportMonitorsEn.limit.text("Growth", 10, 10), /10 monitors, and 10 are set up/);
  for (const words of [reportMonitorsEn, reportMonitorsZh]) {
    assert.ok(words.limit.upgrade && words.limit.manage && words.limit.close && words.limit.noneText("X").includes("X"));
  }
});
