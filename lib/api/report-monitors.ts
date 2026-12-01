/**
 * Monitors: everything that runs on a schedule. A monitor is one sentence saying what to watch,
 * when it runs and where the result goes (email, Feishu). Every run leaves one result, kept in
 * the monitor's own history and not in Reports.
 *
 * The calls follow backend #152 (docs/report-monitors.md): /reports/monitors, with the sentence
 * in `question`. Four things this page is designed for are not in that backend yet:
 *  - reading the sentence into a plan (`POST /reports/monitors/plan`): who or what it is about,
 *    competitors, keywords and platforms, which the reader confirms before the monitor starts,
 *  - a monitor about a topic, with no brand (the backend still asks for a brand name),
 *  - a monitor's own history (`GET /reports?monitor_id=`; until then rows are filtered here),
 *  - `highlights` on a run (until then the page shows the counts of each section).
 * The lead monitors of lib/api/monitors.ts are another, older thing.
 */

import { ApiError } from '../api'
import { demoRunReport } from '../data/daily-reports'
import { DEMO_MODE, demoOr } from '../demo'
import type { Locale } from '../i18n'
import { apiClient, errorCode, segment } from './client'
import { REPORT_PLATFORMS, type DailyReport, type ReportPlatform, type SectionKey } from './daily-reports'

export type MonitorChannel = 'email' | 'feishu'
export const MONITOR_CHANNELS: MonitorChannel[] = ['email', 'feishu']

/** daily and weekly run at `hour`; hourly runs every `every_hours`, from midnight. */
export type MonitorFrequency = 'daily' | 'weekly' | 'hourly'
/** The intervals the backend runs: divisors of 24, so the hours are the same every day. */
export const EVERY_HOURS = [1, 2, 3, 4, 6, 8, 12] as const

export const MONITOR_LIMITS = { name: 80, question: 1000, subject: 80, competitors: 5, keywords: 10, keyword: 60 } as const

/**
 * What the sentence comes down to, worked out by the AI and confirmed (or changed) by the reader.
 * The fields are the backend's: a brand, competitors, keywords and platforms.
 */
export interface MonitorPlan {
  /** The product or brand it is about; no name when the sentence is about a topic. */
  brand: { name: string; domain?: string }
  competitors: { name: string; domain?: string }[]
  keywords: string[]
  platforms: ReportPlatform[]
}

/** The AI's reading of a sentence: the plan, and the reading in a sentence for the reader to check. */
export interface PlanSuggestion extends MonitorPlan {
  summary: string
}

/** What the reader sets: the sentence and what it comes down to, the time and the channels. */
export interface MonitorSettings extends MonitorPlan {
  /** Shown in the list; the start of the sentence when empty. */
  name?: string
  /** What to watch, in the reader's words. */
  question: string
  /** The language results are written in. */
  locale: Locale
  frequency: MonitorFrequency
  /** 0–23, in `timezone`. */
  hour: number
  /** weekly: 0 = Sunday. */
  weekdays?: number[]
  every_hours?: number
  /** IANA name. */
  timezone: string
  /** [] sends nothing: results stay on the web. */
  channels: MonitorChannel[]
}

export type RunStatus = 'ready' | 'failed' | 'no_credits' | 'over_limit'

/** One run of a monitor: when, how it ended, and what it found. */
export interface MonitorRun {
  id: string
  monitor_id: string
  status: RunStatus | (string & {})
  created_at: string
  /** Items found per section; all zero when nothing was new. */
  counts: Partial<Record<SectionKey, number>>
  /** The findings in a line each, most important first. */
  highlights?: string[]
}

export interface ReportMonitor {
  id: string
  name: string
  settings: MonitorSettings
  paused: boolean
  /** `customer`, or `credits` when a run found the credits used up. */
  paused_reason?: 'customer' | 'credits' | (string & {})
  next_run_at?: string
  last_run_at?: string
  /** The latest run, null before the first. */
  last_run: MonitorRun | null
  created_at: string
  updated_at: string
}

