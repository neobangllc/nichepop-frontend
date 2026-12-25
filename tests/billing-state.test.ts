import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CHECKOUT_REFRESH_DELAYS_MS,
  asksForUnpaidInvoices,
  canSubscription,
  checkoutReturnStatus,
  hasOngoingRecurringSubscription,
  isCanceledSubscription,
  isOngoingSubscription,
  isTrialSubscription,
  parseCreditsQuantity,
  paymentAttention,
  stripeInvoiceURL,
  subscribedPlan,
  subscriptionActions,
  subscriptionDate,
  subscriptionUpgradeAction,
} from "../lib/billing-state";
import { accountSubscription } from "./fixtures/subscription";

test("the plan button follows the actions the backend offers", () => {
  assert.equal(subscriptionUpgradeAction(accountSubscription("free")), "pricing");
  assert.equal(subscriptionUpgradeAction(accountSubscription("free", { has_subscribed: true })), "pricing");
  for (const state of ["trialing", "active"] as const) assert.equal(subscriptionUpgradeAction(accountSubscription(state)), "change", state);
  // Overdue and canceled renewals change nothing until paid or resumed.
  assert.equal(subscriptionUpgradeAction(accountSubscription("past_due")), null);
  for (const state of ["trialing", "active"] as const) assert.equal(subscriptionUpgradeAction(accountSubscription(state, { canceled: true })), null, state);
  assert.equal(subscriptionUpgradeAction(accountSubscription("ended")), "pricing");
});

test("lifetime disables upgrades; an unknown state waits", () => {
  assert.equal(subscriptionUpgradeAction(accountSubscription("free", { entitled_plan: " Lifetime " })), "lifetime");
  assert.equal(subscriptionUpgradeAction(null), "loading");
  assert.equal(subscriptionUpgradeAction(undefined), "loading");
});

test("a pending payment shows the backend's actions as they are, cancel included (owner 12-25)", () => {
  const pending = accountSubscription("trialing", {
    pending_payment: { reason: "end_trial", expires_at: null, amount: 4900, currency: "usd" },
  });
  assert.deepEqual(subscriptionActions(pending), ["manage_payment_method", "cancel", "complete_payment"]);
  // No second filter on the frontend: whatever the backend sends is what shows.
  assert.deepEqual(subscriptionActions({ ...pending, actions: ["change_plan", "complete_payment"] }), ["change_plan", "complete_payment"]);
  assert.equal(canSubscription(pending, "start_paid_now"), false);
  assert.equal(subscriptionUpgradeAction(pending), null);
  assert.equal(paymentAttention(pending), "pending");
  // Still a trial: the failed charge did not end it.
  assert.equal(isTrialSubscription(pending), true);
});

test("past_due asks for payment and is not an ongoing subscription", () => {
  const overdue = accountSubscription("past_due");
  assert.equal(paymentAttention(overdue), "overdue");
  assert.equal(isOngoingSubscription(overdue), false);
  assert.deepEqual(subscriptionActions(overdue), ["update_payment_and_pay", "cancel_now"]);
  assert.equal(subscribedPlan(overdue), "starter");
  assert.equal(subscriptionDate(overdue), "2027-01-03T08:19:00Z");
  assert.equal(subscriptionDate(accountSubscription("past_due", { auto_cancel_at: null })), null);
});

test("state helpers", () => {
  for (const canceled of [false, true]) for (const state of ["trialing", "active"] as const) assert.equal(isOngoingSubscription(accountSubscription(state, { canceled })), true, state);
  assert.equal(isOngoingSubscription(accountSubscription("free")), false);
  assert.equal(isOngoingSubscription(accountSubscription("ended")), false);
  assert.equal(isOngoingSubscription(null), false);
  assert.equal(isCanceledSubscription(accountSubscription("trialing", { canceled: true })), true);
  assert.equal(isCanceledSubscription(accountSubscription("active", { canceled: true })), true);
  assert.equal(isCanceledSubscription(accountSubscription("active")), false);
  assert.equal(subscriptionDate(accountSubscription("trialing")), "2026-12-23T08:16:00Z");
  assert.equal(subscriptionDate(accountSubscription("active", { canceled: true })), "2027-01-20T08:19:00Z");
  assert.equal(subscriptionDate(accountSubscription("free")), null);
  assert.equal(paymentAttention(accountSubscription("active")), null);
  assert.equal(paymentAttention(null), null);
  assert.deepEqual(subscriptionActions(accountSubscription("free", { actions: undefined as never })), []);
});

test("Stripe's subscription still counts as running for the change and cancel steps", () => {
  for (const status of ["trialing", "active", "past_due", "canceling", "incomplete", "payment_failed", ""]) {
    assert.equal(hasOngoingRecurringSubscription({ plan: "pro", status }), true, status || "empty status");
  }
  assert.equal(hasOngoingRecurringSubscription(null), false);
  assert.equal(hasOngoingRecurringSubscription({ plan: "free", status: "inactive" }), false);
  assert.equal(hasOngoingRecurringSubscription({ plan: "lifetime", status: "active" }), false);
  for (const status of ["canceled", "inactive", "expired", "ended", "incomplete_expired"]) {
    assert.equal(hasOngoingRecurringSubscription({ plan: "starter", status }), false, status);
  }
});

test("credits quantity accepts only whole numbers from 1 through 100", () => {
  assert.equal(parseCreditsQuantity("1"), 1);
  assert.equal(parseCreditsQuantity(" 100 "), 100);
  for (const value of ["", "0", "101", "1.5", "1e2", "-1", "not-a-number"]) {
    assert.equal(parseCreditsQuantity(value), null, value);
  }
});

test("checkout return parsing accepts only supported terminal values", () => {
  assert.equal(checkoutReturnStatus("?checkout=success"), "success");
  assert.equal(checkoutReturnStatus("?source=stripe&checkout=CANCELLED"), "cancelled");
  assert.equal(checkoutReturnStatus("?checkout=pending"), null);
  assert.equal(checkoutReturnStatus(""), null);
});

test("checkout refresh uses a bounded backoff window", () => {
  assert.deepEqual(CHECKOUT_REFRESH_DELAYS_MS, [0, 1000, 2000, 4000, 8000]);
  assert.ok(CHECKOUT_REFRESH_DELAYS_MS.length <= 5);
});

test("payment links accept only Stripe hosted invoices", () => {
  assert.equal(stripeInvoiceURL("https://invoice.stripe.com/i/test"), "https://invoice.stripe.com/i/test");
  assert.equal(stripeInvoiceURL("javascript:alert(1)"), null);
  assert.equal(stripeInvoiceURL("https://invoice.stripe.com.evil.test/test"), null);
  assert.equal(stripeInvoiceURL("https://user:pass@invoice.stripe.com/test"), null);
});

test("an ended subscription no longer points at unpaid invoices (#94 A, owner 12-08)", () => {
  assert.equal(asksForUnpaidInvoices(accountSubscription("ended")), false);
  assert.equal(asksForUnpaidInvoices(accountSubscription("ended", { pay_url: "https://invoice.stripe.com/i/old" })), false);
  assert.equal(asksForUnpaidInvoices(accountSubscription("free")), false);
  assert.equal(asksForUnpaidInvoices(null), false);
  for (const state of ["past_due", "active", "trialing"] as const) assert.equal(asksForUnpaidInvoices(accountSubscription(state)), true, state);
  assert.equal(asksForUnpaidInvoices(accountSubscription("active", { canceled: true })), true);
});
