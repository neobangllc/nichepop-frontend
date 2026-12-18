/**
 * The AI analyst: backend docs/agent-platform.md (`/api/v1/agent/platform`). A message
 * starts a run; the run's events (RunEvent) stream over SSE, and a page that lost the
 * stream picks up with `?after=<event id>` (lib/api/run-stream.ts). Demo builds play the
 * same events from lib/data/agent-demo.ts.
 */

import { demoCancel, demoPricing, demoResumeReport, demoSendMessage } from '../data/agent-demo'
import { DEMO_MODE, demoOr, liveOnly } from '../demo'
import { apiUrl } from '../env'
import type { AskMode } from '../data/ask-modes'
import type { Locale } from '../i18n'
import type { RadarReport, ReportKind } from '../types'
import { apiRequest } from '../api'
import { readSession } from '../auth'
import { apiClient, segment } from './client'
import type { ReportSnapshot } from './report-list'
import { followRun } from './run-stream'

/** One of the same-named monitors to pick from (batch 12-18c rule 2): `label` is the button's text, sent as is when clicked. */
export interface MonitorChoice {
  label: string
  monitor_id?: string
  message_id?: string
}

export interface Conversation {
  id: string
  title: string
  status: string
  created_at: string
  updated_at: string
  /** Asked from a Feishu group: who asked first in this thread, `{ channel: 'feishu', name }` (lib/requested-by.ts). Absent or null from the web. */
  requested_by?: unknown
}

/** GET .../conversations/:id, with the reply in progress so a reloaded page can follow it. */
export interface ConversationDetail {
  conversation: Conversation
  active_run: Run | null
}

export type MessageType = 'text' | 'report_offer' | 'monitor_offer' | 'report_request' | 'report' | 'report_followup'

export interface Message {
  id: string
  conversation_id: string
  run_id?: string
  sequence: number
  role: 'user' | 'assistant' | string
  content: string
  status: string
  type: MessageType
  /**
   * The report step's data for every type but `text`. A reply (`text`, assistant) saved since backend
   * #169 carries its run instead: SavedReplyPayload. Replies saved before it have `{}`.
   */
  payload?: unknown
  created_at: string
  /**
   * `report` messages: the report as it is now, read with the conversation (owner's skeleton,
   * 2026-12-09): the card shows this and keeps nothing of its own. `null`: the report was deleted.
   */
  report?: ReportSnapshot | null
  /**
   * `report_offer` messages: the report generated from this offer, read with the conversation; empty
   * when none was, or when that report was deleted (the offer can then be taken again).
   */
  report_id?: string
  /**
   * `monitor_offer` messages: the monitor made from this card (rule 1, 2026-12-10), read with the
   * conversation: the whole monitor (task #54, as GET /reports/monitors/:id; before it
   * `{ id, name, schedule, status, paused_reason? }`), null when none was made or it was deleted
   * (lib/data/ask-intents.ts readOfferMonitor). A reply that changed a monitor (`payload.monitor_edit`,
   * task #54) brings that monitor the same way.
   */
  monitor?: unknown
  /** User questions: the mode it was asked in (lib/data/ask-modes.ts); absent or `ask` for Ask AI. Also read from `payload.mode`. */
  mode?: string
  /** Assistant replies: the choices offered under a follow-up question (also read from `payload.quick_replies`). */
  quick_replies?: unknown
  /** Assistant replies (batch 12-18 rule 1): the program's text at the start of `content` (also read from `payload.lead_text`). */
  lead_text?: unknown
  /** Assistant replies and monitor cards: the report or monitor mode's turn ended with it (2026-12-12, 2026-12-14; also read from `payload.mode_done`). */
  mode_done?: unknown
}

/**
 * What a saved reply (assistant `text`) keeps of its run (backend #169), so a reloaded conversation
 * shows it as it streamed: its lookups, sources, points and how it ended. Without `status` the reply
 * was saved before it and has none of this.
 */
