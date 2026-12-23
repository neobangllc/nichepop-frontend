import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError, type SubscriptionView } from "../lib/api";
import { cardExpired, hasBillingCustomer, isPortalReturn, markPortalOpened, overdueStep, portalReturnURL, takePortalOpened, invoiceAmountState, payInvoiceURL, portalFailureKind } from "../lib/billing-portal";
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

test("the pay link is the backend's when given, else the invoice Stripe names, Stripe hosts only", () => {
  const stripe: SubscriptionView = { ...pro, pending_payment: { amount_due: 1200, currency: "usd", invoice_url: "https://invoice.stripe.com/i/a" } };
  assert.equal(payInvoiceURL({ pay_url: "https://invoice.stripe.com/i/b" }, stripe), "https://invoice.stripe.com/i/b");
  assert.equal(payInvoiceURL({ pay_url: null }, stripe), "https://invoice.stripe.com/i/a");
  assert.equal(payInvoiceURL({ pay_url: "https://evil.test/x" }, pro), null);
  assert.equal(payInvoiceURL(null, null), null);
});

test("portal failures are classified without passing the backend's words on", () => {
  assert.equal(portalFailureKind(new ApiError("unauthorized", 401, 401)), "auth");
  assert.equal(portalFailureKind(new ApiError("billing: no billing customer", 400, 400)), "no_customer");
  assert.equal(portalFailureKind(new ApiError("bad return url", 400, 400)), "other");
  assert.equal(portalFailureKind(new ApiError("stripe: boom", 500, 500)), "other");
  assert.equal(portalFailureKind(new ApiError("", 0, 0)), "unreachable");
  assert.equal(portalFailureKind(new TypeError("Failed to fetch")), "unreachable");
  assert.equal(portalFailureKind(new Error("x")), "other");
  for (const words of [billingEn, billingZh]) {
    for (const kind of ["auth", "no_customer", "unreachable", "other"] as const) {
      assert.ok(words.portal.failures[kind]);
      assert.ok(!/stripe: boom|no billing customer/.test(words.portal.failures[kind]));
    }
  }
});

test("unpaid invoices never show the paid amount of $0.00", () => {
  assert.equal(invoiceAmountState({ status: "paid" }), "amount");
  assert.equal(invoiceAmountState({ status: "no_payment_required" }), "amount");
  for (const status of ["open", "unpaid", "failed", "uncollectible", "past_due", ""]) assert.equal(invoiceAmountState({ status }), "unpaid", status);
  for (const status of ["void", "canceled", "draft"]) assert.equal(invoiceAmountState({ status }), "none", status);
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
  assert.match(billingZh.portal.overdueText("Growth"), /付清后马上恢复 Growth/);
});

test("a first payment that failed is not called a renewal (#94)", () => {
  assert.doesNotMatch(billingZh.portal.firstFailedTitle + billingZh.portal.firstFailedText("Starter"), /续费/);
  assert.doesNotMatch(billingEn.portal.firstFailedTitle + billingEn.portal.firstFailedText("Starter"), /renew/i);
  assert.match(billingZh.portal.overdueText("Starter"), /续费/);
});

test("overdue copy never says access is kept until a date (#94)", () => {
  for (const words of [billingEn, billingZh]) {
    const overdue = [words.portal.overdueText("Starter"), words.portal.firstFailedText("Starter"), words.portal.overdueStatus("Starter"), words.cancelNowText, words.cancelNowTitle]
    for (const text of overdue) assert.doesNotMatch(text, /权益保留至|access continues|stays available/i, text);
  }
  assert.match(billingZh.cancelNowText, /马上结束/);
  assert.match(billingZh.cancelNowText, /不再扣款/);
  assert.match(billingEn.cancelNowText, /right away/);
  assert.match(billingEn.cancelNowText, /nothing more will be charged/);
});

test("the start-paid-plan dialog says a failed charge leaves the trial as it is (#94)", () => {
  assert.match(billingZh.endTrial.chargeNotice, /扣款失败不影响试用/);
  assert.match(billingEn.endTrial.chargeNotice, /your trial is not affected/);
  assert.match(billingZh.endTrial.paymentFailedBody, /试用照常进行/);
});

