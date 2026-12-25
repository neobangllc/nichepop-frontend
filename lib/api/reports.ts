/**
 * The four AI reports: backend docs/agent-reports.md. A report is generated inside a
 * conversation (a run, like a reply) and has the shape of RadarReport; a shared copy is
 * public and trimmed by the server.
 */

import { ApiError, apiRequest } from '../api'
import { demoStartReport } from '../data/agent-demo'
import { DEMO_MODE, demoOr, liveOnly } from '../demo'
import { findReport } from '../data/reports'
import type { Locale } from '../i18n'
import type { RadarReport, ReportKind } from '../types'
import { followStream, withLocale, type SentMessage, type StreamOptions } from './agent'
import { readSession } from '../auth'
import { apiClient, segment } from './client'
import type { GrowthRoadmap } from './growth'

/** GET /agent/platform/reports/:id: one of the reader's reports. */
export interface SavedReport {
  id: string
  kind: ReportKind
  subject: string
  /** Follows the subject: `zh` when it has Chinese in it. */
  language: string
  conversation_id: string
  report: RadarReport
  share_id?: string
  shared_at?: string
  created_at: string
}

/** GET /shared-reports/:shareId: the trimmed report (or full growth_roadmap), and how many items were left out. */
export interface SharedReport {
  kind?: ReportKind | 'growth_roadmap'
  subject?: string
  language?: string
  report: RadarReport | GrowthRoadmap
  hidden?: Record<string, number>
  created_at?: string
}

export interface ReportShare {
  share_id: string
  /** `/r/<share_id>` */
  path: string
}

/** Starts a report; follow its run like a reply (lib/api/agent.ts). Product reports need a domain as the subject. */
export function generateReport(conversationId: string, kind: ReportKind, subject: string, requestId?: string, locale?: Locale): Promise<SentMessage> {
  return liveOnly(() =>
    apiClient.postBare<SentMessage>(`/agent/platform/conversations/${segment(conversationId)}/reports`, { kind, subject, request_id: requestId, ...withLocale(locale) }),
  )
}

/**
 * Starts a report and follows it: tool steps and charges, then `report.completed` with the
 * report, `report.followup` with follow-up questions, and `run.completed`.
 */
export function streamReport(conversationId: string, kind: ReportKind, subject: string, requestId: string, options: StreamOptions, from: { offerMessageId?: string } = {}): Promise<void> {
  if (DEMO_MODE) return demoStartReport(conversationId, kind, subject, options)
  const offer = from.offerMessageId ? { offer_message_id: from.offerMessageId } : {}
  return followStream(
    apiClient.stream(`/agent/platform/conversations/${segment(conversationId)}/reports`, { method: 'POST', data: { kind, subject, request_id: requestId, ...offer, ...withLocale(options.locale) }, signal: options.signal }),
    options,
  )
}

export function getReport(id: string): Promise<SavedReport> {
  return liveOnly(() => apiClient.get<SavedReport>(`/agent/platform/reports/${segment(id)}`))
}

/** Sharing twice returns the same link. Demo reports are shared under their own id. */
export function shareReport(id: string): Promise<ReportShare> {
  return demoOr(
    () => ({ share_id: id, path: `/r/${id}` }),
    async () => {
      const res = await apiClient.post<{ share_id?: string; path?: string }>(`/agent/platform/reports/${segment(id)}/share`)
      const shareId = res.share_id || ''
      return { share_id: shareId, path: res.path || (shareId ? `/r/${shareId}` : '') }
    },
  )
}

export function unshareReport(id: string): Promise<void> {
  return liveOnly(async () => {
    await apiClient.delete(`/agent/platform/reports/${segment(id)}/share`)
  })
}

/** A shared report for /r/[id], read on the server without a session; null when it is not (or no longer) shared. */
export function getSharedReport(shareId: string, locale: Locale): Promise<SharedReport | null> {
  return demoOr<SharedReport | null>(
    () => {
      const report = findReport(shareId, locale)
      return report ? { report } : null
    },
    async () => {
      try {
        return await apiRequest<SharedReport>(`/shared-reports/${segment(shareId)}`)
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) return null
        throw error
      }
    },
  )
}

/**
 * GET /agent/platform/shared-reports/:shareId/full: the whole shared report, for a reader who is
 * signed in with any account. Null without a session (no request is made) and when the API answers
 * 401 or 404 (link unknown or turned off); other failures throw, as does aborting `signal`. Either way
 * the page keeps the trimmed copy.
 */
export function getFullSharedReport(shareId: string, locale: Locale, signal?: AbortSignal): Promise<SharedReport | null> {
  if (!readSession()) return Promise.resolve(null)
  return demoOr<SharedReport | null>(
    () => {
      const report = findReport(shareId, locale)
      return report ? { report } : null
    },
    async () => {
      try {
        return await apiClient.get<SharedReport>(`/agent/platform/shared-reports/${segment(shareId)}/full`, undefined, { signal })
      } catch (error) {
        if (error instanceof ApiError && (error.status === 404 || error.status === 401)) return null
        throw error
      }
    },
  )
}