export interface SavedReplyPayload {
  status?: 'completed' | 'canceled' | 'failed'
  /** Only when it was stopped or failed: CANCELLED, TIMEOUT, PROVIDER_ERROR, MODEL_UNAVAILABLE, INTERRUPTED, INTERNAL. */
  error?: { code?: string; message?: string }
  credits_charged?: number
  /** Stopped or failed: everything charged is given back. */
  credits_refunded?: number
  sources?: string[]
  /** `tool` and `detail` as in tool.started; `stopped`: still running when the reader stopped the run. */
  steps?: { id?: string; tool?: string; detail?: string; status?: 'done' | 'error' | 'stopped'; credits?: number }[]
  /** run.notice codes. */
  notices?: string[]
  /** The choices offered under a follow-up question (2026-12-11, the report and monitor modes): sent as is when clicked. */
  quick_replies?: string[]
}

export type RunStatus = 'queued' | 'running' | 'completed' | 'failed' | 'canceled'

export interface Run {
  id: string
  conversation_id: string
  input_message_id: string
  status: RunStatus
  purpose: 'reply' | 'report' | string
  report_kind?: string
  subject?: string
  provider: string
  model: string
  error?: string
  started_at?: string
  finished_at?: string
  created_at: string
  /**
   * While it waits for a slot (backend #156, status `queued`): its place in the site's queue, 1 starts
   * next. A guess, not a promise: it can drop by more than one at a time. Absent for the moment a new
   * run takes to start when a slot is free (it has not waited a heartbeat yet).
   */
  queue_position?: number
  /** A report's run: the report it writes. */
  report_id?: string
}

/** 202 of POST .../messages. */
export interface SentMessage {
  message: Message
  run: Run
}

/**
 * A report suggested for what the message was about (backend docs/agent-reports.md, #46): sent after
 * the answer (message.completed → report.offer → run.completed) when the question was about a product
 * or a market, once per subject in a conversation; or alone, with no answer, when the reader asked
 * for the report. Only `product` and `market` are suggested.
 */
export interface ReportOffer {
  kind: ReportKind
  subject: string
  /** Low and high end; starting the report needs the high end in the balance. */
  estimate_credits: [number, number]
  /** Kinds the reader may switch to. */
  kinds: ReportKind[]
  language?: string
  message_id?: string
}

/**
 * A monitor suggested for what the message was about (backend #46, frontend #45), in the same place
 * as a report offer: after the answer (message.completed → monitor.offer → run.completed) when the
 * question was about what is new on something that keeps changing, once per subject in a
 * conversation; or alone, with no answer, when the reader asked for something on a schedule. A run
 * suggests a report or a monitor, never both. The card opens /monitors/new prefilled; it creates
 * nothing and costs nothing.
 */
export interface MonitorOffer {
  /** What is watched: the card's title, and what "once per subject" is about. */
  subject: string
  /** What to watch, in a sentence: taken to /monitors/new as it is. */
  prompt: string
  /** Left out when the reader named no time: prefilled as every day at 09:00. */
  schedule?: 'hourly' | 'daily' | 'weekly'
  /** 0–23 and 0–59, in the reader's time zone as they said it. */
  hour?: number
  minute?: number
  /** Weekly only: 0 = Sunday. */
  weekdays?: number[]
  /** Hourly only: every N hours. */
  every?: number
  /**
   * The monitor's plan, prefilled from the sentence (2026-12-11, the monitor mode): what it watches,
   * what to look out for, where, and the channels it pushes to (only connected ones). Left out by an
   * older backend: the card then watches `subject`, on the form's default platforms and the
   * channels that are connected.
   */
  targets?: { name: string; domain?: string }[]
  keywords?: string[]
  platforms?: string[]
  channels?: string[]
  /**
   * The frequency the reader asked for, as they said it (「每 5 小时」), when monitors cannot run at it
   * and the card's schedule is the nearest one they can (task #46 B). Absent otherwise.
   */
  schedule_asked?: string
}