test("a failed start-paid-plan charge points at the Complete payment button the pages have (batch 12-23 C)", () => {
  for (const [dict, done] of [[billingZh, "这次付款没完成"], [billingEn, "This payment isn’t finished"]] as const) {
    // The dialog's button and the billing page's banner carry the same words, and the copy names them.
    assert.equal(dict.endTrial.completePayment, dict.portal.completePayment);
    assert.ok(dict.endTrial.paymentFailedBody.includes(dict.portal.completePayment), dict.endTrial.paymentFailedBody);
    assert.equal(dict.endTrial.paymentFailedTitle, done);
    assert.equal(dict.endTrial.paymentFailedTitle, dict.portal.pendingTitle);
    // No "try again": the page offers no second "Start paid plan now" while the payment is pending.
    assert.doesNotMatch(dict.endTrial.paymentFailedBody, /重试|try again/i);
  }
  assert.match(billingZh.endTrial.paymentFailedBody, /换一张卡/);
  assert.match(billingEn.endTrial.paymentFailedBody, /another card/);
});

test("the portal comes back to /billing marked as a return", () => {
  assert.equal(portalReturnURL("https://nichepop.app"), "https://nichepop.app/billing?portal=return");
  assert.equal(portalReturnURL("http://localhost:3000/"), "http://localhost:3000/billing?portal=return");
  assert.equal(isPortalReturn("?portal=return"), true);
  assert.equal(isPortalReturn("?checkout=success&portal=return"), true);
  assert.equal(isPortalReturn("?portal=1"), false);
  assert.equal(isPortalReturn(""), false);
});

test("a Back-button return is recognised once, and storage failures are harmless", () => {
  const map = new Map<string, string>();
  const storage = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k) };
  assert.equal(takePortalOpened(storage), false);
  markPortalOpened(storage);
  assert.equal(takePortalOpened(storage), true);
  assert.equal(takePortalOpened(storage), false);
  const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); }, removeItem: () => { throw new Error("blocked"); } };
  assert.doesNotThrow(() => markPortalOpened(broken));
  assert.equal(takePortalOpened(broken), false);
  assert.equal(takePortalOpened(null), false);
});

test("overdue asks for both steps first, then only the payment still missing after a portal visit", () => {
  assert.equal(overdueStep("overdue", false), "steps");
  assert.equal(overdueStep("overdue", true), "pay_remaining");
  assert.equal(overdueStep("pending", true), null);
  assert.equal(overdueStep(null, true), null);
});

test("overdue copy names both steps with the portal's own buttons, and the return copy does not repeat it", () => {
  const [zhCard, zhPay] = billingZh.portal.overdueSteps;
  assert.match(zhCard, /钱包/);
  assert.match(zhPay, /未结账单/);
  assert.match(zhPay, /立即支付/);
  assert.match(zhPay, /只换卡不会自动付清/);
  const [enCard, enPay] = billingEn.portal.overdueSteps;
  assert.match(enCard, /new card/);
  assert.match(enPay, /Pay button/);
  assert.match(enPay, /Changing the card alone doesn’t pay it/);
  for (const words of [billingEn, billingZh]) {
    assert.equal(words.portal.overdueSteps.length, 2);
    assert.notEqual(words.portal.remainingText, words.portal.overdueText("Growth"));
    assert.notEqual(words.portal.payRemaining, words.portal.updateAndPay);
    assert.doesNotMatch(words.portal.overdueText("Growth"), /update your payment method\.|请更新付款方式。/);
  }
  assert.match(billingZh.portal.remainingText, /^卡已更新的话，还需要付清没付的那一期/);
  assert.match(billingEn.portal.remainingText, /^If you’ve updated your card, you still need to pay the missed period/);
});

test("no answer from the service is not blamed on the reader's network", () => {
  assert.doesNotMatch(billingZh.portal.failures.unreachable, /网络/);
  assert.doesNotMatch(billingEn.portal.failures.unreachable, /connection/);
  // A system problem says the one line (task #55, item 15).
  assert.equal(billingZh.portal.failures.unreachable, "出错了，请稍后再试。");
});
