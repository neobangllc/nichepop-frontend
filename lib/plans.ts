// YOURS. The plans on sale, as the backend sells them (GET /plans, backend
// internal/plans): names, prices, monthly points, monitors, the fastest check
// and the trial all come from there, so a price change needs no frontend
// change. Checkout takes a plan's `billing_plan` (Starter is sold as
// "starter", Growth as "pro", Team as "premium"); the page never builds it.

import { apiRequest, type CapabilitiesView, type SubscriptionView } from "./api";
import { accountPlanIntent, accountPlanRestriction } from "./billing-presentation";
import { isBillingIntentAvailable } from "./billing-selection";
import { isOngoingSubscription, type AccountSubscription } from "./billing-state";

/** One plan on sale (GET /plans `plans[]`). Fields the pages do not use are left out. */
export type SoldPlan = {
  /** NichePop's name for it: starter, growth, team. */
  plan: string;
  /** What checkout and the subscription calls take: starter, pro, premium. */
  billing_plan: string;
  /** The monthly price; null when the backend gives none above 0 (then it is not sold monthly). */
  monthly_usd: number | null;
  /** The price per month when billed yearly; null when the backend gives none above 0 (then it is not sold yearly). */
  yearly_usd: number | null;
  monthly_credits: number;
  monitors: number;
  /** The shortest time between two runs of a monitor, in seconds. */
  monitor_every_seconds: number;
};

/** What a report, a monitor run and an AI question cost in points. */
export type PlanCosts = { ask: number; monitor_run: number; report: number };

/**
 * GET /plans: the plans on sale, cheapest first, what things cost, the free trial in days and
 * `trial_credits` (backend #201/#210: 0 — the trial includes full plan features and uses the
 * user's 100 sign-up points; the plan's own points come with the first payment).
 */
export type PlansView = { plans: SoldPlan[]; costs: PlanCosts; trial_days: number; trial_credits: number };

const isCount = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;

/** A price that can be shown and charged: a number above 0, else null. */
const price = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null);

export type Interval = "monthly" | "yearly";

/** The plan's price per month for that billing; null when it is not sold that way (never shown as $0). */
export function planPrice(plan: Pick<SoldPlan, "monthly_usd" | "yearly_usd">, interval: Interval): number | null {
  return interval === "yearly" ? plan.yearly_usd : plan.monthly_usd;
}

/**
 * The answer of GET /plans as the pages can trust it. Each price is checked on its own: one that is
 * missing or not above 0 becomes null, and the plan is not sold that way. Plans missing a name, a
 * checkout code or both prices are dropped. Throws when no plan is left, so the page shows its
 * error, never a guess.
 */
export function readPlans(data: unknown): PlansView {
  const raw = (data ?? {}) as { plans?: unknown; costs?: unknown; trial_days?: unknown; trial_credits?: unknown };
  const plans = (Array.isArray(raw.plans) ? raw.plans : []).filter((p): p is SoldPlan => {
    const plan = p as Partial<SoldPlan> | null;
    return Boolean(plan && typeof plan.plan === "string" && plan.plan && typeof plan.billing_plan === "string" && plan.billing_plan
      && (price(plan.monthly_usd) !== null || price(plan.yearly_usd) !== null) && isCount(plan.monthly_credits)
      && isCount(plan.monitors) && isCount(plan.monitor_every_seconds));
  }).map((p) => ({
    plan: p.plan, billing_plan: p.billing_plan, monthly_usd: price(p.monthly_usd), yearly_usd: price(p.yearly_usd),
    monthly_credits: p.monthly_credits, monitors: p.monitors, monitor_every_seconds: p.monitor_every_seconds,
  }));
  if (plans.length === 0) throw new Error("GET /plans returned no plans");
  const costs = (raw.costs ?? {}) as Partial<PlanCosts>;
  return {
    plans,
    costs: { ask: isCount(costs.ask) ? costs.ask : 0, monitor_run: isCount(costs.monitor_run) ? costs.monitor_run : 0, report: isCount(costs.report) ? costs.report : 0 },
    trial_days: isCount(raw.trial_days) ? Math.floor(raw.trial_days) : 0,
    trial_credits: isCount(raw.trial_credits) ? Math.floor(raw.trial_credits) : 0,
  };
}

