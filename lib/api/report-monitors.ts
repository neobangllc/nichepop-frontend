/**
 * Monitors: everything that runs on a schedule. A monitor is one sentence saying what to watch,
 * when it runs and where the result goes (email, Feishu). Every time a run is due it leaves one
 * record in the monitor's own history (not in Reports): done, failed (and why), stopped, or skipped
 * (and why), with what was pushed where.
 *
 * The owner's twelve rules (2026-12-10, docs/frontend-api.md section 3) decide how this page reads
 * the backend: a monitor's state, why it is paused, what can be done with it (`actions`) and each
 * run's state are the backend's; this page only shows them. Nothing here guesses a state from
 * another field. Field names and codes are read in this file only (`readMonitor`, `readRun`).
 */

import { ApiError } from '../api'
import { detectSchedule } from '../data/ask-demo-schedule'
import { demoRunReport } from '../data/daily-reports'
import { markDemoCardBuilt } from '../data/demo-offer-cards'
import { DEMO_MODE, demoOr } from '../demo'
import type { Locale } from '../i18n'
import { apiClient, errorCode, segment } from './client'
import { REPORT_PLATFORMS, type DailyReport, type ReportPlatform, type SectionKey } from './daily-reports'

export type MonitorChannel = 'email' | 'feishu'
export const MONITOR_CHANNELS: MonitorChannel[] = ['email', 'feishu']

/** daily and weekly run at `hour`:`minute`; hourly runs every `every_hours`, from midnight. */
export type MonitorFrequency = 'daily' | 'weekly' | 'hourly'
/** The only intervals a monitor runs at (rule 3): divisors of 24, so the hours are the same every day. */
export const EVERY_HOURS = [1, 2, 3, 4, 6, 8, 12] as const

export const MONITOR_LIMITS = { name: 80, question: 1000, targets: 6, target: 80, keywords: 10, keyword: 60 } as const

/** Something a monitor watches: a product, a competitor, a person, a topic. Its site when it has one. */
export interface MonitorTarget {
  name: string
  domain?: string
}

/**
 * What the sentence comes down to, worked out by the AI and confirmed (or changed) by the reader:
 * what to watch (at least one target), what to look out for, and where.
 */
export interface MonitorPlan {
  targets: MonitorTarget[]
  /** What to look out for about them: "pricing", "alternative", "新版本". May be empty. */
  keywords: string[]
  platforms: ReportPlatform[]
}

/** The AI's reading of a sentence: the plan, and the reading in a sentence for the reader to check. */
export interface PlanSuggestion extends MonitorPlan {
  summary: string
  /**
   * Task #46 (the same reading as Ask AI's monitor card), all optional: how often, when the sentence
   * said so (`schedule_asked`: what was asked for, when monitors cannot run at it); `question`: what to
   * ask back (only 「竞品」/「我的产品」, or nothing to watch), with `targets` then empty.
   */
  schedule?: 'hourly' | 'daily' | 'weekly'
  hour?: number
  minute?: number
  weekdays?: number[]
  every?: number
  schedule_asked?: string
  question?: string
}

/** When a monitor runs. */
export interface MonitorSchedule {
  frequency: MonitorFrequency
  /** 0–23, in `timezone`. */
  hour: number
  /** 0–59 (rule 3: down to the minute). */
  minute: number
  /** weekly: 0 = Sunday. */
  weekdays?: number[]
  every_hours?: number
}

/** What the reader sets: the sentence and what it comes down to, the time and the channels. */
export interface MonitorSettings extends MonitorPlan, MonitorSchedule {
  /** Shown in the list; the start of the sentence when empty. */
  name?: string
  /** What to watch, in the reader's words (kept for the runs). */
  question: string
  /**
   * What it watches, without how often (task #54, `settings.description`): the line under its name.
   * Empty: none could be made, and no line is shown. Sent only when the reader changed it.
   */
  description?: string
  /** The language results are written in. */
  locale: Locale
  /** IANA name; a new monitor takes the browser's. */
  timezone: string
  /** [] sends nothing: results stay on the web. Only these are pushed (rule 10). */
  channels: MonitorChannel[]
}

/** Rule 2: a monitor is running on schedule (`active`) or `paused`. */
export type MonitorStatus = 'active' | 'paused'
/** Why it is paused: the reader paused it, or it is beyond what the plan includes (rule 5). */
export type PausedReason = 'user' | 'over_plan'
export type MonitorAction = 'run_now' | 'pause' | 'resume' | 'edit' | 'delete'
const MONITOR_ACTIONS: MonitorAction[] = ['run_now', 'pause', 'resume', 'edit', 'delete']

/** A chosen channel that will not deliver: Feishu not connected, email unsubscribed (rules 10, 12). */
export interface ChannelIssue {
  channel: MonitorChannel | (string & {})
  code: 'NOT_CONNECTED' | 'UNSUBSCRIBED' | (string & {})
}

/**
 * Something the backend changed on its own that the reader should hear about. `SCHEDULE_SLOWED`
 * (rule 5): the plan changed and the monitor now runs at the fastest the plan allows; `from` is how
 * it ran before. Gone once the reader saves the monitor.
 */
export interface MonitorNotice {
  code: 'SCHEDULE_SLOWED' | (string & {})
  from?: Partial<MonitorSchedule>
  at?: string
}

/** Runs skipped in a row for want of credits (rule 8): how many, since when. */
export interface CreditSkip {
  count: number
  since: string
}

/**
 * A run (rules 6, 7): `queued` (waiting its turn, `queue_position`), `generating`, `ready`, `failed`
 * (`failure_code`), `canceled` (stopped), `skipped` (`skip_reason`). The state is the run's own.
 */
export type RunStatus = 'queued' | 'generating' | 'ready' | 'failed' | 'canceled' | 'skipped'
export type RunAction = 'stop' | 'retry'
const RUN_ACTIONS: RunAction[] = ['stop', 'retry']
export type SkipReason = 'NO_CREDITS' | 'PREVIOUS_RUNNING' | 'OVER_PLAN'

/** Where a run's result went (rule 11), one per chosen channel. */
export interface Delivery {
  channel: MonitorChannel | (string & {})
  /** `pending`: still in the push queue. */
  status: 'sent' | 'failed' | 'not_sent' | 'pending' | (string & {})
  /** NO_NEWS, NOT_CONNECTED, UNSUBSCRIBED, SEND_FAILED… */
  reason?: string
}

/** One run of a monitor: when, how it ended, what it found and where it was pushed. */
export interface MonitorRun {
  id: string
  monitor_id: string
  status: RunStatus | (string & {})
  /** `scheduled` (its time came) or `manual` (Run now). */
  kind?: 'scheduled' | 'manual' | (string & {})
  created_at: string
  /** Items found per section; all zero when nothing was new. */
  counts: Partial<Record<SectionKey, number>>
  /** The findings in a line each, most important first. */
  highlights?: string[]
  /** queued: 1 = next to start. */
  queue_position?: number
  failure_code?: string
  skip_reason?: SkipReason | (string & {})
  /** Skipped runs in a row, as one record: how many and from when to when. */
  skipped_count?: number
  skipped_from?: string
  skipped_to?: string
  /** What the reader can do with it; the page shows nothing else. */
  actions: RunAction[]
  deliveries: Delivery[]
}

