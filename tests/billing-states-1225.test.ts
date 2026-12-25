import assert from "node:assert/strict";
import { test } from "node:test";
import { accountPlanRestriction, billingButtons, billingFailureText, billingPrimaryAction, cancelFailure, subscriptionStatusText, subscriptionTag, type BillingButton } from "../lib/billing-presentation";
import { asksForUnpaidInvoices, paymentAttention, pendingPaymentNote, subscriptionLine, type AccountSubscription } from "../lib/billing-state";
import { billingEn, billingZh } from "../lib/i18n/billing";
import { planPointsStatus } from "../lib/account";
import { ApiError } from "../lib/api";
import { initialBillingSection } from "../lib/billing-selection";
import { planAction, subscribeWording, subscriberNote } from "../lib/plans";
import { accountSubscription, contractActions, pendingPayment, PERIOD_END, TRIAL_END } from "./fixtures/subscription";

/**
 * Owner 12-25 (billing-states-1225/contract.md): every stage × cancel_at × pending payment, with the
 * backend's actions as the contract computes them, and what the billing page then shows.
 */
type Case = {
  name: string;
  subscription: AccountSubscription;
  buttons: BillingButton[];
  tag: string | null;
  line: ReturnType<typeof subscriptionLine>;
  pending: ReturnType<typeof pendingPaymentNote>;
};

const cases: Case[] = [
  { name: "free", subscription: accountSubscription("free"), buttons: ["subscribe"], tag: null, line: null, pending: null },
  { name: "ended", subscription: accountSubscription("ended"), buttons: ["resubscribe"], tag: "已结束", line: null, pending: null },
  { name: "past_due", subscription: accountSubscription("past_due"), buttons: ["cancel_now", "update_payment_and_pay"], tag: "逾期", line: null, pending: null },
  {
    name: "trialing, renews", subscription: accountSubscription("trialing"),
    buttons: ["start_paid_now", "change_plan", "cancel", "manage_payment_method"], tag: "试用中", line: { kind: "trial", date: TRIAL_END }, pending: null,
  },
  {
    name: "trialing, canceled", subscription: accountSubscription("trialing", { canceled: true }),
    buttons: ["start_paid_now", "resume", "manage_payment_method"], tag: "试用中", line: { kind: "trial_canceled", date: TRIAL_END }, pending: null,
  },
  {
    name: "trialing, renews, pending", subscription: accountSubscription("trialing", { pending_payment: pendingPayment("end_trial") }),
    buttons: ["cancel", "complete_payment", "manage_payment_method"], tag: "试用中", line: { kind: "trial", date: TRIAL_END }, pending: { kind: "trial", date: TRIAL_END },
  },
  {
    name: "trialing, canceled, pending", subscription: accountSubscription("trialing", { canceled: true, pending_payment: pendingPayment("end_trial") }),
    buttons: ["complete_payment", "manage_payment_method"], tag: "试用中", line: { kind: "trial_canceled", date: TRIAL_END }, pending: { kind: "trial_canceled", date: TRIAL_END },
  },
  {
    name: "active, renews", subscription: accountSubscription("active"),
    buttons: ["change_plan", "cancel", "manage_payment_method"], tag: "生效中", line: { kind: "renews", date: PERIOD_END }, pending: null,
  },
  {
    name: "active, canceled", subscription: accountSubscription("active", { canceled: true }),
    buttons: ["resume", "manage_payment_method"], tag: "生效中", line: { kind: "canceled", date: PERIOD_END }, pending: null,
  },
  {
    name: "active, renews, pending", subscription: accountSubscription("active", { pending_payment: pendingPayment("change_plan") }),
    buttons: ["cancel", "complete_payment", "manage_payment_method"], tag: "生效中", line: { kind: "renews", date: PERIOD_END }, pending: { kind: "change_plan" },
  },
  {
    name: "active, canceled, pending", subscription: accountSubscription("active", { canceled: true, pending_payment: pendingPayment("change_plan") }),
    buttons: ["complete_payment", "manage_payment_method"], tag: "生效中", line: { kind: "canceled", date: PERIOD_END }, pending: { kind: "change_plan" },
  },
  {
    name: "lifetime", subscription: accountSubscription("active", { plan: "lifetime", entitled_plan: "lifetime", interval: null }),
    buttons: [], tag: "生效中", line: null, pending: null,
  },
];

