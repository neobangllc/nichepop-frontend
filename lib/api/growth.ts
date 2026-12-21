/**
 * Growth（「今日增长」90 天任务流）独立 API 模块。
 *
 * 复用现有 apiClient（自动附加 NEXT_PUBLIC_API_BASE_URL 前缀、Bearer token、
 * 统一响应解包与 401 处理）。所有字段读取与容错均集中于本文件。
 *
 * 对接契约：
 * - GET   /growth/profile
 * - POST  /growth/profile/analyze
 * - PUT   /growth/profile
 * - POST  /growth/diagnose
 * - GET   /growth/workspace
 * - PATCH /growth/tasks/:id
 * - POST  /growth/monitor/enable
 * - PATCH /growth/monitor
 */

import { ApiError } from '../api'
import { DEMO_MODE, demoOr } from '../demo'
import type { Locale } from '../i18n'
import { apiClient, errorCode, segment } from './client'

export type GrowthStage = 'launch' | 'traction' | 'scale'
export type GrowthTaskType = 'social_reply' | 'brand_mention' | 'seo_page' | 'backlink_promo'
export type GrowthTaskStatus = 'pending' | 'completed' | 'skipped'
export type GrowthTaskBucket = 'today' | 'weekly'
export type GrowthMonitorChannel = 'email' | 'feishu'

export interface GrowthProfile {
  id?: string
  url: string
  domain?: string
  product_name: string
  one_liner: string
  competitors: string[]
  goal?: string
  updated_at?: string
}

export interface GrowthProfileAnalysis {
  url: string
  domain?: string
  product_name: string
  one_liner: string
  competitors: string[]
  suggested_goal?: string
}

export interface SaveGrowthProfileInput {
  url: string
  product_name: string
  one_liner: string
  competitors: string[]
  goal?: string
  locale?: Locale
}

export interface GrowthTaskPayload {
  /** Pre-composed prompt to jump into Ask AI (e.g. rewrite tone / draft SEO outline). */
  ask_ai_prompt?: string
  // Social reply / brand mention fields
  platform?: string
  intent?: string
  intent_label?: string
  author?: string
  post_title?: string
  post_summary?: string
  why_reply?: string
  source_url?: string
  reply_draft?: string
  published_at?: string
  // SEO long-tail page fields
  keyword?: string
  search_volume?: number | null
  kd?: number | null
  page_type?: string
  suggested_title?: string
  suggested_h1?: string
  pain_quotes?: string[]
  // Backlink / promo fields
  channel?: string
  channel_url?: string
  expected_benefit?: string
  pitch_copy?: string
}

export interface GrowthTask {
  id: string
  type: GrowthTaskType
  bucket: GrowthTaskBucket
  day?: number
  priority?: number
  title: string
  summary?: string
  status: GrowthTaskStatus
  source_url?: string
  result_url?: string
  completed_at?: string
  payload: GrowthTaskPayload
}

export interface GrowthRoadmapMetric {
  label: string
  value: string
  note?: string
  tone?: 'good' | 'warn' | 'bad'
}

export interface GrowthRoadmapPhase {
  phase: string
  days: string
  focus: string
  mix?: string
  goals: string[]
}

export interface GrowthRoadmapReport {
  id: string
  kind: 'growth_roadmap'
  subject: string
  stage: GrowthStage | (string & {})
  stage_label?: string
  day: number
  total_days: number
  mix_label?: string
  summary: string
  metrics: GrowthRoadmapMetric[]
  do_list: string[]
  dont_list: string[]
  phases: GrowthRoadmapPhase[]
  share_id?: string
  created_at?: string
}

export interface GrowthMonitorState {
  id?: string
  enabled: boolean
  status: 'active' | 'paused' | 'inactive'
  channels: GrowthMonitorChannel[]
  time: string
  hour: number
  minute: number
  timezone: string
  strategy_summary?: string
  next_run_at?: string | null
}

export interface GrowthDay2Preview {
  day: number
  refresh_time: string
  summary?: string
  expected_social_count?: number
  expected_seo_count?: number
}

export interface GrowthStats {
  completed_tasks: number
  replied_leads: number
  published_seo_pages: number
}

export interface GrowthWorkspace {
  profile: GrowthProfile | null
  day: number
  total_days: number
  stage: GrowthStage | (string & {})
  stage_label?: string
  mix_label?: string
  stats: GrowthStats
  today_tasks: GrowthTask[]
  weekly_tasks: GrowthTask[]
  completed_tasks: GrowthTask[]
  day2_preview: GrowthDay2Preview
  monitor: GrowthMonitorState | null
  report_id?: string
  roadmap: GrowthRoadmapReport | null
}

export interface UpdateGrowthTaskInput {
  status: 'completed' | 'skipped'
  result_url?: string
}

export interface UpdateGrowthTaskResult {
  task: GrowthTask
  replacement_task: GrowthTask | null
  stats?: GrowthStats
  completed_day1?: boolean
}

export interface EnableGrowthMonitorInput {
  channels: GrowthMonitorChannel[]
  time: string
  hour: number
  minute: number
  timezone: string
  locale?: Locale
}

export interface UpdateGrowthMonitorInput {
  channels?: GrowthMonitorChannel[]
  time?: string
  hour?: number
  minute?: number
  timezone?: string
  status?: 'active' | 'paused'
}

/* ---------- Pure helpers ---------- */

export const GROWTH_PENDING_MONITOR_KEY = 'nichepop_growth_pending_monitor'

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

/** Returns true when backend refuses enabling Growth Monitor due to missing subscription / trial (402 or SUBSCRIPTION_REQUIRED). */
export function isSubscriptionRequired(error: unknown): boolean {
  if (!(error instanceof ApiError)) return false
  const code = errorCode(error)
  const reason = error.reason
  return (
    error.status === 402 ||
    code === 'SUBSCRIPTION_REQUIRED' ||
    code === 'PLAN_REQUIRED' ||
    code === 'MONITOR_LIMIT' ||
    reason === 'SUBSCRIPTION_REQUIRED' ||
    reason === 'subscription_required'
  )
}

