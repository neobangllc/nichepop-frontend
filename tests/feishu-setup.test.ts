import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { channelsEn, channelsZh } from "../lib/i18n/channels";
import { FEISHU_DEMO_EXAMPLES, demoScenario } from "../lib/data/feishu-setup";

// Connecting Feishu (backend #193): the setup check's answers, the guide's content, and the words for each check.

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

type Layer = {
  api: typeof import("../lib/api");
  channels: typeof import("../lib/api/channels");
  checks: typeof import("../lib/feishu-checks");
};

function loadLayer(): Layer {
  process.env.NEXT_PUBLIC_API_BASE_URL = "https://api.example.com/api/v1";
  delete process.env.NEXT_PUBLIC_DEMO_MODE;
  for (const mod of ["../lib/env", "../lib/api", "../lib/auth", "../lib/demo", "../lib/api/client", "../lib/api/channels", "../lib/feishu-checks"]) {
    delete require.cache[require.resolve(mod)];
  }
  return { api: require("../lib/api"), channels: require("../lib/api/channels"), checks: require("../lib/feishu-checks") };
}

function respond(handler: (url: string, init?: RequestInit) => { status?: number; body: unknown }) {
  const calls: { url: string; method: string; body?: string }[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), method: init?.method ?? "GET", body: init?.body as string | undefined });
    const { status = 200, body } = handler(String(input), init);
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return calls;
}

const ok = (data: unknown) => ({ body: { code: 200, msg: "ok", data } });

test("saving answers the binding, every check and the groups at once: no second request for the groups", async () => {
  const { channels } = loadLayer();
  const checks = FEISHU_DEMO_EXAMPLES.ready.checks;
  const calls = respond(() => ok({ binding: { bound: true, app_id: "cli_1", state: "pending", connected: true }, chats: [{ chat_id: "oc_1", name: "增长群" }], checks, ready: true }));
  const result = await channels.saveFeishuApp("cli_1", "secret-1");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, "PUT");
  assert.match(calls[0].url, /\/feishu\/binding$/);
  assert.deepEqual(JSON.parse(calls[0].body ?? "{}"), { app_id: "cli_1", app_secret: "secret-1" });
  assert.equal(result.ready, true);
  assert.equal(result.binding.connected, true);
  assert.deepEqual(result.chats, [{ chat_id: "oc_1", name: "增长群" }]);
  assert.deepEqual(result.checks.map((c) => c.id), ["credentials", "bot", "scopes", "published", "connection", "events", "callbacks", "chats"]);
});

test("checking again posts without the secret and answers the same way; null lists become empty", async () => {
  const { channels } = loadLayer();
  const calls = respond(() => ok({ binding: { bound: true, app_id: "cli_1", state: "pending" }, chats: null, checks: FEISHU_DEMO_EXAMPLES.no_chats.checks, ready: false }));
  const result = await channels.recheckFeishu();
  assert.equal(calls[0].method, "POST");
  assert.match(calls[0].url, /\/feishu\/binding\/check$/);
  assert.equal(calls[0].body, undefined);
  assert.deepEqual(result.chats, []);
  assert.equal(result.ready, false);
});

test("a backend from before the check (no checks, no ready) still shows its groups", async () => {
  const { channels } = loadLayer();
  respond(() => ok({ binding: { bound: true, app_id: "cli_1", state: "pending" }, chats: [{ chat_id: "oc_1", name: "A" }] }));
  const result = await channels.saveFeishuApp("cli_1", "secret-1");
  assert.deepEqual(result.checks, []);
  assert.equal(result.ready, true);
});