export interface ToolEventData {
  id: string
  /** The backend tool (`serp_top`), `<server>.<tool>` when Codex calls it over MCP, or a provider step (`web_search`, `command`). */
  tool: string
  /** The call's input: a query, or JSON. */
  detail?: string
  error?: string
  /**
   * tool.completed since backend #189: `stopped` (cut at the research time) or `limited` (refused by
   * the data budget). The step brought no data but did not fail; `error` is then empty.
   */
  outcome?: string
  /**
   * tool.completed of a web search (task #46 A): the pages it found, when the provider says (field name
   * in lib/data/chat.ts STEP_PAGES). Shown under the step.
   */
  urls?: string[]
}

export interface RunEndData {
  code?: string
  error?: string
  /** What the run had been charged, all given back. */
  credits_refunded?: number
  /** A reply's run (backend #169): the reply saved with what it had written, possibly nothing. */
  message_id?: string
}

/** Data of each event of a run, in order (docs/agent-platform.md). */
export interface RunEventData {
  /** A report's run names its report from the start (`report_id`), so it can be stopped at once. */
  'run.created': { run_id: string; conversation_id?: string; message_id?: string; purpose?: string; report_id?: string }
  /**
   * The site is at its limit of replies and reports at once (backend #156): the run waits, `position` 1
   * starts next. Sent once it has waited a heartbeat (two seconds), then as it moves up. Nothing is
   * charged while it waits; a run that waits too long ends with run.failed `TIMEOUT` before run.started.
   */
  'run.queued': { run_id: string; position: number }
  'run.started': { run_id: string }
  'tool.started': ToolEventData
  'tool.completed': ToolEventData
  /** CREDIT_CAP or INSUFFICIENT_CREDITS: the answer uses the data found so far; RESEARCH_STOPPED (ROUND_LIMIT before backend #189) only for the record. */
  'run.notice': { code: string; message?: string }
  /** A paid lookup was charged; credits_charged is the run's total so far. */
  'credits.charged': { tool: string; credits: number; credits_charged?: number; balance?: number }
  /** A charge that landed after the run ended was given back. */
  'credits.refunded': { credits: number; balance?: number }
  monitor_draft: unknown
  subscription_draft: unknown
  /**
   * `program`: the program's own text, not the model's (batch 12-18 rule 1: the reply's `lead_text`).
   * `quick_replies` / `monitor_choices` (batch 12-18c rule 2): on the program's delta that asks which of
   * several same-named monitors is meant, the choices that go under it, sent with the question; the
   * `message.completed` that follows carries them again and decides.
   */
  'message.delta': { delta: string; program?: boolean; quick_replies?: string[]; monitor_choices?: MonitorChoice[] }
  'source.added': { url: string }
  /** `quick_replies`: the choices offered under a follow-up question (2026-12-11), shown as buttons under the reply. */
  /** `refused` (2026-12-12, report / monitor mode): the turn did not start for want of points; the text says so. */
  /** `lead_text` (batch 12-18 rule 1): the program's text at the start of `content`, when there is one. */
  'message.completed': { message_id?: string; content: string; quick_replies?: string[]; lead_text?: string; refused?: { code?: string; need?: number; balance?: number } }
  'report.offer': ReportOffer
  /**
   * `message_id`: the monitor_offer message it was saved as. In the monitor mode (2026-12-12) a card not
   * built yet is changed by what is said next: the same `message_id` comes again with the new values,
   * and the card is updated where it is (no second card).
   */
  /**
   * `changed` (2026-12-14 rule 13): a sentence in Ask AI changed the draft card saved as `message_id`;
   * the card's fields it changed (`schedule`, `hour`, `platforms`…), [] when it was already so.
   */
  /** `monitor` (backend #279): the monitor a card new under a reply stands for, when this turn changed one that had no card here. */
  'monitor.offer': MonitorOffer & { message_id?: string; changed?: string[]; monitor?: unknown }
  /**
   * A sentence in Ask AI changed a monitor already made (task #54): `monitor`, the whole monitor as it
   * is now (as GET /reports/monitors/:id); `changed`, what it changed (`targets`, `keywords`,
   * `platforms`, `channels`, `schedule`, `name`, `description`), [] when it was already so;
   * `message_id`, the latest card in this conversation made into it, when there is one.
   */
  'monitor.updated': { monitor: unknown; changed?: string[]; message_id?: string }
  /**
   * The report mode started a report (2026-12-12): its card shows at once. `message_id`: the `report`
   * message it is saved as; `run_id`: the report's own run, followed as a report card's is.
   */
  'report.started': { message_id?: string; report_id: string; run_id?: string; kind?: string; subject?: string }
  'report.completed': { report_id: string; message_id?: string; report: RadarReport; unknown_fields?: string[] }
  'report.followup': { report_id: string; follow_ups: string[] | null; monitor_draft?: unknown; message_id?: string }
  'suggestion.report': unknown
  /** `mode_done`: the report mode started its report (2026-12-12), or the monitor mode's card came (2026-12-14): the box goes back to Ask AI. */
  /** `card_edit_message_id` (2026-12-14 rule 13): the monitor draft card this turn changed in Ask AI; `monitor_edit_id` (task #54): the monitor it changed. */
  'run.completed': { message_id?: string; report_id?: string; credits_charged?: number; balance?: number; mode_done?: boolean; card_edit_message_id?: string; monitor_edit_id?: string }
  'run.failed': RunEndData
  'run.canceled': RunEndData
}

