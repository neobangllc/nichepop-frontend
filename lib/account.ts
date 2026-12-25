// YOURS. NichePop's account calls that the template's lib/api.ts does not
// have. Requests go through the template's apiRequest, so a 401 signs the
// browser out like every other call.
import { apiRequest } from "./api";
import { isCanceledSubscription, isTrialSubscription, type AccountSubscription } from "./billing-state";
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
  /** Older field for a trial; the pages read `subscription` instead. */
  trialing?: boolean;
  /** The account's subscription state (backend, #94): the only source for plan state and billing actions. */
  subscription?: AccountSubscription | null;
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
export function hasPlanPeriod(usage: Pick<Usage, "subscription" | "credits">): boolean {
  return isTrialSubscription(usage.subscription) || usage.credits.monthly > 0
}

/** Sources of plan points: by paid invoice (#210), an administrator's or lifetime plan, and the monthly grants before #210. */
const PLAN_SOURCES = ["plan_credits", "manual_plan_credits", "monthly_credits"]

/**
 * Plan and trial points granted and not yet expired, from the newest credit transactions. GET /usage's
 * granted_this_period adds both together, so it cannot say whether the plan's points of this period came
 * (backend #210). `known` is false when the rows may not reach back far enough to hold every grant still
 * valid (a plan grant lasts about a month, a trial's to the end of the month after): then nothing is concluded.
 */
export type HeldGrants = { plan: number; trial: number; known: boolean }

const GRANT_LOOKBACK_MS = 62 * 86_400_000

export function heldGrants(
  rows: Pick<CreditTransaction, "kind" | "source" | "amount" | "expires_at" | "created_at">[],
  total: number,
  now = Date.now(),
): HeldGrants {
  let plan = 0
  let trial = 0
  for (const row of rows) {
    if (row.kind !== "grant" || !(row.amount > 0)) continue
    const expires = Date.parse(row.expires_at || "")
    if (Number.isNaN(expires) || expires <= now) continue
    if (PLAN_SOURCES.includes(row.source)) plan += row.amount
    else if (row.source === "trial_credits") trial += row.amount
  }
  const oldest = rows.length > 0 ? Date.parse(rows[rows.length - 1].created_at) : NaN
  const known = rows.length >= total || (!Number.isNaN(oldest) && oldest <= now - GRANT_LOOKBACK_MS)
  return { plan, trial, known }
}

/** Where the reader's plan points stand (backend #205, #210), for /usage and /billing to word. */
export type PlanPointsStatus =
  /** A free trial: trial points only; the plan's come with the first payment. */
  | { kind: "trial"; monthly: number; canceling: boolean }
  /** The subscription's payment has not gone through: the period's plan points come once it is paid. */
  | { kind: "payment_due" }
  /** A plan whose points for now have not come yet: its charge is still being made (e.g. the hour after a trial ends). `sure` is false when the grants could not be read. */
  | { kind: "awaiting"; monthly: number; sure: boolean }
  /** A plan we granted (an administrator's): no charge; a month at a time. */
  | { kind: "granted"; monthly: number; end: string }
  /** A lifetime plan (paid once): no further charge; a month at a time, like a granted plan. */
  | { kind: "lifetime"; monthly: number; end: string }
  /** A subscription's period: its points expire at `end`; what follows depends on the renewal. */
  | { kind: "period"; monthly: number; end: string; renewal: "monthly" | "yearly" | "canceling" | "changing" }
  /**
   * No plan now, but plan or trial grants still valid (e.g. a canceled paid yearly plan, a trial canceled before
   * its first charge). No amount: the grants are not netted against what was used, so only the expiry is said.
   * `source` is "unknown" when the grants could not all be read.
   */
  | { kind: "kept"; source: "plan" | "trial" | "unknown"; expiry?: string }
  /** No plan and no plan points. */
  | { kind: "free" }

/**
 * The plan points status from GET /usage (its `subscription` says the state) and, when read, the grants
 * still valid. `scheduledChange`: GET /stripe/subscription shows a change booked for the next period.
 */
