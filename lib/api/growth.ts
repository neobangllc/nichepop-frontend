/**
 * Growth（「今日增长」90 天任务流）独立 API 模块 — 1:1 对齐 nichepop-backend `test` 契约。
 *
 * 复用现有 apiClient（自动附加 NEXT_PUBLIC_API_BASE_URL 前缀、Bearer token、
 * 统一响应解包与 401 处理）。所有字段读写均集中于本文件。
 *
 * 精确接口契约：
 * - GET   /growth/profile           -> data: { profile: ProductProfile | null }
 * - POST  /growth/profile/analyze   -> body: { url }, data: { url, name, summary, suggested_competitors, degraded? }
 * - PUT   /growth/profile           -> body: { url, name, summary, competitors, goal? }, data: { profile }
 * - POST  /growth/diagnose          -> body: { force_refresh? }, data: { profile, report_id, roadmap, tasks, steps }
 * - GET   /growth/workspace         -> data: { profile, day_number, stage, stats, latest_report_id, roadmap, today_tasks, weekly_tasks, completed_tasks, monitor }
 * - PATCH /growth/tasks/:taskID     -> body: { status: "done"|"skipped"|"todo", result_url? }, data: { task, replacement_task, stats }
 * - POST  /growth/monitor/enable    -> body: { channel: "email"|"feishu"|"both", schedule_time, timezone? }, data: { monitor } (or HTTP 402)
 * - PATCH /growth/monitor           -> body: { channel?, schedule_time?, timezone?, enabled? }, data: { monitor }
 */

import { ApiError } from '../api'
import { DEMO_MODE, demoOr } from '../demo'
import type { Locale } from '../i18n'
import { apiClient, errorCode, segment } from './client'

export type GrowthStageCode =
  | 'stage_1_launch'
  | 'stage_2_validate'
  | 'stage_3_expand'
  | 'stage_4_compete'

export type GrowthGoal = 'first_users' | 'steal_competitors' | 'organic_seo'
export type GrowthTaskType = 'social_reply' | 'brand_mention' | 'seo_page' | 'backlink_promo'
export type GrowthTaskStatus = 'todo' | 'done' | 'skipped'
export type GrowthTaskBucket = 'today' | 'weekly'
export type GrowthMonitorChannel = 'email' | 'feishu' | 'both'

export interface GrowthProfile {
  id: string
  user_id?: string
  url: string
  domain?: string
  name: string
  summary: string
  competitors: string[]
  goal?: GrowthGoal | (string & {})
  current_stage?: GrowthStageCode | (string & {})
  plan_started_at?: string
  latest_report_id?: string
  created_at?: string
  updated_at?: string
}

export interface GrowthProfileAnalysis {
  url: string
  name: string
  summary: string
  suggested_competitors: string[]
  degraded?: boolean
}

export interface SaveGrowthProfileInput {
  url: string
  name: string
  summary: string
  competitors: string[]
  goal?: GrowthGoal | ''
}

export interface GrowthStageInfo {
  code: GrowthStageCode | (string & {})
  label: string
  subtitle: string
  ratio: {
    social: number
    seo: number
  }
  summary_line: string
}

export interface GrowthStats {
  completed_tasks: number
  replied_posts: number
  seo_pages_planned: number
  day1_completed: number
  day1_total: number
}

export interface GrowthTaskPayload {
  platform: string
  intent_tag: string
  source_url: string
  source_summary: string
  reply_draft: string
  keyword: string
  search_volume: number
  difficulty: number
  page_type: string
  suggested_title: string
  pain_quotes: string[]
  channel_name: string
  submission_url: string
  promo_copy: string
  expected_benefit: string
  ask_ai_prompt: string
}

export interface GrowthTask {
  id: string
  product_id?: string
  stage?: GrowthStageCode | (string & {})
  scheduled_date?: string
  bucket: GrowthTaskBucket
  type: GrowthTaskType
  title: string
  why: string
  status: GrowthTaskStatus
  dedup_key?: string
  completed_at: string | null
  result_url: string
  payload: GrowthTaskPayload
}

export interface GrowthRoadmapMetrics {
  organic_keywords: number
  monthly_traffic: number
  social_mentions: number
  competitor_mentions: number
  data_source: string
  collected_at: string
}

export interface GrowthRoadmapPhase {
  phase: number
  days: string
  title: string
  focus: string
  milestones: string[]
}

export interface GrowthRoadmapActionCard {
  task_id: string
  bucket: GrowthTaskBucket | (string & {})
  type: GrowthTaskType | (string & {})
  title: string
  why: string
}

export interface GrowthRoadmap {
  id: string
  kind: 'growth_roadmap'
  headline: string
  product_name: string
  domain: string
  stage: GrowthStageInfo
  criteria: string
  metrics: GrowthRoadmapMetrics
  do_list: string[]
  dont_list: string[]
  phases: GrowthRoadmapPhase[]
  action_cards: GrowthRoadmapActionCard[]
  generated_at: string
}

export interface GrowthDiagnoseStep {
  key: string
  label: string
  status: 'done' | 'degraded' | (string & {})
  detail: string
}

export interface GrowthDiagnoseResult {
  profile: GrowthProfile | null
  report_id: string
  roadmap: GrowthRoadmap | null
  tasks: GrowthTask[]
  steps: GrowthDiagnoseStep[]
}

export interface GrowthMonitorStatus {
  enabled: boolean
  monitor_id: string
  channel: GrowthMonitorChannel | ''
  schedule_time: string
  timezone?: string
  next_run_at: string | null
  subscription_required: boolean
}

export interface GrowthWorkspace {
  profile: GrowthProfile | null
  day_number: number
  stage: GrowthStageInfo | null
  stats: GrowthStats
  latest_report_id: string
  roadmap: GrowthRoadmap | null
  today_tasks: GrowthTask[]
  weekly_tasks: GrowthTask[]
  completed_tasks: GrowthTask[]
  monitor: GrowthMonitorStatus
}

export interface UpdateGrowthTaskInput {
  status: GrowthTaskStatus
  result_url?: string
}

export interface UpdateGrowthTaskResult {
  task: GrowthTask
  replacement_task: GrowthTask | null
  stats: GrowthStats
}

export interface EnableGrowthMonitorInput {
  channel: GrowthMonitorChannel
  schedule_time: string
  timezone?: string
}

export interface UpdateGrowthMonitorInput {
  channel?: GrowthMonitorChannel
  schedule_time?: string
  timezone?: string
  enabled?: boolean
}

/* ---------- Pure helpers ---------- */

export const GROWTH_PENDING_MONITOR_KEY = 'nichepop_growth_pending_monitor'

