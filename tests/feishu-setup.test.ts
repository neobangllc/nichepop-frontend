import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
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
  assert.match(connection.text, /先做完到发布（第 5 步）再检查/);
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
  assert.equal(checks.firstProblem(unsure)?.id, "bot");
  assert.equal(checks.toDo(unsure).length, 2);
  // A new reason or status from a later backend: a sentence by status, no error.
  assert.equal(checks.describeCheck({ id: "bot", status: "fail", reason: "something_new" }, words, { chatCount: 0 }).text, words.fallback.fail);
  const strange = checks.describeCheck({ id: "brand_new", status: "odd" }, words, { chatCount: 0 });
  assert.equal(strange.status, "unknown");
  assert.equal(strange.title, words.otherTitle);
});

test("the first thing to fix, and each step's state", () => {
  const { checks } = loadLayer();
  const unpublished = FEISHU_DEMO_EXAMPLES.unpublished.checks;
  assert.equal(checks.firstProblem(unpublished)?.id, "published");
  assert.equal(checks.firstProblem(FEISHU_DEMO_EXAMPLES.ready.checks), null);
  assert.equal(checks.firstProblem([{ id: "bot", status: "unknown" }])?.id, "bot");
  const states = checks.stepStates(unpublished);
  assert.equal(states[checks.FEISHU_STEP.publish], "problem");
  assert.equal(states[checks.FEISHU_STEP.credentials], "done");
  assert.equal(states[checks.FEISHU_STEP.app], "open");
  // Events are the reader's to confirm: never marked done by the check.
  assert.equal(checks.stepStates(FEISHU_DEMO_EXAMPLES.ready.checks)[checks.FEISHU_STEP.events], "open");
  // A missing group permission is fixed where the permissions are.
  assert.equal(checks.stepStates(FEISHU_DEMO_EXAMPLES.missing_scopes.checks)[checks.FEISHU_STEP.scopes], "problem");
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

test("the label and the tab's dot agree: every check passed but no group chosen is one step short", () => {
  const { checks } = loadLayer();
  const pending = { bound: true, state: "pending" };
  assert.deepEqual(checks.feishuStatus(pending, true), { tone: "half", label: "pickGroup" });
  // The tab's dot does not know the check: the same tone.
  assert.equal(checks.feishuStatus(pending, false).tone, checks.feishuStatus(pending, true).tone);
  assert.deepEqual(checks.feishuStatus({ bound: true, state: "active" }, false), { tone: "on", label: "connected" });
  assert.deepEqual(checks.feishuStatus({ bound: false }, false), { tone: "off", label: "notConnected" });
  assert.equal(channelsZh.connectedPickGroup, "还差一步：选一个群");
});
