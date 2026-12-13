"use client"

import { AlertTriangle } from "lucide-react"
import { useT } from "@/components/i18n/locale-provider"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { formatCostUsd, formatTokensCompact, sumTokens } from "@/lib/admin-costs-format"
import type { AdminCostOverview } from "@/lib/api/admin-costs"

interface CostSummaryCardsProps {
  overview?: AdminCostOverview
  loading: boolean
  onGoToPricing: () => void
}

export function CostSummaryCards({ overview, loading, onGoToPricing }: CostSummaryCardsProps) {
  const t = useT().adminCosts
  const totals = overview?.totals
  const totalTokens = totals
    ? totals.total_tokens || sumTokens(totals.input_tokens, totals.cached_input_tokens, totals.output_tokens)
    : 0
  const unpricedRuns = totals?.unpriced_runs ?? 0

  return (
    <div className="space-y-4">
      {unpricedRuns > 0 && (
        <Alert className="border-amber-500/40 bg-amber-50/70 dark:bg-amber-950/20">
          <AlertTriangle className="text-amber-600 dark:text-amber-400" />
          <div className="col-start-2 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <AlertTitle className="text-foreground">{t.unpricedBanner.title(unpricedRuns)}</AlertTitle>
              <AlertDescription className="text-muted-foreground">{t.unpricedBanner.description}</AlertDescription>
            </div>
            <Button type="button" size="sm" onClick={onGoToPricing} className="shrink-0">
              {t.unpricedBanner.action}
            </Button>
          </div>
        </Alert>
      )}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <Card className="gap-2 py-4">
          <CardHeader className="px-4 pb-0">
            <CardTitle className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {t.kpi.totalCost}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1.5 px-4">
            {loading && !totals ? (
              <Skeleton className="h-7 w-24" />
            ) : (
              <p className="text-2xl font-semibold tabular-nums text-foreground">
                {formatCostUsd(totals?.total_usd)}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
              <span>{totals ? t.kpi.runsSummary(totals.runs) : "—"}</span>
              {unpricedRuns > 0 && (
                <Badge variant="outline" className="border-amber-500/50 text-amber-700 dark:text-amber-300">
                  {t.kpi.unpricedTag(unpricedRuns)}
                </Badge>
              )}
            </div>
          </CardContent>
        </Card>

        <Card className="gap-2 py-4">
          <CardHeader className="px-4 pb-0">
            <CardTitle className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {t.kpi.modelCost}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1 px-4">
            {loading && !totals ? (
              <Skeleton className="h-7 w-24" />
            ) : (
              <p className="text-2xl font-semibold tabular-nums text-foreground">
                {formatCostUsd(totals?.model_usd)}
              </p>
            )}
            <p className="text-xs font-medium tabular-nums text-foreground/80">
              {totals ? t.kpi.tokensSummary(formatTokensCompact(totalTokens)) : "—"}
            </p>
            {totals && (
              <p className="text-[11px] tabular-nums text-muted-foreground">
                {t.kpi.tokensBreakdown(
                  formatTokensCompact(totals.input_tokens),
                  formatTokensCompact(totals.cached_input_tokens),
                  formatTokensCompact(totals.output_tokens),
                )}
              </p>
            )}
          </CardContent>
        </Card>

        <Card className="gap-2 py-4">
          <CardHeader className="px-4 pb-0">
            <CardTitle className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {t.kpi.dataforseo}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1.5 px-4">
            {loading && !totals ? (
              <Skeleton className="h-7 w-24" />
            ) : (
              <p className="text-2xl font-semibold tabular-nums text-foreground">
                {formatCostUsd(totals?.dataforseo_usd)}
              </p>
            )}
            <p className="text-xs tabular-nums text-muted-foreground">
              {totals ? t.kpi.dataTotalShare(formatCostUsd(totals.data_usd)) : "—"}
            </p>
          </CardContent>
        </Card>

        <Card className="gap-2 py-4">
          <CardHeader className="px-4 pb-0">
            <CardTitle className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {t.kpi.aisa}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1.5 px-4">
            {loading && !totals ? (
              <Skeleton className="h-7 w-24" />
            ) : (
              <p className="text-2xl font-semibold tabular-nums text-foreground">
                {formatCostUsd(totals?.aisa_usd)}
              </p>
            )}
            <p className="text-xs tabular-nums text-muted-foreground">
              {totals ? t.kpi.dataTotalShare(formatCostUsd(totals.data_usd)) : "—"}
            </p>
          </CardContent>
        </Card>

        <Card className="gap-2 py-4">
          <CardHeader className="px-4 pb-0">
            <CardTitle className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {t.kpi.apify}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1.5 px-4">
            {loading && !totals ? (
              <Skeleton className="h-7 w-24" />
            ) : (
              <p className="text-2xl font-semibold tabular-nums text-foreground">
                {formatCostUsd(totals?.apify_usd)}
              </p>
            )}
            <p className="text-xs tabular-nums text-muted-foreground">
              {totals && totals.estimated_calls > 0
                ? t.kpi.estimatedCalls(totals.estimated_calls)
                : totals
                  ? t.kpi.dataTotalShare(formatCostUsd(totals.data_usd))
                  : "—"}
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
