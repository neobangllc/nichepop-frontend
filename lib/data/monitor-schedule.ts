/**
 * A monitor's schedule (backend #152, docs/report-monitors.md), worked out the way the backend
 * does: every frequency comes down to the local hours it runs at on each weekday.
 */

import { EVERY_HOURS, REPORT_CHANNELS, type ReportChannel, type ReportSettings } from '../api/daily-reports'

type Schedule = Pick<ReportSettings, 'frequency' | 'hour' | 'weekday' | 'weekdays' | 'every_hours' | 'hours'>

/** The local hours the schedule runs at on a weekday (0 = Sunday). */
export function hoursOn(s: Schedule, day: number): number[] {
  switch (s.frequency) {
    case 'hourly': {
      const every = s.every_hours && s.every_hours > 0 ? s.every_hours : 24
      return Array.from({ length: Math.ceil(24 / every) }, (_, i) => i * every)
    }
    case 'weekly': {
      const days = s.weekdays?.length ? s.weekdays : [s.weekday ?? 1]
      return days.includes(day) ? [s.hour] : []
    }
    case 'custom':
      if (s.weekdays?.length && !s.weekdays.includes(day)) return []
      return [...(s.hours ?? [])].sort((a, b) => a - b)
    default:
      return [s.hour]
  }
}

/** The shortest time between two runs, in hours (a week when it runs once a week or less). */
export function intervalHours(s: Schedule): number {
  const slots: number[] = []
  for (let d = 0; d < 7; d++) for (const h of hoursOn(s, d)) slots.push(d * 24 + h)
  if (slots.length < 2) return 7 * 24
  let gap = slots[0] + 7 * 24 - slots[slots.length - 1]
  for (let i = 1; i < slots.length; i++) gap = Math.min(gap, slots[i] - slots[i - 1])
  return gap
}

/** The interval an hourly monitor can have closest to `n` hours, rounding up (5 → 6). */
export function everyHoursFor(n: number): number {
  return EVERY_HOURS.find((h) => h >= n) ?? 12
}

const hh = (h: number) => `${String(h).padStart(2, '0')}:00`

export interface ScheduleWords {
  daily: (time: string) => string
  weekly: (days: string, time: string) => string
  hourly: (n: number) => string
  custom: (days: string, times: string) => string
  everyDay: string
  weekdaysShort: string[]
  listJoin: string
}

/** The schedule in a few words, e.g. "每天 09:00", "每 6 小时", "每周一 10:00". */
export function describeSchedule(s: Schedule, w: ScheduleWords): string {
  const days = (list: number[]) => [...list].sort((a, b) => a - b).map((d) => w.weekdaysShort[d]).join(w.listJoin)
  switch (s.frequency) {
    case 'hourly':
      return w.hourly(s.every_hours ?? 24)
    case 'weekly':
      return w.weekly(days(s.weekdays?.length ? s.weekdays : [s.weekday ?? 1]), hh(s.hour))
    case 'custom':
      return w.custom(s.weekdays?.length ? days(s.weekdays) : w.everyDay, [...(s.hours ?? [])].sort((a, b) => a - b).map(hh).join(w.listJoin))
    default:
      return w.daily(hh(s.hour))
  }
}

/**
 * The prefill of /monitors/new from its URL: the contract Ask AI links with (frontend
 * feat/ask-intents, lib/data/ask-intents.ts): `prompt`, `schedule` (daily | weekly | hourly),
 * `hour`, `minute`, `weekdays` (0–6, comma-separated), `every` (hours), `channels`
 * (feishu, email). Runs are on the hour: `minute` is dropped, and `every` becomes the next
 * interval the backend has. Unknown values are dropped; null when the link carries none.
 */
export function prefillFromParams(params: URLSearchParams): Partial<ReportSettings> | null {
  if (!['prompt', 'schedule', 'channels'].some((key) => params.has(key))) return null
  const intIn = (value: string | null, min: number, max: number) => {
    if (value === null || !/^\d+$/.test(value)) return undefined
    const n = Number(value)
    return n >= min && n <= max ? n : undefined
  }
  const out: Partial<ReportSettings> = {}
  const prompt = (params.get('prompt') ?? '').trim()
  if (prompt) out.question = prompt
  const schedule = params.get('schedule')
  if (schedule === 'daily' || schedule === 'weekly' || schedule === 'hourly') out.frequency = schedule
  const hour = intIn(params.get('hour'), 0, 23)
  if (hour !== undefined) out.hour = hour
  const weekdays = [...new Set((params.get('weekdays') ?? '').split(',').map((d) => intIn(d, 0, 6)).filter((d): d is number => d !== undefined))]
  if (weekdays.length) out.weekdays = weekdays.sort((a, b) => a - b)
  const every = intIn(params.get('every'), 1, 24)
  if (every !== undefined) out.every_hours = everyHoursFor(every)
  if (params.has('channels')) {
    out.channels = (params.get('channels') ?? '').split(',').filter((c): c is ReportChannel => (REPORT_CHANNELS as string[]).includes(c))
  }
  return out
}
