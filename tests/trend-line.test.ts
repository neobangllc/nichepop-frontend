import assert from "node:assert/strict";
import { test } from "node:test";
import { MIN_TREND_POINTS, trendKeywordOf, trendView } from "../lib/data/trend-line";
import { getDictionary } from "../lib/i18n";

// A market report's trend line can miss days (null, backend #189/#200): a gap, never 0, never bridged.

test("a full line is one run of points, oldest on the left", () => {
  const view = trendView([10, 20, 30, 40, 50]);
  assert.equal(view.kind, "line");
  if (view.kind !== "line") return;
  assert.equal(view.gaps, false);
  assert.deepEqual(view.segments, [["0,38", "25,29.5", "50,21", "75,12.5", "100,4"]]);
});

test("missing days break the line where they are, and are not drawn as 0", () => {
  const view = trendView([10, 20, null, null, 40, 50, null, 30]);
  assert.equal(view.kind, "line");
  if (view.kind !== "line") return;
  assert.equal(view.gaps, true);
  assert.deepEqual([view.known, view.total], [5, 8]);
  // Three runs: days 0–1, days 4–5, and day 7 alone (drawn as a dot).
  assert.deepEqual(view.segments.map((run) => run.length), [2, 2, 1]);
  // The lowest figure (10) sits on the bottom line; no point is at the 0 a missing day would give.
  const ys = view.segments.flat().map((p) => Number(p.split(",")[1]));
  assert.equal(Math.max(...ys), 38);
  // x keeps each day's place: day 4 of 8 is at 4/7 of the width.
  assert.equal(view.segments[1][0].split(",")[0], String(Math.round((4 / 7) * 10000) / 100));
});

test("all days missing, or too few with data: a sentence, no line", () => {
  assert.deepEqual(trendView(Array(30).fill(null)), { kind: "sparse", known: 0, total: 30 });
  assert.deepEqual(trendView([null, 5, null, null, 7, null]), { kind: "sparse", known: 2, total: 6 });
  assert.equal(MIN_TREND_POINTS, 3);
  assert.equal(trendView([null, 5, 6, 7]).kind, "line");
});

test("no trend at all is left to the 'not found' note", () => {
  assert.deepEqual(trendView([]), { kind: "none" });
  assert.deepEqual(trendView(undefined), { kind: "none" });
  assert.deepEqual(trendView(null), { kind: "none" });
  // Anything that is not a number counts as a missing day.
  assert.deepEqual(trendView(["5" as never, Number.NaN, null]), { kind: "sparse", known: 0, total: 3 });
});

test("the chart names the search word when the report gives it (trendKeyword), in both languages", () => {
  assert.equal(trendKeywordOf(" ai notetaker "), "ai notetaker");
  assert.equal(trendKeywordOf(""), null);
  assert.equal(trendKeywordOf(undefined), null);
  assert.equal(trendKeywordOf(42), null);
  const zh = getDictionary("zh").report;
  const en = getDictionary("en").report;
  assert.equal(zh.trend30For("ai notetaker"), "赛道搜索量，近 30 天（按「ai notetaker」的 Google 趋势）");
  assert.equal(en.trend30For("ai notetaker"), "Category searches, last 30 days (Google Trends for “ai notetaker”)");
  assert.equal(zh.trend30, "赛道搜索量，近 30 天");
  assert.match(zh.trendSparse(2, 30), /30 天里只取到 2 天/);
  assert.match(en.trendEmpty, /No search trend data/);
});
