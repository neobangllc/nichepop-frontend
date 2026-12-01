/**
 * Monitors (backend #152, docs/report-monitors.md): scheduled reports, each with what it
 * watches, when it runs and where its reports go. A monitor's settings are the report settings
 * of lib/api/daily-reports.ts. Not the lead monitors of lib/api/monitors.ts, which the web app
 * no longer shows.
 */

import { ApiError } from '../api'
import { demoConfig } from '../data/daily-reports'
import { demoOr } from '../demo'
import { apiClient, errorCode, segment } from './client'
import type { ReportSettings, ReportSummary } from './daily-reports'

export type RunStatus = 'ready' | 'failed' | 'no_credits' | 'over_limit'

export interface ReportMonitor {
  id: string
  name: string
  settings: ReportSettings
  paused: boolean
  /** `customer`, or `credits` when a run found the credits used up. */
  paused_reason?: 'customer' | 'credits' | (string & {})
  /** The shortest time between two runs. */
  interval_hours: number
  next_run_at: string
  last_run_at?: string
  last_status?: RunStatus | (string & {})
  last_report: ReportSummary | null
  created_at: string
  updated_at: string
}

export interface MonitorLimits {
  plan?: string
  /** -1: no limit. */
  monitors: number
  used: number
  min_interval_hours: number
  run_credits: number
  /** Absent when runs are not charged. */
  balance?: number
}

export interface MonitorList {
  monitors: ReportMonitor[]
  limits: MonitorLimits
}

/** What the plan or the balance refuses: 403 MONITOR_LIMIT / TOO_FREQUENT, 402 INSUFFICIENT_CREDITS. */
export type LimitCode = 'MONITOR_LIMIT' | 'TOO_FREQUENT' | 'INSUFFICIENT_CREDITS'

export function limitCode(error: unknown): LimitCode | null {
  const code = errorCode(error)
  return code === 'MONITOR_LIMIT' || code === 'TOO_FREQUENT' || code === 'INSUFFICIENT_CREDITS' ? code : null
}

/** The plan limits a 403 carries, when it does. */
export function limitsOf(error: unknown): { plan?: string; monitors?: number; min_interval_hours?: number } | null {
  if (!(error instanceof ApiError)) return null
  const limits = (error.data as { limits?: unknown } | null | undefined)?.limits
  return limits && typeof limits === 'object' ? (limits as { plan?: string; monitors?: number; min_interval_hours?: number }) : null
}

// Demo builds keep their monitors in memory, starting from the demo report config.
let demoMonitors: ReportMonitor[] | null = null

function demoList(): ReportMonitor[] {
  if (!demoMonitors) {
    const config = demoConfig()
    demoMonitors = [
      {
        id: config.id,
        name: config.settings.name || config.settings.brand.name,
        settings: { ...config.settings, channels: config.settings.channels ?? ['email'] },
        paused: Boolean(config.settings.paused),
        interval_hours: 24,
        next_run_at: config.next_run_at ?? new Date().toISOString(),
        last_run_at: config.updated_at,
        last_status: 'ready',
        last_report: null,
        created_at: config.created_at,
        updated_at: config.updated_at,
      },
    ]
  }
  return demoMonitors
}

function demoSave(id: string | null, settings: ReportSettings): ReportMonitor {
  const list = demoList()
  const now = new Date().toISOString()
  const existing = id ? list.find((m) => m.id === id) : undefined
  const monitor: ReportMonitor = {
    ...(existing ?? { id: `rcfg_demo_${list.length + 1}`, paused: false, interval_hours: 24, last_report: null, created_at: now }),
    name: settings.name || settings.brand.name,
    settings: { ...settings, paused: existing?.paused ?? false },
    next_run_at: new Date(Date.now() + 3_600_000).toISOString(),
    updated_at: now,
  }
  demoMonitors = existing ? list.map((m) => (m.id === id ? monitor : m)) : [...list, monitor]
  return monitor
}

function demoPatch(id: string, patch: Partial<ReportMonitor>): ReportMonitor {
  const monitor = { ...demoList().find((m) => m.id === id)!, ...patch }
  demoMonitors = demoList().map((m) => (m.id === id ? monitor : m))
  return monitor
}

/** GET /reports/monitors: the reader's monitors, oldest first, and their plan's limits. */
export function listMonitors(): Promise<MonitorList> {
  return demoOr<MonitorList>(
    () => ({ monitors: demoList(), limits: { plan: 'demo', monitors: 3, used: demoList().length, min_interval_hours: 1, run_credits: 5 } }),
    async () => {
      const data = await apiClient.get<MonitorList>('/reports/monitors')
      return { monitors: data.monitors ?? [], limits: data.limits }
    },
  )
}

/** One monitor; null when the reader has no such monitor. */
export function getMonitor(id: string): Promise<ReportMonitor | null> {
  return demoOr(
    () => demoList().find((m) => m.id === id) ?? null,
    async () => {
      try {
        return await apiClient.get<ReportMonitor>(`/reports/monitors/${segment(id)}`)
      } catch (error) {
        if ((error instanceof ApiError && error.status === 404) || errorCode(error) === 'NOT_FOUND') return null
        throw error
      }
    },
  )
}

/** POST /reports/monitors (201). */
export function createMonitor(settings: ReportSettings): Promise<ReportMonitor> {
  return demoOr(
    () => demoSave(null, settings),
    () => apiClient.post<ReportMonitor>('/reports/monitors', settings),
  )
}

/** PUT /reports/monitors/:id. Paused is kept: pausing and resuming have their own calls. */
export function updateMonitor(id: string, settings: ReportSettings): Promise<ReportMonitor> {
  return demoOr(
    () => demoSave(id, settings),
    () => apiClient.put<ReportMonitor>(`/reports/monitors/${segment(id)}`, settings),
  )
}

export function pauseMonitor(id: string): Promise<ReportMonitor> {
  return demoOr(
    () => demoPatch(id, { paused: true, paused_reason: 'customer' }),
    () => apiClient.post<ReportMonitor>(`/reports/monitors/${segment(id)}/pause`),
  )
}

export function resumeMonitor(id: string): Promise<ReportMonitor> {
  return demoOr(
    () => demoPatch(id, { paused: false, paused_reason: undefined }),
    () => apiClient.post<ReportMonitor>(`/reports/monitors/${segment(id)}/resume`),
  )
}

export function deleteMonitor(id: string): Promise<void> {
  return demoOr(
    () => {
      demoMonitors = demoList().filter((m) => m.id !== id)
    },
    async () => {
      await apiClient.delete(`/reports/monitors/${segment(id)}`)
    },
  )
}