test("a backend without the check route: checking again lists the groups as before", async () => {
  const { channels } = loadLayer();
  respond((url, init) => {
    if (url.endsWith("/feishu/binding/check")) return { status: 404, body: { code: 404, msg: "not found", data: null } };
    if (url.endsWith("/feishu/chats")) return ok({ chats: [{ chat_id: "oc_1", name: "A" }] });
    if (url.endsWith("/feishu/binding") && (init?.method ?? "GET") === "GET") return ok({ bound: true, app_id: "cli_1", state: "pending" });
    throw new Error(`unexpected ${url}`);
  });
  const result = await channels.recheckFeishu();
  assert.equal(result.ready, true);
  assert.deepEqual(result.chats, [{ chat_id: "oc_1", name: "A" }]);
  // NOT_BOUND is a 404 with NichePop's code: it stays an error.
  respond(() => ({ status: 404, body: { code: 404, msg: "x", data: { code: "NOT_BOUND" } } }));
  assert.equal(channels.feishuErrorCode(await channels.recheckFeishu().catch((e: unknown) => e)), "NOT_BOUND");
});

test("a check found the saved secret wrong: the console fix is in the credentials page, an admin fix is not on the Open Platform", () => {
  const { checks } = loadLayer();
  const words = channelsZh.feishu.check.words;
  assert.equal(checks.describeCheck({ id: "published", status: "fail", reason: "pending_approval" }, words, { chatCount: 0 }).console, false);
  assert.equal(checks.describeCheck({ id: "published", status: "fail", reason: "app_disabled" }, words, { chatCount: 0 }).console, false);
  assert.equal(checks.describeCheck({ id: "published", status: "fail", reason: "not_published" }, words, { chatCount: 0 }).console, true);
  assert.equal(checks.describeCheck({ id: "credentials", status: "fail", reason: "bad_credentials" }, words, { chatCount: 0 }).step, checks.FEISHU_STEP.credentials);
});

test("wrong credentials: nothing saved, the credentials check comes with the refusal", async () => {
  const { channels, api } = loadLayer();
  respond(() => ({ status: 400, body: { code: 400, msg: "bad", data: { code: "BAD_CREDENTIALS", checks: [{ id: "credentials", status: "fail", reason: "bad_credentials", feishu_code: 10015 }] } } }));
  const error = await channels.saveFeishuApp("cli_1", "wrong").catch((e: unknown) => e);
  assert.ok(error instanceof api.ApiError);
  assert.equal(channels.feishuErrorCode(error), "BAD_CREDENTIALS");
  assert.deepEqual(channels.refusedChecks(error), [{ id: "credentials", status: "fail", reason: "bad_credentials", feishu_code: 10015 }]);
  assert.deepEqual(channels.refusedChecks(new Error("x")), []);
});

test("the guide's permission JSON comes from the backend as is, asked once, and again after a failure", async () => {
  const { channels } = loadLayer();
  let fail = true;
  const text = '{\n  "scopes": {\n    "tenant": ["im:chat:readonly"],\n    "user": []\n  }\n}';
  const calls = respond(() => (fail ? { status: 500, body: { code: 500, msg: "boom", data: null } } : ok({ scopes_import: text, permissions: [{ scope: "im:chat:readonly", name: "获取群组信息", optional: false, why: "w" }], events: null, callbacks: [] })));
  await assert.rejects(channels.getFeishuSetupGuide());
  fail = false;
  const guide = await channels.getFeishuSetupGuide();
  assert.equal(guide.scopes_import, text);
  assert.deepEqual(guide.events, []);
  await channels.getFeishuSetupGuide();
  assert.equal(calls.length, 2);
  assert.match(calls[1].url, /\/feishu\/setup$/);
});

