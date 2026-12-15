/**
 * The Reports page: one list of every report, newest first (backend docs/agent-reports.md,
 * "一次性报告", backend #155). One-off reports of the four kinds are generated in Ask AI; reports
 * of kind `daily` are written by a schedule. A backend before #155 lists daily reports only and
 * sends no `kind`: those rows read as `daily`.
 */

import { ApiError } from '../api'
import { demoReport } from '../data/daily-reports'
import { demoAskSite, demoCompareWith, demoConfirmQuestion, demoSiteAnswer, demoSubject, readDemoConfirm } from '../data/agent-demo'
import type { NewReportRequest } from '../data/new-report'
import { OFFERED_KINDS, findReport, getReports, reportFor } from '../data/reports'
import { DEMO_MODE, demoOr } from '../demo'
import type { Locale } from '../i18n'
import { DEMO_REPORTS_KEY } from '../storageKeys'
import type { RadarReport, ReportKind } from '../types'
import { withLocale } from './agent'
import { apiClient, errorCode, segment } from './client'
import type { DailyReport, SectionKey } from './daily-reports'

export type ReportRowKind = 'daily' | ReportKind
/**
 * A report lives from "Generate" until it is deleted (owner's skeleton, 2026-12-09): `generating`
 * (waiting for a slot too, with `queue_position`), then `ready`, `failed`, or `canceled` (stopped by
 * the reader: listed, shown as stopped, can be generated again or deleted).
 */
export type ReportRowStatus = 'generating' | 'ready' | 'failed' | 'canceled'

/**
 * What the reader may do with a report now, as the backend says (`actions`): the page shows a button
 * only for what is listed and never works it out from the status itself.
 */
export type ReportAction = 'stop' | 'retry' | 'delete' | 'ask_ai'
const REPORT_ACTIONS: readonly ReportAction[] = ['stop', 'retry', 'delete', 'ask_ai']

/** The backend's `actions` of a report, only the ones the page knows; none when it sent none. */
export function reportActions(report: { actions?: unknown } | null | undefined): ReportAction[] {
  const actions = report?.actions
  if (!Array.isArray(actions)) return []
  return REPORT_ACTIONS.filter((action) => actions.includes(action))
}

/** Whether the backend lets the reader do `action` with this report now. */
export const allows = (report: { actions?: unknown } | null | undefined, action: ReportAction) => reportActions(report).includes(action)

/**
 * Why a failed report failed, as the backend says (`failure_code`): TIMEOUT, QUEUE_TIMEOUT (waited too
 * long for a slot, never started), INTERRUPTED, PROVIDER_ERROR, REPORT_INVALID, MODEL_UNAVAILABLE, or
 * INSUFFICIENT_CREDITS (its turn in the queue came and the points were gone: it never started). A
 * report written is always delivered (owner, 2026-12-09), so there is no failure for want of points at
 * the end; a code the page has no words for, old ones included, reads as a general failure.
 */
export const failureCode = (report: { status?: string; failure_code?: unknown }) =>
  report.status === 'failed' && typeof report.failure_code === 'string' && report.failure_code ? report.failure_code : 'generic'

/** One row of GET /reports. Daily rows carry date and counts; one-off rows the subject and the verdict. */
export interface ReportRow {
  id: string
  kind: ReportRowKind
  status: ReportRowStatus | (string & {})
  created_at: string
  date?: string
  demo?: boolean
  counts?: Partial<Record<SectionKey, number>>
  subject?: string
  language?: string
  /** The report's one-line verdict, once it is ready. */
  headline?: string
  /** The Ask AI conversation the report was written in. */
  conversation_id?: string
  run_id?: string
  /**
   * A `generating` report still waiting for a slot (backend #156): its place in the site's queue, 1
   * starts next. Roughly; absent once it has started (and for its first two seconds).
   */
  queue_position?: number
  /** What the reader may do with it now (ReportAction); the page shows buttons from this only. */
  actions?: string[]
  /** `failed` only: why (see failureCode). */
  failure_code?: string
  /** Asked for in the Feishu group: `{ channel: 'feishu', name }`, read with lib/requested-by.ts. Absent or null from the web. */
  requested_by?: unknown
}

/**
 * A report as a conversation's report card sees it (`report` of a `report` message, read when the
 * conversation is read): the card keeps no state of its own, it shows this.
 */
export type ReportSnapshot = Pick<ReportRow, 'id' | 'status' | 'queue_position' | 'actions' | 'failure_code' | 'headline'> & { kind?: string; subject?: string }

