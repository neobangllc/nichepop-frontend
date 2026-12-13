"use client"

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import {
  deleteAdminCostPricing,
  getAdminCostConversationDetail,
  getAdminCostOverview,
  getAdminCostPricing,
  getAdminCostRunDetail,
  listAdminCostAccounts,
  listAdminCostConversations,
  listAdminCostMonitors,
  listAdminCostReports,
  listAdminCostRuns,
  recalculateAdminCosts,
  upsertAdminCostPricing,
  type CostAccountsParams,
  type CostConversationsParams,
  type CostMonitorsParams,
  type CostOverviewParams,
  type CostReportsParams,
  type CostRunsParams,
  type RecalculateCostsPayload,
  type UpsertModelPricePayload,
} from "@/lib/api/admin-costs"

export const adminCostKeys = {
  all: ["admin-costs"] as const,
  overview: (params?: CostOverviewParams) => ["admin-costs", "overview", params ?? {}] as const,
  accounts: (params?: CostAccountsParams) => ["admin-costs", "accounts", params ?? {}] as const,
  conversations: (params?: CostConversationsParams) => ["admin-costs", "conversations", params ?? {}] as const,
  conversationDetail: (conversationID: string) => ["admin-costs", "conversation-detail", conversationID] as const,
  reports: (params?: CostReportsParams) => ["admin-costs", "reports", params ?? {}] as const,
  monitors: (params?: CostMonitorsParams) => ["admin-costs", "monitors", params ?? {}] as const,
  runs: (params?: CostRunsParams) => ["admin-costs", "runs", params ?? {}] as const,
  runDetail: (runCostID: string | number) => ["admin-costs", "run-detail", String(runCostID)] as const,
  pricing: () => ["admin-costs", "pricing"] as const,
}

export function useAdminCostOverview(token: string, enabled: boolean, params?: CostOverviewParams) {
  return useQuery({
    queryKey: adminCostKeys.overview(params),
    queryFn: ({ signal }) => getAdminCostOverview(token, params, signal),
    enabled: enabled && Boolean(token),
    staleTime: 30_000,
  })
}

export function useAdminCostAccounts(token: string, enabled: boolean, params?: CostAccountsParams) {
  return useQuery({
    queryKey: adminCostKeys.accounts(params),
    queryFn: ({ signal }) => listAdminCostAccounts(token, params, signal),
    enabled: enabled && Boolean(token),
    placeholderData: (prev) => prev,
  })
}

export function useAdminCostConversations(token: string, enabled: boolean, params?: CostConversationsParams) {
  return useQuery({
    queryKey: adminCostKeys.conversations(params),
    queryFn: ({ signal }) => listAdminCostConversations(token, params, signal),
    enabled: enabled && Boolean(token),
    placeholderData: (prev) => prev,
  })
}

export function useAdminCostConversationDetail(token: string, conversationID: string | null) {
  return useQuery({
    queryKey: adminCostKeys.conversationDetail(conversationID || ""),
    queryFn: ({ signal }) => getAdminCostConversationDetail(token, conversationID!, signal),
    enabled: Boolean(token && conversationID),
  })
}

export function useAdminCostReports(token: string, enabled: boolean, params?: CostReportsParams) {
  return useQuery({
    queryKey: adminCostKeys.reports(params),
    queryFn: ({ signal }) => listAdminCostReports(token, params, signal),
    enabled: enabled && Boolean(token),
    placeholderData: (prev) => prev,
  })
}

export function useAdminCostMonitors(token: string, enabled: boolean, params?: CostMonitorsParams) {
  return useQuery({
    queryKey: adminCostKeys.monitors(params),
    queryFn: ({ signal }) => listAdminCostMonitors(token, params, signal),
    enabled: enabled && Boolean(token),
    placeholderData: (prev) => prev,
  })
}

export function useAdminCostRuns(token: string, enabled: boolean, params?: CostRunsParams) {
  return useQuery({
    queryKey: adminCostKeys.runs(params),
    queryFn: ({ signal }) => listAdminCostRuns(token, params, signal),
    enabled: enabled && Boolean(token),
  })
}

export function useAdminCostRunDetail(token: string, runCostID: string | number | null, enabled: boolean) {
  return useQuery({
    queryKey: adminCostKeys.runDetail(runCostID ?? ""),
    queryFn: ({ signal }) => getAdminCostRunDetail(token, runCostID!, signal),
    enabled: enabled && Boolean(token && runCostID !== null && runCostID !== ""),
  })
}

export function useAdminCostPricing(token: string, enabled: boolean) {
  return useQuery({
    queryKey: adminCostKeys.pricing(),
    queryFn: ({ signal }) => getAdminCostPricing(token, signal),
    enabled: enabled && Boolean(token),
  })
}

export function useUpsertAdminCostPricing(token: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (payload: UpsertModelPricePayload) => upsertAdminCostPricing(token, payload),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: adminCostKeys.all })
    },
  })
}

export function useDeleteAdminCostPricing(token: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (match: string) => deleteAdminCostPricing(token, match),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: adminCostKeys.all })
    },
  })
}

export function useRecalculateAdminCosts(token: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (payload: RecalculateCostsPayload = {}) => recalculateAdminCosts(token, payload),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: adminCostKeys.all })
    },
  })
}