export const GROWTH_GOALS: readonly GrowthGoal[] = ['first_users', 'steal_competitors', 'organic_seo']

/** Normalizes user-entered website input into a clean https URL or empty string. */
export function normalizeWebsiteUrl(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
  try {
    const parsed = new URL(withScheme)
    if (!parsed.hostname || !parsed.hostname.includes('.')) return ''
    return parsed.href.replace(/\/+$/, '')
  } catch {
    return ''
  }
}

/** Extracts a bare lowercase domain from a URL or domain string. */
export function extractDomain(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  try {
    const parsed = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`)
    return parsed.hostname.replace(/^www\./i, '').toLowerCase()
  } catch {
    return trimmed.replace(/^https?:\/\//i, '').replace(/^www\./i, '').split(/[/?#]/)[0].toLowerCase()
  }
}

/** Parses "HH:MM" into { hour, minute, time } with safe defaults (09:00). */
export function parsePushTime(raw?: string, fallbackHour = 9, fallbackMinute = 0): { hour: number; minute: number; time: string } {
  if (typeof raw === 'string') {
    const match = raw.trim().match(/^(\d{1,2}):(\d{2})$/)
    if (match) {
      const hour = Math.min(23, Math.max(0, Number.parseInt(match[1], 10)))
      const minute = Math.min(59, Math.max(0, Number.parseInt(match[2], 10)))
      return { hour, minute, time: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}` }
    }
  }
  const hour = Math.min(23, Math.max(0, fallbackHour))
  const minute = Math.min(59, Math.max(0, fallbackMinute))
  return { hour, minute, time: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}` }
}

/** Converts a list of individual channels (e.g. from Reports Monitors) into the backend channel enum. */
export function channelsListToMonitorChannel(channels?: readonly string[]): GrowthMonitorChannel {
  if (!channels || channels.length === 0) return 'email'
  const hasEmail = channels.includes('email')
  const hasFeishu = channels.includes('feishu')
  if (hasEmail && hasFeishu) return 'both'
  return hasFeishu ? 'feishu' : 'email'
}

/** Formats stage mix ratio (e.g. `70% 社媒截流 + 30% SEO/长尾页`). */
export function formatStageMix(stage: GrowthStageInfo | null | undefined, locale: Locale): string {
  if (!stage?.ratio) return ''
  const { social, seo } = stage.ratio
  return locale === 'zh' ? `${social}% 社媒截流 + ${seo}% 长尾页` : `${social}% Social + ${seo}% SEO`
}

/** Returns true when backend refuses enabling Growth Monitor due to missing subscription / trial (HTTP 402 / SUBSCRIPTION_REQUIRED). */
export function isSubscriptionRequired(error: unknown): boolean {
  if (!(error instanceof ApiError)) return false
  const code = errorCode(error)
  const reason = error.reason
  const dataErr = typeof (error.data as { error?: unknown } | null | undefined)?.error === 'string'
    ? String((error.data as { error?: string }).error)
    : ''
  return (
    error.status === 402 ||
    error.code === 402 ||
    code === 'SUBSCRIPTION_REQUIRED' ||
    code === 'PLAN_REQUIRED' ||
    code === 'MONITOR_LIMIT' ||
    dataErr === 'subscription_required' ||
    reason === 'SUBSCRIPTION_REQUIRED' ||
    reason === 'subscription_required'
  )
}

/** Builds a contextual prompt for Ask AI when a task card does not carry a backend-supplied ask_ai_prompt. */
export function buildAskAiPromptForTask(task: GrowthTask, profile: GrowthProfile | null, locale: Locale): string {
  const custom = task.payload.ask_ai_prompt?.trim()
  if (custom) return custom
  const product = profile?.name || (locale === 'zh' ? '我的产品' : 'my product')
  const summary = profile?.summary ? (locale === 'zh' ? `（${profile.summary}）` : ` (${profile.summary})`) : ''
  if (task.type === 'seo_page') {
    const kw = task.payload.keyword || task.title
    const quotes = task.payload.pain_quotes.slice(0, 3).join('；')
    return locale === 'zh'
      ? `请帮我为 ${product}${summary} 写一篇针对长尾关键词「${kw}」的 SEO 页面大纲，页面类型：${task.payload.page_type || '对比落地页'}，建议标题：${task.payload.suggested_title || task.title}${quotes ? `。请结合以下真实用户痛点：${quotes}` : ''}。`
      : `Write an SEO page outline for ${product}${summary} targeting "${kw}" (page type: ${task.payload.page_type || 'comparison landing page'}, suggested title: ${task.payload.suggested_title || task.title})${quotes ? `. Address these user pain points: ${quotes}` : ''}.`
  }
  if (task.type === 'backlink_promo') {
    return locale === 'zh'
      ? `请帮我优化提交到 ${task.payload.channel_name || '海外产品目录'} 的产品英文简介，突出 ${product}${summary} 的差异化卖点。现有草稿：${task.payload.promo_copy || task.why || ''}`
      : `Polish this product directory pitch for ${product}${summary} on ${task.payload.channel_name || 'a launch directory'}. Current draft: ${task.payload.promo_copy || task.why || ''}`
  }
  return locale === 'zh'
    ? `请帮我把下面这条针对 ${task.payload.platform || '社媒'} 帖子的回复草稿换 2 种更自然、不带推销感的口吻重写（产品：${product}${summary}）。\n原帖摘要：${task.payload.source_summary || task.why || task.title}\n当前草稿：${task.payload.reply_draft || ''}`
    : `Rewrite this ${task.payload.platform || 'social'} reply for ${product}${summary} in 2 more natural, non-salesy tones.\nPost summary: ${task.payload.source_summary || task.why || task.title}\nCurrent draft: ${task.payload.reply_draft || ''}`
}

/* ---------- Exact 1:1 Response Readers ---------- */

const asRecord = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' ? (value as Record<string, unknown>) : {})
const str = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')
const optStr = (value: unknown): string | undefined => {
  const v = str(value)
  return v ? v : undefined
}
const num = (value: unknown, fallback = 0): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback)
const strList = (value: unknown): string[] =>
  Array.isArray(value)
    ? value
        .map((item) => {
          if (typeof item === 'string') return item.trim()
          const r = asRecord(item)
          return optStr(r.domain) ?? optStr(r.url) ?? optStr(r.name) ?? optStr(r.text) ?? ''
        })
        .filter(Boolean)
    : []

const TASK_TYPES: readonly GrowthTaskType[] = ['social_reply', 'brand_mention', 'seo_page', 'backlink_promo']

export function readProfile(raw: unknown): GrowthProfile | null {
  if (!raw || typeof raw !== 'object') return null
  const r = asRecord(raw)
  // Backend wraps GET/PUT /growth/profile in `{ profile: ProductProfile | null }`
  if ('profile' in r) {
    if (!r.profile || typeof r.profile !== 'object') return null
    return readProfile(r.profile)
  }
  const url = optStr(r.url) ?? (optStr(r.domain) ? `https://${optStr(r.domain)}` : undefined)
  const name = optStr(r.name) ?? optStr(r.product_name)
  if (!url && !name) return null
  return {
    id: str(r.id),
    ...(optStr(r.user_id) ? { user_id: optStr(r.user_id) } : {}),
    url: url ?? '',
    ...(optStr(r.domain) ? { domain: optStr(r.domain) } : url ? { domain: extractDomain(url) } : {}),
    name: name ?? extractDomain(url ?? ''),
    summary: str(r.summary) || str(r.one_liner),
    competitors: strList(r.competitors).map(extractDomain).filter(Boolean),
    ...(optStr(r.goal) ? { goal: optStr(r.goal) } : {}),
    ...(optStr(r.current_stage) ? { current_stage: optStr(r.current_stage) } : {}),
    ...(optStr(r.plan_started_at) ? { plan_started_at: optStr(r.plan_started_at) } : {}),
    ...(optStr(r.latest_report_id) ? { latest_report_id: optStr(r.latest_report_id) } : {}),
    ...(optStr(r.created_at) ? { created_at: optStr(r.created_at) } : {}),
    ...(optStr(r.updated_at) ? { updated_at: optStr(r.updated_at) } : {}),
  }
}

