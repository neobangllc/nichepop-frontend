import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { GUEST_MAX_QUESTION, MAX_QUESTION, charCount, overLimit, sendsOnEnter } from "../lib/composer-keys";
import { en } from "../lib/i18n/en";
import { zh } from "../lib/i18n/zh";

// The Ask AI box wraps and grows like a mature chat product (owner, 2026-12-15): Enter sends,
// Shift+Enter breaks the line, an input method's Enter picks its word.

test("Enter sends; Shift+Enter, an input method's Enter (isComposing, or Safari's key code 229) and other keys do not", () => {
  assert.equal(sendsOnEnter({ key: "Enter", shiftKey: false }), true);
  assert.equal(sendsOnEnter({ key: "Enter", shiftKey: false, nativeEvent: { isComposing: false, keyCode: 13 } }), true);
  assert.equal(sendsOnEnter({ key: "Enter", shiftKey: true }), false);
  assert.equal(sendsOnEnter({ key: "Enter", shiftKey: false, nativeEvent: { isComposing: true } }), false);
  assert.equal(sendsOnEnter({ key: "Enter", shiftKey: false, isComposing: true }), false);
  assert.equal(sendsOnEnter({ key: "Enter", shiftKey: false, keyCode: 229 }), false);
  assert.equal(sendsOnEnter({ key: "Enter", shiftKey: false, nativeEvent: { keyCode: 229 } }), false);
  assert.equal(sendsOnEnter({ key: "a", shiftKey: false }), false);
});