/** Builds a contextual prompt for Ask AI when a task card does not carry a backend-supplied ask_ai_prompt. */
export function buildAskAiPromptForTask(task: GrowthTask, profile: GrowthProfile | null, locale: Locale): string {
  const custom = task.payload.ask_ai_prompt?.trim()
  if (custom) return custom
  const product = profile?.product_name || (locale === 'zh' ? '我的产品' : 'my product')
  const oneLiner = profile?.one_liner ? (locale === 'zh' ? `（${profile.one_liner}）` : ` (${profile.one_liner})`) : ''
  if (task.type === 'seo_page') {
    const kw = task.payload.keyword || task.title
    const quotes = (task.payload.pain_quotes ?? []).slice(0, 3).join('；')
    return locale === 'zh'
      ? `请帮我为 ${product}${oneLiner} 写一篇针对长尾关键词「${kw}」的 SEO 页面大纲，页面类型：${task.payload.page_type || '对比落地页'}，建议标题：${task.payload.suggested_title || task.title}${quotes ? `。请结合以下真实用户痛点：${quotes}` : ''}。`
      : `Write an SEO page outline for ${product}${oneLiner} targeting "${kw}" (page type: ${task.payload.page_type || 'comparison landing page'}, suggested title: ${task.payload.suggested_title || task.title})${quotes ? `. Address these user pain points: ${quotes}` : ''}.`
  }
  if (task.type === 'backlink_promo') {
    return locale === 'zh'
      ? `请帮我优化提交到 ${task.payload.channel || '海外产品目录'} 的产品英文简介，突出 ${product}${oneLiner} 的差异化卖点。现有草稿：${task.payload.pitch_copy || task.summary || ''}`
      : `Polish this product directory pitch for ${product}${oneLiner} on ${task.payload.channel || 'a launch directory'}. Current draft: ${task.payload.pitch_copy || task.summary || ''}`
  }
  return locale === 'zh'
    ? `请帮我把下面这条针对 ${task.payload.platform || '社媒'} 帖子的回复草稿换 2 种更自然、不带推销感的口吻重写（产品：${product}${oneLiner}）。\n原帖摘要：${task.payload.post_summary || task.summary || task.title}\n当前草稿：${task.payload.reply_draft || ''}`
    : `Rewrite this ${task.payload.platform || 'social'} reply for ${product}${oneLiner} in 2 more natural, non-salesy tones.\nPost summary: ${task.payload.post_summary || task.summary || task.title}\nCurrent draft: ${task.payload.reply_draft || ''}`
}

/* ---------- Defensive response readers ---------- */

const asRecord = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' ? (value as Record<string, unknown>) : {})
const str = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() ? value.trim() : undefined)
const num = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) ? value : undefined)
const strList = (value: unknown): string[] =>
  Array.isArray(value)
    ? value
        .map((item) => {
          if (typeof item === 'string') return item.trim()
          const r = asRecord(item)
          return str(r.domain) ?? str(r.url) ?? str(r.name) ?? str(r.text) ?? ''
        })
        .filter(Boolean)
    : []

const TASK_TYPES: readonly GrowthTaskType[] = ['social_reply', 'brand_mention', 'seo_page', 'backlink_promo']
const MONITOR_CHANNELS: readonly GrowthMonitorChannel[] = ['email', 'feishu']

export function readProfile(raw: unknown): GrowthProfile | null {
  const r = asRecord(raw)
  const nested = r.profile && typeof r.profile === 'object' ? asRecord(r.profile) : r
  const url = str(nested.url) ?? str(nested.website) ?? str(nested.site_url) ?? (str(nested.domain) ? `https://${str(nested.domain)}` : undefined)
  const name = str(nested.product_name) ?? str(nested.name)
  if (!url && !name) return null
  return {
    ...(str(nested.id) ? { id: str(nested.id) } : {}),
    url: url ?? '',
    domain: str(nested.domain) ?? (url ? extractDomain(url) : undefined),
    product_name: name ?? extractDomain(url ?? ''),
    one_liner: str(nested.one_liner) ?? str(nested.positioning) ?? str(nested.description) ?? '',
    competitors: strList(nested.competitors).map(extractDomain).filter(Boolean).slice(0, 5),
    ...(str(nested.goal) ? { goal: str(nested.goal) } : {}),
    ...(str(nested.updated_at) ? { updated_at: str(nested.updated_at) } : {}),
  }
}

export function readAnalysis(raw: unknown, fallbackUrl: string): GrowthProfileAnalysis {
  const r = asRecord(raw)
  const nested = r.profile && typeof r.profile === 'object' ? asRecord(r.profile) : r
  const url = str(nested.url) ?? str(nested.website) ?? fallbackUrl
  const domain = str(nested.domain) ?? extractDomain(url)
  return {
    url,
    domain,
    product_name: str(nested.product_name) ?? str(nested.name) ?? (domain ? domain.split('.')[0].replace(/^./, (c) => c.toUpperCase()) : ''),
    one_liner: str(nested.one_liner) ?? str(nested.positioning) ?? str(nested.description) ?? '',
    competitors: strList(nested.competitors).map(extractDomain).filter(Boolean).slice(0, 3),
    ...(str(nested.suggested_goal) ?? str(nested.goal) ? { suggested_goal: str(nested.suggested_goal) ?? str(nested.goal) } : {}),
  }
}

