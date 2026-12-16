import type { MonitorOffer } from '../api/agent'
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

/**
 * A part of a monitor card that a sentence in Ask AI can change (2026-12-14 rule 13): what it watches,
 * the keywords, where, how often (time, days, interval together), where results go, and its name and
 * sentence.
 */
export type CardPart = 'targets' | 'keywords' | 'platforms' | 'schedule' | 'channels' | 'subject' | 'prompt'

/** The backend's names for what it changed (a card's own field names), as card parts; unknown ones are dropped. */
const PART_OF: Record<string, CardPart> = {
  targets: 'targets',
  keywords: 'keywords',
  platforms: 'platforms',
  channels: 'channels',
  schedule: 'schedule',
  hour: 'schedule',
  minute: 'schedule',
  weekdays: 'schedule',
  every: 'schedule',
  subject: 'subject',
  prompt: 'prompt',
}

const ALL_PARTS: CardPart[] = ['targets', 'keywords', 'platforms', 'schedule', 'channels', 'subject', 'prompt']

/** Something was changed but none of its names is known (a name this page does not have yet): every part takes the new values. */
export function readChangedParts(value: unknown): CardPart[] {
  if (!Array.isArray(value)) return []
  const parts = value.map((v) => (typeof v === 'string' ? PART_OF[v] : undefined)).filter((p): p is CardPart => Boolean(p))
  if (!parts.length && value.length) return ALL_PARTS
  return [...new Set(parts)]
}

/**
 * The card after a sentence changed it (rule 13): only the parts it changed take the new values;
 * everything else the reader may have changed by hand on the card, and not built yet, stays.
 */
export function applyCardEdit(current: MonitorSettings, fresh: MonitorSettings, changed: readonly CardPart[]): MonitorSettings {
  const next = { ...current }
  for (const part of changed) {
    if (part === 'targets') next.targets = fresh.targets
    else if (part === 'keywords') next.keywords = fresh.keywords
    else if (part === 'platforms') next.platforms = fresh.platforms
    else if (part === 'channels') next.channels = fresh.channels
    else if (part === 'subject') next.name = fresh.name
    else if (part === 'prompt') next.question = fresh.question
    else {
      next.frequency = fresh.frequency
      next.hour = fresh.hour
      next.minute = fresh.minute
      next.weekdays = fresh.weekdays
      next.every_hours = fresh.every_hours
    }
  }
  return next
}

/** The same how-often: frequency, and its time and days, or its interval. */
export function sameSchedule(a: MonitorSettings, b: MonitorSettings): boolean {
  if (a.frequency !== b.frequency) return false
  if (a.frequency === 'hourly') return a.every_hours === b.every_hours
  if (a.hour !== b.hour || a.minute !== b.minute) return false
  return a.frequency !== 'weekly' || (a.weekdays ?? []).join() === (b.weekdays ?? []).join()
}

/**
 * The frequency the reader asked for that monitors cannot run at (task #46 B), while the card still runs
 * at the one put in its place (`offered`): the card then says what was changed. Once the reader set
 * another how-often by hand it is theirs, and nothing is said.
 */
export function scheduleAsked(asked: string | undefined, card: MonitorSettings, offered: MonitorSettings): string | null {
  return asked && sameSchedule(card, offered) ? asked : null
}

/**
 * A monitor card as the reader left it (task #52), in the card's own shape, as the backend saves it on the
 * message: what it watches, the keywords, where, how often and where results go take the card's values;
 * the subject and the sentence stay. `offered`: the settings the card started from (offerSettings of
 * `offer`). Once how often is changed by hand, what was asked for (`schedule_asked`) no longer holds, and goes.
 */
export function offerFromSettings(offer: MonitorOffer, s: MonitorSettings, offered: MonitorSettings): MonitorOffer {
  const { schedule_asked, ...rest } = offer
  delete rest.hour
  delete rest.minute
  delete rest.weekdays
  delete rest.every
  const out: MonitorOffer = {
    ...rest,
    schedule: s.frequency,
    ...(s.frequency === 'hourly' ? { every: s.every_hours } : { hour: s.hour, minute: s.minute }),
    ...(s.frequency === 'weekly' ? { weekdays: s.weekdays } : {}),
    targets: s.targets.map((t) => (t.domain ? { name: t.name, domain: t.domain } : { name: t.name })),
    keywords: s.keywords,
    platforms: s.platforms,
    channels: s.channels,
  }
  if (schedule_asked && sameSchedule(s, offered)) out.schedule_asked = schedule_asked
  return out
}

/**
 * What a sentence in Ask AI changed on a monitor already made (task #54): what it watches, the keywords,
 * where, how often (time, days, interval, time zone together), where results go, its name and what it
 * looks out for (`description`).
 */
export type MonitorPart = 'targets' | 'keywords' | 'platforms' | 'schedule' | 'channels' | 'name' | 'description'

const MONITOR_PART_OF: Record<string, MonitorPart> = {
  targets: 'targets',
  keywords: 'keywords',
  platforms: 'platforms',
  channels: 'channels',
  schedule: 'schedule',
  frequency: 'schedule',
  hour: 'schedule',
  minute: 'schedule',
  weekdays: 'schedule',
  every: 'schedule',
  every_hours: 'schedule',
  timezone: 'schedule',
  name: 'name',
  subject: 'name',
  description: 'description',
  prompt: 'description',
}

const ALL_MONITOR_PARTS: MonitorPart[] = ['targets', 'keywords', 'platforms', 'schedule', 'channels', 'name', 'description']

/** The backend's names for what it changed on a monitor, as parts; something changed under names this page does not know lights everything. */
export function readMonitorParts(value: unknown): MonitorPart[] {
  if (!Array.isArray(value)) return []
  const parts = value.map((v) => (typeof v === 'string' ? MONITOR_PART_OF[v] : undefined)).filter((p): p is MonitorPart => Boolean(p))
  if (!parts.length && value.length) return ALL_MONITOR_PARTS
  return [...new Set(parts)]
}