test("the Ask AI box is one growing textarea (new chat, a chat, a guest's) with the buttons under it; the new report box grows and stops at a max height too; sent text keeps its line breaks", () => {
  const read = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8");
  const page = read("app/(workspace)/ask/page.tsx");
  assert.ok(!/<input\s+value=\{draft\}/.test(page));
  assert.match(page, /<textarea\s+ref=\{composerRef\}\s+rows=\{1\}/);
  assert.match(page, /useAutoGrow\(composerRef, draft\)/);
  assert.match(page, /if \(!sendsOnEnter\(e\)\) return\s*e\.preventDefault\(\)\s*e\.currentTarget\.form\?\.requestSubmit\(\)/);
  assert.match(page, /max-h-\[min\(13\.5rem,30dvh\)\][^"]*resize-none overflow-y-auto/);
  // The bubble of what was sent keeps its line breaks.
  assert.match(page, /function UserBubble[\s\S]*?whitespace-pre-wrap/);
  const dialog = read("components/daily-reports/new-report-dialog.tsx");
  assert.match(dialog, /useAutoGrow\(input, description\)/);
  assert.match(dialog, /if \(sendsOnEnter\(e\)\)/);
  assert.match(dialog, /max-h-\[min\(12rem,30dvh\)\]/);
});

test("a monitor card not built yet carries no 「草稿」 tag; a built one still says 「已建」", () => {
  assert.equal("draft" in zh.ask.monitorOffer, false);
  assert.equal("draft" in en.ask.monitorOffer, false);
  assert.equal(zh.ask.monitorOffer.made, "已建");
  const card = readFileSync(path.join(process.cwd(), "components/chat/monitor-offer-card.tsx"), "utf8");
  assert.ok(!card.includes("t.draft"));
  assert.match(card, /<StateTag>\{t\.made\}<\/StateTag>/);
});

test("a long text is never cut: both boxes count it as the backend does, say it is too long and do not send it", () => {
  assert.equal(charCount("  视😀a  "), 3);
  const read = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8");
  const page = read("app/(workspace)/ask/page.tsx");
  const dialog = read("components/daily-reports/new-report-dialog.tsx");
  // No maxLength left to cut a paste.
  assert.ok(!/maxLength=/.test(dialog));
  assert.ok(!/<textarea[\s\S]*?maxLength=[\s\S]*?\/>/.test(page.slice(page.indexOf("<textarea"), page.indexOf("/>", page.indexOf("<textarea")) + 2)));
  // Over the limit: the line under the box says so, and sending is held back.
  assert.match(page, /const draftTooLong = draftLength > draftLimit/);
  assert.match(page, /\{draftTooLong \? \(\s*\/\/[^\n]*\n\s*<p[^>]*role="alert">\{ta\.tooLong\(draftLimit, draftLength\)\}<\/p>/);
  assert.match(page, /disabled=\{!ready \|\| !draft\.trim\(\) \|\| draftTooLong/);
  assert.match(dialog, /const tooLong = length > DESCRIPTION_MAX/);
  assert.match(dialog, /disabled=\{busy \|\| tooLong\}/);
  assert.equal(zh.ask.tooLong(20000, 20352), "问题太长：最多 20000 字，现在 20352 字，请缩短后再发送。");
  assert.equal(zh.dailyReports.create.errors.long(2000, 2352), "描述太长：最多 2000 字，现在 2352 字，请缩短后再生成。");
  assert.equal(en.dailyReports.create.errors.long(2000, 2352), "Too long: at most 2,000 characters, now 2,352. Shorten it to generate.");
});

test("a guest's question is held to 4000 characters, not UTF-8 bytes (backend #266): 2000 Chinese characters go, 4001 are stopped with a line saying why", () => {
  assert.equal(GUEST_MAX_QUESTION, 4000);
  assert.equal(MAX_QUESTION, 20000);
  assert.equal(overLimit("视".repeat(2000), GUEST_MAX_QUESTION), false); // 6000 bytes, 2000 characters
  assert.equal(overLimit("视".repeat(4000), GUEST_MAX_QUESTION), false);
  assert.equal(overLimit("视".repeat(4001), GUEST_MAX_QUESTION), true);
  assert.equal(overLimit("😀".repeat(4000), GUEST_MAX_QUESTION), false);
  assert.equal(zh.ask.tooLong(GUEST_MAX_QUESTION, 4001), "问题太长：最多 4000 字，现在 4001 字，请缩短后再发送。");
  const page = readFileSync(path.join(process.cwd(), "app/(workspace)/ask/page.tsx"), "utf8");
  assert.ok(!page.includes("TextEncoder"));
  assert.match(page, /if \(overLimit\(question\.content, GUEST_MAX_QUESTION\)\) \{/);
  // The box: a guest's limit is 4000, said under the box and not sent.
  assert.match(page, /const draftLimit = guestMode && mode === "ask" \? GUEST_MAX_QUESTION : MAX_QUESTION/);
});

test("wording the owner approved (2026-12-15): plain words in Chinese and English", async () => {
  const { getDictionary } = await import("../lib/i18n");
  const zhD = getDictionary("zh"), enD = getDictionary("en");
  assert.equal(zhD.ask.welcomeText, "问你的产品、一个竞品或一个赛道。要出报告或定时盯着，点下面的「生成报告」「创建监控」。");
  assert.equal(zhD.ask.reportOffer.subject, "分析谁");
  assert.equal(enD.ask.reportOffer.subject, "Who to analyse");
  assert.equal(zhD.ask.queuedNote, "轮到后自动开始，排队不扣点。");
  assert.equal(zhD.dailyReports.list.intro, "问 AI 和这里生成的报告都在这里。");
  assert.deepEqual([zhD.reportMonitors.plan.targets, zhD.reportMonitors.plan.keywords, zhD.reportMonitors.form.targets, zhD.reportMonitors.form.keywords], ["盯什么", "关键词", "盯什么", "关键词"]);
  assert.deepEqual([enD.reportMonitors.plan.keywords, enD.reportMonitors.form.keywords], ["Keywords", "Keywords"]);
  assert.equal(zhD.reportMonitors.skipShort.PREVIOUS_RUNNING, "上一次还没查完，这次没查");
  assert.equal(zhD.account.loginPage.intro, "你的报告、回答和监控都在这里。");
  assert.equal(enD.account.loginPage.intro, "Your reports, answers and monitors are waiting.");
  assert.match(zhD.account.credits.historyNote, /以及问 AI、报告和监控用掉的点数。$/);
  assert.doesNotMatch(zhD.account.credits.historyNote, /AI 任务/);
  // No internal words left in these places.
  for (const text of [zhD.ask.welcomeText, zhD.ask.queuedNote, zhD.dailyReports.list.intro, JSON.stringify(zhD.reportMonitors.plan), JSON.stringify(zhD.reportMonitors.form)]) {
    assert.doesNotMatch(text, /对象|关注点|两边|跑完|运行前告诉你/);
  }
});

test("monitor history and a run's page: quiet runs say one thing; a skip that says it did not run stands alone; a done run carries no 「完成」 tag", async () => {
  const { quietLine, sayingItAll } = await import("../lib/data/monitor-history");
  const { getDictionary } = await import("../lib/i18n");
  const t = getDictionary("zh").reportMonitors;
  const run = (over: Record<string, unknown>) => ({ id: "r", monitor_id: "m", kind: "scheduled", status: "ready", created_at: "", deliveries: [], actions: [], ...over }) as never;
  const noNews = { channel: "email", status: "not_sent", reason: "NO_NEWS" };
  assert.equal(quietLine([run({ deliveries: [noNews] })], t), "没有新内容，未推送");
  assert.equal(quietLine([run({})], t), "没有新情况");
  assert.equal(quietLine([run({ deliveries: [noNews] }), run({ deliveries: [noNews] }), run({ deliveries: [noNews] })], t), "3 次没有新内容，未推送");
  assert.equal(quietLine([run({ deliveries: [noNews] }), run({})], t), "2 次运行没有新情况");
  // Pushed, or a push that failed, is not a quiet line's business: those runs keep their own card.
  assert.equal(quietLine([run({ deliveries: [{ channel: "email", status: "failed", reason: "SEND_FAILED" }] })], t), "没有新情况");
  assert.equal(sayingItAll(run({ status: "skipped", skip_reason: "PREVIOUS_RUNNING" })), true);
  assert.equal(sayingItAll(run({ status: "skipped", skip_reason: "NO_CREDITS" })), false);
  const page = readFileSync(path.join(process.cwd(), "components/report-monitors/pages.tsx"), "utf8");
  assert.match(page, /\{r\.status !== "ready" && <span className="font-medium text-foreground">\{runLabel\(r, t\)\}<\/span>\}/);
});

test("the mode buttons say what they do (owner, 2026-12-15): 生成报告 / 创建监控; the tag on a sent message stays 报告 / 监控", async () => {
  const { getDictionary } = await import("../lib/i18n");
  const zhD = getDictionary("zh"), enD = getDictionary("en");
  assert.deepEqual(zhD.ask.modeButtons, { report: "生成报告", monitor: "创建监控" });
  assert.deepEqual(enD.ask.modeButtons, { report: "Create report", monitor: "Create monitor" });
  assert.deepEqual([zhD.ask.modes.report, zhD.ask.modes.monitor], ["报告", "监控"]);
  assert.match(zhD.ask.welcomeText, /「生成报告」「创建监控」/);
  assert.match(enD.ask.welcomeText, /Create report or Create monitor/);
  // The monitor card's own button is unchanged.
  assert.equal(zhD.ask.monitorOffer.build, "建监控");
  const page = readFileSync(path.join(process.cwd(), "app/(workspace)/ask/page.tsx"), "utf8");
  assert.match(page, /<Icon className="size-3\.5 max-\[399px\]:hidden" \/>\s*\{ta\.modeButtons\[m\]\}/);
  assert.match(page, /\{ta\.modes\[message\.mode\]\}<\/span>/);
});