/** GET /reports/:id for a one-off report: `report` is there once the status is `ready`. */
export interface OneOffReport extends ReportRow {
  kind: ReportKind
  subject: string
  report?: RadarReport
  share_id?: string
  finished_at?: string
}

export type AnyReport = { kind: 'daily'; daily: DailyReport } | { kind: ReportKind; oneOff: OneOffReport }

const HOUR = 3_600_000
const ago = (hours: number) => new Date(Date.now() - hours * HOUR).toISOString()

/** How long ago each demo one-off report was made, newest first. */
const DEMO_AGES = [2, 7, 26, 31, 52, 75, 99]

const SPARSE_ID = 'rpt-demo-new-site'

/**
 * A product report as the API writes it for a site launched days ago (backend docs/agent-data-gaps.md,
 * the yogurt.so run): search data is empty, so figures come back as "unknown" and the lists short.
 * It shows what the report page does with missing data.
 */
function demoSparseReport(locale: Locale): RadarReport | undefined {
  const full = findReport('rpt-pagepulse', locale)
  if (!full || full.kind !== 'product') return undefined
  const zh = locale === 'zh'
  const unknown = zh ? '未知' : 'unknown'
  return {
    ...full,
    id: SPARSE_ID,
    query: 'statusnest.io',
    headline: zh
      ? '刚上线 6 天，搜索数据还没有收录；Reddit 和 X 上已经有人在讨论，先从这些帖子和竞品的关键词空位入手。'
      : 'Launched 6 days ago, so search data has not caught up yet. People already talk about it on Reddit and X: start from those posts and the competitors’ keyword gaps.',
    ownerMetrics: full.ownerMetrics.map((metric) => ({ ...metric, value: unknown, delta: '' })),
    competitors: full.competitors.slice(0, 2).map((row, i) => ({ ...row, pricing: unknown, traffic: i === 0 ? row.traffic : unknown })),
    gaps: full.gaps.slice(0, 2).map((gap) => ({ ...gap, kd: null })),
    channels: full.channels.slice(0, 1),
    mentions: full.mentions.slice(0, 3),
    actions: full.actions.slice(0, 1),
  }
}

/**
 * Demo rows in the API's shape: the sample product and market reports, one still being written and
 * one that failed. What monitors find on a schedule is not here: it is in each monitor's history.
 */
// Demo: the reports the reader deleted in this visit.
const demoDeleted = new Set<string>()

/** Demo: reports stopped (when) or generated again (since when) in this visit. */
const demoRuns = new Map<string, { stoppedAt?: number; restartedAt?: number }>()

/** Demo: what the backend would allow for a report in this state (the owner's table). */
export function demoActions(status: string): ReportAction[] {
  if (status === 'generating') return ['stop', 'delete']
  if (status === 'ready') return ['delete', 'ask_ai']
  return ['retry', 'delete']
}

/** Demo: a row as stopped or generated again in this visit; generated again, it is ready after DEMO_WRITE_MS. */
function demoRun(row: ReportRow, locale: Locale): ReportRow {
  const run = demoRuns.get(row.id)
  let next = row
  if (run?.stoppedAt) next = { ...row, status: 'canceled', headline: undefined, queue_position: undefined, failure_code: undefined }
  else if (run?.restartedAt) {
    const ready = Date.now() - run.restartedAt >= DEMO_WRITE_MS
    const kind = row.kind === 'daily' ? 'product' : row.kind
    next = { ...row, status: ready ? 'ready' : 'generating', failure_code: undefined, headline: ready ? reportFor(row.subject ?? '', kind, locale).headline : undefined }
  }
  return { ...next, actions: demoActions(next.status) }
}

function demoRows(locale: Locale): ReportRow[] {
  const zh = locale === 'zh'
  const oneOff: ReportRow[] = getReports(locale).filter((report) => OFFERED_KINDS.includes(report.kind)).map((report, i) => ({
    id: report.id,
    kind: report.kind,
    status: 'ready',
    created_at: ago(DEMO_AGES[i % DEMO_AGES.length] + Math.floor(i / DEMO_AGES.length) * 120),
    subject: report.query,
    language: locale,
    headline: report.headline,
    conversation_id: 'demo',
  }))
  const sparse = demoSparseReport(locale)
  if (sparse) oneOff.push({ id: sparse.id, kind: 'product', status: 'ready', created_at: ago(15), subject: sparse.query, language: locale, headline: sparse.headline, conversation_id: 'demo' })
  const pending: ReportRow[] = [
    { id: 'rpt-demo-generating', kind: 'market', status: 'generating', created_at: ago(0.05), subject: zh ? 'AI 客服这个赛道' : 'AI customer support', language: locale, conversation_id: 'demo', run_id: 'run_demo' },
    { id: DEMO_FAILED_ID, kind: 'product', status: 'failed', created_at: ago(40), subject: 'uptimely.app', language: locale, conversation_id: 'demo', run_id: 'run_demo_failed', failure_code: 'TIMEOUT' },
  ]
  return [...demoMade().map(madeRow), ...oneOff, ...pending]
    .filter((row) => !demoDeleted.has(row.id))
    .map((row) => demoRun(row, locale))
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
}

