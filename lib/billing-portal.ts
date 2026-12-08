// Who gets the "Manage payment method" entry on /billing, when the page asks
// for payment, and what to say when Stripe's customer portal will not open.

import { ApiError, type InvoiceItem, type SubscriptionView } from "./api";

const OVERDUE_STATUSES = new Set(["past_due", "unpaid", "payment_failed"]);

/**
 * Whether the account has a Stripe customer, so the customer portal can open.
 * The API does not say so directly: `/stripe/subscription` returns
 * `{ plan: "free", status: "inactive" }` with no card for anyone without one
 * (free users and plans an administrator granted), and a card or any other
 * status only once Stripe knows the customer (a subscription, past or present,
 * or a lifetime purchase).
 */
export function hasBillingCustomer(subscription: SubscriptionView | null | undefined): boolean {
  if (!subscription) return false;
  if (subscription.payment_method) return true;
  const status = subscription.status.trim().toLowerCase();
  return status !== "" && status !== "inactive";
}

/** A card past its expiry month (exp_month is 1–12); unknown dates are not called expired. */
export function cardExpired(card: { exp_month: number; exp_year: number } | null | undefined, now = new Date()): boolean {
  if (!card || !(card.exp_month >= 1 && card.exp_month <= 12) || !(card.exp_year > 0)) return false;
  return card.exp_year * 12 + card.exp_month < now.getFullYear() * 12 + now.getMonth() + 1;
}

/** "overdue": a renewal charge failed. "pending": a payment was started but not finished. */
export type PaymentAttention = "overdue" | "pending" | null;

export function paymentAttention(subscription: SubscriptionView | null | undefined): PaymentAttention {
  if (!subscription) return null;
  const status = subscription.status.trim().toLowerCase();
  if (OVERDUE_STATUSES.has(status)) return "overdue";
  if (status === "incomplete" || subscription.pending_payment) return "pending";
  return null;
}

/** The plan to name while a payment is due: the subscribed plan, since membership reads free until it is paid. */
export function paymentDuePlan(subscription: SubscriptionView | null | undefined): string {
  const plan = subscription?.plan.trim().toLowerCase() || "";
  return plan && plan !== "free" ? plan : "";
}

/** Why the portal did not open; the page words it (lib/i18n/billing.ts portal.failures). */
export type PortalFailureKind = "auth" | "no_customer" | "network" | "other";

/** The backend's own words never reach the page, only the kind. */
export function portalFailureKind(error: unknown): PortalFailureKind {
  if (error instanceof ApiError) {
    if (error.status === 401 || error.code === 401) return "auth";
    if (error.status === 400 && /no billing customer/i.test(error.message)) return "no_customer";
    if (error.status === 0) return "network";
    return "other";
  }
  return error instanceof TypeError ? "network" : "other";
}

/**
 * Whether an invoice's amount can be shown. `amount_usd` is the amount paid
 * (go-modules#46), so an invoice that was not paid reads $0.00: show "unpaid"
 * for one that still asks for money and nothing for a draft or one that never will.
 */
export function invoiceAmountState(invoice: Pick<InvoiceItem, "status">): "amount" | "unpaid" | "none" {
  const status = invoice.status.trim().toLowerCase();
  if (status === "paid" || status === "no_payment_required") return "amount";
  if (["void", "canceled", "cancelled", "deleted", "draft"].includes(status)) return "none";
  return "unpaid";
}