export type RunEventType = keyof RunEventData

export type RunEvent = { [K in RunEventType]: { id: string; type: K; data: RunEventData[K] } }[RunEventType]

const RUN_EVENT_TYPES = new Set<string>([
  'run.created', 'run.queued', 'run.started', 'tool.started', 'tool.completed', 'run.notice', 'credits.charged', 'credits.refunded',
  'monitor_draft', 'subscription_draft', 'message.delta', 'source.added', 'message.completed', 'report.offer',
  'monitor.offer', 'monitor.updated', 'report.started', 'report.completed', 'report.followup', 'suggestion.report', 'run.completed', 'run.failed', 'run.canceled',
] satisfies RunEventType[])

/**
 * Why sending was refused: `BUSY` (409, another reply of the same conversation is running, backend
 * #156; the account's other conversations are not affected), `INSUFFICIENT_CREDITS` (402; `balance` is
 * what is left beside what the account's other live runs hold), `QUOTA_EXCEEDED` (429). A 402 to a conversation's first message (backend #169) deletes the
 * conversation, and its data says so: `conversation_deleted: true`.
 */
export type SendRefusal = 'BUSY' | 'INSUFFICIENT_CREDITS' | 'QUOTA_EXCEEDED'

export interface ConversationPage {
  items: Conversation[]
  total: number
}

export function listConversations(params: { limit?: number; offset?: number; q?: string } = {}): Promise<ConversationPage> {
  return liveOnly(() => apiClient.get<ConversationPage>('/agent/platform/conversations', params))
}

export function createConversation(title = ''): Promise<Conversation> {
  return demoOr(
    () => {
      const now = new Date().toISOString()
      return { id: `c-${Date.now()}`, title, status: 'active', created_at: now, updated_at: now }
    },
    () => apiClient.postBare<Conversation>('/agent/platform/conversations', { title }),
  )
}

export function getConversation(id: string): Promise<ConversationDetail> {
  return liveOnly(() => apiClient.get<ConversationDetail>(`/agent/platform/conversations/${segment(id)}`))
}

export function renameConversation(id: string, title: string): Promise<Conversation> {
  return liveOnly(() => apiClient.patch<Conversation>(`/agent/platform/conversations/${segment(id)}`, { title }))
}

export function deleteConversation(id: string): Promise<void> {
  return liveOnly(async () => {
    await apiClient.delete(`/agent/platform/conversations/${segment(id)}`)
  })
}

export function listMessages(conversationId: string): Promise<Message[]> {
  return liveOnly(async () => (await apiClient.get<{ items: Message[] }>(`/agent/platform/conversations/${segment(conversationId)}/messages`)).items ?? [])
}