export function readAnalysis(raw: unknown, fallbackUrl: string): GrowthProfileAnalysis {
  const r = asRecord(raw)
  const url = optStr(r.url) ?? fallbackUrl
  const domain = extractDomain(url)
  return {
    url,
    name: optStr(r.name) ?? optStr(r.product_name) ?? (domain ? domain.split('.')[0].replace(/^./, (c) => c.toUpperCase()) : ''),
    summary: str(r.summary) || str(r.one_liner),
    suggested_competitors: strList(r.suggested_competitors ?? r.competitors).map(extractDomain).filter(Boolean).slice(0, 3),
    ...(r.degraded === true ? { degraded: true } : {}),
  }
}

export function readStageInfo(raw: unknown): GrowthStageInfo | null {
  if (!raw || typeof raw !== 'object') return null
  const r = asRecord(raw)
  const code = optStr(r.code)
  const label = optStr(r.label)
  if (!code && !label) return null
  const ratioRaw = asRecord(r.ratio)
  return {
    code: code ?? 'stage_1_launch',
    label: label ?? code ?? '起步期',
    subtitle: str(r.subtitle),
    ratio: {
      social: num(ratioRaw.social, 70),
      seo: num(ratioRaw.seo, 30),
    },
    summary_line: str(r.summary_line),
  }
}

export function readStats(raw: unknown): GrowthStats {
  const r = asRecord(raw)
  return {
    completed_tasks: num(r.completed_tasks, 0),
    replied_posts: num(r.replied_posts ?? r.replied_leads, 0),
    seo_pages_planned: num(r.seo_pages_planned ?? r.published_seo_pages, 0),
    day1_completed: num(r.day1_completed, 0),
    day1_total: num(r.day1_total, 0),
  }
}

export function readTask(raw: unknown, fallbackBucket: GrowthTaskBucket = 'today'): GrowthTask {
  const r = asRecord(raw)
  const p = asRecord(r.payload)
  const rawType = str(r.type) || 'social_reply'
  const type: GrowthTaskType = (TASK_TYPES as readonly string[]).includes(rawType) ? (rawType as GrowthTaskType) : 'social_reply'
  const rawBucket = str(r.bucket)
  const bucket: GrowthTaskBucket = rawBucket === 'weekly' ? 'weekly' : rawBucket === 'today' ? 'today' : fallbackBucket
  const rawStatus = str(r.status)
  const status: GrowthTaskStatus = rawStatus === 'done' || rawStatus === 'completed' ? 'done' : rawStatus === 'skipped' ? 'skipped' : 'todo'

  const payload: GrowthTaskPayload = {
    platform: str(p.platform),
    intent_tag: str(p.intent_tag) || str(p.intent),
    source_url: str(p.source_url) || str(r.source_url),
    source_summary: str(p.source_summary) || str(p.post_summary),
    reply_draft: str(p.reply_draft),
    keyword: str(p.keyword),
    search_volume: num(p.search_volume, 0),
    difficulty: num(p.difficulty ?? p.kd, 0),
    page_type: str(p.page_type),
    suggested_title: str(p.suggested_title),
    pain_quotes: strList(p.pain_quotes),
    channel_name: str(p.channel_name) || str(p.channel),
    submission_url: str(p.submission_url) || str(p.channel_url),
    promo_copy: str(p.promo_copy) || str(p.pitch_copy),
    expected_benefit: str(p.expected_benefit),
    ask_ai_prompt: str(p.ask_ai_prompt),
  }

  return {
    id: String(r.id ?? ''),
    ...(optStr(r.product_id) ? { product_id: optStr(r.product_id) } : {}),
    ...(optStr(r.stage) ? { stage: optStr(r.stage) } : {}),
    ...(optStr(r.scheduled_date) ? { scheduled_date: optStr(r.scheduled_date) } : {}),
    bucket,
    type,
    title: str(r.title) || payload.keyword || payload.channel_name || 'Growth task',
    why: str(r.why) || str(r.summary),
    status,
    ...(optStr(r.dedup_key) ? { dedup_key: optStr(r.dedup_key) } : {}),
    completed_at: optStr(r.completed_at) ?? null,
    result_url: str(r.result_url),
    payload,
  }
}

