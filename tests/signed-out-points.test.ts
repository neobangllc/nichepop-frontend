import assert from "node:assert/strict";
import { test } from "node:test";
import { en } from "../lib/i18n/en";
import { zh } from "../lib/i18n/zh";

// Signed out there are no points to show (#57): the hint under Ask AI's box leaves the balance out.

test("the cost hint shows the balance only when there is one", () => {
  assert.equal(zh.ask.costHint(undefined, 1), "普通回答约 1 点 · 报告会先确认");
  assert.equal(zh.ask.costHint(20, 1), "普通回答约 1 点 · 报告会先确认 · 剩余 20 点");
  assert.equal(zh.ask.costHint(null, 1), "普通回答约 1 点 · 报告会先确认 · 剩余 … 点");
  assert.equal(en.ask.costHint(undefined, 1), "Answers ~1 point · reports are confirmed first");
  assert.match(en.ask.costHint(5, 2), /5 points left$/);
});
