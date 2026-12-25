import assert from "node:assert/strict";
import { test } from "node:test";
import { creditNote, creditSource, hasPlanPeriod, heldGrants, planPointsStatus, usedThisPeriod, type Usage } from "../lib/account";
import { accountSubscription } from "./fixtures/subscription";
import { en } from "../lib/i18n/en";
import { zh } from "../lib/i18n/zh";
import { billingEn, billingZh } from "../lib/i18n/billing";
import { referralsEn, referralsZh } from "../lib/i18n/referrals";

// Backend #210 (PR #212): plan points come with each paid invoice and last until the period it paid for ends.

const grant = (source: string, reason: string) => ({ source, source_id: "", kind: "grant", actor_id: undefined, reason });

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
  subscription: null,
  period_end: "2027-01-15T08:00:00Z",
  ...over,
  credits: { balance: 1980, monthly: 2000, granted_this_period: 2000, used_this_period: 20, expiring: 1880, ...over.credits },
}) as Usage;

test("a plan or a trial counts by billing period; without one, by calendar month", () => {
  assert.equal(hasPlanPeriod(usage()), true);
  assert.equal(hasPlanPeriod(usage({ subscription: accountSubscription("trialing"), credits: { monthly: 0 } })), true);
  assert.equal(hasPlanPeriod(usage({ subscription: accountSubscription("trialing", { canceled: true }), credits: { monthly: 0 } })), true);
  assert.equal(hasPlanPeriod(usage({ credits: { monthly: 0 } })), false);
});

// What the pages read before deciding: GET /stripe/subscription and the grants still valid.
const NOW = Date.parse("2026-12-20T00:00:00Z");
const row = (source: string, amount: number, created: string, expires: string | null, kind = "grant") => ({ kind, source, amount, created_at: created, expires_at: expires });
const planHeld = heldGrants([row("plan_credits", 2000, "2026-12-15T08:00:00Z", "2027-01-15T08:00:00Z"), row("signup", 100, "2026-11-01T00:00:00Z", null)], 2, NOW);
const onlyTrial = heldGrants([row("trial_credits", 100, "2026-12-12T08:00:00Z", "2027-01-01T00:00:00Z"), row("signup", 100, "2026-12-12T07:59:00Z", null)], 2, NOW);
const renewalPending = heldGrants([row("plan_credits", 2000, "2026-11-15T08:00:00Z", "2026-12-15T08:00:00Z")], 1, NOW);
const renewal = (s: ReturnType<typeof planPointsStatus>) => (s as { renewal?: string } | null)?.renewal;

test("grants still valid are told apart: plan points, trial points, and whether the rows reach back far enough", () => {
  assert.deepEqual(planHeld, { plan: 2000, trial: 0, known: true });
  assert.deepEqual(onlyTrial, { plan: 0, trial: 100, known: true });
  // An expired grant, a charge or a refund holds nothing.
  assert.deepEqual(renewalPending, { plan: 0, trial: 0, known: true });
  assert.deepEqual(heldGrants([row("plan_credits", -5, "2026-12-15T08:00:00Z", "2027-01-15T08:00:00Z", "consume")], 1, NOW), { plan: 0, trial: 0, known: true });
  // A full page of newer rows (100 of 400, all from the last days): older grants may be beyond it.
  const busy = Array.from({ length: 100 }, (_, i) => row("ask", -1, `2026-12-19T${String(i % 24).padStart(2, "0")}:00:00Z`, null, "consume"));
  assert.equal(heldGrants(busy, 400, NOW).known, false);
  // A full page that reaches back over two months: every grant still valid is in it.
  assert.equal(heldGrants([...busy, row("ask", -1, "2026-09-01T00:00:00Z", null, "consume")], 400, NOW).known, true);
});