/**
 * Sends a message and starts its reply; follow the reply at runEventsUrl(run.id).
 * `requestId` makes a retried send store the message once.
 */
export function sendMessage(conversationId: string, content: string, requestId?: string, locale?: Locale): Promise<SentMessage> {
  return liveOnly(() =>
    apiClient.postBare<SentMessage>(`/agent/platform/conversations/${segment(conversationId)}/messages`, { content, request_id: requestId, ...withLocale(locale) }),
  )
}

/**
 * The reader's language in a request body (backend #168): a report is written in the language of the
 * sentence that asked for it, or in this one when the sentence does not tell.
 */
export const withLocale = (locale?: Locale): { locale?: Locale } => (locale ? { locale } : {})

/** Stops a run: it ends with `run.canceled`, and what it was charged is given back. */
export function cancelRun(runId: string): Promise<void> {
  return demoOr(
    () => demoCancel(runId),
    async () => {
      await apiClient.post(`/agent/platform/runs/${segment(runId)}/cancel`)
    },
  )
}

/** The SSE stream of a run; `after` is the id of the last event already shown. */
export function runEventsUrl(runId: string, after?: string): string {
  return apiUrl(runEventsPath(runId, after))
}

function runEventsPath(runId: string, after?: string): string {
  const query = after ? `?after=${encodeURIComponent(after)}` : ''
  return `/agent/platform/runs/${segment(runId)}/events${query}`
}

export interface StreamOptions {
  onEvent: (event: RunEvent) => void
  /** The reader's language: sent with a message or a report (backend #168); demo builds answer in it. */
  locale?: Locale
  /** Closes the stream (the reader left the conversation); the run itself goes on. */
  signal?: AbortSignal
}

/**
 * Follows the run a POST opened with `Accept: text/event-stream` until its last event,
 * reopening the stream if it drops. A refusal (402 INSUFFICIENT_CREDITS, 409 BUSY,
 * 429 QUOTA_EXCEEDED) rejects with its ApiError before any event.
 */
export async function followStream(opened: Promise<Response>, options: StreamOptions, from: { runId?: string; after?: string } = {}): Promise<void> {
  const { signal } = options
  let first: Response
  try {
    first = await opened
  } catch (error) {
    // Closed before the stream opened: nothing to report.
    if (signal?.aborted) return
    throw error
  }
  await followRun(first, {
    onMessage: (message) => {
      if (RUN_EVENT_TYPES.has(message.type)) options.onEvent(message as RunEvent)
    },
    reopen: (runId, after) => apiClient.stream(runEventsPath(runId, after), { signal }),
    signal,
    ...from,
  })
}

/**
 * Follows a run this page did not start, or stopped reading: one still going when a saved
 * conversation is opened (from its first event), or one the reader left and came back to
 * (`after`: the last event already shown), then live until it ends.
 */
export function resumeRun(runId: string, options: StreamOptions, after?: string): Promise<void> {
  // Demo builds: a report the report mode started is played from here (it has no stream to read).
  if (DEMO_MODE) return demoResumeReport(runId, options)
  return followStream(apiClient.stream(runEventsPath(runId, after), { signal: options.signal }), options, { runId, after })
}

/**
 * Sends a message and follows its reply: tool steps and text deltas, then a report offer when the
 * message was about a product or a market, or a monitor offer when it asked what is new (or only
 * the offer, when it asked for a report or for something on a schedule).
 * `requestId` makes a retried send store the message once. `mode`: the box's mode (lib/data/ask-modes.ts):
 * in the report mode the turn starts the report (report.started, run.completed `mode_done`) or asks who
 * to analyse; in the monitor mode it brings or changes a monitor card.
 */
export function streamMessage(conversationId: string, content: string, requestId: string, options: StreamOptions, mode: AskMode = 'ask'): Promise<void> {
  if (DEMO_MODE) return demoSendMessage(conversationId, content, options, mode)
  return followStream(
    apiClient.stream(`/agent/platform/conversations/${segment(conversationId)}/messages`, { method: 'POST', data: { content, request_id: requestId, mode, ...withLocale(options.locale) }, signal: options.signal }),
    options,
  )
}