export function readRoadmap(raw: unknown, fallbackSubject = ''): GrowthRoadmap | null {
  if (!raw || typeof raw !== 'object') return null
  const outer = asRecord(raw)
  // Support receiving either the Roadmap directly or an envelope `{ report: Roadmap }`
  const r = outer.report && typeof outer.report === 'object' ? asRecord(outer.report) : outer
  const stage = readStageInfo(r.stage) ?? {
    code: typeof r.stage === 'string' && r.stage ? r.stage : 'stage_1_launch',
    label: optStr(r.stage_label) ?? '起步期',
    subtitle: '',
    ratio: { social: 70, seo: 30 },
    summary_line: str(r.summary) || str(r.headline),
  }

  const metricsObj = asRecord(r.metrics)
  const metrics: GrowthRoadmapMetrics = {
    organic_keywords: num(metricsObj.organic_keywords, 0),
    monthly_traffic: num(metricsObj.monthly_traffic, 0),
    social_mentions: num(metricsObj.social_mentions, 0),
    competitor_mentions: num(metricsObj.competitor_mentions, 0),
    data_source: str(metricsObj.data_source),
    collected_at: str(metricsObj.collected_at),
  }

  const phasesRaw = Array.isArray(r.phases) ? r.phases : []
  const phases: GrowthRoadmapPhase[] = phasesRaw
    .map((item, idx): GrowthRoadmapPhase | null => {
      const row = asRecord(item)
      const title = str(row.title) || (typeof row.phase === 'string' ? row.phase : '')
      if (!title && !str(row.days)) return null
      return {
        phase: typeof row.phase === 'number' && Number.isFinite(row.phase) ? row.phase : idx + 1,
        days: str(row.days),
        title,
        focus: str(row.focus),
        milestones: strList(row.milestones ?? row.goals),
      }
    })
    .filter((item): item is GrowthRoadmapPhase => item !== null)

  const cardsRaw = Array.isArray(r.action_cards) ? r.action_cards : []
  const action_cards: GrowthRoadmapActionCard[] = cardsRaw
    .map((item): GrowthRoadmapActionCard | null => {
      const row = asRecord(item)
      const title = str(row.title)
      if (!title) return null
      return {
        task_id: str(row.task_id),
        bucket: str(row.bucket) || 'today',
        type: str(row.type) || 'social_reply',
        title,
        why: str(row.why),
      }
    })
    .filter((item): item is GrowthRoadmapActionCard => item !== null)

  const headline = str(r.headline) || str(outer.headline)
  const criteria = str(r.criteria)
  const do_list = strList(r.do_list)
  const dont_list = strList(r.dont_list)

  if (!headline && !criteria && do_list.length === 0 && phases.length === 0) return null

  return {
    id: str(r.id) || str(outer.id) || 'growth-roadmap',
    kind: 'growth_roadmap',
    headline,
    product_name: str(r.product_name) || str(outer.subject) || fallbackSubject,
    domain: str(r.domain) || extractDomain(str(outer.subject) || fallbackSubject),
    stage,
    criteria,
    metrics,
    do_list,
    dont_list,
    phases,
    action_cards,
    generated_at: str(r.generated_at) || str(outer.created_at),
  }
}

export function readMonitorStatus(raw: unknown): GrowthMonitorStatus {
  const outer = asRecord(raw)
  const r = outer.monitor && typeof outer.monitor === 'object' ? asRecord(outer.monitor) : outer
  const rawChannel = str(r.channel)
  const channel: GrowthMonitorStatus['channel'] =
    rawChannel === 'email' || rawChannel === 'feishu' || rawChannel === 'both' ? rawChannel : ''
  const scheduleTime = optStr(r.schedule_time) ? parsePushTime(optStr(r.schedule_time)).time : '09:00'
  return {
    enabled: Boolean(r.enabled),
    monitor_id: str(r.monitor_id),
    channel,
    schedule_time: scheduleTime,
    ...(optStr(r.timezone) ? { timezone: optStr(r.timezone) } : {}),
    next_run_at: optStr(r.next_run_at) ?? null,
    subscription_required: Boolean(r.subscription_required),
  }
}

export function readDiagnoseResult(raw: unknown): GrowthDiagnoseResult {
  const r = asRecord(raw)
  const profile = readProfile(r.profile)
  const roadmap = readRoadmap(r.roadmap, profile?.name ?? '')
  const tasks = Array.isArray(r.tasks) ? r.tasks.map((item) => readTask(item)) : []
  const stepsRaw = Array.isArray(r.steps) ? r.steps : []
  const steps: GrowthDiagnoseStep[] = stepsRaw
    .map((item): GrowthDiagnoseStep | null => {
      const row = asRecord(item)
      const label = str(row.label)
      if (!label) return null
      return {
        key: str(row.key),
        label,
        status: str(row.status) || 'done',
        detail: str(row.detail),
      }
    })
    .filter((item): item is GrowthDiagnoseStep => item !== null)
  return {
    profile,
    report_id: str(r.report_id) || roadmap?.id || '',
    roadmap,
    tasks,
    steps,
  }
}

export function readWorkspace(raw: unknown): GrowthWorkspace {
  const r = asRecord(raw)
  const profile = readProfile(r.profile)
  const roadmap = readRoadmap(r.roadmap, profile?.name ?? '')
  const stage = readStageInfo(r.stage) ?? roadmap?.stage ?? null
  const todayRaw = Array.isArray(r.today_tasks) ? r.today_tasks : []
  const weeklyRaw = Array.isArray(r.weekly_tasks) ? r.weekly_tasks : []
  const completedRaw = Array.isArray(r.completed_tasks) ? r.completed_tasks : []
  const today_tasks = todayRaw.map((item) => readTask(item, 'today'))
  const weekly_tasks = weeklyRaw.map((item) => readTask(item, 'weekly'))
  const completed_tasks = completedRaw.map((item) => readTask(item, 'today'))

  return {
    profile,
    day_number: num(r.day_number, 1),
    stage,
    stats: readStats(r.stats),
    latest_report_id: str(r.latest_report_id) || profile?.latest_report_id || roadmap?.id || '',
    roadmap,
    today_tasks,
    weekly_tasks,
    completed_tasks,
    monitor: readMonitorStatus(r.monitor),
  }
}

/* ---------- Demo data (for DEMO_MODE previews) ---------- */

let demoWorkspaceState: GrowthWorkspace | null = null
let demoReplacementCounter = 0