export function planPointsStatus(
  usage: Pick<Usage, "subscription" | "period_end" | "credits"> | null | undefined,
  held?: HeldGrants | null,
  scheduledChange = false,
): PlanPointsStatus | null {
  if (!usage) return null
  const subscription = usage.subscription ?? null
  const state = subscription?.state ?? "free"
  const isLifetime = (subscription?.entitled_plan || "").trim().toLowerCase() === "lifetime"
  const { monthly } = usage.credits
  if (isTrialSubscription(subscription)) return { kind: "trial", monthly, canceling: isCanceledSubscription(subscription) }
  if (state === "past_due") return { kind: "payment_due" }
  if (monthly <= 0) {
    // No plan: say what is still held, not "none". Nothing left to use: whatever was granted is spent.
    if (!(usage.credits.balance > 0)) return { kind: "free" }
    if (held?.known) {
      if (held.plan > 0) return { kind: "kept", source: "plan", expiry: usage.credits.next_expiry_at }
      if (held.trial > 0) return { kind: "kept", source: "trial", expiry: usage.credits.next_expiry_at }
      return { kind: "free" }
    }
    if ((usage.credits.granted_this_period ?? 0) > 0) return { kind: "kept", source: "unknown", expiry: usage.credits.next_expiry_at }
    return { kind: "free" }
  }
  if (!usage.period_end) return null
  // A plan without plan points valid now: the charge for this period has not gone through yet.
  // Trial points are left out (granted_this_period counts them, backend #210).
  if (held?.known && held.plan <= 0) return { kind: "awaiting", monthly, sure: true }
  if (!held?.known && (usage.credits.granted_this_period ?? monthly) <= 0) return { kind: "awaiting", monthly, sure: false }
  if (isLifetime) return { kind: "lifetime", monthly, end: usage.period_end }
  // A plan with no subscription behind it: an administrator's.
  if (!subscription || state !== "active") return { kind: "granted", monthly, end: usage.period_end }
  const canceling = isCanceledSubscription(subscription)
  const yearly = subscription.interval === "yearly"
  // A yearly plan set to cancel keeps getting its months until the year ends; in its last month nothing follows.
  const endsAt = Date.parse(subscription.cancel_at || subscription.period_end || "")
  const lastMonth = !Number.isNaN(endsAt) && Date.parse(usage.period_end) >= endsAt - 86_400_000
  const renewal = canceling && (!yearly || lastMonth) ? "canceling"
    : yearly ? "yearly"
      // A scheduled change (e.g. a downgrade at period end): the next payment brings the new plan's points, not these.
      : scheduledChange ? "changing" : "monthly"
  return { kind: "period", monthly, end: usage.period_end, renewal }
}

/** The newest 100 credit transactions (the most one page gives), for heldGrants. */
export async function getRecentGrants(token: string): Promise<HeldGrants> {
  const page = await apiRequest<{ list?: CreditTransaction[]; items?: CreditTransaction[]; total?: number }>("/credits/transactions?page=1&limit=100", { authToken: token })
  const rows = page.list ?? page.items ?? []
  return heldGrants(rows, typeof page.total === "number" ? page.total : Number.POSITIVE_INFINITY)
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
  // Charges of Ask AI and reports (agent_run) are named by agentCharge below; these are the fallbacks.
  agent_run: { en: "Ask AI", zh: "问 AI" },
  // Before agent runs (#1xx), a reply was charged on its own.
  agent_reply: { en: "Ask AI", zh: "问 AI" },
  mcp_tool: { en: "Data lookup via API", zh: "通过 API 查询数据" },
  // Charges named by backend internal/plans (Source(use)): a report, a monitor run, a question to the AI.
  report: { en: "Report", zh: "报告" },
  monitor_run: { en: "Monitor run", zh: "监控运行" },
  ask: { en: "Ask AI", zh: "问 AI" },
  // Backend user/credits_repository.go SetCredits: a balance set by hand.
  adjustment: { en: "Points adjustment", zh: "点数调整" },
}

const PLAN_CHARGES = ["report", "monitor_run", "ask"]

type Row = Pick<CreditTransaction, "source" | "kind" | "actor_id"> & Partial<Pick<CreditTransaction, "source_id" | "reason">>

/** An Ask AI run's steps (backend internal/service/agent_credits.go): run:reply, run:analysis, run:tool:<call>; a return adds :refund. */
const AGENT_STEP = /:(reply|analysis|tool:.+?)(:refund)?$/
/** The labels the backend writes in front of a run's charge, e.g. "报告：canva.com · analysis", "AI reply · answer". */
const ASK_LABEL = /^(问 AI|Ask AI|AI 回答|AI reply|AI analyst reply)(\s·|$)/
// Older records read "报告：canva.com · analysis"; from task #55 on, "报告 · canva.com" (backend).
const REPORT_LABEL = /^(?:关键词报告|想法报告|报告|Keyword report|Idea report|Report)\s*(?:[:：]|\s·)\s*/

/**
 * What a charge of an Ask AI run was for (task #55, item 6): a question ("问 AI") or a report and its
 * subject ("报告 · canva.com"). Read from source_id's step and the reason's label, so older records read
 * the same; the step codes ("answer", "analysis", a tool's name) never show. null for other records.
 */