test("Feishu's refusals: the new codes are known, and FEISHU_ERROR's reason names the step", () => {
  const { channels, checks, api } = loadLayer();
  const refusal = (status: number, data: unknown) => new api.ApiError("x", status, status, data);
  assert.equal(channels.feishuErrorCode(refusal(502, { code: "FEISHU_UNAVAILABLE" })), "FEISHU_UNAVAILABLE");
  assert.equal(channels.feishuErrorCode(refusal(400, { code: "SECRET_UNREADABLE" })), "SECRET_UNREADABLE");
  const words = channelsZh.feishu;
  assert.equal(checks.feishuErrorMessage(refusal(502, { code: "FEISHU_UNAVAILABLE" }), words, "save"), words.errors.FEISHU_UNAVAILABLE);
  assert.equal(checks.feishuErrorMessage(refusal(502, { code: "FEISHU_UNAVAILABLE" }), words, "check"), words.errors.unavailableRecheck);
  assert.equal(checks.feishuErrorMessage(refusal(502, { code: "FEISHU_ERROR", feishu_code: 212100, reason: "not_published" }), words, "other"), words.errorReasons.not_published);
  assert.equal(checks.feishuErrorMessage(refusal(502, { code: "FEISHU_ERROR", feishu_code: 1 }), words, "other"), words.errors.FEISHU_ERROR);
  assert.equal(checks.feishuErrorMessage(refusal(504, null), words, "check"), words.errors.slow);
  // No "check again" button outside the check: the other actions say "try again".
  assert.equal(checks.feishuErrorMessage(refusal(502, { code: "FEISHU_UNAVAILABLE" }), words, "other"), words.errors.unavailableOther);
  // Saving asks Feishu only for a token: a refusal without a step is not about permissions.
  assert.equal(checks.feishuErrorMessage(refusal(502, { code: "FEISHU_ERROR", feishu_code: 99991400 }), words, "save"), words.errors.feishuErrorSave);
  assert.equal(checks.feishuErrorMessage(refusal(429, null), words, "check"), words.errors.tooMany);
  // Not Feishu's answer (offline, signed out): the page's general notice.
  assert.equal(checks.feishuErrorMessage(new TypeError("Failed to fetch"), words, "save"), null);
  assert.equal(checks.feishuErrorMessage(refusal(401, null), words, "save"), null);
});

// Every row of the backend PR's table (#199 「每项检查显示什么」).
const TABLE: [string, string, string?][] = [
  ["credentials", "ok"], ["credentials", "fail", "bad_credentials"], ["credentials", "unknown", "unavailable"], ["credentials", "unknown", "feishu_error"],
  ["bot", "ok"], ["bot", "fail", "not_enabled"], ["bot", "skipped", "needs_published"], ["bot", "unknown", "cannot_check"], ["bot", "unknown", "feishu_error"], ["bot", "unknown", "unavailable"],
  ["scopes", "ok"], ["scopes", "fail", "missing"], ["scopes", "fail", "not_granted"], ["scopes", "warn", "optional_missing"], ["scopes", "skipped", "needs_published"], ["scopes", "unknown", "feishu_error"], ["scopes", "unknown", "unavailable"],
  ["published", "ok"], ["published", "fail", "not_published"], ["published", "fail", "pending_approval"], ["published", "warn", "pending_approval"], ["published", "fail", "app_disabled"], ["published", "unknown", "cannot_check"], ["published", "unknown", "feishu_error"],
  ["connection", "ok"], ["connection", "fail", "error"], ["connection", "unknown", "connecting"], ["connection", "skipped", "needs_credentials"],
  ["events", "manual", "cannot_check"], ["callbacks", "manual", "cannot_check"],
  ["chats", "ok"], ["chats", "fail", "no_chats"], ["chats", "fail", "missing"], ["chats", "skipped", "needs_published"], ["chats", "skipped", "needs_bot"], ["chats", "skipped", "needs_credentials"], ["chats", "unknown", "feishu_error"],
];

test("every check of the backend's table has its own sentence, in both languages", () => {
  const { checks } = loadLayer();
  for (const words of [channelsEn.feishu.check.words, channelsZh.feishu.check.words]) {
    for (const [id, status, reason] of TABLE) {
      const view = checks.describeCheck({ id, status, reason, missing_scopes: ["im:chat:readonly"], feishu_code: 99991672 }, words, { chatCount: 3 });
      assert.notEqual(view.text, words.fallback[status], `${id}:${status}:${reason} falls back`);
      // Feishu's own codes never reach the page (backend #190).
      assert.doesNotMatch(view.text, /99991672/, `${id}:${status}:${reason} shows Feishu's code`);
      assert.doesNotMatch(view.text, /\{\w+\}/, `${id}:${status}:${reason} leaves a placeholder`);
      assert.equal(view.title, words.titles[id]);
    }
  }
  assert.deepEqual(Object.keys(channelsZh.feishu.check.words.texts).sort(), Object.keys(channelsEn.feishu.check.words.texts).sort());
});

