import type { Message, MonitorOffer, ReportOffer, Run, RunEvent, SavedReplyPayload } from '../api/agent'
import type { ReportSnapshot } from '../api/report-list'
import type { Locale } from '../i18n'
import { demoAnswer, demoReplySteps } from './ask-demo-answers'
import { demoScheduleOffer } from './ask-demo-schedule'
import { isMade, readMonitorOffer, readOfferMonitor, type OfferMonitor } from './ask-intents'
import { readChangedParts, readMonitorParts, type CardPart, type MonitorPart } from './monitor-offer'
import { readMode, readQuickReplies, type AskMode } from './ask-modes'
import type { RadarReport, ReportKind } from '../types'
import { OFFERED_KINDS, REPORT_PLANS, REPORT_PRICE, getFollowUps, offeredKind, reportFor } from './reports'
import { readRequestedBy, type RequestedBy } from '../requested-by'

// A conversation as the Ask AI page shows it. Replies and reports are runs on the backend:
// their events (lib/api/agent.ts) are folded into the message they belong to by applyRunEvent.

/** One tool call of a run: which data it looked up and what that cost. */
export interface RunStep {
  id: string
  /** The backend tool, e.g. `serp_top`; components/chat/run-steps.tsx names it. */
  tool: string
  /** What it looked up, e.g. the keyword. */
  detail: string
  /**
   * `stopped`: still running when the reader stopped the run. `skipped`: the run's research budget
   * (time or data calls) ended it before it brought data (backend #189/#190 `outcome`, or an older
   * backend's limit error): not a failure, the answer is written from what was found.
   */
  status: 'running' | 'done' | 'error' | 'stopped' | 'skipped'
  credits: number
  /** A web search's result pages (task #46 A), when the backend sends them: shown under the step. */
  pages?: string[]
  /**
   * A web search the backend did not make (task #46 joint run, item 1): the run's limit reached, or the
   * search unavailable. Live from tool.completed `error`, saved as `refused`; the step is not a success.
   */
  refused?: SearchRefusal
}

export type SearchRefusal = 'limit' | 'unavailable'

/** The provider's web search step (`web_search`). */
export const isWebSearch = (tool: string) => baseTool(tool.trim()) === 'web_search'

/** Why a web search was not made, as tool.completed's `error` or a saved step's `refused` says it. */
export function searchRefusal(tool: string, value: unknown): SearchRefusal | undefined {
  return isWebSearch(tool) && (value === 'limit' || value === 'unavailable') ? value : undefined
}

/**
 * The backend's field for a step's result pages, on tool.completed and on a saved step (task #46 A:
 * the web search). Kept in one place: its name is the backend's.
 */
export const STEP_PAGES = 'urls'

/**
 * A page's address as one page: without its `#anchor` (the same page found twice, at `#1` and `#2`, is
 * one page; joint run of task #46, item 5). Not a web address: null.
 */
