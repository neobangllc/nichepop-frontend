/**
 * What one run of a monitor finds: six sections of posts and reviews, each item with its link
 * (backend docs/daily-reports.md). The fields keep the API's snake_case names. Monitors and their
 * runs are in lib/api/report-monitors.ts; the Ask AI reports, another thing, in lib/api/reports.ts.
 */

import { ApiError } from '../api'
import { demoSetItemState } from '../data/daily-reports'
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

/** NOT_FOUND from the reports API. */
export function isNotFound(error: unknown): boolean {
  return (error instanceof ApiError && error.status === 404) || errorCode(error) === 'NOT_FOUND'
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