export function readTask(raw: unknown, fallbackBucket: GrowthTaskBucket = 'today'): GrowthTask {
  const r = asRecord(raw)
  const rawPayload = asRecord(r.payload)
  const rawType = str(r.type) ?? str(r.task_type) ?? 'social_reply'
  const type: GrowthTaskType = (TASK_TYPES as readonly string[]).includes(rawType) ? (rawType as GrowthTaskType) : 'social_reply'
  const rawBucket = str(r.bucket) ?? str(r.scope) ?? str(r.cadence)
  const bucket: GrowthTaskBucket = rawBucket === 'weekly' || type === 'seo_page' || type === 'backlink_promo' ? (rawBucket === 'today' ? 'today' : 'weekly') : fallbackBucket
  const rawStatus = str(r.status)
  const status: GrowthTaskStatus = rawStatus === 'completed' || rawStatus === 'done' ? 'completed' : rawStatus === 'skipped' ? 'skipped' : 'pending'

  const sourceUrl = str(r.source_url) ?? str(rawPayload.source_url) ?? str(rawPayload.post_url) ?? str(rawPayload.channel_url) ?? str(rawPayload.url)
  const payload: GrowthTaskPayload = {
    ...(str(rawPayload.ask_ai_prompt) ?? str(r.ask_ai_prompt) ? { ask_ai_prompt: str(rawPayload.ask_ai_prompt) ?? str(r.ask_ai_prompt) } : {}),
    ...(str(rawPayload.platform) ?? str(r.platform) ? { platform: str(rawPayload.platform) ?? str(r.platform) } : {}),
    ...(str(rawPayload.intent) ?? str(r.intent) ? { intent: str(rawPayload.intent) ?? str(r.intent) } : {}),
    ...(str(rawPayload.intent_label) ? { intent_label: str(rawPayload.intent_label) } : {}),
    ...(str(rawPayload.author) ? { author: str(rawPayload.author) } : {}),
    ...(str(rawPayload.post_title) ? { post_title: str(rawPayload.post_title) } : {}),
    ...(str(rawPayload.post_summary) ?? str(rawPayload.excerpt) ?? str(r.summary) ? { post_summary: str(rawPayload.post_summary) ?? str(rawPayload.excerpt) ?? str(r.summary) } : {}),
    ...(str(rawPayload.why_reply) ? { why_reply: str(rawPayload.why_reply) } : {}),
    ...(sourceUrl ? { source_url: sourceUrl } : {}),
    ...(str(rawPayload.reply_draft) ?? str(r.reply_draft) ? { reply_draft: str(rawPayload.reply_draft) ?? str(r.reply_draft) } : {}),
    ...(str(rawPayload.published_at) ? { published_at: str(rawPayload.published_at) } : {}),
    ...(str(rawPayload.keyword) ?? str(rawPayload.target_keyword) ? { keyword: str(rawPayload.keyword) ?? str(rawPayload.target_keyword) } : {}),
    ...(num(rawPayload.search_volume) !== undefined || rawPayload.search_volume === null ? { search_volume: num(rawPayload.search_volume) ?? null } : {}),
    ...(num(rawPayload.kd) !== undefined || rawPayload.kd === null ? { kd: num(rawPayload.kd) ?? null } : {}),
    ...(str(rawPayload.page_type) ? { page_type: str(rawPayload.page_type) } : {}),
    ...(str(rawPayload.suggested_title) ?? str(rawPayload.title) ? { suggested_title: str(rawPayload.suggested_title) ?? str(rawPayload.title) } : {}),
    ...(str(rawPayload.suggested_h1) ?? str(rawPayload.h1) ? { suggested_h1: str(rawPayload.suggested_h1) ?? str(rawPayload.h1) } : {}),
    ...(Array.isArray(rawPayload.pain_quotes) ? { pain_quotes: strList(rawPayload.pain_quotes) } : {}),
    ...(str(rawPayload.channel) ? { channel: str(rawPayload.channel) } : {}),
    ...(str(rawPayload.channel_url) ?? sourceUrl ? { channel_url: str(rawPayload.channel_url) ?? sourceUrl } : {}),
    ...(str(rawPayload.expected_benefit) ?? str(rawPayload.benefit) ? { expected_benefit: str(rawPayload.expected_benefit) ?? str(rawPayload.benefit) } : {}),
    ...(str(rawPayload.pitch_copy) ?? str(rawPayload.copy) ?? str(rawPayload.description_copy) ? { pitch_copy: str(rawPayload.pitch_copy) ?? str(rawPayload.copy) ?? str(rawPayload.description_copy) } : {}),
  }

  return {
    id: String(r.id ?? ''),
    type,
    bucket,
    ...(num(r.day) !== undefined ? { day: num(r.day) } : {}),
    ...(num(r.priority) !== undefined ? { priority: num(r.priority) } : {}),
    title: str(r.title) ?? payload.post_title ?? payload.keyword ?? payload.channel ?? 'Growth task',
    ...(str(r.summary) ? { summary: str(r.summary) } : {}),
    status,
    ...(sourceUrl ? { source_url: sourceUrl } : {}),
    ...(str(r.result_url) ? { result_url: str(r.result_url) } : {}),
    ...(str(r.completed_at) ? { completed_at: str(r.completed_at) } : {}),
    payload,
  }
}

export function readRoadmapReport(raw: unknown, fallbackSubject = ''): GrowthRoadmapReport | null {
  if (!raw || typeof raw !== 'object') return null
  const r = asRecord(raw)
  const content = r.content && typeof r.content === 'object' ? asRecord(r.content) : r.report && typeof r.report === 'object' ? asRecord(r.report) : r
  const metricsRaw = Array.isArray(content.metrics) ? content.metrics : Array.isArray(content.criteria) ? content.criteria : []
  const metrics: GrowthRoadmapMetric[] = metricsRaw
    .map((m): GrowthRoadmapMetric | null => {
      const row = asRecord(m)
      const label = str(row.label) ?? str(row.name)
      const value = str(row.value) ?? (num(row.value) !== undefined ? String(row.value) : undefined)
      if (!label || !value) return null
      const tone = row.tone === 'good' || row.tone === 'warn' || row.tone === 'bad' ? row.tone : undefined
      return { label, value, ...(str(row.note) ? { note: str(row.note) } : {}), ...(tone ? { tone } : {}) }
    })
    .filter((m): m is GrowthRoadmapMetric => m !== null)

  const phasesRaw = Array.isArray(content.phases) ? content.phases : Array.isArray(content.roadmap) ? content.roadmap : []
  const phases: GrowthRoadmapPhase[] = phasesRaw
    .map((p): GrowthRoadmapPhase | null => {
      const row = asRecord(p)
      const phase = str(row.phase) ?? str(row.title) ?? str(row.name)
      if (!phase) return null
      return {
        phase,
        days: str(row.days) ?? str(row.range) ?? '',
        focus: str(row.focus) ?? str(row.summary) ?? '',
        ...(str(row.mix) ? { mix: str(row.mix) } : {}),
        goals: strList(row.goals ?? row.actions ?? row.milestones),
      }
    })
    .filter((p): p is GrowthRoadmapPhase => p !== null)

  const doList = strList(content.do_list ?? content.dos ?? content.should_do)
  const dontList = strList(content.dont_list ?? content.donts ?? content.avoid)
  const summary = str(content.summary) ?? str(content.headline) ?? str(r.headline) ?? ''
  if (!summary && metrics.length === 0 && doList.length === 0 && phases.length === 0) return null

  return {
    id: String(r.id ?? content.id ?? 'growth-roadmap'),
    kind: 'growth_roadmap',
    subject: str(r.subject) ?? str(content.subject) ?? fallbackSubject,
    stage: str(content.stage) ?? str(r.stage) ?? 'launch',
    ...(str(content.stage_label) ?? str(r.stage_label) ? { stage_label: str(content.stage_label) ?? str(r.stage_label) } : {}),
    day: num(content.day) ?? num(r.day) ?? 1,
    total_days: num(content.total_days) ?? num(r.total_days) ?? 90,
    ...(str(content.mix_label) ?? str(r.mix_label) ? { mix_label: str(content.mix_label) ?? str(r.mix_label) } : {}),
    summary,
    metrics,
    do_list: doList,
    dont_list: dontList,
    phases,
    ...(str(r.share_id) ? { share_id: str(r.share_id) } : {}),
    ...(str(r.created_at) ? { created_at: str(r.created_at) } : {}),
  }
}

