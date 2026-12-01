// YOURS. The plans the pricing page sells (backend neobangllc/nichepop-backend#94,
// 2026-12-01). Prices here are for display only: what Stripe charges comes from
// the backend's catalog (GET /capabilities → billing.offers), which maps each
// plan code + interval to a Stripe price ID. The frontend only sends the code.

export type PlanKey = "starter" | "growth" | "team";

export type MonitorFrequency = "day" | "6h" | "hour";

export type Plan = {
  key: PlanKey;
  /** Name shown on the page; the same in both languages. */
  name: string;
  /** Plan code sent to checkout. Override per environment until the backend's codes are final. */
  code: string;
  monthlyPrice: number;
  /** Yearly price per month (billed once a year, 20% off). */
  yearlyMonthlyPrice: number;
  monthlyPoints: number;
  monitors: number;
  fastestCheck: MonitorFrequency;
  popular: boolean;
};

/** What each action costs in points (#94). */
export const POINT_COSTS = { report: 20, monitorRun: 5, question: 1 } as const;

/** Read one by one so Next.js can inline the public variables at build time. */
const codes: Record<PlanKey, string> = {
  starter: (process.env.NEXT_PUBLIC_PLAN_CODE_STARTER || "starter").trim(),
  growth: (process.env.NEXT_PUBLIC_PLAN_CODE_GROWTH || "growth").trim(),
  team: (process.env.NEXT_PUBLIC_PLAN_CODE_TEAM || "team").trim(),
};

export const PLANS: Plan[] = [
  { key: "starter", name: "Starter", code: codes.starter, monthlyPrice: 49, yearlyMonthlyPrice: 39, monthlyPoints: 500, monitors: 3, fastestCheck: "day", popular: false },
  { key: "growth", name: "Growth", code: codes.growth, monthlyPrice: 149, yearlyMonthlyPrice: 119, monthlyPoints: 2000, monitors: 10, fastestCheck: "6h", popular: true },
  { key: "team", name: "Team", code: codes.team, monthlyPrice: 399, yearlyMonthlyPrice: 319, monthlyPoints: 6000, monitors: 30, fastestCheck: "hour", popular: false },
];

/** How often a monitor runs in a 30-day month at each frequency. */
export const RUNS_PER_MONTH: Record<MonitorFrequency, number> = { day: 30, "6h": 120, hour: 720 };

/**
 * "About what a month buys" on each card. Each adds up to the plan's monthly points
 * (checked in tests/plans.test.ts), so the examples never promise more than the plan gives.
 */
export const MONTHLY_EXAMPLES: Record<PlanKey, { monitors: { count: number; every: MonitorFrequency }[]; reports: number; questions: number }> = {
  starter: { monitors: [{ count: 1, every: "day" }], reports: 10, questions: 150 },
  growth: { monitors: [{ count: 2, every: "6h" }], reports: 30, questions: 200 },
  team: { monitors: [{ count: 1, every: "hour" }, { count: 2, every: "6h" }], reports: 50, questions: 200 },
};

export function examplePoints(example: (typeof MONTHLY_EXAMPLES)[PlanKey]): number {
  const monitors = example.monitors.reduce((sum, m) => sum + m.count * RUNS_PER_MONTH[m.every] * POINT_COSTS.monitorRun, 0);
  return monitors + example.reports * POINT_COSTS.report + example.questions * POINT_COSTS.question;
}

export function planByCode(code: string): Plan | undefined {
  return PLANS.find((plan) => plan.code === code);
}

export const formatUSD = (amount: number) => `$${amount.toLocaleString("en-US")}`;