test("a check fills in what is missing, and says where to fix it", () => {
  const { checks } = loadLayer();
  const words = channelsZh.feishu.check.words;
  const scopes = checks.describeCheck({ id: "scopes", status: "fail", reason: "missing", missing_scopes: ["im:chat:readonly", "cardkit:card:write"] }, words, { chatCount: 0 });
  assert.match(scopes.text, /im:chat:readonly, cardkit:card:write/);
  assert.equal(scopes.step, checks.FEISHU_STEP.scopes);
  assert.equal(scopes.console, true);
  // The connection's own error from Feishu is not shown: the sentence says what to do.
  const connection = checks.describeCheck({ id: "connection", status: "fail", reason: "error" }, words, { chatCount: 0 });
  assert.match(connection.text, /先发布一次版本再检查/);
  const noChats = checks.describeCheck({ id: "chats", status: "fail", reason: "no_chats" }, words, { chatCount: 0 });
  assert.match(noChats.text, /把机器人拉进一个群，然后点「重新检查」/);
  assert.equal(noChats.step, checks.FEISHU_STEP.group);
  assert.equal(checks.describeCheck({ id: "chats", status: "ok" }, words, { chatCount: 3 }).text, "机器人在 3 个群里，在下面选一个。");
  const published = checks.describeCheck({ id: "published", status: "fail", reason: "not_published", feishu_code: 212100 }, words, { chatCount: 0 });
  assert.doesNotMatch(JSON.stringify(published), /212100/);
  assert.match(published.text, /被停用/);
});

test("what cannot be checked says so: never shown as passed", () => {
  const { checks } = loadLayer();
  const words = channelsZh.feishu.check.words;
  const events = checks.describeCheck({ id: "events", status: "manual", reason: "cannot_check" }, words, { chatCount: 0 });
  assert.equal(events.label, "请自己确认");
  assert.notEqual(events.label, words.statuses.ok);
  // Whether the bot is on or the app published, when Feishu cannot tell (#199 review): the reader confirms.
  for (const id of ["bot", "published"]) {
    const view = checks.describeCheck({ id, status: "unknown", reason: "cannot_check" }, words, { chatCount: 0 });
    assert.equal(view.status, "manual");
    assert.equal(view.label, "请自己确认");
    assert.equal(view.console, true);
  }
  const unsure = [{ id: "bot", status: "unknown", reason: "cannot_check" }, { id: "published", status: "unknown", reason: "cannot_check" }, { id: "chats", status: "unknown", reason: "feishu_error" }];
  assert.equal(unsure.length, 3);
  // A new reason or status from a later backend: a sentence by status, no error.
  assert.equal(checks.describeCheck({ id: "bot", status: "fail", reason: "something_new" }, words, { chatCount: 0 }).text, words.fallback.fail);
  const strange = checks.describeCheck({ id: "brand_new", status: "odd" }, words, { chatCount: 0 });
  assert.equal(strange.status, "unknown");
  assert.equal(strange.title, words.otherTitle);
});