function makeDemoRoadmap(profile: GrowthProfile, locale: Locale): GrowthRoadmap {
  const zh = locale === 'zh'
  const product = profile.name || 'PagePulse'
  const domain = profile.domain || extractDomain(profile.url) || 'pagepulse.dev'
  const comp1 = profile.competitors[0] || 'pingward.com'
  const stage: GrowthStageInfo = {
    code: 'stage_1_launch',
    label: zh ? '起步期' : 'Launch Stage',
    subtitle: zh
      ? '冷启动获客：优先公域高意向求替代/吐槽帖拿首批用户，同步铺设首批低竞争长尾页'
      : 'Cold start: intercept high-intent alternative/complaint posts first while shipping low-KD comparison pages',
    ratio: { social: 70, seo: 30 },
    summary_line: zh
      ? '当前处于起步期（排名词 0 / 估算月流量 0 / 社媒提及 0），建议 70% 公域社媒高意向互动 + 30% 低竞争长尾页与高质量外链。'
      : 'Launch Stage (0 ranked keywords / 0 est. monthly traffic / 0 social mentions): focus 70% on high-intent social replies + 30% on low-KD long-tail SEO pages and backlinks.',
  }
  return {
    id: 'rpt_demo_growth_roadmap',
    kind: 'growth_roadmap',
    headline: zh
      ? `${product} 90 天增长诊断：起步期（社媒 70% / SEO 30%）`
      : `${product} 90-Day Growth Diagnosis: Launch Stage (70% Social / 30% SEO)`,
    product_name: product,
    domain,
    stage,
    criteria: zh
      ? '当前暂未检测到有效搜索收录与品牌社媒提及数据，按新站起步期规则自动判定为起步期。'
      : 'No indexed search traction or brand mentions detected yet — automatically classified into Launch Stage.',
    metrics: {
      organic_keywords: 0,
      monthly_traffic: 0,
      social_mentions: 0,
      competitor_mentions: 14,
      data_source: 'demo',
      collected_at: new Date().toISOString(),
    },
    do_list: zh
      ? [
          `每天回复 2–3 条 Reddit / X 上抱怨 ${comp1} 或求替代工具的高意向帖（先共情再自然提及方案）`,
          `上线「${product} vs ${comp1}」与「Best ${comp1} Alternative」两张低竞争对比落地页`,
          '提交到 AlternativeTo、BetaList 等带高权重外链与精准早期用户的目录站',
        ]
      : [
          `Reply to 2–3 high-intent Reddit / X threads complaining about ${comp1} or asking for alternatives daily`,
          `Publish "${product} vs ${comp1}" and "Best ${comp1} Alternative" low-KD comparison pages`,
          'Submit to AlternativeTo & BetaList for early high-DR backlinks and qualified adopters',
        ],
    dont_list: zh
      ? [
          '不要在起步期花几周写泛泛的行业科普长文（域名权重不足很难排进前 3 页）',
          '不要在 Reddit / HN 回复里直接甩硬广链接，容易被删帖封号',
          '不要在没有自然转化验证前盲目烧钱投高竞争大词广告',
        ]
      : [
          'Do not spend weeks writing broad top-of-funnel blog posts before building domain authority',
          'Do not drop raw promotional links in Reddit / HN comments without genuine helpful context',
          'Do not burn paid ad spend on competitive head terms before validating organic conversion',
        ],
    phases: [
      {
        phase: 1,
        days: 'Day 1-30',
        title: zh ? '公域冷启动拿首批用户' : 'Public Social Intercept for First Users',
        focus: zh ? '每天 3 条高意向任务：竞品求替代拦截 + 首批启动目录外链' : '3 high-intent daily tasks: competitor switching replies + launch directory backlinks',
        milestones: zh
          ? ['累计回复 40+ 条高意向竞品吐槽/求替代帖', '上线 4 个低竞争对比与痛点长尾页', '拿到首批 20–50 个精准试用用户']
          : ['Reply to 40+ high-intent switching/complaint posts', 'Ship 4 low-KD alternative & pain landing pages', 'Win first 20–50 qualified trial users'],
      },
      {
        phase: 2,
        days: 'Day 31-60',
        title: zh ? '长尾词复利与转化验证' : 'Long-Tail Compounding & Validation',
        focus: zh ? '把高转化社媒痛点批量沉淀为长尾着陆页与使用场景指南' : 'Turn validated social pain quotes into compounding SEO landing pages',
        milestones: zh
          ? ['扩展 10 个细分长尾场景页', '持续追踪品牌提及并沉淀首批用户案例']
          : ['Expand 10 scenario-specific long-tail pages', 'Track brand mentions and turn wins into case studies'],
      },
      {
        phase: 3,
        days: 'Day 61-90',
        title: zh ? '品牌心智与规模放量' : 'Brand Capture & Scale',
        focus: zh ? '冲击品类核心词首页排名，建立每日自动获客飞轮' : 'Rank on page 1 for category terms with an automated daily growth flywheel',
        milestones: zh
          ? ['冲击核心对比词与品类词首页排名', '建立竞品动态 + 品牌舆情自动化监控体系']
          : ['Rank on page 1 for core comparison keywords', 'Run automated daily competitor & brand monitoring'],
      },
    ],
    action_cards: [
      {
        task_id: 'gtask_demo_social_1',
        bucket: 'today',
        type: 'social_reply',
        title: zh ? `在 Reddit 回复寻找「${comp1} 替代品」的高意向帖` : `Reply to high-intent "${comp1} alternative" thread on Reddit`,
        why: zh ? '明确提出预算与痛点，评论区尚处早期窗口。' : 'Explicit budget & pain point in an early-reply window.',
      },
    ],
    generated_at: new Date().toISOString(),
  }
}

