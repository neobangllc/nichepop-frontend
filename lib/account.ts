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

/** GET /usage: the signed-in user's plan, its rules and this month's use. */
export type Usage = {
  plan: UsagePlan;
  period_start: string;
  period_end: string;
  limits: PlanLimits;
  /** The fastest a monitor runs: "day", "hour" or e.g. "6h" (backend EveryLabel). */
  check_every: string;
  credits: { balance: number; monthly: number; used_this_month: number; expiring: number; next_expiry_at?: string };
  monitors: Counted;
  x_posts: Counted;
  api_keys: Counted;
};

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
  monthly_credits: { en: "Monthly plan points", zh: "每月套餐点数" },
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

/** The transaction's note in the page's language, without the API's English labels for monthly points and replies. */
export function creditNote(row: Pick<CreditTransaction, "source" | "kind" | "actor_id" | "reason">, locale: "en" | "zh" = "en"): string {
  if (row.source === "monthly_credits" || row.source === "agent_reply") return ""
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