/** A run with what it found, section by section (`report`, once it is ready). */
export type MonitorRunDetail = MonitorRun & { report?: DailyReport }

export interface ReportMonitor {
  id: string
  name: string
  /** Origin tag when created by a workflow such as Growth (`'growth'`, read from settings.source). */
  source?: string
  /** Optional monitor kind from backend (e.g. `'growth_daily'`). */
  kind?: string
  /** Optional Growth stage code from backend (`settings.stage`, e.g. `'stage_1_launch'`). */
  stage?: string
  settings: MonitorSettings
  status: MonitorStatus
  /** When paused. Another value (older data) is shown as paused without a reason. */
  paused_reason?: PausedReason | (string & {})
  /** What the reader can do with it; the page shows these buttons and no others. */
  actions: MonitorAction[]
  /** Null when the last due run had the credits (or ran since). */
  credit_skip: CreditSkip | null
  channel_issues: ChannelIssue[]
  notices: MonitorNotice[]
  /** Null while paused. */
  next_run_at: string | null
  last_run_at?: string
  /** The latest finished run, null before the first. */
  last_run: MonitorRun | null
  created_at: string
  updated_at: string
  /**
   * Goes up by one each time its settings change, wherever (task #54): a save sends the one it was
   * opened with (`base_settings_version`), and one changed meanwhile is refused (409 MONITOR_CHANGED).
   */
  settings_version?: number
}

export interface MonitorLimits {
  plan?: string
  /** -1: no limit. */
  monitors: number
  /** Active monitors: the ones the reader paused do not count (rule 5). */
  used: number
  /** The plan's fastest schedule. */
  min_interval_hours: number
  run_credits: number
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
  if (code === 'MONITOR_LIMIT' || code === 'TOO_FREQUENT' || code === 'INSUFFICIENT_CREDITS') return code
  // A 402 without a code is the balance all the same.
  return error instanceof ApiError && error.status === 402 ? 'INSUFFICIENT_CREDITS' : null
}

/** The shortest time between two runs, in hours. */
export function intervalHours(s: Pick<MonitorSettings, 'frequency' | 'weekdays' | 'every_hours'>): number {
  if (s.frequency === 'hourly') return s.every_hours && s.every_hours > 0 ? s.every_hours : 24
  if (s.frequency === 'weekly') return (s.weekdays?.length ?? 1) > 1 ? 24 : 168
  return 24
}

/** The name a monitor shows: its own, or the start of its sentence. */
export function monitorName(settings: Pick<MonitorSettings, 'name' | 'question'>): string {
  const name = settings.name?.trim()
  if (name) return name
  const question = settings.question.trim().replace(/\s+/g, ' ')
  return question.length > 24 ? `${question.slice(0, 24)}…` : question
}

const sum = (counts: MonitorRun['counts']) => Object.entries(counts).reduce((n, [key, value]) => (key === 'actions' ? n : n + (value ?? 0)), 0)

/** A run waiting its turn or being written: it is read again until it ends. */
export const isRunning = (run: Pick<MonitorRun, 'status'> | null | undefined) => run?.status === 'queued' || run?.status === 'generating'

/** A run whose result is still being pushed somewhere: read again until the push is done (rule 11). */
export const isPushing = (run: Pick<MonitorRun, 'deliveries'> | null | undefined) => Boolean(run?.deliveries?.some((d) => d.status === 'pending'))

/** A run the page keeps reading: queued, being written, or its result still being pushed. */
export const isSettling = (run: (Pick<MonitorRun, 'status'> & Partial<Pick<MonitorRun, 'deliveries'>>) | null | undefined) => isRunning(run) || isPushing(run as Pick<MonitorRun, 'deliveries'>)

/** What a 402 says it needed and had (`data.need`, `data.balance`), when it says. */
export function creditsShort(error: unknown): { need: number; balance: number } | null {
  if (!(error instanceof ApiError)) return null
  const data = error.data as { need?: unknown; balance?: unknown } | null | undefined
  return typeof data?.need === 'number' && typeof data?.balance === 'number' ? { need: data.need, balance: data.balance } : null
}

/** Whether the monitor offers this action (the backend decides; rule 2). */
export const can = (monitor: Pick<ReportMonitor, 'actions'>, action: MonitorAction) => monitor.actions.includes(action)
export const canRun = (run: Pick<MonitorRun, 'actions'>, action: RunAction) => run.actions.includes(action)

/** How often a page reads a run again while it is running. */
export const RUN_POLL_MS = 10_000

/** After this many reads in a row fail while waiting for a run, the page says so and offers to try again. */
export const POLL_MISS_LIMIT = 5

/**
 * What one read of a page waiting for runs came to: `running` (still going), `done` (one finished
 * and the page has read everything again), or `missed` (a read failed; what is shown stays and the
 * next read tries again). `stale`: a run finished but reading the page again failed, so the next
 * read only does that.
 */
export type PollOutcome = { outcome: 'running' | 'done' | 'missed'; stale: boolean }

/**
 * One read while runs are going: reads each running run (`GET /reports/:id`); when one has
 * finished (or is gone), reads the page again with `refresh`. A failed read never throws.
 */
export async function checkRuns(
  ids: string[],
  read: (id: string) => Promise<Pick<MonitorRun, 'status'> | null>,
  refresh: () => Promise<boolean>,
  stale = false,
  going: (run: Pick<MonitorRun, 'status'> | null) => boolean = isRunning,
): Promise<PollOutcome> {
  let finished = stale
  if (!stale) {
    const now = await Promise.all(ids.map((id) => read(id).then((run) => ({ run }), () => null)))
    if (ids.length > 0 && now.every((r) => r === null)) return { outcome: 'missed', stale: false }
    finished = now.some((r) => r !== null && !going(r.run))
  }
  if (!finished) return { outcome: 'running', stale: false }
  return (await refresh()) ? { outcome: 'done', stale: false } : { outcome: 'missed', stale: true }
}

/** Failed reads in a row: a read that worked starts the count again. */
export const countMisses = (misses: number, outcome: PollOutcome['outcome']) => (outcome === 'missed' ? misses + 1 : 0)

/** A run that ended well and found nothing new. */
export const foundNothing = (run: Pick<MonitorRun, 'status' | 'counts'>) => run.status === 'ready' && sum(run.counts) === 0

/* ---------- Reading the backend ---------- */