export function readMonitorState(raw: unknown): GrowthMonitorState | null {
  if (!raw || typeof raw !== 'object') return null
  const r = asRecord(raw)
  const statusRaw = str(r.status)
  const enabled = typeof r.enabled === 'boolean' ? r.enabled : statusRaw === 'active' || statusRaw === 'paused'
  const status: GrowthMonitorState['status'] =
    statusRaw === 'active' || statusRaw === 'paused' || statusRaw === 'inactive'
      ? statusRaw
      : enabled
        ? 'active'
        : 'inactive'
  const channels = (Array.isArray(r.channels) ? r.channels : [])
    .filter((c): c is GrowthMonitorChannel => typeof c === 'string' && (MONITOR_CHANNELS as readonly string[]).includes(c))
  const parsedTime = parsePushTime(str(r.time) ?? str(r.push_time), num(r.hour) ?? 9, num(r.minute) ?? 0)
  return {
    ...(str(r.id) ?? str(r.monitor_id) ? { id: str(r.id) ?? str(r.monitor_id) } : {}),
    enabled,
    status,
    channels: channels.length > 0 ? channels : ['email'],
    time: parsedTime.time,
    hour: parsedTime.hour,
    minute: parsedTime.minute,
    timezone: str(r.timezone) ?? 'Asia/Shanghai',
    ...(str(r.strategy_summary) ? { strategy_summary: str(r.strategy_summary) } : {}),
    next_run_at: str(r.next_run_at) ?? null,
  }
}

export function readWorkspace(raw: unknown): GrowthWorkspace {
  const r = asRecord(raw)
  const profile = readProfile(r.profile)
  const plan = asRecord(r.plan)
  const statsRaw = asRecord(r.stats ?? r.counters ?? r.progress)
  const todayRaw = Array.isArray(r.today_tasks) ? r.today_tasks : Array.isArray(r.daily_tasks) ? r.daily_tasks : []
  const weeklyRaw = Array.isArray(r.weekly_tasks) ? r.weekly_tasks : []
  const completedRaw = Array.isArray(r.completed_tasks) ? r.completed_tasks : []

  // If the API returns a single flat `tasks` array, partition it cleanly.
  const flatRaw = Array.isArray(r.tasks) ? r.tasks : []
  const parsedToday = todayRaw.map((item) => readTask(item, 'today'))
  const parsedWeekly = weeklyRaw.map((item) => readTask(item, 'weekly'))
  const parsedCompleted = completedRaw.map((item) => readTask(item, 'today'))

  if (parsedToday.length === 0 && parsedWeekly.length === 0 && parsedCompleted.length === 0 && flatRaw.length > 0) {
    for (const item of flatRaw) {
      const task = readTask(item)
      if (task.status === 'completed') parsedCompleted.push(task)
      else if (task.status === 'pending') {
        if (task.bucket === 'weekly') parsedWeekly.push(task)
        else parsedToday.push(task)
      }
    }
  }

  const monitor = readMonitorState(r.monitor ?? r.growth_monitor)
  const previewRaw = asRecord(r.day2_preview ?? r.next_day_preview)
  const day = num(r.day) ?? num(plan.day) ?? num(plan.current_day) ?? 1
  const totalDays = num(r.total_days) ?? num(plan.total_days) ?? 90
  const roadmap = readRoadmapReport(r.roadmap ?? r.diagnosis_report ?? r.report, profile?.product_name ?? '')
  const reportId = str(r.report_id) ?? str(plan.report_id) ?? roadmap?.id

  return {
    profile,
    day,
    total_days: totalDays,
    stage: str(r.stage) ?? str(plan.stage) ?? roadmap?.stage ?? 'launch',
    ...(str(r.stage_label) ?? str(plan.stage_label) ?? roadmap?.stage_label ? { stage_label: str(r.stage_label) ?? str(plan.stage_label) ?? roadmap?.stage_label } : {}),
    ...(str(r.mix_label) ?? str(plan.mix_label) ?? roadmap?.mix_label ? { mix_label: str(r.mix_label) ?? str(plan.mix_label) ?? roadmap?.mix_label } : {}),
    stats: {
      completed_tasks: num(statsRaw.completed_tasks) ?? parsedCompleted.length,
      replied_leads: num(statsRaw.replied_leads) ?? parsedCompleted.filter((t) => t.type === 'social_reply' || t.type === 'brand_mention').length,
      published_seo_pages: num(statsRaw.published_seo_pages) ?? parsedCompleted.filter((t) => t.type === 'seo_page').length,
    },
    today_tasks: parsedToday.filter((t) => t.status === 'pending'),
    weekly_tasks: parsedWeekly.filter((t) => t.status === 'pending'),
    completed_tasks: [
      ...parsedCompleted,
      ...parsedToday.filter((t) => t.status === 'completed'),
      ...parsedWeekly.filter((t) => t.status === 'completed'),
    ].filter((task, idx, arr) => arr.findIndex((other) => other.id === task.id) === idx),
    day2_preview: {
      day: num(previewRaw.day) ?? Math.min(totalDays, day + 1),
      refresh_time: str(previewRaw.refresh_time) ?? monitor?.time ?? '09:00',
      ...(str(previewRaw.summary) ? { summary: str(previewRaw.summary) } : {}),
      ...(num(previewRaw.expected_social_count) !== undefined ? { expected_social_count: num(previewRaw.expected_social_count) } : {}),
      ...(num(previewRaw.expected_seo_count) !== undefined ? { expected_seo_count: num(previewRaw.expected_seo_count) } : {}),
    },
    monitor,
    ...(reportId ? { report_id: reportId } : {}),
    roadmap,
  }
}

/* ---------- Demo data (for DEMO_MODE previews & tests) ---------- */

let demoWorkspaceState: GrowthWorkspace | null = null
let demoReplacementCounter = 0

