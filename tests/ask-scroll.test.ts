import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { NEAR_BOTTOM, followTarget, isNearBottom, stillPinned } from "../hooks/use-stick-to-bottom";

// While a reply is written the page keeps to the bottom if the reader is there, never moves up by
// itself, and leaves a reader who scrolled up where they are.

test("at the bottom, or near it, counts as at the bottom; scrolled further up does not", () => {
  // Page 5000 high, window 800: the bottom is 4200.
  assert.equal(isNearBottom(4200, 800, 5000), true);
  assert.equal(isNearBottom(4200 - NEAR_BOTTOM, 800, 5000), true);
  assert.equal(isNearBottom(4200 - NEAR_BOTTOM - 1, 800, 5000), false);
  assert.equal(isNearBottom(3600, 800, 5000), false);
  // Shorter than the window: always at the bottom.
  assert.equal(isNearBottom(0, 800, 600), true);
});

test("following goes to the very bottom (the box then covers nothing), and never up", () => {
  // The page grew under the reader: down to its new bottom.
  assert.equal(followTarget(4200, 800, 5350), 4550);
  // Already there: nothing.
  assert.equal(followTarget(4550, 800, 5350), null);
  // The bottom is above where the reader is (the page got shorter, the old scroll-into-view of the
  // last message, which ignored the box under it): never scroll up.
  assert.equal(followTarget(4550, 800, 5000), null);
  // Shorter than the window: nothing to scroll.
  assert.equal(followTarget(0, 800, 600), null);
});

test("only the reader scrolling up stops the following; scrolling back to the bottom starts it again", () => {
  // Window 800. The page's own scroll to the bottom, made just before a big block came in (a card, a
  // question and its reply): the scroll event sees it far from the new bottom, but it went down: still following.
  assert.equal(stillPinned(true, 4200, 4550, 800, 6000), true);
  // The reader scrolls up, even a little: stops, and is not pulled back.
  assert.equal(stillPinned(true, 4200, 4170, 800, 5000), false);
  assert.equal(stillPinned(true, 4200, 3600, 800, 5000), false);
  // The page got shorter and the browser pulled it up to its new bottom: still at the very bottom, still following.
  assert.equal(stillPinned(true, 4200, 4000, 800, 4800), true);
  // Not following, the reader scrolls down but not to the bottom: still not.
  assert.equal(stillPinned(false, 3000, 3500, 800, 5000), false);
  // Back to the bottom, or near it: following again.
  assert.equal(stillPinned(false, 3500, 4200 - NEAR_BOTTOM, 800, 5000), true);
  // No move: as it was.
  assert.equal(stillPinned(false, 4200, 4200, 800, 5000), false);
  assert.equal(stillPinned(true, 4200, 4200, 800, 6000), true);
});

test("page: no scroll-into-view of the last message; it keeps to the bottom with useStickToBottom", () => {
  const page = readFileSync(path.join(process.cwd(), "app/(workspace)/ask/page.tsx"), "utf8");
  // The old follow lined up a marker above the box with the window's bottom: that moved the page up
  // by the box's height and hid the last message behind it, and pulled back a reader who scrolled up.
  assert.doesNotMatch(page, /scrollIntoView/);
  assert.match(page, /const stickToBottom = useStickToBottom\(mainRef\)/);
  assert.match(page, /<main ref=\{mainRef\}/);
  // Sending (signed in, or as a guest) and opening a chat follow again.
  assert.match(page, /role: "user", text: value[^\n]*\n[^\n]*\n\s*stickToBottom\(\)/);
  assert.match(page, /setDraft\([^\n]*""\)\)\n\s*stickToBottom\(\)\n\s*try \{\n\s*await guest\.send/);
  assert.match(page, /stickToBottom\(\)\n\s*\}, \[activeId, stickToBottom\]\)/);
  // Phones: room under the box for the bottom nav, so at the bottom the box covers no message.
  assert.match(page, /<\/form>\n.*\n\s*<div aria-hidden className="h-14 shrink-0 lg:hidden" \/>/);
});