const str = (value: unknown) => (typeof value === 'string' && value ? value : undefined)
const posInt = (value: unknown) => (typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined)
const intIn = (value: unknown, min: number, max: number) => (typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : undefined)
const listOf = <T extends string>(value: unknown, known: readonly T[]): T[] => (Array.isArray(value) ? [...new Set(value.filter((v): v is T => known.includes(v as T)))] : [])

/** Older runs' states, before the run kept its own: credits and plan refusals were states of their own. */
const OLD_SKIPS: Record<string, SkipReason> = { no_credits: 'NO_CREDITS', over_limit: 'OVER_PLAN' }

/** A run as the backend sends it (history rows, `GET /reports/:id`, Run now, stop and retry). */
export function readRun(raw: unknown, monitorId: string): MonitorRun {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const oldSkip = typeof r.status === 'string' ? OLD_SKIPS[r.status] : undefined
  const status = oldSkip ? 'skipped' : str(r.status) ?? 'failed'
  const deliveries = (Array.isArray(r.deliveries) ? r.deliveries : []).flatMap((d): Delivery[] => {
    if (!d || typeof d !== 'object') return []
    const row = d as Record<string, unknown>
    const channel = str(row.channel)
    const state = str(row.status)
    return channel && state ? [{ channel, status: state, ...(str(row.reason) ? { reason: str(row.reason) } : {}) }] : []
  })
  const run: MonitorRun = {
    id: String(r.id ?? ''),
    monitor_id: str(r.monitor_id) ?? str(r.config_id) ?? monitorId,
    status,
    created_at: str(r.created_at) ?? '',
    counts: r.counts && typeof r.counts === 'object' ? (r.counts as MonitorRun['counts']) : {},
    actions: listOf(r.actions, RUN_ACTIONS),
    deliveries,
  }
  if (str(r.kind) && r.kind !== 'daily') run.kind = str(r.kind)
  if (Array.isArray(r.highlights)) run.highlights = r.highlights.filter((h): h is string => typeof h === 'string')
  if (status === 'queued' && posInt(r.queue_position)) run.queue_position = posInt(r.queue_position)
  if (status === 'failed' && str(r.failure_code)) run.failure_code = str(r.failure_code)
  if (status === 'skipped') {
    const reason = str(r.skip_reason) ?? oldSkip
    if (reason) run.skip_reason = reason
    if (posInt(r.skipped_count)) run.skipped_count = posInt(r.skipped_count)
    if (str(r.skipped_from)) run.skipped_from = str(r.skipped_from)
    if (str(r.skipped_to)) run.skipped_to = str(r.skipped_to)
  }
  return run
}

/** The backend's monitor: its settings carry more than this page sets, and older ones name things differently. */
type ApiMonitor = Record<string, unknown> & {
  id: string
  name?: string
  settings?: Record<string, unknown> & { brand?: MonitorTarget | null; competitors?: MonitorTarget[] | null; targets?: MonitorTarget[] | null }
}

/** Older monitors' pause reasons (before rule 2): the reader's is `user`; any other is shown without a reason. */
const OLD_REASONS: Record<string, PausedReason> = { customer: 'user' }

function readSchedule(raw: Record<string, unknown>): MonitorSchedule {
  const frequency = raw.frequency === 'weekly' || raw.frequency === 'hourly' ? raw.frequency : 'daily'
  const weekdays = Array.isArray(raw.weekdays) ? [...new Set(raw.weekdays.filter((d): d is number => intIn(d, 0, 6) !== undefined))].sort((a, b) => a - b) : undefined
  return {
    frequency,
    hour: intIn(raw.hour, 0, 23) ?? 9,
    minute: intIn(raw.minute, 0, 59) ?? 0,
    weekdays: weekdays?.length ? weekdays : undefined,
    every_hours: posInt(raw.every_hours),
  }
}

/** A monitor as the backend sends it (`GET /reports/monitors`, `GET /reports/monitors/:id`, and every change). */
export function readMonitor(row: ApiMonitor): ReportMonitor {
  const s = row.settings ?? {}
  const schedule = row.schedule && typeof row.schedule === 'object' ? (row.schedule as Record<string, unknown>) : {}
  const targets = (s.targets?.length ? s.targets : [s.brand, ...(s.competitors ?? [])]).filter((t): t is MonitorTarget => Boolean(t?.name?.trim())).map((t) => ({ name: t.name, domain: t.domain || undefined }))
  const settings: MonitorSettings = {
    name: str(s.name) ?? '',
    question: str(s.question) ?? '',
    targets,
    keywords: Array.isArray(s.keywords) ? s.keywords.filter((k): k is string => typeof k === 'string') : [],
    platforms: listOf(s.platforms, REPORT_PLATFORMS),
    locale: s.locale === 'zh' ? 'zh' : 'en',
    // The monitor's `schedule` object has the same fields; `settings` wins where both have one.
    ...readSchedule({ ...schedule, ...Object.fromEntries(Object.entries(s).filter(([, v]) => v !== null && v !== undefined)) }),
    timezone: str(s.timezone) ?? str(schedule.timezone) ?? 'UTC',
    // A monitor saved before channels were chosen has none: it keeps going by email (docs, section 3).
    channels: Array.isArray(s.channels) ? listOf(s.channels, MONITOR_CHANNELS) : ['email'],
    ...(typeof s.description === 'string' ? { description: s.description.trim() } : {}),
  }
  const paused = row.status === 'paused' || (row.status === undefined && (row.paused === true || s.paused === true))
  const rawReason = str(row.paused_reason)
  const reason = rawReason ? OLD_REASONS[rawReason] ?? rawReason : undefined
  const skip = row.credit_skip && typeof row.credit_skip === 'object' ? (row.credit_skip as Record<string, unknown>) : null
  const issues = (Array.isArray(row.channel_issues) ? row.channel_issues : []).flatMap((i): ChannelIssue[] => {
    const issue = i && typeof i === 'object' ? (i as Record<string, unknown>) : {}
    return str(issue.channel) && str(issue.code) ? [{ channel: str(issue.channel)!, code: str(issue.code)! }] : []
  })
  const notices = (Array.isArray(row.notices) ? row.notices : []).flatMap((n): MonitorNotice[] => {
    const notice = n && typeof n === 'object' ? (n as Record<string, unknown>) : {}
    if (!str(notice.code)) return []
    const from = notice.from && typeof notice.from === 'object' ? readSchedule(notice.from as Record<string, unknown>) : undefined
    return [{ code: str(notice.code)!, ...(from ? { from } : {}), ...(str(notice.at) ? { at: str(notice.at) } : {}) }]
  })
  const last = row.last_run ?? row.last_report
  const source = str(row.source) ?? str(s.source)
  const kind = str(row.kind) ?? str(s.kind)
  const stage = str(row.stage) ?? str(s.stage)
  return {
    id: row.id,
    name: str(row.name) ?? monitorName(settings),
    ...(source ? { source } : {}),
    ...(kind ? { kind } : {}),
    ...(stage ? { stage } : {}),
    settings,
    status: paused ? 'paused' : 'active',
    ...(paused && reason ? { paused_reason: reason } : {}),
    actions: listOf(row.actions, MONITOR_ACTIONS),
    credit_skip: skip && posInt(skip.count) ? { count: posInt(skip.count)!, since: str(skip.since) ?? '' } : null,
    channel_issues: issues,
    notices,
    next_run_at: paused ? null : str(row.next_run_at) ?? null,
    ...(str(row.last_run_at) ? { last_run_at: str(row.last_run_at) } : {}),
    last_run: last && typeof last === 'object' ? readRun(last, row.id) : null,
    created_at: str(row.created_at) ?? '',
    updated_at: str(row.updated_at) ?? '',
    ...(typeof row.settings_version === 'number' && Number.isInteger(row.settings_version) ? { settings_version: row.settings_version } : {}),
  }
}

