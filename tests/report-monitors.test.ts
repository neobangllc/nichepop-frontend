import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { ReportSettings } from "../lib/api/daily-reports";
import { describeSchedule, intervalHours, prefillFromParams } from "../lib/data/monitor-schedule";
import { reportMonitorsEn, reportMonitorsZh } from "../lib/i18n/report-monitors";

// Monitors (backend #152): the schedule helpers and the API layer (lib/api/report-monitors.ts).

type Schedule = Pick<ReportSettings, "frequency" | "hour" | "weekday" | "weekdays" | "every_hours" | "hours">;

test("the three schedules of #152 and a custom one, described and timed like the backend", () => {
  const cases: [Schedule, string, string, number][] = [
    [{ frequency: "daily", hour: 9 }, "每天 09:00", "Every day 09:00", 24],
    [{ frequency: "hourly", hour: 9, every_hours: 6 }, "每 6 小时", "Every 6 hours", 6],
    [{ frequency: "weekly", hour: 10, weekdays: [1] }, "每周一 10:00", "Every Mon 10:00", 168],
    [{ frequency: "custom", hour: 9, weekdays: [5, 1, 2, 3, 4], hours: [18, 9] }, "周一、周二、周三、周四、周五 09:00、18:00", "Mon, Tue, Wed, Thu, Fri 09:00, 18:00", 9],
    // Saved before #152: a weekly report with one weekday.
    [{ frequency: "weekly", hour: 9, weekday: 3 }, "每周三 09:00", "Every Wed 09:00", 168],
  ];
  for (const [schedule, zh, en, hours] of cases) {
    assert.equal(describeSchedule(schedule, reportMonitorsZh.scheduleWords), zh);
    assert.equal(describeSchedule(schedule, reportMonitorsEn.scheduleWords), en);
    assert.equal(intervalHours(schedule), hours, zh);
  }
});

test("Ask AI's link prefills the new monitor; minutes are dropped and intervals rounded up", () => {
  const prefill = prefillFromParams(new URLSearchParams("from=ask&prompt=Reddit%20上找替代品的帖子&schedule=hourly&hour=9&minute=30&every=5&channels=feishu,slack"));
  assert.deepEqual(prefill, { question: "Reddit 上找替代品的帖子", frequency: "hourly", hour: 9, every_hours: 6, channels: ["feishu"] });
  assert.deepEqual(prefillFromParams(new URLSearchParams("schedule=weekly&weekdays=3,1,9,1&hour=10")), { frequency: "weekly", hour: 10, weekdays: [1, 3] });
  assert.equal(prefillFromParams(new URLSearchParams("kind=keyword&name=x")), null);
});

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function loadLayer(): typeof import("../lib/api/report-monitors") {
  process.env.NEXT_PUBLIC_API_BASE_URL = "https://api.example.com/api/v1";
  delete process.env.NEXT_PUBLIC_DEMO_MODE;
  for (const mod of ["../lib/env", "../lib/api", "../lib/auth", "../lib/demo", "../lib/api/client", "../lib/api/report-monitors"]) {
    delete require.cache[require.resolve(mod)];
  }
  return require("../lib/api/report-monitors");
}

function envelope(status: number, data: unknown, msg = "ok") {
  return new Response(JSON.stringify({ code: status, msg, data }), { status, headers: { "content-type": "application/json" } });
}

test("the monitors API: paths, methods and the plan's refusals", async () => {
  const api = loadLayer();
  const calls: { url: string; method: string; body?: string }[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), method: init?.method ?? "GET", body: init?.body as string | undefined });
    if (String(input).endsWith("/reports/monitors") && init?.method === "POST") {
      return envelope(403, { code: "MONITOR_LIMIT", limits: { plan: "pro", monitors: 5, min_interval_hours: 1 } }, "the plan allows 5 monitors");
    }
    return envelope(200, { monitors: null, limits: { monitors: 5, used: 0, min_interval_hours: 1, run_credits: 5 } });
  }) as typeof fetch;

  const list = await api.listMonitors();
  assert.deepEqual(list.monitors, []);
  await assert.rejects(api.createMonitor({} as ReportSettings), (error: unknown) => {
    assert.equal(api.limitCode(error), "MONITOR_LIMIT");
    assert.equal(api.limitsOf(error)?.monitors, 5);
    return true;
  });
  await api.pauseMonitor("rcfg 1");
  await api.resumeMonitor("rcfg_1");
  await api.deleteMonitor("rcfg_1");
  assert.deepEqual(
    calls.map((c) => `${c.method} ${c.url.replace("https://api.example.com/api/v1", "")}`),
    ["GET /reports/monitors", "POST /reports/monitors", "POST /reports/monitors/rcfg%201/pause", "POST /reports/monitors/rcfg_1/resume", "DELETE /reports/monitors/rcfg_1"],
  );
});
