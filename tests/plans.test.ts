import assert from "node:assert/strict";
import { test } from "node:test";
import type { CapabilitiesView, CheckoutPayload, SubscriptionView } from "../lib/api";
import { DEMO_PLANS } from "../lib/data/plans";
import { accountSubscription } from "./fixtures/subscription";
import { everyLabel, examplePoints, hadSubscription, isComingSoonPlan, monthlyExample, planAction, planPrice, readPlans, soldPlanName, subscribeWording, subscriberNote, unavailableReason, yearlySavingPercent } from "../lib/plans";
import { en } from "../lib/i18n/en";
import { zh } from "../lib/i18n/zh";
import { dailyReportsEn, dailyReportsZh } from "../lib/i18n/daily-reports";
import { preparePricingCheckout } from "../lib/pricing-checkout";

// GET /api/v1/plans as the backend (origin/main 16789d8) answers it, read on 2026-12-05.
const LIVE = {
  costs: { ask: 5, monitor_run: 5, report: 20 },
  plans: [
    { plan: "starter", billing_plan: "starter", monthly_usd: 49, yearly_usd: 39, monthly_credits: 500, monitors: 3, monitor_every_seconds: 86400, x_posts: 0, mentions: true, realtime: false, api_keys: 0, agent_units: 500 },
    { plan: "growth", billing_plan: "pro", monthly_usd: 149, yearly_usd: 119, monthly_credits: 2000, monitors: 10, monitor_every_seconds: 21600, x_posts: 2000, mentions: true, realtime: true, api_keys: 0, agent_units: 2000 },
    { plan: "team", billing_plan: "premium", monthly_usd: 399, yearly_usd: 319, monthly_credits: 6000, monitors: 30, monitor_every_seconds: 3600, x_posts: 4000, mentions: true, realtime: true, api_keys: 10, agent_units: 6000 },
  ],
  trial_days: 3,
  // Backend #201 / #210 (2026-12-14): no extra trial points; trial uses the user's 100 sign-up points.
  trial_credits: 0,
};

test("GET /plans is read as the backend gives it, and the demo copy matches it", () => {
  const view = readPlans(LIVE);
  assert.deepEqual(view.plans.map((p) => [soldPlanName(p), p.billing_plan, p.monthly_usd, p.yearly_usd, p.monthly_credits, p.monitors, everyLabel(p.monitor_every_seconds)]), [
    ["Starter", "starter", 49, 39, 500, 3, "day"],
    ["Growth", "pro", 149, 119, 2000, 10, "6h"],
    ["Team", "premium", 399, 319, 6000, 30, "hour"],
  ]);
  assert.equal(view.trial_days, 3);
  assert.equal(view.trial_credits, 0);
  assert.equal(readPlans({ ...LIVE, trial_credits: 100 }).trial_credits, 100);
  assert.deepEqual(view.costs, { ask: 5, monitor_run: 5, report: 20 });
  assert.deepEqual(DEMO_PLANS, view);
});

test("a plan without a checkout code or any price is dropped, and no plans at all is an error, not a guess", () => {
  const broken = { ...LIVE, plans: [{ ...LIVE.plans[0], billing_plan: "" }, { ...LIVE.plans[1], monthly_usd: 0, yearly_usd: 0 }, LIVE.plans[2]] };
  assert.deepEqual(readPlans(broken).plans.map((p) => p.plan), ["team"]);
  assert.throws(() => readPlans({ plans: [] }));
  assert.throws(() => readPlans(null));
  assert.throws(() => readPlans({ plans: [{ plan: "starter" }] }));
  assert.equal(readPlans({ plans: LIVE.plans }).trial_days, 0, "no trial named: none is promised");
  assert.equal(readPlans({ plans: LIVE.plans }).trial_credits, 0, "a backend without trial_credits: no number is named");
  assert.equal(readPlans({ ...LIVE, trial_credits: -5 }).trial_credits, 0);
  assert.equal(readPlans({ ...LIVE, trial_credits: "100" }).trial_credits, 0);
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
    { monitors: 1, reports: 10, questions: 30 },
    { monitors: 1, reports: 35, questions: 140 },
    { monitors: 1, reports: 60, questions: 240 },
  ]);
  // A monitor at the fastest check that costs more than the month's points is left out.
  assert.equal(monthlyExample({ monthly_credits: 100, monitors: 1, monitor_every_seconds: 3600 }, view.costs).monitors, 0);
});