/** The issue a chosen channel has, if any. */
export const issueOf = (monitor: Pick<ReportMonitor, 'channel_issues'>, channel: string) => monitor.channel_issues.find((i) => i.channel === channel)

/** True when this monitor was created by the Growth 90-day daily task flow. */
export function isGrowthMonitor(monitor: Pick<ReportMonitor, 'source' | 'kind'>): boolean {
  const source = (monitor.source ?? '').toLowerCase()
  const kind = (monitor.kind ?? '').toLowerCase()
  return source === 'growth' || kind === 'growth' || kind === 'growth_daily'
}

/* ---------- Demo ---------- */

const HOUR = 3_600_000
const ago = (hours: number) => new Date(Date.now() - hours * HOUR).toISOString()

/** The next whole hour that is one of `hours` (UTC; close enough for a demo). */
function demoNextRun(hours: number[]): string {
  const next = new Date()
  next.setUTCMinutes(0, 0, 0)
  do next.setTime(next.getTime() + HOUR)
  while (!hours.includes(next.getUTCHours()))
  return next.toISOString()
}

/** One demo run: how long ago, and how it went. */
type DemoSpec =
  | { hours: number; found: 'full' | 'leads' | 'empty'; failedPush?: MonitorChannel }
  | { hours: number; failed: string }
  | { hours: number; canceled: true }
  | { hours: number; skipped: SkipReason; count?: number; spanHours?: number }

/** Each demo monitor's runs, newest first: every state a run can end in shows somewhere. */
const DEMO_RUNS: Record<string, DemoSpec[]> = {
  rmon_demo_1: [
    { hours: 3, found: 'full' },
    { hours: 27, found: 'leads', failedPush: 'feishu' },
    { hours: 51, found: 'empty' },
    { hours: 75, skipped: 'PREVIOUS_RUNNING' },
    { hours: 99, failed: 'TIMEOUT' },
    { hours: 123, canceled: true },
    { hours: 147, found: 'full' },
  ],
  rmon_demo_2: [
    { hours: 2, skipped: 'NO_CREDITS', count: 3, spanHours: 12 },
    { hours: 20, found: 'empty' },
    { hours: 26, found: 'leads' },
    { hours: 32, found: 'empty' },
    { hours: 38, found: 'empty' },
    { hours: 44, found: 'full' },
  ],
  rmon_demo_3: [
    { hours: 26, skipped: 'OVER_PLAN' },
    { hours: 194, found: 'leads' },
    { hours: 362, found: 'full' },
  ],
}

/** How long a demo run started by hand waits its turn, and when its result is there. */
export const DEMO_QUEUE_MS = 4_000
export const DEMO_RUN_MS = 15_000

type DemoManual = { id: string; startedAt: number; canceled: boolean; variant: 'leads' | 'empty' }
// Runs the reader started by hand in this visit, newest first.
const demoManualRuns = new Map<string, DemoManual[]>()
const demoReports = new Map<string, DailyReport>()

function demoReport(id: string, monitorId: string, hours: number, variant: 'full' | 'leads' | 'empty' | 'failed'): DailyReport {
  let report = demoReports.get(id)
  if (!report) {
    report = demoRunReport(id, monitorId, hours, variant)
    demoReports.set(id, report)
  }
  return report
}

/** A run's findings in a line each: what to do first, then what each section says. */
function highlightsOf(report: DailyReport): string[] {
  const c = report.content
  return [...c.actions.items.map((a) => a.title), c.leads.summary, c.competitors.summary, c.sentiment.summary, c.trends.summary, c.launches.summary].filter(Boolean).slice(0, 3)
}

/** Where a demo run's result went: each chosen channel, unless it has an issue or nothing was new. */
function demoDeliveries(monitor: ReportMonitor | undefined, nothingNew: boolean, failedPush?: MonitorChannel): Delivery[] {
  return (monitor?.settings.channels ?? []).map((channel) => {
    const issue = monitor ? issueOf(monitor, channel) : undefined
    if (nothingNew) return { channel, status: 'not_sent', reason: 'NO_NEWS' }
    if (issue) return { channel, status: 'not_sent', reason: issue.code }
    if (channel === failedPush) return { channel, status: 'failed', reason: 'SEND_FAILED' }
    return { channel, status: 'sent' }
  })
}

function demoScheduled(monitorId: string): MonitorRunDetail[] {
  const monitor = demoMonitors?.find((m) => m.id === monitorId)
  return (DEMO_RUNS[monitorId] ?? []).map((spec, i): MonitorRunDetail => {
    const id = `${monitorId}_run_${i}`
    const base = { id, monitor_id: monitorId, kind: 'scheduled', created_at: ago(spec.hours), counts: {}, actions: [] as RunAction[], deliveries: [] as Delivery[] }
    if ('found' in spec) {
      const report = demoReport(id, monitorId, spec.hours, spec.found)
      const run = { ...base, status: 'ready', counts: report.counts, highlights: highlightsOf(report) }
      return { ...run, deliveries: demoDeliveries(monitor, foundNothing(run), spec.failedPush), report }
    }
    if ('failed' in spec) return { ...base, status: 'failed', failure_code: spec.failed, actions: ['retry'] }
    if ('canceled' in spec) return { ...base, status: 'canceled', actions: ['retry'] }
    const merged = spec.count && spec.count > 1 ? { skipped_count: spec.count, skipped_from: ago(spec.hours + (spec.spanHours ?? 0)), skipped_to: ago(spec.hours) } : {}
    return { ...base, status: 'skipped', skip_reason: spec.skipped, ...merged }
  })
}