for (const c of cases) {
  test(`billing page for ${c.name}: buttons, tag, line, pending note`, () => {
    assert.deepEqual(billingButtons(c.subscription), c.buttons, "buttons");
    assert.equal(subscriptionStatusText(c.subscription.state)?.zh ?? null, c.tag, "tag");
    assert.deepEqual(subscriptionLine(c.subscription), c.line, "line");
    assert.deepEqual(pendingPaymentNote(c.subscription), c.pending, "pending note");
  });
}

test("the contract's actions rules (as the fixture applies them) match the contract's wording", () => {
  assert.deepEqual(contractActions({ state: "active", plan: "lifetime" }), []);
  // Canceled: resume instead of cancel, and no plan change.
  assert.deepEqual(contractActions({ state: "active", cancel_at: PERIOD_END }), ["manage_payment_method", "resume"]);
  // Pending: complete_payment added; start_paid_now, change_plan, resume removed; cancel and the card kept.
  assert.deepEqual(contractActions({ state: "trialing", pending: true }), ["manage_payment_method", "cancel", "complete_payment"]);
  assert.deepEqual(contractActions({ state: "ended" }), ["subscribe"]);
});

test("the frontend shows whatever actions the backend sends, with no filter of its own", () => {
  const odd = accountSubscription("trialing", { pending_payment: pendingPayment(), actions: ["start_paid_now", "change_plan", "complete_payment"] });
  assert.deepEqual(billingButtons(odd), ["start_paid_now", "change_plan", "complete_payment"]);
  assert.deepEqual(billingButtons(accountSubscription("active", { actions: [] })), []);
  assert.deepEqual(billingButtons(null), []);
});

test("ended: Subscribe again, and no old invoice to pay (owner 12-08)", () => {
  const ended = accountSubscription("ended", { pay_url: "https://invoice.stripe.com/i/old" });
  assert.equal(billingPrimaryAction(ended), "resubscribe");
  assert.equal(paymentAttention(ended), null);
  assert.equal(asksForUnpaidInvoices(ended), false);
  // A pending payment never shows outside trialing / active, even if one came through.
  assert.equal(pendingPaymentNote(accountSubscription("ended", { pending_payment: pendingPayment() })), null);
  assert.equal(paymentAttention(accountSubscription("past_due", { pending_payment: pendingPayment() })), "overdue");
});

test("a canceled subscription's date is cancel_at", () => {
  const early = "2027-01-05T00:00:00Z";
  assert.deepEqual(subscriptionLine(accountSubscription("active", { cancel_at: early })), { kind: "canceled", date: early });
  assert.deepEqual(subscriptionLine(accountSubscription("trialing", { cancel_at: early })), { kind: "trial_canceled", date: early });
});

test("copy: the tag names the stage; cancel_at and the pending box add a sentence (zh and en)", () => {
  assert.deepEqual(
    (["free", "trialing", "active", "past_due", "ended"] as const).map((state) => subscriptionStatusText(state)?.en ?? null),
    [null, "Trial", "Active", "Past due", "Ended"],
  );
  assert.equal(billingZh.state.canceled("1月20日"), "已取消，1月20日 结束，不再扣款");
  assert.equal(billingZh.state.trialCanceled("12月23日"), "已取消，试用到 12月23日 结束，不会扣款");
  assert.equal(billingZh.portal.pendingTrial("12月23日"), "试用到 12月23日 结束时会用当前的卡自动扣款；想现在开始，换卡后再点「完成付款」。");
  assert.ok(billingZh.portal.pendingTrialCanceled("12月23日").includes("不会扣款"));
  assert.ok(billingEn.state.canceled("Jan 20").includes("no further charges"));
  assert.ok(billingEn.portal.pendingTrial("Dec 23").includes("Complete payment"));
  assert.equal(billingZh.cancelConfirmPending, "这笔没完成的付款会作废。");
});