test("screen 2's steps from an older backend's checks: the events are never done from the checks alone", () => {
  const { channels } = loadLayer();
  const saved = { bound: true, app_id: "cli_x", state: "pending", status: "choose_chat" };
  const steps = (stage: keyof typeof FEISHU_DEMO_EXAMPLES) => channels.stepsFromChecks(FEISHU_DEMO_EXAMPLES[stage].checks, saved);
  assert.deepEqual(steps("unpublished").map((s) => [s.id, s.status, s.reason]), [["events", "todo", "not_received"], ["publish", "todo", "not_published"], ["group", "todo", "cannot_check"]]);
  assert.deepEqual(steps("missing_scopes")[1], { id: "publish", status: "problem", reason: "missing_scopes", missing_scopes: ["im:chat:readonly"] });
  assert.deepEqual(steps("missing_scopes")[2].reason, "missing_scopes");
  assert.deepEqual(steps("no_chats").map((s) => s.status), ["todo", "done", "todo"]);
  // Published and in a group: still not the events (task #62: no "published, so the events are set").
  assert.deepEqual(steps("ready").map((s) => s.status), ["todo", "done", "done"]);
  // Published, but NichePop could not connect: the events cannot be saved in Feishu.
  const offline = [...FEISHU_DEMO_EXAMPLES.ready.checks.filter((c) => c.id !== "connection"), { id: "connection", status: "fail", reason: "error" }];
  assert.deepEqual(channels.stepsFromChecks(offline, saved)[0], { id: "events", status: "problem", reason: "connection_failed" });
  // The @ came from the group, or a group was chosen before task #62: done.
  assert.equal(channels.stepsFromChecks([], { ...saved, state: "active", status: "ok", events: { status: "ok" } })[0].status, "done");
  assert.equal(channels.stepsFromChecks([], { ...saved, state: "active", status: "ok" })[0].status, "done");
  // No message yet is never a problem (batch 12-18 rule 5): an older backend's no_message is still to do.
  assert.deepEqual(channels.stepsFromChecks([], { ...saved, state: "active", status: "awaiting_message", events: { status: "no_message" } })[0], { id: "events", status: "todo", reason: "not_received" });
  const given = channels.toSetupResult({ binding: saved, checks: [], ready: false, stage: "steps", steps: [{ id: "events", status: "problem", reason: "no_message" }] });
  assert.deepEqual(given.steps[0], { id: "events", status: "todo", reason: "not_received" });
});

test("the backend's stage, steps and remaining come through; an older backend's are told from its checks", () => {
  const { channels } = loadLayer();
  const binding = { bound: true, app_id: "cli_x", state: "pending", status: "choose_chat" };
  const given = channels.toSetupResult({ binding, checks: FEISHU_DEMO_EXAMPLES.unpublished.checks, ready: false, stage: "steps", steps: [{ id: "group", status: "done" }, { id: "events", status: "problem", reason: "connection_failed" }, { id: "publish", status: "todo", reason: "pending_approval" }], remaining: 2 });
  assert.equal(given.stage, "steps");
  assert.equal(given.remaining, 2);
  // Always events, publish, group, in this order.
  assert.deepEqual(given.steps.map((s) => s.id), ["events", "publish", "group"]);
  assert.equal(given.steps[1].reason, "pending_approval");
  const old = channels.toSetupResult({ binding, checks: FEISHU_DEMO_EXAMPLES.ready.checks, ready: true });
  assert.equal(old.stage, "choose_chat");
  assert.equal(old.remaining, 1);
  assert.equal(channels.toSetupResult({ binding, checks: FEISHU_DEMO_EXAMPLES.no_chats.checks, ready: false }).stage, "steps");
  assert.equal(channels.toSetupResult({ binding, checks: [{ id: "credentials", status: "fail", reason: "bad_credentials" }], ready: false }).stage, "prepare");
});

test("one sentence under a step: red for a problem, muted only when it tells something, none for the normal to-do", () => {
  const { checks } = loadLayer();
  const words = { problems: channelsZh.feishu.stepProblems, notes: channelsZh.feishu.stepNotes, problemOther: channelsZh.feishu.stepProblemOther };
  assert.deepEqual(checks.stepNote({ id: "publish", status: "problem", reason: "missing_scopes", missing_scopes: ["im:chat:readonly"] }, words), { tone: "problem", text: "缺权限 im:chat:readonly：重新导入权限后再发布一次。", permissions: true });
  assert.equal(checks.stepNote({ id: "publish", status: "todo", reason: "pending_approval" }, words).tone, "muted");
  assert.equal(checks.stepNote({ id: "publish", status: "todo", reason: "not_published" }, words).tone, "none");
  assert.equal(checks.stepNote({ id: "events", status: "todo", reason: "not_received" }, words).tone, "none");
  assert.equal(checks.stepNote({ id: "group", status: "problem", reason: "brand_new" }, words).text, channelsZh.feishu.stepProblemOther);
  for (const lang of [channelsEn.feishu, channelsZh.feishu]) {
    for (const key of ["events:connection_failed", "publish:app_disabled", "publish:no_bot", "publish:missing_scopes", "group:missing_scopes"]) assert.ok(lang.stepProblems[key], key);
  }
});