function makeDemoRoadmap(profile: GrowthProfile, locale: Locale): GrowthRoadmapReport {
  const zh = locale === 'zh'
  const product = profile.product_name || 'PagePulse'
  const comp1 = profile.competitors[0] || 'pingward.com'
  const comp2 = profile.competitors[1] || 'statuscake.com'
  return {
    id: 'rpt_demo_growth_roadmap',
    kind: 'growth_roadmap',
    subject: product,
    stage: 'launch',
    stage_label: zh ? '起步期' : 'Launch Stage',
    day: 1,
    total_days: 90,
    mix_label: zh ? '70% 社媒截流 + 30% 长尾页' : '70% Social Intercept + 30% Long-Tail SEO',
    summary: zh
      ? `${product} 当前处于冷启动起步期（DR 偏低、品牌搜索尚未起量），前 30 天不要死磕高难度行业大词，应把 70% 精力聚焦在截流 ${comp1} / ${comp2} 的近期吐槽与替代需求帖，同时用 30% 精力上线低竞争对比长尾页与首批高权重目录外链。`
      : `${product} is in the Launch Stage (early domain authority, low brand search). For the first 30 days, skip high-KD head terms—spend 70% of effort intercepting high-intent ${comp1}/${comp2} switching posts and 30% shipping low-KD comparison pages + directory backlinks.`,
    metrics: [
      { label: zh ? '当前阶段判据' : 'Current Stage', value: zh ? '起步期 (0→1)' : 'Launch (0→1)', note: zh ? '自然搜索收录 < 20 页，优先快速验证首批付费用户' : '<20 indexed pages; prioritize first paying customers fast', tone: 'warn' },
      { label: zh ? '近 7 天竞品吐槽帖' : 'Competitor Complaints (7d)', value: zh ? '14 条高意向' : '14 high-intent', note: zh ? `主要集中在 ${comp1} 定价与告警延迟` : `Focused on ${comp1} pricing & alert delays`, tone: 'good' },
      { label: zh ? '可攻破低难度长尾词' : 'Winnable Long-Tail Keywords', value: zh ? '8 个 (KD < 22)' : '8 terms (KD < 22)', note: zh ? '对比页与替代词商业意图极强' : 'High commercial intent alternative/vs pages', tone: 'good' },
      { label: zh ? '域名权重 & 外链基础' : 'Domain Authority Base', value: 'DR 11', note: zh ? '建议本周补充 2–3 条高权重目录外链' : 'Add 2–3 high-DR launch directories this week', tone: 'warn' },
    ],
    do_list: zh
      ? [
          `每天回复 2–3 条 Reddit / X 上抱怨 ${comp1} 或求推荐替代工具的真实帖子（先共情再给方案）`,
          `上线「${product} vs ${comp1}」与「Best ${comp1} Alternative」两张低竞争对比落地页`,
          '提交到 AlternativeTo、BetaList 等带 Dofollow 外链与精准早期用户的产品目录',
          '把每条高赞社媒痛点原话直接写成落地页 H2 与 FAQ，提升搜索转化率',
        ]
      : [
          `Reply to 2–3 real Reddit / X posts complaining about ${comp1} or asking for alternatives daily`,
          `Ship "${product} vs ${comp1}" and "Best ${comp1} Alternative" low-KD comparison landing pages`,
          'Submit to AlternativeTo & BetaList for early high-DR backlinks and qualified early adopters',
          'Turn real complaint quotes from social threads into your landing page H2s and FAQs',
        ],
    dont_list: zh
      ? [
          '不要在起步期花几周写泛泛的行业科普长文（DR 不足很难排进前 3 页）',
          '不要在 Reddit / HN 回复里直接甩硬广链接，容易被删帖封号',
          '不要在没有自然转化验证前盲目烧钱投 Google Ads 大词',
        ]
      : [
          'Do not spend weeks writing broad top-of-funnel blog posts before building domain authority',
          'Do not drop raw promotional links in Reddit / HN comments without genuine context',
          'Do not burn budget on competitive Google Ads head terms before validating organic conversion',
        ],
    phases: [
      {
        phase: zh ? '阶段一 · 社媒截流破冰' : 'Phase 1 · Social Intercept',
        days: 'Day 1–30',
        focus: zh ? '拿到首批 20–50 个精准试用与种子付费用户' : 'Win your first 20–50 qualified trials & paying users',
        mix: zh ? '70% 社媒截流 + 30% 长尾页/外链' : '70% Social + 30% SEO/Backlinks',
        goals: zh
          ? ['每日完成 2–3 条高意向竞品吐槽/替代帖回复', '上线 4 个竞品对比与痛点长尾落地页', '完成 5 个高质量产品目录提交，将 DR 提升至 20+']
          : ['Reply to 2–3 high-intent switching/complaint posts daily', 'Publish 4 competitor alternative & pain landing pages', 'Submit to 5 directories to lift DR above 20'],
      },
      {
        phase: zh ? '阶段二 · 长尾词复利放量' : 'Phase 2 · Long-Tail Compounding',
        days: 'Day 31–60',
        focus: zh ? '把验证过的高转化社媒痛点批量转化为 SEO 资产' : 'Turn validated social pain points into compounding SEO pages',
        mix: zh ? '50% 社媒截流 + 50% 长尾内容' : '50% Social + 50% SEO',
        goals: zh
          ? ['围绕高转化场景扩展 10 个长尾方案页', '追踪品牌提及并收集首批用户案例与背书', '持续盯紧竞品调价/故障窗口第一时间截流']
          : ['Expand 10 scenario-specific long-tail pages', 'Track brand mentions and turn wins into social proof', 'Intercept competitor pricing/outage windows in real time'],
      },
      {
        phase: zh ? '阶段三 · 品牌心智与规模增长' : 'Phase 3 · Brand & Scale',
        days: 'Day 61–90',
        focus: zh ? '抢占品类核心词，建立每日自动获客飞轮' : 'Capture category terms and run an automated daily growth flywheel',
        mix: zh ? '30% 社媒截流 + 70% SEO/生态' : '30% Social + 70% SEO/Ecosystem',
        goals: zh
          ? ['冲击品类核心对比词与工具词首页排名', '建立竞品动态 + 品牌舆情自动化监控体系', '复盘 90 天 ROI，锁定最高转化渠道加倍投入']
          : ['Rank on page 1 for category comparison & tool keywords', 'Run automated competitor & brand mention monitoring', 'Double down on highest-ROI channels from 90-day attribution'],
      },
    ],
    created_at: new Date().toISOString(),
  }
}

