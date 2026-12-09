/**
 * The Reports page: one list of every report, newest first (backend docs/agent-reports.md,
 * "一次性报告", backend #155). One-off reports of the four kinds are generated in Ask AI; reports
 * of kind `daily` are written by a schedule. A backend before #155 lists daily reports only and
 * sends no `kind`: those rows read as `daily`.
 */

import { ApiError } from '../api'
import { QUEUE_TIMEOUT, isQueueTimeout } from '../data/chat'
import { demoReport } from '../data/daily-reports'
import type { NewReportRequest } from '../data/new-report'
import { OFFERED_KINDS, findReport, getReports, reportFor } from '../data/reports'
import { DEMO_MODE, demoOr } from '../demo'
import type { Locale } from '../i18n'
import { DEMO_REPORTS_KEY } from '../storageKeys'
import type { RadarReport, ReportKind } from '../types'
import { resumeRun, withLocale } from './agent'
import { apiClient, errorCode, segment } from './client'
import type { DailyReport, SectionKey } from './daily-reports'

export type ReportRowKind = 'daily' | ReportKind
/** One-off reports are listed while `generating` and when `failed`; a canceled one is not listed. */
export type ReportRowStatus = 'generating' | 'ready' | 'failed' | 'canceled'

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
}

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
    { id: DEMO_FAILED_ID, kind: 'product', status: 'failed', created_at: ago(40), subject: 'uptimely.app', language: locale, conversation_id: 'demo', run_id: 'run_demo_failed' },
  ]
  return [...demoMade().map(madeRow), ...oneOff, ...pending].filter((row) => !demoDeleted.has(row.id)).sort((a, b) => b.created_at.localeCompare(a.created_at))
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
  const report = made ? (row.status === 'ready' ? { ...reportFor(made.subject, made.kind, made.language), id } : undefined) : id === SPARSE_ID ? demoSparseReport(locale) : findReport(id, locale)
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
 */
export function createReport(request: NewReportRequest): Promise<OneOffReport> {
  return demoOr(
    () => {
      const list = demoMade()
      const known = list.find((m) => m.request_id === request.request_id)
      const made: DemoMade = known ?? {
        id: `rpt-demo-${request.request_id.slice(0, 8)}`,
        kind: request.kind,
        subject: request.subject.trim(),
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
        kind: request.kind,
        subject: request.subject.trim(),
        request_id: request.request_id,
        ...withLocale(request.locale),
      }),
  )
}

/** Why a report failed and what was given back, read from its run's events (`run.failed`). */
export interface ReportFailure {
  code: string
  refunded?: number
}

const failures = new Map<string, Promise<ReportFailure | null>>()

/**
 * Why a failed report failed. Neither the list nor the detail says, so this reads the run's events
 * once (`GET /agent/platform/runs/:run_id/events`, which keeps the `run.*` events even after a
 * report is deleted) and keeps the answer for the visit. Null when it cannot tell.
 */
export function reportFailure(runId: string, wait = 15_000): Promise<ReportFailure | null> {
  if (DEMO_MODE) return Promise.resolve(runId === 'run_demo_failed' ? { code: 'TIMEOUT', refunded: 0 } : null)
  const known = failures.get(runId)
  if (known) return known
  const read = (async () => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), wait)
    const result: { found: ReportFailure | null; started: boolean } = { found: null, started: false }
    try {
      await resumeRun(runId, {
        signal: controller.signal,
        onEvent: (event) => {
          if (event.type === 'run.started') result.started = true
          if (event.type !== 'run.failed') return
          const code = event.data?.code || 'generic'
          // Out of time before it ever started: it waited too long for a slot (backend #156).
          result.found = { code: isQueueTimeout(code, event.data?.error, result.started) ? QUEUE_TIMEOUT : code, refunded: event.data?.credits_refunded }
          controller.abort()
        },
      })
    } catch {
      // Unreadable: the page says it failed without saying why.
    } finally {
      clearTimeout(timer)
    }
    if (!result.found) failures.delete(runId)
    return result.found
  })()
  failures.set(runId, read)
  return read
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
 * Retries a failed report in place (`POST /reports/:id/retry`, 2026-12-09): same id, address and
 * conversation (a new hidden one when its own was deleted); answered at once with the report being
 * written again (`status: generating`). Sending the same `request_id` again, or asking while it is
 * already being written again, returns it without starting another run. Refused with 409
 * `REPORT_NOT_FAILED` when it is not failed (ready, say), 402 `INSUFFICIENT_CREDITS` like a new report
 * (it stays failed). Charged only when delivered. An older backend has no such address (a bare 404):
 * lib/data/new-report.ts `retryFailedReport` then makes a new report and deletes the failed one.
 */
export function retryReport(id: string, requestId: string): Promise<OneOffReport> {
  return apiClient.post<OneOffReport>(`/reports/${segment(id)}/retry`, { request_id: requestId })
}
