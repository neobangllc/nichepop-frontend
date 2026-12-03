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

const settings = { name: "", question: "Tell me when Pingward changes its pricing", targets: [{ name: "Pingward" }], keywords: ["pricing"], platforms: ["x" as const], locale: "en" as const, frequency: "hourly" as const, hour: 9, every_hours: 6, timezone: "UTC", channels: ["feishu" as const] };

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

test("the backend's monitor (#152) reads as a sentence, a time and channels; its last report is the latest run", async () => {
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
  assert.deepEqual(monitor.settings, { name: "", question: "Who is asking for a Pingward alternative", targets: [{ name: "PagePulse", domain: undefined }], keywords: [], platforms: ["x"], locale: "zh", frequency: "daily", hour: 9, weekdays: undefined, every_hours: undefined, timezone: "UTC", channels: ["email"] });
  assert.deepEqual(monitor.last_run, { id: "rpt_1", monitor_id: "rcfg_1", status: "ready", created_at: "2026-12-01T01:00:00Z", counts: { leads: 2 }, highlights: undefined });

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
  assert.ok(monitors.some((m) => m.paused && m.paused_reason === "credits"));
  assert.ok(monitors.some((m) => m.settings.channels.includes("feishu")));
  for (const monitor of monitors) {
    const runs = await layer.listRuns(monitor.id);
    assert.ok(runs.length > 0, monitor.id);
    assert.equal(monitor.last_run?.id, runs[0].id);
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

test("demo: a run started by hand is running, then done; asking again while it runs answers the same run", async () => {
  const layer = loadLayer({ demo: true });
  const realNow = Date.now;
  try {
    const { monitors } = await layer.listMonitors("zh");
    const id = monitors[0].id;
    const run = await layer.runMonitorNow(id);
    assert.equal(run.status, "generating");
    assert.ok(layer.isRunning(run));
    assert.deepEqual([run.counts, run.highlights], [{}, []]);
    // Running: first in the history, the monitor's latest, and its page has no sections yet.
    assert.deepEqual([(await layer.listRuns(id))[0].id, (await layer.listRuns(id))[0].status], [run.id, "generating"]);
    // As the backend: `last_run` is the latest finished run, never the one still going.
    const latestBefore = (await layer.listMonitors("zh")).monitors[0].last_run;
    assert.notEqual(latestBefore?.id, run.id);
    assert.equal(latestBefore?.status, "ready");
    assert.equal((await layer.getRun(id, run.id))?.status, "generating");
    // A second click while it runs: the same run, nothing new in the history.
    const again = await layer.runMonitorNow(id);
    assert.equal(again.id, run.id);
    assert.equal((await layer.listRuns(id)).filter((r) => r.status === "generating").length, 1);

    // Its time is up: done, with what it found, everywhere.
    const later = realNow() + layer.DEMO_RUN_MS + 1;
    Date.now = () => later;
    const done = (await layer.listRuns(id))[0];
    assert.deepEqual([done.id, done.status], [run.id, "ready"]);
    assert.ok((done.highlights ?? []).length > 0);
    assert.deepEqual([(await layer.getMonitor(id, "zh"))?.last_run?.id, (await layer.getMonitor(id, "zh"))?.last_run?.status], [run.id, "ready"]);
    assert.equal((await layer.getRun(id, run.id))?.status, "ready");
    // The next click starts a new run.
    assert.notEqual((await layer.runMonitorNow(id)).id, run.id);
  } finally {
    Date.now = realNow;
  }
});

test("run now (backend #157): POST answers the run at once, generating; only generating counts as running", async () => {
  const layer = loadLayer();
  const calls = recordFetch(() => ({ id: "rpt_9", monitor_id: "rcfg_1", date: "", status: "generating", demo: false, created_at: "2026-12-03T01:00:00Z" }));
  const run = await layer.runMonitorNow("rcfg_1");
  assert.deepEqual([calls[0].method, new URL(calls[0].url).pathname], ["POST", "/api/v1/reports/monitors/rcfg_1/run"]);
  assert.deepEqual(run, { id: "rpt_9", monitor_id: "rcfg_1", status: "generating", created_at: "2026-12-03T01:00:00Z", counts: {}, highlights: undefined });
  assert.equal(layer.isRunning(run), true);
  for (const status of ["ready", "failed", "no_credits"]) assert.equal(layer.isRunning({ status }), false, status);
  assert.equal(layer.isRunning(null), false);
  // A running run is not "nothing new".
  assert.equal(layer.foundNothing(run), false);
  assert.equal(layer.RUN_POLL_MS, 10_000);
});

test("run now: a 202 answer is the run, and a refusal is its code", async () => {
  const layer = loadLayer();
  globalThis.fetch = (async () => new Response(JSON.stringify({ code: 200, msg: "ok", data: { id: "rpt_1", status: "generating", created_at: "2026-12-03T01:00:00Z" } }), { status: 202, headers: { "content-type": "application/json" } })) as typeof fetch;
  assert.equal((await layer.runMonitorNow("rcfg_1")).monitor_id, "rcfg_1");
  for (const [status, code] of [[402, "INSUFFICIENT_CREDITS"], [403, "MONITOR_LIMIT"]] as const) {
    globalThis.fetch = (async () => new Response(JSON.stringify({ code: status, msg: code, data: { code } }), { status, headers: { "content-type": "application/json" } })) as typeof fetch;
    await assert.rejects(layer.runMonitorNow("rcfg_1"), (error) => layer.limitCode(error) === code);
  }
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
  const row = { id: "rcfg_9", name: "", paused: false, created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z", settings: { question: "q", targets: [{ name: "A" }, { name: "B", domain: "b.com" }], platforms: ["x"], locale: "en", frequency: "daily", hour: 9, timezone: "UTC", channels: [] } };
  const calls = recordFetch(() => row);
  const saved = await layer.createMonitor({ ...settings, targets: [{ name: "A" }, { name: "B", domain: "b.com" }] });
  const body = calls[0].body as { targets: unknown; brand: unknown; competitors: unknown };
  assert.deepEqual([body.targets, body.brand, body.competitors], [[{ name: "A" }, { name: "B", domain: "b.com" }], { name: "A" }, [{ name: "B", domain: "b.com" }]]);
  assert.deepEqual(saved.settings.targets.map((t) => t.name), ["A", "B"]);
});

test("schedules in a few words, in both languages", () => {
  // The page's describeSchedule is a client component's export; the words it uses are checked here.
  assert.equal(reportMonitorsZh.schedule.daily(9), "每天 09:00");
  assert.equal(reportMonitorsZh.schedule.weekly("周一", 10), "每周一 10:00");
  assert.equal(reportMonitorsZh.schedule.hourly(6), "每 6 小时");
  assert.equal(reportMonitorsEn.schedule.weekly("Mon, Wed", 10), "Every Mon, Wed 10:00");
  assert.equal(reportMonitorsEn.schedule.hourly(1), "Every hour");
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