export interface MonitorLimits {
  plan?: string
  /** -1: no limit. */
  monitors: number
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
  return code === 'MONITOR_LIMIT' || code === 'TOO_FREQUENT' || code === 'INSUFFICIENT_CREDITS' ? code : null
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

/** A run that ended well and found nothing new. */
export const foundNothing = (run: MonitorRun) => run.status === 'ready' && sum(run.counts) === 0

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

type Variant = Parameters<typeof demoRunReport>[3]

/** Each demo monitor's runs, newest first: how long ago, and what the run found. */
const DEMO_RUNS: Record<string, [number, Variant][]> = {
  rmon_demo_1: [[3, 'full'], [27, 'leads'], [51, 'empty'], [75, 'full'], [99, 'failed'], [123, 'leads'], [147, 'full']],
  rmon_demo_2: [[4, 'empty'], [10, 'leads'], [16, 'empty'], [22, 'empty'], [28, 'full'], [34, 'empty']],
  rmon_demo_3: [[26, 'full'], [194, 'leads'], [362, 'full']],
}

const demoReports = new Map<string, DailyReport>()

function demoReportsOf(monitorId: string): DailyReport[] {
  return (DEMO_RUNS[monitorId] ?? []).map(([hours, variant], i) => {
    const id = `${monitorId}_run_${i}`
    let report = demoReports.get(id)
    if (!report) {
      report = demoRunReport(id, monitorId, hours, variant)
      demoReports.set(id, report)
    }
    return report
  })
}

/** A run's findings in a line each: what to do first, then what each section says. */
function highlightsOf(report: DailyReport): string[] {
  const c = report.content
  return [...c.actions.items.map((a) => a.title), c.leads.summary, c.competitors.summary, c.sentiment.summary, c.trends.summary, c.launches.summary].filter(Boolean).slice(0, 3)
}

function runOf(report: DailyReport, monitorId: string): MonitorRun {
  return { id: report.id, monitor_id: monitorId, status: report.status, created_at: report.created_at, counts: report.counts, highlights: highlightsOf(report) }
}

// Demo builds keep their monitors in memory, in the shape the API answers.
let demoMonitors: ReportMonitor[] | null = null

function demoList(locale: Locale): ReportMonitor[] {
  if (!demoMonitors) {
    const zh = locale === 'zh'
    const base = { locale, timezone: 'Asia/Shanghai', hour: 9, platforms: ['x', 'reddit', 'linkedin'] as ReportPlatform[] }
    const make = (id: string, settings: MonitorSettings, rest: Partial<ReportMonitor>): ReportMonitor => {
      const runs = demoReportsOf(id)
      return {
        id,
        name: monitorName(settings),
        settings,
        paused: false,
        last_run_at: runs[0]?.created_at,
        last_run: runs[0] ? runOf(runs[0], id) : null,
        created_at: ago(20 * 24),
        updated_at: ago(2 * 24),
        ...rest,
      }
    }
    demoMonitors = [
      make(
        'rmon_demo_1',
        {
          ...base,
          name: 'PagePulse',
          question: zh ? '每天看看海外有谁在讨论 PagePulse，有没有人在找这类监控工具，竞品有什么新动作' : 'Every day, who is talking about PagePulse, who is looking for a tool like it, and what its competitors are up to',
          brand: { name: 'PagePulse', domain: 'pagepulse.dev' },
          competitors: [{ name: 'Pingward', domain: 'pingward.com' }, { name: 'StatusCake', domain: 'statuscake.com' }],
          keywords: ['uptime monitoring', 'status page'],
          frequency: 'daily',
          channels: ['email', 'feishu'],
        },
        { next_run_at: demoNextRun([1]) },
      ),
      make(
        'rmon_demo_2',
        {
          ...base,
          name: zh ? '竞品调价和新版本' : 'Competitor pricing and releases',
          question: zh ? 'Pingward 和 StatusCake 有没有调价或发新版本，有的话提醒我' : 'Tell me when Pingward or StatusCake change their pricing or ship a new version',
          brand: { name: 'PagePulse', domain: 'pagepulse.dev' },
          competitors: [{ name: 'Pingward', domain: 'pingward.com' }, { name: 'StatusCake', domain: 'statuscake.com' }],
          keywords: ['pricing', 'changelog'],
          platforms: ['x', 'reddit'],
          frequency: 'hourly',
          every_hours: 6,
          channels: ['feishu'],
        },
        { next_run_at: demoNextRun([0, 6, 12, 18]) },
      ),
      make(
        'rmon_demo_3',
        {
          ...base,
          name: zh ? 'AI agent 可观测性周报' : 'AI agent observability, weekly',
          question: zh ? '每周一总结 AI agent 可观测性这个方向的新产品和讨论' : 'Every Monday, sum up the new products and discussions around AI agent observability',
          brand: { name: '' },
          competitors: [],
          keywords: ['ai agent observability', 'llm tracing'],
          platforms: ['x', 'linkedin', 'hn'],
          frequency: 'weekly',
          weekdays: [1],
          hour: 10,
          channels: ['email'],
        },
        { paused: true, paused_reason: 'credits', next_run_at: undefined },
      ),
    ]
  }
  return demoMonitors
}

function demoSave(id: string | null, settings: MonitorSettings, locale: Locale): ReportMonitor {
  const list = demoList(locale)
  const now = new Date().toISOString()
  const existing = id ? list.find((m) => m.id === id) : undefined
  const monitor: ReportMonitor = {
    ...(existing ?? { id: `rmon_demo_new_${list.length + 1}`, paused: false, last_run: null, created_at: now }),
    name: monitorName(settings),
    settings,
    next_run_at: new Date(Date.now() + HOUR).toISOString(),
    updated_at: now,
  }
  demoMonitors = existing ? list.map((m) => (m.id === id ? monitor : m)) : [...list, monitor]
  return monitor
}

function demoPatch(id: string, patch: Partial<ReportMonitor>, locale: Locale): ReportMonitor {
  const monitor = { ...demoList(locale).find((m) => m.id === id)!, ...patch }
  demoMonitors = demoList(locale).map((m) => (m.id === id ? monitor : m))
  return monitor
}

/* ---------- Calls ---------- */

const notFound = (error: unknown) => (error instanceof ApiError && error.status === 404) || errorCode(error) === 'NOT_FOUND'

/** The backend's monitor: its settings carry more than this page sets, and its latest run is `last_report`. */
type ApiMonitor = Omit<ReportMonitor, 'last_run' | 'settings'> & {
  settings: Partial<Omit<MonitorSettings, 'platforms'>> & { frequency?: string; channels?: string[] | null; platforms?: string[] | null }
  last_report?: { id: string; status: string; created_at: string; counts?: MonitorRun['counts']; highlights?: string[] } | null
  last_run?: MonitorRun | null
}

function fromApi(row: ApiMonitor): ReportMonitor {
  const s = row.settings
  const settings: MonitorSettings = {
    name: s.name ?? '',
    question: s.question ?? '',
    brand: { name: s.brand?.name ?? '', domain: s.brand?.domain },
    competitors: s.competitors ?? [],
    keywords: s.keywords ?? [],
    platforms: (s.platforms ?? []).filter((p): p is ReportPlatform => (REPORT_PLATFORMS as string[]).includes(p)),
    locale: s.locale === 'zh' ? 'zh' : 'en',
    frequency: s.frequency === 'weekly' || s.frequency === 'hourly' ? s.frequency : 'daily',
    hour: s.hour ?? 9,
    weekdays: s.weekdays,
    every_hours: s.every_hours,
    timezone: s.timezone || 'UTC',
    channels: (s.channels ?? ['email']).filter((c): c is MonitorChannel => c === 'email' || c === 'feishu'),
  }
  const last = row.last_run ?? (row.last_report ? { id: row.last_report.id, monitor_id: row.id, status: row.last_report.status, created_at: row.last_report.created_at, counts: row.last_report.counts ?? {}, highlights: row.last_report.highlights } : null)
  return { ...row, name: row.name || monitorName(settings), settings, last_run: last }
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
 * Demo stand-in for the AI reading a sentence: domains and capitalised names are the product and
 * its competitors, platforms named in the sentence are the ones watched, and a sentence that names
 * nobody is about a topic.
 */
export function demoPlan(question: string, locale: Locale): PlanSuggestion {
  const zh = locale === 'zh'
  const text = question.trim()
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
  // A sentence about a rival's pricing or releases has no product of the reader's own: every name is a competitor.
  const aboutRivals = /调价|涨价|新版本|发布|pricing|price|release|ship|launch/i.test(text) && subjects.length > 0 && !/我的|我们|\bmy\b|\bour\b/i.test(text)
  const brand = aboutRivals ? { name: '' } : subjects[0] ?? { name: '' }
  const competitors = (aboutRivals ? subjects : subjects.slice(1)).slice(0, MONITOR_LIMITS.competitors)
  const topic = withoutDomains
    .replace(/^(每天|每周[一二三四五六日天]?|每隔?\s*\d+\s*小时|every (day|week|monday|\d+ hours?)|tell me when|告诉我|提醒我)[，,:：\s]*/i, '')
    .replace(/[。.!！?？]+$/u, '')
    .trim()
  const keywords = subjects.length === 0 && topic ? [topic.slice(0, MONITOR_LIMITS.keyword)] : aboutRivals ? (zh ? ['调价', '新版本'] : ['pricing', 'release']) : []
  const list = (items: string[]) => items.join(zh ? '、' : ', ')
  const where = list(platforms.map((p) => ({ x: 'X', reddit: 'Reddit', linkedin: 'LinkedIn', hn: 'Hacker News', bluesky: 'Bluesky', producthunt: 'Product Hunt' })[p]))
  const summary = brand.name
    ? zh
      ? `我理解你想盯 ${brand.name}${competitors.length ? `，同时留意 ${list(competitors.map((c) => c.name))}` : ''}。我会在 ${where} 上找提到它们的帖子、在找这类产品的人，以及竞品的新动作。`
      : `You want to keep an eye on ${brand.name}${competitors.length ? `, with ${list(competitors.map((c) => c.name))} as competitors` : ''}. I will look on ${where} for posts that mention them, people looking for a product like it, and what the competitors do.`
    : competitors.length
      ? zh
        ? `我理解你想盯 ${list(competitors.map((c) => c.name))} 的动作。我会在 ${where} 上找它们的调价、新版本，以及用户的反应。`
        : `You want to follow what ${list(competitors.map((c) => c.name))} do. I will look on ${where} for their pricing changes, releases, and how people react.`
      : zh
        ? `我理解你想盯一个方向，而不是某个产品。我会在 ${where} 上按下面的关键词找新产品和讨论。`
        : `You want to follow a topic, not one product. I will look on ${where} for new products and discussions matching the keywords below.`
  return { brand, competitors, keywords, platforms, summary }
}

/**
 * Reads the sentence into a plan for the reader to confirm. The demo answers after a moment;
 * the API call is `POST /reports/monitors/plan`, which the backend does not have yet.
 */
export function planMonitor(question: string, locale: Locale): Promise<PlanSuggestion> {
  if (DEMO_MODE) return new Promise((resolve) => setTimeout(() => resolve(demoPlan(question, locale)), 900))
  return apiClient.post<PlanSuggestion>('/reports/monitors/plan', { question, locale })
}

/** GET /reports/monitors: the reader's monitors, oldest first, and their plan's limits. */
export function listMonitors(locale: Locale = 'en'): Promise<MonitorList> {
  return demoOr<MonitorList>(
    () => ({ monitors: demoList(locale), limits: { plan: 'growth', monitors: 10, used: demoList(locale).length, min_interval_hours: 6, run_credits: 5, balance: 480 } }),
    async () => {
      const data = await apiClient.get<{ monitors: ApiMonitor[] | null; limits: MonitorLimits }>('/reports/monitors')
      return { monitors: (data.monitors ?? []).map(fromApi), limits: data.limits }
    },
  )
}

/** One monitor; null when the reader has no such monitor. */
export function getMonitor(id: string, locale: Locale = 'en'): Promise<ReportMonitor | null> {
  return demoOr(
    () => demoList(locale).find((m) => m.id === id) ?? null,
    async () => {
      try {
        return fromApi(await apiClient.get<ApiMonitor>(`/reports/monitors/${segment(id)}`))
      } catch (error) {
        if (notFound(error)) return null
        throw error
      }
    },
  )
}

/** POST /reports/monitors (201). It first runs at its next time. */
export function createMonitor(settings: MonitorSettings): Promise<ReportMonitor> {
  return demoOr(
    () => demoSave(null, settings, settings.locale),
    async () => fromApi(await apiClient.post<ApiMonitor>('/reports/monitors', settings)),
  )
}

/** PUT /reports/monitors/:id. Pausing and resuming have their own calls. */
export function updateMonitor(id: string, settings: MonitorSettings): Promise<ReportMonitor> {
  return demoOr(
    () => demoSave(id, settings, settings.locale),
    async () => fromApi(await apiClient.put<ApiMonitor>(`/reports/monitors/${segment(id)}`, settings)),
  )
}

export function pauseMonitor(id: string, locale: Locale = 'en'): Promise<ReportMonitor> {
  return demoOr(
    () => demoPatch(id, { paused: true, paused_reason: 'customer', next_run_at: undefined }, locale),
    async () => fromApi(await apiClient.post<ApiMonitor>(`/reports/monitors/${segment(id)}/pause`)),
  )
}

/** Runs again from its next time; 402 INSUFFICIENT_CREDITS when the balance does not cover a run. */
export function resumeMonitor(id: string, locale: Locale = 'en'): Promise<ReportMonitor> {
  return demoOr(
    () => demoPatch(id, { paused: false, paused_reason: undefined, next_run_at: new Date(Date.now() + HOUR).toISOString() }, locale),
    async () => fromApi(await apiClient.post<ApiMonitor>(`/reports/monitors/${segment(id)}/resume`)),
  )
}

/** Deletes the monitor; what it found so far goes with it from this page. */
export function deleteMonitor(id: string, locale: Locale = 'en'): Promise<void> {
  return demoOr(
    () => {
      demoMonitors = demoList(locale).filter((m) => m.id !== id)
    },
    async () => {
      await apiClient.delete(`/reports/monitors/${segment(id)}`)
    },
  )
}

/** A monitor's runs, newest first; `before` is the last row's `created_at`. */
export function listRuns(monitorId: string, params: { limit?: number; before?: string } = {}): Promise<MonitorRun[]> {
  const limit = params.limit ?? 30
  return demoOr(
    () => demoReportsOf(monitorId).map((report) => runOf(report, monitorId)).filter((run) => !params.before || run.created_at < params.before).slice(0, limit),
    async () => {
      type Row = { id: string; kind?: string; monitor_id?: string; status: string; created_at: string; counts?: MonitorRun['counts']; highlights?: string[] }
      const data = await apiClient.get<{ reports: Row[] | null }>('/reports', { limit, before: params.before, monitor_id: monitorId })
      return (data.reports ?? [])
        .filter((row) => (!row.kind || row.kind === 'daily') && (!row.monitor_id || row.monitor_id === monitorId))
        .map((row) => ({ id: row.id, monitor_id: monitorId, status: row.status, created_at: row.created_at, counts: row.counts ?? {}, highlights: row.highlights }))
    },
  )
}

/** What one run found, section by section; null when there is no such run. */
export function getRun(monitorId: string, runId: string): Promise<DailyReport | null> {
  return demoOr(
    () => demoReportsOf(monitorId).find((report) => report.id === runId) ?? null,
    async () => {
      try {
        return await apiClient.get<DailyReport>(`/reports/${segment(runId)}`)
      } catch (error) {
        if (notFound(error)) return null
        throw error
      }
    },
  )
}