test("cancelling gets 409 subscription_change_pending: the payment status just changed (go-modules#80)", () => {
  const failure = cancelFailure("subscription_change_pending");
  assert.equal(failure?.reason, "cancel_payment_changed");
  const copy = billingFailureText(failure!.kind, failure!.reason);
  assert.equal(copy.title.zh, "付款状态刚刚变了");
  assert.equal(copy.message.zh, "已刷新订阅，请核对后再试。");
  assert.equal(copy.title.en, "The payment status just changed");
  assert.equal(cancelFailure("something_else"), null);
  assert.equal(cancelFailure(undefined), null);
});

test("ended across the other pages: pricing cards, opening section, points, restriction", () => {
  const ended = accountSubscription("ended", { has_subscribed: false });
  // Pricing cards: buy again, worded "subscribe again" (no trial), never "current".
  assert.equal(planAction("starter", "monthly", ended), "subscribe");
  assert.equal(subscribeWording(ended, 7), "resubscribe");
  assert.equal(subscriberNote(ended), null);
  // Billing opens the plans; buying goes to checkout, not the change dialog.
  assert.equal(initialBillingSection(null, ended), "plans");
  // Points: no plan points promised.
  const points = planPointsStatus({ subscription: ended, period_end: "2027-01-01T00:00:00Z", credits: { balance: 0, monthly: 0, used_this_period: 0, granted_this_period: 0 } } as never);
  assert.deepEqual(points, { kind: "free" });
  // A stray pending payment on an ended subscription asks for nothing.
  assert.equal(accountPlanRestriction(accountSubscription("ended", { pending_payment: pendingPayment() })), null);
});

test("a trial whose pending payment is a plan change keeps the plan-change wording", () => {
  assert.deepEqual(pendingPaymentNote(accountSubscription("trialing", { pending_payment: pendingPayment("change_plan") })), { kind: "change_plan" });
  assert.ok(billingEn.portal.pendingTrialCanceled("Dec 23").includes("won’t be charged"));
  assert.ok(billingEn.state.trialCanceled("Dec 23").startsWith("Canceled."));
});

test("the cancel 409 reaches the page through ApiError.reason", () => {
  const error = new ApiError("conflict", 409, 409, { reason: "subscription_change_pending" });
  assert.equal(cancelFailure(error.reason)?.reason, "cancel_payment_changed");
  assert.equal(cancelFailure(new ApiError("x", 500, 500, {}).reason), null);
});

test("an administrator's plan over an ended or free subscription shows no stage tag (integration 12-25)", () => {
  const granted = accountSubscription("ended", { plan: null, entitled_plan: "pro", has_subscribed: true, actions: ["subscribe"] });
  assert.equal(subscriptionTag(granted), null);
  assert.equal(subscriptionTag(accountSubscription("free", { entitled_plan: "pro" })), null);
  // "Subscribe again" stays.
  assert.deepEqual(billingButtons(granted), ["resubscribe"]);
  // Without a granted plan the stage still shows.
  assert.equal(subscriptionTag(accountSubscription("ended"))?.zh, "已结束");
  assert.equal(subscriptionTag(accountSubscription("free")), null);
  assert.equal(subscriptionTag(accountSubscription("trialing"))?.zh, "试用中");
  assert.equal(subscriptionTag(accountSubscription("past_due"))?.zh, "逾期");
  assert.equal(subscriptionTag(null), null);
});

test("past_due's cancel_now button says End subscription", () => {
  assert.equal(billingZh.endSubscription, "结束订阅");
  assert.equal(billingEn.endSubscription, "End subscription");
  assert.deepEqual(billingButtons(accountSubscription("past_due")), ["cancel_now", "update_payment_and_pay"]);
});
