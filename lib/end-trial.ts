import { ApiError, type EndTrialPreview, type EndTrialResult, type SubscriptionView } from "./api";
import { formatBillingAmount } from "./billing-money";
import { stripeInvoiceURL } from "./billing-state";

type TrialSubscriptionCandidate = Pick<
  SubscriptionView,
  "plan" | "status" | "cancel_at_period_end" | "effective_cancel_at" | "pending_payment"
>;

export type EndTrialErrorReason =
  | "subscription_not_trialing"
  | "subscription_change_pending"
  | "auth"
  | "network"
  | "unavailable";

export type EndTrialOutcome =
  | { kind: "active"; result: EndTrialResult }
  | { kind: "requires_action"; result: EndTrialResult; invoiceUrl: string | null }
  | { kind: "payment_failed"; result: EndTrialResult; invoiceUrl: string | null };

export type EndTrialExecutionResult =
  | EndTrialOutcome
  | { kind: "error"; reason: EndTrialErrorReason; error: unknown };

/** True only for an active, non-canceling recurring subscription currently in `trialing` status. */
export function isTrialingSubscription(subscription: TrialSubscriptionCandidate | null | undefined): boolean {
  if (!subscription) return false;
  const plan = subscription.plan.trim().toLowerCase();
  if (!plan || plan === "free" || plan === "lifetime") return false;
  if (subscription.status.trim().toLowerCase() !== "trialing") return false;
  if (subscription.cancel_at_period_end || subscription.effective_cancel_at) return false;
  if (subscription.pending_payment) return false;
  return true;
}

/**
 * Whether to show the "Start paid plan now" entry point.
 * When `subscription` is provided (billing/usage pages), its status is authoritative;
 * when omitted (workspace pages that only hold `/usage`), falls back to `usage.trialing`.
 */
export function canEndTrialNow(input: {
  authenticated: boolean;
  trialing?: boolean | null;
  subscription?: TrialSubscriptionCandidate | null;
}): boolean {
  if (!input.authenticated) return false;
  if (input.subscription !== undefined) return isTrialingSubscription(input.subscription);
  return Boolean(input.trialing);
}

/** Preview must report a valid non-negative integer minor-unit amount and 3-letter ISO currency. */
export function isValidEndTrialPreview(preview: EndTrialPreview | null): preview is EndTrialPreview {
  return (
    preview !== null &&
    Number.isSafeInteger(preview.amount_due) &&
    preview.amount_due >= 0 &&
    /^[a-z]{3}$/i.test(preview.currency)
  );
}

/** Format an end-trial amount (minor units, e.g. 4900 -> "$49.00"). */
export function formatEndTrialAmount(
  amountMinor: number | null | undefined,
  currency: string,
  locale = "en-US"
): string {
  return formatBillingAmount(amountMinor ?? null, currency, locale);
}

/** Next billing date shown in the preview: prefers `next_billing_at`, falls back to `period_end`. */
export function endTrialNextBillingDate(
  preview: Pick<EndTrialPreview, "next_billing_at" | "period_end"> | null | undefined
): string | undefined {
  return preview?.next_billing_at || preview?.period_end || undefined;
}

/** Maps an API or transport error from preview/confirm to a stable UI error reason. */
export function endTrialErrorReason(error: unknown): EndTrialErrorReason {
  if (error instanceof ApiError) {
    if (error.reason === "subscription_not_trialing") return "subscription_not_trialing";
    if (error.reason === "subscription_change_pending") return "subscription_change_pending";
    if (error.status === 401 || error.code === 401) return "auth";
    return "unavailable";
  }
  if (error instanceof TypeError) return "network";
  return "unavailable";
}

/** Whether an error indicates the user's subscription state drifted and should be refreshed immediately. */
export function shouldRefreshOnEndTrialError(reason: EndTrialErrorReason): boolean {
  return reason === "subscription_not_trialing" || reason === "subscription_change_pending";
}

/** Classify a 200 `/end-trial` response and validate any hosted invoice URL against Stripe's host. */
export function classifyEndTrialResult(result: EndTrialResult): EndTrialOutcome {
  if (result.status === "active") {
    return { kind: "active", result };
  }
  const invoiceUrl = stripeInvoiceURL(result.hosted_invoice_url);
  if (result.status === "requires_action") {
    return { kind: "requires_action", result, invoiceUrl };
  }
  return { kind: "payment_failed", result, invoiceUrl };
}

/**
 * Executes the end-trial confirmation, refreshing account/subscription state on active conversion,
 * pending payment/3DS outcomes, and state-drift errors (400/409). Returns null if the session/request
 * became stale before completion.
 */
export async function executeEndTrial(deps: {
  submit: () => Promise<EndTrialResult>;
  refresh: () => void | Promise<void>;
  current: () => boolean;
}): Promise<EndTrialExecutionResult | null> {
  try {
    const result = await deps.submit();
    if (!deps.current()) return null;
    const outcome = classifyEndTrialResult(result);
    if (outcome.kind === "active") {
      try {
        await deps.refresh();
      } catch {
        // Payment already succeeded; surface success even if a background refresh fails.
      }
      return deps.current() ? outcome : null;
    }
    void Promise.resolve(deps.refresh()).catch(() => undefined);
    return outcome;
  } catch (error) {
    if (!deps.current()) return null;
    const reason = endTrialErrorReason(error);
    if (shouldRefreshOnEndTrialError(reason)) {
      void Promise.resolve(deps.refresh()).catch(() => undefined);
    }
    return { kind: "error", reason, error };
  }
}
