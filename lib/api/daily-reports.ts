/**
 * Scheduled reports (frontend#23): backend docs/daily-reports.md, "接口". The fields keep the
 * API's snake_case names. Not to be confused with lib/api/reports.ts, the Ask AI reports.
 */

import { ApiError } from '../api'
import { demoConfig, demoGetSuggestion, demoHistory, demoReport, demoSetItemState, demoSuggest, demoToday, saveDemoConfig } from '../data/daily-reports'
import { demoOr } from '../demo'
import { apiClient, errorCode, segment } from './client'

export type ReportPlatform = 'x' | 'reddit' | 'linkedin' | 'hn' | 'bluesky' | 'producthunt'
export const REPORT_PLATFORMS: ReportPlatform[] = ['x', 'reddit', 'linkedin', 'hn', 'bluesky', 'producthunt']
/** Platforms the backend only answers from its fake source for now. */
export const FAKE_ONLY_PLATFORMS: ReportPlatform[] = ['hn', 'bluesky', 'producthunt']

export type ItemState = 'ignored' | 'handled'

/** Fields every item has. `platform` may be one this page does not know yet. */
export interface ReportItemBase {
  id: string
  platform: ReportPlatform | (string & {})
  url: string
  author: string
  title?: string
  excerpt: string
  published_at?: string
  /** Store reviews only: stars. */
  rating?: number
  summary: string
  state?: ItemState
}

export interface SentimentItem extends ReportItemBase {
  sentiment: 'positive' | 'negative' | 'question'
}
export interface CompetitorItem extends ReportItemBase {
  competitor: string
  kind: 'feature' | 'pricing' | 'complaint' | 'review' | 'switching' | 'other'
}
export interface LaunchItem extends ReportItemBase {
  name: string
  kind: 'launch' | 'funding' | 'product_hunt' | 'other'
}
export interface TrendItem extends ReportItemBase {
  topic: string
  angle: string
}
export interface LeadItem extends ReportItemBase {
  reason: string
  reply_draft: string
}
export interface ActionItem {
  title: string
  detail: string
  urls?: string[]
}

export interface Section<T> {
  summary: string
  items: T[]
}

export interface ReportContent {
  sentiment: Section<SentimentItem>
  competitors: Section<CompetitorItem>
  launches: Section<LaunchItem>
  trends: Section<TrendItem>
  leads: Section<LeadItem>
  actions: { summary?: string; items: ActionItem[] }
}

export type SectionKey = keyof ReportContent
export const SECTION_KEYS: SectionKey[] = ['sentiment', 'competitors', 'launches', 'trends', 'leads', 'actions']

export type ReportStatus = 'ready' | 'failed'

export interface DailyReport {
  id: string
  config_id?: string
  date: string
  status: ReportStatus | (string & {})
  demo: boolean
  content: ReportContent
  counts: Partial<Record<SectionKey, number>>
  created_at: string
}

/** GET /reports/today. */
export interface TodayView {
  date: string
  generating: boolean
  next_run_at?: string
  report: DailyReport | null
}

/** A report in the history list. */
export interface ReportSummary {
  id: string
  date: string
  status: DailyReport['status']
  demo: boolean
  counts: Partial<Record<SectionKey, number>>
  created_at: string
}

export interface ReportSettings {
  brand: { name: string; domain?: string; description?: string }
  competitors: { name: string; domain?: string }[]
  keywords: string[]
  platforms: ReportPlatform[]
  post_languages: string[]
  locale: 'zh' | 'en'
  frequency: 'daily' | 'weekly'
  hour: number
  weekday?: number
  timezone: string
  paused?: boolean
}

export interface ReportConfig {
  id: string
  settings: ReportSettings
  next_run_at?: string
  last_report_id?: string
  created_at: string
  updated_at: string
}

export const REPORT_LIMITS = { competitors: [2, 5], keywords: [1, 10], languages: [1, 3], brandName: 80, keyword: 60 } as const

/** NOT_FOUND from the reports API, e.g. no config before the first save. */
export function isNotFound(error: unknown): boolean {
  return (error instanceof ApiError && error.status === 404) || errorCode(error) === 'NOT_FOUND'
}

/** The field a 400 INVALID names, e.g. `competitors[1].name`; "" otherwise. */
export function invalidField(error: unknown): string {
  if (errorCode(error) !== 'INVALID' || !(error instanceof ApiError)) return ''
  const field = (error.data as { field?: unknown } | null | undefined)?.field
  return typeof field === 'string' ? field : ''
}