/** A run started by hand as it is now: waiting its turn, then being written, then done (or stopped). */
function demoManual(monitorId: string, entry: DemoManual): MonitorRunDetail {
  const base = { id: entry.id, monitor_id: monitorId, kind: 'manual', created_at: new Date(entry.startedAt).toISOString(), counts: {}, deliveries: [] as Delivery[] }
  if (entry.canceled) return { ...base, status: 'canceled', actions: ['retry'] }
  const age = Date.now() - entry.startedAt
  if (age < DEMO_QUEUE_MS) return { ...base, status: 'queued', queue_position: 1, actions: ['stop'] }
  if (age < DEMO_RUN_MS) return { ...base, status: 'generating', actions: ['stop'] }
  const report = { ...demoReport(entry.id, monitorId, 0, entry.variant), created_at: base.created_at }
  const run = { ...base, status: 'ready', counts: report.counts, highlights: highlightsOf(report), actions: [] as RunAction[] }
  // A paused monitor run by hand is pushed too (rule 11).
  return { ...run, deliveries: demoDeliveries(demoMonitors?.find((m) => m.id === monitorId), foundNothing(run)), report }
}

function demoRunsOf(monitorId: string): MonitorRunDetail[] {
  return [...(demoManualRuns.get(monitorId) ?? []).map((entry) => demoManual(monitorId, entry)), ...demoScheduled(monitorId)]
}

function withoutReport(detail: MonitorRunDetail): MonitorRun {
  const run = { ...detail }
  delete run.report
  return run
}

const demoActions = (status: MonitorStatus): MonitorAction[] => (status === 'paused' ? ['run_now', 'resume', 'edit', 'delete'] : ['run_now', 'pause', 'edit', 'delete'])

/** The monitor with its latest finished run, as the backend answers `last_run`: one still going is not it. */
function demoFresh(monitor: ReportMonitor): ReportMonitor {
  const latest = demoRunsOf(monitor.id).find((run) => run.status === 'ready' || run.status === 'failed')
  return { ...monitor, actions: demoActions(monitor.status), last_run: latest ? withoutReport(latest) : null, last_run_at: latest?.created_at }
}

// Demo builds keep their monitors in memory, in the shape the API answers.
let demoMonitors: ReportMonitor[] | null = null

function demoList(locale: Locale): ReportMonitor[] {
  if (!demoMonitors) {
    const zh = locale === 'zh'
    const base = { locale, timezone: 'Asia/Shanghai', hour: 9, minute: 0, platforms: ['x', 'reddit', 'linkedin'] as ReportPlatform[] }
    const make = (id: string, settings: MonitorSettings, rest: Partial<ReportMonitor>): ReportMonitor => ({
      id,
      name: monitorName(settings),
      settings,
      status: 'active',
      actions: [],
      credit_skip: null,
      channel_issues: [],
      notices: [],
      next_run_at: null,
      last_run: null,
      created_at: ago(20 * 24),
      updated_at: ago(2 * 24),
      ...rest,
    })
    demoMonitors = [
      make(
        'rmon_demo_1',
        {
          ...base,
          name: 'PagePulse',
          minute: 30,
          question: zh ? '每天看看海外有谁在讨论 PagePulse，有没有人在找这类监控工具，竞品有什么新动作' : 'Every day, who is talking about PagePulse, who is looking for a tool like it, and what its competitors are up to',
          description: zh ? '看看海外有谁在讨论 PagePulse，有没有人在找这类监控工具，竞品有什么新动作' : 'Who is talking about PagePulse, who is looking for a tool like it, and what its competitors are up to',
          targets: [{ name: 'PagePulse', domain: 'pagepulse.dev' }, { name: 'Pingward', domain: 'pingward.com' }, { name: 'StatusCake', domain: 'statuscake.com' }],
          keywords: zh ? ['找替代品', '求推荐'] : ['alternative', 'recommendation'],
          frequency: 'daily',
          channels: ['email', 'feishu'],
        },
        { next_run_at: demoNextRun([1]), created_at: ago(30 * 24) },
      ),
      make(
        'rmon_demo_2',
        {
          ...base,
          name: zh ? '竞品调价和新版本' : 'Competitor pricing and releases',
          question: zh ? 'Pingward 和 StatusCake 有没有调价或发新版本，有的话提醒我' : 'Tell me when Pingward or StatusCake change their pricing or ship a new version',
          description: zh ? 'Pingward 和 StatusCake 有没有调价或发新版本' : 'Whether Pingward or StatusCake change their pricing or ship a new version',
          targets: [{ name: 'Pingward', domain: 'pingward.com' }, { name: 'StatusCake', domain: 'statuscake.com' }],
          keywords: zh ? ['调价', '新版本'] : ['pricing', 'release'],
          platforms: ['x', 'reddit'],
          frequency: 'hourly',
          every_hours: 6,
          channels: ['feishu'],
        },
        {
          next_run_at: demoNextRun([0, 6, 12, 18]),
          credit_skip: { count: 3, since: ago(14) },
          channel_issues: [{ channel: 'feishu', code: 'NOT_CONNECTED' }],
          notices: [{ code: 'SCHEDULE_SLOWED', from: { frequency: 'hourly', hour: 9, minute: 0, every_hours: 2 }, at: ago(48) }],
        },
      ),
      make(
        'rmon_demo_3',
        {
          ...base,
          name: zh ? 'AI agent 可观测性周报' : 'AI agent observability, weekly',
          question: zh ? '每周一总结 AI agent 可观测性这个方向的新产品和讨论' : 'Every Monday, sum up the new products and discussions around AI agent observability',
          description: zh ? '总结 AI agent 可观测性这个方向的新产品和讨论' : 'New products and discussions around AI agent observability',
          targets: [{ name: zh ? 'AI agent 可观测性' : 'AI agent observability' }],
          keywords: zh ? ['新产品', '融资'] : ['new product', 'funding'],
          platforms: ['x', 'linkedin', 'hn'],
          frequency: 'weekly',
          weekdays: [1],
          hour: 10,
          channels: ['email'],
        },
        { status: 'paused', paused_reason: 'over_plan', channel_issues: [{ channel: 'email', code: 'UNSUBSCRIBED' }], created_at: ago(10 * 24) },
      ),
    ]
  }
  return demoMonitors
}

function demoSave(id: string | null, settings: MonitorSettings, locale: Locale): ReportMonitor {
  const list = demoList(locale)
  const now = new Date().toISOString()
  const existing = id ? list.find((m) => m.id === id) : undefined
  const fresh: ReportMonitor = { id: `rmon_demo_new_${list.length + 1}`, name: '', settings, status: 'active', actions: [], credit_skip: null, channel_issues: [], notices: [], next_run_at: null, last_run: null, created_at: now, updated_at: now }
  const kept = existing ?? fresh
  const monitor: ReportMonitor = {
    ...kept,
    name: monitorName(settings),
    settings,
    // Saving clears what the plan change said; a channel issue stays with the channel.
    notices: [],
    channel_issues: kept.channel_issues.filter((issue) => settings.channels.includes(issue.channel as MonitorChannel)),
    next_run_at: kept.status === 'paused' ? null : new Date(Date.now() + HOUR).toISOString(),
    updated_at: now,
  }
  demoMonitors = existing ? list.map((m) => (m.id === id ? monitor : m)) : [...list, monitor]
  return demoFresh(monitor)
}

