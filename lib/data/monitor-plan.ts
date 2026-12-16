import type { MonitorSettings, PlanSuggestion } from '../api/report-monitors'
import { offerSettings, readMonitorOffer, readTargets } from './ask-intents'

/**
 * What `POST /reports/monitors/plan` said, for /monitors/new (task #46: the same reading as a monitor
 * card in Ask AI). Either a question back (only 「竞品」 or 「我的产品」, or nothing to watch): said in red
 * under the sentence, the form left alone. Or the plan: what to watch (with websites), the keywords and
 * platforms, the summary, and how often when the sentence said so, with what was asked for when monitors
 * cannot run at it (`scheduleAsked`). Without the new fields it reads as it always did.
 */
export type PlanReply =
  | { ask: string }
  | { patch: Partial<MonitorSettings>; summary: string; scheduleAsked?: string; suggestedQuestion?: string }

export function readPlanReply(raw: PlanSuggestion, current: MonitorSettings): PlanReply {
  const data = raw as unknown as Record<string, unknown>
  const ask = typeof data.question === 'string' ? data.question.trim() : ''
  if (ask) return { ask }
  const patch: Partial<MonitorSettings> = { targets: readTargets(raw.targets), keywords: raw.keywords ?? [], platforms: raw.platforms ?? [] }
  // How often, read as a card's is (only what monitors run at; anything else is dropped, never changed).
  const offer = readMonitorOffer({ ...data, subject: '-', prompt: '-' })
  let scheduleAsked: string | undefined
  let suggestedQuestion: string | undefined
  if (offer?.schedule) {
    const timed = offerSettings(offer, current.locale, current.timezone)
    Object.assign(patch, { frequency: timed.frequency, hour: timed.hour, minute: timed.minute, weekdays: timed.weekdays, every_hours: timed.every_hours })
    scheduleAsked = offer.schedule_asked
    suggestedQuestion = offer.suggested_question
  }
  return { patch, summary: typeof raw.summary === 'string' ? raw.summary : '', ...(scheduleAsked ? { scheduleAsked } : {}), ...(scheduleAsked && suggestedQuestion ? { suggestedQuestion } : {}) }
}

/**
 * The AI's answer on the new monitor form (task #52): its summary, then what the monitor runs at
 * instead of a frequency it cannot run at (`note`), one after the other in the same box; '' with neither.
 * After a Chinese full stop no space, as Chinese is written.
 */
export function planAnswer(summary: string | undefined, note: string | null | undefined): string {
  const said = summary?.trim() ?? ''
  if (!note) return said
  if (!said) return note
  return `${said}${/[。！？]$/.test(said) ? '' : ' '}${note}`
}
