import assert from "node:assert/strict";
import { test } from "node:test";
import { formatDate } from "../lib/format";

// Batch 12-23 B: the billing page's dates ("试用到 …") read in the reader's own time zone, the one the
// browser runs in, on every page (the first page back from Stripe included). The UTC time seen in the
// retest came from the test browser: its Playwright timezoneId was dropped by Stripe's redirect back
// on a machine whose clock is UTC. formatDate must never pin a zone of its own.
test("account dates follow the runtime's time zone, not UTC", () => {
  const saved = process.env.TZ;
  try {
    process.env.TZ = "Asia/Shanghai";
    assert.match(formatDate("2026-12-26T06:03:00Z", "zh-CN"), /14:03/);
    process.env.TZ = "America/New_York";
    assert.match(formatDate("2026-12-26T06:03:00Z", "en-US"), /1:03\sAM/);
    process.env.TZ = "UTC";
    assert.match(formatDate("2026-12-26T06:03:00Z", "zh-CN"), /06:03/);
  } finally {
    if (saved === undefined) delete process.env.TZ; else process.env.TZ = saved;
  }
});
