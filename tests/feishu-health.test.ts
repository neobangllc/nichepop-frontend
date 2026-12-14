import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, test } from "node:test";
import { channelsEn, channelsZh } from "../lib/i18n/channels";
import { reportMonitorsEn, reportMonitorsZh } from "../lib/i18n/report-monitors";
import { readRequestedBy, requestedByLabel } from "../lib/requested-by";
import { summariesFromPage, readChatListCache, writeChatListCache } from "../lib/data/chat-list";
import { messagesFromServer } from "../lib/data/chat";
import { sanitizeConversationForCache } from "../lib/data/workspace-cache";
import { feishuDownFor } from "../lib/monitor-channels";
import type { Message } from "../lib/api/agent";

// Feishu rework (13 rules, 2026-12-10): the connection's health as the backend keeps it, the guide
// with one publish and links to the app's own pages, and "Feishu · name" for what was asked in the group.

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function loadLayer() {
  process.env.NEXT_PUBLIC_API_BASE_URL = "https://api.example.com/api/v1";
  delete process.env.NEXT_PUBLIC_DEMO_MODE;
  for (const mod of ["../lib/env", "../lib/api", "../lib/auth", "../lib/demo", "../lib/api/client", "../lib/api/channels", "../lib/feishu-checks"]) {
    delete require.cache[require.resolve(mod)];
  }
  return { channels: require("../lib/api/channels") as typeof import("../lib/api/channels"), checks: require("../lib/feishu-checks") as typeof import("../lib/feishu-checks") };
}

const REASONS = ["bad_credentials", "secret_unreadable", "app_disabled", "not_published", "pending_approval", "no_bot", "missing_scopes", "connection_failed", "bot_not_in_chat", "chat_dissolved"];

test("the binding's status and health come through as the backend sends them", async () => {
  const { channels } = loadLayer();
  const health = { status: "problem", reason: "bot_not_in_chat", detail: "code=232011", checked_at: "2026-12-10T08:00:00Z" };
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ code: 200, msg: "ok", data: { bound: true, app_id: "cli_a1", state: "active", chat_id: "oc_1", status: "problem", health } }), { status: 200, headers: { "content-type": "application/json" } })) as typeof fetch;
  const binding = await channels.getFeishuBinding();
  assert.equal(binding.status, "problem");
  assert.deepEqual(binding.health, health);
});

test("the label is the backend's state: not connected, a group to pick, connected (unknown too), or a problem", () => {
  const { checks } = loadLayer();
  assert.deepEqual(checks.feishuStatus({ bound: false, status: "unbound" }, false), { tone: "off", label: "notConnected" });
  assert.deepEqual(checks.feishuStatus({ bound: true, state: "pending", status: "choose_chat" }, true), { tone: "half", label: "pickGroup" });
  assert.deepEqual(checks.feishuStatus({ bound: true, state: "active", status: "ok" }, false), { tone: "on", label: "connected" });
  assert.deepEqual(checks.feishuStatus({ bound: true, state: "active", status: "unknown" }, false), { tone: "on", label: "connected" });
  assert.deepEqual(checks.feishuStatus({ bound: true, state: "active", status: "problem" }, false), { tone: "bad", label: "problem" });
  // A backend from before `status`: read from bound and state, as before.
  assert.deepEqual(checks.feishuStatus({ bound: true, state: "active" }, false), { tone: "on", label: "connected" });
  assert.equal(checks.feishuBroken({ bound: true, state: "active", status: "problem" }), true);
  assert.equal(checks.feishuBroken({ bound: true, state: "active", status: "ok" }), false);
  assert.equal(checks.feishuBroken({ bound: true, state: "pending", status: "problem" }), false);
  for (const words of [channelsEn, channelsZh]) assert.ok(words.problem);
});

