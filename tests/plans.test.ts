import assert from "node:assert/strict";
import { test } from "node:test";
import { MONTHLY_EXAMPLES, PLANS, examplePoints, planByCode } from "../lib/plans";

test("each card's monthly example uses exactly the plan's points", () => {
  for (const plan of PLANS) assert.equal(examplePoints(MONTHLY_EXAMPLES[plan.key]), plan.monthlyPoints, plan.name);
});

test("yearly billing is about 20% off monthly", () => {
  for (const plan of PLANS) {
    const saving = 1 - plan.yearlyMonthlyPrice / plan.monthlyPrice;
    assert.ok(saving >= 0.19 && saving <= 0.21, `${plan.name}: ${saving}`);
  }
});

test("plan codes are unique and found by code", () => {
  assert.equal(new Set(PLANS.map((plan) => plan.code)).size, PLANS.length);
  assert.equal(planByCode("growth")?.name, "Growth");
  assert.equal(planByCode("pro"), undefined);
});
