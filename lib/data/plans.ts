import type { ReportKind } from '../types'
import type { PlansView } from '../plans'

// Demo data only: what the demo build shows without a backend. Signed-in pages read the
// real numbers from GET /usage and GET /plans; the backend (internal/plans) owns them.

/** NichePop's tiers: free (no paid plan) and the three on sale. */
export type PlanId = 'free' | 'starter' | 'growth' | 'team'

export interface PlanLimits {
  /** Points a plan gives each billing period (a yearly plan: each month; backend #210). */
  points: number
  monitors: number
  /** X posts read per month across all monitors. */
  xPosts: number
  /** The fastest a monitor runs: "day", "hour" or e.g. "6h" (backend EveryLabel). */
  checkEvery: string
}

/**
 * Demo copy of GET /plans (backend internal/plans/limits.go, 2026-12). Only the demo build reads it;
 * every other build asks the API and shows an error rather than these numbers.
 */
export const DEMO_PLANS: PlansView = {
  plans: [
    { plan: 'starter', billing_plan: 'starter', monthly_usd: 49, yearly_usd: 39, monthly_credits: 500, monitors: 3, monitor_every_seconds: 86400 },
    { plan: 'growth', billing_plan: 'pro', monthly_usd: 149, yearly_usd: 119, monthly_credits: 2000, monitors: 10, monitor_every_seconds: 21600 },
    { plan: 'team', billing_plan: 'premium', monthly_usd: 399, yearly_usd: 319, monthly_credits: 6000, monitors: 30, monitor_every_seconds: 3600 },
  ],
  costs: { ask: 1, monitor_run: 5, report: 20 },
  trial_days: 3,
  trial_credits: 100,
}

// Free: no monthly points (the signup bonus is all there is) and one daily monitor (host.reports.free_monitors).
export const PLAN_LIMITS: Record<PlanId, PlanLimits> = {
  free: { points: 0, monitors: 1, xPosts: 0, checkEvery: 'day' },
  starter: { points: 500, monitors: 3, xPosts: 0, checkEvery: 'day' },
  growth: { points: 2000, monitors: 10, xPosts: 2000, checkEvery: '6h' },
  team: { points: 6000, monitors: 30, xPosts: 4000, checkEvery: 'hour' },
}

export type PointCharge = { date: string; task: ReportKind | 'followUp'; query: string; points: number }

/** Demo point history, newest first: a report is a flat 20 points, a follow-up 1. Free accounts have only used the first entry. */
export const DEMO_POINT_HISTORY: PointCharge[] = [
  { date: '2026-10-18', task: 'keyword', query: 'driftbound codes', points: 20 },
  { date: '2026-10-17', task: 'followUp', query: 'driftbound codes', points: 1 },
  { date: '2026-10-17', task: 'idea', query: 'receipt scanner for freelancers', points: 20 },
  { date: '2026-10-16', task: 'followUp', query: 'AI video generation', points: 1 },
  { date: '2026-10-15', task: 'followUp', query: 'pagepulse.dev', points: 1 },
  { date: '2026-10-14', task: 'followUp', query: 'pixel siege wiki', points: 1 },
]

export const demoPointHistory = (plan: PlanId) => (plan === 'free' ? DEMO_POINT_HISTORY.slice(0, 1) : DEMO_POINT_HISTORY)

/**
 * Demo: the points a reader without a plan starts with, the backend's signup bonus (host.signup_credits,
 * backend docs/plans.md). It covers a flat-price report, so the demo can show one being made.
 */
export const DEMO_SIGNUP_POINTS = 100

const spent = (plan: PlanId) => demoPointHistory(plan).reduce((sum, c) => sum + c.points, 0)

/** Demo balances so the app shows realistic usage. */
export const DEMO_POINTS_USED: Record<PlanId, number> = { free: spent('free'), starter: spent('starter'), growth: spent('growth'), team: spent('team') }
export const DEMO_X_POSTS_USED: Record<PlanId, number> = { free: 0, starter: 0, growth: 452, team: 952 }

/** A single Ask AI task never spends more than this without asking first. */
export const TASK_POINT_CAP = 15
