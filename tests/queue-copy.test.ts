import assert from "node:assert/strict";
import { test } from "node:test";

// Review of PR #74: a run can wait for the site's limit or for the account's own (backend #156), and
// the backend does not say which, so the queued copy must hold for both; and a 402's `balance` is
// what is left beside the account's other live runs, while the sidebar shows the whole balance.

import { getDictionary } from "../lib/i18n";
import { heldPoints } from "../lib/data/run-error";

const locales = ["zh", "en"] as const;

test("the queued copy promises no time and blames no crowd (it may be the reader's own runs)", () => {
  for (const locale of locales) {
    const t = getDictionary(locale);
    const lines = [t.ask.queued(1), t.ask.queued(4), t.ask.queuedNote, t.dailyReports.list.queuedText(1), t.dailyReports.list.queuedText(4), String(t.ask.errors.QUEUE_TIMEOUT), t.dailyReports.list.failure.QUEUE_TIMEOUT];
    for (const line of lines) {
      assert.doesNotMatch(line, /马上|轮到你|用的人|up next|Lots of people|very busy/i, `${locale}: ${line}`);
    }
    // Short (owner, 2026-12-15): it starts by itself, and waiting is free. No queue rules.
    assert.match(t.ask.queuedNote, locale === "zh" ? /^轮到后自动开始，排队不扣点。$/ : /starts by itself[\s\S]*Nothing is charged/);
    assert.match(t.dailyReports.list.queuedText(2), locale === "zh" ? /轮到后自动开始，排队不扣点。$/ : /starts by itself[\s\S]*Nothing is charged/);
    assert.doesNotMatch(t.ask.queuedNote, /可能也有你自己的|some may be your own/);
    assert.match(t.ask.queued(4), /3/);
  }
});

test("held points: the part of the balance other runs hold, when the 402 and the balance differ", () => {
  assert.equal(heldPoints(0, 2), 2);
  assert.equal(heldPoints(3, 5), 2);
  assert.equal(heldPoints(2, 2), 0);
  // A balance read before a top-up, or not read at all: nothing is said about held points.
  assert.equal(heldPoints(5, 2), 0);
  assert.equal(heldPoints(0, null), 0);
  assert.equal(heldPoints(undefined, 2), 0);
});

test("a 402 with points held says why its number is smaller than the sidebar's; without, it stays short", () => {
  for (const locale of locales) {
    const t = getDictionary(locale);
    const ask = t.ask.errors.INSUFFICIENT_CREDITS as (need: number, balance: number, held?: number) => string;
    const held = ask(1, 0, heldPoints(0, 2));
    assert.match(held, locale === "zh" ? /有 2 点留给了正在生成或排队的任务，现在可用 0 点/ : /2 of your balance are held .* so 0 are available now/);
    assert.doesNotMatch(ask(1, 3, 0), /留给|held/);
    const report = t.dailyReports.create.errors.INSUFFICIENT_CREDITS(20, 5, 15);
    assert.match(report, locale === "zh" ? /有 15 点留给了正在生成或排队的任务，现在可用 5 点/ : /15 of your balance are held .* so 5 are available now/);
    assert.doesNotMatch(t.dailyReports.create.errors.INSUFFICIENT_CREDITS(20, 5), /留给|held/);
  }
});