export function agentCharge(row: Row): { kind: "ask" } | { kind: "report"; subject: string } | null {
  const agentRun = row.source === "agent_run" || row.source === "agent_reply"
  const step = AGENT_STEP.exec(row.source_id ?? "")?.[1] ?? ""
  if (!agentRun && !(row.kind === "refund" && step)) return null
  if (row.source === "agent_reply") return { kind: "ask" }
  let reason = (row.reason ?? "").trim()
  if (reason.startsWith("refund · ")) reason = reason.slice("refund · ".length)
  if (ASK_LABEL.test(reason)) return { kind: "ask" }
  const label = REPORT_LABEL.exec(reason)
  if (step === "reply" && !label) return { kind: "ask" }
  if (step === "analysis" || label) {
    let subject = label ? reason.slice(label[0].length) : ""
    // The step's code ("analysis") or a lookup's name ("Google results") after the subject is not shown.
    const at = subject.lastIndexOf(" · ")
    if (at >= 0 && (step.startsWith("tool:") || /^(analysis|answer)$/.test(subject.slice(at + 3).trim()))) subject = subject.slice(0, at)
    return { kind: "report", subject: subject.trim() }
  }
  return { kind: "ask" }
}

const ASK: Copy = { en: "Ask AI", zh: "问 AI" }
const POINTS_RETURNED: Copy = { en: "Points returned", zh: "点数退回" }
// Batch 12-23 D: the expiry row (backend user/credits_repository.go: source "expiry", kind "expire",
// reason "Unused credits expired") says points, and its note is ours in the page's language, never the backend's English.
const POINTS_EXPIRED: Copy = { en: "Points expired", zh: "点数到期" }
const POINTS_EXPIRED_NOTE: Copy = { en: "Unused points reached their expiry date", zh: "未用完的点数已到期清零" }
/** The backend's own English reasons and what the page says instead ("" when the source's name already says it). */
const GENERATED_NOTES: Record<string, Copy> = {
  "Initial account balance": { en: "Balance when the points history began", zh: "开始记录点数明细时的余额" },
  "Credit adjustment": { en: "", zh: "" },
  "Archived grant included in migrated balance": { en: "Included in the balance carried over", zh: "已计入迁移时结转的余额" },
}
const isExpiry = (row: Pick<CreditTransaction, "kind">) => row.kind === "expire" || row.kind === "expiry"

function agentChargeName(charge: NonNullable<ReturnType<typeof agentCharge>>): Copy {
  if (charge.kind === "ask") return ASK
  return charge.subject ? { en: `Report · ${charge.subject}`, zh: `报告 · ${charge.subject}` } : { en: "Report", zh: "报告" }
}

/** Where a credit transaction came from, NichePop's sources first. */
export function creditSource(row: Row): Copy {
  const charge = agentCharge(row)
  if (charge) return row.kind === "refund" ? POINTS_RETURNED : agentChargeName(charge)
  if (row.kind === "refund") return POINTS_RETURNED
  if (isExpiry(row)) return POINTS_EXPIRED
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
export function creditNote(row: Row & Pick<CreditTransaction, "reason">, locale: "en" | "zh" = "en"): string {
  // A run's charge says everything in its name; a return of one says what it returned.
  const charge = agentCharge(row)
  if (charge) return row.kind === "refund" ? agentChargeName(charge)[locale] : ""
  if (isExpiry(row)) return POINTS_EXPIRED_NOTE[locale]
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
  // Wording the backend generates itself (user/repository.go, credits_repository.go) reads in the page's language;
  // an administrator's own reason still shows as written.
  const generated = Object.prototype.hasOwnProperty.call(GENERATED_NOTES, row.reason.trim()) ? GENERATED_NOTES[row.reason.trim()] : undefined
  if (generated) return generated[locale]
  return creditDescription(row)
}

/** One invitation as GET /referrals gives it (backend, task #55): the friend's email masked, the points actually given. */
export type Referral = {
  id: number
  /** Masked by the backend ("te***@example.com"); "" when the account was deleted. */
  invitee_email: string
  status: "pending" | "activated" | "expired" | string
  created_at: string
  activated_at: string | null
  /** When the friend's first payment must come by for the payment reward; null: no limit. */
  expires_at: string | null
  /** Points the inviter got for this friend: signup_credits + paid_credits. */
  reward_credits: number
  signup_credits: number
  paid_credits: number
}

export type Referrals = {
  items: Referral[]
  total: number
  page: number
  limit: number
  stats: { total_referred: number; activated: number; pending: number; total_reward_credits: number }
}

/** The reader's invitations and their totals, newest first (GET /referrals, backend task #55; docs/frontend-api.md). */
export function getReferrals(token: string, page = 1, limit = 20): Promise<Referrals> {
  return apiRequest<Referrals>(`/referrals?page=${page}&limit=${limit}`, { authToken: token })
}
