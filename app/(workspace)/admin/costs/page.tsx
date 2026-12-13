"use client"

import { useState, type FormEvent } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { ArrowUpRight, RefreshCw, Search, X } from "lucide-react"
import { AdminGate } from "@/components/admin/admin-gate"
import { CostDetailSheet, type CostDetailTarget } from "@/components/admin/cost-detail-sheet"
import { CostSummaryCards } from "@/components/admin/cost-summary-cards"
import {
  AccountsCostTable,
  ConversationsCostTable,
  MonitorsCostTable,
  ReportsCostTable,
} from "@/components/admin/cost-tables"
import { ModelPricingPanel } from "@/components/admin/model-pricing-panel"
import { useT } from "@/components/i18n/locale-provider"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  adminCostKeys,
  useAdminCostAccounts,
  useAdminCostConversations,
  useAdminCostMonitors,
  useAdminCostOverview,
  useAdminCostReports,
} from "@/hooks/use-admin-costs"
import type { AccountCostItem } from "@/lib/api/admin-costs"

type CostTab = "accounts" | "conversations" | "reports" | "monitors" | "pricing"

const ADMIN_URL = process.env.NEXT_PUBLIC_ADMIN_URL?.trim().replace(/\/+$/, "") || ""
const DAY_OPTIONS = [7, 30, 90] as const