/** One page of the list, newest first; `before` is the last row's `created_at`. */
export function listAllReports(params: { limit?: number; before?: string } = {}, locale: Locale = 'en'): Promise<ReportRow[]> {
  return demoOr(
    () => demoRows(locale).filter((r) => !params.before || r.created_at < params.before).slice(0, params.limit ?? 30),
    async () => {
      const data = await apiClient.get<{ reports: (Omit<ReportRow, 'kind'> & { kind?: ReportRowKind })[] | null }>('/reports', { limit: params.limit ?? 30, before: params.before })
      return (data.reports ?? []).map((row) => ({ ...row, kind: row.kind ?? 'daily' }))
    },
  )
}

function demoAny(id: string, locale: Locale): AnyReport | null {
  if (demoDeleted.has(id)) return null
  const daily = demoReport(id)
  if (daily) return { kind: 'daily', daily }
  const row = demoRows(locale).find((r) => r.id === id)
  if (!row || row.kind === 'daily') return null
  const made = demoMade().find((m) => m.id === id)
  const report =
    row.status !== 'ready'
      ? undefined
      : made
        ? { ...reportFor(made.subject, made.kind, made.language), id }
        : id === SPARSE_ID
          ? demoSparseReport(locale)
          : (findReport(id, locale) ?? { ...reportFor(row.subject ?? '', row.kind, locale), id })
  return { kind: row.kind, oneOff: { ...row, kind: row.kind, subject: row.subject ?? '', report } }
}

const DEMO_FAILED_ID = 'rpt-demo-failed'

/** Demo: a report made on the Reports page is written in this long. */
export const DEMO_WRITE_MS = 15_000

/** Demo: a report made on the Reports page, kept in this browser so a reload does not lose it. */
interface DemoMade {
  id: string
  kind: 'product' | 'market'
  subject: string
  language: Locale
  request_id: string
  created_at: string
}

let demoMemory: DemoMade[] = []

function demoMade(): DemoMade[] {
  try {
    if (typeof window === 'undefined') return demoMemory
    const raw = window.localStorage.getItem(DEMO_REPORTS_KEY)
    return raw ? (JSON.parse(raw) as DemoMade[]) : []
  } catch {
    return demoMemory
  }
}

function saveDemoMade(list: DemoMade[]) {
  demoMemory = list
  try {
    if (typeof window !== 'undefined') window.localStorage.setItem(DEMO_REPORTS_KEY, JSON.stringify(list))
  } catch {
    // Kept for this visit only.
  }
}

function madeRow(made: DemoMade): ReportRow {
  const ready = Date.now() - Date.parse(made.created_at) >= DEMO_WRITE_MS
  const report = ready ? reportFor(made.subject, made.kind, made.language) : undefined
  return {
    id: made.id,
    kind: made.kind,
    status: ready ? 'ready' : 'generating',
    created_at: made.created_at,
    subject: made.subject,
    language: made.language,
    headline: report?.headline,
    conversation_id: 'demo',
    run_id: `run_${made.id}`,
  }
}

/**
 * Starts a report from the Reports page (`POST /reports`, backend #24): answered at once with the
 * report being written (`status: generating`), which the list then shows until it is ready or failed.
 * Sending the same `request_id` again returns that report: nothing is written or charged twice. With
 * no `conversation_id` the backend writes it in a new conversation named after the subject.
 * 2026-12-12: only the reader's `description` is sent; the backend works out who to analyse and how
 * (a 400 with `data.message` when it cannot tell).
 */
/**
 * `signal` (joint run 2026-12-15): aborting it while the backend still reads the description or looks for
 * the site drops the request, and the backend does not start the report. Once it answered 202 the report
 * has started and stays.
 */
export function createReport(request: NewReportRequest, options: { signal?: AbortSignal } = {}): Promise<OneOffReport> {
  // Demo builds in a browser: a moment of "reading the description", which Cancel cuts short like the real one.
  if (DEMO_MODE && typeof window !== 'undefined') return demoPause(DEMO_READ_MS, options.signal).then(() => createReportNow(request, options))
  return createReportNow(request, options)
}

