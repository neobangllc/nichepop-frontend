/**
 * Whether another monitor fits the plan (#60). The numbers are the backend's (GET /reports/monitors
 * `limits`): `used` is what it counts, paused monitors included or not as it decides.
 */

import type { MonitorLimits } from './api/report-monitors'

export type MonitorRoom = 'room' | 'full' | 'none'

/** `none`: the plan includes no monitors. `full`: all in use. -1 means no limit. */
export function monitorRoom(limits: Pick<MonitorLimits, 'monitors' | 'used'> | null | undefined): MonitorRoom {
  if (!limits || limits.monitors < 0) return 'room'
  if (limits.monitors === 0) return 'none'
  return limits.used >= limits.monitors ? 'full' : 'room'
}

/** The plan's name as the pages show it: the backend's plan (Growth, Team…), else the account's. */
export function limitPlanName(limits: Pick<MonitorLimits, 'plan'> | null | undefined, fallback: string, names: Record<string, string>): string {
  const plan = (limits?.plan || fallback || '').toLowerCase()
  return names[plan] ?? (limits?.plan || fallback)
}
