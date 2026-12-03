import assert from "node:assert/strict";
import { test } from "node:test";
import { isTopPlan, planTier } from "../lib/account";
import { en } from "../lib/i18n/en";
import { zh } from "../lib/i18n/zh";

// GET /usage names the plans Starter, Growth and Team since backend #154.

test("the plans of GET /usage map onto the tiers the pages offer", () => {
  assert.deepEqual(["free", "starter", "growth", "pro", "team", "premium", "lifetime", "", undefined].map((p) => planTier(p)), ["free", "pro", "pro", "pro", "premium", "premium", "premium", "free", "free"]);
  assert.deepEqual(["growth", "team", "premium", "free"].map(isTopPlan), [false, true, true, false]);
});

test("every plan of GET /usage has a name to show", () => {
  for (const plan of ["free", "starter", "growth", "team", "pro", "premium"]) {
    assert.ok((en.usage.planNames as Record<string, string>)[plan], `en ${plan}`);
    assert.ok((zh.usage.planNames as Record<string, string>)[plan], `zh ${plan}`);
  }
});
