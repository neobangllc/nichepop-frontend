import type { MonitorOffer } from '../api/agent'
import { REPORT_PLATFORMS, type ReportPlatform } from '../api/daily-reports'
import { EVERY_HOURS, MONITOR_LIMITS, readMonitor, type MonitorFrequency, type MonitorSettings, type MonitorTarget, type ReportMonitor } from '../api/report-monitors'
import type { Locale } from '../i18n'
import type { Dictionary } from '../i18n/en'
import { siteOf } from './monitor-targets'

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
 *   name      the monitor's name (the card's subject)
 *   targets   JSON `[{ "name", "domain"? }]`: what it watches, as set on the card (2026-12-11)
 *   keyword   what to look out for, once per keyword
 *   platforms comma-separated `x`, `reddit`, `linkedin`, `hn`, `bluesky`, `producthunt`
 *
 * With `targets` the plan is already settled (the card's 「更多设置」): the form opens on confirming
 * it and does not ask the AI to read the sentence again.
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
  /** The card ran at another frequency than the one asked for, still (task #52): what was asked for, so the form says so too. */
  scheduleAsked?: string
  /** Set on the card (2026-12-11): the plan, so the form does not read the sentence again. */
  name?: string
  targets?: MonitorTarget[]
  keywords?: string[]
  platforms?: ReportPlatform[]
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
  if (prefill.name) params.set('name', prefill.name)
  if (prefill.targets?.length) params.set('targets', JSON.stringify(prefill.targets.map((t) => (t.domain ? { name: t.name, domain: t.domain } : { name: t.name }))))
  for (const keyword of prefill.keywords ?? []) params.append('keyword', keyword)
  if (prefill.platforms?.length) params.set('platforms', prefill.platforms.join(','))
  if (prefill.scheduleAsked) params.set('asked', prefill.scheduleAsked)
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
  const name = (params.get('name') ?? '').trim().slice(0, MONITOR_LIMITS.name)
  if (name) prefill.name = name
  let rawTargets: unknown = null
  try {
    rawTargets = JSON.parse(params.get('targets') ?? 'null')
  } catch {
    // A link cut short: the form reads the sentence instead.
  }
  const targets = readTargets(rawTargets)
  if (targets.length) prefill.targets = targets
  const keywords = readWords(params.getAll('keyword'), MONITOR_LIMITS.keywords, MONITOR_LIMITS.keyword)
  if (keywords.length) prefill.keywords = keywords
  const platforms = readPlatforms((params.get('platforms') ?? '').split(','))
  if (platforms.length) prefill.platforms = platforms
  const asked = (params.get('asked') ?? '').trim().slice(0, 60)
  if (asked) prefill.scheduleAsked = asked
  return prefill
}

/** Targets as the backend or a link gives them: a name each (cut to the form's limits), a domain when it has one. */
export function readTargets(value: unknown): MonitorTarget[] {
  if (!Array.isArray(value)) return []
  const out: MonitorTarget[] = []
  for (const item of value) {
    const raw = typeof item === 'string' ? { name: item } : item && typeof item === 'object' ? (item as Record<string, unknown>) : null
    const name = raw && typeof raw.name === 'string' ? raw.name.trim().slice(0, MONITOR_LIMITS.target) : ''
    if (!name || out.some((t) => t.name.toLowerCase() === name.toLowerCase())) continue
    // A website as a host (`https://www.notion.so/` → `notion.so`); one that is not a website is dropped.
    const domain = raw && typeof raw.domain === 'string' ? siteOf(raw.domain) : ''
    out.push(domain ? { name, domain } : { name })
    if (out.length >= MONITOR_LIMITS.targets) break
  }
  return out
}

function readWords(value: unknown, max: number, length: number): string[] {
  if (!Array.isArray(value)) return []
  const out: string[] = []
  for (const item of value) {
    const word = typeof item === 'string' ? item.trim().slice(0, length) : ''
    if (word && !out.some((w) => w.toLowerCase() === word.toLowerCase())) out.push(word)
    if (out.length >= max) break
  }
  return out
}

function readPlatforms(value: unknown): ReportPlatform[] {
  if (!Array.isArray(value)) return []
  return [...new Set(value.filter((p): p is ReportPlatform => (REPORT_PLATFORMS as readonly unknown[]).includes(p)))]
}

