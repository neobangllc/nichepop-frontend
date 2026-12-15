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
