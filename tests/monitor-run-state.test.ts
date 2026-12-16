import assert from "node:assert/strict";
import { test } from "node:test";
import type { MonitorRun } from "../lib/api/report-monitors";
import { FIRST_READ_MS, opensDetails, runMoved, runStateLabel, runsAhead } from "../lib/data/monitor-history";
import { reportMonitorsEn, reportMonitorsZh } from "../lib/i18n/report-monitors";

// The monitor's history and Run now (task #52, issues 8 and 9).

const run = (status: string, extra: Partial<MonitorRun> = {}): MonitorRun => ({ id: "r", monitor_id: "m", status, created_at: "2026-12-16T08:00:00Z", counts: {}, actions: [], deliveries: [], ...extra });

test("「查看详情」 only on a run that ended well and found something", () => {
  assert.equal(opensDetails(run("ready", { counts: { leads: 2 } })), true);
  // Nothing new, stopped, failed, skipped, queued, running: no details.
  assert.equal(opensDetails(run("ready")), false);
  assert.equal(opensDetails(run("ready", { counts: { leads: 0 } })), false);
  for (const status of ["canceled", "failed", "skipped", "queued", "generating"]) assert.equal(opensDetails(run(status, { counts: { leads: 3 } })), false, status);
});

test("a run first in line shows as running; only one with others really ahead says it is queued", () => {
  const zh = reportMonitorsZh;
  assert.equal(runStateLabel(run("queued"), zh), "运行中");
  assert.equal(runStateLabel(run("queued", { queue_position: 1 }), zh), "运行中");
  assert.equal(runStateLabel(run("queued", { queue_position: 3 }), zh), "排队中：前面大约还有 2 个");
  assert.equal(runStateLabel(run("queued", { queue_position: 3 }), reportMonitorsEn), "Queued: about 2 ahead");
  assert.equal(runStateLabel(run("generating"), zh), "运行中");
  assert.equal(runStateLabel(run("failed"), zh), "失败");
  assert.equal(runsAhead(run("queued", { queue_position: 1 })), 0);
  assert.equal(runsAhead(run("queued", { queue_position: 4 })), 3);
  assert.equal(runsAhead(run("generating", { queue_position: 4 })), 0);
});

test("a run just started is read again after 2 s; the history is read again once it moved on", () => {
  assert.equal(FIRST_READ_MS, 2000);
  assert.equal(runMoved(run("queued", { queue_position: 1 }), run("queued", { queue_position: 1 })), false);
  assert.equal(runMoved(run("queued", { queue_position: 1 }), run("generating")), true);
  assert.equal(runMoved(run("queued", { queue_position: 3 }), run("queued", { queue_position: 2 })), true);
  assert.equal(runMoved(undefined, run("generating")), true);
});