function demoPatch(id: string, patch: Partial<ReportMonitor>, locale: Locale): ReportMonitor {
  const monitor = { ...demoList(locale).find((m) => m.id === id)!, ...patch }
  demoMonitors = demoList(locale).map((m) => (m.id === id ? monitor : m))
  return demoFresh(monitor)
}

function demoFind(monitorId: string, runId: string): DemoManual | undefined {
  return demoManualRuns.get(monitorId)?.find((entry) => entry.id === runId)
}

/** A refusal shaped as the backend's: `{ code }` in the data. */
function demoRefuse(status: number, code: string): never {
  throw new ApiError(code, status, status, { code })
}

/* ---------- Reading the sentence ---------- */

const PLATFORM_WORDS: [RegExp, ReportPlatform][] = [
  [/\b(x|twitter)\b|推特/i, 'x'],
  [/reddit/i, 'reddit'],
  [/linkedin|领英/i, 'linkedin'],
  [/hacker ?news|\bhn\b/i, 'hn'],
  [/bluesky/i, 'bluesky'],
  [/product ?hunt/i, 'producthunt'],
]
const DOMAIN = /\b([a-z0-9][a-z0-9-]*)\.(com|io|dev|app|ai|net|org|co)\b/gi
/** Capitalised Latin words that are not names: sentence openers and the platforms. */
const NOT_NAMES = /^(I|AI|Tell|Who|What|When|Every|New|Is|Are|The|A|An|And|Or|On|In|X|Twitter|Reddit|LinkedIn|Hacker|News|HN|Bluesky|Product|Hunt|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|Feishu|Email)$/

/**
 * Demo stand-in for the AI reading a sentence: domains and capitalised names are the targets, a
 * sentence that names nobody is about a topic (the topic is the target), and platforms named in
 * the sentence are the ones watched.
 */
export function demoPlan(question: string, locale: Locale): PlanSuggestion {
  const zh = locale === 'zh'
  const text = question.trim()
  // Task #46: only 「竞品」/「我的产品」, no one named: asked back, as the backend does.
  if (/^(帮我)?(盯|看)?(一下|一盯|着)?(我的|我们的)?(竞品|产品)$|^(watch )?(my )?(competitors|product)$/i.test(text.replace(/[。.!！\s]+$/u, ''))) {
    return { targets: [], keywords: [], platforms: [], summary: '', question: zh ? '想盯哪个产品的竞品？告诉我产品名或网址，比如 notion.com。' : 'Whose competitors should I watch? Tell me a product name or website, e.g. notion.com.' }
  }
  const domains = [...text.matchAll(DOMAIN)].map((m) => ({ name: m[1].charAt(0).toUpperCase() + m[1].slice(1), domain: m[0].toLowerCase() }))
  const withoutDomains = text.replace(DOMAIN, ' ')
  const names = [...withoutDomains.matchAll(/[A-Z][A-Za-z0-9]+(?:\s[A-Z][A-Za-z0-9]+)?/g)].map((m) => m[0]).filter((name) => !name.split(' ').some((word) => NOT_NAMES.test(word)))
  const seen = new Set<string>()
  const subjects = [...domains, ...names.map((name) => ({ name, domain: undefined as string | undefined }))].filter((entry) => {
    const key = entry.name.toLowerCase()
    return seen.has(key) ? false : (seen.add(key), true)
  })
  const named = PLATFORM_WORDS.filter(([word]) => word.test(text)).map(([, platform]) => platform)
  const platforms: ReportPlatform[] = named.length > 0 ? named : ['x', 'reddit', 'linkedin']
  // What the sentence wants to hear about, when it says so.
  const WATCH: [RegExp, string, string][] = [
    [/调价|涨价|降价|pricing|price/i, '调价', 'pricing'],
    [/新版本|发布|上线|release|ship|launch/i, '新版本', 'release'],
    [/替代|alternative/i, '找替代品', 'alternative'],
    [/推荐|recommend/i, '求推荐', 'recommendation'],
    [/吐槽|抱怨|差评|complain/i, '吐槽', 'complaint'],
    [/新产品|new products?/i, '新产品', 'new product'],
  ]
  const keywords = WATCH.filter(([word]) => word.test(text)).map(([, zhWord, enWord]) => (zh ? zhWord : enWord))
  // A sentence that names nobody is about a topic: the topic is the target.
  const topic = withoutDomains
    .replace(/^(每天|每周[一二三四五六日天]?|每隔?\s*\d+\s*小时|every (day|week|monday|\d+ hours?)|tell me (when|about)|告诉我|提醒我)[，,:：\s]*/i, '')
    .replace(/^(总结|看看|关注|盯着?|new products and discussions (around|about|on)|what is new (in|about))\s*/i, '')
    .replace(/(这个)?(方向|赛道|领域|话题)?(的|上)?(新产品|讨论|动态|情况|进展)(和(新产品|讨论|动态))?$/u, '')
    .replace(/(这个)?(方向|赛道|领域)$/u, '')
    .replace(/[。.!！?？]+$/u, '')
    .trim()
  const targets: MonitorTarget[] = (subjects.length > 0 ? subjects : topic ? [{ name: topic.slice(0, MONITOR_LIMITS.target) }] : []).slice(0, MONITOR_LIMITS.targets)
  const list = (items: string[]) => items.join(zh ? '、' : ', ')
  const where = list(platforms.map((p) => ({ x: 'X', reddit: 'Reddit', linkedin: 'LinkedIn', hn: 'Hacker News', bluesky: 'Bluesky', producthunt: 'Product Hunt' })[p]))
  const who = list(targets.map((t) => t.name))
  const what = keywords.length ? list(keywords) : zh ? '相关的新讨论' : 'new discussions about it'
  const summary = zh ? `我理解你想盯 ${who}，特别留意：${what}。我会在 ${where} 上找。有不对的地方直接在下面改。` : `You want to watch ${who}, looking out for: ${what}. I will look on ${where}. Change anything below that is off.`
  return { targets, keywords, platforms, summary, ...demoPlanSchedule(text, zh) }
}

/** Demo builds (task #46): how often, when the sentence says so; an interval monitors cannot run at becomes the nearest one. */
function demoPlanSchedule(text: string, zh: boolean): Partial<PlanSuggestion> {
  const when = detectSchedule(zh ? `${text}提醒我` : `remind me ${text}`)
  if (!when?.schedule) return {}
  const out: Partial<PlanSuggestion> = { schedule: when.schedule }
  if (when.hour !== undefined) Object.assign(out, { hour: when.hour, minute: when.minute ?? 0 })
  if (when.weekdays) out.weekdays = when.weekdays
  if (when.schedule === 'hourly' && when.every) {
    const every = EVERY_HOURS.reduce((best, n) => (Math.abs(n - when.every!) < Math.abs(best - when.every!) || (Math.abs(n - when.every!) === Math.abs(best - when.every!) && n > best) ? n : best), 1)
    out.every = every
    if (every !== when.every) out.schedule_asked = zh ? `每 ${when.every} 小时` : `every ${when.every} hours`
  }
  return out
}