test("the demo's examples follow the backend's rule for ready", () => {
  for (const [name, example] of Object.entries(FEISHU_DEMO_EXAMPLES)) {
    const ready = example.checks.length > 1 && example.checks.every((c) => ["ok", "warn", "manual"].includes(c.status));
    assert.equal(example.ready, ready, name);
  }
  assert.equal(demoScenario("cli_x", "short"), "bad_credentials");
  assert.equal(demoScenario("cli_unpublished", "12345678"), "unpublished");
  assert.equal(demoScenario("cli_timeout", "12345678"), "unavailable");
});

test("Feishu's own codes and errors are only in the diagnostics the reader can copy", () => {
  const { checks } = loadLayer();
  const text = checks.feishuDiagnostics({ appId: "cli_1", connected: false, connectionError: "app not installed in the tenant", checks: FEISHU_DEMO_EXAMPLES.unpublished.checks, at: new Date("2026-12-07T00:00:00Z") });
  assert.match(text, /app_id: cli_1/);
  assert.match(text, /connection_error: app not installed in the tenant/);
  assert.match(text, /published: fail reason=not_published feishu_code=212100/);
  // Every sentence of the page is free of Feishu's words and codes.
  for (const words of [channelsEn.feishu.check.words, channelsZh.feishu.check.words]) {
    for (const sentence of Object.values(words.texts)) assert.doesNotMatch(sentence, /\{error\}|\{code\}/);
  }
});

test("while the bot cannot be told, the groups wait for the earlier steps instead of a second hint", () => {
  const { checks } = loadLayer();
  const shown = checks.presentChecks(FEISHU_DEMO_EXAMPLES.unsure.checks);
  assert.deepEqual(shown.find((c) => c.id === "chats"), { id: "chats", status: "skipped", reason: "needs_bot" });
  assert.equal(checks.describeCheck(shown.find((c) => c.id === "chats")!, channelsZh.feishu.check.words, { chatCount: 0 }).label, "等前面的步骤");
  // Otherwise the checks are shown as the backend gave them.
  assert.equal(checks.presentChecks(FEISHU_DEMO_EXAMPLES.no_chats.checks), FEISHU_DEMO_EXAMPLES.no_chats.checks);
  assert.match(channelsZh.feishu.check.words.texts["published:fail:not_published"], /如果已经发布过，请企业管理员确认应用处于启用状态/);
  assert.match(channelsZh.feishu.errorReasons.not_published, /确认应用处于启用状态/);
});

test("only the connection failed: the groups are not offered yet, and the connection is not put down to publishing", () => {
  const { checks } = loadLayer();
  const words = channelsZh.feishu.check.words;
  const list = FEISHU_DEMO_EXAMPLES.ready.checks.map((c) => (c.id === "connection" ? { id: "connection", status: "fail", reason: "error" } : c));
  const context = checks.checkContext(list, false, 3);
  const chats = checks.describeCheck(list.find((c) => c.id === "chats")!, words, context);
  assert.doesNotMatch(chats.text, /在下面选/);
  assert.match(chats.text, /重新检查通过后就能选群/);
  const connection = checks.describeCheck(list.find((c) => c.id === "connection")!, words, context);
  assert.doesNotMatch(connection.text, /没发布|还没发布/);
  assert.match(connection.text, /复制诊断信息/);
  assert.equal(connection.step, null);
  // Not published yet: the connection still points at publishing.
  const unpublished = FEISHU_DEMO_EXAMPLES.unpublished.checks;
  const before = checks.describeCheck(unpublished.find((c) => c.id === "connection")!, words, checks.checkContext(unpublished, false, 0));
  assert.match(before.text, /还没发布过版本/);
  assert.equal(before.step, checks.FEISHU_STEP.publish);
  // Ready: the groups are right below.
  assert.match(checks.describeCheck({ id: "chats", status: "ok" }, words, checks.checkContext(FEISHU_DEMO_EXAMPLES.ready.checks, true, 3)).text, /在下面选一个/);
  for (const w of [channelsEn.feishu.check.words, channelsZh.feishu.check.words]) {
    assert.ok(w.texts["chats:ok:not_ready"] && w.texts["connection:fail:published"]);
  }
});

