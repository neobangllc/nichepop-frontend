import type { MonitorOffer } from '../api/agent'
import { EVERY_HOURS, type ReportMonitor } from '../api/report-monitors'
import type { Dictionary } from '../i18n/en'

/**
 * Ask AI intents (backend #46, frontend #43 and #45). Every message goes to the backend, which
 * decides what it is: answered only; answered, then a report suggested under the answer
 * (`report.offer`); answered, then a monitor suggested under it (`monitor.offer`, a question about
 * what is new); or, asked for outright, the suggestion alone. The page reads nothing itself: it
 * shows what the backend sends, and a monitor offer opens the Monitors form prefilled through the
 * URL below, where the reader confirms it.
 *
 * URL contract of /monitors/new (backend #152), every parameter optional:
 *
 *   from      `ask` when the link comes from Ask AI
 *   prompt    what the monitor runs each time: the request without its schedule and channels
 *   schedule  `daily` | `weekly` | `hourly`
 *   hour      0–23, with `minute` 0–59, for daily and weekly
 *   weekdays  for weekly: comma-separated 0–6, 0 = Sunday (as `weekday` in backend docs/daily-reports.md)
 *   every     for hourly: run every N hours, 1–23
 *   channels  comma-separated `feishu`, `email`
 *
 * A parameter left out was not in the request: the form keeps its own default. The time is in
 * the reader's time zone, which the form already knows. A monitor offer with no schedule is
 * prefilled as every day at 09:00 (monitorOfferPrefill).
 */

export type ScheduleKind = 'daily' | 'weekly' | 'hourly'
export type MonitorChannel = 'feishu' | 'email'

export interface MonitorPrefill {
  prompt: string
  schedule?: ScheduleKind
  hour?: number
  minute?: number
  /** Weekly only. 0 = Sunday. */
  weekdays?: number[]
  /** Hourly only. */
  every?: number
  channels: MonitorChannel[]
}

/** The link to /monitors/new carrying the prefill (contract above). */
export function monitorPrefillHref(prefill: MonitorPrefill): string {
  const params = new URLSearchParams({ from: 'ask' })
  if (prefill.prompt) params.set('prompt', prefill.prompt)
  if (prefill.schedule) params.set('schedule', prefill.schedule)
  if (prefill.hour !== undefined) {
    params.set('hour', String(prefill.hour))
    params.set('minute', String(prefill.minute ?? 0))
  }
  if (prefill.weekdays?.length) params.set('weekdays', prefill.weekdays.join(','))
  if (prefill.every) params.set('every', String(prefill.every))
  if (prefill.channels.length) params.set('channels', prefill.channels.join(','))
  return `/monitors/new?${params.toString()}`
}

const intIn = (value: string | null, min: number, max: number) => {
  if (value === null || !/^\d+$/.test(value)) return undefined
  const n = Number(value)
  return n >= min && n <= max ? n : undefined
}

/** Reads the prefill back on /monitors/new; null when the link did not carry one. Unknown values are dropped. */
export function parseMonitorPrefill(params: URLSearchParams): MonitorPrefill | null {
  if (!['prompt', 'schedule', 'channels'].some((key) => params.has(key))) return null
  const prefill: MonitorPrefill = {
    prompt: (params.get('prompt') ?? '').trim(),
    channels: (params.get('channels') ?? '').split(',').filter((c): c is MonitorChannel => c === 'feishu' || c === 'email'),
  }
  const schedule = params.get('schedule')
  if (schedule === 'daily' || schedule === 'weekly' || schedule === 'hourly') prefill.schedule = schedule
  const hour = intIn(params.get('hour'), 0, 23)
  if (hour !== undefined) {
    prefill.hour = hour
    prefill.minute = intIn(params.get('minute'), 0, 59) ?? 0
  }
  const weekdays = (params.get('weekdays') ?? '').split(',').map((d) => intIn(d, 0, 6)).filter((d): d is number => d !== undefined)
  if (weekdays.length) prefill.weekdays = [...new Set(weekdays)]
  const every = intIn(params.get('every'), 1, 23)
  if (every !== undefined) prefill.every = every
  return prefill
}

const isInt = (value: unknown, min: number, max: number): value is number => typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max

/**
 * A `monitor.offer` event or a saved `monitor_offer` message as the page keeps it, or null without
 * the two fields it needs (`subject`, `prompt`). A field outside the contract is dropped, so the card
 * and the form fall back to their defaults instead of showing it.
 */
