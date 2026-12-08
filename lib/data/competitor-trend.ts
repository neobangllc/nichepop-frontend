import type { CompetitorTrend } from '../types'

const KNOWN: readonly CompetitorTrend[] = ['up', 'down', 'flat']

/**
 * A competitor's traffic trend as the report can show it (backend #189, PR #208). The backend
 * writes `unknown` when it had no monthly traffic; anything else it does not send today (empty,
 * null, a missing field, a new value) is read the same way: unknown, never `flat`.
 */
export function competitorTrend(value: unknown): CompetitorTrend {
  if (typeof value !== 'string') return 'unknown'
  const trend = value.trim().toLowerCase()
  return (KNOWN as readonly string[]).includes(trend) ? (trend as CompetitorTrend) : 'unknown'
}
