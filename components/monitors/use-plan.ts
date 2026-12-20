"use client"

import { useAccount } from "@/hooks/use-account"
import { planTier, usedThisPeriod, type UsagePlan } from "@/lib/account"
import { DEMO_POINTS_USED, DEMO_SIGNUP_POINTS, DEMO_X_POSTS_USED, PLAN_LIMITS, type PlanLimits } from "@/lib/data/plans"
import { DEMO_MODE } from "@/lib/demo"
import { isTrialSubscription } from "@/lib/billing-state"

/**
 * The reader's plan and what it gives: from GET /usage when signed in, else the
 * free plan, with demo usage in demo builds and none otherwise.
 */
export function usePlan() {
  const { usage } = useAccount()
  // Tiers decide what the page offers; `name` is the plan as the backend calls it (Growth, Team…), for labels.
  // The plan the account has now: the subscription state's entitled plan (#94), else /usage's plan (the same thing).
  const current = (usage?.subscription?.entitled_plan || usage?.plan) as UsagePlan | undefined
  const plan = planTier(current)
  const name: UsagePlan = current ?? plan
  const limits: PlanLimits = usage
    ? { points: usage.limits.monthly_credits, monitors: usage.limits.monitors, xPosts: usage.limits.x_posts, checkEvery: usage.check_every }
    : PLAN_LIMITS[plan]
  const xPostsUsed = usage ? usage.x_posts.used : DEMO_MODE ? DEMO_X_POSTS_USED[plan] : 0
  return { plan, name, limits, xPostsUsed, xPostsLeft: Math.max(0, limits.xPosts - xPostsUsed) }
}

/**
 * AI points left. Signed in: the ledger balance (the same number /credits shows).
 * Signed out: in demo builds the demo balance less what this visit's demo answers spent,
 * otherwise the plan's points a period. null while a signed-in reader's balance is loading.
 *
 * `monthly` is what the plan gives a whole billing period; `scale` is what a bar of the balance is
 * measured against: the plan's points, or during a trial the user's current trial pool (sign-up/existing
 * balance plus what was spent this period), since the plan's points arrive only with the first payment.
 * `trialing` says which.
 */
export function usePoints(spent = 0) {
  const { isAuthenticated, usage, usageFresh } = useAccount()
  const { plan, limits } = usePlan()
  if (usage) {
    const trialing = isTrialSubscription(usage.subscription)
    const balance = usage.credits.balance
    // During a trial no extra trial credits are granted (trial_credits is 0): measure against the trial pool (balance + used).
    const scale = Math.max(balance, trialing ? Math.max(usage.credits.granted_this_period ?? 0, balance + usedThisPeriod(usage.credits)) : usage.credits.monthly)
    // Display uses `balance` immediately; spending/gating checks must use `freshBalance` (null until live /usage returns).
    return { balance, freshBalance: usageFresh ? balance : null, monthly: usage.credits.monthly, scale, trialing, fresh: usageFresh }
  }
  if (isAuthenticated) return { balance: null, freshBalance: null, monthly: limits.points, scale: limits.points, trialing: false, fresh: false }
  if (!DEMO_MODE) return { balance: limits.points, freshBalance: limits.points, monthly: limits.points, scale: limits.points, trialing: false, fresh: true }
  // Demo without a plan: the signup bonus, so a report (a flat 20 points) can be tried.
  const start = plan === "free" ? Math.max(limits.points, DEMO_SIGNUP_POINTS) : limits.points
  const demoBalance = start - DEMO_POINTS_USED[plan] - spent
  return { balance: demoBalance, freshBalance: demoBalance, monthly: start, scale: start, trialing: false, fresh: true }
}
