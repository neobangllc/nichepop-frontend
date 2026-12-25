import type { AccountSubscription, PendingSubscriptionPayment, SubscriptionAction, SubscriptionState } from "../../lib/billing-state";

/** Every stage the backend gives (owner 12-25 contract). */
export const STATES: SubscriptionState[] = ["free", "trialing", "active", "past_due", "ended"];

/** The stage's own actions (contract rule 2), before renewal and a pending payment are added. */
const STAGE_ACTIONS: Record<SubscriptionState, SubscriptionAction[]> = {
  free: ["subscribe"],
  trialing: ["start_paid_now", "change_plan", "manage_payment_method"],
  active: ["change_plan", "manage_payment_method"],
  past_due: ["update_payment_and_pay", "cancel_now"],
  ended: ["subscribe"],
};

/**
 * The backend's actionsOf as the contract writes it (billing-states-1225/contract.md): lifetime gets
 * none; the stage's actions; trialing / active add cancel (renews) or resume and lose change_plan
 * (canceled); a pending payment adds complete_payment and removes start_paid_now, change_plan, resume.
 */
export function contractActions(input: { state: SubscriptionState; plan?: string | null; cancel_at?: string | null; pending?: boolean }): SubscriptionAction[] {
  if (input.plan === "lifetime") return [];
  let actions = [...STAGE_ACTIONS[input.state]];
  const ongoing = input.state === "trialing" || input.state === "active";
  if (ongoing) {
    if (input.cancel_at) actions = [...actions.filter((action) => action !== "change_plan"), "resume"];
    else actions.push("cancel");
  }
  if (ongoing && input.pending) {
    actions = [...actions.filter((action) => !["start_paid_now", "change_plan", "resume"].includes(action)), "complete_payment"];
  }
  return actions;
}

/** For tests written before the 12-25 contract: the actions in each stage (renewing, nothing pending). */
export const STATE_ACTIONS: Record<SubscriptionState, SubscriptionAction[]> = Object.fromEntries(
  STATES.map((state) => [state, contractActions({ state })]),
) as Record<SubscriptionState, SubscriptionAction[]>;

export const TRIAL_END = "2026-12-23T08:16:00Z";
export const PERIOD_END = "2027-01-20T08:19:00Z";

export function pendingPayment(reason: PendingSubscriptionPayment["reason"] = "end_trial", expires_at: string | null = "2026-12-22T09:00:00Z"): PendingSubscriptionPayment {
  return { reason, expires_at, amount: 2900, currency: "usd" };
}

/**
 * An account subscription in `state` on Starter monthly, as GET /usage and /account/membership give it.
 * `canceled: true` sets cancel_at to the trial's or period's end. The actions follow the contract from
 * the result unless `actions` is given.
 */
export function accountSubscription(state: SubscriptionState, overrides: Partial<AccountSubscription> & { canceled?: boolean } = {}): AccountSubscription {
  const { canceled, ...rest } = overrides;
  const subscribed = state !== "free" && state !== "ended";
  const trial = state === "trialing";
  const base: AccountSubscription = {
    state,
    plan: subscribed || state === "ended" ? "starter" : null,
    entitled_plan: state === "trialing" || state === "active" ? "starter" : "free",
    interval: subscribed || state === "ended" ? "monthly" : null,
    trial_end: trial ? TRIAL_END : null,
    period_end: subscribed ? (trial ? TRIAL_END : PERIOD_END) : null,
    cancel_at: canceled && (trial || state === "active") ? (trial ? TRIAL_END : PERIOD_END) : null,
    overdue_since: state === "past_due" ? "2026-12-20T08:19:00Z" : null,
    auto_cancel_at: state === "past_due" ? "2027-01-03T08:19:00Z" : null,
    has_subscribed: state !== "free",
    first_payment_failed: false,
    pending_payment: null,
    actions: [],
  };
  const merged = { ...base, ...rest };
  return {
    ...merged,
    actions: "actions" in rest ? rest.actions as SubscriptionAction[] : contractActions({ state: merged.state, plan: merged.plan, cancel_at: merged.cancel_at, pending: Boolean(merged.pending_payment) }),
  };
}
