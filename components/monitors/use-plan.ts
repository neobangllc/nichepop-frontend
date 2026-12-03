"use client"

import { useAccount } from "@/hooks/use-account"
import { planTier, type UsagePlan } from "@/lib/account"
import { DEMO_POINTS_USED, DEMO_SIGNUP_POINTS, DEMO_X_POSTS_USED, PLAN_LIMITS, type PlanLimits } from "@/lib/data/plans"
import { DEMO_MODE } from "@/lib/demo"

/**
 * The reader's plan and what it gives: from GET /usage when signed in, else the
 * free plan, with demo usage in demo builds and none otherwise.
 */
export function usePlan() {
  const { usage } = useAccount()
  // Tiers decide what the page offers; `name` is the plan as the backend calls it (Growth, Team…), for labels.
  const plan = planTier(usage?.plan)
  const name: UsagePlan = usage?.plan ?? plan
  const limits: PlanLimits = usage
    ? { points: usage.limits.monthly_credits, monitors: usage.limits.monitors, xPosts: usage.limits.x_posts, checkEvery: usage.check_every }
    : PLAN_LIMITS[plan]
  const xPostsUsed = usage ? usage.x_posts.used : DEMO_MODE ? DEMO_X_POSTS_USED[plan] : 0
  return { plan, name, limits, xPostsUsed, xPostsLeft: Math.max(0, limits.xPosts - xPostsUsed) }
}

/**
 * AI points left. Signed in: the ledger balance (the same number /credits shows).
 * Signed out: in demo builds the demo balance less what this visit's demo answers spent,
 * otherwise the plan's monthly points. null while a signed-in reader's balance is loading.
 */
export function usePoints(spent = 0) {
  const { isAuthenticated, usage } = useAccount()
  const { plan, limits } = usePlan()
  if (usage) return { balance: usage.credits.balance, monthly: usage.credits.monthly }
  if (isAuthenticated) return { balance: null, monthly: limits.points }
  if (!DEMO_MODE) return { balance: limits.points, monthly: limits.points }
  // Demo without a plan: the signup bonus, so a report (a flat 20 points) can be tried.
  const start = plan === "free" ? Math.max(limits.points, DEMO_SIGNUP_POINTS) : limits.points
  return { balance: start - DEMO_POINTS_USED[plan] - spent, monthly: start }
}