export function pageUrl(value: unknown): string | null {
  if (typeof value !== 'string' || !/^https?:\/\/\S+$/i.test(value.trim())) return null
  const page = value.trim().replace(/#.*$/, '')
  try {
    new URL(page)
    return page
  } catch {
    return null
  }
}

/** Query parameters that only say where a click came from: the same page with or without them is one page. */
const TRACKING_PARAM = /^(utm_[a-z_]+|gclid|fbclid|msclkid|mc_cid|mc_eid|ref_src|spm)$/i

/**
 * Which page a web address is, to list it once among a reply's sources (#64): http and https, `www.`,
 * the host's case, a default port, a trailing slash and tracking parameters do not make another page.
 * Other pages of the same site are other pages.
 */
export function pageKey(url: string): string {
  try {
    const u = new URL(url)
    const host = u.hostname.toLowerCase().replace(/^www\./, '')
    const params = [...u.searchParams.entries()].filter(([name]) => !TRACKING_PARAM.test(name))
    const query = params.length ? `?${new URLSearchParams(params).toString()}` : ''
    const path = u.pathname.replace(/\/+$/, '')
    return `${host}${u.port && u.port !== '80' && u.port !== '443' ? `:${u.port}` : ''}${path}${query}`
  } catch {
    return url
  }
}

/** Adds a page to a reply's sources unless it is already there (pageKey); the first address of a page is kept. */
export function withSource(sources: readonly string[], url: string): readonly string[] {
  const key = pageKey(url)
  return sources.some((s) => pageKey(s) === key) ? sources : [...sources, url]
}

/** Web addresses, each once (anchors dropped). */
export const pageUrls = (values: readonly unknown[]): string[] => [...new Set(values.map(pageUrl).filter((v): v is string => v !== null))]

/**
 * What each of a reply's sources shows (#64): the site alone, or with the page's path when another
 * source is on the same site, so two pages of one site never look like the same source twice.
 */
export function sourceLabels(urls: readonly string[]): string[] {
  const parts = urls.map((url) => {
    try {
      const u = new URL(url)
      return { host: u.hostname.toLowerCase().replace(/^www\./, ''), path: `${u.pathname.replace(/\/+$/, '')}${u.search}` }
    } catch {
      return { host: url, path: '' }
    }
  })
  return parts.map(({ host, path }) => (path && parts.filter((p) => p.host === host).length > 1 ? `${host}${decodeSafe(path)}` : host))
}

const decodeSafe = (text: string) => {
  try {
    return decodeURI(text)
  } catch {
    return text
  }
}

/** A reply's sources: each page once (anchors dropped; pageKey, #64). */
export const sourceUrls = (values: readonly unknown[]): string[] =>
  values
    .map(pageUrl)
    .filter((v): v is string => v !== null)
    .reduce<string[]>((list, url) => withSource(list, url) as string[], [])

/** A step's result pages: web addresses only, each page once, at most 8. */
export function stepPages(data: unknown): string[] {
  const raw = data && typeof data === 'object' ? (data as Record<string, unknown>)[STEP_PAGES] : undefined
  if (!Array.isArray(raw)) return []
  return pageUrls(raw).slice(0, 8)
}

/**
 * Why a run did not deliver: a code of the backend (BUSY, INSUFFICIENT_CREDITS, TIMEOUT, …), or
 * QUEUE_TIMEOUT: the backend's TIMEOUT for a run that never started because it waited too long for a
 * slot (backend #156). It is the site being busy, not the analyst being slow, and nothing was charged.
 */
export interface RunError {
  code: string
  /** INSUFFICIENT_CREDITS: what the work needs and what is left. */
  need?: number
  balance?: number
  /** BUSY: the reply still being written in the same conversation (backend #156), and that conversation. */
  conversationId?: string
  runId?: string
  /**
   * INSUFFICIENT_CREDITS to a conversation's first message (backend #169): the backend deleted the
   * conversation, so the page forgets it and starts a new chat with the question back in the box.
   */
  conversationDeleted?: boolean
}

export interface RunState {
  runId?: string
  status: 'running' | 'done' | 'failed' | 'canceled'
  steps: RunStep[]
  /** run.notice codes: CREDIT_CAP, INSUFFICIENT_CREDITS, and ones kept only for the record (RESEARCH_STOPPED, ROUND_LIMIT). */
  notices: string[]
  /** Points the run was charged. */
  points: number
  /** Points given back because it failed or was stopped. */
  refunded: number
  error?: RunError
  /**
   * While it waits for a slot (run.queued, or `queue_position` of a reloaded conversation's run):
   * its place in the site's queue, 1 starts next. Roughly: shown as "about N ahead". Gone once it starts.
   */
  queuePosition?: number
  /** run.started came: the run left the queue. A TIMEOUT before it is a QUEUE_TIMEOUT. */
  started?: boolean
}

/** The page's own code for a run that waited too long for a slot and never started (backend #156). */
export const QUEUE_TIMEOUT = 'QUEUE_TIMEOUT'

/**
 * The backend's error message for a run that waited too long in the queue (backend #156,
 * internal/service/agent_queue.go `queueTimeoutMessage`): the only way a saved reply tells it apart
 * from a reply that ran out of time, as the saved payload keeps no run.started.
 */
const QUEUE_TIMEOUT_MESSAGE = /^too many replies and reports are being written/i

/**
 * A run's TIMEOUT is a queue timeout: the backend's queue message says so, or, without a message,
 * the run never started (`started`).
 */
export const isQueueTimeout = (code: string, message: unknown, started: boolean) =>
  code === 'TIMEOUT' && (typeof message === 'string' && message ? QUEUE_TIMEOUT_MESSAGE.test(message) : !started)

/** A place in the queue as the backend gives it: a whole number from 1, else nothing. */
export const queuePlace = (value: unknown): number | undefined => (typeof value === 'number' && Number.isInteger(value) && value >= 1 ? value : undefined)

export type ChatMessage =
  /**
   * `requestedBy`: asked in a Feishu group, by whom (lib/requested-by.ts); absent when asked on the web.
   * `mode`: asked in the report or monitor mode (lib/data/ask-modes.ts), shown as a small tag; absent for Ask AI.
   */
  | { id: string; role: 'user'; text: string; requestedBy?: RequestedBy; mode?: Exclude<AskMode, 'ask'> }
  /** A user message taken from the starter prompts (seeded conversations). */
  | { id: string; role: 'user'; starter: ReportKind }
  /**
   * The analyst's reply, written as it streams in. `quickReplies`: the choices under a follow-up question
   * (2026-12-11). `final`: message.completed came, so the text is what the backend saved; a run that
   * completes without it saved no text (a round that only confirms, backend #232), and what streamed is dropped.
   * `modeDone`: its run ended the report mode (run.completed `mode_done`, 2026-12-12: the report started),
   * so the box goes back to Ask AI. Live only: a reload reads the mode again from the messages.
   * `modeReportId`: the report that turn started or pointed to (run.completed `report_id`): one already
   * here (the same subject still being written) needs no reading of the conversation again.
   * `needsPoints`: the mode's turn did not start for want of points (message.completed `refused`).
   * `leadText`: the text the program wrote at the start of the reply (batch 12-18 rule 1, `lead_text`; live,
   * the `message.delta`s marked `program`): the choices go right under it, before the rest (replySections).
   * `requestId`: the `request_id` its question was sent with in this visit, sent again by 「再试一次」 while
   * the backend has not answered (lib/data/reply-retry.ts). `retryOf`: a retry of run `runId` sent with
   * `requestId` and not answered clearly yet, so clicking again sends the same one.
   */
  | ({ id: string; role: 'ai'; type: 'text'; text: string; sources: string[]; quickReplies?: string[]; leadText?: string; final?: boolean; modeDone?: boolean; modeReportId?: string; needsPoints?: boolean; /** Its turn changed a monitor draft card (rule 13): a reply charged nothing says so. */ cardEdit?: boolean; /** Its turn changed a monitor already made (task #54). */ monitorEdit?: MonitorEdit; requestId?: string; retryOf?: { runId: string; requestId: string } } & RunState)
  /**
   * The analyst suggests a report and what it costs; `kind` is the one picked. It follows the reply when
   * the question was about a product or a market, or stands alone when the reader asked for the report.
   */
  /**
   * `reportId`: the report generated from this offer, as the backend says when the conversation is read
   * (or as this visit started it); while there is one the offer cannot be taken again. `starting`: the
   * reader just took it and the backend has not named the report yet.
   */
  /** `offerMessageId`: the saved report_offer message (its id, or `message_id` of the live event), sent when a report is started from it. */
  /**
   * `draft`: the type and subject last sent from the card in this visit (changed on the card, 2026-12-11):
   * a refused start shows them again. Never saved: a reload shows the analyst's suggestion.
   */
  | { id: string; role: 'ai'; type: 'offer'; offer: ReportOffer; kind: ReportKind; reportId?: string; starting?: boolean; offerMessageId?: string; draft?: { kind: ReportKind; subject: string } }
  /**
   * A report card: a window on one report (owner's skeleton, 2026-12-09). It knows which report it
   * shows (`reportId`) and shows the report as the backend has it: `snapshot` read with the
   * conversation, then the report itself (lib/data/report-card.ts). Its own RunState is only the run
   * this page is following, for the lookups as they happen; it never decides the report's state.
   * `deleted`: the report was deleted (`report: null`, or deleted on the Reports page).
   */
  | ({ id: string; role: 'report'; kind: ReportKind; subject: string; reportId?: string; report?: RadarReport; snapshot?: ReportSnapshot; deleted?: boolean; /** The offer it was started from in this visit. */ offerId?: string; /** Read with the conversation: started from a report offer there (its request names it). */ fromOffer?: boolean; /** Generated again from this saved card after its report was deleted (task #54): the card's message id, sent again on a retry. */ againFrom?: string } & RunState)
  /**
   * The analyst suggests a monitor (backend #46, frontend #45): under the reply when the question was
   * about what is new on something, or alone when the reader asked for something on a schedule.
   */
  /**
   * `offerMessageId`: the saved monitor_offer message (its id, or `message_id` of the live event),
   * sent when a monitor is made from the card. `monitor`: the monitor made from it, as the backend
   * says (rule 1: the card remembers it); null or absent when none was made. `modeDone`: saved with
   * `mode_done` (2026-12-14 rule 11), the web's monitor mode ended with it.
   */
  | {
      id: string
      role: 'ai'
      type: 'monitor_offer'
      offer: MonitorOffer
      offerMessageId?: string
      monitor?: OfferMonitor | null
      /** Saved with `mode_done` (2026-12-14 rule 11): the web's monitor mode ended with it. */
      modeDone?: boolean
      /**
       * Changed by a sentence in Ask AI in this visit (2026-12-14 rule 13): `changed`, the parts it
       * changed (only those take the new values on the card); `n` counts the changes, so each is applied once.
       */
      edit?: { n: number; changed: CardPart[] }
      /**
       * The monitor made from it was changed by a sentence in Ask AI in this visit (task #54): the parts it
       * changed light up for a moment; `n` counts the changes, so each lights once.
       */
      lit?: { n: number; changed: MonitorPart[]; live?: boolean }
    }
  /** After a report: follow-up questions and the offer to add it to monitors. */
  | { id: string; role: 'ai'; type: 'followup'; kind: ReportKind; reportId: string; followUps: string[] }

export type RunMessage = Extract<ChatMessage, RunState>

/**
 * A turn that changed a monitor already made (task #54, `monitor.updated` / `payload.monitor_edit`):
 * which one, what it changed, and the card in this conversation made into it (`cardMessageId`). With no
 * such card the monitor shows under the reply (`monitor`, as it is now; null once deleted). `live`:
 * changed in this visit, so its parts light up; `key` keeps a replayed event from counting twice.
 */
export interface MonitorEdit {
  monitorId: string
  changed: MonitorPart[]
  cardMessageId?: string
  monitor?: OfferMonitor | null
  live?: boolean
  key?: string
}

export interface Conversation {
  id: string
  /** The name the reader gave it, or the account's saved title; without one the first question names it. */
  title?: string
  messages: ChatMessage[]
  updatedAt: number
  demo?: boolean
  /** Saved on the account and not opened in this visit yet: its messages are fetched when it is opened. */
  remote?: boolean
  /** Started from a Feishu group: who asked first (「飞书 · 名字」 in the list). */
  requestedBy?: RequestedBy
}

const done = (points = 0): RunState => ({ status: 'done', steps: [], notices: [], points, refunded: 0 })
const idOf = (value: unknown) => (typeof value === 'string' && value ? value : undefined)

/**
 * A report snapshot as the backend sent it (`report` of a report message), or undefined when it sent
 * none or one the page cannot read (an id other than the card's own, no status).
 */
export function readSnapshot(value: unknown, reportId: string): ReportSnapshot | undefined {
  if (!value || typeof value !== 'object') return undefined
  const raw = value as Record<string, unknown>
  if (typeof raw.status !== 'string' || !raw.status) return undefined
  if (raw.id !== undefined && raw.id !== reportId) return undefined
  return {
    id: reportId,
    status: raw.status,
    ...(typeof raw.kind === 'string' ? { kind: raw.kind } : {}),
    ...(typeof raw.subject === 'string' ? { subject: raw.subject } : {}),
    ...(queuePlace(raw.queue_position) ? { queue_position: queuePlace(raw.queue_position) } : {}),
    actions: Array.isArray(raw.actions) ? raw.actions.filter((a): a is string => typeof a === 'string') : [],
    ...(typeof raw.failure_code === 'string' && raw.failure_code ? { failure_code: raw.failure_code } : {}),
    ...(typeof raw.headline === 'string' && raw.headline ? { headline: raw.headline } : {}),
  }
}
const payloadOf = (message: Message) => (message.payload && typeof message.payload === 'object' ? (message.payload as Record<string, unknown>) : {})
const isKind = (value: unknown): value is ReportKind => value === 'keyword' || value === 'idea' || value === 'product' || value === 'market'

/**
 * A saved conversation's messages (GET …/conversations/:id/messages) as the page shows them:
 * questions and replies, a report or a monitor offer (saved after the reply it follows), the report
 * (its body is fetched by id afterwards), and the follow-ups. The request that confirmed an offer is
 * not shown: the report stands for it.
 */
export function messagesFromServer(messages: Message[]): ChatMessage[] {
  const out: ChatMessage[] = []
  // The offer each report was asked for from (`offer_message_id` of its request, 2026-12-11): its card shows where the offer was.
  const offerOf = new Map<string, string>()
  for (const message of [...messages].sort((a, b) => a.sequence - b.sequence)) {
    const payload = payloadOf(message)
    if (message.type === 'report_request') {
      const reportId = idOf(payload.report_id)
      const offerId = idOf(payload.offer_message_id)
      if (reportId && offerId) offerOf.set(reportId, offerId)
      continue
    }
    if (message.type === 'report_offer' && isKind(payload.kind)) {
      const offer = payload as unknown as ReportOffer
      const taken = idOf(message.report_id) ?? idOf(payload.report_id)
      out.push({ id: message.id, role: 'ai', type: 'offer', offer: { ...offer, kinds: offer.kinds ?? [] }, kind: offeredKind(offer.kind), offerMessageId: message.id, ...(taken ? { reportId: taken } : {}) })
    } else if (message.type === 'monitor_offer') {
      const offer = readMonitorOffer(payload)
      // Made by the web's monitor mode, it ended that mode (`mode_done`, 2026-12-14 rule 11): the box stays
      // off after a reload. A card from Feishu's /monitor thread has none.
      const ended = (message.mode_done ?? payload.mode_done) === true ? { modeDone: true } : {}
      if (offer) out.push({ id: message.id, role: 'ai', type: 'monitor_offer', offer, offerMessageId: message.id, monitor: readOfferMonitor(message.monitor), ...ended })
    } else if (message.type === 'report' && isKind(payload.kind) && typeof payload.report_id === 'string') {
      // The report as it is now: on the message (or, leniently, in its payload); null once deleted.
      const raw = 'report' in message ? message.report : payload.report
      const snapshot = readSnapshot(raw, payload.report_id)
      out.push({
        id: message.id,
        role: 'report',
        kind: payload.kind,
        subject: String(payload.subject ?? message.content),
        reportId: payload.report_id,
        runId: message.run_id,
        ...done(),
        ...(snapshot ? { snapshot } : {}),
        ...(raw === null ? { deleted: true } : {}),
      })
    } else if (message.type === 'report_followup') {
      // Saved when its report was done, after whatever came meanwhile (another report, more questions):
      // it belongs to the report it names, never to the card just above it. Placed under it below.
      const reportId = idOf(payload.report_id) ?? idOf(message.report_id)
      const report = reportId ? out.find((m) => m.role === 'report' && m.reportId === reportId) : undefined
      const followUps = Array.isArray(payload.follow_ups) ? payload.follow_ups.map(String) : message.content.split('\n').filter(Boolean)
      if (reportId && report && report.role === 'report') out.push({ id: message.id, role: 'ai', type: 'followup', kind: report.kind, reportId, followUps })
    } else if (message.role === 'user') {
      const requestedBy = readRequestedBy(payload.requested_by)
      const mode = readMode(message.mode ?? payload.mode)
      out.push({ id: message.id, role: 'user', text: message.content, ...(requestedBy ? { requestedBy } : {}), ...(mode !== 'ask' ? { mode } : {}) })
    } else {
      // A reply saved since backend #169 brings its run; one saved before it only its text.
      const saved = savedReply(payload)
      const quick = readQuickReplies(message.quick_replies ?? payload.quick_replies)
      const lead = readLeadText(message.lead_text ?? payload.lead_text)
      const quickReplies = { ...(quick.length ? { quickReplies: quick } : {}), ...(lead ? { leadText: lead } : {}) }
      // The report mode's turn ended with this reply (`mode_done`, e.g. "that report is still being
      // written"): the box stays off after a reload, as it went off live.
      const doneReport = idOf(payload.report_id)
      const ended = (message.mode_done ?? payload.mode_done) === true ? { modeDone: true, ...(doneReport ? { modeReportId: doneReport } : {}) } : {}
      // Its turn changed a monitor draft card (rule 13, `card_edit_message_id`) or a monitor (task #54,
      // `monitor_edit`): a reply charged nothing says so after a reload too.
      const edited = readMonitorEdit(payload.monitor_edit, message.monitor)
      const cardEdit = idOf(payload.card_edit_message_id) || edited ? { cardEdit: true, ...(edited ? { monitorEdit: edited } : {}) } : {}
      // Its text is what the backend saved (`final`).
      if (saved) out.push({ id: message.id, role: 'ai', type: 'text', text: message.content, runId: message.run_id, ...saved, ...quickReplies, ...ended, ...cardEdit, final: true })
      else if (message.content || quick.length) out.push({ id: message.id, role: 'ai', type: 'text', text: message.content, sources: [], runId: message.run_id, ...done(), ...quickReplies, ...ended, ...cardEdit, final: true })
    }
  }
  // A report started from an offer here (task #54): once deleted, the offer comes back in its place; one
  // started otherwise (the report mode) comes back as a card of its own to generate it again.
  const offers = new Set(out.flatMap((m) => (m.role === 'ai' && m.type === 'offer' && m.offerMessageId ? [m.offerMessageId] : [])))
  const marked = out.map((m) => (m.role === 'report' && m.reportId && offers.has(offerOf.get(m.reportId) ?? '') ? { ...m, fromOffer: true } : m))
  return atOffers(followUpsUnderReports(marked), offerOf)
}

/**
 * A report card whose report was deleted comes back as a card to generate it again (task #54), in its
 * place, when it was not started from an offer in the conversation (that offer comes back instead):
 * a report the report mode started, or one generated again from such a card.
 */
export function generateAgainCard(messages: readonly ChatMessage[], card: Extract<ChatMessage, { role: 'report' }>): boolean {
  if (card.offerId || card.fromOffer) return false
  return !messages.some((m) => m.role === 'ai' && m.type === 'offer' && Boolean(card.reportId) && m.reportId === card.reportId)
}

/** `payload.monitor_edit` of a reply (task #54), with the monitor read with it; undefined without one. */
function readMonitorEdit(value: unknown, monitor: unknown): MonitorEdit | undefined {
  if (!value || typeof value !== 'object') return undefined
  const raw = value as Record<string, unknown>
  const monitorId = idOf(raw.monitor_id)
  if (!monitorId) return undefined
  const cardMessageId = idOf(raw.card_message_id)
  return { monitorId, changed: readMonitorParts(raw.changed), ...(cardMessageId ? { cardMessageId } : {}), monitor: readOfferMonitor(monitor) }
}

/**
 * Where a monitor changed by a turn is shown (task #54): on the card in the conversation made into it
 * (the one the turn names, else the latest made into that monitor), or, with none, under the latest
 * reply that changed it. Null: nowhere under this reply.
 */
export function editedMonitorUnder(messages: readonly ChatMessage[], reply: ChatMessage): OfferMonitor | null {
  if (reply.role !== 'ai' || reply.type !== 'text' || !reply.monitorEdit?.monitor) return null
  const { monitorId, cardMessageId } = reply.monitorEdit
  // The turn names its card (always since backend #279: one is saved under the reply when the monitor had
  // none here): that card shows it, and nothing is drawn under the reply. Older replies name none.
  if (cardMessageId) return null
  const onCard = messages.some((m) => m.role === 'ai' && m.type === 'monitor_offer' && isMade(m.monitor) && m.monitor.id === monitorId)
  if (onCard) return null
  const later = messages.slice(messages.indexOf(reply) + 1).some((m) => m.role === 'ai' && m.type === 'text' && m.monitorEdit?.monitorId === monitorId && m.monitorEdit.monitor)
  return later ? null : reply.monitorEdit.monitor
}

/**
 * Each report's follow-ups (「下一步建议」) right under its card, one per report: the latest (a report
 * generated again in place gets new ones). Follow-ups whose card is not here are left out. The page
 * draws them with their card (see the ask page), so this only keeps the list in the same order.
 */
export function followUpsUnderReports(messages: ChatMessage[]): ChatMessage[] {
  const latest = new Map<string, ChatMessage>()
  for (const m of messages) if (m.role === 'ai' && m.type === 'followup') latest.set(m.reportId, m)
  const out: ChatMessage[] = []
  for (const m of messages) {
    if (m.role === 'ai' && m.type === 'followup') continue
    out.push(m)
    const followUp = m.role === 'report' && m.reportId ? latest.get(m.reportId) : undefined
    if (followUp && !out.includes(followUp)) out.push(followUp)
  }
  return out
}

/** The follow-ups to show under a report card: its report's latest, if any. */
export function followUpOf(messages: readonly ChatMessage[], reportId: string | undefined): Extract<ChatMessage, { type: 'followup' }> | undefined {
  if (!reportId) return undefined
  let found: Extract<ChatMessage, { type: 'followup' }> | undefined
  for (const m of messages) if (m.role === 'ai' && m.type === 'followup' && m.reportId === reportId) found = m
  return found
}

/**
 * Report cards (with their follow-ups) moved to just after the offer they were asked for from, as the
 * page puts a card started from an offer (2026-12-11): taken, the offer shows nothing, and its report
 * stands in its place, before and after a reload. A card whose offer is not here stays where it is.
 */
export function atOffers(messages: ChatMessage[], offerOf: Map<string, string>): ChatMessage[] {
  if (offerOf.size === 0) return messages
  let out = messages
  for (const card of messages) {
    if (card.role !== 'report' || !card.reportId) continue
    const offerId = offerOf.get(card.reportId)
    if (!offerId || !out.some((m) => m.role === 'ai' && m.type === 'offer' && m.offerMessageId === offerId)) continue
    const moving = out.filter((m) => m.id === card.id || (m.role === 'ai' && m.type === 'followup' && m.reportId === card.reportId))
    const rest = out.filter((m) => !moving.includes(m))
    const at = rest.findIndex((m) => m.role === 'ai' && m.type === 'offer' && m.offerMessageId === offerId) + 1
    out = [...rest.slice(0, at), ...moving, ...rest.slice(at)]
  }
  return out
}

/**
 * run.notice codes the page shows: what the reader's points did to the answer. The research limit
 * (RESEARCH_STOPPED, an older backend's ROUND_LIMIT) is only for the record (backend #190): the answer
 * is written from what was found, and the reader is not told about an internal limit.
 */
export const SHOWN_NOTICES = ['CREDIT_CAP', 'INSUFFICIENT_CREDITS']
export const shownNotices = (codes: string[]) => codes.filter((code) => SHOWN_NOTICES.includes(code))

const strings = (value: unknown): string[] => (Array.isArray(value) ? [...new Set(value.filter((v): v is string => typeof v === 'string' && v !== ''))] : [])
const count = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0)