test("the plan points status follows the subscription state and the grants", () => {
  const active = accountSubscription("active", { plan: "pro", period_end: "2027-01-15T08:00:00Z" });
  const on = (subscription: Usage["subscription"], over: Parameters<typeof usage>[0] = {}) => usage({ ...over, subscription });
  assert.deepEqual(planPointsStatus(on(active), planHeld), { kind: "period", monthly: 2000, end: "2027-01-15T08:00:00Z", renewal: "monthly" });
  assert.equal(renewal(planPointsStatus(on({ ...active, interval: "yearly", period_end: "2027-12-15T08:00:00Z" }), planHeld)), "yearly");
  assert.equal(renewal(planPointsStatus(on({ ...active, cancel_at: active.period_end }), planHeld)), "canceling");
  // Yearly months keep coming after a cancel at period end (the year was paid), except in its last month.
  const yearlyCanceling = (end: string) => renewal(planPointsStatus(on({ ...active, cancel_at: end, interval: "yearly", period_end: end }), planHeld));
  assert.equal(yearlyCanceling("2027-08-15T08:00:00Z"), "yearly");
  assert.equal(yearlyCanceling("2027-01-15T08:00:00Z"), "canceling");
  // A change scheduled for the period end (Stripe's detail): the next payment brings the new plan's points.
  assert.equal(renewal(planPointsStatus(on(active), planHeld, true)), "changing");

  // An administrator's (or a partner's) plan: no subscription behind it. No charge is ever promised.
  const granted = { kind: "granted", monthly: 2000, end: "2027-01-15T08:00:00Z" };
  assert.deepEqual(planPointsStatus(on(accountSubscription("free", { entitled_plan: "starter" })), planHeld), granted);
  assert.deepEqual(planPointsStatus(on(null), planHeld), granted);
  // Lifetime (paid once, not set up by us).
  const lifetime = { kind: "lifetime", monthly: 2000, end: "2027-01-15T08:00:00Z" };
  assert.deepEqual(planPointsStatus(on(accountSubscription("free", { entitled_plan: "lifetime" })), planHeld), lifetime);

  // The hour after a trial ends: active, the trial's 100 points counted in granted_this_period, no plan points yet.
  const gap = { credits: { granted_this_period: 100, balance: 200 } };
  assert.deepEqual(planPointsStatus(on(active, gap), onlyTrial), { kind: "awaiting", monthly: 2000, sure: true });
  // A renewal not charged yet: last period's points have expired.
  assert.deepEqual(planPointsStatus(on(active, { credits: { granted_this_period: 0 } }), renewalPending), { kind: "awaiting", monthly: 2000, sure: true });
  // Grants not readable: nothing is concluded from granted_this_period, which counts trial points too…
  assert.equal(planPointsStatus(on(active, gap), null)?.kind, "period");
  assert.equal(planPointsStatus(on(active, gap), { plan: 0, trial: 0, known: false })?.kind, "period");
  // …unless it is 0, which can only mean the plan's points have not come.
  assert.deepEqual(planPointsStatus(on(active, { credits: { granted_this_period: 0 } }), null), { kind: "awaiting", monthly: 2000, sure: false });

  // A trial (also one set to cancel) has only its trial points; a failed "start paid now" leaves it a trial.
  assert.deepEqual(planPointsStatus(on(accountSubscription("trialing")), onlyTrial), { kind: "trial", monthly: 2000, canceling: false });
  assert.deepEqual(planPointsStatus(on(accountSubscription("trialing", { canceled: true })), onlyTrial), { kind: "trial", monthly: 2000, canceling: true });
  assert.deepEqual(planPointsStatus(on(accountSubscription("trialing", { pending_payment: { reason: "end_trial", expires_at: null, amount: 4900, currency: "usd" } })), onlyTrial), { kind: "trial", monthly: 2000, canceling: false });

  // Overdue: /usage says free, the state says why.
  const free = usage({ plan: "free", credits: { monthly: 0, granted_this_period: 0, next_expiry_at: undefined } });
  assert.deepEqual(planPointsStatus(on(accountSubscription("past_due"), { plan: "free", credits: { monthly: 0, granted_this_period: 100 } }), onlyTrial), { kind: "payment_due" });

  // A paid yearly plan whose subscription was canceled: free now, but plan points are still valid and keep coming.
  const canceledYearly = usage({ plan: "free", credits: { monthly: 0, granted_this_period: 500, next_expiry_at: "2027-01-08T08:00:00Z" } });
  const yearlyHeld = heldGrants([row("plan_credits", 500, "2026-12-08T08:00:00Z", "2027-01-08T08:00:00Z")], 1, NOW);
  // No amount: grants are not netted against what was used, so only the expiry is said.
  assert.deepEqual(planPointsStatus({ ...canceledYearly, subscription: accountSubscription("free", { has_subscribed: true }) }, yearlyHeld), { kind: "kept", source: "plan", expiry: "2027-01-08T08:00:00Z" });
  // 450 of the 500 used: still no amount; the balance (with sign-up points) is not plan points.
  const mostlyUsed = usage({ plan: "free", credits: { monthly: 0, balance: 150, granted_this_period: 500, next_expiry_at: "2027-01-08T08:00:00Z" } });
  assert.deepEqual(planPointsStatus(mostlyUsed, yearlyHeld), { kind: "kept", source: "plan", expiry: "2027-01-08T08:00:00Z" });
  // Everything used: nothing is still held, whatever was granted.
  const spent = usage({ plan: "free", credits: { monthly: 0, balance: 0, granted_this_period: 500, next_expiry_at: undefined } });
  assert.deepEqual(planPointsStatus(spent, yearlyHeld), { kind: "free" });
  assert.deepEqual(planPointsStatus(spent, null), { kind: "free" });
  // A trial canceled before its first charge, every grant read: only trial points, said as such.
  const trialCanceled = usage({ plan: "free", credits: { monthly: 0, balance: 60, granted_this_period: 100, next_expiry_at: "2026-12-31T23:59:59Z" } });
  assert.deepEqual(planPointsStatus(trialCanceled, onlyTrial), { kind: "kept", source: "trial", expiry: "2026-12-31T23:59:59Z" });
  // Grants not readable: granted_this_period, without saying whether they are plan or trial points.
  assert.deepEqual(planPointsStatus(canceledYearly, null), { kind: "kept", source: "unknown", expiry: "2027-01-08T08:00:00Z" });
  assert.deepEqual(planPointsStatus(trialCanceled, { plan: 0, trial: 100, known: false }), { kind: "kept", source: "unknown", expiry: "2026-12-31T23:59:59Z" });

  // Free with nothing held, or not loaded: nothing about plan points.
  assert.deepEqual(planPointsStatus(free, heldGrants([], 0, NOW)), { kind: "free" });
  assert.deepEqual(planPointsStatus(free, null), { kind: "free" });
  assert.equal(planPointsStatus(null, planHeld), null);
});