function AdminCostsDashboard({ token }: { token: string }) {
  const t = useT().adminCosts
  const queryClient = useQueryClient()

  const [tab, setTab] = useState<CostTab>("accounts")
  const [days, setDays] = useState<number>(30)
  const [searchInput, setSearchInput] = useState("")
  const [query, setQuery] = useState("")
  const [includeGuest, setIncludeGuest] = useState(true)
  const [guestOnly, setGuestOnly] = useState(false)
  const [accountSort, setAccountSort] = useState("total_usd")
  const [listSort, setListSort] = useState("last_at")
  const [selectedAccount, setSelectedAccount] = useState<{ userId: string; label: string } | null>(null)
  const [pages, setPages] = useState({ accounts: 1, conversations: 1, reports: 1, monitors: 1 })
  const [detailTarget, setDetailTarget] = useState<CostDetailTarget>(null)
  const [refreshing, setRefreshing] = useState(false)

  const resetPages = () => setPages({ accounts: 1, conversations: 1, reports: 1, monitors: 1 })

  const overviewQuery = useAdminCostOverview(token, true, {
    days,
    user_id: selectedAccount?.userId,
  })

  const accountsQuery = useAdminCostAccounts(token, tab === "accounts", {
    days,
    query: query || undefined,
    include_guest: includeGuest,
    sort: accountSort,
    page: pages.accounts,
    limit: 20,
  })

  const conversationsQuery = useAdminCostConversations(token, tab === "conversations", {
    days,
    user_id: selectedAccount?.userId,
    guest_only: guestOnly || undefined,
    query: query || undefined,
    sort: listSort,
    page: pages.conversations,
    limit: 20,
  })

  const effectiveListSort = tab === "reports" && listSort === "runs" ? "last_at" : listSort

  const reportsQuery = useAdminCostReports(token, tab === "reports", {
    days,
    user_id: selectedAccount?.userId,
    query: query || undefined,
    sort: effectiveListSort,
    page: pages.reports,
    limit: 20,
  })

  const monitorsQuery = useAdminCostMonitors(token, tab === "monitors", {
    days,
    user_id: selectedAccount?.userId,
    query: query || undefined,
    sort: listSort,
    page: pages.monitors,
    limit: 20,
  })

  const handleSearchSubmit = (event: FormEvent) => {
    event.preventDefault()
    setQuery(searchInput.trim())
    resetPages()
  }

  const handleClearSearch = () => {
    setSearchInput("")
    setQuery("")
    resetPages()
  }

  const handleDaysChange = (nextDays: number) => {
    setDays(nextDays)
    resetPages()
  }

  const handleDrillDown = (
    account: AccountCostItem,
    targetTab: "conversations" | "reports" | "monitors",
  ) => {
    setSelectedAccount({
      userId: account.user_id,
      label: account.email || account.username || (account.is_guest ? t.common.guest : account.user_id),
    })
    setGuestOnly(false)
    resetPages()
    setTab(targetTab)
  }

  const handleRefreshAll = async () => {
    setRefreshing(true)
    try {
      await queryClient.invalidateQueries({ queryKey: adminCostKeys.all })
    } finally {
      setRefreshing(false)
    }
  }

  const unpricedRuns = overviewQuery.data?.totals?.unpriced_runs ?? 0

  return (
    <div className="space-y-6">
      {/* Header */}
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight text-foreground">{t.title}</h1>
          <p className="mt-1.5 text-sm text-muted-foreground">{t.intro}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {ADMIN_URL && (
            <Button type="button" variant="secondary" size="sm" asChild>
              <a href={ADMIN_URL} target="_blank" rel="noopener noreferrer">
                {t.externalAdmin}
                <ArrowUpRight className="size-3.5" />
              </a>
            </Button>
          )}
          <Button type="button" variant="secondary" size="sm" loading={refreshing} onClick={() => void handleRefreshAll()}>
            <RefreshCw className="size-3.5" />
            {t.refresh}
          </Button>
        </div>
      </header>

      {/* KPI Cards + Unpriced Banner */}
      <CostSummaryCards
        overview={overviewQuery.data}
        loading={overviewQuery.isPending}
        onGoToPricing={() => setTab("pricing")}
      />

      {/* Tabs + Filters */}
      <Tabs value={tab} onValueChange={(value) => setTab(value as CostTab)} className="space-y-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <TabsList className="w-full justify-start overflow-x-auto sm:w-fit">
            <TabsTrigger value="accounts">{t.tabs.accounts}</TabsTrigger>
            <TabsTrigger value="conversations">{t.tabs.conversations}</TabsTrigger>
            <TabsTrigger value="reports">{t.tabs.reports}</TabsTrigger>
            <TabsTrigger value="monitors">{t.tabs.monitors}</TabsTrigger>
            <TabsTrigger value="pricing" className="gap-1.5">
              {t.tabs.pricing}
              {unpricedRuns > 0 && (
                <Badge variant="default" className="h-4 px-1.5 text-[10px]">
                  {unpricedRuns}
                </Badge>
              )}
            </TabsTrigger>
          </TabsList>

          {tab !== "pricing" && (
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t.filters.rangeLabel}>
              {DAY_OPTIONS.map((option) => (
                <Button
                  key={option}
                  type="button"
                  size="sm"
                  variant={days === option ? "default" : "secondary"}
                  onClick={() => handleDaysChange(option)}
                >
                  {t.filters.days(option)}
                </Button>
              ))}
            </div>
          )}
        </div>

        {tab !== "pricing" && (
          <Card className="gap-0 py-3">
            <CardContent className="flex flex-col gap-3 px-4 md:flex-row md:items-center md:justify-between">
              <form onSubmit={handleSearchSubmit} className="flex flex-1 flex-wrap items-center gap-2">
                <div className="relative min-w-[220px] flex-1 sm:max-w-sm">
                  <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    placeholder={t.filters.searchPlaceholder}
                    className="pl-9"
                  />
                </div>
                <Button type="submit" variant="secondary" size="sm">
                  {t.filters.searchButton}
                </Button>
                {(query || searchInput) && (
                  <Button type="button" variant="ghost" size="sm" onClick={handleClearSearch}>
                    {t.filters.clearSearch}
                  </Button>
                )}
                {selectedAccount && (
                  <Badge variant="secondary" className="gap-1 py-1 pl-2.5 pr-1.5 text-xs">
                    <span>{t.filters.accountChip(selectedAccount.label)}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedAccount(null)
                        resetPages()
                      }}
                      aria-label={t.filters.clearAccount}
                      className="cursor-pointer rounded-full p-0.5 hover:bg-background/60"
                    >
                      <X className="size-3" />
                    </button>
                  </Badge>
                )}
              </form>

              <div className="flex flex-wrap items-center gap-4">
                {tab === "accounts" && (
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id="cost-include-guest"
                      checked={includeGuest}
                      onCheckedChange={(checked) => {
                        setIncludeGuest(checked === true)
                        resetPages()
                      }}
                    />
                    <Label htmlFor="cost-include-guest" className="cursor-pointer text-xs font-normal">
                      {t.filters.includeGuest}
                    </Label>
                  </div>
                )}

                {tab === "conversations" && (
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id="cost-guest-only"
                      checked={guestOnly}
                      onCheckedChange={(checked) => {
                        setGuestOnly(checked === true)
                        resetPages()
                      }}
                    />
                    <Label htmlFor="cost-guest-only" className="cursor-pointer text-xs font-normal">
                      {t.filters.guestOnly}
                    </Label>
                  </div>
                )}

                <div className="flex items-center gap-2">
                  <span className="text-xs text-muted-foreground">{t.filters.sortLabel}</span>
                  <Select
                    value={tab === "accounts" ? accountSort : effectiveListSort}
                    onValueChange={(value) => {
                      if (tab === "accounts") setAccountSort(value)
                      else setListSort(value)
                      resetPages()
                    }}
                  >
                    <SelectTrigger className="h-8 w-[160px] text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="total_usd">{t.filters.sortOptions.total_usd}</SelectItem>
                      <SelectItem value="last_at">{t.filters.sortOptions.last_at}</SelectItem>
                      {(tab === "accounts" || tab === "conversations" || tab === "monitors") && (
                        <SelectItem value="runs">{t.filters.sortOptions.runs}</SelectItem>
                      )}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </CardContent>
          </Card>
        )}

        <TabsContent value="accounts">
          <AccountsCostTable
            data={accountsQuery.data}
            loading={accountsQuery.isFetching}
            error={accountsQuery.error}
            page={pages.accounts}
            onPage={(page) => setPages((prev) => ({ ...prev, accounts: page }))}
            onRetry={() => void accountsQuery.refetch()}
            onDrillDown={handleDrillDown}
          />
        </TabsContent>

        <TabsContent value="conversations">
          <ConversationsCostTable
            data={conversationsQuery.data}
            loading={conversationsQuery.isFetching}
            error={conversationsQuery.error}
            page={pages.conversations}
            onPage={(page) => setPages((prev) => ({ ...prev, conversations: page }))}
            onRetry={() => void conversationsQuery.refetch()}
            onSelect={(item) => setDetailTarget({ kind: "conversation", item })}
          />
        </TabsContent>

        <TabsContent value="reports">
          <ReportsCostTable
            data={reportsQuery.data}
            loading={reportsQuery.isFetching}
            error={reportsQuery.error}
            page={pages.reports}
            onPage={(page) => setPages((prev) => ({ ...prev, reports: page }))}
            onRetry={() => void reportsQuery.refetch()}
            onSelect={(item) => setDetailTarget({ kind: "report", item })}
          />
        </TabsContent>

        <TabsContent value="monitors">
          <MonitorsCostTable
            data={monitorsQuery.data}
            loading={monitorsQuery.isFetching}
            error={monitorsQuery.error}
            page={pages.monitors}
            onPage={(page) => setPages((prev) => ({ ...prev, monitors: page }))}
            onRetry={() => void monitorsQuery.refetch()}
            onSelect={(item) => setDetailTarget({ kind: "monitor", item })}
          />
        </TabsContent>

        <TabsContent value="pricing">
          <ModelPricingPanel token={token} enabled={tab === "pricing"} />
        </TabsContent>
      </Tabs>

      {/* Right-hand Cost Detail Sheet */}
      <CostDetailSheet token={token} target={detailTarget} onClose={() => setDetailTarget(null)} />
    </div>
  )
}

export default function AdminCostsPage() {
  return (
    <main className="mx-auto max-w-7xl px-4 pb-24 pt-8 sm:px-6">
      <AdminGate>{(token) => <AdminCostsDashboard token={token} />}</AdminGate>
    </main>
  )
}