function readChannels(value: unknown): MonitorChannel[] {
  if (!Array.isArray(value)) return []
  return [...new Set(value.filter((c): c is MonitorChannel => c === 'feishu' || c === 'email'))]
}

const isInt = (value: unknown, min: number, max: number): value is number => typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
/** An interval monitors run at (rule 3): 1, 2, 3, 4, 6, 8 or 12 hours. */
const isEvery = (value: unknown): value is number => (EVERY_HOURS as readonly number[]).includes(value as number)

/**
 * The card's field for the frequency the reader asked for but monitors cannot run at (task #46 B:
 * 「每 5 小时」, the card set to every 6 hours instead), as they said it. Its name is the backend's: kept
 * here in one place.
 */
export const SCHEDULE_ASKED = 'schedule_asked'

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
  // How often the reader asked for, when the card runs at the nearest supported one instead (task #46 B).
  const asked = raw[SCHEDULE_ASKED]
  if (typeof asked === 'string' && asked.trim()) offer.schedule_asked = asked.trim().slice(0, 60)
  // The plan prefilled from the sentence (2026-12-11). Values outside the contract are dropped.
  const targets = readTargets(raw.targets)
  if (targets.length) offer.targets = targets
  if (Array.isArray(raw.keywords)) offer.keywords = readWords(raw.keywords, MONITOR_LIMITS.keywords, MONITOR_LIMITS.keyword)
  const platforms = readPlatforms(raw.platforms)
  if (platforms.length) offer.platforms = platforms
  // Given, an empty list included: as given (task #52: [] is the reader's choice of no channel, saved on the card;
  // the backend gives ["email"] for a new card when it could not read what is connected). Not given at all:
  // the card offers the channels that are connected.
  if (Array.isArray(raw.channels)) offer.channels = readChannels(raw.channels)
  return offer
}

/** The platforms a monitor looks on when the sentence named none: the form's own default. */
export const DEFAULT_PLATFORMS: ReportPlatform[] = ['x', 'reddit', 'linkedin']

/**
 * What a monitor card prefills, to be changed on the card and made with 「建监控」 (2026-12-11): the
 * backend's plan, or, from an older backend without one, the subject watched on the default
 * platforms. The time is the offer's (every day at 09:00 without one). Channels: the backend's (only
 * connected ones), or without them every channel; the card drops those that cannot deliver once
 * that is known (lib/monitor-channels.ts), as the form does.
 */
export function offerSettings(offer: MonitorOffer, locale: Locale, timezone: string): MonitorSettings {
  const prefill = monitorOfferPrefill(offer)
  return {
    name: offer.subject.slice(0, MONITOR_LIMITS.name),
    question: offer.prompt.slice(0, MONITOR_LIMITS.question),
    targets: offer.targets?.length ? offer.targets : [{ name: offer.subject.slice(0, MONITOR_LIMITS.target) }],
    keywords: offer.keywords ?? [],
    platforms: (offer.platforms?.length ? offer.platforms : DEFAULT_PLATFORMS) as ReportPlatform[],
    locale,
    frequency: prefill.schedule ?? 'daily',
    hour: prefill.hour ?? 9,
    minute: prefill.minute ?? 0,
    weekdays: prefill.weekdays ?? [1],
    every_hours: prefill.every ?? 6,
    timezone,
    channels: offer.channels ? (offer.channels as MonitorChannel[]) : ['email', 'feishu'],
  }
}

