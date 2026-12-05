import assert from "node:assert/strict";
import { test } from "node:test";
import { isTopPlan, planTier } from "../lib/account";
import { accountEn, accountZh } from "../lib/i18n/account";
import { en } from "../lib/i18n/en";
import { zh } from "../lib/i18n/zh";

// GET /usage names the plans free, starter, growth and team (backend internal/plans); the
// template's membership plans (billing, account pages) are starter, pro, premium and lifetime.

test("every plan maps onto NichePop's tiers: pro is Growth, premium and lifetime are Team", () => {
  assert.deepEqual(
    ["free", "starter", "growth", "pro", "team", "premium", "lifetime", "", undefined, "Starter "].map((p) => planTier(p)),
    ["free", "starter", "growth", "growth", "team", "team", "team", "free", "free", "starter"],
  );
  assert.deepEqual(["starter", "growth", "team", "premium", "free"].map(isTopPlan), [false, false, true, true, false]);
});

test("every plan of GET /usage has the name it is sold under", () => {
  const expected: Record<string, [string, string]> = {
    free: ["Free", "免费版"], starter: ["Starter", "Starter"], growth: ["Growth", "Growth"], team: ["Team", "Team"], pro: ["Growth", "Growth"], premium: ["Team", "Team"],
  };
  for (const [plan, [nameEn, nameZh]] of Object.entries(expected)) {
    assert.equal((en.usage.planNames as Record<string, string>)[plan], nameEn, `en ${plan}`);
    assert.equal((zh.usage.planNames as Record<string, string>)[plan], nameZh, `zh ${plan}`);
  }
});

test("the template's membership plans show as Starter, Growth and Team on billing and account pages", () => {
  const en = accountEn.plans as Record<string, string>;
  const zh = accountZh.plans as Record<string, string>;
  assert.deepEqual(["starter", "pro", "premium"].map((p) => en[p]), ["Starter", "Growth", "Team"]);
  assert.deepEqual(["starter", "pro", "premium", "free"].map((p) => zh[p]), ["Starter", "Growth", "Team", "免费版"]);
});
