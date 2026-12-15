import assert from "node:assert/strict";
import { test } from "node:test";
import { en } from "../lib/i18n/en";
import { zh } from "../lib/i18n/zh";

// Signed out there are no points to show (#57): the hint under Ask AI's box leaves the balance out.

test("the cost hint shows the balance only when there is one", () => {
  assert.equal(zh.ask.costHint(undefined, 5), "普通回答约 5 点");
  assert.equal(zh.ask.costHint(20, 5), "普通回答约 5 点 · 剩余 20 点");
  assert.equal(zh.ask.costHint(null, 5), "普通回答约 5 点 · 剩余 … 点");
  assert.equal(en.ask.costHint(undefined, 5), "Answers ~5 points");
  assert.equal(en.ask.costHint(undefined, 1), "Answers ~1 point");
  assert.match(en.ask.costHint(20, 5), /20 points left$/);
  assert.equal(zh.ask.followUpCost(), "每次约 5 点");
  assert.equal(en.ask.followUpCost(), "~5 points each");
});