test("checkout sends each plan's billing_plan and the chosen interval", async () => {
  const capabilities: CapabilitiesView = { account: { enabled: true }, referral: { enabled: true }, billing: { enabled: true, provider: "stripe", offers: { subscriptions: ["starter", "pro", "premium"].map((plan) => ({ plan, intervals: ["monthly", "yearly"] })), lifetime: false, credits: false } } };
  const payloads: CheckoutPayload[] = [];
  const deps = {
    capabilities: async () => capabilities,
    account: async () => accountSubscription("free"),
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

test("each price is checked on its own: a missing or 0 price is not sold that way, never shown as $0", () => {
  const plans = readPlans({ ...LIVE, plans: [
    { ...LIVE.plans[0], yearly_usd: 0 },
    { ...LIVE.plans[1], monthly_usd: -5 },
    { ...LIVE.plans[2], yearly_usd: undefined },
  ] }).plans;
  assert.deepEqual(plans.map((p) => [p.plan, p.monthly_usd, p.yearly_usd]), [["starter", 49, null], ["growth", null, 119], ["team", 399, null]]);
  const [starter, growth, team] = plans;
  assert.equal(planPrice(starter, "yearly"), null);
  assert.equal(unavailableReason(starter, "yearly", null), "no_price");
  assert.equal(unavailableReason(starter, "monthly", null), null);
  assert.equal(planPrice(growth, "monthly"), null);
  assert.equal(unavailableReason(growth, "monthly", null), "coming_soon");
  assert.equal(unavailableReason(growth, "yearly", null), "coming_soon");
  assert.equal(unavailableReason(team, "yearly", null), "coming_soon");
  assert.equal(yearlySavingPercent(plans), 0, "no plan is sold both ways: no discount promised");
});

test("M1 opens Starter only; Growth and Team are coming soon, and unknown capabilities do not block Starter", () => {
  const [starter, growth, team] = readPlans(LIVE).plans;
  const caps = (enabled: boolean, subscriptions: { plan: string; intervals: string[] }[]): CapabilitiesView => ({ account: { enabled: true }, referral: { enabled: true }, billing: { enabled, provider: "stripe", offers: { subscriptions, lifetime: false, credits: false } } });
  assert.equal(isComingSoonPlan(starter), false);
  assert.equal(isComingSoonPlan(growth), true);
  assert.equal(isComingSoonPlan(team), true);
  assert.equal(isComingSoonPlan("pro"), true);
  assert.equal(isComingSoonPlan("premium"), true);
  assert.equal(unavailableReason(growth, "monthly", caps(true, [{ plan: "pro", intervals: ["monthly", "yearly"] }])), "coming_soon");
  assert.equal(unavailableReason(team, "yearly", caps(true, [{ plan: "premium", intervals: ["monthly", "yearly"] }])), "coming_soon");
  assert.equal(unavailableReason(starter, "yearly", caps(true, [{ plan: "starter", intervals: ["monthly", "yearly"] }])), null);
  assert.equal(unavailableReason(starter, "yearly", caps(true, [{ plan: "starter", intervals: ["monthly"] }])), "not_on_sale");
  assert.equal(unavailableReason(starter, "monthly", caps(true, [{ plan: "pro", intervals: ["monthly"] }])), "not_on_sale");
  assert.equal(unavailableReason(starter, "monthly", caps(false, [])), "not_on_sale", "payments off: nothing is on sale");
  assert.equal(unavailableReason(starter, "monthly", null), null);
});

test("a reader who has subscribed before gets no trial (the backend's has_subscribed)", () => {
  assert.equal(hadSubscription(accountSubscription("free", { has_subscribed: true })), true);
  assert.equal(hadSubscription(accountSubscription("past_due")), true);
  assert.equal(hadSubscription(accountSubscription("free")), false);
  assert.equal(hadSubscription(null), false);
});

test("a reader with an ongoing subscription changes it: the buttons say so, never a new trial", () => {
  const sub = (state: Parameters<typeof accountSubscription>[0], extra: Parameters<typeof accountSubscription>[1] = {}) => accountSubscription(state, { plan: "pro", ...extra });
  for (const state of ["trialing", "active"] as const) {
    assert.equal(planAction("pro", "monthly", sub(state)), "current", state);
    assert.equal(planAction("premium", "monthly", sub(state)), "change", state);
    assert.equal(planAction("starter", "yearly", sub(state)), "change", state);
    assert.equal(planAction("pro", "yearly", sub(state)), "interval", state);
    assert.equal(subscriberNote(sub(state)), "change", state);
  }
  // Renewal canceled: the current plan stays current, the others go through Plan & billing (resume first).
  for (const state of ["trialing", "active"] as const) {
    assert.equal(planAction("pro", "monthly", sub(state, { canceled: true })), "current", state);
    assert.equal(planAction("premium", "monthly", sub(state, { canceled: true })), "manage", state);
  }
  // Overdue (#94): on the free plan until paid, so no plan is current and every plan says to pay first.
  const overdue = sub("past_due");
  for (const [plan, interval] of [["pro", "monthly"], ["pro", "yearly"], ["premium", "monthly"], ["starter", "monthly"]] as const) {
    assert.equal(planAction(plan, interval, overdue), "payment", `${plan}/${interval}`);
  }
  assert.equal(subscriberNote(overdue), "overdue");
  // A pending payment: every other plan says to finish it first; the current plan stays the current plan.
  const pending = sub("active", { pending_payment: { reason: "change_plan", expires_at: null, amount: 900, currency: "usd" }, actions: ["complete_payment", "manage_payment_method"] });
  assert.equal(planAction("premium", "monthly", pending), "payment");
  assert.equal(planAction("starter", "monthly", pending), "payment");
  assert.equal(planAction("pro", "yearly", pending), "payment");
  assert.equal(planAction("pro", "monthly", pending), "current");
  assert.equal(subscriberNote(pending), "payment");
  // A scheduled change away from the current plan (Stripe's detail): choosing the current plan keeps it,
  // the plan it changes to says the change is already scheduled, the others still change.
  const active = sub("active");
  const schedule = { plan: "starter", billing_cycle: "monthly" };
  assert.equal(planAction("pro", "monthly", active, schedule), "keep");
  assert.equal(planAction("starter", "monthly", active, schedule), "scheduled");
  assert.equal(planAction("starter", "yearly", active, schedule), "change");
  assert.equal(planAction("premium", "monthly", active, schedule), "change");
  // Ended or no subscription: a new checkout (the trial wording decides itself).
  for (const subscription of [null, accountSubscription("free"), accountSubscription("free", { has_subscribed: true })]) {
    assert.equal(planAction("pro", "monthly", subscription), "subscribe");
    assert.equal(subscriberNote(subscription), null);
  }
  // Lifetime: the buttons and the note both point to Plan & billing (never "no trial this time").
  const lifetime = accountSubscription("free", { entitled_plan: "lifetime" });
  assert.equal(planAction("pro", "monthly", lifetime), "manage");
  assert.equal(subscriberNote(lifetime), "manage");
});

test("no entry promises a trial it does not start", () => {
  const texts = [en.common.startFree, zh.common.startFree, en.home.trialNote, zh.home.trialNote, en.home.ctaText, zh.home.ctaText, dailyReportsEn.startTrial, dailyReportsZh.startTrial, zh.share.tryFree];
  for (const text of texts) assert.doesNotMatch(text, /3[- ]?day|3 天|billed automatically when it ends|试用结束自动扣费/, text);
  for (const text of [en.home.trialNote, en.home.ctaText, dailyReportsEn.freeNote]) assert.match(text, /first subscription/, text);
  for (const text of [zh.home.trialNote, zh.home.ctaText, dailyReportsZh.freeNote]) assert.match(text, /首次订阅/, text);
});

test("a subscribe button says 'subscribe again' to an account that has subscribed before (#94 C)", () => {
  assert.equal(subscribeWording(accountSubscription("free", { has_subscribed: true }), 3), "resubscribe");
  assert.equal(subscribeWording(accountSubscription("free", { has_subscribed: true }), 0), "resubscribe");
  assert.equal(subscribeWording(accountSubscription("free"), 3), "trial");
  assert.equal(subscribeWording(null, 3), "trial");
  assert.equal(subscribeWording(accountSubscription("free"), 0), "subscribe");
  assert.equal(zh.pricing.resubscribe, "重新订阅");
  assert.equal(en.pricing.resubscribe, "Subscribe again");
});