function makeDemoWorkspace(profile: GrowthProfile, locale: Locale): GrowthWorkspace {
  const zh = locale === 'zh'
  const product = profile.name || 'PagePulse'
  const domain = profile.domain || extractDomain(profile.url) || 'pagepulse.dev'
  const comp1 = profile.competitors[0] || 'pingward.com'
  const comp2 = profile.competitors[1] || 'statuscake.com'
  const comp1Name = comp1.split('.')[0].replace(/^./, (c) => c.toUpperCase())
  const comp2Name = comp2.split('.')[0].replace(/^./, (c) => c.toUpperCase())
  const roadmap = makeDemoRoadmap(profile, locale)

  const emptyPayload: GrowthTaskPayload = {
    platform: '',
    intent_tag: '',
    source_url: '',
    source_summary: '',
    reply_draft: '',
    keyword: '',
    search_volume: 0,
    difficulty: 0,
    page_type: '',
    suggested_title: '',
    pain_quotes: [],
    channel_name: '',
    submission_url: '',
    promo_copy: '',
    expected_benefit: '',
    ask_ai_prompt: '',
  }

  return {
    profile,
    day_number: 1,
    stage: roadmap.stage,
    stats: { completed_tasks: 0, replied_posts: 0, seo_pages_planned: 1, day1_completed: 0, day1_total: 3 },
    latest_report_id: roadmap.id,
    roadmap,
    today_tasks: [
      {
        id: 'gtask_demo_social_1',
        product_id: profile.id,
        stage: roadmap.stage.code,
        bucket: 'today',
        type: 'social_reply',
        title: zh
          ? `在 Reddit 回复寻找「${comp1Name} 替代品」的高意向帖`
          : `Reply to high-intent "${comp1Name} alternative" post on Reddit`,
        why: zh ? '明确提出预算与痛点，评论区仅 3 条回复，窗口极佳。' : 'Explicit budget & pain point with only 3 replies so far.',
        status: 'todo',
        completed_at: null,
        result_url: '',
        payload: {
          ...emptyPayload,
          platform: 'reddit',
          intent_tag: 'competitor_alternative',
          source_url: 'https://www.reddit.com/r/SaaS/',
          source_summary: zh
            ? `发帖人表示 3 人团队被 ${comp1Name} 涨价到 $89/月且配置繁琐，想找 5 分钟上手的轻量替代方案。`
            : `A 3-person SaaS team says ${comp1Name} renewal jumped to $89/mo with bloated setup, looking for a 5-minute alternative.`,
          reply_draft: `Totally feel you on the pricing creep — we hit the same wall when our side project outgrew the basic tier on ${comp1Name}.\n\nIf you just need fast setup without enterprise bloat, happy to share what we built at ${product} (${domain}). It takes ~3 minutes to connect and keeps pricing predictable for small teams.`,
          pain_quotes: [`"${comp1Name} doubled our bill once we added a third teammate."`],
          ask_ai_prompt: zh
            ? `帮我把这条面向 Reddit r/SaaS 寻找 ${comp1Name} 替代品的回复草稿换 2 种更自然的口吻重写，产品是 ${product}（${domain}）。`
            : `Rewrite this Reddit r/SaaS reply for someone looking for a ${comp1Name} alternative in 2 more natural tones for ${product} (${domain}).`,
        },
      },
      {
        id: 'gtask_demo_social_2',
        product_id: profile.id,
        stage: roadmap.stage.code,
        bucket: 'today',
        type: 'brand_mention',
        title: zh
          ? `在 X 回复吐槽 ${comp2Name} 告警延迟的独立开发者`
          : `Reply on X to founder complaining about ${comp2Name} alert delays`,
        why: zh ? '痛点直击产品核心卖点，作者粉丝多为同类独立开发者。' : 'Direct pain match with high-relevance indie founder audience.',
        status: 'todo',
        completed_at: null,
        result_url: '',
        payload: {
          ...emptyPayload,
          platform: 'x',
          intent_tag: 'pain_point',
          source_url: 'https://x.com/search?q=alternative',
          source_summary: zh
            ? `作者上线新版本期间遇到 10 分钟告警延迟导致客户先发现故障，正在征集稳定、响应快的替代工具。`
            : `Founder saw a 10-minute alert delay during launch and is asking followers for reliable alternatives.`,
          reply_draft: `Ouch, finding out from customers first is the worst. We wired dual-region checks in ${product} (${domain}) specifically to catch sub-minute drops — happy to set up a free check if you want a backup alongside ${comp2Name}.`,
          ask_ai_prompt: zh
            ? `帮我用更克制、真诚的开发者口吻重写这条 X 回复（产品：${product}）。`
            : `Rewrite this X reply in a concise, genuine founder tone for ${product}.`,
        },
      },
      {
        id: 'gtask_demo_social_3',
        product_id: profile.id,
        stage: roadmap.stage.code,
        bucket: 'today',
        type: 'social_reply',
        title: zh
          ? '在 Hacker News 参与小团队轻量工具栈讨论'
          : 'Join Ask HN thread on lean SaaS tooling stacks',
        why: zh ? 'HN 精准开发者流量，客观分享实操经验容易收获高质量注册。' : 'High-trust HN developer audience; pragmatic sharing converts well.',
        status: 'todo',
        completed_at: null,
        result_url: '',
        payload: {
          ...emptyPayload,
          platform: 'hn',
          intent_tag: 'brand_mention',
          source_url: 'https://news.ycombinator.com/',
          source_summary: zh
            ? '楼主征集 5 人以内团队最实用的轻量工具组合，强调不想维护复杂自建脚本。'
            : 'OP asks for practical lightweight tooling for sub-5 person teams without custom maintenance.',
          reply_draft: `For sub-5 person teams, the rule that saved us most time was replacing flaky self-hosted cron scripts. We built ${product} (${domain}) so setup stays under 5 minutes. Curious what stack you use for billing and support too.`,
        },
      },
    ],
    weekly_tasks: [
      {
        id: 'gtask_demo_seo_1',
        product_id: profile.id,
        stage: roadmap.stage.code,
        bucket: 'weekly',
        type: 'seo_page',
        title: zh ? `上线「${comp1Name} Alternative」低竞争对比页` : `Ship "${comp1Name} Alternative" low-KD comparison page`,
        why: zh ? '竞品替代词商业意图极强，KD 仅 18，适合起步期快速抢占长尾流量。' : 'High commercial intent keyword with KD 18, ideal for quick Launch-stage wins.',
        status: 'todo',
        completed_at: null,
        result_url: '',
        payload: {
          ...emptyPayload,
          keyword: `${comp1.split('.')[0]} alternative for small teams`,
          search_volume: 1300,
          difficulty: 18,
          page_type: zh ? '竞品对比落地页 (Alternative)' : 'Competitor Alternative Page',
          suggested_title: `Best ${comp1Name} Alternative for Small Teams (2026) — ${product}`,
          pain_quotes: [
            `"${comp1Name} doubled our bill once we added a third teammate." — Reddit r/SaaS`,
            `"Spent 2 hours configuring simple alerts that should take 5 minutes." — X`,
          ],
        },
      },
      {
        id: 'gtask_demo_backlink_1',
        product_id: profile.id,
        stage: roadmap.stage.code,
        bucket: 'weekly',
        type: 'backlink_promo',
        title: zh ? `提交 ${product} 到 AlternativeTo 获取首批高权重外链` : `Submit ${product} to AlternativeTo for early high-DR backlink`,
        why: zh ? '快速补充高权重目录外链并承接竞品替代搜索流量。' : 'Fast high-DR directory backlink plus qualified alternative search traffic.',
        status: 'todo',
        completed_at: null,
        result_url: '',
        payload: {
          ...emptyPayload,
          channel_name: 'AlternativeTo',
          submission_url: 'https://alternativeto.net/',
          source_url: 'https://alternativeto.net/',
          expected_benefit: zh ? 'DR 80 权威目录外链 + 竞品替代精准搜索流量' : 'DR 80 directory backlink + high-intent alternative traffic',
          promo_copy: `${product} (${domain}) is a lightweight, fast-setup alternative to ${comp1Name} and ${comp2Name}. ${profile.summary || 'Built for lean teams who want reliable results without enterprise pricing.'}`,
        },
      },
    ],
    completed_tasks: [],
    monitor: {
      enabled: false,
      monitor_id: '',
      channel: '',
      schedule_time: '09:00',
      timezone: 'Asia/Shanghai',
      next_run_at: null,
      subscription_required: false,
    },
  }
}