/**
 * A saved reply's run (payload of an assistant `text` message, backend #169), as the reply looked
 * when it streamed: its steps, sources, notices and points, and how it ended. A stopped or failed
 * reply keeps what it had written (maybe nothing) and shows why it ended, as it did live: its text is
 * never taken for a whole answer. Null for a reply saved before #169 (no `status`).
 */
export function savedReply(value: unknown): (RunState & { sources: string[] }) | null {
  const payload = value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  const status = payload.status === 'completed' ? 'done' : payload.status === 'canceled' || payload.status === 'failed' ? payload.status : null
  if (!status) return null
  // A step not finished when the run ended ends with it, as run.completed / run.canceled / run.failed end it live.
  const unfinished: RunStep['status'] = status === 'done' ? 'done' : status === 'canceled' ? 'stopped' : 'error'
  const steps = (Array.isArray(payload.steps) ? payload.steps : []).flatMap((raw, i): RunStep[] => {
    if (!raw || typeof raw !== 'object') return []
    const step = raw as Record<string, unknown>
    if (typeof step.tool !== 'string' || !step.tool || !isLookupStep(step.tool)) return []
    // A step `stopped` in a run that was not stopped by the reader was cut by the research budget (#189).
    const state = step.status === 'stopped' && status !== 'canceled' ? 'skipped' : step.status === 'done' || step.status === 'error' || step.status === 'stopped' ? step.status : unfinished
    const pages = stepPages(step)
    const refused = searchRefusal(step.tool, step.refused)
    return [{ id: typeof step.id === 'string' && step.id ? step.id : `step-${i + 1}`, tool: step.tool, detail: stepDetail(typeof step.detail === 'string' ? step.detail : ''), status: refused ? 'error' : state, credits: count(step.credits), ...(pages.length ? { pages } : {}), ...(refused ? { refused } : {}) }]
  })
  const run: RunState = { status, steps, notices: strings(payload.notices), points: count(payload.credits_charged), refunded: count(payload.credits_refunded) }
  if (status !== 'done') {
    const error = payload.error && typeof payload.error === 'object' ? (payload.error as Record<string, unknown>) : {}
    const code = typeof error.code === 'string' && error.code ? error.code : status === 'failed' ? 'PROVIDER_ERROR' : 'CANCELLED'
    // The saved payload keeps no run.started: only the message tells.
    const queued = code === 'TIMEOUT' && typeof error.message === 'string' && QUEUE_TIMEOUT_MESSAGE.test(error.message)
    run.error = { code: queued ? QUEUE_TIMEOUT : code }
  }
  return { ...run, sources: sourceUrls(Array.isArray(payload.sources) ? payload.sources : []) }
}

