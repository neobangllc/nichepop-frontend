import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { sendsOnEnter } from "../lib/composer-keys";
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