test("the label counts the steps left, and the tab's dot has the same tone without the check", () => {
  const { checks } = loadLayer();
  const pending = { bound: true, state: "pending" };
  assert.deepEqual(checks.feishuStatus(pending, { stage: "steps", remaining: 3 }), { tone: "half", label: "unfinished", left: 3 });
  // Picking the group is the last step: once picked it is connected (owner 12-17).
  assert.deepEqual(checks.feishuStatus(pending, { stage: "choose_chat", remaining: 1 }), { tone: "half", label: "unfinished", left: 1 });
  // Not checked yet on this visit: no number.
  assert.deepEqual(checks.feishuStatus(pending), { tone: "half", label: "unfinished" });
  assert.equal(checks.feishuStatus(pending).tone, checks.feishuStatus(pending, { stage: "steps", remaining: 2 }).tone);
  assert.deepEqual(checks.feishuStatus({ bound: true, state: "active" }), { tone: "on", label: "connected" });
  assert.deepEqual(checks.feishuStatus({ bound: false }), { tone: "off", label: "notConnected" });
});

test("GET /feishu/binding carries the last check's screen and steps (task #62): the page and the tab know them before checking again", () => {
  const { channels, checks } = loadLayer();
  const binding = { bound: true, app_id: "cli_x", state: "pending", status: "problem", stage: "steps", steps: [{ id: "publish", status: "todo", reason: "not_published" }], remaining: 3 };
  const guide = channels.bindingGuide(binding);
  assert.equal(guide?.stage, "steps");
  assert.equal(guide?.remaining, 3);
  assert.deepEqual(guide?.steps.map((s) => s.id), ["events", "publish", "group"]);
  // Not published yet is "problem" in the backend's status, but no group is picked: unfinished, not "not working".
  assert.deepEqual(checks.feishuStatus(binding), { tone: "half", label: "unfinished", left: 3 });
  assert.equal(channels.bindingGuide({ bound: false, stage: "prepare" }), null);
  assert.equal(channels.bindingGuide({ bound: true, app_id: "cli_x", state: "pending" }), null);
});

