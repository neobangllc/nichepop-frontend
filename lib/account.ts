// YOURS. NichePop's account calls that the template's lib/api.ts does not
// have. Requests go through the template's apiRequest, so a 401 signs the
// browser out like every other call.
import { apiRequest } from "./api";
import { creditDescription, creditSourceName } from "./customer-records";
import type { CreditTransaction } from "./operations-api";

/** NichePop's tiers: free (no paid plan or trial) and the three on sale (backend internal/plans). */
export type PlanId = "free" | "starter" | "growth" | "team";

/** The plans GET /usage names (free, starter, growth, team); the template's pro and premium are accepted too. */
export type UsagePlan = PlanId | "pro" | "premium";

/** The top plan: nothing to upgrade to. */
export const isTopPlan = (plan: string) => plan === "premium" || plan === "team";

/** What a plan gives (backend internal/plans/limits.go). */
export type PlanLimits = {
  plan: UsagePlan;
  monthly_credits: number;
  monitors: number;
  x_posts: number;
  mentions: boolean;
  realtime: boolean;
  api_keys: number;
  agent_units: number;
};

type Counted = { used: number; limit: number };

/**
 * GET /usage's points (backend #210). Plan points come with each paid invoice and last until the
 * period it paid for ends; `monthly` is what the plan gives a whole period (a yearly plan: a month).
 */
export type UsageCredits = {
  balance: number;
  /** What the plan gives a whole period. During a trial it is what the first payment brings, not what the trial has. */
  monthly: number;
  /**
   * The plan and trial points granted that have not expired yet (backend #210). Can be less than `monthly`
   * (part paid) or more (an upgrade's difference, a late period, the trial's points): never a bar's limit.
   * Missing from a backend before #210.
   */
  granted_this_period?: number;
  /** Points used since `period_start` (backend #210). */
  used_this_period?: number;
  /** The same number under its old name; kept by the backend for older pages. */
  used_this_month?: number;
  expiring: number;
  next_expiry_at?: string;
};

/** GET /usage: the signed-in user's plan, its rules and this period's use. */
export type Usage = {
  plan: UsagePlan;
  /** The subscription is in its free trial: only the trial's points until the first payment (backend #205). */
  trialing?: boolean;
  /**
   * This period (backend #210): the subscription's billing period (a yearly plan: this month of it; a
   * trial: the trial), an administrator's plan's month, or without a plan the calendar month.
   * Plan points expire at `period_end`. X posts and monitors still count by calendar month.
   */
  period_start: string;
  period_end: string;
  limits: PlanLimits;
  /** The fastest a monitor runs: "day", "hour" or e.g. "6h" (backend EveryLabel). */
  check_every: string;
  credits: UsageCredits;
  monitors: Counted;
  x_posts: Counted;
  api_keys: Counted;
};

/** Points used this period: the backend's new field, else its old name (same number), else 0. */
export function usedThisPeriod(credits: Pick<UsageCredits, "used_this_period" | "used_this_month">): number {
  const used = credits.used_this_period ?? credits.used_this_month
  return typeof used === "number" && Number.isFinite(used) ? used : 0
}

/** Whether the reader has a plan whose points come by billing period (trial included); without one, /usage's period is the calendar month. */
export function hasPlanPeriod(usage: Pick<Usage, "trialing" | "credits">): boolean {
  return Boolean(usage.trialing) || usage.credits.monthly > 0
}

/** Subscription states whose payment has not gone through: no plan points until it does (backend #205, #210). */
const PAYMENT_DUE = ["past_due", "unpaid", "incomplete", "payment_failed"]

/** What /billing says about when plan points come and go (backend #205, #210). */
export type PeriodPointsNote =
  | { kind: "trial"; monthly: number; canceling: boolean }
  | { kind: "payment_due" }
  | { kind: "period"; monthly: number; end: string; renewal: "monthly" | "yearly" | "canceling" | "none" | "changing" }