/**
 * A new conversation's title: the start of its first question, as the backend would name it once
 * the question is saved. Given when the conversation is made, so one whose first question was
 * refused (no points left) is not left with the backend's English placeholder.
 */
export function titleFromQuestion(question: string): string {
  const line = Array.from(question.trim().split('\n')[0].trim())
  return line.length > 60 ? `${line.slice(0, 60).join('')}…` : line.join('')
}

export const newMessageId = () => `m-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`

export const newRun = (): RunState => ({ status: 'running', steps: [], notices: [], points: 0, refunded: 0 })

/**
 * The run a saved conversation still has going (GET …/conversations/:id `active_run`), as the message
 * it is writing: a report, or a reply. Empty until its events are read again from the start
 * (GET …/runs/:id/events), so a reloaded page shows it running and then delivered, not missing.
 * `saved`: the messages read with it.
 */
export function activeRunMessage(run: Run | null | undefined, saved: Message[] = []): RunMessage | null {
  if (!run || (run.status !== 'running' && run.status !== 'queued')) return null
  // The conversation and its messages are read side by side: a run that ended in between has its
  // reply (or report, or offer) saved already, and is not shown a second time.
  if (saved.some((message) => message.run_id === run.id && message.role !== 'user')) return null
  // A report has its card from the moment it starts (owner's skeleton, 2026-12-09), and keeps it when it
  // is generated again (a new run): the card shows it, no second one.
  const writes = (message: Message) => (run.report_id ? payloadOf(message).report_id === run.report_id : message.report?.status === 'generating')
  if (run.purpose === 'report' && saved.some((message) => message.type === 'report' && writes(message))) return null
  const id = `run-${run.id}`
  // Waiting for a slot (backend #156): shown as queued at once, before its events are read again.
  const queuePosition = run.status === 'queued' ? queuePlace(run.queue_position) : undefined
  const state: RunState = { ...newRun(), runId: run.id, ...(queuePosition ? { queuePosition } : {}) }
  if (run.purpose === 'report' && isKind(run.report_kind)) return { id, role: 'report', kind: run.report_kind, subject: run.subject ?? '', ...state }
  return { id, role: 'ai', type: 'text', text: '', sources: [], ...state }
}

export type ReplyMessage = Extract<ChatMessage, { role: 'ai'; type: 'text' }>

/** Matches both reply (`role: 'ai'`) and report (`role: 'report'`) run messages. */
export const isRunMessage = (message: ChatMessage): message is RunMessage => 'status' in message

/** Matches only a chat reply run (`role: 'ai'`, `type: 'text'`): deleting a chat stops replies, not reports. */
export const isReplyRunMessage = (message: ChatMessage): message is ReplyMessage => message.role === 'ai' && message.type === 'text'

/** How long no lookup may run before a run is taken to be writing up what it found. */
export const WRITING_AFTER_MS = 8000

/**
 * What a running run's step line says when no lookup is going: the answer's text is coming in
 * (`answering`); no lookup has started for WRITING_AFTER_MS, so it is putting together what it found
 * (`writing`: Codex often sends a reply's whole text only at the end); else between two lookups.
 */
export function runPhase({ running, looking, writing, lull }: { running: boolean; looking: boolean; writing: boolean; lull: boolean }): 'looking' | 'between' | 'writing' | 'answering' | 'ended' {
  if (!running) return 'ended'
  if (looking) return 'looking'
  if (writing) return 'answering'
  return lull ? 'writing' : 'between'
}

/** The tool without the MCP server Codex calls it through: `nichepop.serp_top` → `serp_top`. */
export const baseTool = (tool: string) => tool.slice(tool.lastIndexOf('.') + 1)

const DETAIL_KEYS = ['keyword', 'query', 'domain', 'site', 'url', 'competitor', 'topic', 'product_id', 'day']