export function readMonitorOffer(data: unknown): MonitorOffer | null {
  if (!data || typeof data !== 'object') return null
  const raw = data as Record<string, unknown>
  const subject = typeof raw.subject === 'string' ? raw.subject.trim() : ''
  const prompt = typeof raw.prompt === 'string' ? raw.prompt.trim() : ''
  if (!subject || !prompt) return null
  const offer: MonitorOffer = { subject, prompt }
  if (raw.schedule === 'daily' || raw.schedule === 'weekly' || raw.schedule === 'hourly') offer.schedule = raw.schedule
  if (offer.schedule !== 'hourly' && isInt(raw.hour, 0, 23)) {
    offer.hour = raw.hour
    if (isInt(raw.minute, 0, 59)) offer.minute = raw.minute
  }
  if (offer.schedule === 'weekly' && Array.isArray(raw.weekdays)) {
    const days = [...new Set(raw.weekdays.filter((d): d is number => isInt(d, 0, 6)))]
    if (days.length) offer.weekdays = days
  }
  if (offer.schedule === 'hourly' && isInt(raw.every, 1, 23)) offer.every = raw.every
  return offer
}

/**
 * What a monitor offer prefills on /monitors/new, and what its card shows. Without a schedule it is
 * every day at 09:00; a daily or weekly one without a time runs at 09:00, a weekly one without days
 * on Monday. Runs are on the hour: a minute is dropped. Channels are picked on the form.
 */
export function monitorOfferPrefill(offer: MonitorOffer): MonitorPrefill {
  // What the form would otherwise pick on its own is set here, so the card says what the form will show.
  const schedule = offer.schedule ?? 'daily'
  const prefill: MonitorPrefill = { prompt: offer.prompt, schedule, channels: [] }
  if (schedule === 'hourly') {
    // Without an interval the form keeps its own; the card says "every few hours" (scheduleText).
    // An interval the backend does not run (5 hours) becomes the next one it does (6), as the form does.
    if (offer.every) prefill.every = EVERY_HOURS.find((h) => h >= (offer.every as number)) ?? 12
    return prefill
  }
  // Monitors run on the hour (backend docs: "只按整点运行"), so the minute is not carried: the card,
  // the form and the saved monitor all say 15:00 for "下午 3 点半", rather than the card saying 15:30.
  prefill.hour = offer.hour ?? 9
  prefill.minute = 0
  // Weekly without days: Monday, as the form would.
  if (schedule === 'weekly') prefill.weekdays = offer.weekdays?.length ? offer.weekdays : [1]
  return prefill
}

const CLOCK_SLACK_MS = 5 * 60_000
const norm = (text: string) => text.toLowerCase().replace(/\s+/g, '')

/**
 * The monitor the reader made from an offer: created after the offer was shown (`shownAt`, ms) and
 * watching exactly its subject (each of "Pingward / StatusCake"), by a target's name or site or by
 * the monitor's name. Once there is one the card has done its job and its button goes, as a report
 * offer's does once its report is made in the chat. A monitor that existed before the offer never
 * counts, so asking again for a new time or angle still gets the button.
 */
export function monitorFor(offer: MonitorOffer, monitors: ReportMonitor[], shownAt: number | undefined): ReportMonitor | undefined {
  if (shownAt === undefined || !Number.isFinite(shownAt)) return undefined
  const parts = offer.subject.split(/\s*(?:\/|、|,|，|&)\s*/).map(norm).filter(Boolean)
  if (!parts.length) return undefined
  return monitors.find((m) => {
    // A few minutes of slack: `shownAt` may come from the browser's clock and `created_at` from the server's.
    if (!(Date.parse(m.created_at) >= shownAt - CLOCK_SLACK_MS)) return false
    const names = new Set([m.name, ...(m.settings?.targets ?? []).flatMap((t) => [t.name, t.domain])].filter((s): s is string => typeof s === 'string').map(norm))
    return names.has(norm(offer.subject)) || parts.every((part) => names.has(part))
  })
}

type ScheduleCopy = Dictionary['ask']['monitorOffer']

const pad = (n: number) => String(n).padStart(2, '0')

/** The card's "when" line, read from the same prefill the form gets: "每周一 15:00", "Every 6 hours", or null without a schedule. */
export function scheduleText(t: ScheduleCopy, prefill: Pick<MonitorPrefill, 'schedule' | 'hour' | 'minute' | 'weekdays' | 'every'>): string | null {
  const time = prefill.hour === undefined ? '' : `${pad(prefill.hour)}:${pad(prefill.minute ?? 0)}`
  switch (prefill.schedule) {
    case 'hourly':
      return prefill.every ? t.hourly(prefill.every) : t.hourlyNoEvery
    case 'daily':
      return time ? t.daily(time) : t.dailyNoTime
    case 'weekly': {
      const days = prefill.weekdays ?? []
      if (days.join(',') === '1,2,3,4,5') return t.workdays(time)
      return t.weekly(days.map((d) => t.weekdays[d]).join(t.join), time)
    }
    default:
      return null
  }
}