export async function fetchPlans(signal?: AbortSignal): Promise<PlansView> {
  return readPlans(await apiRequest<unknown>("/plans", { signal }));
}

/** The plan the pages mark as the one most people pick. */
export const POPULAR_PLAN = "growth";

/** M1 stage: only Starter is open for subscription purchase; Growth (pro) and Team (premium) are coming soon. */
const COMING_SOON_PLANS = new Set(["growth", "team", "pro", "premium"]);

/** Whether a plan (or billing plan code) is in Coming soon state during M1 and must not trigger checkout. */
export function isComingSoonPlan(plan: string | Pick<SoldPlan, "plan" | "billing_plan"> | null | undefined): boolean {
  if (!plan) return false;
  if (typeof plan === "string") return COMING_SOON_PLANS.has(plan.trim().toLowerCase());
  return COMING_SOON_PLANS.has(plan.plan.trim().toLowerCase()) || COMING_SOON_PLANS.has(plan.billing_plan.trim().toLowerCase());
}

/** The plan's display name: its own name, capitalised (Starter, Growth, Team; a new plan shows as the backend names it). */
export function soldPlanName(plan: Pick<SoldPlan, "plan">): string {
  return plan.plan.charAt(0).toUpperCase() + plan.plan.slice(1);
}

/** How often a monitor may run, as the pages word it: "hour", "day" or e.g. "6h" (the backend's EveryLabel). */
export function everyLabel(seconds: number): string {
  if (seconds <= 3600) return "hour";
  if (seconds === 86400) return "day";
  if (seconds % 3600 === 0) return `${seconds / 3600}h`;
  return `${Math.round(seconds / 60)}m`;
}

/** The yearly discount, in whole percent, the smallest across plans sold both ways, so the toggle never promises more than any plan gives; 0 when there is none. */
export function yearlySavingPercent(plans: Pick<SoldPlan, "monthly_usd" | "yearly_usd">[]): number {
  const savings = plans.flatMap((p) => (p.monthly_usd && p.yearly_usd ? [Math.floor((1 - p.yearly_usd / p.monthly_usd) * 100 + 1e-9)] : []));
  return savings.length ? Math.max(0, Math.min(...savings)) : 0;
}

/** Runs of one monitor in a 30-day month at the plan's fastest check. */
export function monthlyRuns(plan: Pick<SoldPlan, "monitor_every_seconds">): number {
  return plan.monitor_every_seconds > 0 ? Math.floor((30 * 86400) / plan.monitor_every_seconds) : 0;
}

/**
 * "About what a month gets you" on each card, from the plan's points and the costs: one monitor
 * at the fastest check, then reports with roughly half of what is left (rounded to a clean step of 5
 * when room remains for questions), and AI questions with the rest.
 * It never adds up to more than the plan's monthly points (tests/plans.test.ts).
 */
export function monthlyExample(plan: Pick<SoldPlan, "monthly_credits" | "monitor_every_seconds" | "monitors">, costs: PlanCosts): { monitors: number; reports: number; questions: number } {
  let left = plan.monthly_credits;
  const monitorCost = monthlyRuns(plan) * costs.monitor_run;
  const monitors = plan.monitors > 0 && monitorCost > 0 && monitorCost <= left ? 1 : 0;
  left -= monitors * monitorCost;
  let reports = 0;
  if (costs.report > 0) {
    const half = left / 2 / costs.report;
    const rounded = Math.round(half / 5) * 5;
    const maxForQuestions = costs.ask > 0 ? Math.floor((left - costs.ask) / costs.report) : Math.floor(left / costs.report);
    reports = rounded > 0 && rounded <= maxForQuestions ? rounded : Math.floor(half);
  }
  left -= reports * costs.report;
  const questions = costs.ask > 0 ? Math.floor(left / costs.ask) : 0;
  return { monitors, reports, questions };
}

/** The points an example spends; at most the plan's monthly points. */
export function examplePoints(example: { monitors: number; reports: number; questions: number }, plan: Pick<SoldPlan, "monitor_every_seconds">, costs: PlanCosts): number {
  return example.monitors * monthlyRuns(plan) * costs.monitor_run + example.reports * costs.report + example.questions * costs.ask;
}