/** The card's settings as a link to /monitors/new (「更多设置」): the whole plan, so the form opens on it. */
export function settingsPrefill(settings: MonitorSettings, offerMessageId?: string, asked?: string | null): MonitorPrefill {
  return {
    prompt: settings.question,
    schedule: settings.frequency,
    ...(settings.frequency === 'hourly' ? { every: settings.every_hours } : { hour: settings.hour, minute: settings.minute }),
    ...(settings.frequency === 'weekly' ? { weekdays: settings.weekdays } : {}),
    channels: settings.channels,
    ...(offerMessageId ? { offerMessageId } : {}),
    ...(settings.name ? { name: settings.name } : {}),
    targets: settings.targets,
    keywords: settings.keywords,
    platforms: settings.platforms,
    ...(asked ? { scheduleAsked: asked } : {}),
  }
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
 * monitor_offer message): the whole monitor as it is now (task #54), or an older snapshot of its name,
 * schedule and state only (`partial`). `deleted`: it is gone; `last`, how it was, which the card goes
 * back to (the backend writes it back on the card's message too). Null: none was made.
 */
export type MadeMonitor = ReportMonitor & { partial?: true }
export type OfferMonitor = MadeMonitor | { id: string; deleted: true; last?: ReportMonitor }

export const isMade = (monitor: OfferMonitor | null | undefined): monitor is MadeMonitor => Boolean(monitor && !('deleted' in monitor && monitor.deleted))

/** The `monitor` of a monitor_offer message (or of a reply that changed one), or null when none was made (or it cannot be read). */
export function readOfferMonitor(value: unknown): OfferMonitor | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Record<string, unknown>
  const id = typeof raw.id === 'string' ? raw.id : ''
  if (!id) return null
  if (raw.deleted === true) return { id, deleted: true }
  // Cached chats keep what readOfferMonitor made of it: read again, the same.
  if (raw.settings && typeof raw.settings === 'object' && raw.partial !== true) return readMonitor(raw as Parameters<typeof readMonitor>[0])
  // An older snapshot: its name, schedule and state. What it watches is not known: the card shows only these.
  const s = raw.schedule && typeof raw.schedule === 'object' ? (raw.schedule as Record<string, unknown>) : raw.settings && typeof raw.settings === 'object' ? (raw.settings as Record<string, unknown>) : {}
  const frequency: MonitorFrequency = s.frequency === 'weekly' || s.frequency === 'hourly' ? s.frequency : 'daily'
  const schedule: Record<string, unknown> = { frequency }
  if (isInt(s.hour, 0, 23)) schedule.hour = s.hour
  if (isInt(s.minute, 0, 59)) schedule.minute = s.minute
  if (Array.isArray(s.weekdays)) schedule.weekdays = s.weekdays.filter((d): d is number => isInt(d, 0, 6))
  // The monitor's own interval, as it is (an old one may be outside today's choices): shown, not changed.
  if (typeof s.every_hours === 'number' && Number.isInteger(s.every_hours) && s.every_hours > 0) schedule.every_hours = s.every_hours
  const read = readMonitor({ id, name: typeof raw.name === 'string' ? raw.name : '', schedule, settings: { channels: [] }, status: raw.status, paused_reason: raw.paused_reason })
  return { ...read, partial: true }
}

/** The newer of two readings of the same monitor: by its settings version, then by when it changed. */
function newer(a: ReportMonitor, b: ReportMonitor): ReportMonitor {
  if (a.settings_version !== undefined && b.settings_version !== undefined && a.settings_version !== b.settings_version) return a.settings_version > b.settings_version ? a : b
  return (b.updated_at || '') > (a.updated_at || '') ? b : a
}

/**
 * What the card shows of the monitor made from it. The snapshot read with the conversation (or brought
 * by a change in Ask AI), unless the monitor list fresh from the backend has a newer one: the monitor as
 * it is now there, or deleted when it is no longer in that list. A cached list never decides anything.
 */
export function offerMonitorView(snapshot: OfferMonitor | null | undefined, list?: { monitors: ReportMonitor[]; fresh: boolean }): OfferMonitor | null {
  if (!snapshot) return null
  if (!isMade(snapshot) || !list?.fresh) return snapshot
  const now = list.monitors.find((m) => m.id === snapshot.id)
  if (!now) return snapshot.partial ? { id: snapshot.id, deleted: true } : { id: snapshot.id, deleted: true, last: snapshot }
  if (snapshot.partial) return now
  // The status is the list's (paused or resumed on its page); the settings the newer reading's.
  const latest = newer(snapshot, now)
  if (latest === now) return now
  const shown: ReportMonitor = { ...latest, status: now.status, next_run_at: now.next_run_at }
  if (now.paused_reason) shown.paused_reason = now.paused_reason
  else delete shown.paused_reason
  return shown
}

/** A just-created monitor as a card's snapshot. */
export function offerMonitorOf(monitor: ReportMonitor): OfferMonitor {
  return monitor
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
