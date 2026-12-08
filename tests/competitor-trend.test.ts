import assert from "node:assert/strict";
import { test } from "node:test";
import { competitorTrend } from "../lib/data/competitor-trend";
import { getDictionary } from "../lib/i18n";
import { getReports } from "../lib/data/reports";

// Competitor / player trend (backend #189, PR #208): `unknown` and anything unexpected is
// unknown, never flat, and never an arrow lookup that comes back undefined.

test("up, down and flat pass through", () => {
  assert.equal(competitorTrend("up"), "up");
  assert.equal(competitorTrend("down"), "down");
  assert.equal(competitorTrend("flat"), "flat");
  assert.equal(competitorTrend(" Up "), "up");
});

test("unknown, empty, null, a missing field and new values are all unknown", () => {
  for (const value of ["unknown", "", "  ", null, undefined, "rising", "未知", 1, {}]) {
    assert.equal(competitorTrend(value), "unknown", String(value));
  }
});

test("every trend the page can show has words in both languages", () => {
  for (const locale of ["zh", "en"] as const) {
    const words = getDictionary(locale).report.trendOf;
    for (const trend of ["up", "down", "flat", "unknown"] as const) assert.ok(words[trend], `${locale}.${trend}`);
  }
  assert.equal(getDictionary("zh").report.trendOf.unknown, "走势未知");
  assert.equal(getDictionary("en").report.trendOf.unknown, "Trend unknown");
});

test("the demo product report shows all four trends", () => {
  const product = getReports("zh").find((report) => report.kind === "product");
  assert.ok(product && product.kind === "product");
  if (!product || product.kind !== "product") return;
  assert.deepEqual(product.competitors.map((row) => competitorTrend(row.trend)), ["down", "flat", "up", "unknown"]);
});