/**
 * The plan points line of /billing from GET /usage and the subscription: a trial has only its trial
 * points; a payment due brings the period's points once paid; otherwise this period's points expire
 * at `period_end` and the next payment (a yearly plan: the next month) brings the plan's again.
 * null without a plan.
 */
export function periodPointsNote(
  usage: Pick<Usage, "trialing" | "period_end" | "credits"> | null | undefined,
  subscription: { status: string; billing_cycle?: string; current_period_end?: string; cancel_at_period_end?: boolean; effective_cancel_at?: string; scheduled_change?: unknown } | null | undefined,
): PeriodPointsNote | null {
  if (!usage) return null
  const status = (subscription?.status || "").trim().toLowerCase()
  const canceling = Boolean(subscription && (subscription.cancel_at_period_end || subscription.effective_cancel_at || status === "canceling"))
  if (usage.trialing) return { kind: "trial", monthly: usage.credits.monthly, canceling }
  if (PAYMENT_DUE.includes(status)) return { kind: "payment_due" }
  if (usage.credits.monthly <= 0 || !usage.period_end) return null
  const yearly = subscription?.billing_cycle === "yearly"
  // A yearly plan set to cancel keeps getting its months until the year ends; in its last month nothing follows.
  const endsAt = Date.parse(subscription?.effective_cancel_at || subscription?.current_period_end || "")
  const lastMonth = !Number.isNaN(endsAt) && Date.parse(usage.period_end) >= endsAt - 86_400_000
  const renewal = !subscription || status === "canceled" ? "none"
    : canceling && (!yearly || lastMonth) ? "canceling"
      : yearly ? "yearly"
        // A scheduled change (e.g. a downgrade at period end): the next payment brings the new plan's points, not these.
        : subscription.scheduled_change ? "changing" : "monthly"
  return { kind: "period", monthly: usage.credits.monthly, end: usage.period_end, renewal }
}

export function getUsage(token: string, signal?: AbortSignal): Promise<Usage> {
  return apiRequest<Usage>("/usage", { authToken: token, signal });
}

/**
 * The plan as NichePop shows it. The template's membership plans map onto the tiers they are
 * sold as (backend plans.Tier): pro is Growth, premium and lifetime are Team.
 */
export function planTier(plan?: string | null): PlanId {
  switch ((plan || "").trim().toLowerCase()) {
    case "starter":
      return "starter";
    case "pro":
    case "growth":
      return "growth";
    case "premium":
    case "team":
    case "lifetime":
      return "team";
    default:
      return "free";
  }
}

type Copy = { en: string; zh: string }

/** Names of the credit sources NichePop adds to the template's (lib/customer-records.ts). */
const SOURCES: Record<string, Copy> = {
  // Before #210 plan points came on the 1st of each month; those grants stay in the history.
  monthly_credits: { en: "Monthly plan points", zh: "每月套餐点数" },
  // #210: one grant per paid invoice (plan_credits), or per month of an administrator's plan.
  plan_credits: { en: "Plan points", zh: "套餐点数" },
  manual_plan_credits: { en: "Plan points", zh: "套餐点数" },
  trial_credits: { en: "Trial points", zh: "试用点数" },
  agent_run: { en: "AI analysis", zh: "AI 分析" },
  agent_reply: { en: "AI analyst reply", zh: "AI 分析师回答" },
  mcp_tool: { en: "Data lookup via API", zh: "通过 API 查询数据" },
  // Charges named by backend internal/plans (Source(use)): a report, a monitor run, a question to the AI.
  report: { en: "Report", zh: "报告" },
  monitor_run: { en: "Monitor run", zh: "监控运行" },
  ask: { en: "Ask AI", zh: "问 AI" },
}

const PLAN_CHARGES = ["report", "monitor_run", "ask"]