test("every health reason has its own sentence in both languages, says where to fix it, and never shows Feishu's detail", () => {
  const { checks } = loadLayer();
  for (const words of [channelsEn.feishu.health.reasons, channelsZh.feishu.health.reasons]) {
    for (const reason of REASONS) {
      const view = checks.describeHealth({ reason, missing_scopes: ["im:chat:readonly"] }, words);
      assert.equal(view.reason, reason);
      assert.notEqual(view.text, words.other, `${reason} falls back`);
      assert.doesNotMatch(view.text, /\{\w+\}/);
      assert.doesNotMatch(view.text, /232011/);
    }
  }
  assert.deepEqual(Object.keys(channelsZh.feishu.health.reasons).sort(), Object.keys(channelsEn.feishu.health.reasons).sort());
  const words = channelsZh.feishu.health.reasons;
  assert.equal(checks.describeHealth({ reason: "bad_credentials" }, words).reenter, true);
  assert.equal(checks.describeHealth({ reason: "secret_unreadable" }, words).step, checks.FEISHU_STEP.credentials);
  assert.equal(checks.describeHealth({ reason: "bot_not_in_chat" }, words).step, checks.FEISHU_STEP.group);
  const scopes = checks.describeHealth({ reason: "missing_scopes", missing_scopes: ["im:chat:readonly", "cardkit:card:write"] }, words);
  assert.match(scopes.text, /im:chat:readonly, cardkit:card:write/);
  assert.equal(scopes.step, checks.FEISHU_STEP.scopes);
  assert.equal(scopes.console, true);
  // Approving and enabling are the admin's, in the Admin Console: no step, no Open Platform link.
  assert.deepEqual([checks.describeHealth({ reason: "pending_approval" }, words).step, checks.describeHealth({ reason: "pending_approval" }, words).console], [null, false]);
  // A reason the page does not know yet: the general sentence, never an error.
  const other = checks.describeHealth({ reason: "something_new" }, words);
  assert.equal(other.text, words.other);
  assert.equal(other.step, null);
});

test("an unreadable secret on check again brings the Secret form back", () => {
  const { checks } = loadLayer();
  const { ApiError } = require("../lib/api") as typeof import("../lib/api");
  assert.equal(checks.needsSecretAgain(new ApiError("SECRET_UNREADABLE", 400, 400, { code: "SECRET_UNREADABLE" })), true);
  assert.equal(checks.needsSecretAgain(new ApiError("NOT_BOUND", 404, 404, { code: "NOT_BOUND" })), false);
  assert.equal(checks.needsSecretAgain(new Error("offline")), false);
  assert.match(channelsZh.feishu.errors.SECRET_UNREADABLE, /重新填一次 App Secret/);
});

test("the diagnostics carry the health and Feishu's detail (scrubbed); the page does not", () => {
  const { checks } = loadLayer();
  const text = checks.feishuDiagnostics({ appId: "cli_a1", status: "problem", health: { status: "problem", reason: "chat_dissolved", detail: "feishu_code=232009 https://x.example/?token=abc", checked_at: "2026-12-10T08:00:00Z" }, checks: [] });
  assert.match(text, /status: problem/);
  assert.match(text, /health: problem reason=chat_dissolved checked_at=2026-12-10T08:00:00Z/);
  assert.match(text, /health_detail: feishu_code=232009/);
  assert.doesNotMatch(text, /token=abc/);
});

test("one publish: the App ID is saved before the events, and the version is published after the permissions, the event and the callback", () => {
  const { checks } = loadLayer();
  const s = checks.FEISHU_STEP;
  assert.ok(s.app < s.credentials && s.credentials < s.scopes && s.scopes < s.events && s.events < s.publish && s.publish < s.group && s.group < s.pick);
  for (const words of [channelsEn.feishu, channelsZh.feishu]) {
    assert.equal(words.steps.length, 7);
    assert.equal(words.steps[s.credentials - 1].where, "here");
    // Only one step asks to create and publish a version.
    const publishing = words.steps.filter((step) => step.points.some((p) => /创建版本|Create a version/.test(p)));
    assert.equal(publishing.length, 1);
    assert.equal(words.steps.indexOf(publishing[0]) + 1, s.publish);
    assert.ok(words.oncePublish);
    // Not tried on a real Feishu yet: "usually once", with the way out when step 4 cannot be saved.
    assert.match(words.check.words.texts["callbacks:manual"], /第 5 步|step 5/);
  }
  assert.match(channelsZh.feishu.oncePublish, /通常只需要发布一次.*如果第 4 步保存不了，先发布一次，配好事件和回调后再发布一次/);
  assert.match(channelsEn.feishu.oncePublish, /Usually.*If Feishu will not save step 4, publish a version first/);
  assert.doesNotMatch(channelsZh.feishu.check.words.texts["callbacks:manual"], /加完再发布一个版本/);
  assert.doesNotMatch(channelsEn.feishu.check.words.texts["callbacks:manual"], /Then publish a version again/);
});

