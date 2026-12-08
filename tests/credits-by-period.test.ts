import assert from "node:assert/strict";
import { test } from "node:test";
import { creditNote, creditSource, hasPlanPeriod, periodPointsNote, usedThisPeriod, type Usage } from "../lib/account";
import { en } from "../lib/i18n/en";
import { zh } from "../lib/i18n/zh";
import { billingEn, billingZh } from "../lib/i18n/billing";

// Backend #210 (PR #212): plan points come with each paid invoice and last until the period it paid for ends.

const grant = (source: string, reason: string) => ({ source, kind: "grant", actor_id: undefined, reason });

test("plan, administrator and trial grants are named in words, never by their source code", () => {
  assert.deepEqual(creditSource(grant("plan_credits", "")), { en: "Plan points", zh: "套餐点数" });
  assert.deepEqual(creditSource(grant("manual_plan_credits", "")), { en: "Plan points", zh: "套餐点数" });
  assert.deepEqual(creditSource(grant("trial_credits", "")), { en: "Trial points", zh: "试用点数" });
  // Grants before #210 stay in the history under their old name.
  assert.deepEqual(creditSource(grant("monthly_credits", "")), { en: "Monthly plan points", zh: "每月套餐点数" });
});

test("a plan grant's note is the dates it covers, without the backend's English, invoice, tier or amounts", () => {
  assert.equal(creditNote(grant("plan_credits", "Plan credits · 2026-12-08 to 2027-01-08"), "zh"), "12月8日–1月8日");
  assert.equal(creditNote(grant("plan_credits", "Plan credits · 2026-12-08 to 2027-01-08"), "en"), "Dec 8 – Jan 8");
  // Paid in part: amounts are minor units of the invoice's currency, so only the fact is said.
  assert.equal(creditNote(grant("plan_credits", "Plan credits · 2026-12-08 to 2027-01-08 · paid 12900 of 14900"), "zh"), "12月8日–1月8日 · 按实付比例");
  assert.equal(creditNote(grant("plan_credits", "Plan credits · 2026-12-08 to 2027-01-08 · paid 12900 of 14900"), "en"), "Dec 8 – Jan 8 · in proportion to what was paid");
  // An administrator's plan: tier and the points held are left out.
  assert.equal(creditNote(grant("manual_plan_credits", "Plan credits · growth · 2026-12-08 to 2027-01-08 · 2000 less 0 held"), "zh"), "12月8日–1月8日");
  assert.equal(creditNote(grant("trial_credits", "Trial credits · growth"), "zh"), "");
  assert.equal(creditNote(grant("monthly_credits", "Monthly credits · growth · 2026-12"), "zh"), "");
  // Whatever an older or future backend writes, an invoice number never shows.
  for (const reason of ["Plan credits · in_1QabcXYZ:0", "plan_credits credit grant", "in_1QabcXYZ"]) {
    assert.equal(creditNote(grant("plan_credits", reason), "zh"), "", reason);
  }
  // An administrator's own grant keeps its note (it says why).
  assert.equal(creditNote({ source: "plan_credits", kind: "grant", actor_id: "admin-1", reason: "goodwill" }, "zh"), "goodwill");
  // …but a plan grant the backend wrote, even with an administrator as actor, still shows only its dates.
  assert.equal(creditNote({ source: "manual_plan_credits", kind: "grant", actor_id: "admin-1", reason: "Plan credits · growth · 2026-12-08 to 2027-01-08 · 2000 less 0 held" }, "zh"), "12月8日–1月8日");
  assert.equal(creditNote({ source: "plan_credits", kind: "grant", actor_id: "admin-1", reason: "Plan credits · 2026-12-08 to 2027-01-08" }, "en"), "Dec 8 – Jan 8");
});

test("points used this period: the new field, else the old name, else 0", () => {
  assert.equal(usedThisPeriod({ used_this_period: 20, used_this_month: 20 }), 20);
  assert.equal(usedThisPeriod({ used_this_month: 7 }), 7);
  assert.equal(usedThisPeriod({}), 0);
});

const usage = (over: Partial<Omit<Usage, "credits">> & { credits?: Partial<Usage["credits"]> } = {}) => ({
  trialing: false,
  period_end: "2027-01-15T08:00:00Z",
  ...over,
  credits: { balance: 1980, monthly: 2000, granted_this_period: 2000, used_this_period: 20, expiring: 1880, ...over.credits },
}) as Usage;

test("a plan or a trial counts by billing period; without one, by calendar month", () => {
  assert.equal(hasPlanPeriod(usage()), true);
  assert.equal(hasPlanPeriod(usage({ trialing: true })), true);
  assert.equal(hasPlanPeriod(usage({ credits: { monthly: 0 } })), false);
});