/**
 * POST …/messages, open only (#64): resolves once the backend took the message (its stream opened), or
 * rejects with the refusal (402 INSUFFICIENT_CREDITS deleting a new conversation, 409 BUSY…) before
 * any event. `followOpened` then reads it as streamMessage does. For a conversation's first message,
 * so a refused one never shows as a chat.
 */
export function openMessage(conversationId: string, content: string, requestId: string, mode: AskMode, locale: Locale | undefined, signal: AbortSignal): Promise<Response> {
  return apiClient.stream(`/agent/platform/conversations/${segment(conversationId)}/messages`, { method: 'POST', data: { content, request_id: requestId, mode, ...withLocale(locale) }, signal })
}

/** Reads a message opened by `openMessage` to its last event (followStream). */
export const followOpened = (opened: Promise<Response>, options: StreamOptions): Promise<void> => followStream(opened, options)

/**
 * POST /agent/platform/runs/:runID/retry (task #52, issue 11): a reply that failed or was stopped,
 * written again in place: the same question (its message and mode), no new one. Streams the new run
 * as POST …/messages does (run.created names it). The same `requestId` again answers that new run, not
 * a second one. 409 RUN_NOT_RETRYABLE (`data.run_id`: the question's run now), 409 BUSY, 402
 * INSUFFICIENT_CREDITS, 404. Demo builds have no runs to retry: `demoAgain` answers the question again.
 */
export function streamRetry(runId: string, requestId: string, options: StreamOptions, demoAgain?: () => Promise<void>): Promise<void> {
  if (DEMO_MODE && demoAgain) return demoAgain()
  return followStream(
    apiClient.stream(`/agent/platform/runs/${segment(runId)}/retry`, { method: 'POST', data: { request_id: requestId, ...withLocale(options.locale) }, signal: options.signal }),
    options,
  )
}

/** GET /agent/platform/pricing: what replies, reports and lookups cost (backend docs/agent-credits.md). */
export interface Pricing {
  /** `credits`: charged step by step in points; `quota`: the monthly quota of PR #40. */
  billing: string
  /** A reply or follow-up, charged once it is delivered. */
  reply: number
  /** The last step of a report, charged once it is delivered. */
  report_analysis: number
  /** The most one reply or report spends. */
  task_cap: number
  /**
   * One flat price per reply and per report (backend #94): lookups are not charged on their own, so
   * an estimate is that price at both ends and `task_cap` does not apply.
   */
  flat?: boolean
  estimates: Partial<Record<ReportKind, [number, number]>>
  /** Each research tool: its data source (`ask_tool`) and what a call costs. */
  tools: { name: string; title: string; ask_tool: string; credits: number }[]
}

export function getPricing(): Promise<Pricing> {
  return demoOr(demoPricing, () => apiClient.get<Pricing>('/agent/platform/pricing'))
}

/**
 * PATCH /agent/platform/conversations/:conversationID/messages/:messageID (task #52): what the reader
 * changed on a card in the chat, saved on the card's message so it shows so after a reload or on
 * another device. A report card (report_offer) takes `{ subject }`, a monitor card (monitor_offer)
 * `{ monitor }`, the body of POST /reports/monitors. Answers the message as GET .../messages has it.
 * 400 INVALID_CARD: not what a report or a monitor takes; 409 CARD_USED: made already.
 * `leaving`: sent as the page goes (a reload, the tab closed), kept alive so the browser does not drop it.
 */
export function saveCardDraft(conversationId: string, messageId: string, change: { subject: string } | { monitor: Record<string, unknown> }, leaving = false): Promise<Message> {
  const path = `/agent/platform/conversations/${segment(conversationId)}/messages/${segment(messageId)}`
  return liveOnly(async () => (await apiRequest<{ message: Message }>(path, { method: 'PATCH', authToken: readSession()?.token, json: change, ...(leaving ? { keepalive: true } : {}) })).message)
}