test("the app's own console pages: only the confirmed addresses, with a real App ID", () => {
  const { checks } = loadLayer();
  assert.equal(checks.feishuConsoleUrl("cli_a1b2c3", "auth"), "https://open.feishu.cn/app/cli_a1b2c3/auth");
  assert.equal(checks.feishuConsoleUrl("cli_a1b2c3", "baseinfo"), "https://open.feishu.cn/app/cli_a1b2c3/baseinfo");
  assert.equal(checks.feishuConsoleUrl("cli_a1b2c3"), "https://open.feishu.cn/app");
  assert.equal(checks.feishuConsoleUrl("", "auth"), "https://open.feishu.cn/app");
  assert.equal(checks.feishuConsoleUrl("cli_x/../evil", "auth"), "https://open.feishu.cn/app");
});

test("the guide has no screenshot placeholders, and disconnecting no longer promises email", () => {
  const page = readFileSync(path.join(process.cwd(), "components", "channels", "channels-page.tsx"), "utf8");
  assert.doesNotMatch(page, /FIGURES|Figures|figure/);
  for (const words of [channelsEn.feishu, channelsZh.feishu] as Record<string, unknown>[]) {
    assert.equal(words.figure, undefined);
    assert.equal(words.figures, undefined);
  }
  assert.doesNotMatch(channelsZh.feishu.unbindConfirm, /邮件/);
  assert.match(channelsZh.feishu.unbindConfirm, /正在生成的报告照常生成、结果在网页上；之后飞书不再推送/);
  assert.doesNotMatch(channelsEn.feishu.unbindConfirm, /email/i);
  assert.match(channelsZh.feishu.changeGroupNote, /正在生成的报告照常生成、结果在网页上/);
  // "Try it now": a private chat only points back to the group, and the report is confirmed on the card.
  assert.match(channelsZh.feishu.tryNote, /私聊机器人不会回答问题/);
  assert.doesNotMatch(channelsZh.feishu.tryNote, /需要到网页上确认/);
  assert.match(channelsEn.feishu.tryNote, /private chat/);
  assert.ok(channelsEn.feishu.permissionWhy["im:message.p2p_msg:readonly"]);
});

test("who asked from Feishu: 「飞书 · 名字」, the channel alone without a name, nothing from the web", () => {
  assert.deepEqual(readRequestedBy({ channel: "feishu", name: " 张三 " }), { channel: "feishu", name: "张三" });
  assert.deepEqual(readRequestedBy({ channel: "feishu", name: "" }), { channel: "feishu" });
  assert.equal(readRequestedBy(null), undefined);
  assert.equal(readRequestedBy({ channel: "web" }), undefined);
  assert.equal(readRequestedBy({ name: "x" }), undefined);
  assert.equal(requestedByLabel({ channel: "feishu", name: "张三" }, reportMonitorsZh.channelNames), "飞书 · 张三");
  assert.equal(requestedByLabel({ channel: "feishu" }, reportMonitorsZh.channelNames), "飞书");
  assert.equal(requestedByLabel({ channel: "feishu", name: "Ann" }, reportMonitorsEn.channelNames), "Feishu · Ann");
  assert.equal(requestedByLabel(undefined, reportMonitorsZh.channelNames), null);
});

