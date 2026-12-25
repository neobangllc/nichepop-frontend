import type { SubscriptionView } from "./api";

/**
 * The account's subscription as the backend works it out (GET /usage and GET
 * /account/membership `subscription`). It is the only source for what the
 * pages say about the plan and which billing actions they offer: Stripe's own
 * status (GET /stripe/subscription) is never read for that.
 */
export type SubscriptionState = "free" | "trialing" | "active" | "past_due" | "ended";

export type SubscriptionAction =
  | "start_paid_now"
  | "change_plan"
  | "cancel"
  | "resume"
  | "manage_payment_method"
  | "update_payment_and_pay"
  | "cancel_now"
  | "complete_payment"
  | "subscribe";

/** A plan change or "start paid plan now" whose payment has not gone through: the change has not happened yet. */
export type PendingSubscriptionPayment = {
  reason: "end_trial" | "change_plan";
  /** When the unpaid invoice is voided: 23 hours after it was made, or the trial's end if that comes first. */
  expires_at: string | null;
  /** Minor currency units. */
  amount: number;
  currency: string;
};

export type AccountSubscription = {
  /**
   * The stage (owner 12-25): free (never subscribed), trialing, active, past_due, or ended (subscribed
   * before and over now). Whether it renews is `cancel_at`, a payment not yet made is `pending_payment`.
   */
  state: SubscriptionState;
  /** The plan subscribed to (still the plan while past_due); null without a subscription. */
  plan: string | null;
  /** The plan the account has now (an administrator's or lifetime plan too). */
  entitled_plan: string;
  interval: "monthly" | "yearly" | null;
  trial_end: string | null;
  /** End of the current period. */
  period_end: string | null;
  /** trialing / active only: canceled, it ends then and nothing more is charged. Null: it renews. */
  cancel_at: string | null;
  overdue_since: string | null;
  /** past_due: about when Stripe's last retry happens and the subscription ends; null when not known. */
  auto_cancel_at: string | null;
  has_subscribed: boolean;
  /** past_due on the first charge after a trial: not a renewal. */
  first_payment_failed: boolean;
  /** trialing / active only. */
  pending_payment: PendingSubscriptionPayment | null;
  /** Where the unpaid invoice is paid (Stripe's invoice page), when the backend gives it. */
  pay_url?: string | null;
  /** What may be done now, as the backend works it out; the pages show exactly these. */
  actions: SubscriptionAction[];
};

/** The actions the backend offers. Shown as they are: the backend has already left out what a pending payment or a cancellation rules out. */
export function subscriptionActions(subscription: AccountSubscription | null | undefined): SubscriptionAction[] {
  if (!subscription) return [];
  return Array.isArray(subscription.actions) ? subscription.actions : [];
}

export function canSubscription(subscription: AccountSubscription | null | undefined, action: SubscriptionAction): boolean {
  return subscriptionActions(subscription).includes(action);
}

/** A subscription that has not ended and is paid up (a trial counts): it can be changed rather than bought again. */
export function isOngoingSubscription(subscription: AccountSubscription | null | undefined): boolean {
  return subscription?.state === "trialing" || subscription?.state === "active";
}

export function isTrialSubscription(subscription: AccountSubscription | null | undefined): boolean {
  return subscription?.state === "trialing";
}

function isLifetimeSubscription(subscription: AccountSubscription | null | undefined): boolean {
  return (subscription?.plan || "").trim().toLowerCase() === "lifetime" || (subscription?.entitled_plan || "").trim().toLowerCase() === "lifetime";
}

/** Canceled: a trial or paid period that ends at `cancel_at` and is not charged again. */
export function isCanceledSubscription(subscription: AccountSubscription | null | undefined): boolean {
  return isOngoingSubscription(subscription) && Boolean(subscription?.cancel_at);
}

/** The date the state's line is about: the cancellation's end when canceled, the trial's end in a trial, the period's end, or past_due's expected end. */
export function subscriptionDate(subscription: AccountSubscription | null | undefined): string | null {
  if (!subscription) return null;
  if (isCanceledSubscription(subscription)) return subscription.cancel_at;
  if (isTrialSubscription(subscription)) return subscription.trial_end || subscription.period_end;
  if (subscription.state === "active") return subscription.period_end;
  if (subscription.state === "past_due") return subscription.auto_cancel_at;
  return null;
}

/**
 * The line under the stage tag (owner 12-25): a trial that will be charged at its end, one that is canceled,
 * an active plan that renews, or one that is canceled. None for lifetime (nothing renews or ends) and for
 * free, past_due (its own lines) and ended.
 */
export type SubscriptionLine = { kind: "trial" | "trial_canceled" | "renews" | "canceled"; date: string };