test("point copy speaks of billing periods, not the 1st of the month; X posts stay by calendar month", () => {
  const points = [
    en.usage.intro, en.usage.leftHint(2000, "Jan 15"), en.usage.leftHintTrial(2000), en.usage.leftHintFree, en.usage.usedThisPeriod,
    en.pricing.pointCosts({ report: 20, monitor_run: 5, ask: 5 }), en.pricing.trialNote(3), en.account.credits.historyNote,
    zh.usage.intro, zh.usage.leftHint(2000, "1月15日"), zh.usage.leftHintTrial(2000), zh.usage.leftHintFree, zh.usage.usedThisPeriod,
    zh.pricing.pointCosts({ report: 20, monitor_run: 5, ask: 5 }), zh.pricing.trialNote(3), zh.account.credits.historyNote,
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

test("points still held without a plan are named by source, with no amount", () => {
  for (const t of [billingZh.points.kept, zh.usage.leftHintKept, billingEn.points.kept, en.usage.leftHintKept]) {
    for (const source of ["plan", "trial", "unknown"] as const) assert.doesNotMatch(t(source, "1月8日"), /\d+ ?(点|points)/);
  }
  assert.match(billingZh.points.kept("trial", "1月8日"), /没用完的试用点数/);
  assert.match(billingZh.points.kept("plan", "1月8日"), /没用完的套餐点数/);
  assert.match(billingZh.points.kept("unknown", "1月8日"), /套餐或试用/);
  assert.match(zh.usage.leftHintKept("trial", ""), /试用点数/);
  assert.doesNotMatch(zh.usage.leftHintKept("trial", ""), /套餐或试用/);
  assert.match(en.usage.leftHintKept("trial", "Jan 8"), /unused trial points/);
  assert.match(billingEn.points.kept("unknown", ""), /plan or trial/);
  // Lifetime was paid once: not "set up by us", and no charge to come.
  for (const text of [billingZh.points.lifetime(2000, "1月15日"), zh.usage.leftHintLifetime(2000, "1月15日")]) {
    assert.match(text, /终身版/);
    assert.doesNotMatch(text, /由我们|开通/);
  }
  for (const text of [billingEn.points.lifetime(2000, "Jan 15"), en.usage.leftHintLifetime(2000, "Jan 15")]) {
    assert.match(text, /Lifetime/);
    assert.doesNotMatch(text, /set up by us/);
  }
});

test("the trial offers full plan features using the 100 sign-up points, with no extra trial points", () => {
  assert.match(zh.pricing.trialNote(3), /试用含全部功能，点数使用注册赠送的 100 点/);
  assert.match(zh.pricing.trialNote(3), /第一笔扣款成功后/);
  assert.doesNotMatch(zh.pricing.trialNote(3), /试用期送|含 0 点|试用点数/);
  assert.equal(zh.pricing.trialNote(0), "");

  assert.match(en.pricing.trialNote(3), /full plan features during trial; uses your 100 sign-up points/i);
  assert.doesNotMatch(en.pricing.trialNote(3), /trial points|0 points/i);
  assert.equal(en.pricing.trialNote(0), "");

  assert.equal(zh.pricing.table.trialDays(3), "3 天 · 试用含全部功能，点数使用注册赠送的 100 点");
  assert.equal(en.pricing.table.trialDays(3), "3 days · full plan features; uses your 100 sign-up points");

  for (const text of [
    zh.usage.leftHintTrial(2000), zh.usage.leftHintTrial(0),
    billingZh.points.trial(2000), billingZh.points.trial(0),
    zh.ask.trialPoints(2000), zh.ask.trialPoints(0),
  ]) {
    assert.match(text, /注册赠送的 100 点/, text);
    assert.doesNotMatch(text, /试用点数|含 0 点/, text);
  }
  for (const text of [
    en.usage.leftHintTrial(2000), en.usage.leftHintTrial(0),
    billingEn.points.trial(2000), billingEn.points.trial(0),
    en.ask.trialPoints(2000), en.ask.trialPoints(0),
  ]) {
    assert.match(text, /full plan features/i, text);
    assert.match(text, /100 sign-up points/i, text);
    assert.doesNotMatch(text, /trial points/i, text);
  }

  const faq = (t: typeof en) => t.pricing.faqs.map((f) => f.answer).join(" ");
  assert.doesNotMatch(faq(en), /same points|small number of trial points/);
  assert.match(faq(en), /full plan features during the trial/i);
  assert.doesNotMatch(faq(zh), /点数和监控和所选套餐一样|一小份试用点数/);
  assert.match(faq(zh), /试用含全部功能，点数使用注册赠送的 100 点/);
});

test("referral copy states 100 points each on sign-up and no first-payment reward", () => {
  assert.equal(zh.userMenu.inviteReward, "双方各得 100 点");
  assert.equal(en.userMenu.inviteReward, "+100 points each");
  const zhTexts = [referralsZh.intro, referralsZh.rewardNote, ...referralsZh.invite.steps.map((s) => s.text)];
  const enTexts = [referralsEn.intro, referralsEn.rewardNote, ...referralsEn.invite.steps.map((s) => s.text)];
  for (const text of [...zhTexts, ...enTexts]) {
    assert.doesNotMatch(text, /200/, text);
  }
  assert.match(referralsZh.rewardNote, /100 点/);
  assert.match(referralsZh.rewardNote, /无首次付费奖励/);
  assert.match(referralsEn.rewardNote, /no first-payment reward/i);
  assert.equal(referralsZh.invite.steps.length, 2);
  assert.equal(referralsEn.invite.steps.length, 2);
  assert.match(referralsZh.invite.steps[1].text, /100 点/);
  assert.match(referralsZh.invite.steps[1].text, /无首次付费奖励/);
  assert.match(referralsEn.invite.steps[1].text, /100 more points/i);
});

test("Ask AI copy reflects 5 points per question", () => {
  assert.match(zh.home.ctaText, /问一次 5 点/);
  assert.match(en.home.ctaText, /a question costs 5\b/);
  assert.equal(zh.ask.followUpCost(), "每次约 5 点");
  assert.equal(en.ask.followUpCost(), "~5 points each");
  assert.match(zh.pricing.pointCosts({ report: 20, monitor_run: 5, ask: 5 }), /AI 提问每次 5 点/);
  assert.match(en.pricing.pointCosts({ report: 20, monitor_run: 5, ask: 5 }), /each AI question 5 points\./);
});

test("M1 pricing copy marks Growth and Team as coming soon with their roadmap features", () => {
  assert.equal(zh.pricing.comingSoon, "即将开放");
  assert.equal(en.pricing.comingSoon, "Coming soon");
  assert.equal(zh.pricing.trialCta(3), "开启 3 天免费试用");
  assert.equal(en.pricing.trialCta(3), "Start 3-day free trial");
  assert.match(zh.pricing.tierFeatures.growth.join(" "), /AI 增长计划（单产品）/);
  assert.match(zh.pricing.tierFeatures.growth.join(" "), /MCP \/ API/);
  assert.match(zh.pricing.tierFeatures.team.join(" "), /多成员共享工作区/);
  assert.match(zh.pricing.tierFeatures.team.join(" "), /多产品并发增长计划/);
  assert.match(zh.pricing.tierFeatures.team.join(" "), /更高 MCP \/ API 配额/);
  assert.match(en.pricing.tierFeatures.growth.join(" "), /AI growth plan/i);
  assert.match(en.pricing.tierFeatures.growth.join(" "), /MCP \/ API/i);
  assert.match(en.pricing.tierFeatures.team.join(" "), /multi-member workspace/i);
  assert.match(en.pricing.tierFeatures.team.join(" "), /multi-product growth plans/i);
  assert.match(en.pricing.tierFeatures.team.join(" "), /Higher MCP \/ API quota/i);
});