test("the conversation list, the questions and the browser's copies keep who asked", () => {
  const [feishu, web] = summariesFromPage([
    { id: "c1", title: "a", updated_at: "2026-12-10T08:00:00Z", requested_by: { channel: "feishu", name: "张三" } },
    { id: "c2", title: "b", updated_at: "2026-12-10T08:00:00Z", requested_by: null },
  ]);
  assert.deepEqual(feishu.requestedBy, { channel: "feishu", name: "张三" });
  assert.equal("requestedBy" in web, false);
  const store = new Map<string, string>();
  const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
  writeChatListCache(storage, "u1", [feishu, web]);
  assert.deepEqual(readChatListCache(storage, "u1")?.items.map((c) => c.requestedBy), [{ channel: "feishu", name: "张三" }, undefined]);

  const base = { conversation_id: "c1", status: "completed", created_at: "2026-12-10T08:00:00Z" };
  const messages = messagesFromServer([
    { ...base, id: "m1", sequence: 1, role: "user", type: "text", content: "pagepulse.dev 怎么样", payload: { requested_by: { channel: "feishu", name: "李四" } } },
    { ...base, id: "m2", sequence: 2, role: "user", type: "text", content: "再说说", payload: {} },
  ] as Message[]);
  assert.deepEqual(messages[0], { id: "m1", role: "user", text: "pagepulse.dev 怎么样", requestedBy: { channel: "feishu", name: "李四" } });
  assert.equal("requestedBy" in messages[1], false);

  const cached = sanitizeConversationForCache({ id: "c1", messages, updatedAt: 1, requestedBy: { channel: "feishu", name: "张三" } });
  assert.deepEqual(cached?.requestedBy, { channel: "feishu", name: "张三" });
});

test("a monitor that sends to Feishu says Feishu is not connected when the last check found a problem", () => {
  const broken = { bound: true, state: "active", status: "problem" };
  const toFeishu = { settings: { channels: ["feishu"] }, channel_issues: [] };
  assert.equal(feishuDownFor(toFeishu, broken), true);
  assert.equal(feishuDownFor(toFeishu, { ...broken, status: "ok" }), false);
  assert.equal(feishuDownFor({ settings: { channels: ["email"] }, channel_issues: [] }, broken), false);
  // The monitor already says Feishu cannot deliver: not twice.
  assert.equal(feishuDownFor({ settings: { channels: ["feishu"] }, channel_issues: [{ channel: "feishu" }] }, broken), false);
  assert.match(reportMonitorsZh.issue.FEISHU_PROBLEM, /飞书未连接/);
  // Shown as the channel's own tag (owner, 2026-12-10: tags say the state, the sentence is on hover): 「飞书 · 未连接」.
  assert.equal(`${reportMonitorsZh.channelNames.feishu} · ${reportMonitorsZh.issueState.NOT_CONNECTED}`, "飞书 · 未连接");
  assert.equal((reportMonitorsZh.issue as Record<string, unknown>).fixFEISHU_PROBLEM, undefined);
  assert.ok(reportMonitorsEn.issue.FEISHU_PROBLEM);
});

test("group conversations stay in Feishu (backend #255): the copy no longer sends people to Recent", () => {
  for (const words of [channelsEn.feishu, channelsZh.feishu]) {
    const hint = words.askHintConnected("Team");
    assert.doesNotMatch(hint, /Recent|最近/);
    assert.doesNotMatch(words.tryNote, /Feishu · name|飞书 · 名字/);
  }
  assert.match(channelsZh.feishu.askHintConnected("测试群"), /群里的对话只在飞书里；群里生成的报告和建的监控，在报告页、监控页能看到/);
  assert.match(channelsZh.feishu.tryNote, /群里的对话只在飞书里；群里生成的报告和建的监控，在网页的报告页、监控页能看到/);
  assert.match(channelsEn.feishu.askHintConnected("Team"), /stay in Feishu; reports and monitors made there show on the Reports and Monitors pages/);
  assert.match(channelsEn.feishu.tryNote, /stay in Feishu/);
});