export function subscriptionLine(subscription: AccountSubscription | null | undefined): SubscriptionLine | null {
  if (!subscription || !isOngoingSubscription(subscription) || isLifetimeSubscription(subscription)) return null;
  const date = subscriptionDate(subscription);
  if (!date) return null;
  const canceled = isCanceledSubscription(subscription);
  if (isTrialSubscription(subscription)) return { kind: canceled ? "trial_canceled" : "trial", date };
  return { kind: canceled ? "canceled" : "renews", date };
}

/**
 * What the pending-payment box says (owner 12-25): a trial whose "start paid plan now" was not paid says what
 * happens at the trial's end (charged with the current card, or not at all when canceled) and how to start
 * now; otherwise the payment's reason. Null without a pending payment shown.
 */
export type PendingPaymentNote =
  | { kind: "trial" | "trial_canceled"; date: string }
  | { kind: "end_trial" | "change_plan" };

export function pendingPaymentNote(subscription: AccountSubscription | null | undefined): PendingPaymentNote | null {
  if (paymentAttention(subscription) !== "pending" || !subscription?.pending_payment) return null;
  const reason = subscription.pending_payment.reason === "end_trial" ? "end_trial" : "change_plan";
  const trialEnd = isTrialSubscription(subscription) ? subscription.trial_end : null;
  if (reason === "end_trial" && trialEnd) return { kind: isCanceledSubscription(subscription) ? "trial_canceled" : "trial", date: trialEnd };
  return { kind: reason };
}

/** What needs paying: "overdue" (past_due) or "pending" (a change or "start paid plan now" not yet paid). */
export type PaymentAttention = "overdue" | "pending" | null;

export function paymentAttention(subscription: AccountSubscription | null | undefined): PaymentAttention {
  if (!subscription) return null;
  if (subscription.state === "past_due") return "overdue";
  if (subscription.pending_payment && isOngoingSubscription(subscription)) return "pending";
  return null;
}

/**
 * Whether the page may point at unpaid invoices (the payment history's "some invoices are unpaid" note
 * and its pay link): only while there is a subscription to pay for. Not when never subscribed, and not
 * once it has ended: its unpaid invoices are voided and paying one would bring nothing back (owner 12-08).
 * Unknown state (still loading): not yet.
 */
export function asksForUnpaidInvoices(subscription: AccountSubscription | null | undefined): boolean {
  return Boolean(subscription && (isOngoingSubscription(subscription) || subscription.state === "past_due"));
}

/** The plan to name in "payment did not go through" lines: the subscribed plan. */
export function subscribedPlan(subscription: AccountSubscription | null | undefined): string {
  const plan = (subscription?.plan || "").trim().toLowerCase();
  return plan && plan !== "free" ? plan : "";
}

export const CHECKOUT_REFRESH_DELAYS_MS = [0, 1000, 2000, 4000, 8000] as const;

export type CheckoutReturnStatus = "success" | "cancelled" | null;

export function checkoutReturnStatus(search: string): CheckoutReturnStatus {
  const value = new URLSearchParams(search).get("checkout")?.trim().toLowerCase();
  return value === "success" || value === "cancelled" ? value : null;
}

/**
 * Whether GET /stripe/subscription describes a subscription Stripe still runs
 * (it may be overdue). Only for the plan-change and cancellation steps, which
 * check Stripe's details again before they submit; what the pages show and
 * offer follows AccountSubscription.
 */
const ENDED_SUBSCRIPTION_STATUSES = new Set([
  "canceled",
  "inactive",
  "expired",
  "ended",
  "incomplete_expired"
]);

export function hasOngoingRecurringSubscription(
  subscription: Pick<SubscriptionView, "plan" | "status"> | null | undefined
): boolean {
  if (!subscription) return false;

  const plan = subscription.plan.trim().toLowerCase();
  if (!plan || plan === "free" || plan === "lifetime") return false;

  const status = subscription.status.trim().toLowerCase();
  return !ENDED_SUBSCRIPTION_STATUSES.has(status);
}

/** What the plan button does: buy a plan, change the subscription, nothing to buy (lifetime), or not known yet. */
export function subscriptionUpgradeAction(
  subscription: AccountSubscription | null | undefined
): "pricing" | "change" | "lifetime" | "loading" | null {
  if (!subscription) return "loading";
  if ((subscription.entitled_plan || "").trim().toLowerCase() === "lifetime") return "lifetime";
  if (canSubscription(subscription, "change_plan")) return "change";
  if (canSubscription(subscription, "subscribe")) return "pricing";
  return null;
}

export function parseCreditsQuantity(value: string): number | null {
  const normalized = value.trim();
  if (!/^\d+$/.test(normalized)) return null;

  const quantity = Number(normalized);
  return Number.isSafeInteger(quantity) && quantity >= 1 && quantity <= 100
    ? quantity
    : null;
}

export function stripeInvoiceURL(value?:string):string|null {
 if(!value)return null;
 try {const url=new URL(value);return url.protocol==="https:" && url.hostname==="invoice.stripe.com" && !url.username && !url.password?url.toString():null;}catch{return null;}
}
