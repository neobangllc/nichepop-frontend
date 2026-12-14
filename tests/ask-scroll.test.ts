import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { NEAR_BOTTOM, followTarget, isNearBottom } from "../hooks/use-stick-to-bottom";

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

test("page: no scroll-into-view of the last message; it keeps to the bottom with useStickToBottom", () => {
  const page = readFileSync(path.join(process.cwd(), "app/(workspace)/ask/page.tsx"), "utf8");
  // The old follow lined up a marker above the box with the window's bottom: that moved the page up
  // by the box's height and hid the last message behind it, and pulled back a reader who scrolled up.
  assert.doesNotMatch(page, /scrollIntoView/);
  assert.match(page, /const stickToBottom = useStickToBottom\(mainRef\)/);
  assert.match(page, /<main ref=\{mainRef\}/);
  // Sending (signed in, or as a guest) follows again.
  assert.equal(page.match(/stickToBottom\(\)/g)?.length, 3);
});
