import type { MonitorOffer } from '../api/agent'
import { EVERY_HOURS, type MonitorFrequency, type MonitorSchedule, type ReportMonitor } from '../api/report-monitors'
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
 *   every     for hourly: run every N hours, one of 1, 2, 3, 4, 6, 8, 12 (others are dropped)
 *   channels  comma-separated `feishu`, `email`
 *   offer     the id of the monitor_offer message the link came from: sent on create as
 *             `offer_message_id`, so the card shows the monitor made from it (rule 1)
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
  /** The Ask AI card (monitor_offer message) it came from. */
  offerMessageId?: string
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
  if (prefill.offerMessageId) params.set('offer', prefill.offerMessageId)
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
  if (every !== undefined && isEvery(every)) prefill.every = every
  const offer = (params.get('offer') ?? '').trim()
  if (offer) prefill.offerMessageId = offer
  return prefill
}

const isInt = (value: unknown, min: number, max: number): value is number => typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
/** An interval monitors run at (rule 3): 1, 2, 3, 4, 6, 8 or 12 hours. */
const isEvery = (value: unknown): value is number => (EVERY_HOURS as readonly number[]).includes(value as number)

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
  // Only an interval monitors run at; another one is dropped (the card then says "every few hours"), never changed.
  if (offer.schedule === 'hourly' && isEvery(raw.every)) offer.every = raw.every
  return offer
}

/**
 * What a monitor offer prefills on /monitors/new, and what its card shows. Without a schedule it is
 * every day at 09:00; a daily or weekly one without a time runs at 09:00, a weekly one without days
 * on Monday. The minute is kept (rule 3). Channels are picked on the form.
 */
export function monitorOfferPrefill(offer: MonitorOffer, offerMessageId?: string): MonitorPrefill {
  // What the form would otherwise pick on its own is set here, so the card says what the form will show.
  const schedule = offer.schedule ?? 'daily'
  const prefill: MonitorPrefill = { prompt: offer.prompt, schedule, channels: [], ...(offerMessageId ? { offerMessageId } : {}) }
  if (schedule === 'hourly') {
    // Without an interval the form keeps its own; the card says "every few hours" (scheduleText).
    if (offer.every) prefill.every = offer.every
    return prefill
  }
  prefill.hour = offer.hour ?? 9
  prefill.minute = offer.hour === undefined ? 0 : (offer.minute ?? 0)
  // Weekly without days: Monday, as the form would.
  if (schedule === 'weekly') prefill.weekdays = offer.weekdays?.length ? offer.weekdays : [1]
  return prefill
}

/**
 * The monitor made from a card, as the backend says when the conversation is read (`monitor` of a
 * monitor_offer message): its name, schedule and state, or that it was deleted. Null: none was made.
 */
export type OfferMonitor =
  | { id: string; deleted?: false; name: string; schedule: Partial<MonitorSchedule> & { frequency: MonitorFrequency }; status: string; paused_reason?: string }
  | { id: string; deleted: true }

/** The `monitor` of a monitor_offer message, or null when none was made (or it cannot be read). */
export function readOfferMonitor(value: unknown): OfferMonitor | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Record<string, unknown>
  const id = typeof raw.id === 'string' ? raw.id : ''
  if (!id) return null
  if (raw.deleted === true) return { id, deleted: true }
  const s = raw.schedule && typeof raw.schedule === 'object' ? (raw.schedule as Record<string, unknown>) : {}
  const frequency: MonitorFrequency = s.frequency === 'weekly' || s.frequency === 'hourly' ? s.frequency : 'daily'
  const schedule: Partial<MonitorSchedule> & { frequency: MonitorFrequency } = { frequency }
  if (isInt(s.hour, 0, 23)) schedule.hour = s.hour
  if (isInt(s.minute, 0, 59)) schedule.minute = s.minute
  if (Array.isArray(s.weekdays)) schedule.weekdays = s.weekdays.filter((d): d is number => isInt(d, 0, 6))
  // The monitor's own interval, as it is (an old one may be outside today's choices): shown, not changed.
  if (typeof s.every_hours === 'number' && Number.isInteger(s.every_hours) && s.every_hours > 0) schedule.every_hours = s.every_hours
  return {
    id,
    name: typeof raw.name === 'string' ? raw.name : '',
    schedule,
    status: typeof raw.status === 'string' ? raw.status : '',
    ...(typeof raw.paused_reason === 'string' && raw.paused_reason ? { paused_reason: raw.paused_reason } : {}),
  }
}

/**
 * What the card shows of the monitor made from it. The snapshot read with the conversation, unless
 * the monitor list fresh from the backend says more: the monitor as it is now there, or deleted when
 * it is no longer in that list. A cached list never decides anything.
 */
export function offerMonitorView(snapshot: OfferMonitor | null | undefined, list?: { monitors: ReportMonitor[]; fresh: boolean }): OfferMonitor | null {
  if (!snapshot) return null
  if (snapshot.deleted || !list?.fresh) return snapshot
  const now = list.monitors.find((m) => m.id === snapshot.id)
  if (!now) return { id: snapshot.id, deleted: true }
  const { frequency, hour, minute, weekdays, every_hours } = now.settings
  return { id: now.id, name: now.name, schedule: { frequency, hour, minute, weekdays, every_hours }, status: now.status, ...(now.paused_reason ? { paused_reason: now.paused_reason } : {}) }
}

/** A just-created monitor as a card's snapshot. */
export function offerMonitorOf(monitor: ReportMonitor): OfferMonitor {
  return offerMonitorView({ id: monitor.id, name: '', schedule: { frequency: 'daily' }, status: '' }, { monitors: [monitor], fresh: true }) as OfferMonitor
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