/** Demo builds: how long the backend takes to read a description (it searches for sites: 5–20 s for real). */
const DEMO_READ_MS = 2500

/** Waits `ms`, or rejects with an AbortError as soon as `signal` is aborted. */
function demoPause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const aborted = () => reject(new DOMException('The request was cancelled.', 'AbortError'))
    if (signal?.aborted) return aborted()
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => {
      clearTimeout(timer)
      aborted()
    })
  })
}

function createReportNow(request: NewReportRequest, options: { signal?: AbortSignal }): Promise<OneOffReport> {
  return demoOr(
    () => {
      const list = demoMade()
      const known = list.find((m) => m.request_id === request.request_id)
      const confirmed = readDemoConfirm(request)
      const zhDemo = request.locale === 'zh'
      const confirmChoices = zhDemo ? ['是，生成', '换一个'] : ['Yes, write it', 'Something else']
      const askWho = zhDemo ? '想看哪个产品，或者哪一类产品？比如 notion.com 或 AI 笔记工具。' : 'Which product, or which kind of product, should I look at? For example notion.com or AI note-taking apps.'
      // Rule 14: the answer to 「没找到…的网站」 (`earlier`, `asked`): a website starts it; what it does is confirmed as a category.
      const answered = !known && !confirmed && request.earlier !== undefined ? demoSiteAnswer(request.description, zhDemo ? 'zh' : 'en') : undefined
      if (answered && 'confirm' in answered) {
        throw new ApiError(answered.question, 409, 409, { code: 'CONFIRM_SUBJECT', message: answered.question, kind: 'market', subject: answered.confirm.subject, description: request.earlier, compare_with: [], options: confirmChoices, ask_who: askWho })
      }
      const about = known ? undefined : confirmed ?? (answered ? answered.start : request.earlier !== undefined ? undefined : demoSubject(request.description.trim()))
      const siteQuestion = !known && !confirmed && !answered && about ? demoAskSite(about, zhDemo ? 'zh' : 'en') : undefined
      if (siteQuestion && about) {
        throw new ApiError(siteQuestion, 409, 409, { code: 'ASK_SITE', message: siteQuestion, product: about.name, description: request.description.trim() })
      }
      if (!known && !about) {
        const message = request.locale === 'zh' ? '看不出要分析谁。写清楚产品名、网址或一类产品，比如 notion.com 或 AI 笔记工具。' : 'Who should the report be about? Name a product, a website or a kind of product, e.g. notion.com or AI note-taking apps.'
        throw new ApiError(message, 400, 400, { code: 'SUBJECT_UNCLEAR', message })
      }
      // Rule 12 (2026-12-14): a website the demo worked out from a product's name is asked about first.
      const compareWith = about ? demoCompareWith(request.description, about) : []
      const question = !known && !confirmed && !answered && about ? demoConfirmQuestion(about, zhDemo ? 'zh' : 'en', compareWith) : undefined
      if (question && about) {
        throw new ApiError(question, 409, 409, {
          code: 'CONFIRM_SUBJECT',
          message: question,
          kind: about.kind,
          subject: about.subject,
          description: request.description.trim(),
          compare_with: compareWith,
          options: confirmChoices,
          ask_who: askWho,
        })
      }
      const made: DemoMade = known ?? {
        id: `rpt-demo-${request.request_id.slice(0, 8)}`,
        kind: about!.kind,
        subject: about!.subject,
        language: request.locale ?? 'en',
        request_id: request.request_id,
        created_at: new Date().toISOString(),
      }
      if (!known) saveDemoMade([made, ...list])
      demoDeleted.delete(made.id)
      const created: OneOffReport = { ...madeRow(made), kind: made.kind, subject: made.subject }
      return created
    },
    () =>
      apiClient.post<OneOffReport>('/reports', {
        description: request.description.trim(),
        request_id: request.request_id,
        ...withLocale(request.locale),
        // 「是，生成」 after a 409 CONFIRM_SUBJECT (rule 12): the kind and subject the backend named, as it gave them.
        ...(request.kind ? { kind: request.kind } : {}),
        ...(request.subject ? { subject: request.subject } : {}),
        ...(request.compare_with ? { compare_with: request.compare_with } : {}),
        // The answer to 「没找到…的网站」 (409 ASK_SITE, rule 14): the description it asked about and the question.
        ...(request.earlier !== undefined ? { earlier: request.earlier } : {}),
        ...(request.asked !== undefined ? { asked: request.asked } : {}),
      }, options),
  )
}

/**
 * Deletes one report (`DELETE /reports/:id`): its share link stops working and the points spent on it
 * are not given back. One being written or waiting for a slot is deleted too: the backend stops it
 * first and charges nothing for it (backend #156/#190). An older backend refuses it with 409
 * `REPORT_GENERATING` (lib/api/client.ts `refusedWhileGenerating`).
 */