test("a chosen group is connected; the 群里提问 line says whether an @ came, and a real problem is still one (feishu-batch62 §4)", () => {
  const { checks } = loadLayer();
  const connected = { bound: true, state: "active", status: "ok", stage: "connected", remaining: 0 };
  // Just picked: connected, the line asks for an @.
  assert.deepEqual(checks.feishuStatus(connected), { tone: "on", label: "connected" });
  assert.equal(checks.askState({ ...connected, events: { status: "waiting" } }), "pending");
  // The @ came: the line goes.
  assert.equal(checks.askState({ ...connected, events: { status: "ok" } }), null);
  assert.equal(checks.askState(connected), null);
  // No time limit (batch 12-18 rule 5): an older backend's no_message is still waiting.
  assert.equal(checks.askState({ ...connected, events: { status: "no_message" } }), "pending");
  
  // An older backend's awaiting_message: connected, the line pending.
  const old = { bound: true, state: "active", status: "awaiting_message" };
  assert.deepEqual(checks.feishuStatus(old), { tone: "on", label: "connected" });
  assert.equal(checks.askState(old), "pending");
  // A real problem while waiting for the @ shows as one.
  assert.deepEqual(checks.feishuStatus({ ...connected, status: "problem" }), { tone: "bad", label: "problem" });
  // No group yet: no line.
  assert.equal(checks.askState({ bound: true, state: "pending", events: { status: "waiting" } }), null);
  assert.equal(checks.askState(null), null);
  for (const lang of [channelsEn.feishu, channelsZh.feishu]) for (const key of ["publish:not_published", "publish:pending_approval"]) assert.ok(lang.stepProblems[key], key);
  assert.equal(channelsZh.feishu.askLabel + channelsZh.feishu.askPending + " " + channelsZh.feishu.awaitExample, "群里提问：待确认：去群里发一句 @NichePop 你好");
  assert.equal(channelsZh.feishu.askNoReply, "发了没回复？检查事件和回调");
  assert.equal((channelsZh.feishu as Record<string, unknown>).askNoMessage, undefined);
  // The line is the same whatever the time: one form, the console link always there.
  const page = readFileSync(path.join(process.cwd(), "components", "channels", "channels-page.tsx"), "utf8");
  assert.match(page, /function AskLine\(\{ appId \}/);
  assert.doesNotMatch(page, /no_message/);
});

test("integration 2: back on screen 1 before a group is picked because the secret was reset, the form says why", () => {
  const { checks } = loadLayer();
  assert.equal(checks.prepareReason({ stage: "prepare" }, [{ id: "credentials", status: "fail", reason: "bad_credentials" }]), "bad_credentials");
  assert.equal(checks.prepareReason({ stage: "prepare", health: { status: "problem", reason: "bad_credentials" } }, null), "bad_credentials");
  assert.equal(checks.prepareReason({ health: { status: "problem", reason: "secret_unreadable" } }, null), "secret_unreadable");
  assert.equal(checks.prepareReason({ stage: "steps" }, [{ id: "credentials", status: "ok" }]), "");
  const page = readFileSync(path.join(process.cwd(), "components", "channels", "channels-page.tsx"), "utf8");
  assert.match(page, /prepareReason\(b, shown\?\.checks\)/);
});

test("integration 3: a chosen group whose secret was reset keeps its group: entered again in place, even when an older backend says stage prepare", () => {
  const page = readFileSync(path.join(process.cwd(), "components", "channels", "channels-page.tsx"), "utf8");
  assert.match(page, /const reenter = chosenGroup && \(.*guideState\?\.stage === "prepare"\)/);
  // Screen 1 only without a chosen group.
  assert.match(page, /!b\.bound \|\| \(!chosenGroup && credentialsFailed\) \? "prepare"/);
});

test("integration 4 and 5: with a problem no try-it or test card; show the steps again ticks them as they are", () => {
  const { checks } = loadLayer();
  assert.equal(checks.canTryIt({ status: "problem" }), false);
  assert.equal(checks.canTryIt({ status: "ok" }), true);
  assert.equal(checks.canTryIt({ status: "unknown" }), true);
  assert.deepEqual(checks.reviewSteps({ status: "ok" }, [{ id: "publish", status: "todo" }]).map((s) => s.status), ["done", "done", "done"]);
  assert.deepEqual(checks.reviewSteps({ status: "problem" }, [{ id: "group", status: "problem", reason: "bot_not_in_chat" }]).map((s) => s.status), ["todo", "todo", "problem"]);
  const page = readFileSync(path.join(process.cwd(), "components", "channels", "channels-page.tsx"), "utf8");
  assert.match(page, /canTryIt\(b\) && !ask && <FeishuTry \/>/);
  // The 群里提问 line sits under a connected group; there is no separate waiting screen any more.
  assert.match(page, /\{ask && <AskLine appId=\{b\.app_id\} \/>\}/);
  assert.doesNotMatch(page, /screen === "awaiting"/);
  assert.match(page, /stepList\(reviewSteps\(b, guideState\?\.steps\), false, true\)/);
});

test("screen 2's events step: Feishu's two pages, each what to choose and add (batch 12-18 rule 4)", () => {
  const f = channelsZh.feishu;
  assert.equal(f.steps.events.text, "在应用的「事件与回调」页，分两处设置：");
  assert.deepEqual(f.eventsParts.map((p) => p.where + p.text), [
    "「事件配置」：订阅方式选「使用长连接接收事件」并保存，再点「添加事件」，添加「接收消息 v2.0」（im.message.receive_v1）。",
    "「回调配置」：订阅方式选「使用长连接接收回调」并保存，再点「添加回调」，添加「卡片回传交互」（card.action.trigger），不要选名称带「旧」的。",
  ]);
  assert.equal(f.eventsConfirm, "飞书不提供此项检查，选好群后在群里 @机器人 发一句，收到后自动打勾。");
  assert.equal(channelsEn.feishu.eventsParts.length, 2);
  assert.match(channelsEn.feishu.eventsParts[1].text, /old/);
});
