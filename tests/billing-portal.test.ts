import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError, type SubscriptionView } from "../lib/api";
import { cardExpired, hasBillingCustomer, invoiceAmountState, paymentAttention, paymentDuePlan, portalFailureKind } from "../lib/billing-portal";
import { billingEn, billingZh } from "../lib/i18n/billing";

const card = { brand: "visa", last4: "4242", exp_month: 4, exp_year: 2028 };
const pro: SubscriptionView = { plan: "pro", status: "active", billing_cycle: "monthly", payment_method: card };

test("the portal entry is for accounts Stripe knows, not free or administrator-granted plans", () => {
  assert.equal(hasBillingCustomer(null), false);
  assert.equal(hasBillingCustomer({ plan: "free", status: "inactive" }), false);
  assert.equal(hasBillingCustomer({ plan: "free", status: "inactive", payment_method: null }), false);
  assert.equal(hasBillingCustomer({ plan: "free", status: "" }), false);
  assert.equal(hasBillingCustomer(pro), true);
  assert.equal(hasBillingCustomer({ ...pro, payment_method: null }), true);
  assert.equal(hasBillingCustomer({ plan: "pro", status: "past_due" }), true);
  assert.equal(hasBillingCustomer({ plan: "pro", status: "canceled" }), true);
  assert.equal(hasBillingCustomer({ plan: "lifetime", status: "active" }), true);
  assert.equal(hasBillingCustomer({ plan: "free", status: "inactive", payment_method: card }), true);
});

test("overdue renewals and unfinished payments ask for payment; others do not", () => {
  for (const status of ["past_due", "unpaid", "payment_failed", " PAST_DUE "]) assert.equal(paymentAttention({ ...pro, status }), "overdue", status);
  assert.equal(paymentAttention({ ...pro, status: "incomplete" }), "pending");
  assert.equal(paymentAttention({ ...pro, pending_payment: { amount_due: 1200, currency: "usd" } }), "pending");
  assert.equal(paymentAttention({ ...pro, status: "past_due", pending_payment: { amount_due: 1200, currency: "usd" } }), "overdue");
  for (const status of ["active", "trialing", "canceling", "canceled", "inactive", "incomplete_expired"]) assert.equal(paymentAttention({ ...pro, status }), null, status);
  assert.equal(paymentAttention(null), null);
});

test("an overdue subscription is named by its plan, not the free membership", () => {
  assert.equal(paymentDuePlan({ plan: "pro", status: "past_due" }), "pro");
  assert.equal(paymentDuePlan({ plan: "free", status: "past_due" }), "");
  assert.equal(paymentDuePlan(null), "");
});

test("portal failures are classified without passing the backend's words on", () => {
  assert.equal(portalFailureKind(new ApiError("unauthorized", 401, 401)), "auth");
  assert.equal(portalFailureKind(new ApiError("billing: no billing customer", 400, 400)), "no_customer");
  assert.equal(portalFailureKind(new ApiError("bad return url", 400, 400)), "other");
  assert.equal(portalFailureKind(new ApiError("stripe: boom", 500, 500)), "other");
  assert.equal(portalFailureKind(new ApiError("", 0, 0)), "network");
  assert.equal(portalFailureKind(new TypeError("Failed to fetch")), "network");
  assert.equal(portalFailureKind(new Error("x")), "other");
  for (const words of [billingEn, billingZh]) {
    for (const kind of ["auth", "no_customer", "network", "other"] as const) {
      assert.ok(words.portal.failures[kind]);
      assert.ok(!/stripe: boom|no billing customer/.test(words.portal.failures[kind]));
    }
  }
});

test("unpaid invoices never show the paid amount of $0.00", () => {
  assert.equal(invoiceAmountState({ status: "paid" }), "amount");
  assert.equal(invoiceAmountState({ status: "no_payment_required" }), "amount");
  for (const status of ["open", "unpaid", "failed", "uncollectible", "draft", "past_due", ""]) assert.equal(invoiceAmountState({ status }), "unpaid", status);
  for (const status of ["void", "canceled"]) assert.equal(invoiceAmountState({ status }), "none", status);
  assert.equal(billingEn.history.unpaidAmount, "Unpaid");
  assert.equal(billingZh.history.unpaidAmount, "未付");
});

test("a card is expired only after its expiry month", () => {
  const now = new Date(2026, 11, 8);
  assert.equal(cardExpired({ exp_month: 12, exp_year: 2026 }, now), false);
  assert.equal(cardExpired({ exp_month: 11, exp_year: 2026 }, now), true);
  assert.equal(cardExpired({ exp_month: 1, exp_year: 2027 }, now), false);
  assert.equal(cardExpired({ exp_month: 0, exp_year: 0 }, now), false);
  assert.equal(cardExpired(null, now), false);
});

test("card copy in both languages", () => {
  assert.equal(billingEn.portal.expires(4, 2028), "Expires 04/28");
  assert.equal(billingZh.portal.card("Visa", "4242"), "Visa 尾号 4242");
  assert.match(billingZh.portal.overdueText("Growth"), /更新付款方式/);
});
