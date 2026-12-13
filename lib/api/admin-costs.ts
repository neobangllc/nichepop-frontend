/**
 * Admin cost breakdown & model pricing API client (`/api/v1/admin/costs/*`).
 * Uses relative imports to `../api` so unit tests under `tests/` can import it directly
 * without touching template-managed files (see `docs/template.md`).
 */

import { apiRequest } from "../api"

export type CostRangeParams = {
  days?: number
  from?: string
  to?: string
}

export type CostOverviewParams = CostRangeParams & {
  user_id?: string
}

export type CostAccountsParams = CostRangeParams & {
  query?: string
  include_guest?: boolean
  sort?: string
  page?: number
  limit?: number
}

export type CostConversationsParams = CostRangeParams & {
  user_id?: string
  guest_only?: boolean
  query?: string
  sort?: string
  page?: number
  limit?: number
}

export type CostReportsParams = CostRangeParams & {
  user_id?: string
  query?: string
  sort?: string
  page?: number
  limit?: number
}

export type CostMonitorsParams = CostRangeParams & {
  user_id?: string
  query?: string
  sort?: string
  page?: number
  limit?: number
}

export type CostRunsParams = CostRangeParams & {
  kind?: string
  status?: string
  user_id?: string
  conversation_id?: string
  report_id?: string
  monitor_id?: string
  provider?: string
  model_name?: string
  only_unpriced?: boolean
  page?: number
  limit?: number
}

export interface CostPageResult<T> {
  items: T[]
  total: number
  page: number
  limit: number
}

export interface CostOverviewTotals {
  runs: number
  input_tokens: number
  cached_input_tokens: number
  output_tokens: number
  total_tokens: number
  model_usd: number
  data_usd: number
  total_usd: number
  dataforseo_usd: number
  aisa_usd: number
  apify_usd: number
  net_credits: number
  unpriced_runs: number
  estimated_calls: number
}

export interface CostByKindItem {
  kind: string
  runs: number
  input_tokens?: number
  cached_input_tokens?: number
  output_tokens?: number
  total_tokens?: number
  model_usd: number
  data_usd: number
  total_usd: number
  unpriced_runs?: number
}

export interface CostByProviderItem {
  provider: string
  calls?: number
  cost_usd?: number
  total_usd?: number
  estimated_calls?: number
}

export interface CostDailyItem {
  date: string
  runs?: number
  model_usd?: number
  data_usd?: number
  total_usd?: number
  dataforseo_usd?: number
  aisa_usd?: number
  apify_usd?: number
}

export interface AdminCostOverview {
  totals: CostOverviewTotals
  by_kind: CostByKindItem[]
  by_provider: CostByProviderItem[]
  daily: CostDailyItem[]
}

export interface AccountCostItem {
  user_id: string
  is_guest: boolean
  email: string
  username: string
  plan: string
  runs: number
  chat_runs: number
  report_runs: number
  monitor_runs: number
  other_runs: number
  input_tokens: number
  cached_input_tokens: number
  output_tokens: number
  model_usd: number
  data_usd: number
  dataforseo_usd: number
  aisa_usd: number
  apify_usd: number
  total_usd: number
  credits_charged: number
  credits_refunded: number
  unpriced_runs: number
  last_finished_at: string | null
}

export interface ConversationCostItem {
  conversation_id: string
  title: string
  deleted: boolean
  user_id: string
  email: string
  is_guest: boolean
  requested_via: string
  runs: number
  input_tokens: number
  cached_input_tokens: number
  output_tokens: number
  model_usd: number
  data_usd: number
  dataforseo_usd: number
  aisa_usd: number
  apify_usd: number
  total_usd: number
  credits_net: number
  unpriced_runs: number
  last_finished_at: string | null
}

export interface CostDataCall {
  id: string | number
  provider: string
  endpoint: string
  status: string
  cost_usd: number
  cost_basis: string
  task_id: string
  duration_ms: number
  error: string
  called_at: string
}

export interface CostRunDetailItem {
  id: string | number
  kind: string
  ref_id: string
  detail: string
  model_provider: string
  model_name: string
  model_basis: string
  model_price_source: string
  input_tokens: number
  cached_input_tokens: number
  output_tokens: number
  model_usd: number
  data_usd: number
  dataforseo_usd: number
  aisa_usd: number
  apify_usd: number
  total_usd: number
  status: string
  started_at: string | null
  finished_at: string | null
  calls?: CostDataCall[]
}

export interface ConversationCostDetail {
  summary: ConversationCostItem
  runs: CostRunDetailItem[]
}

export interface ReportCostItem {
  report_id: string
  conversation_id: string
  user_id: string
  email: string
  report_kind: string
  subject: string
  status: string
  deleted: boolean
  attempts: number
  input_tokens: number
  cached_input_tokens: number
  output_tokens: number
  model_usd: number
  data_usd: number
  dataforseo_usd: number
  aisa_usd: number
  apify_usd: number
  total_usd: number
  credits_net: number
  unpriced_runs: number
  last_finished_at: string | null
}

export interface MonitorCostItem {
  monitor_id: string
  name: string
  deleted: boolean
  user_id: string
  email: string
  runs: number
  completed_runs: number
  failed_runs: number
  input_tokens: number
  cached_input_tokens: number
  output_tokens: number
  model_usd: number
  data_usd: number
  dataforseo_usd: number
  aisa_usd: number
  apify_usd: number
  total_usd: number
  credits_net: number
  unpriced_runs: number
  last_finished_at: string | null
}

export interface RunCostDetail {
  run: CostRunDetailItem
  calls: CostDataCall[]
}

export interface ModelPriceRule {
  match: string
  input_usd_per_mtok: number
  cached_input_usd_per_mtok: number
  output_usd_per_mtok: number
  source: string
  origin: string
  updated_by: string
  updated_at: string | null
}