/** A step's input as a reader would say it: the keyword or query, not the JSON. */
export function stepDetail(detail = ''): string {
  let text = detail.trim()
  if (text.startsWith('{')) {
    try {
      const input = JSON.parse(text) as Record<string, unknown>
      const key = DETAIL_KEYS.find((k) => typeof input[k] === 'string' || typeof input[k] === 'number')
      const value = key ? input[key] : Object.values(input).find((v) => typeof v === 'string')
      text = value === undefined ? '' : String(value)
    } catch {
      // Not JSON after all: shown as it came.
    }
  }
  // Backend #189 starts it with the provider's own tool (`ranked_keywords · notion.com`): only what was looked up is shown.
  text = text.replace(/^[a-z][a-z0-9]*(?:_[a-z0-9]+)+\s*·\s*/, '')
  text = withoutInternalIds(text)
  text = readableUrl(text)
  return text.length > 80 ? `${text.slice(0, 79)}…` : text
}

/**
 * An identifier only the backend reads, never shown to a reader: a UUID, bare or behind a prefix
 * (`ses_4a7c2045-cd60-…`, AIsa's batch_use on backend main), or a run, session or request id made of
 * hex or a long random token with digits (`ses_abc123def`). Words joined by `_` are what was looked
 * up and stay: `call_center`, `session_replay`, `batch_cooking2024`.
 */
const INTERNAL_ID = /\b(?:[a-z]{2,16}_)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b|\b(?:ses|sess|session|run|conv|conversation|req|msg|call|batch)_(?=[a-z0-9-]*\d)(?:[0-9a-f-]{8,}|[a-z0-9]{16,})\b/gi

function withoutInternalIds(text: string): string {
  const kept = text.replace(INTERNAL_ID, '')
  if (kept === text) return text
  return kept
    .split(/\s*·\s*/)
    .map((part) => part.trim())
    .filter(Boolean)
    .join(' · ')
}

/**
 * Calls that look nothing up for the reader: AIsa's catalog search, schema and price quote (backend
 * main runs them before `batch_use`). They are not steps, and not counted.
 */
const NOT_LOOKUPS = new Set(['batch_quote', 'batch_get_schema', 'aisa.search', 'aisa.account', 'account', 'open_social_view'])

export const isLookupStep = (tool: string) => !NOT_LOOKUPS.has(tool.trim()) && !NOT_LOOKUPS.has(baseTool(tool.trim()))