function makeDemoWorkspace(profile: GrowthProfile, locale: Locale): GrowthWorkspace {
  const zh = locale === 'zh'
  const product = profile.product_name || 'PagePulse'
  const domain = profile.domain || extractDomain(profile.url) || 'pagepulse.dev'
  const comp1 = profile.competitors[0] || 'pingward.com'
  const comp2 = profile.competitors[1] || 'statuscake.com'
  const comp1Name = comp1.split('.')[0].replace(/^./, (c) => c.toUpperCase())
  const comp2Name = comp2.split('.')[0].replace(/^./, (c) => c.toUpperCase())
  const roadmap = makeDemoRoadmap(profile, locale)

  return {
    profile,
    day: 1,
    total_days: 90,
    stage: 'launch',
    stage_label: roadmap.stage_label,
    mix_label: roadmap.mix_label,
    stats: { completed_tasks: 0, replied_leads: 0, published_seo_pages: 0 },
    today_tasks: [
      {
        id: 'gtask_demo_social_1',
        type: 'social_reply',
        bucket: 'today',
        day: 1,
        priority: 1,
        title: zh
          ? `Reddit r/SaaS：用户吐槽 ${comp1Name} 涨价太狠，正在找轻量替代品`
          : `Reddit r/SaaS: User frustrated with ${comp1Name} price hike, looking for a lighter alternative`,
        status: 'pending',
        source_url: 'https://www.reddit.com/r/SaaS/',
        payload: {
          platform: 'reddit',
          intent: 'switching',
          intent_label: zh ? '找替代品 · 高意向' : 'Seeking Alternative · High Intent',
          author: 'u/indie_shipper',
          post_title: `${comp1Name} just doubled our bill — any simpler alternative for a small SaaS?`,
          post_summary: zh
            ? `发帖人表示团队只有 3 个人，${comp1Name} 续费涨价到 $89/月 且配置繁琐，希望找一个 5 分钟就能上手、支持告警和公开状态页的工具。`
            : `A 3-person SaaS team says ${comp1Name} renewal jumped to $89/mo with bloated setup. Looking for something simple that sets up in 5 minutes.`,
          why_reply: zh ? '明确提出预算与痛点，评论区目前仅 3 条回复，窗口极佳。' : 'Explicit budget & pain point with only 3 replies so far.',
          source_url: 'https://www.reddit.com/r/SaaS/',
          reply_draft: `Totally feel you on the pricing creep — we hit the same wall when our side project outgrew the basic tier on ${comp1Name}.\n\nIf you just need fast setup without enterprise bloat, happy to share what we built at ${product} (${domain}). It takes ~3 minutes to connect and keeps pricing predictable for small teams. Either way, definitely check whether you actually need multi-region checks before paying for a higher tier!`,
          published_at: new Date(Date.now() - 2 * 3600_000).toISOString(),
        },
      },
      {
        id: 'gtask_demo_social_2',
        type: 'brand_mention',
        bucket: 'today',
        day: 1,
        priority: 2,
        title: zh
          ? `X (Twitter)：独立开发者询问 ${comp2Name} 延迟告警问题，求推荐替代方案`
          : `X (Twitter): Indie founder asking about ${comp2Name} alert delays & alternatives`,
        status: 'pending',
        source_url: 'https://x.com/search?q=alternative',
        payload: {
          platform: 'x',
          intent: 'complaint',
          intent_label: zh ? '竞品吐槽' : 'Competitor Complaint',
          author: '@alexbuilds',
          post_title: `Anyone else seeing 10-min alert delays on ${comp2Name} lately? Need a backup.`,
          post_summary: zh
            ? `作者上线新版本期间遇到 10 分钟告警延迟，导致客户先发现故障，正在征集稳定、响应快的替代工具。`
            : `Founder experienced a 10-minute alert delay during launch and customers noticed first. Asking followers for reliable alternatives.`,
          why_reply: zh ? '痛点直击产品核心卖点，作者粉丝多为同类独立开发者。' : 'Direct pain match with high-relevance founder audience.',
          source_url: 'https://x.com/search?q=alternative',
          reply_draft: `Ouch, finding out from customers first is the worst. We ran into silent delays too and ended up wiring dual-region checks in ${product} (${domain}) specifically to catch sub-minute drops. Happy to set up a free check for you if you want a backup alongside ${comp2Name}.`,
          published_at: new Date(Date.now() - 5 * 3600_000).toISOString(),
        },
      },
      {
        id: 'gtask_demo_social_3',
        type: 'social_reply',
        bucket: 'today',
        day: 1,
        priority: 3,
        title: zh
          ? `Hacker News：Ask HN 讨论小团队最省心的增长与监控工具栈`
          : `Hacker News: Ask HN thread on lean tooling stacks for small SaaS teams`,
        status: 'pending',
        source_url: 'https://news.ycombinator.com/',
        payload: {
          platform: 'hn',
          intent: 'recommendation',
          intent_label: zh ? '求推荐' : 'Recommendation',
          author: 'pg_builder',
          post_title: 'Ask HN: What lightweight stack do you use for small SaaS ops in 2026?',
          post_summary: zh
            ? `楼主征集 5 人以内团队最实用的轻量工具组合，强调不想维护复杂自建脚本。`
            : `OP asks for practical lightweight tooling for sub-5 person teams without maintaining custom scripts.`,
          why_reply: zh ? 'HN 精准开发者流量，客观分享实操经验容易收获高质量注册。' : 'High-trust HN developer audience; pragmatic sharing converts well.',
          source_url: 'https://news.ycombinator.com/',
          reply_draft: `For sub-5 person teams, the rule that saved us most time was eliminating self-hosted maintenance wherever a cheap SaaS exists. We built ${product} (${domain}) after our cron scripts silently died twice — keeping setup under 5 minutes made a huge difference. Curious what stack you are running for billing and support too.`,
          published_at: new Date(Date.now() - 8 * 3600_000).toISOString(),
        },
      },
    ],
    weekly_tasks: [
      {
        id: 'gtask_demo_seo_1',
        type: 'seo_page',
        bucket: 'weekly',
        day: 1,
        priority: 4,
        title: zh ? `上线「${comp1Name} Alternative」低竞争对比页` : `Ship "${comp1Name} Alternative" low-KD comparison page`,
        status: 'pending',
        payload: {
          keyword: `${comp1.split('.')[0]} alternative for small teams`,
          search_volume: 1300,
          kd: 18,
          page_type: zh ? '竞品对比落地页 (Alternative Page)' : 'Competitor Alternative Page',
          suggested_title: `Best ${comp1Name} Alternative for Small Teams (2026) — ${product}`,
          suggested_h1: `Looking for a simpler, fairly-priced ${comp1Name} alternative?`,
          pain_quotes: [
            `"${comp1Name} doubled our bill once we added a third teammate." — Reddit r/SaaS`,
            `"Spent 2 hours configuring simple alerts that should take 5 minutes." — X`,
            `"We just want clear pricing and fast notifications, not an enterprise suite." — HN`,
          ],
        },
      },
      {
        id: 'gtask_demo_backlink_1',
        type: 'backlink_promo',
        bucket: 'weekly',
        day: 1,
        priority: 5,
        title: zh ? `提交 ${product} 到 AlternativeTo 获取首批高权重外链` : `Submit ${product} to AlternativeTo for early high-DR backlink`,
        status: 'pending',
        source_url: 'https://alternativeto.net/',
        payload: {
          channel: 'AlternativeTo',
          channel_url: 'https://alternativeto.net/',
          expected_benefit: zh ? 'DR 80 权威目录外链 + 竞品替代精准搜索流量' : 'DR 80 directory backlink + high-intent alternative traffic',
          pitch_copy: `${product} (${domain}) is a lightweight, fast-setup alternative to ${comp1Name} and ${comp2Name}. ${profile.one_liner || 'Built for indie founders and lean teams who want reliable results without enterprise pricing.'}`,
        },
      },
    ],
    completed_tasks: [],
    day2_preview: {
      day: 2,
      refresh_time: '09:00',
      summary: zh ? '预计 2 条新竞品吐槽帖 + 1 个长尾页选题' : 'Est. 2 new competitor complaint threads + 1 long-tail SEO topic',
      expected_social_count: 2,
      expected_seo_count: 1,
    },
    monitor: null,
    report_id: roadmap.id,
    roadmap,
  }
}

