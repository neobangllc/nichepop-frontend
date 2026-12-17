import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { reportMonitorsEn, reportMonitorsZh } from "../lib/i18n/report-monitors";

// Monitors (lib/api/report-monitors.ts): one sentence, a time and channels; every run kept in the monitor's history.

const originalFetch = globalThis.fetch;

function loadLayer({ demo = false } = {}): typeof import("../lib/api/report-monitors") {
  process.env.NEXT_PUBLIC_API_BASE_URL = "https://api.example.com/api/v1";
  if (demo) process.env.NEXT_PUBLIC_DEMO_MODE = "true";
  else delete process.env.NEXT_PUBLIC_DEMO_MODE;
  for (const mod of ["../lib/env", "../lib/api", "../lib/auth", "../lib/demo", "../lib/api/client", "../lib/data/daily-reports", "../lib/api/report-monitors"]) {
    delete require.cache[require.resolve(mod)];
  }
  return require("../lib/api/report-monitors");
}

function recordFetch(respond: (url: string, init?: RequestInit) => unknown) {
  const calls: { url: string; method: string; body: unknown }[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return new Response(JSON.stringify({ code: 200, msg: "ok", data: respond(String(input), init) }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return calls;
}

afterEach(() => {
  globalThis.fetch = originalFetch;
  delete process.env.NEXT_PUBLIC_DEMO_MODE;
});

const settings = { name: "", question: "Tell me when Pingward changes its pricing", targets: [{ name: "Pingward" }], keywords: ["pricing"], platforms: ["x" as const], locale: "en" as const, frequency: "hourly" as const, hour: 9, minute: 0, every_hours: 6, timezone: "UTC", channels: ["feishu" as const] };

test("the shortest time between runs, and a monitor's name from its sentence", () => {
  const layer = loadLayer();
  assert.equal(layer.intervalHours({ frequency: "daily" }), 24);
  assert.equal(layer.intervalHours({ frequency: "hourly", every_hours: 6 }), 6);
  assert.equal(layer.intervalHours({ frequency: "weekly", weekdays: [1] }), 168);
  assert.equal(layer.intervalHours({ frequency: "weekly", weekdays: [1, 3] }), 24);
  assert.equal(layer.monitorName({ name: " Pricing ", question: "x" }), "Pricing");
  assert.equal(layer.monitorName({ name: "", question: "Tell me when Pingward changes its pricing" }), "Tell me when Pingward ch…");
});

test("a run that found nothing is told apart from one that found something or failed", () => {
  const layer = loadLayer();
  const run = { id: "r", monitor_id: "m", created_at: "2026-12-01T00:00:00Z" };
  assert.equal(layer.foundNothing({ ...run, status: "ready", counts: { leads: 0, actions: 0 } }), true);
  assert.equal(layer.foundNothing({ ...run, status: "ready", counts: { leads: 2 } }), false);
  assert.equal(layer.foundNothing({ ...run, status: "failed", counts: {} }), false);
});

test("an older backend's monitor (#152) still reads: paused by the reader, no buttons it did not give, its last report the latest run", async () => {
  const layer = loadLayer();
  const row = {
    id: "rcfg_1", name: "", paused: true, paused_reason: "credits", created_at: "2026-11-01T00:00:00Z", updated_at: "2026-11-02T00:00:00Z",
    settings: { name: "", question: "Who is asking for a Pingward alternative", brand: { name: "PagePulse" }, platforms: ["x"], locale: "zh", frequency: "custom", hour: 9, timezone: "", channels: ["email", "slack"] },
    last_report: { id: "rpt_1", status: "ready", created_at: "2026-12-01T01:00:00Z", counts: { leads: 2 } },
  };
  const calls = recordFetch((url, init) => {
    if (url.includes("/reports/monitors")) {
      return init?.method && init.method !== "GET" ? row : { monitors: [row], limits: { plan: "growth", monitors: 10, used: 1, min_interval_hours: 6, run_credits: 5 } };
    }
    return { reports: [
      { id: "rpt_1", kind: "daily", monitor_id: "rcfg_1", status: "ready", created_at: "2026-12-01T01:00:00Z", counts: { leads: 2 } },
      { id: "rpt_2", kind: "daily", monitor_id: "rcfg_other", status: "ready", created_at: "2026-12-01T00:30:00Z" },
      { id: "rpt_3", kind: "market", status: "ready", created_at: "2026-12-01T00:00:00Z" },
    ] };
  });
  const { monitors, limits } = await layer.listMonitors();
  assert.equal(limits.min_interval_hours, 6);
  const [monitor] = monitors;
  assert.equal(monitor.name, "Who is asking for a Ping…");
  assert.deepEqual(monitor.settings, { name: "", question: "Who is asking for a Pingward alternative", targets: [{ name: "PagePulse", domain: undefined }], keywords: [], platforms: ["x"], locale: "zh", frequency: "daily", hour: 9, minute: 0, weekdays: undefined, every_hours: undefined, timezone: "UTC", channels: ["email"] });
  // Paused, with no reason it can name (the old `credits` pause is not one of rule 2's); no next run; no actions given, so none shown.
  assert.deepEqual([monitor.status, monitor.paused_reason, monitor.next_run_at, monitor.actions, monitor.credit_skip, monitor.channel_issues], ["paused", "credits", null, [], null, []]);
  assert.deepEqual(monitor.last_run, { id: "rpt_1", monitor_id: "rcfg_1", status: "ready", created_at: "2026-12-01T01:00:00Z", counts: { leads: 2 }, actions: [], deliveries: [] });

  // A monitor's history: its own scheduled runs only.
  const runs = await layer.listRuns("rcfg_1");
  assert.deepEqual(runs.map((r) => r.id), ["rpt_1"]);
  assert.match(calls[calls.length - 1].url, /\/reports\?.*monitor_id=rcfg_1/);

  await layer.createMonitor(settings);
  await layer.pauseMonitor("rcfg_1");
  assert.deepEqual(calls.slice(-2).map((c) => [c.method, new URL(c.url).pathname]), [["POST", "/api/v1/reports/monitors"], ["POST", "/api/v1/reports/monitors/rcfg_1/pause"]]);
  assert.equal((calls[calls.length - 2].body as { question: string }).question, settings.question);
});

test("demo: monitors with their latest finding, a history each, and a new one that has not run", async () => {
  const layer = loadLayer({ demo: true });
  const { monitors } = await layer.listMonitors("zh");
  assert.equal(monitors.length, 3);
  assert.ok(monitors.some((m) => m.status === "paused" && m.paused_reason === "over_plan" && m.next_run_at === null && m.actions.includes("resume")));
  assert.ok(monitors.some((m) => m.credit_skip && m.credit_skip.count === 3));
  assert.ok(monitors.some((m) => m.channel_issues.some((i) => i.channel === "feishu" && i.code === "NOT_CONNECTED")));
  assert.ok(monitors.some((m) => m.notices.some((n) => n.code === "SCHEDULE_SLOWED" && n.from?.every_hours === 2)));
  // The reader's paused monitors do not count against the plan (rule 5).
  const { limits } = await layer.listMonitors("zh");
  assert.equal(limits.used, monitors.filter((m) => m.status === "active").length);
  assert.ok(monitors.some((m) => m.settings.channels.includes("feishu")));
  for (const monitor of monitors) {
    const runs = await layer.listRuns(monitor.id);
    assert.ok(runs.length > 0, monitor.id);
    // `last_run` is the latest run that finished (ready or failed); skipped ones are in the history only.
    assert.equal(monitor.last_run?.id, runs.find((r) => r.status === "ready" || r.status === "failed")?.id);
    assert.deepEqual(runs.map((r) => r.created_at), [...runs.map((r) => r.created_at)].sort().reverse());
    assert.ok(await layer.getRun(monitor.id, runs[0].id));
  }
  assert.ok((await layer.listRuns(monitors[1].id)).some((run) => layer.foundNothing(run)));
  const created = await layer.createMonitor({ ...settings, locale: "zh" });
  assert.equal(created.last_run, null);
  assert.equal((await layer.listMonitors("zh")).monitors.length, 4);
  assert.deepEqual(await layer.listRuns(created.id), []);

  // Running a monitor by hand adds a run to the front of its history and becomes its latest.
  const before = await layer.listRuns(monitors[0].id);
  const run = await layer.runMonitorNow(monitors[0].id);
  const after = await layer.listRuns(monitors[0].id);
  assert.deepEqual([after.length, after[0].id], [before.length + 1, run.id]);
  // Still going: the history has it, `last_run` stays the latest finished run (as the backend).
  assert.equal((await layer.getMonitor(monitors[0].id, "zh"))?.last_run?.id, before[0].id);
  assert.ok(await layer.getRun(monitors[0].id, run.id));
});

test("demo: a run started by hand waits its turn, runs, then is done; asking again while it goes answers the same run", async () => {
  const layer = loadLayer({ demo: true });
  const realNow = Date.now;
  try {
    const { monitors } = await layer.listMonitors("zh");
    const id = monitors[0].id;
    const run = await layer.runMonitorNow(id);
    assert.deepEqual([run.status, run.queue_position, run.kind, run.actions], ["queued", 1, "manual", ["stop"]]);
    assert.ok(layer.isRunning(run));
    assert.deepEqual([(await layer.listRuns(id))[0].id, (await layer.listRuns(id))[0].status], [run.id, "queued"]);
    // As the backend: `last_run` is the latest finished run, never the one still going.
    const latestBefore = (await layer.listMonitors("zh")).monitors[0].last_run;
    assert.notEqual(latestBefore?.id, run.id);
    // A second click while it goes: the same run, nothing new in the history.
    assert.equal((await layer.runMonitorNow(id)).id, run.id);
    assert.equal((await layer.listRuns(id)).filter(layer.isRunning).length, 1);

    const at = (ms: number) => {
      const t = realNow() + ms;
      Date.now = () => t;
    };
    at(layer.DEMO_QUEUE_MS + 1);
    assert.equal((await layer.getRun(id, run.id))?.status, "generating");
    // Its time is up: done, with what it found and where it was pushed (a paused monitor's too).
    at(layer.DEMO_RUN_MS + 1);
    const done = (await layer.listRuns(id))[0];
    assert.deepEqual([done.id, done.status, done.actions], [run.id, "ready", []]);
    assert.ok((done.highlights ?? []).length > 0);
    assert.deepEqual(done.deliveries.map((d) => d.channel), monitors[0].settings.channels);
    assert.equal((await layer.getMonitor(id, "zh"))?.last_run?.id, run.id);
    assert.ok((await layer.getRun(id, run.id))?.report);
    // The next click starts a new run.
    assert.notEqual((await layer.runMonitorNow(id)).id, run.id);
  } finally {
    Date.now = realNow;
  }
});

test("demo: a run is stopped while it goes and run again in place (rule 7); one that ended cannot be stopped", async () => {
  const layer = loadLayer({ demo: true });
  const { monitors } = await layer.listMonitors("zh");
  const id = monitors[0].id;
  const run = await layer.runMonitorNow(id);
  const stopped = await layer.stopRun(id, run.id);
  assert.deepEqual([stopped.id, stopped.status, stopped.actions], [run.id, "canceled", ["retry"]]);
  await assert.rejects(layer.stopRun(id, run.id), (error) => layer.runRefused(error));
  const again = await layer.retryRun(id, run.id);
  assert.deepEqual([again.id, again.status], [run.id, "queued"]);
  await assert.rejects(layer.retryRun(id, run.id), (error) => layer.runRefused(error));
  // A failed scheduled run can be run again too, as the same run.
  const failed = (await layer.listRuns(id)).find((r) => r.status === "failed")!;
  assert.deepEqual([failed.failure_code, failed.actions], ["TIMEOUT", ["retry"]]);
  assert.deepEqual([(await layer.retryRun(id, failed.id)).id, (await layer.getRun(id, failed.id))?.status], [failed.id, "queued"]);
});

test("demo: pausing and resuming follow the backend's state; a paused monitor has no next run", async () => {
  const layer = loadLayer({ demo: true });
  const { monitors } = await layer.listMonitors("en");
  const paused = await layer.pauseMonitor(monitors[0].id, "en");
  assert.deepEqual([paused.status, paused.paused_reason, paused.next_run_at, paused.actions.includes("resume"), paused.actions.includes("pause")], ["paused", "user", null, true, false]);
  const resumed = await layer.resumeMonitor(monitors[0].id, "en");
  assert.deepEqual([resumed.status, resumed.paused_reason, typeof resumed.next_run_at, resumed.actions.includes("pause")], ["active", undefined, "string", true]);
  // Saving clears the plan's notice.
  const slowed = monitors.find((m) => m.notices.length > 0)!;
  assert.deepEqual((await layer.updateMonitor(slowed.id, slowed.settings)).notices, []);
  // Deleting takes its history with it.
  await layer.deleteMonitor(monitors[0].id, "en");
  assert.equal(await layer.getMonitor(monitors[0].id, "en"), null);
});

test("the new monitor fields (rules 2, 5, 8, 10, 12) are read as the backend sends them", () => {
  const layer = loadLayer();
  const monitor = layer.readMonitor({
    id: "rcfg_2", name: "Pricing", status: "active", actions: ["run_now", "pause", "edit", "delete", "fly"], next_run_at: "2026-12-11T01:30:00Z",
    credit_skip: { count: 3, since: "2026-12-09T01:30:00Z" },
    channel_issues: [{ channel: "feishu", code: "NOT_CONNECTED" }, { channel: "email", code: "UNSUBSCRIBED" }, { code: "x" }],
    notices: [{ code: "SCHEDULE_SLOWED", from: { frequency: "hourly", every_hours: 1 }, at: "2026-12-10T00:00:00Z" }],
    settings: { question: "q", targets: [{ name: "A" }], frequency: "daily", hour: 9, minute: 30, timezone: "Asia/Shanghai", channels: ["feishu", "email"] },
  });
  assert.deepEqual(monitor.actions, ["run_now", "pause", "edit", "delete"]);
  assert.deepEqual([monitor.settings.hour, monitor.settings.minute, monitor.settings.timezone], [9, 30, "Asia/Shanghai"]);
  assert.deepEqual(monitor.credit_skip, { count: 3, since: "2026-12-09T01:30:00Z" });
  assert.deepEqual(monitor.channel_issues, [{ channel: "feishu", code: "NOT_CONNECTED" }, { channel: "email", code: "UNSUBSCRIBED" }]);
  assert.equal(layer.issueOf(monitor, "email")?.code, "UNSUBSCRIBED");
  assert.deepEqual(monitor.notices[0].from, { frequency: "hourly", hour: 9, minute: 0, weekdays: undefined, every_hours: 1 });
  assert.equal(monitor.next_run_at, "2026-12-11T01:30:00Z");
  // Paused: never a next run, whatever is sent; over the plan is its reason.
  const over = layer.readMonitor({ id: "m", status: "paused", paused_reason: "over_plan", next_run_at: "2026-12-11T01:00:00Z", actions: ["resume"], settings: {} });
  assert.deepEqual([over.status, over.paused_reason, over.next_run_at, layer.can(over, "resume"), layer.can(over, "run_now")], ["paused", "over_plan", null, true, false]);
  // An old monitor paused by the reader reads as rule 2's `user`; one without channels goes by email (docs, section 3).
  const old = layer.readMonitor({ id: "m", paused: true, paused_reason: "customer", settings: { question: "q" } });
  assert.deepEqual([old.status, old.paused_reason, old.settings.channels], ["paused", "user", ["email"]]);
  assert.deepEqual(layer.readMonitor({ id: "m", settings: { channels: [] } }).settings.channels, []);
});

test("the backend's details (2026-12-10): schedule object, NO_ADDRESS, pushes still pending, 402 with need and balance", async () => {
  const layer = loadLayer();
  // `settings` without the minute: the monitor's `schedule` object has it.
  const m = layer.readMonitor({ id: "m", status: "active", actions: [], schedule: { frequency: "daily", hour: 8, minute: 15, timezone: "Europe/Berlin" }, settings: { frequency: "daily", hour: 8 }, channel_issues: [{ channel: "email", code: "NO_ADDRESS" }] });
  assert.deepEqual([m.settings.minute, m.settings.timezone, m.channel_issues[0].code], [15, "Europe/Berlin", "NO_ADDRESS"]);
  // A null in settings does not hide the schedule's value.
  assert.equal(layer.readMonitor({ id: "m", schedule: { frequency: "daily", minute: 45 }, settings: { minute: null } }).settings.minute, 45);
  assert.ok(reportMonitorsZh.issue.NO_ADDRESS("邮件").includes("邮箱") && reportMonitorsEn.issue.NO_ADDRESS("Email").length > 0);
  for (const code of ["NO_ADDRESS", "DEMO", "PUSH_OFF"]) assert.ok(reportMonitorsZh.push.reasons[code] && reportMonitorsEn.push.reasons[code], code);
  // A run done but still being pushed is read on until the push is done; one that is pushed is not.
  const ready = { status: "ready", deliveries: [{ channel: "feishu", status: "pending" }] };
  assert.deepEqual([layer.isRunning(ready), layer.isSettling(ready), layer.isSettling({ status: "ready", deliveries: [{ channel: "feishu", status: "sent" }] }), layer.isSettling({ status: "queued" })], [false, true, false, true]);
  let refreshed = 0;
  assert.deepEqual(await layer.checkRuns(["r"], async () => ready as never, async () => (refreshed++, true), false, layer.isSettling), { outcome: "running", stale: false });
  assert.deepEqual(await layer.checkRuns(["r"], async () => ({ status: "ready", deliveries: [] }) as never, async () => (refreshed++, true), false, layer.isSettling), { outcome: "done", stale: false });
  assert.equal(refreshed, 1);
  // 402 says what a run needs and what is left.
  globalThis.fetch = (async () => new Response(JSON.stringify({ code: 402, msg: "x", data: { code: "INSUFFICIENT_CREDITS", need: 5, balance: 3 } }), { status: 402, headers: { "content-type": "application/json" } })) as typeof fetch;
  await assert.rejects(layer.runMonitorNow("m"), (error) => layer.limitCode(error) === "INSUFFICIENT_CREDITS" && JSON.stringify(layer.creditsShort(error)) === JSON.stringify({ need: 5, balance: 3 }));
  assert.equal(reportMonitorsZh.form.errors.creditsShort(5, 3), "点数不够：运行一次要 5 点，现在剩 3 点。跑完才扣点。");
  // History: a run names its monitor; scheduled and manual runs both count, another monitor's never.
  recordFetch(() => ({ reports: [
    { id: "a", kind: "scheduled", monitor_id: "m", status: "ready", created_at: "2026-12-10T02:00:00Z" },
    { id: "b", kind: "manual", monitor_id: "m", status: "queued", created_at: "2026-12-10T01:00:00Z" },
    { id: "c", kind: "manual", monitor_id: "other", status: "ready", created_at: "2026-12-10T00:30:00Z" },
    { id: "d", kind: "market", status: "ready", created_at: "2026-12-10T00:00:00Z" },
  ] }));
  assert.deepEqual((await layer.listRuns("m")).map((r) => r.id), ["a", "b"]);
});

test("every run state reads as the backend sends it (rules 6, 7, 11)", () => {
  const layer = loadLayer();
  const base = { id: "rpt_1", created_at: "2026-12-10T01:00:00Z" };
  const queued = layer.readRun({ ...base, status: "queued", queue_position: 3, actions: ["stop"], kind: "manual" }, "m");
  assert.deepEqual([queued.status, queued.queue_position, queued.actions, queued.kind, queued.monitor_id, layer.isRunning(queued)], ["queued", 3, ["stop"], "manual", "m", true]);
  assert.equal(layer.isRunning(layer.readRun({ ...base, status: "generating" }, "m")), true);
  const failed = layer.readRun({ ...base, status: "failed", failure_code: "TIMEOUT", actions: ["retry", "nope"] }, "m");
  assert.deepEqual([failed.failure_code, failed.actions, layer.canRun(failed, "retry"), layer.isRunning(failed)], ["TIMEOUT", ["retry"], true, false]);
  const skipped = layer.readRun({ ...base, status: "skipped", skip_reason: "NO_CREDITS", skipped_count: 4, skipped_from: "2026-12-09T01:00:00Z", skipped_to: "2026-12-10T01:00:00Z" }, "m");
  assert.deepEqual([skipped.skip_reason, skipped.skipped_count, skipped.skipped_from, skipped.skipped_to], ["NO_CREDITS", 4, "2026-12-09T01:00:00Z", "2026-12-10T01:00:00Z"]);
  // Older runs: their own refusal states are skips now.
  assert.deepEqual([layer.readRun({ ...base, status: "no_credits" }, "m").status, layer.readRun({ ...base, status: "no_credits" }, "m").skip_reason], ["skipped", "NO_CREDITS"]);
  const ready = layer.readRun({ ...base, status: "ready", counts: { leads: 1 }, deliveries: [{ channel: "feishu", status: "sent" }, { channel: "email", status: "not_sent", reason: "UNSUBSCRIBED" }, { channel: "email" }] }, "m");
  assert.deepEqual(ready.deliveries, [{ channel: "feishu", status: "sent" }, { channel: "email", status: "not_sent", reason: "UNSUBSCRIBED" }]);
  for (const status of ["ready", "failed", "canceled", "skipped"]) assert.equal(layer.isRunning({ status }), false, status);
  assert.equal(layer.isRunning(null), false);
});

test("run now, stop and retry call the contract's addresses; refusals keep their codes", async () => {
  const layer = loadLayer();
  const calls = recordFetch(() => ({ id: "rpt_9", monitor_id: "rcfg_1", status: "queued", queue_position: 1, actions: ["stop"], created_at: "2026-12-03T01:00:00Z" }));
  const run = await layer.runMonitorNow("rcfg_1");
  assert.deepEqual([run.status, run.queue_position], ["queued", 1]);
  await layer.stopRun("rcfg_1", "rpt_9");
  await layer.retryRun("rcfg_1", "rpt_9");
  assert.deepEqual(calls.map((c) => [c.method, new URL(c.url).pathname]), [
    ["POST", "/api/v1/reports/monitors/rcfg_1/run"],
    ["POST", "/api/v1/reports/monitors/rcfg_1/runs/rpt_9/stop"],
    ["POST", "/api/v1/reports/monitors/rcfg_1/runs/rpt_9/retry"],
  ]);
  assert.equal(layer.RUN_POLL_MS, 10_000);
  const refuse = (status: number, code: string) => {
    globalThis.fetch = (async () => new Response(JSON.stringify({ code: status, msg: code, data: { code } }), { status, headers: { "content-type": "application/json" } })) as typeof fetch;
  };
  for (const [status, code] of [[402, "INSUFFICIENT_CREDITS"], [403, "MONITOR_LIMIT"]] as const) {
    refuse(status, code);
    await assert.rejects(layer.runMonitorNow("rcfg_1"), (error) => layer.limitCode(error) === code);
  }
  refuse(409, "RUN_NOT_RUNNING");
  await assert.rejects(layer.stopRun("rcfg_1", "rpt_9"), (error) => layer.runRefused(error));
  refuse(409, "RUN_NOT_RETRYABLE");
  await assert.rejects(layer.retryRun("rcfg_1", "rpt_9"), (error) => layer.runRefused(error));
  refuse(402, "INSUFFICIENT_CREDITS");
  await assert.rejects(layer.retryRun("rcfg_1", "rpt_9"), (error) => layer.limitCode(error) === "INSUFFICIENT_CREDITS");
});

test("a monitor made from an Ask AI card names the card (offer_message_id); one run's detail has its sections once ready", async () => {
  const layer = loadLayer();
  const row = { id: "rcfg_9", status: "active", actions: [], settings: { question: "q", targets: [{ name: "A" }], frequency: "daily", hour: 9, minute: 30, timezone: "UTC", channels: [] } };
  const calls = recordFetch((url) => (url.includes("/reports/rpt_") ? { id: "rpt_1", status: "ready", counts: {}, content: { leads: { summary: "", items: [] } }, deliveries: [{ channel: "email", status: "not_sent", reason: "NO_NEWS" }], created_at: "2026-12-10T00:00:00Z" } : row));
  await layer.createMonitor({ ...settings, minute: 30 }, { offerMessageId: "msg_7" });
  const body = calls[0].body as { offer_message_id?: string; minute: number; timezone: string };
  assert.deepEqual([body.offer_message_id, body.minute, body.timezone], ["msg_7", 30, "UTC"]);
  await layer.createMonitor(settings);
  assert.equal((calls[1].body as { offer_message_id?: string }).offer_message_id, undefined);
  const detail = await layer.getRun("rcfg_9", "rpt_1");
  assert.ok(detail?.report);
  assert.deepEqual(detail?.deliveries, [{ channel: "email", status: "not_sent", reason: "NO_NEWS" }]);
});

test("demo: a sentence is read into what to watch, what to look out for and where", () => {
  const layer = loadLayer({ demo: true });
  const own = layer.demoPlan("海外有谁在讨论 pagepulse.dev，有没有人在找这类工具的替代品，顺便看看 Pingward", "zh");
  assert.deepEqual([own.targets, own.keywords, own.platforms], [[{ name: "Pagepulse", domain: "pagepulse.dev" }, { name: "Pingward", domain: undefined }], ["找替代品"], ["x", "reddit", "linkedin"]]);
  const rivals = layer.demoPlan("Tell me when Pingward or StatusCake change their pricing on Reddit", "en");
  assert.deepEqual([rivals.targets.map((t) => t.name), rivals.keywords, rivals.platforms], [["Pingward", "StatusCake"], ["pricing"], ["reddit"]]);
  // A sentence that names nobody is about a topic: the topic is what is watched.
  const topic = layer.demoPlan("每周一总结 AI agent 可观测性这个方向的新产品和讨论", "zh");
  assert.deepEqual([topic.targets, topic.keywords], [[{ name: "AI agent 可观测性" }], ["新产品"]]);
  for (const plan of [own, rivals, topic]) {
    assert.ok(plan.targets.length > 0);
    assert.ok(plan.summary.includes(plan.targets[0].name));
  }
});

test("a save sends the targets, and also as the backend's brand and competitors", async () => {
  const layer = loadLayer();
  const row = { id: "rcfg_9", name: "", status: "active", created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z", settings: { question: "q", targets: [{ name: "A" }, { name: "B", domain: "b.com" }], platforms: ["x"], locale: "en", frequency: "daily", hour: 9, timezone: "UTC", channels: [] } };
  const calls = recordFetch(() => row);
  const saved = await layer.createMonitor({ ...settings, targets: [{ name: "A" }, { name: "B", domain: "b.com" }] });
  const body = calls[0].body as { targets: unknown; brand: unknown; competitors: unknown };
  assert.deepEqual([body.targets, body.brand, body.competitors], [[{ name: "A" }, { name: "B", domain: "b.com" }], { name: "A" }, [{ name: "B", domain: "b.com" }]]);
  assert.deepEqual(saved.settings.targets.map((t) => t.name), ["A", "B"]);
});

test("the words the rules ask for, in both languages", () => {
  assert.equal(reportMonitorsZh.creditSkip(3), "点数不够，最近 3 次没有运行，点数够了会自动接着跑。");
  assert.ok(!reportMonitorsZh.creditSkip(3).includes("恢复"));
  assert.ok(reportMonitorsZh.removeConfirm("x").includes("历史记录也会一起删掉"));
  assert.ok(reportMonitorsEn.removeConfirm("x").includes("history is deleted"));
  assert.equal(reportMonitorsZh.issue.NOT_CONNECTED("飞书"), "飞书未连接，结果不会推送到飞书。");
  assert.ok(reportMonitorsZh.issue.UNSUBSCRIBED("邮件").startsWith("邮件未订阅"));
  // E9: email's state is 已订阅 / 未订阅, never 已退订.
  assert.equal(reportMonitorsZh.issueState.UNSUBSCRIBED, "未订阅");
  assert.equal(reportMonitorsEn.issueState.UNSUBSCRIBED, "not subscribed");
  assert.equal(reportMonitorsZh.noChannelDelivers, "现在没有可用的推送渠道，结果只在网页上看。");
  for (const words of [reportMonitorsEn, reportMonitorsZh]) {
    for (const code of ["NO_CREDITS", "PREVIOUS_RUNNING", "OVER_PLAN"]) assert.ok(words.skip[code], code);
    for (const code of ["TIMEOUT", "INTERRUPTED", "PROVIDER_ERROR"]) assert.ok(words.failure[code], code);
    for (const code of ["NO_NEWS", "NOT_CONNECTED", "UNSUBSCRIBED", "SEND_FAILED"]) assert.ok(words.push.reasons[code], code);
  }
});

test("schedules in a few words, in both languages", () => {
  // The page's describeSchedule is a client component's export; the words it uses are checked here.
  assert.equal(reportMonitorsZh.schedule.daily(9), "每天 09:00");
  assert.equal(reportMonitorsZh.schedule.daily(9, 30), "每天 09:30");
  assert.equal(reportMonitorsZh.schedule.weekly("周一", 10), "每周一 10:00");
  assert.equal(reportMonitorsEn.schedule.weekly("Mon", 7, 5), "Every Mon 07:05");
  assert.equal(reportMonitorsZh.schedule.hourly(6), "每 6 小时");
  assert.equal(reportMonitorsEn.schedule.weekly("Mon, Wed", 10), "Every Mon, Wed 10:00");
  assert.equal(reportMonitorsEn.schedule.hourly(1), "Every hour");
});

test("a schedule in another zone than the browser's says which zone; the same zone says nothing", () => {
  const { describeSchedule } = require("../components/report-monitors/schedule") as typeof import("../components/report-monitors/schedule");
  const ny = { frequency: "weekly" as const, weekdays: [2], hour: 8, minute: 30, timezone: "America/New_York" };
  // A monitor made in a Feishu group runs in the account's zone, which may not be this browser's.
  assert.equal(describeSchedule(ny, reportMonitorsZh.schedule, "Asia/Shanghai"), "每周二 08:30（America/New_York）");
  assert.equal(describeSchedule(ny, reportMonitorsEn.schedule, "Asia/Shanghai"), "Every Tue 08:30 (America/New_York)");
  assert.equal(describeSchedule({ frequency: "daily", hour: 9, minute: 0, timezone: "Asia/Shanghai" }, reportMonitorsZh.schedule, "Europe/Paris"), "每天 09:00（Asia/Shanghai）");
  // Same zone: no suffix.
  assert.equal(describeSchedule(ny, reportMonitorsZh.schedule, "America/New_York"), "每周二 08:30");
  // Another name for the same zone: no suffix.
  assert.equal(describeSchedule({ frequency: "daily", hour: 9, timezone: "Asia/Calcutta" }, reportMonitorsZh.schedule, "Asia/Kolkata"), "每天 09:00");
  // Every few hours does not depend on the zone.
  assert.equal(describeSchedule({ frequency: "hourly", every_hours: 6, timezone: "America/New_York" }, reportMonitorsZh.schedule, "Asia/Shanghai"), "每 6 小时");
  // Without the browser's zone (cards in Ask AI, notices): as before.
  assert.equal(describeSchedule(ny, reportMonitorsZh.schedule), "每周二 08:30");
});

test("waiting for runs: a failed read keeps waiting, a finished run reads the page again, a failed re-read tries again", async () => {
  const layer = loadLayer();
  let refreshes = 0;
  const refresh = (ok: boolean) => async () => (refreshes++, ok);
  const status = (s: string) => async () => ({ status: s });
  const fail = async () => { throw new Error("500"); };

  assert.deepEqual(await layer.checkRuns(["r1"], status("generating"), refresh(true)), { outcome: "running", stale: false });
  assert.equal(refreshes, 0);
  // Every read failed: nothing changes, the next read tries again.
  assert.deepEqual(await layer.checkRuns(["r1"], fail, refresh(true)), { outcome: "missed", stale: false });
  assert.equal(refreshes, 0);
  // One of two reads failed and the other is still going: still running.
  assert.deepEqual(await layer.checkRuns(["r1", "r2"], (id) => (id === "r1" ? fail() : status("generating")()), refresh(true)), { outcome: "running", stale: false });
  // Done (ready, failed, or gone): the page is read again.
  for (const read of [status("ready"), status("failed"), async () => null]) {
    assert.deepEqual(await layer.checkRuns(["r1"], read, refresh(true)), { outcome: "done", stale: false });
  }
  assert.equal(refreshes, 3);
  // Reading the page again failed: stale, and the next read only reads the page again.
  assert.deepEqual(await layer.checkRuns(["r1"], status("ready"), refresh(false)), { outcome: "missed", stale: true });
  let reads = 0;
  assert.deepEqual(await layer.checkRuns([], async () => (reads++, null), refresh(true), true), { outcome: "done", stale: false });
  assert.equal(reads, 0);

  // Failed reads in a row; one that works starts again. The page says so after POLL_MISS_LIMIT.
  let misses = 0;
  for (const outcome of ["missed", "missed", "running", "missed"] as const) misses = layer.countMisses(misses, outcome);
  assert.equal(misses, 1);
  for (let i = 0; i < 4; i++) misses = layer.countMisses(misses, "missed");
  assert.equal(misses >= layer.POLL_MISS_LIMIT, true);
  assert.equal(layer.POLL_MISS_LIMIT, 5);
  assert.equal(layer.countMisses(misses, "done"), 0);
});

test("a run whose items have no post behind them opens (a Google Trends reading: no author, excerpt or link)", async () => {
  const layer = loadLayer();
  // The shape of rpt_1913b1784dd7972f4e155210 on the local backend, which crashed the run's page.
  const raw = {
    id: "rpt_1", monitor_id: "m", kind: "manual", status: "ready", actions: [], deliveries: [{ channel: "email", status: "sent" }],
    counts: { trends: 1 }, created_at: "2026-12-10T08:46:08Z",
    content: {
      sentiment: { summary: "", items: [] }, competitors: { summary: "", items: [] }, launches: { summary: "", items: [] },
      trends: { summary: "Sketch 89", items: [{ id: "itm_1", platform: "google", url: "", summary: "平均值", topic: "搜索热度对比", angle: "可以发起讨论" }] },
      leads: { summary: "", items: null }, actions: { items: [] },
    },
  };
  recordFetch(() => raw);
  const detail = await layer.getRun("m", "rpt_1");
  const item = detail?.report?.content.trends.items[0] as unknown as Record<string, unknown>;
  assert.deepEqual([item.excerpt, item.author, item.url, item.topic, item.platform], ["", "", "", "搜索热度对比", "google"]);
  assert.deepEqual(detail?.report?.content.leads.items, []);
  // A section the backend left out is there, empty.
  assert.deepEqual(layer.readContent({}).actions, { summary: "", items: [] });
  assert.deepEqual(layer.readContent({ actions: { items: [{ title: "t", urls: "https://x.test" }] } }).actions.items[0].urls, undefined);
});

test("tags say the state only; the reason is a few words for hover and the run's page (owner, 2026-12-10)", () => {
  assert.equal(reportMonitorsZh.status.paused, "已暂停");
  assert.deepEqual([reportMonitorsZh.push.state.sent, reportMonitorsZh.push.state.not_sent, reportMonitorsZh.push.state.failed], ["已推送", "未推送", "推送失败"]);
  assert.equal(reportMonitorsZh.issueState.NOT_CONNECTED, "未连接");
  assert.equal(reportMonitorsZh.push.reasons.NOT_SENT("飞书"), "飞书未推送");
  // Plain written wording (owner, 2026-12-10).
  assert.equal(reportMonitorsZh.push.noNews, "没有新内容，未推送");
  assert.equal(reportMonitorsZh.push.reasons.NOT_CONNECTED("飞书"), "飞书未连接，未推送");
  assert.equal(reportMonitorsZh.push.reasons.UNSUBSCRIBED("邮件"), "邮件未订阅，未推送");
  assert.equal(reportMonitorsZh.push.reasons.SEND_FAILED("飞书"), "飞书推送失败");
  // A problem on our side is one sentence; what the reader can fix is named.
  for (const code of ["TIMEOUT", "QUEUE_TIMEOUT", "INTERRUPTED", "PROVIDER_ERROR", "MODEL_UNAVAILABLE", "other"]) {
    assert.equal(reportMonitorsZh.failure[code], "出错了，请稍后再试。", code);
    assert.equal(reportMonitorsZh.failureShort[code], "出错了，请稍后再试", code);
    assert.equal(reportMonitorsEn.failure[code], "Something went wrong. Please try again later.", code);
  }
  assert.notEqual(reportMonitorsZh.failureShort.INSUFFICIENT_CREDITS, "出错了，请稍后再试");
  assert.ok(!reportMonitorsZh.failureShort.PROVIDER_ERROR.includes("扣点"));
  // The history line does not say the state twice.
  assert.ok(!reportMonitorsZh.canceledText.startsWith("已停止"));
  for (const words of [reportMonitorsZh, reportMonitorsEn]) {
    for (const code of ["NO_CREDITS", "PREVIOUS_RUNNING", "OVER_PLAN"]) assert.ok(words.skipShort[code] && !words.skipShort[code].includes("跳过"), code);
    for (const code of ["TIMEOUT", "INTERRUPTED", "PROVIDER_ERROR"]) assert.ok(words.failureShort[code] && !words.failureShort[code].includes("扣点"), code);
  }
});
