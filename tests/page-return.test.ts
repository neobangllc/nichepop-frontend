import assert from "node:assert/strict";
import test from "node:test";
import { createPageReturnRefresh, PAGE_RETURN_STALE_MS } from "../lib/page-return";

test("brief screen switches and initial focus do not refresh account data", () => {
  let now = 0;
  const refresh = createPageReturnRefresh(() => now);
  assert.equal(refresh.shouldRefresh(), false);
  for (const duration of [1, 120, 5_000, PAGE_RETURN_STALE_MS - 1]) {
    refresh.leave();
    now += duration;
    assert.equal(refresh.shouldRefresh(), false, String(duration));
  }
});

test("returning after a minute refreshes once across focus and visibility events", () => {
  let now = 0;
  const refresh = createPageReturnRefresh(() => now);
  refresh.leave();
  now = 20_000;
  refresh.leave();
  now = PAGE_RETURN_STALE_MS;
  assert.equal(refresh.shouldRefresh(), true);
  assert.equal(refresh.shouldRefresh(), false);
  now += PAGE_RETURN_STALE_MS;
  assert.equal(refresh.shouldRefresh(), false, "remaining on the page does not poll");
});

test("each absence is measured separately without accumulating brief switches", () => {
  let now = 0;
  const refresh = createPageReturnRefresh(() => now);
  for (let index = 0; index < 5; index++) {
    refresh.leave();
    now += 30_000;
    assert.equal(refresh.shouldRefresh(), false);
  }
  refresh.leave();
  now += PAGE_RETURN_STALE_MS;
  assert.equal(refresh.shouldRefresh(), true);
  refresh.leave();
  now += 100;
  assert.equal(refresh.shouldRefresh(), false);
});

test("usage is read again on every return, however brief (batch-1217 integration, issue 5)", () => {
  const { USAGE_RETURN_STALE_MS } = require("../lib/page-return") as typeof import("../lib/page-return");
  let now = 0;
  const refresh = createPageReturnRefresh(() => now, USAGE_RETURN_STALE_MS);
  for (const away of [0, 1, 5_000, 59_999]) {
    refresh.leave();
    now += away;
    assert.equal(refresh.shouldRefresh(), true, String(away));
    // Each return once: no second read without leaving again.
    assert.equal(refresh.shouldRefresh(), false);
  }
  // The other resources still wait 60 s.
  const records = createPageReturnRefresh(() => now);
  records.leave();
  now += 5_000;
  assert.equal(records.shouldRefresh(), false);
  // The workspace (the points card, and /usage under it) reads usage on every return; /usage keeps the 60 s only for its records.
  const { readFileSync } = require("node:fs") as typeof import("node:fs");
  const shell = readFileSync(require("node:path").join(process.cwd(), "components", "workspace", "workspace-shell.tsx"), "utf8");
  assert.match(shell, /usePageReturn\(useCallback\(\(\) => void refreshUsage\(\), \[refreshUsage\]\), USAGE_RETURN_STALE_MS\)/);
  const usage = readFileSync(require("node:path").join(process.cwd(), "app", "(workspace)", "usage", "page.tsx"), "utf8");
  assert.match(usage, /usePageReturn\(useCallback\(\(\) => void Promise\.all\(\[revalidate\(\), revalidateGrants\(\)\]\)/);
});