function makeDemoReplacement(locale: Locale, profile: GrowthProfile | null): GrowthTask {
  demoReplacementCounter += 1
  const zh = locale === 'zh'
  const product = profile?.product_name || 'PagePulse'
  const domain = profile?.domain || 'pagepulse.dev'
  const comp = profile?.competitors[0] || 'pingward.com'
  const compName = comp.split('.')[0].replace(/^./, (c) => c.toUpperCase())
  return {
    id: `gtask_demo_replace_${demoReplacementCounter}`,
    type: 'social_reply',
    bucket: 'today',
    day: 1,
    priority: 10 + demoReplacementCounter,
    title: zh
      ? `Reddit r/Entrepreneur：新补位潜客帖 — 寻找比 ${compName} 更易用的方案`
      : `Reddit r/Entrepreneur: Replacement lead — looking for an easier alternative to ${compName}`,
    status: 'pending',
    source_url: 'https://www.reddit.com/r/Entrepreneur/',
    payload: {
      platform: 'reddit',
      intent: 'recommendation',
      intent_label: zh ? '求推荐 · 补位任务' : 'Recommendation · Replacement',
      author: 'u/lean_founder_26',
      post_title: `What are you using instead of ${compName}? Setup feels way too heavy`,
      post_summary: zh
        ? `新抓取的高意向帖：创业者反映 ${compName} 学习成本太高，希望找一个开箱即用的替代产品。`
        : `Fresh lead: founder says ${compName} has too much setup friction and wants an out-of-the-box alternative.`,
      why_reply: zh ? '刚发布 3 小时内，尚未出现竞品官方回复。' : 'Posted under 3h ago with no competing vendor replies yet.',
      source_url: 'https://www.reddit.com/r/Entrepreneur/',
      reply_draft: `We heard this exact frustration from a few founders switching off ${compName}. If you want something lightweight that works out of the box, take a look at ${product} (${domain}) — happy to share how we keep onboarding under 3 minutes.`,
      published_at: new Date(Date.now() - 3 * 3600_000).toISOString(),
    },
  }
}

/* ---------- API Calls ---------- */

const isNotFound = (error: unknown) => (error instanceof ApiError && error.status === 404) || errorCode(error) === 'NOT_FOUND'

/** GET /growth/profile */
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

/** POST /growth/profile/analyze */
export async function analyzeGrowthProfile(url: string, locale: Locale = 'zh'): Promise<GrowthProfileAnalysis> {
  const normalized = normalizeWebsiteUrl(url) || url.trim()
  if (DEMO_MODE) {
    await new Promise((resolve) => setTimeout(resolve, 650))
    const domain = extractDomain(normalized) || 'yourproduct.com'
    const brand = domain.split('.')[0].replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
    return {
      url: normalized,
      domain,
      product_name: brand,
      one_liner:
        locale === 'zh'
          ? `面向独立开发者与小团队的 ${brand}，帮你更快解决核心工作流痛点`
          : `${brand} helps indie founders and lean teams streamline their core workflow fast`,
      competitors: ['pingward.com', 'statuscake.com', 'betterstack.com'],
      suggested_goal: locale === 'zh' ? '90 天内拿到首批 100 个自然增长付费用户' : 'Acquire first 100 organic paying customers in 90 days',
    }
  }
  const data = await apiClient.post<unknown>('/growth/profile/analyze', { url: normalized, locale })
  return readAnalysis(data, normalized)
}