function makeDemoReplacement(locale: Locale, profile: GrowthProfile | null): GrowthTask {
  demoReplacementCounter += 1
  const zh = locale === 'zh'
  const product = profile?.name || 'PagePulse'
  const domain = profile?.domain || 'pagepulse.dev'
  const comp = profile?.competitors[0] || 'pingward.com'
  const compName = comp.split('.')[0].replace(/^./, (c) => c.toUpperCase())
  return {
    id: `gtask_demo_replace_${demoReplacementCounter}`,
    bucket: 'today',
    type: 'social_reply',
    title: zh
      ? `Reddit r/Entrepreneur：补位潜客帖 — 寻找比 ${compName} 更易用的方案`
      : `Reddit r/Entrepreneur: Replacement lead — easier alternative to ${compName}`,
    why: zh ? '刚发布 3 小时内，尚未出现竞品官方回复。' : 'Posted under 3h ago with no competing vendor replies yet.',
    status: 'todo',
    completed_at: null,
    result_url: '',
    payload: {
      platform: 'reddit',
      intent_tag: 'competitor_alternative',
      source_url: 'https://www.reddit.com/r/Entrepreneur/',
      source_summary: zh
        ? `创业者反映 ${compName} 学习成本太高，希望找一个开箱即用的替代产品。`
        : `Founder says ${compName} has too much setup friction and wants an out-of-the-box alternative.`,
      reply_draft: `We heard this exact frustration from a few founders switching off ${compName}. If you want something lightweight that works out of the box, take a look at ${product} (${domain}).`,
      keyword: '',
      search_volume: 0,
      difficulty: 0,
      page_type: '',
      suggested_title: '',
      pain_quotes: [],
      channel_name: '',
      submission_url: '',
      promo_copy: '',
      expected_benefit: '',
      ask_ai_prompt: '',
    },
  }
}

/* ---------- API Calls (1:1 with backend test @ c9d7270) ---------- */

const isNotFound = (error: unknown) => (error instanceof ApiError && error.status === 404) || errorCode(error) === 'NOT_FOUND'

/** GET /growth/profile -> data: { profile: ProductProfile | null } */
export function getGrowthProfile(): Promise<GrowthProfile | null> {
  return demoOr(
    () => demoWorkspaceState?.profile ?? null,
    async () => {
      try {
        return readProfile(await apiClient.get<unknown>('/growth/profile'))
      } catch (error) {
        if (isNotFound(error)) return null
        throw error
      }
    },
  )
}

/** POST /growth/profile/analyze -> body: { url } -> data: { url, name, summary, suggested_competitors, degraded? } */
export async function analyzeGrowthProfile(url: string, locale: Locale = 'zh'): Promise<GrowthProfileAnalysis> {
  const normalized = normalizeWebsiteUrl(url) || url.trim()
  if (DEMO_MODE) {
    await new Promise((resolve) => setTimeout(resolve, 650))
    const domain = extractDomain(normalized) || 'yourproduct.com'
    const brand = domain.split('.')[0].replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
    return {
      url: normalized,
      name: brand,
      summary:
        locale === 'zh'
          ? `面向独立开发者与小团队的 ${brand}，帮你更快解决核心工作流痛点`
          : `${brand} helps indie founders and lean teams streamline their core workflow fast`,
      suggested_competitors: ['pingward.com', 'statuscake.com', 'betterstack.com'],
      degraded: false,
    }
  }
  const data = await apiClient.post<unknown>('/growth/profile/analyze', { url: normalized })
  return readAnalysis(data, normalized)
}

/** PUT /growth/profile -> body: { url, name, summary, competitors, goal? } -> data: { profile } */
export async function saveGrowthProfile(input: SaveGrowthProfileInput): Promise<GrowthProfile> {
  const payload = {
    url: normalizeWebsiteUrl(input.url) || input.url.trim(),
    name: input.name.trim(),
    summary: input.summary.trim(),
    competitors: input.competitors.map(extractDomain).filter(Boolean).slice(0, 5),
    ...(input.goal ? { goal: input.goal } : {}),
  }
  if (DEMO_MODE) {
    await new Promise((resolve) => setTimeout(resolve, 300))
    const saved: GrowthProfile = {
      id: demoWorkspaceState?.profile?.id ?? 'gprof_demo_1',
      ...payload,
      domain: extractDomain(payload.url),
      updated_at: new Date().toISOString(),
    }
    if (demoWorkspaceState) demoWorkspaceState = { ...demoWorkspaceState, profile: saved }
    return saved
  }
  const data = await apiClient.put<unknown>('/growth/profile', payload)
  return readProfile(data) ?? { id: '', ...payload, domain: extractDomain(payload.url) }
}

/** POST /growth/diagnose -> body: { force_refresh? } -> data: { profile, report_id, roadmap, tasks, steps } */
export async function diagnoseGrowth(input: { force_refresh?: boolean; locale?: Locale } = {}): Promise<GrowthDiagnoseResult> {
  const locale = input.locale ?? 'zh'
  if (DEMO_MODE) {
    await new Promise((resolve) => setTimeout(resolve, 1600))
    const profile = demoWorkspaceState?.profile ?? {
      id: 'gprof_demo_1',
      url: 'https://pagepulse.dev',
      domain: 'pagepulse.dev',
      name: 'PagePulse',
      summary: locale === 'zh' ? '面向独立开发者的轻量可用性监控与状态页' : 'Lightweight uptime monitoring and status pages',
      competitors: ['pingward.com', 'statuscake.com'],
      goal: 'first_users',
    }
    demoWorkspaceState = makeDemoWorkspace(profile, locale)
    return {
      profile,
      report_id: demoWorkspaceState.latest_report_id,
      roadmap: demoWorkspaceState.roadmap,
      tasks: [...demoWorkspaceState.today_tasks, ...demoWorkspaceState.weekly_tasks],
      steps: [
        { key: 'profile_context', label: locale === 'zh' ? '读取产品档案' : 'Read product profile', status: 'done', detail: profile.name },
        { key: 'seo_metrics', label: locale === 'zh' ? '检索搜索收录与流量' : 'Scan SEO foundation', status: 'done', detail: '' },
        { key: 'social_signals', label: locale === 'zh' ? '检索 3 类公域社媒信号' : 'Fetch social signals', status: 'done', detail: '' },
        { key: 'stage_classify', label: locale === 'zh' ? '90 天阶段判定' : 'Classify 90-day stage', status: 'done', detail: '' },
        { key: 'tasks_init', label: locale === 'zh' ? '初始化 Day 1 与本周任务' : 'Initialize Day 1 tasks', status: 'done', detail: '' },
      ],
    }
  }
  const data = await apiClient.post<unknown>('/growth/diagnose', {
    force_refresh: Boolean(input.force_refresh),
  })
  return readDiagnoseResult(data)
}