test("/billing's points line follows the subscription", () => {
  const active = { status: "active", billing_cycle: "monthly" };
  assert.deepEqual(periodPointsNote(usage(), active), { kind: "period", monthly: 2000, end: "2027-01-15T08:00:00Z", renewal: "monthly" });
  assert.deepEqual(periodPointsNote(usage(), { status: "active", billing_cycle: "yearly" })?.kind, "period");
  assert.equal((periodPointsNote(usage(), { status: "active", billing_cycle: "yearly" }) as { renewal: string }).renewal, "yearly");
  assert.equal((periodPointsNote(usage(), { status: "canceling", billing_cycle: "monthly" }) as { renewal: string }).renewal, "canceling");
  assert.equal((periodPointsNote(usage(), { status: "active", billing_cycle: "monthly", cancel_at_period_end: true }) as { renewal: string }).renewal, "canceling");
  // Yearly months keep coming after a cancel at period end (the year was paid).
  assert.equal((periodPointsNote(usage(), { status: "canceling", billing_cycle: "yearly" }) as { renewal: string }).renewal, "yearly");
  // A yearly plan set to cancel: months keep coming, except in its last month.
  const yearlyCanceling = (end: string) => (periodPointsNote(usage(), { status: "canceling", billing_cycle: "yearly", effective_cancel_at: end }) as { renewal: string }).renewal;
  assert.equal(yearlyCanceling("2027-08-15T08:00:00Z"), "yearly");
  assert.equal(yearlyCanceling("2027-01-15T08:00:00Z"), "canceling");
  // A change scheduled for the period end: the next payment brings the new plan's points, so no number is named.
  assert.equal((periodPointsNote(usage(), { ...active, scheduled_change: { plan: "starter", billing_cycle: "monthly" } }) as { renewal: string }).renewal, "changing");
  // An administrator's plan has no subscription.
  assert.equal((periodPointsNote(usage(), null) as { renewal: string }).renewal, "none");
  // A trial (also one set to cancel, which /usage still calls trialing) has only its trial points.
  assert.deepEqual(periodPointsNote(usage({ trialing: true }), { status: "trialing" }), { kind: "trial", monthly: 2000, canceling: false });
  assert.deepEqual(periodPointsNote(usage({ trialing: true }), { status: "canceling" }), { kind: "trial", monthly: 2000, canceling: true });
  // A payment that has not gone through: /usage says free, the subscription says why.
  for (const status of ["past_due", "unpaid", "incomplete", "payment_failed"]) {
    assert.deepEqual(periodPointsNote(usage({ plan: "free", credits: { monthly: 0 } }), { status }), { kind: "payment_due" }, status);
  }
  // Free, or not loaded: nothing to say.
  assert.equal(periodPointsNote(usage({ plan: "free", credits: { monthly: 0 } }), null), null);
  assert.equal(periodPointsNote(null, active), null);
});

test("point copy speaks of billing periods, not the 1st of the month; X posts stay by calendar month", () => {
  const points = [
    en.usage.intro, en.usage.leftHint(2000, "Jan 15"), en.usage.leftHintTrial(2000), en.usage.leftHintFree, en.usage.usedThisPeriod,
    en.pricing.pointCosts({ report: 20, monitor_run: 5, ask: 1 }), en.pricing.trialNote(3, 100), en.account.credits.historyNote,
    zh.usage.intro, zh.usage.leftHint(2000, "1月15日"), zh.usage.leftHintTrial(2000), zh.usage.leftHintFree, zh.usage.usedThisPeriod,
    zh.pricing.pointCosts({ report: 20, monitor_run: 5, ask: 1 }), zh.pricing.trialNote(3, 100), zh.account.credits.historyNote,
    ...Object.values(billingEn.points).map((f) => (typeof f === "function" ? (f as (a: number, b: string) => string)(2000, "Jan 15") : f)),
    ...Object.values(billingZh.points).map((f) => (typeof f === "function" ? (f as (a: number, b: string) => string)(2000, "1月15日") : f)),
  ];
  for (const text of points) {
    assert.doesNotMatch(text, /1st|每月 1 日|1 号|月底|当月有效|this month|本月|next month|下个月|下月/, text);
  }
  assert.match(en.usage.xPostsHint, /calendar month/);
  assert.match(zh.usage.xPostsHint, /自然月/);
  assert.match(zh.usage.xPosts, /本月/);
});

test("the trial is said to have its trial points, not the plan's", () => {
  assert.match(zh.pricing.trialNote(3, 100), /试用期送 100 点/);
  assert.match(en.pricing.trialNote(3, 100), /100 trial points/);
  // No trial_credits from the backend: no number, and still no promise of the plan's points during the trial.
  assert.doesNotMatch(zh.pricing.trialNote(3, 0), /\d+ 点/);
  assert.match(zh.pricing.trialNote(3, 0), /第一笔扣款成功后/);
  assert.equal(zh.pricing.trialNote(0, 100), "");
  assert.equal(zh.pricing.table.trialDays(3, 100), "3 天 · 试用期 100 点");
  const faq = (t: typeof en) => t.pricing.faqs.map((f) => f.answer).join(" ");
  assert.doesNotMatch(faq(en), /same points/);
  assert.doesNotMatch(faq(zh), /点数和监控和所选套餐一样/);
});