/**
 * Reads the sentence into a plan for the reader to confirm. The demo answers after a moment;
 * the API call is `POST /reports/monitors/plan`, which the backend does not have yet.
 */
export function planMonitor(question: string, locale: Locale): Promise<PlanSuggestion> {
  if (DEMO_MODE) return new Promise((resolve) => setTimeout(() => resolve(demoPlan(question, locale)), 900))
  return apiClient.post<PlanSuggestion>('/reports/monitors/plan', { question, locale })
}

/* ---------- Calls ---------- */

/** GET /reports/monitors: the reader's monitors, oldest first, and their plan's limits. */
export function listMonitors(locale: Locale = 'en'): Promise<MonitorList> {
  return demoOr<MonitorList>(
    () => {
      const monitors = demoList(locale).map(demoFresh)
      return { monitors, limits: { plan: 'growth', monitors: 10, used: monitors.filter((m) => m.status === 'active').length, min_interval_hours: 6, run_credits: 5, balance: 480 } }
    },
    async () => {
      const data = await apiClient.get<{ monitors: ApiMonitor[] | null; limits: MonitorLimits }>('/reports/monitors')
      return { monitors: (data.monitors ?? []).map(readMonitor), limits: data.limits }
    },
  )
}

const notFound = (error: unknown) => (error instanceof ApiError && error.status === 404) || errorCode(error) === 'NOT_FOUND'

/** One monitor; null when the reader has no such monitor (or it was deleted). */
export function getMonitor(id: string, locale: Locale = 'en'): Promise<ReportMonitor | null> {
  return demoOr(
    () => {
      const monitor = demoList(locale).find((m) => m.id === id)
      return monitor ? demoFresh(monitor) : null
    },
    async () => {
      try {
        return readMonitor(await apiClient.get<ApiMonitor>(`/reports/monitors/${segment(id)}`))
      } catch (error) {
        if (notFound(error)) return null
        throw error
      }
    },
  )
}

/** What is sent on a save: the settings, with the targets also as the older backend's `brand` and `competitors`. */
export function toApi(settings: MonitorSettings) {
  // The description is the backend's own (task #54): made again from the sentence when that changes, never sent back.
  const rest: Omit<MonitorSettings, 'description'> & { description?: string } = { ...settings }
  delete rest.description
  const [first, ...others] = settings.targets
  return { ...rest, brand: first ?? { name: '' }, competitors: others }
}

/**
 * POST /reports/monitors (201). It first runs at its next time. `offerMessageId`: the Ask AI card
 * (monitor_offer message) it was made from, so the card shows this monitor from then on (rule 1).
 */
export function createMonitor(settings: MonitorSettings, from: { offerMessageId?: string } = {}): Promise<ReportMonitor> {
  return demoOr(
    () => {
      if (from.offerMessageId) markDemoCardBuilt(from.offerMessageId)
      return demoSave(null, settings, settings.locale)
    },
    async () => readMonitor(await apiClient.post<ApiMonitor>('/reports/monitors', { ...toApi(settings), ...(from.offerMessageId ? { offer_message_id: from.offerMessageId } : {}) })),
  )
}

/**
 * The monitor was changed elsewhere since the form opened (409 MONITOR_CHANGED, task #54): nothing was
 * saved; `latest` is the monitor as it is now (null when the answer did not bring it).
 */
export class MonitorChanged extends Error {
  constructor(readonly latest: ReportMonitor | null) {
    super('MONITOR_CHANGED')
    this.name = 'MonitorChanged'
  }
}

/**
 * PUT /reports/monitors/:id. Pausing and resuming have their own calls. `baseVersion`: the monitor's
 * `settings_version` when the form opened; a change made since elsewhere (Ask AI, another tab) is not
 * written over: MonitorChanged comes back with the monitor as it is now.
 */
export function updateMonitor(id: string, settings: MonitorSettings, baseVersion?: number): Promise<ReportMonitor> {
  return demoOr(
    () => demoSave(id, settings, settings.locale),
    async () => {
      try {
        return readMonitor(await apiClient.put<ApiMonitor>(`/reports/monitors/${segment(id)}`, { ...toApi(settings), ...(baseVersion !== undefined ? { base_settings_version: baseVersion } : {}) }))
      } catch (error) {
        if (errorCode(error) !== 'MONITOR_CHANGED') throw error
        const raw = error instanceof ApiError && error.data && typeof error.data === 'object' ? (error.data as { monitor?: unknown }).monitor : undefined
        throw new MonitorChanged(raw && typeof raw === 'object' && typeof (raw as ApiMonitor).id === 'string' ? readMonitor(raw as ApiMonitor) : null)
      }
    },
  )
}

export function pauseMonitor(id: string, locale: Locale = 'en'): Promise<ReportMonitor> {
  return demoOr(
    () => demoPatch(id, { status: 'paused', paused_reason: 'user', next_run_at: null }, locale),
    async () => readMonitor(await apiClient.post<ApiMonitor>(`/reports/monitors/${segment(id)}/pause`)),
  )
}

/**
 * Runs again from its next time. One paused for being beyond the plan is checked like a new one:
 * 403 MONITOR_LIMIT when the plan's monitors are in use, 403 TOO_FREQUENT when it runs faster than the plan.
 */
export function resumeMonitor(id: string, locale: Locale = 'en'): Promise<ReportMonitor> {
  return demoOr(
    () => {
      const resumed: ReportMonitor = { ...demoList(locale).find((m) => m.id === id)!, status: 'active', next_run_at: new Date(Date.now() + HOUR).toISOString() }
      delete resumed.paused_reason
      demoMonitors = demoList(locale).map((m) => (m.id === id ? resumed : m))
      return demoFresh(demoMonitors.find((m) => m.id === id)!)
    },
    async () => readMonitor(await apiClient.post<ApiMonitor>(`/reports/monitors/${segment(id)}/resume`)),
  )
}

/** Deletes the monitor and every run of it (rule 4); a run going is stopped first and charges nothing. */
export function deleteMonitor(id: string, locale: Locale = 'en'): Promise<void> {
  return demoOr(
    () => {
      demoMonitors = demoList(locale).filter((m) => m.id !== id)
      demoManualRuns.delete(id)
    },
    async () => {
      await apiClient.delete(`/reports/monitors/${segment(id)}`)
    },
  )
}

/**
 * Runs a monitor once now (`POST /reports/monitors/:id/run`). It answers at once with the run,
 * queued or generating; 200 with the run already going when there is one. The credits are checked
 * first (402 INSUFFICIENT_CREDITS) and charged only once it is done (rule 8). A paused monitor can be
 * run by hand too, and its result is pushed (rule 11).
 */
