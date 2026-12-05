import assert from "node:assert/strict";
import { test } from "node:test";
import type { CapabilitiesView, CheckoutPayload, SubscriptionView } from "../lib/api";
import { DEMO_PLANS } from "../lib/data/plans";
import { everyLabel, examplePoints, monthlyExample, readPlans, soldPlanName, yearlySavingPercent } from "../lib/plans";
import { preparePricingCheckout } from "../lib/pricing-checkout";

// GET /api/v1/plans as the backend (origin/main 16789d8) answers it, read on 2026-12-05.
const LIVE = {
  costs: { ask: 1, monitor_run: 5, report: 20 },
  plans: [
    { plan: "starter", billing_plan: "starter", monthly_usd: 49, yearly_usd: 39, monthly_credits: 500, monitors: 3, monitor_every_seconds: 86400, x_posts: 0, mentions: true, realtime: false, api_keys: 0, agent_units: 500 },
    { plan: "growth", billing_plan: "pro", monthly_usd: 149, yearly_usd: 119, monthly_credits: 2000, monitors: 10, monitor_every_seconds: 21600, x_posts: 2000, mentions: true, realtime: true, api_keys: 0, agent_units: 2000 },
    { plan: "team", billing_plan: "premium", monthly_usd: 399, yearly_usd: 319, monthly_credits: 6000, monitors: 30, monitor_every_seconds: 3600, x_posts: 4000, mentions: true, realtime: true, api_keys: 10, agent_units: 6000 },
  ],
  trial_days: 3,
};

test("GET /plans is read as the backend gives it, and the demo copy matches it", () => {
  const view = readPlans(LIVE);
  assert.deepEqual(view.plans.map((p) => [soldPlanName(p), p.billing_plan, p.monthly_usd, p.yearly_usd, p.monthly_credits, p.monitors, everyLabel(p.monitor_every_seconds)]), [
    ["Starter", "starter", 49, 39, 500, 3, "day"],
    ["Growth", "pro", 149, 119, 2000, 10, "6h"],
    ["Team", "premium", 399, 319, 6000, 30, "hour"],
  ]);
  assert.equal(view.trial_days, 3);
  assert.deepEqual(view.costs, { ask: 1, monitor_run: 5, report: 20 });
  assert.deepEqual(DEMO_PLANS, view);
});

test("a plan without a checkout code or a price is dropped, and no plans at all is an error, not a guess", () => {
  const broken = { ...LIVE, plans: [{ ...LIVE.plans[0], billing_plan: "" }, { ...LIVE.plans[1], monthly_usd: 0 }, LIVE.plans[2]] };
  assert.deepEqual(readPlans(broken).plans.map((p) => p.plan), ["team"]);
  assert.throws(() => readPlans({ plans: [] }));
  assert.throws(() => readPlans(null));
  assert.throws(() => readPlans({ plans: [{ plan: "starter" }] }));
  assert.equal(readPlans({ plans: LIVE.plans }).trial_days, 0, "no trial named: none is promised");
});

test("the yearly discount is the backend's, the smallest across plans", () => {
  assert.equal(yearlySavingPercent(LIVE.plans), 20);
  assert.equal(yearlySavingPercent([{ monthly_usd: 100, yearly_usd: 80 }, { monthly_usd: 100, yearly_usd: 85 }]), 15);
  assert.equal(yearlySavingPercent([{ monthly_usd: 100, yearly_usd: 100 }]), 0);
});

test("each card's month example spends no more than the plan's points", () => {
  const view = readPlans(LIVE);
  for (const plan of view.plans) {
    const example = monthlyExample(plan, view.costs);
    assert.ok(examplePoints(example, plan, view.costs) <= plan.monthly_credits, plan.plan);
    assert.ok(plan.monthly_credits - examplePoints(example, plan, view.costs) < view.costs.report, `${plan.plan} uses most of its points`);
  }
  assert.deepEqual(view.plans.map((p) => monthlyExample(p, view.costs)), [
    { monitors: 1, reports: 8, questions: 190 },
    { monitors: 1, reports: 35, questions: 700 },
    { monitors: 1, reports: 60, questions: 1200 },
  ]);
  // A monitor at the fastest check that costs more than the month's points is left out.
  assert.equal(monthlyExample({ monthly_credits: 100, monitors: 1, monitor_every_seconds: 3600 }, view.costs).monitors, 0);
});

test("checkout sends each plan's billing_plan and the chosen interval", async () => {
  const capabilities: CapabilitiesView = { account: { enabled: true }, referral: { enabled: true }, billing: { enabled: true, provider: "stripe", offers: { subscriptions: ["starter", "pro", "premium"].map((plan) => ({ plan, intervals: ["monthly", "yearly"] })), lifetime: false, credits: false } } };
  const payloads: CheckoutPayload[] = [];
  const deps = {
    capabilities: async () => capabilities,
    subscription: async (): Promise<SubscriptionView> => ({ plan: "free", status: "inactive" }),
    create: async (payload: CheckoutPayload) => { payloads.push(payload); return { checkout_url: "https://checkout.stripe.com/c/pay/cs_test_example" }; },
    current: () => true,
  };
  for (const plan of readPlans(LIVE).plans) {
    for (const interval of ["monthly", "yearly"] as const) {
      const result = await preparePricingCheckout({ product: "subscription", plan: plan.billing_plan, interval }, 1, { success: "https://example.test/billing?checkout=success", cancel: "https://example.test/pricing" }, "", deps);
      assert.equal(result.kind, "checkout");
    }
  }
  assert.deepEqual(payloads.map((p) => `${p.plan}/${p.interval}`), ["starter/monthly", "starter/yearly", "pro/monthly", "pro/yearly", "premium/monthly", "premium/yearly"]);
});
