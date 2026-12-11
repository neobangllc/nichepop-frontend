import { intervalHours, type LimitCode, type MonitorSettings } from '../api/report-monitors'

/**
 * Why 「建监控」 on a monitor card did not make the monitor (2026-12-11 rule 8): found on the card before
 * sending (nothing to watch, no platform, a weekly one without days, faster than the plan allows), or
 * the backend's refusal (all the plan's monitors in use, too often, no points), or it failed.
 */
export type MonitorCardProblem = { code: 'plan' | 'platforms' | 'weekdays' | LimitCode | 'failed' }

/** What stops 「建监控」 before anything is sent; null: send it, and the backend checks again. */
export function monitorCardProblem(s: MonitorSettings, minIntervalHours = 1): MonitorCardProblem | null {
  if (s.targets.length === 0) return { code: 'plan' }
  if (s.platforms.length === 0) return { code: 'platforms' }
  if (s.frequency === 'weekly' && !s.weekdays?.length) return { code: 'weekdays' }
  if (intervalHours(s) < minIntervalHours) return { code: 'TOO_FREQUENT' }
  return null
}