export async function runMonitorNow(id: string): Promise<MonitorRun> {
  if (DEMO_MODE) {
    await new Promise((resolve) => setTimeout(resolve, 600))
    const manual = demoManualRuns.get(id) ?? []
    const going = manual.find((entry) => isRunning(demoManual(id, entry)))
    if (going) return withoutReport(demoManual(id, going))
    const entry: DemoManual = { id: `${id}_manual_${manual.length}`, startedAt: Date.now(), canceled: false, variant: manual.length % 2 === 0 ? 'leads' : 'empty' }
    demoManualRuns.set(id, [entry, ...manual])
    return withoutReport(demoManual(id, entry))
  }
  return readRun(await apiClient.post<unknown>(`/reports/monitors/${segment(id)}/run`), id)
}

/** The run refuses what was asked: it is no longer going (stop) or cannot be run again (retry). */
export const runRefused = (error: unknown) => errorCode(error) === 'RUN_NOT_RUNNING' || errorCode(error) === 'RUN_NOT_RETRYABLE'

/** Stops a queued or generating run (rule 7): it becomes `canceled` and charges nothing. 409 RUN_NOT_RUNNING when it already ended. */
export async function stopRun(monitorId: string, runId: string): Promise<MonitorRun> {
  if (DEMO_MODE) {
    const entry = demoFind(monitorId, runId)
    if (!entry || !isRunning(demoManual(monitorId, entry))) demoRefuse(409, 'RUN_NOT_RUNNING')
    entry.canceled = true
    return withoutReport(demoManual(monitorId, entry))
  }
  return readRun(await apiClient.post<unknown>(`/reports/monitors/${segment(monitorId)}/runs/${segment(runId)}/stop`), monitorId)
}

/** Runs a failed or stopped run again, in place (rule 7). 409 RUN_NOT_RETRYABLE otherwise; 402 when the credits are short. */
export async function retryRun(monitorId: string, runId: string): Promise<MonitorRun> {
  if (DEMO_MODE) {
    const entry = demoFind(monitorId, runId)
    if (!entry) {
      // A scheduled demo run: started again by hand, in its place.
      const scheduled = demoScheduled(monitorId).find((run) => run.id === runId)
      if (!scheduled || !canRun(scheduled, 'retry')) demoRefuse(409, 'RUN_NOT_RETRYABLE')
      const fresh: DemoManual = { id: runId, startedAt: Date.now(), canceled: false, variant: 'leads' }
      demoManualRuns.set(monitorId, [fresh, ...(demoManualRuns.get(monitorId) ?? [])])
      const index = DEMO_RUNS[monitorId].findIndex((_, i) => `${monitorId}_run_${i}` === runId)
      DEMO_RUNS[monitorId] = DEMO_RUNS[monitorId].filter((_, i) => i !== index)
      return withoutReport(demoManual(monitorId, fresh))
    }
    if (!canRun(demoManual(monitorId, entry), 'retry')) demoRefuse(409, 'RUN_NOT_RETRYABLE')
    entry.canceled = false
    entry.startedAt = Date.now()
    return withoutReport(demoManual(monitorId, entry))
  }
  return readRun(await apiClient.post<unknown>(`/reports/monitors/${segment(monitorId)}/runs/${segment(runId)}/retry`), monitorId)
}

/** A monitor's runs, newest first; `before` is the last row's `created_at`. */
export function listRuns(monitorId: string, params: { limit?: number; before?: string } = {}): Promise<MonitorRun[]> {
  const limit = params.limit ?? 30
  return demoOr(
    () => demoRunsOf(monitorId).map(withoutReport).filter((run) => !params.before || run.created_at < params.before).slice(0, limit),
    async () => {
      const data = await apiClient.get<{ reports: Record<string, unknown>[] | null }>('/reports', { limit, before: params.before, monitor_id: monitorId })
      return (data.reports ?? [])
        // A monitor's run always names its monitor (`kind` is scheduled or manual); an older backend
        // lists other things here too, so a row without monitor_id counts only as an old `daily` run.
        .filter((row) => (row.monitor_id ? row.monitor_id === monitorId : !row.kind || row.kind === 'daily'))
        .map((row) => readRun(row, monitorId))
    },
  )
}

const TEXT_FIELDS = ['id', 'platform', 'url', 'author', 'excerpt', 'summary'] as const

/**
 * A run's sections as the page can always draw them: every section with its items (none when the
 * backend left it out), every item with its text fields (an item may have no post behind it: a
 * Google Trends reading has no author, excerpt or link).
 */
export function readContent(raw: unknown): DailyReport['content'] {
  const c = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const section = (key: string) => {
    const s = c[key] && typeof c[key] === 'object' ? (c[key] as Record<string, unknown>) : {}
    const items = (Array.isArray(s.items) ? s.items : []).filter((i): i is Record<string, unknown> => Boolean(i) && typeof i === 'object')
    return { ...s, summary: typeof s.summary === 'string' ? s.summary : '', items }
  }
  const out = Object.fromEntries(['sentiment', 'competitors', 'launches', 'trends', 'leads'].map((key) => {
    const s = section(key)
    return [key, { ...s, items: s.items.map((item, i) => ({ ...item, ...Object.fromEntries(TEXT_FIELDS.map((f) => [f, typeof item[f] === 'string' ? item[f] : f === 'id' ? `${key}-${i}` : ''])) })) }]
  }))
  const actions = section('actions')
  return { ...out, actions: { ...actions, items: actions.items.map((a) => ({ ...a, title: typeof a.title === 'string' ? a.title : '', detail: typeof a.detail === 'string' ? a.detail : '', urls: Array.isArray(a.urls) ? a.urls.filter((u): u is string => typeof u === 'string') : undefined })) } } as unknown as DailyReport['content']
}

/** One run, with what it found once it is ready; null when there is no such run (or its monitor was deleted). */
export function getRun(monitorId: string, runId: string): Promise<MonitorRunDetail | null> {
  return demoOr(
    () => demoRunsOf(monitorId).find((run) => run.id === runId) ?? null,
    async () => {
      try {
        const raw = await apiClient.get<DailyReport & Record<string, unknown>>(`/reports/${segment(runId)}`)
        const run = readRun(raw, monitorId)
        return run.status === 'ready' && raw.content ? { ...run, report: { ...raw, counts: run.counts, content: readContent(raw.content) } } : run
      } catch (error) {
        if (notFound(error)) return null
        throw error
      }
    },
  )
}

/** Demo: a channel issue fixed on Connections & push (email subscribed again) is gone from the demo monitors, as the backend would say. */
export function demoChannelFixed(channel: MonitorChannel, code: string): void {
  if (demoMonitors) demoMonitors = demoMonitors.map((m) => ({ ...m, channel_issues: m.channel_issues.filter((i) => !(i.channel === channel && i.code === code)) }))
}