/** A page the analyst read, without the scheme, `www.` and the query: `https://www.raycast.com/pricing?x=1` → `raycast.com/pricing`. */
function readableUrl(text: string): string {
  if (!/^https?:\/\//i.test(text)) return text
  try {
    const url = new URL(text)
    const path = url.pathname === '/' ? '' : url.pathname.replace(/\/+$/, '')
    return `${url.hostname.replace(/^www\./, '')}${path}`
  } catch {
    return text
  }
}

/**
 * An older backend's error for a step its research budget cut short or refused (before backend #189
 * sent `outcome`): `internal/service/agent_limits.go` ("stopped: the time for looking data up was
 * over") and `internal/tools/runner.go` ("… limit reached: at most N … calls …").
 */
const LIMIT_ERROR = /^stopped: the time for looking data up|limit reached: at most \d+/i

/** How a finished step ended: `outcome` (stopped / limited) or a limit error is skipped, not failed. */
export function stepOutcome(data: { error?: string; outcome?: string }): RunStep['status'] {
  if (data.outcome) return 'skipped'
  if (!data.error) return 'done'
  return LIMIT_ERROR.test(data.error) ? 'skipped' : 'error'
}

function foldStep(run: RunState, event: Extract<RunEvent, { type: 'tool.started' | 'tool.completed' }>): RunStep[] {
  const { id, tool, detail } = event.data
  if (!isLookupStep(tool)) return run.steps
  const done = event.type === 'tool.completed'
  const status: RunStep['status'] = !done ? 'running' : stepOutcome(event.data)
  const index = id ? run.steps.findIndex((step) => step.id === id) : -1
  const found = done ? stepPages(event.data) : []
  const refused = done ? searchRefusal(tool, event.data.error) : undefined
  const pages = { ...(found.length ? { pages: found } : {}), ...(refused ? { refused } : {}) }
  if (index < 0) return [...run.steps, { id: id || `step-${run.steps.length + 1}`, tool, detail: stepDetail(detail), status, credits: 0, ...pages }]
  // A web search knows what it searched only once it is done (task #46 A): the detail on tool.completed wins.
  const searched = done && detail ? stepDetail(detail) : ''
  return run.steps.map((step, i) => (i === index ? { ...step, status, detail: searched || step.detail || stepDetail(detail), ...pages } : step))
}

/** A charge belongs to the latest call of its tool that has not been charged yet. */
function foldCharge(steps: RunStep[], tool: string, credits: number): RunStep[] {
  const name = baseTool(tool)
  for (let i = steps.length - 1; i >= 0; i--) {
    if (baseTool(steps[i].tool) === name && steps[i].credits === 0) return steps.map((step, j) => (j === i ? { ...step, credits } : step))
  }
  return steps
}

/** The message out of the queue: no place left on it. */
function leftQueue<T extends RunMessage>(message: T): T {
  if (!('queuePosition' in message)) return message
  const { queuePosition, ...rest } = message
  void queuePosition
  return rest as T
}

/** It ran: run.started came, or it already looked something up, wrote or was charged (an older stream without run.started). */
const hasStarted = (message: RunMessage) => Boolean(message.started) || message.steps.length > 0 || message.points > 0 || (message.role === 'ai' && message.type === 'text' && message.text !== '')

function foldRun(message: RunMessage, event: RunEvent): RunMessage {
  // A report's run names its report (from run.created on): the card can stop it and show it from then on.
  const reportId = message.role === 'report' && !message.reportId ? idOf((event.data as { report_id?: unknown } | undefined)?.report_id) : undefined
  if (reportId && message.role === 'report') message = { ...message, reportId }
  switch (event.type) {
    case 'run.created':
      return { ...message, runId: event.data.run_id || message.runId }
    case 'run.queued': {
      // Its place in the queue, until it starts. One that came late (after run.started) is not shown.
      const queuePosition = queuePlace(event.data.position)
      if (hasStarted(message) || message.status !== 'running' || !queuePosition) return message
      // A place only goes down: replaying the stream after a reload brings back older, larger places
      // than the one GET …/conversations/:id gave.
      if (message.queuePosition !== undefined && queuePosition >= message.queuePosition) return message
      return { ...message, queuePosition }
    }
    case 'run.started': {
      // Out of the queue: from here on it is the usual run.
      return message.started && message.queuePosition === undefined ? message : { ...leftQueue(message), started: true }
    }
    case 'tool.started':
    case 'tool.completed':
      return { ...message, steps: foldStep(message, event) }
    case 'credits.charged':
      return { ...message, steps: foldCharge(message.steps, event.data.tool, event.data.credits), points: event.data.credits_charged ?? message.points + event.data.credits }
    case 'credits.refunded':
      return { ...message, refunded: message.refunded + event.data.credits }
    case 'run.notice':
      return message.notices.includes(event.data.code) ? message : { ...message, notices: [...message.notices, event.data.code] }
    case 'run.completed': {
      // A reply that ends without message.completed saved no text (a round that only confirms, backend
      // #232): what streamed before is dropped, so the reply reads the same before and after a reload.
      const unsaved = message.role === 'ai' && message.type === 'text' && !message.final && (message.text !== '' || message.quickReplies) ? { text: '', quickReplies: undefined } : {}
      const doneReport = idOf(event.data.report_id)
      const modeDone = message.role === 'ai' && event.data.mode_done === true ? { modeDone: true, ...(doneReport ? { modeReportId: doneReport } : {}) } : {}
      // The turn changed a monitor draft card (rule 13): named on run.completed too, in case its monitor.offer was missed.
      const cardEdit = message.role === 'ai' && message.type === 'text' && (idOf(event.data.card_edit_message_id) || idOf(event.data.monitor_edit_id)) ? { cardEdit: true } : {}
      // A monitor changed, its monitor.updated missed: the monitor is read again (the page's list), never shown stale.
      const editedId = idOf(event.data.monitor_edit_id)
      const missed = editedId && message.role === 'ai' && message.type === 'text' && !message.monitorEdit ? { monitorEdit: { monitorId: editedId, changed: [], live: true, key: `completed:${message.id}:${editedId}` } } : {}
      // A step the provider never reported as finished is finished with the run.
      return { ...leftQueue(message), ...unsaved, ...modeDone, ...cardEdit, ...missed, status: 'done', points: event.data.credits_charged ?? message.points, steps: message.steps.map((step) => (step.status === 'running' ? { ...step, status: 'done' } : step)) }
    }
    case 'run.failed':
    case 'run.canceled': {
      const code = event.data.code || (event.type === 'run.failed' ? 'PROVIDER_ERROR' : 'CANCELLED')
      // Ran out of time before it ever started: it waited for a slot (backend #156), it did not run slow.
      const queued = event.type === 'run.failed' && isQueueTimeout(code, event.data.error, hasStarted(message))
      return {
        ...leftQueue(message),
        status: event.type === 'run.failed' ? 'failed' : 'canceled',
        error: { code: queued ? QUEUE_TIMEOUT : code },
        refunded: message.refunded + (event.data.credits_refunded ?? 0),
        // A lookup cut short by Stop did not fail: it is shown as stopped.
        steps: message.steps.map((step) => (step.status === 'running' ? { ...step, status: event.type === 'run.failed' ? 'error' : 'stopped' } : step)),
      }
    }
  }
  if (message.role === 'ai') {
    switch (event.type) {
      case 'message.delta': {
        if (event.data.program !== true) return { ...message, text: message.text + event.data.delta }
        // The question asking which same-named monitor is meant brings its choices along (batch 12-18c
        // rule 2): they show under it at once, not once the whole answer is written.
        const choices = streamedChoices(event.data)
        // The program's own text (`program`, batch 12-18 rule 1) goes first while it streams, even when it
        // comes after some of the model's (the text sent once a same-named monitor is picked).
        const before = message.leadText ?? ''
        const model = (message.text.startsWith(before) ? message.text.slice(before.length) : message.text).replace(/^\s+/, '')
        const leadText = before + event.data.delta
        // A blank line between them while it streams, as the saved text has.
        return { ...message, text: model ? `${leadText.replace(/\s+$/, '')}\n\n${model}` : leadText, leadText, ...(choices.length ? { quickReplies: choices } : {}) }
      }
      case 'message.completed': {
        const quick = readQuickReplies(event.data.quick_replies)
        const short = event.data.refused?.code === 'INSUFFICIENT_CREDITS' ? { needsPoints: true } : {}
        // Once done, `lead_text` and `quick_replies` decide (none when left out), so a reload shows the
        // same and choices that came with the question are not drawn twice (batch 12-18c rule 2).
        const lead = readLeadText(event.data.lead_text)
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const { leadText: _streamed, quickReplies: _streamedChoices, ...rest } = message
        return { ...rest, text: event.data.content, final: true, ...(quick.length ? { quickReplies: quick } : {}), ...(lead ? { leadText: lead } : {}), ...short }
      }
      case 'source.added': {
        // Each page once (#64): the same page at another `#anchor`, with a trailing slash, `www.` or tracking parameters is not another source.
        const url = pageUrl(event.data.url)
        if (!url) return message
        const sources = withSource(message.sources, url)
        return sources === message.sources ? message : { ...message, sources: [...sources] }
      }
    }
  }
  if (message.role === 'report' && event.type === 'report.completed') return { ...message, reportId: event.data.report_id, report: event.data.report }
  return message
}

/** An offer a reply's run suggests after it: one per subject, so a replayed event is not shown twice. */
const offerIdOf = (replyId: string, offer: ReportOffer) => `${replyId}-offer-${offer.kind}:${offer.subject}`
const monitorOfferIdOf = (replyId: string, offer: MonitorOffer) => `${replyId}-offer-monitor:${offer.subject}`

/** A suggestion that follows a reply: a report or a monitor. */
export const isOffer = (message: ChatMessage | undefined) => message?.role === 'ai' && (message.type === 'offer' || message.type === 'monitor_offer')

/**
 * A reply that ended with nothing to show: no text, no lookups, no problem. An explicit request for a
 * report ("给我出一份 X 的报告") or for something on a schedule ("每天提醒我…") gets only an offer,
 * which stands in for it; the saved conversation has no such reply either.
 */
export const isEmptyReply = (message: ChatMessage) =>
  message.role === 'ai' && message.type === 'text' && !message.text && !message.quickReplies?.length && message.steps.length === 0 && message.status !== 'failed' && message.status !== 'canceled'

/**
 * A reply the page leaves out: one with nothing to show once it ended (an offer under it stands for
 * it, or an offer the page could not read left nothing at all), or an empty one with an offer under
 * it while it runs. A running reply with nothing yet shows that it is getting started. A reply that
 * was charged, or brought a notice or sources, always shows: its points and the way to ask again.
 */
export function isHiddenReply(messages: ChatMessage[], index: number): boolean {
  const message = messages[index]
  if (!message || !isEmptyReply(message) || !isRunMessage(message)) return false
  if (message.points > 0 || shownNotices(message.notices).length > 0 || (message.role === 'ai' && message.type === 'text' && message.sources.length > 0)) return false
  return isOffer(messages[index + 1]) || message.status !== 'running'
}

/**
 * A sentence in Ask AI changed a monitor already made (task #54): the card in the conversation made into
 * it (the one the event names, else the latest made into that monitor) shows it as it is now, the parts
 * changed lit for a moment; with no such card it shows under this reply. Applied once: a replayed event
 * changes nothing. A monitor that cannot be read leaves the reply's words alone to say it.
 */
function monitorUpdated(messages: ChatMessage[], index: number, data: { monitor: unknown; changed?: string[]; message_id?: string }): ChatMessage[] {
  const reply = messages[index]
  const monitor = readOfferMonitor(data.monitor)
  if (reply.role !== 'ai' || reply.type !== 'text' || !isMade(monitor) || monitor.partial) return messages
  const changed = readMonitorParts(data.changed)
  const key = JSON.stringify([monitor.id, monitor.settings_version ?? null, monitor.updated_at, changed])
  if (reply.monitorEdit?.key === key) return messages
  const named = idOf(data.message_id)
  let at = named ? messages.findIndex((m) => m.role === 'ai' && m.type === 'monitor_offer' && m.offerMessageId === named) : -1
  if (at < 0) at = messages.findLastIndex((m) => m.role === 'ai' && m.type === 'monitor_offer' && isMade(m.monitor) && m.monitor.id === monitor.id)
  const edit: MonitorEdit = { monitorId: monitor.id, changed, ...(at >= 0 ? { cardMessageId: (messages[at] as { offerMessageId?: string }).offerMessageId } : { monitor }), live: true, key }
  return messages.map((m, i) => {
    if (i === index && m.role === 'ai' && m.type === 'text') return { ...m, cardEdit: true, monitorEdit: edit }
    // A card the page still showed as a draft becomes the made card now: its changes light on it too.
    if (i === at && m.role === 'ai' && m.type === 'monitor_offer') return { ...m, monitor, ...(changed.length ? { lit: { n: (m.lit?.n ?? 0) + 1, changed, ...(isMade(m.monitor) && !m.lit?.live ? {} : { live: true }) } } : {}) }
    return m
  })
}

/** Folds an event of a run into the message it belongs to (the reply or the report). */
export function applyRunEvent(messages: ChatMessage[], messageId: string, event: RunEvent): ChatMessage[] {
  const index = messages.findIndex((m) => m.id === messageId)
  const message = messages[index]
  if (!message || !isRunMessage(message)) return messages
  // Answer first, then suggest (backend #46): an offer of a report or a monitor goes under its reply
  // (after any earlier offer of the same run), once. The reply keeps its run either way, so
  // run.completed still marks it done with what it cost, and a stop or a failure still reaches it. A
  // reply left empty (an explicit request) is not shown: see isEmptyReply.
  if (event.type === 'monitor.offer' && message.role === 'ai') {
    // A card saved as a message already here is not shown again. A sentence in Ask AI may change the
    // latest draft (2026-12-14 rule 13): the same card again with `changed`, the parts it changed; the
    // card takes them where it is, and the reply of this turn says it was a change of the card. Without
    // `changed` (a replayed event) nothing happens.
    const saved = idOf(event.data.message_id)
    const at = saved ? messages.findIndex((m) => m.role === 'ai' && m.type === 'monitor_offer' && m.offerMessageId === saved) : -1
    if (at >= 0) {
      const card = messages[at]
      const changed = readChangedParts(event.data.changed)
      const fresh = readMonitorOffer(event.data)
      if (card.role !== 'ai' || card.type !== 'monitor_offer' || !fresh || card.monitor || !Array.isArray(event.data.changed)) return messages
      // Already so («卡片已经是…，没有变化。»): the card stays; the reply still is one about the card.
      if (!changed.length) return messages.map((m, i) => (i === index && m.role === 'ai' && m.type === 'text' ? { ...m, cardEdit: true } : m))
      // The same change again (a replayed event): applied once.
      if (JSON.stringify(card.offer) === JSON.stringify(fresh) && JSON.stringify(card.edit?.changed) === JSON.stringify(changed)) return messages
      return messages.map((m, i) => {
        if (i === at && m.role === 'ai' && m.type === 'monitor_offer') return { ...m, offer: fresh, edit: { n: (m.edit?.n ?? 0) + 1, changed } }
        if (i === index && m.role === 'ai' && m.type === 'text') return { ...m, cardEdit: true }
        return m
      })
    }
  }
  if (event.type === 'monitor.updated' && message.role === 'ai' && message.type === 'text') return monitorUpdated(messages, index, event.data)
  if (event.type === 'report.started' && message.role === 'ai') {
    // The report mode started a report (2026-12-12): its card goes under the turn at once, a window on
    // the report like any other, following the report's own run. Once: a replayed event, or the same
    // report already shown here (one on the same subject still being written), adds nothing.
    const reportId = idOf(event.data.report_id)
    if (!reportId) return messages
    const id = idOf(event.data.message_id) ?? `${message.id}-report`
    if (messages.some((m) => m.id === id || (m.role === 'report' && m.reportId === reportId))) return messages
    const runId = idOf(event.data.run_id)
    const card: ChatMessage = {
      id,
      role: 'report',
      kind: offeredKind(isKind(event.data.kind) ? event.data.kind : 'market'),
      subject: typeof event.data.subject === 'string' ? event.data.subject : '',
      reportId,
      // Followed as a card read with the conversation is: its run is read from the start (the page's `pending`).
      ...(runId ? { ...newRun(), runId } : done()),
    }
    let at = index + 1
    while (at < messages.length && messages[at].id.startsWith(`${message.id}-offer-`)) at++
    return [...messages.slice(0, at), card, ...messages.slice(at)]
  }
  if ((event.type === 'report.offer' || event.type === 'monitor.offer') && message.role === 'ai') {
    let offer: ChatMessage
    if (event.type === 'report.offer') {
      const saved = idOf(event.data.message_id)
      offer = { id: offerIdOf(message.id, event.data), role: 'ai', type: 'offer', offer: event.data, kind: offeredKind(event.data.kind), ...(saved ? { offerMessageId: saved } : {}) }
    } else {
      const monitor = readMonitorOffer(event.data)
      if (!monitor) return messages
      // The live event names the message it was saved as (`message_id`), as a report offer's does.
      const saved = (event.data as { message_id?: unknown }).message_id
      // A card of a monitor this turn changed that had none here (backend #279, task #54): it comes with
      // the monitor (`monitor`), so it is the made card at once; its monitor.updated follows and lights it.
      const made = readOfferMonitor(event.data.monitor)
      const pointer = isMade(made) ? { monitor: made, lit: { n: 0, changed: [], live: true } } : { monitor: null }
      offer = { id: monitorOfferIdOf(message.id, monitor), role: 'ai', type: 'monitor_offer', offer: monitor, ...(typeof saved === 'string' && saved ? { offerMessageId: saved } : {}), ...pointer }
    }
    if (messages.some((m) => m.id === offer.id)) return messages
    let at = index + 1
    while (at < messages.length && messages[at].id.startsWith(`${message.id}-offer-`)) at++
    return [...messages.slice(0, at), offer, ...messages.slice(at)]
  }
  if (event.type === 'report.followup') {
    // Under the card of the report it names, as after a reload (saved as its own message, it names the
    // report). A report generated again in place brings new ones: they take the old ones' place.
    const reportId = idOf(event.data.report_id) ?? (message.role === 'report' ? message.reportId : undefined)
    const card = message.role === 'report' && (!message.reportId || message.reportId === reportId) ? message : messages.find((m) => m.role === 'report' && m.reportId === reportId)
    if (!reportId || !card || card.role !== 'report') return messages
    const followUps = event.data.follow_ups ?? []
    const id = idOf(event.data.message_id) ?? `${card.id}-followup`
    const old = followUpOf(messages, reportId)
    if (old && old.id === id && JSON.stringify(old.followUps) === JSON.stringify(followUps)) return messages
    const followUp: ChatMessage = { id, role: 'ai', type: 'followup', kind: card.kind, reportId, followUps }
    const rest = messages.filter((m) => !(m.role === 'ai' && m.type === 'followup' && m.reportId === reportId))
    const at = rest.indexOf(card) + 1
    return [...rest.slice(0, at), followUp, ...rest.slice(at)]
  }
  const next = foldRun(message, event)
  if (next === message) return messages
  // Started again on a subject whose report is already being written here: the backend hands back
  // that report (the same report_id and run, nothing new, no charge). Its card already shows it, so
  // this one goes; the offer it came from names the report.
  if (next.role === 'report' && next.reportId && !(message.role === 'report' && message.reportId) && messages.some((m) => m.id !== next.id && m.role === 'report' && !m.deleted && m.reportId === next.reportId)) {
    return withOffer(messages.filter((m) => m.id !== next.id), next)
  }
  return withOffer(messages.map((m, i) => (i === index ? next : m)), next)
}

/**
 * The update a run's event makes to its conversation, for the latest messages (a state updater).
 * `onCardGone` is called when the event took the card away: the backend handed back a report another
 * card here already shows (the same subject started again), so this card's stream is not needed.
 * Decided on the messages as they are, not as last shown: two starts of a subject answered in one go
 * still close the second card's stream.
 */
export function runEventUpdate(messageId: string, event: RunEvent, onCardGone: () => void): (messages: ChatMessage[]) => ChatMessage[] {
  return (messages) => {
    const next = applyRunEvent(messages, messageId, event)
    if (next !== messages && messages.some((m) => m.id === messageId && m.role === 'report') && !next.some((m) => m.id === messageId)) onCardGone()
    return next
  }
}

/**
 * A report start that ended without a report id for a reason that is not a refusal (the stream was
 * lost, the network or the service failed): the backend may have made the report all the same. The
 * card says so and reads the conversation again; it never starts a second one on its own.
 */
export const LOST_START_CODES: readonly string[] = ['STREAM_LOST', 'OFFLINE', 'generic']
export const startMayHaveHappened = (error: RunError | undefined, runId?: string) =>
  // The backend made the run (run.created came): the report exists even if no event named it yet.
  Boolean(runId) || !error || LOST_START_CODES.includes(error.code)

/**
 * The offer a report card was started from in this visit (`offerId`), kept in step with it: it names
 * the report once the run does, and can be taken again when the start was refused before any report
 * was made (no points, busy).
 */
function withOffer(messages: ChatMessage[], card: ChatMessage): ChatMessage[] {
  if (card.role !== 'report' || !card.offerId) return messages
  return messages.map((m) => {
    if (m.id !== card.offerId || m.role !== 'ai' || m.type !== 'offer') return m
    if (card.reportId) return m.reportId === card.reportId && !m.starting ? m : { ...m, reportId: card.reportId, starting: false }
    // Refused: the offer can be taken again. Lost: it waits until the conversation is read again (its
    // report_id then says whether the report was made).
    if (card.status !== 'running' && m.starting && !(card.status === 'failed' && startMayHaveHappened(card.error, card.runId))) return { ...m, starting: false }
    return m
  })
}

/** Ends a run that never got going: refused (not enough points, busy) or its stream was lost. */
export function failRun(messages: ChatMessage[], messageId: string, error: RunError): ChatMessage[] {
  // A lookup still going when the stream was lost is not left spinning: it ended without data.
  const next = messages.map((m) =>
    m.id === messageId && isRunMessage(m) && m.status === 'running'
      ? { ...leftQueue(m), status: 'failed' as const, error, steps: m.steps.map((step) => (step.status === 'running' ? { ...step, status: 'skipped' as const } : step)) }
      : m,
  )
  const card = next.find((m) => m.id === messageId)
  return card ? withOffer(next, card) : next
}

/* ---------- Demo conversations ---------- */

const SEEDS: { kind: ReportKind; query: string; hoursAgo: number }[] = [
  { kind: 'product', query: 'pagepulse.dev', hoursAgo: 20 },
  { kind: 'market', query: '', hoursAgo: 50 },
]

/** Demo: a request for something on a schedule, answered with the offer alone to make it a monitor. */
export const SCHEDULE_EXAMPLE: Record<Locale, string> = {
  zh: '每天早上 9 点提醒我 Pingward 和 StatusCake 有没有调价或发新版本，发到飞书',
  en: 'Every morning at 9am tell me if Pingward or StatusCake changed their pricing or shipped a release, via Feishu',
}

function scheduleSeed(locale: Locale, now: number): Conversation[] {
  const question = SCHEDULE_EXAMPLE[locale]
  const offer = demoScheduleOffer(question)
  if (!offer) return []
  return [
    {
      id: 'c-schedule',
      demo: true,
      updatedAt: now - 5 * 3_600_000,
      messages: [
        { id: 'c-schedule-1', role: 'user', text: question },
        // Asked for outright: the offer alone, as the backend sends it (no reply text).
        // No `at`: the seed's clock is fixed in the past, so the demo's own monitors would count as made from it.
        { id: 'c-schedule-2', role: 'ai', type: 'monitor_offer', offer },
      ],
    },
  ]
}

/**
 * Demo builds: one finished conversation per offered report kind (the question answered, a report
 * suggested under the answer, the report and its follow-ups) and one scheduled request, so the chat
 * never starts empty-handed.
 */
export function getSeedConversations(locale: Locale = 'en', now = Date.UTC(2026, 9, 18, 12)): Conversation[] {
  return [...scheduleSeed(locale, now), ...reportSeeds(locale, now)]
}

/** Demo: a seeded answer as the backend saves a reply (backend #169), read the way a saved one is. */
function demoReplyPayload(sources: string[], name: string): SavedReplyPayload {
  return { status: 'completed', credits_charged: 1, credits_refunded: 0, sources, steps: demoReplySteps(name).map((step) => ({ ...step, status: 'done', credits: 0 })), notices: [] }
}

function reportSeeds(locale: Locale, now: number): Conversation[] {
  return SEEDS.map(({ kind, query, hoursAgo }) => {
    const report = reportFor(query, kind, locale)
    const answer = demoAnswer(locale, kind === 'product' ? 'product' : 'market', report.query)
    const points = REPORT_PRICE
    return {
      id: `c-${kind}`,
      demo: true,
      updatedAt: now - hoursAgo * 3_600_000,
      messages: [
        { id: `c-${kind}-1`, role: 'user', starter: kind },
        { id: `c-${kind}-answer`, role: 'ai', type: 'text', text: answer.text, runId: `run-${kind}-answer`, ...(savedReply(demoReplyPayload(answer.sources, report.query)) ?? { ...done(1), sources: answer.sources }) },
        { id: `c-${kind}-2`, role: 'ai', type: 'offer', kind, offer: { kind, subject: report.query, estimate_credits: REPORT_PLANS[kind].estimate, kinds: OFFERED_KINDS } },
        { id: `c-${kind}-3`, role: 'report', kind, subject: report.query, reportId: report.id, report, ...newRun(), status: 'done', points },
        { id: `c-${kind}-4`, role: 'ai', type: 'followup', kind, reportId: report.id, followUps: getFollowUps(kind, locale).map((f) => f.question) },
      ],
    }
  })
}

/**
 * Demo chats kept in localStorage before #45 hold monitor offers the page made itself
 * (`{ question, prefill }`): read as the backend's offers, or left out when they cannot be.
 */
export function fromStored(conversations: Conversation[]): Conversation[] {
  if (!Array.isArray(conversations)) return []
  return conversations
    .filter((c) => c && typeof c === 'object')
    .map((c) => ({
      ...c,
      messages: (Array.isArray(c.messages) ? c.messages : []).flatMap((m): ChatMessage[] => {
        // A broken entry is dropped on its own, not the whole list with it.
        if (!m || typeof m !== 'object') return []
        if (m.role !== 'ai' || m.type !== 'monitor_offer') return [m]
        const old = m as unknown as { offer?: unknown; offerMessageId?: unknown; monitor?: unknown; modeDone?: unknown; prefill?: { prompt?: unknown } & Record<string, unknown> }
        // An old prefill's empty channels meant "chosen on the form", not "none" (task #52 reads [] as none): left out.
        const prefill = old.prefill && { ...old.prefill, subject: old.prefill.prompt, ...(Array.isArray(old.prefill.channels) && old.prefill.channels.length === 0 ? { channels: undefined } : {}) }
        const offer = readMonitorOffer(old.offer ?? prefill)
        if (!offer) return []
        return [{ id: m.id, role: 'ai', type: 'monitor_offer', offer, ...(typeof old.offerMessageId === 'string' && old.offerMessageId ? { offerMessageId: old.offerMessageId } : {}), monitor: readOfferMonitor(old.monitor), ...(old.modeDone === true ? { modeDone: true } : {}) }]
      }),
    }))
}

/**
 * A monitor was made from the card saved as `offerMessageId`: the card shows it from now on, as the
 * backend will say when the conversation is read again. The same messages when no card matches.
 */
export function linkMonitorOffer(messages: ChatMessage[], offerMessageId: string, monitor: OfferMonitor): ChatMessage[] {
  if (!messages.some((m) => m.role === 'ai' && m.type === 'monitor_offer' && m.offerMessageId === offerMessageId)) return messages
  return messages.map((m) => (m.role === 'ai' && m.type === 'monitor_offer' && m.offerMessageId === offerMessageId ? { ...m, monitor } : m))
}

/**
 * Marks the report cards of deleted reports (by report id, or by run id for one still being written,
 * which has no report id yet): each says it was deleted, and one still running stops showing as such.
 * The same messages when nothing matches.
 */
export function markReportsDeleted(messages: ChatMessage[], reports: readonly { id: string; runId?: string }[]): ChatMessage[] {
  const ids = new Set(reports.map((r) => r.id))
  const runs = new Set(reports.flatMap((r) => (r.runId ? [r.runId] : [])))
  const hit = (m: ChatMessage) => m.role === 'report' && !m.deleted && ((m.reportId !== undefined && ids.has(m.reportId)) || (m.runId !== undefined && runs.has(m.runId)))
  // An offer whose report was deleted can be taken again, as the backend says once it is read again.
  const offerHit = (m: ChatMessage) => m.role === 'ai' && m.type === 'offer' && m.reportId !== undefined && ids.has(m.reportId)
  if (!messages.some((m) => hit(m) || offerHit(m))) return messages
  return messages.map((m) => {
    // Its offer, if it had one here, is what comes back (task #54): remembered before the offer lets go of it.
    if (m.role === 'report' && hit(m)) {
      const fromOffer = m.fromOffer || messages.some((o) => o.role === 'ai' && o.type === 'offer' && o.reportId !== undefined && o.reportId === m.reportId)
      return { ...m, deleted: true, status: m.status === 'running' ? 'canceled' : m.status, queuePosition: undefined, ...(fromOffer ? { fromOffer: true } : {}) }
    }
    if (m.role === 'ai' && m.type === 'offer' && offerHit(m)) return { ...m, reportId: undefined }
    return m
  })
}

/**
 * Where a chat sits in the "Recent" list after an update: at `now` when the update added a question
 * of the reader's (a new chat, or a new question in it), otherwise where it was (`at`). Replies and
 * reports being written, offers and cards update the messages many times a second and never move it.
 */
export function listedAt(before: ChatMessage[], after: ChatMessage[], at: number, now: number): number {
  const asked = (list: ChatMessage[]) => list.filter((m) => m.role === 'user').length
  return asked(after) > asked(before) ? now : at
}

/** A reply's `lead_text` (batch 12-18 rule 1): the program's text at its start; none when blank. */
export function readLeadText(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined
}

/**
 * Where a reply's choices go (batch 12-18 rule 1): right under the program's text at its start, before
 * the rest of the answer, when there is such a text; under the whole answer otherwise. `lead` is empty
 * when the choices go under it all.
 */
export function replySections(text: string, leadText: string | undefined): { lead: string; rest: string } {
  // While it streams the text has the question without its trailing blank lines, the model's answer after.
  const lead = leadText?.replace(/\s+$/, '') ?? ''
  if (!lead || !text.startsWith(lead)) return { lead: '', rest: text }
  // The blank lines between them are the gap the choices sit in.
  return { lead, rest: text.slice(lead.length).replace(/^\s+/, '') }
}

/**
 * The choices a program's `message.delta` brings with its question (batch 12-18c rule 2): its
 * `quick_replies`, else the labels of its `monitor_choices`; none on any other delta.
 */
export function streamedChoices(data: { program?: boolean; quick_replies?: unknown; monitor_choices?: unknown }): string[] {
  if (data.program !== true) return []
  const quick = readQuickReplies(data.quick_replies)
  if (quick.length) return quick
  const labels = Array.isArray(data.monitor_choices) ? data.monitor_choices.map((choice) => (choice && typeof choice === 'object' ? (choice as { label?: unknown }).label : undefined)) : []
  return readQuickReplies(labels)
}