/** GET /growth/workspace -> full GrowthWorkspace */
export function getGrowthWorkspace(): Promise<GrowthWorkspace | null> {
  return demoOr(
    () => demoWorkspaceState,
    async () => {
      try {
        const data = await apiClient.get<unknown>('/growth/workspace')
        const workspace = readWorkspace(data)
        return workspace.profile ? workspace : null
      } catch (error) {
        if (isNotFound(error)) return null
        throw error
      }
    },
  )
}

/** PATCH /growth/tasks/:taskID -> body: { status: "done"|"skipped"|"todo", result_url? } -> data: { task, replacement_task, stats } */
export async function updateGrowthTask(id: string, input: UpdateGrowthTaskInput, locale: Locale = 'zh'): Promise<UpdateGrowthTaskResult> {
  const body = {
    status: input.status,
    ...(input.result_url?.trim() ? { result_url: input.result_url.trim() } : {}),
  }
  if (DEMO_MODE) {
    await new Promise((resolve) => setTimeout(resolve, 250))
    if (!demoWorkspaceState) throw new ApiError('Workspace not found', 404, 404, { code: 'NOT_FOUND' })
    const all = [...demoWorkspaceState.today_tasks, ...demoWorkspaceState.weekly_tasks]
    const found = all.find((t) => t.id === id)
    if (!found) throw new ApiError('Task not found', 404, 404, { code: 'NOT_FOUND' })
    const updated: GrowthTask = {
      ...found,
      status: input.status,
      result_url: body.result_url ?? found.result_url,
      completed_at: input.status === 'done' ? new Date().toISOString() : null,
    }
    let replacement: GrowthTask | null = null
    if (input.status === 'skipped') {
      replacement = makeDemoReplacement(locale, demoWorkspaceState.profile)
      demoWorkspaceState = {
        ...demoWorkspaceState,
        today_tasks: demoWorkspaceState.today_tasks.map((t) => (t.id === id ? replacement! : t)),
        weekly_tasks: demoWorkspaceState.weekly_tasks.filter((t) => t.id !== id),
      }
    } else if (input.status === 'done') {
      const nextToday = demoWorkspaceState.today_tasks.filter((t) => t.id !== id)
      const nextWeekly = demoWorkspaceState.weekly_tasks.filter((t) => t.id !== id)
      const nextCompleted = [updated, ...demoWorkspaceState.completed_tasks]
      const nextStats: GrowthStats = {
        completed_tasks: demoWorkspaceState.stats.completed_tasks + 1,
        replied_posts: demoWorkspaceState.stats.replied_posts + (found.type === 'social_reply' || found.type === 'brand_mention' ? 1 : 0),
        seo_pages_planned: demoWorkspaceState.stats.seo_pages_planned,
        day1_completed: demoWorkspaceState.stats.day1_completed + (found.bucket === 'today' ? 1 : 0),
        day1_total: demoWorkspaceState.stats.day1_total,
      }
      demoWorkspaceState = {
        ...demoWorkspaceState,
        today_tasks: nextToday,
        weekly_tasks: nextWeekly,
        completed_tasks: nextCompleted,
        stats: nextStats,
      }
    }
    return {
      task: updated,
      replacement_task: replacement,
      stats: demoWorkspaceState.stats,
    }
  }
  const data = await apiClient.patch<unknown>(`/growth/tasks/${segment(id)}`, body)
  const r = asRecord(data)
  const task = readTask(r.task ?? r)
  const replacement = r.replacement_task && typeof r.replacement_task === 'object' ? readTask(r.replacement_task, task.bucket) : null
  return {
    task,
    replacement_task: replacement,
    stats: readStats(r.stats),
  }
}

/** POST /growth/monitor/enable -> body: { channel, schedule_time, timezone? } -> data: { monitor } */
export async function enableGrowthMonitor(input: EnableGrowthMonitorInput): Promise<GrowthMonitorStatus> {
  const parsed = parsePushTime(input.schedule_time)
  const payload = {
    channel: input.channel,
    schedule_time: parsed.time,
    ...(input.timezone ? { timezone: input.timezone } : {}),
  }
  if (DEMO_MODE) {
    await new Promise((resolve) => setTimeout(resolve, 400))
    const monitor: GrowthMonitorStatus = {
      enabled: true,
      monitor_id: 'rcfg_demo_growth_1',
      channel: payload.channel,
      schedule_time: parsed.time,
      timezone: payload.timezone ?? 'Asia/Shanghai',
      next_run_at: new Date(Date.now() + 18 * 3600_000).toISOString(),
      subscription_required: false,
    }
    if (demoWorkspaceState) demoWorkspaceState = { ...demoWorkspaceState, monitor }
    return monitor
  }
  const data = await apiClient.post<unknown>('/growth/monitor/enable', payload)
  return readMonitorStatus(data)
}

/** PATCH /growth/monitor -> body: { channel?, schedule_time?, timezone?, enabled? } -> data: { monitor } */
export async function updateGrowthMonitor(input: UpdateGrowthMonitorInput): Promise<GrowthMonitorStatus> {
  const parsed = input.schedule_time !== undefined ? parsePushTime(input.schedule_time) : null
  const payload = {
    ...(input.channel ? { channel: input.channel } : {}),
    ...(parsed ? { schedule_time: parsed.time } : {}),
    ...(input.timezone ? { timezone: input.timezone } : {}),
    ...(typeof input.enabled === 'boolean' ? { enabled: input.enabled } : {}),
  }
  if (DEMO_MODE) {
    await new Promise((resolve) => setTimeout(resolve, 300))
    const current = demoWorkspaceState?.monitor ?? {
      enabled: true,
      monitor_id: 'rcfg_demo_growth_1',
      channel: 'email' as GrowthMonitorChannel,
      schedule_time: '09:00',
      timezone: 'Asia/Shanghai',
      next_run_at: null,
      subscription_required: false,
    }
    const next: GrowthMonitorStatus = {
      ...current,
      ...(payload.channel ? { channel: payload.channel } : {}),
      ...(parsed ? { schedule_time: parsed.time } : {}),
      ...(payload.timezone ? { timezone: payload.timezone } : {}),
      ...(typeof payload.enabled === 'boolean' ? { enabled: payload.enabled } : {}),
    }
    if (demoWorkspaceState) demoWorkspaceState = { ...demoWorkspaceState, monitor: next }
    return next
  }
  const data = await apiClient.patch<unknown>('/growth/monitor', payload)
  return readMonitorStatus(data)
}

/** Resets in-memory demo workspace state (for tests). */
export function resetDemoGrowthWorkspace(): void {
  demoWorkspaceState = null
  demoReplacementCounter = 0
}
