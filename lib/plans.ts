// YOURS. The plans on sale, as the backend sells them (GET /plans, backend
// internal/plans): names, prices, monthly points, monitors, the fastest check
// and the trial all come from there, so a price change needs no frontend
// change. Checkout takes a plan's `billing_plan` (Starter is sold as
// "starter", Growth as "pro", Team as "premium"); the page never builds it.

import { apiRequest } from "./api";

/** One plan on sale (GET /plans `plans[]`). Fields the pages do not use are left out. */
export type SoldPlan = {
  /** NichePop's name for it: starter, growth, team. */
  plan: string;
  /** What checkout and the subscription calls take: starter, pro, premium. */
  billing_plan: string;
  monthly_usd: number;
  /** The price per month when billed yearly. */
  yearly_usd: number;
  monthly_credits: number;
  monitors: number;
  /** The shortest time between two runs of a monitor, in seconds. */
  monitor_every_seconds: number;
};

/** What a report, a monitor run and an AI question cost in points. */
export type PlanCosts = { ask: number; monitor_run: number; report: number };

/** GET /plans: the plans on sale, cheapest first, what things cost and the free trial in days. */
export type PlansView = { plans: SoldPlan[]; costs: PlanCosts; trial_days: number };

const isCount = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;

/**
 * The answer of GET /plans as the pages can trust it: plans missing a name, a checkout code or
 * a price are dropped. Throws when no plan is left, so the page shows its error, never a guess.
 */
export function readPlans(data: unknown): PlansView {
  const raw = (data ?? {}) as { plans?: unknown; costs?: unknown; trial_days?: unknown };
  const plans = (Array.isArray(raw.plans) ? raw.plans : []).filter((p): p is SoldPlan => {
    const plan = p as Partial<SoldPlan> | null;
    return Boolean(plan && typeof plan.plan === "string" && plan.plan && typeof plan.billing_plan === "string" && plan.billing_plan
      && isCount(plan.monthly_usd) && plan.monthly_usd > 0 && isCount(plan.yearly_usd) && isCount(plan.monthly_credits)
      && isCount(plan.monitors) && isCount(plan.monitor_every_seconds));
  }).map((p) => ({
    plan: p.plan, billing_plan: p.billing_plan, monthly_usd: p.monthly_usd, yearly_usd: p.yearly_usd,
    monthly_credits: p.monthly_credits, monitors: p.monitors, monitor_every_seconds: p.monitor_every_seconds,
  }));
  if (plans.length === 0) throw new Error("GET /plans returned no plans");
  const costs = (raw.costs ?? {}) as Partial<PlanCosts>;
  return {
    plans,
    costs: { ask: isCount(costs.ask) ? costs.ask : 0, monitor_run: isCount(costs.monitor_run) ? costs.monitor_run : 0, report: isCount(costs.report) ? costs.report : 0 },
    trial_days: isCount(raw.trial_days) ? Math.floor(raw.trial_days) : 0,
  };
}

export async function fetchPlans(signal?: AbortSignal): Promise<PlansView> {
  return readPlans(await apiRequest<unknown>("/plans", { signal }));
}

/** The plan the pages mark as the one most people pick. */
export const POPULAR_PLAN = "growth";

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

/** The yearly discount, in whole percent, the smallest across plans so the toggle never promises more than any plan gives; 0 when there is none. */
export function yearlySavingPercent(plans: Pick<SoldPlan, "monthly_usd" | "yearly_usd">[]): number {
  const savings = plans.filter((p) => p.monthly_usd > 0).map((p) => Math.floor((1 - p.yearly_usd / p.monthly_usd) * 100 + 1e-9));
  return savings.length ? Math.max(0, Math.min(...savings)) : 0;
}

/** Runs of one monitor in a 30-day month at the plan's fastest check. */
export function monthlyRuns(plan: Pick<SoldPlan, "monitor_every_seconds">): number {
  return plan.monitor_every_seconds > 0 ? Math.floor((30 * 86400) / plan.monitor_every_seconds) : 0;
}

/**
 * "About what a month gets you" on each card, from the plan's points and the costs: one monitor
 * at the fastest check, then reports with half of what is left, and AI questions with the rest.
 * It never adds up to more than the plan's monthly points (tests/plans.test.ts).
 */
export function monthlyExample(plan: Pick<SoldPlan, "monthly_credits" | "monitor_every_seconds" | "monitors">, costs: PlanCosts): { monitors: number; reports: number; questions: number } {
  let left = plan.monthly_credits;
  const monitorCost = monthlyRuns(plan) * costs.monitor_run;
  const monitors = plan.monitors > 0 && monitorCost > 0 && monitorCost <= left ? 1 : 0;
  left -= monitors * monitorCost;
  const reports = costs.report > 0 ? Math.floor(left / 2 / costs.report) : 0;
  left -= reports * costs.report;
  const questions = costs.ask > 0 ? Math.floor(left / costs.ask) : 0;
  return { monitors, reports, questions };
}

/** The points an example spends; at most the plan's monthly points. */
export function examplePoints(example: { monitors: number; reports: number; questions: number }, plan: Pick<SoldPlan, "monitor_every_seconds">, costs: PlanCosts): number {
  return example.monitors * monthlyRuns(plan) * costs.monitor_run + example.reports * costs.report + example.questions * costs.ask;
}

export const formatUSD = (amount: number) => `$${amount.toLocaleString("en-US")}`;