/** The reader's config; null before the first save (404). */
export function getReportConfig(): Promise<ReportConfig | null> {
  return demoOr(demoConfig, async () => {
    try {
      return await apiClient.get<ReportConfig>('/reports/config')
    } catch (error) {
      if (isNotFound(error)) return null
      throw error
    }
  })
}

/** PUT /reports/config. The first save (201) also queues the first report. */
export function saveReportConfig(settings: ReportSettings): Promise<ReportConfig> {
  return demoOr(
    () => saveDemoConfig(settings),
    () => apiClient.put<ReportConfig>('/reports/config', settings),
  )
}

/** Today's report; null before the first save (the API answers 404 then). */
export function getTodayReport(): Promise<TodayView | null> {
  return demoOr(demoToday, async () => {
    try {
      return await apiClient.get<TodayView>('/reports/today')
    } catch (error) {
      if (isNotFound(error)) return null
      throw error
    }
  })
}

/** One page of the history, newest first; `before` is the last row's `created_at`. */
export function listReports(params: { limit?: number; before?: string } = {}): Promise<ReportSummary[]> {
  return demoOr(
    () => demoHistory(params),
    async () => (await apiClient.get<{ reports: ReportSummary[] | null }>('/reports', { limit: params.limit ?? 30, before: params.before })).reports ?? [],
  )
}

/** One report; null when there is no such report of this reader. */
export function getReport(id: string): Promise<DailyReport | null> {
  return demoOr(
    () => demoReport(id),
    async () => {
      try {
        return await apiClient.get<DailyReport>(`/reports/${segment(id)}`)
      } catch (error) {
        if (isNotFound(error)) return null
        throw error
      }
    },
  )
}

/** Marks a post ignored or handled; "" clears the mark. */
export function setItemState(reportId: string, itemId: string, state: ItemState | ''): Promise<void> {
  return demoOr(
    () => demoSetItemState(itemId, state),
    async () => {
      await apiClient.patch(`/reports/${segment(reportId)}/items/${segment(itemId)}`, { state })
    },
  )
}

/**
 * Settings suggested from the reader's domain (backend #93, docs/daily-reports.md「填域名生成配置」):
 * the fields of ReportSettings the site can tell, plus why each competitor and platform. The
 * schedule stays the reader's. The reasons are only shown; the save ignores them.
 */
export interface SuggestedSettings {
  brand: { name: string; domain?: string; description?: string }
  competitors: { name: string; domain?: string; reason?: string }[]
  keywords: string[]
  platforms: ReportPlatform[]
  platform_reasons?: Partial<Record<ReportPlatform, string>>
  post_languages: string[]
  locale: 'zh' | 'en'
}

export type SuggestionStatus = 'queued' | 'running' | 'ready' | 'failed'

export interface ReportSuggestion {
  id: string
  domain: string
  status: SuggestionStatus | (string & {})
  /** Set when the status is ready. */
  suggestion: SuggestedSettings | null
  /** Read from made-up pages: the backend has no Apify or DataForSEO key. */
  demo: boolean
  /** The domain was read in the last week; this is a copy. */
  reused: boolean
  created_at: string
  finished_at?: string
}

/** A suggestion is done when it is ready or failed. */
export function suggestionDone(s: ReportSuggestion): boolean {
  return s.status === 'ready' || s.status === 'failed'
}

/** 429 TOO_MANY: a fourth new domain in 24 hours. */
export function isTooManySuggestions(error: unknown): boolean {
  return errorCode(error) === 'TOO_MANY'
}

/**
 * POST /reports/config/suggestions. Answers queued (202, then poll getSuggestion) or, for a domain
 * read in the last week, ready at once.
 */
export function requestSuggestion(body: { domain: string; locale: 'zh' | 'en'; post_languages?: string[] }): Promise<ReportSuggestion> {
  return demoOr(
    () => demoSuggest(body.domain, body.locale),
    () => apiClient.post<ReportSuggestion>('/reports/config/suggestions', body),
  )
}

/** GET /reports/config/suggestions/:id, polled until it is done. */
export function getSuggestion(id: string): Promise<ReportSuggestion> {
  return demoOr(
    () => demoGetSuggestion(id),
    () => apiClient.get<ReportSuggestion>(`/reports/config/suggestions/${segment(id)}`),
  )
}