/** PUT /growth/profile */
export async function saveGrowthProfile(input: SaveGrowthProfileInput): Promise<GrowthProfile> {
  const payload = {
    url: normalizeWebsiteUrl(input.url) || input.url.trim(),
    product_name: input.product_name.trim(),
    one_liner: input.one_liner.trim(),
    competitors: input.competitors.map(extractDomain).filter(Boolean).slice(0, 5),
    ...(input.goal?.trim() ? { goal: input.goal.trim() } : {}),
    ...(input.locale ? { locale: input.locale } : {}),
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
  return readProfile(data) ?? { ...payload, domain: extractDomain(payload.url) }
}

/** POST /growth/diagnose */
export async function diagnoseGrowth(input: { profile_id?: string; locale?: Locale } = {}): Promise<GrowthWorkspace> {
  const locale = input.locale ?? 'zh'
  if (DEMO_MODE) {
    await new Promise((resolve) => setTimeout(resolve, 1800))
    const profile = demoWorkspaceState?.profile ?? {
      id: 'gprof_demo_1',
      url: 'https://pagepulse.dev',
      domain: 'pagepulse.dev',
      product_name: 'PagePulse',
      one_liner: locale === 'zh' ? '面向独立开发者的轻量可用性监控与状态页' : 'Lightweight uptime monitoring and status pages for indie founders',
      competitors: ['pingward.com', 'statuscake.com'],
    }
    demoWorkspaceState = makeDemoWorkspace(profile, locale)
    return demoWorkspaceState
  }
  const data = await apiClient.post<unknown>('/growth/diagnose', {
    ...(input.profile_id ? { profile_id: input.profile_id } : {}),
    ...(input.locale ? { locale: input.locale } : {}),
  })
  return readWorkspace(data)
}

/** GET /growth/workspace */
export function getGrowthWorkspace(locale: Locale = 'zh'): Promise<GrowthWorkspace | null> {
  return demoOr(
    () => demoWorkspaceState,
    async () => {
      try {
        const data = await apiClient.get<unknown>('/growth/workspace', { locale })
        const workspace = readWorkspace(data)
        return workspace.profile ? workspace : null
      } catch (error) {
        if (isNotFound(error)) return null
        throw error
      }
    },
  )
}

/** PATCH /growth/tasks/:id */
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
      ...(body.result_url ? { result_url: body.result_url } : {}),
      ...(input.status === 'completed' ? { completed_at: new Date().toISOString() } : {}),
    }
    let replacement: GrowthTask | null = null
    if (input.status === 'skipped') {
      replacement = makeDemoReplacement(locale, demoWorkspaceState.profile)
      demoWorkspaceState = {
        ...demoWorkspaceState,
        today_tasks: demoWorkspaceState.today_tasks.map((t) => (t.id === id ? replacement! : t)),
        weekly_tasks: demoWorkspaceState.weekly_tasks.filter((t) => t.id !== id),
      }
    } else {
      const nextToday = demoWorkspaceState.today_tasks.filter((t) => t.id !== id)
      const nextWeekly = demoWorkspaceState.weekly_tasks.filter((t) => t.id !== id)
      const nextCompleted = [updated, ...demoWorkspaceState.completed_tasks]
      const nextStats: GrowthStats = {
        completed_tasks: demoWorkspaceState.stats.completed_tasks + 1,
        replied_leads: demoWorkspaceState.stats.replied_leads + (found.type === 'social_reply' || found.type === 'brand_mention' ? 1 : 0),
        published_seo_pages: demoWorkspaceState.stats.published_seo_pages + (found.type === 'seo_page' ? 1 : 0),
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
      completed_day1: demoWorkspaceState.day === 1 && demoWorkspaceState.today_tasks.length === 0,
    }
  }
  const data = await apiClient.patch<unknown>(`/growth/tasks/${segment(id)}`, body)
  const r = asRecord(data)
  const task = readTask(r.task ?? r)
  const replacement = r.replacement_task && typeof r.replacement_task === 'object' ? readTask(r.replacement_task, task.bucket) : null
  const statsRaw = r.stats && typeof r.stats === 'object' ? asRecord(r.stats) : null
  return {
    task,
    replacement_task: replacement,
    ...(statsRaw
      ? {
          stats: {
            completed_tasks: num(statsRaw.completed_tasks) ?? 0,
            replied_leads: num(statsRaw.replied_leads) ?? 0,
            published_seo_pages: num(statsRaw.published_seo_pages) ?? 0,
          },
        }
      : {}),
    ...(typeof r.completed_day1 === 'boolean' ? { completed_day1: r.completed_day1 } : {}),
  }
}

/** POST /growth/monitor/enable */
export async function enableGrowthMonitor(input: EnableGrowthMonitorInput): Promise<GrowthMonitorState> {
  const parsed = parsePushTime(input.time, input.hour, input.minute)
  const payload = {
    channels: input.channels,
    time: parsed.time,
    hour: parsed.hour,
    minute: parsed.minute,
    timezone: input.timezone,
    ...(input.locale ? { locale: input.locale } : {}),
  }
  if (DEMO_MODE) {
    await new Promise((resolve) => setTimeout(resolve, 400))
    const monitor: GrowthMonitorState = {
      id: 'gmon_demo_1',
      enabled: true,
      status: 'active',
      channels: payload.channels,
      time: parsed.time,
      hour: parsed.hour,
      minute: parsed.minute,
      timezone: payload.timezone,
      next_run_at: new Date(Date.now() + 18 * 3600_000).toISOString(),
    }
    if (demoWorkspaceState) {
      demoWorkspaceState = {
        ...demoWorkspaceState,
        monitor,
        day2_preview: { ...demoWorkspaceState.day2_preview, refresh_time: parsed.time },
      }
    }
    return monitor
  }
  const data = await apiClient.post<unknown>('/growth/monitor/enable', payload)
  const r = asRecord(data)
  return (
    readMonitorState(r.monitor ?? r) ?? {
      enabled: true,
      status: 'active',
      channels: payload.channels,
      time: parsed.time,
      hour: parsed.hour,
      minute: parsed.minute,
      timezone: payload.timezone,
      next_run_at: null,
    }
  )
}

/** PATCH /growth/monitor */
export async function updateGrowthMonitor(input: UpdateGrowthMonitorInput): Promise<GrowthMonitorState> {
  const parsed = input.time !== undefined || input.hour !== undefined ? parsePushTime(input.time, input.hour ?? 9, input.minute ?? 0) : null
  const payload = {
    ...(input.channels ? { channels: input.channels } : {}),
    ...(parsed ? { time: parsed.time, hour: parsed.hour, minute: parsed.minute } : {}),
    ...(input.timezone ? { timezone: input.timezone } : {}),
    ...(input.status ? { status: input.status } : {}),
  }
  if (DEMO_MODE) {
    await new Promise((resolve) => setTimeout(resolve, 300))
    const current = demoWorkspaceState?.monitor ?? {
      id: 'gmon_demo_1',
      enabled: true,
      status: 'active' as const,
      channels: ['email' as GrowthMonitorChannel],
      time: '09:00',
      hour: 9,
      minute: 0,
      timezone: 'Asia/Shanghai',
    }
    const next: GrowthMonitorState = {
      ...current,
      ...(payload.channels ? { channels: payload.channels } : {}),
      ...(parsed ? { time: parsed.time, hour: parsed.hour, minute: parsed.minute } : {}),
      ...(payload.timezone ? { timezone: payload.timezone } : {}),
      ...(payload.status ? { status: payload.status, enabled: payload.status === 'active' } : {}),
    }
    if (demoWorkspaceState) {
      demoWorkspaceState = {
        ...demoWorkspaceState,
        monitor: next,
        day2_preview: { ...demoWorkspaceState.day2_preview, refresh_time: next.time },
      }
    }
    return next
  }
  const data = await apiClient.patch<unknown>('/growth/monitor', payload)
  const r = asRecord(data)
  return (
    readMonitorState(r.monitor ?? r) ?? {
      enabled: payload.status !== 'paused',
      status: payload.status ?? 'active',
      channels: payload.channels ?? ['email'],
      time: parsed?.time ?? '09:00',
      hour: parsed?.hour ?? 9,
      minute: parsed?.minute ?? 0,
      timezone: payload.timezone ?? 'Asia/Shanghai',
      next_run_at: null,
    }
  )
}

/** Resets in-memory demo workspace state (for tests). */
export function resetDemoGrowthWorkspace(): void {
  demoWorkspaceState = null
  demoReplacementCounter = 0
}