/**
 * Why a plan cannot be bought with this billing, or null when it can: coming soon in M1, no price
 * for it, or not on sale at checkout (GET /capabilities). Capabilities not loaded (null) do not
 * block open plans: the purchase checks them again before any payment.
 */
export function unavailableReason(plan: Pick<SoldPlan, "billing_plan" | "monthly_usd" | "yearly_usd"> & { plan?: string }, interval: Interval, capabilities: CapabilitiesView | null): "coming_soon" | "no_price" | "not_on_sale" | null {
  if (isComingSoonPlan(plan.plan) || isComingSoonPlan(plan.billing_plan)) return "coming_soon";
  if (planPrice(plan, interval) === null) return "no_price";
  if (capabilities && !isBillingIntentAvailable({ product: "subscription", plan: plan.billing_plan, interval }, capabilities.billing)) return "not_on_sale";
  return null;
}

/**
 * Whether the account has subscribed before (the backend's `has_subscribed`): then checkout gives
 * no free trial. Unknown (signed out, not loaded) reads false: the pages then word the trial as for a
 * first subscription only.
 */
export function hadSubscription(subscription: Pick<AccountSubscription, "has_subscribed"> & Partial<Pick<AccountSubscription, "state">> | null | undefined): boolean {
  return Boolean(subscription?.has_subscribed || subscription?.state === "ended");
}

/**
 * What a plan's button does for this reader, from the account's subscription (lib/billing-state.ts):
 * without an ongoing subscription it starts a new one; with one it changes that subscription
 * (reviewed in the change dialog with what is due and when), is the current plan, keeps it against
 * a scheduled change, or needs Plan & billing. While overdue no plan is current (the account is on
 * the free plan) and every plan says to pay first; while a payment is pending, every other plan does.
 * `scheduled` is the change GET /stripe/subscription shows booked for the next period.
 */
export type PlanAction = "subscribe" | "current" | "keep" | "change" | "interval" | "manage" | "payment" | "scheduled";

export function planAction(billingPlan: string, interval: Interval, subscription: AccountSubscription | null, scheduled?: SubscriptionView["scheduled_change"]): PlanAction {
  const selection = { plan: billingPlan, interval };
  if (subscription?.state === "past_due") return "payment";
  const intent = accountPlanIntent(selection, subscription, scheduled);
  if (subscription && ["keep", "upgrade", "downgrade", "interval"].includes(intent)) {
    if (subscription.pending_payment) return "payment";
    if (scheduled && scheduled.plan === billingPlan && scheduled.billing_cycle === interval) return "scheduled";
  }
  if (intent === "manage" && subscription?.pending_payment) return "payment";
  switch (intent) {
    case "subscribe": return "subscribe";
    case "current": return "current";
    case "keep": return "keep";
    case "upgrade":
    case "downgrade": return "change";
    case "interval": return "interval";
    default: return "manage";
  }
}

/**
 * The note above the cards: a lifetime member ("manage", as their buttons say), an overdue payment,
 * a pending one, or an ongoing subscription; null for anyone else.
 */
export function subscriberNote(subscription: AccountSubscription | null): "change" | "payment" | "overdue" | "manage" | null {
  if (!subscription) return null;
  if ((subscription.entitled_plan || "").trim().toLowerCase() === "lifetime") return "manage";
  const restriction = accountPlanRestriction(subscription);
  if (restriction === "overdue" || restriction === "payment") return restriction;
  return isOngoingSubscription(subscription) ? "change" : null;
}

/**
 * How a "subscribe" button is worded: a free trial for a first subscription, "subscribe again" for an
 * account that has subscribed before (has_subscribed: no trial then), else plain "subscribe".
 */
export function subscribeWording(subscription: Pick<AccountSubscription, "has_subscribed"> & Partial<Pick<AccountSubscription, "state">> | null | undefined, trialDays: number): "trial" | "resubscribe" | "subscribe" {
  if (hadSubscription(subscription)) return "resubscribe";
  return trialDays > 0 ? "trial" : "subscribe";
}

export const formatUSD = (amount: number) => `$${amount.toLocaleString("en-US")}`;
