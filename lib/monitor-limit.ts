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

let lastTimeout = 0

/** A click just waited the limits out: the page it opens does not wait for them a second time. */
export function limitsJustTimedOut(now = Date.now()): boolean {
  return lastTimeout > 0 && now - lastTimeout < 30_000
}

/** How long a new monitor waits for the limits before it opens anyway: the save is checked by the backend all the same. */
export const LIMIT_CHECK_MS = 8000

/**
 * The limits for a click on "New monitor", or null when they could not be had in time (the request
 * failed, or did not answer within `ms`). Null lets the reader through (#60 follow-up): a limit
 * that cannot be read must not keep everyone out.
 */
export function limitsInTime<T>(load: () => Promise<T>, ms = LIMIT_CHECK_MS): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      lastTimeout = Date.now()
      resolve(null)
    }, ms)
    load().then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      () => {
        clearTimeout(timer)
        resolve(null)
      },
    )
  })
}