/** Where a credit transaction came from, NichePop's sources first. */
export function creditSource(row: Pick<CreditTransaction, "source" | "kind" | "actor_id">): Copy {
  if (row.kind === "consume" || row.kind === "grant") {
    const own = Object.prototype.hasOwnProperty.call(SOURCES, row.source) ? SOURCES[row.source] : null
    if (own && !row.actor_id) return own
  }
  return creditSourceName(row)
}

/** The English labels the backend writes in front of a charge's reason (internal/plans, internal/agent). */
const CHARGE_LABELS: Record<string, Copy> = {
  "Monitor run": { en: "Monitor run", zh: "监控运行" },
  "Scheduled report": { en: "Scheduled monitor run", zh: "监控定时运行" },
  Report: { en: "Report", zh: "报告" },
  "AI analyst reply": { en: "AI analyst reply", zh: "AI 分析师回答" },
}

/** Grants of plan and trial points (#205, #210): their note is the period they cover, never the invoice behind them. */
const PLAN_GRANTS = ["plan_credits", "manual_plan_credits", "trial_credits", "monthly_credits"]

const ISO_DAY = /(\d{4})-(\d{2})-(\d{2})/g

/**
 * A plan grant's note: the dates it covers, e.g. "12月8日–1月8日" or "Dec 8 – Jan 8", and when the invoice
 * was paid in part (" · paid 7450 of 14900", minor units) a word saying the points follow what was paid.
 * The backend's English, tier names and amounts are not shown (#210).
 */
function planGrantNote(row: Pick<CreditTransaction, "source" | "kind" | "reason">, locale: "en" | "zh"): string {
  if (row.kind !== "grant" || (row.source !== "plan_credits" && row.source !== "manual_plan_credits")) return ""
  const days = [...row.reason.matchAll(ISO_DAY)].slice(0, 2).map((m) => new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))))
  const format = new Intl.DateTimeFormat(locale === "zh" ? "zh-CN" : "en-US", { month: "short", day: "numeric", timeZone: "UTC" })
  const span = days.length === 2 && days.every((d) => !Number.isNaN(d.getTime()))
    ? `${format.format(days[0])}${locale === "zh" ? "–" : " – "}${format.format(days[1])}`
    : ""
  const part = row.source === "plan_credits" && /·\s*paid\s+\d+\s+of\s+\d+/.test(row.reason)
    ? (locale === "zh" ? "按实付比例" : "in proportion to what was paid")
    : ""
  return [span, part].filter(Boolean).join(" · ")
}

/** The transaction's note in the page's language, without the API's English labels for plan points and replies. */
export function creditNote(row: Pick<CreditTransaction, "source" | "kind" | "actor_id" | "reason">, locale: "en" | "zh" = "en"): string {
  if (row.source === "agent_reply") return ""
  // An administrator's plan grant may carry the administrator as actor; the backend's own wording still never shows.
  if (PLAN_GRANTS.includes(row.source) && row.kind !== "refund" && (!row.actor_id || row.source === "manual_plan_credits" || /^(Plan|Trial|Monthly) credits\b/.test(row.reason.trim()))) return planGrantNote(row, locale)
  // Charges for a report or a monitor run read "Monitor run · <name>" in English: the source already says what, so the name is the note.
  if (row.kind === "consume" && PLAN_CHARGES.includes(row.source)) {
    const at = row.reason.indexOf(" · ")
    if (at >= 0) return row.reason.slice(at + 3).trim()
  }
  // A return reads "refund · <what was charged>" (backend plans.Refund): the source says it is a return, the note says what for (#60).
  if (row.kind === "refund" && row.reason.startsWith("refund · ")) {
    const charged = row.reason.slice("refund · ".length).trim()
    const at = charged.indexOf(" · ")
    const label = at >= 0 ? charged.slice(0, at) : charged
    const known = Object.prototype.hasOwnProperty.call(CHARGE_LABELS, label) ? CHARGE_LABELS[label][locale] : null
    if (known) return at >= 0 ? `${known} · ${charged.slice(at + 3).trim()}` : known
    return charged
  }
  return creditDescription(row)
}