export function deleteReport(id: string): Promise<void> {
  return demoOr(
    () => {
      demoDeleted.add(id)
      saveDemoMade(demoMade().filter((m) => m.id !== id))
    },
    async () => {
      await apiClient.delete(`/reports/${segment(id)}`)
    },
  )
}

/** One report of either sort; null when the reader has no such report. */
export function getAnyReport(id: string, locale: Locale = 'en'): Promise<AnyReport | null> {
  return demoOr(
    () => demoAny(id, locale),
    async () => {
      try {
        const data = await apiClient.get<(DailyReport & { kind?: 'daily' }) | OneOffReport>(`/reports/${segment(id)}`)
        if (!data.kind || data.kind === 'daily') return { kind: 'daily', daily: data as DailyReport }
        return { kind: data.kind, oneOff: data as OneOffReport }
      } catch (error) {
        if ((error instanceof ApiError && error.status === 404) || errorCode(error) === 'NOT_FOUND') return null
        throw error
      }
    },
  )
}

/**
 * The conversation to ask AI about a report in (`POST /reports/:id/conversation`): the one it was
 * written in while that is still there; once it was deleted (or there never was one) and the report is
 * ready, a new conversation named after the report's subject, holding the report so the reader can ask
 * about it at once. Asking again returns the same conversation, and creating it charges nothing. A
 * report that is not ready and has no conversation any more is refused with 409 `REPORT_NOT_READY`.
 * An older backend has no such address (404): lib/data/ask-about-report.ts falls back to the
 * report's own `conversation_id`.
 */
export function conversationForReport(id: string): Promise<{ conversation_id: string }> {
  return demoOr(
    () => ({ conversation_id: 'demo' }),
    () => apiClient.post<{ conversation_id: string }>(`/reports/${segment(id)}/conversation`),
  )
}

/**
 * Generates a failed or stopped report again in place (`POST /reports/:id/retry`): same id, address and
 * conversation (a new hidden one when its own was deleted); answered at once with the report being
 * written again (`status: generating`). Sending the same `request_id` again, or asking while it is
 * already being written again, returns it without starting another run. Refused with 409
 * `REPORT_NOT_FAILED` when it is neither failed nor stopped (ready, say), 402 `INSUFFICIENT_CREDITS`
 * like a new report (it stays as it was). Charged only when delivered.
 */
export function retryReport(id: string, requestId: string, locale: Locale = 'en'): Promise<OneOffReport> {
  return demoOr(
    () => {
      const row = demoRows(locale).find((r) => r.id === id)
      if (!row || row.kind === 'daily') throw new ApiError('report not found', 404, 404, { code: 'NOT_FOUND' })
      if (row.status === 'generating') return { ...row, kind: row.kind, subject: row.subject ?? '' }
      if (row.status !== 'failed' && row.status !== 'canceled') throw new ApiError('report is not failed', 409, 409, { code: 'REPORT_NOT_FAILED' })
      demoRuns.set(id, { restartedAt: Date.now() })
      const again = demoRun(row, locale)
      return { ...again, kind: row.kind, subject: row.subject ?? '' }
    },
    () => apiClient.post<OneOffReport>(`/reports/${segment(id)}/retry`, { request_id: requestId }),
  )
}

/**
 * Stops a report still being written or waiting for a slot (`POST /reports/:id/stop`): it becomes
 * `canceled` (stopped), stays in the list and is not charged. Answered with the report as it is now;
 * asking again is answered the same way. Refused with 409 `REPORT_NOT_RUNNING` when it is not being
 * written any more (it finished, failed or was stopped elsewhere): the page then reads it again.
 */
export function stopReport(id: string, locale: Locale = 'en'): Promise<OneOffReport> {
  return demoOr(
    () => {
      const row = demoRows(locale).find((r) => r.id === id)
      if (!row || row.kind === 'daily') throw new ApiError('report not found', 404, 404, { code: 'NOT_FOUND' })
      if (row.status === 'canceled') return { ...row, kind: row.kind, subject: row.subject ?? '' }
      if (row.status !== 'generating') throw new ApiError('report is not running', 409, 409, { code: 'REPORT_NOT_RUNNING' })
      demoRuns.set(id, { stoppedAt: Date.now() })
      const stopped = demoRun(row, locale)
      return { ...stopped, kind: row.kind, subject: row.subject ?? '' }
    },
    () => apiClient.post<OneOffReport>(`/reports/${segment(id)}/stop`),
  )
}