export interface ObservedModel {
  model_name: string
  runs: number
  unpriced_runs: number
  input_tokens: number
  cached_input_tokens: number
  output_tokens: number
  matched_rule: string
  current_input_usd_per_mtok: number
  current_cached_input_usd_per_mtok: number
  current_output_usd_per_mtok: number
  last_seen_at: string | null
}

export interface AdminCostPricing {
  default_price: ModelPriceRule | null
  rules: ModelPriceRule[]
  observed_models: ObservedModel[]
}

export interface UpsertModelPricePayload {
  match: string
  input_usd_per_mtok: number
  cached_input_usd_per_mtok: number
  output_usd_per_mtok: number
  source?: string
  recalculate?: boolean
}

export interface UpsertModelPriceResult {
  rule: ModelPriceRule
  recalculated_runs: number
}

export interface RecalculateCostsPayload {
  only_unpriced?: boolean
  model_name?: string
}

export interface RecalculateCostsResult {
  recalculated_runs: number
}

/**
 * Serializes query parameters for `/admin/costs/*` endpoints, omitting undefined, null,
 * and blank strings while preserving explicit booleans and numeric values.
 */
export function buildCostQuery(params?: Record<string, string | number | boolean | null | undefined>): string {
  if (!params) return ""
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue
    if (typeof value === "boolean") {
      query.set(key, value ? "true" : "false")
      continue
    }
    const text = String(value).trim()
    if (!text) continue
    query.set(key, text)
  }
  const encoded = query.toString()
  return encoded ? `?${encoded}` : ""
}

export function getAdminCostOverview(token: string, params?: CostOverviewParams, signal?: AbortSignal): Promise<AdminCostOverview> {
  return apiRequest<AdminCostOverview>(`/admin/costs/overview${buildCostQuery(params)}`, {
    authToken: token,
    signal,
  })
}

export function listAdminCostAccounts(token: string, params?: CostAccountsParams, signal?: AbortSignal): Promise<CostPageResult<AccountCostItem>> {
  return apiRequest<CostPageResult<AccountCostItem>>(`/admin/costs/accounts${buildCostQuery(params)}`, {
    authToken: token,
    signal,
  })
}

export function listAdminCostConversations(token: string, params?: CostConversationsParams, signal?: AbortSignal): Promise<CostPageResult<ConversationCostItem>> {
  return apiRequest<CostPageResult<ConversationCostItem>>(`/admin/costs/conversations${buildCostQuery(params)}`, {
    authToken: token,
    signal,
  })
}

export function getAdminCostConversationDetail(token: string, conversationID: string, signal?: AbortSignal): Promise<ConversationCostDetail> {
  return apiRequest<ConversationCostDetail>(`/admin/costs/conversations/${encodeURIComponent(conversationID)}`, {
    authToken: token,
    signal,
  })
}

export function listAdminCostReports(token: string, params?: CostReportsParams, signal?: AbortSignal): Promise<CostPageResult<ReportCostItem>> {
  return apiRequest<CostPageResult<ReportCostItem>>(`/admin/costs/reports${buildCostQuery(params)}`, {
    authToken: token,
    signal,
  })
}

export function listAdminCostMonitors(token: string, params?: CostMonitorsParams, signal?: AbortSignal): Promise<CostPageResult<MonitorCostItem>> {
  return apiRequest<CostPageResult<MonitorCostItem>>(`/admin/costs/monitors${buildCostQuery(params)}`, {
    authToken: token,
    signal,
  })
}

export function listAdminCostRuns(token: string, params?: CostRunsParams, signal?: AbortSignal): Promise<CostPageResult<CostRunDetailItem>> {
  return apiRequest<CostPageResult<CostRunDetailItem>>(`/admin/costs/runs${buildCostQuery(params)}`, {
    authToken: token,
    signal,
  })
}

export function getAdminCostRunDetail(token: string, runCostID: string | number, signal?: AbortSignal): Promise<RunCostDetail> {
  return apiRequest<RunCostDetail>(`/admin/costs/runs/${encodeURIComponent(String(runCostID))}`, {
    authToken: token,
    signal,
  })
}

export function getAdminCostPricing(token: string, signal?: AbortSignal): Promise<AdminCostPricing> {
  return apiRequest<AdminCostPricing>("/admin/costs/pricing", {
    authToken: token,
    signal,
  })
}

export function upsertAdminCostPricing(token: string, payload: UpsertModelPricePayload): Promise<UpsertModelPriceResult> {
  return apiRequest<UpsertModelPriceResult>("/admin/costs/pricing", {
    authToken: token,
    method: "PUT",
    json: {
      match: payload.match.trim(),
      input_usd_per_mtok: payload.input_usd_per_mtok,
      cached_input_usd_per_mtok: payload.cached_input_usd_per_mtok,
      output_usd_per_mtok: payload.output_usd_per_mtok,
      source: payload.source?.trim() || "manual",
      recalculate: payload.recalculate ?? true,
    },
  })
}

export function deleteAdminCostPricing(token: string, match: string): Promise<{ deleted?: boolean; recalculated_runs?: number } | null> {
  return apiRequest<{ deleted?: boolean; recalculated_runs?: number } | null>(
    `/admin/costs/pricing${buildCostQuery({ match })}`,
    {
      authToken: token,
      method: "DELETE",
    },
  )
}

export function recalculateAdminCosts(token: string, payload: RecalculateCostsPayload = {}): Promise<RecalculateCostsResult> {
  return apiRequest<RecalculateCostsResult>("/admin/costs/recalculate", {
    authToken: token,
    method: "POST",
    json: payload,
  })
}
