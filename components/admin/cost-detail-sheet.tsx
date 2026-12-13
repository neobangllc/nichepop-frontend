"use client"

import { useState } from "react"
import { ChevronDown, ChevronUp, Copy } from "lucide-react"
import { toast } from "sonner"
import { ApiErrorNotice, useAccountDate } from "@/components/account/ui"
import { useT } from "@/components/i18n/locale-provider"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  useAdminCostConversationDetail,
  useAdminCostRunDetail,
  useAdminCostRuns,
} from "@/hooks/use-admin-costs"
import {
  formatCostUsd,
  formatDurationMs,
  formatTokensExact,
} from "@/lib/admin-costs-format"
import type {
  ConversationCostItem,
  CostDataCall,
  CostRunDetailItem,
  MonitorCostItem,
  ReportCostItem,
} from "@/lib/api/admin-costs"

export type CostDetailTarget =
  | { kind: "conversation"; item: ConversationCostItem }
  | { kind: "report"; item: ReportCostItem }
  | { kind: "monitor"; item: MonitorCostItem }
  | null

function CallsTable({ calls }: { calls: CostDataCall[] }) {
  const t = useT().adminCosts
  const formatDate = useAccountDate()

  if (calls.length === 0) {
    return <p className="text-xs text-muted-foreground">{t.detail.noCalls}</p>
  }

  const copyTaskId = async (taskId: string) => {
    try {
      await navigator.clipboard.writeText(taskId)
      toast.success(t.common.copied)
    } catch {
      // Clipboard may be unavailable in restricted contexts.
    }
  }

  return (
    <div className="overflow-x-auto rounded-lg border border-border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t.detail.callProvider}</TableHead>
            <TableHead>{t.detail.callEndpoint}</TableHead>
            <TableHead>{t.detail.callStatus}</TableHead>
            <TableHead className="text-right">{t.detail.callCost}</TableHead>
            <TableHead>{t.detail.callBasis}</TableHead>
            <TableHead className="text-right">{t.detail.callDuration}</TableHead>
            <TableHead>{t.detail.callTaskId}</TableHead>
            <TableHead>{t.detail.callTime}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {calls.map((call) => {
            const isEstimated = call.cost_basis?.toLowerCase() === "estimated"
            return (
              <TableRow key={String(call.id)}>
                <TableCell className="font-medium capitalize">{call.provider || "—"}</TableCell>
                <TableCell className="max-w-[200px] whitespace-normal break-all font-mono text-xs">
                  {call.endpoint || "—"}
                  {call.error && (
                    <div className="mt-0.5 text-[11px] font-sans text-destructive">
                      {t.detail.callError}: {call.error}
                    </div>
                  )}
                </TableCell>
                <TableCell>
                  <Badge variant={call.status === "error" || call.status === "failed" ? "destructive" : "secondary"}>
                    {call.status || "—"}
                  </Badge>
                </TableCell>
                <TableCell className="text-right tabular-nums font-medium">
                  {formatCostUsd(call.cost_usd)}
                </TableCell>
                <TableCell>
                  <Badge
                    variant="outline"
                    className={
                      isEstimated
                        ? "border-amber-500/50 text-amber-700 dark:text-amber-300"
                        : "border-emerald-500/50 text-emerald-700 dark:text-emerald-300"
                    }
                  >
                    {isEstimated ? t.common.estimated : call.cost_basis || t.common.actual}
                  </Badge>
                </TableCell>
                <TableCell className="text-right text-xs tabular-nums text-muted-foreground">
                  {formatDurationMs(call.duration_ms)}
                </TableCell>
                <TableCell className="font-mono text-xs text-muted-foreground">
                  {call.task_id ? (
                    <button
                      type="button"
                      onClick={() => void copyTaskId(call.task_id)}
                      className="inline-flex cursor-pointer items-center gap-1 hover:text-foreground"
                      title={call.task_id}
                    >
                      <span>{call.task_id.length > 14 ? `${call.task_id.slice(0, 12)}…` : call.task_id}</span>
                      <Copy className="size-3" />
                    </button>
                  ) : (
                    "—"
                  )}
                </TableCell>
                <TableCell className="text-xs tabular-nums text-muted-foreground">
                  {formatDate(call.called_at)}
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </div>
  )
}

function RunDetailCard({
  token,
  run,
  defaultExpanded,
}: {
  token: string
  run: CostRunDetailItem
  defaultExpanded: boolean
}) {
  const t = useT().adminCosts
  const formatDate = useAccountDate()
  const hasEmbeddedCalls = Array.isArray(run.calls)
  const [expanded, setExpanded] = useState(defaultExpanded || hasEmbeddedCalls)

  const detailQuery = useAdminCostRunDetail(token, run.id, !hasEmbeddedCalls && expanded)
  const resolvedCalls = hasEmbeddedCalls ? run.calls! : detailQuery.data?.calls
  const isUnpriced = run.model_basis?.toLowerCase() === "unpriced"

  return (
    <Card className="gap-3 py-4">
      <CardHeader className="px-4 pb-0">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant="outline">{run.kind || "run"}</Badge>
              <Badge variant={run.status === "failed" ? "destructive" : "secondary"}>{run.status || "—"}</Badge>
              {isUnpriced && (
                <Badge variant="outline" className="border-amber-500/50 text-amber-700 dark:text-amber-300">
                  {t.common.unpriced}
                </Badge>
              )}
              <span className="font-mono text-xs text-muted-foreground">#{String(run.id)}</span>
            </div>
            <CardTitle className="text-sm font-medium text-foreground">
              {run.model_provider ? `${run.model_provider} / ` : ""}
              {run.model_name || "—"}
            </CardTitle>
            {run.detail && <p className="text-xs text-muted-foreground">{run.detail}</p>}
          </div>
          <div className="text-right">
            <p className="text-base font-semibold tabular-nums text-foreground">
              {formatCostUsd(run.total_usd)}
            </p>
            <p className="text-[11px] tabular-nums text-muted-foreground">
              {formatDate(run.finished_at || run.started_at)}
            </p>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-3 px-4 text-xs">
        <div className="grid grid-cols-2 gap-2 rounded-lg bg-muted/40 p-3 sm:grid-cols-4">
          <div>
            <p className="text-muted-foreground">{t.detail.tokensLabel}</p>
            <p className="mt-0.5 font-medium tabular-nums text-foreground">
              {t.common.tokensIn} {formatTokensExact(run.input_tokens)}
            </p>
            <p className="tabular-nums text-muted-foreground">
              {t.common.tokensCached} {formatTokensExact(run.cached_input_tokens)} · {t.common.tokensOut}{" "}
              {formatTokensExact(run.output_tokens)}
            </p>
          </div>
          <div>
            <p className="text-muted-foreground">{t.detail.modelCostLabel}</p>
            <p className="mt-0.5 font-medium tabular-nums text-foreground">{formatCostUsd(run.model_usd)}</p>
            <p className="text-[11px] text-muted-foreground">
              {run.model_basis || "—"}
              {run.model_price_source ? ` · ${run.model_price_source}` : ""}
            </p>
          </div>
          <div>
            <p className="text-muted-foreground">{t.detail.dataCostLabel}</p>
            <p className="mt-0.5 font-medium tabular-nums text-foreground">{formatCostUsd(run.data_usd)}</p>
            <p className="text-[11px] tabular-nums text-muted-foreground">
              DFS {formatCostUsd(run.dataforseo_usd)} · AIsa {formatCostUsd(run.aisa_usd)} · Apify{" "}
              {formatCostUsd(run.apify_usd)}
            </p>
          </div>
          <div>
            <p className="text-muted-foreground">{t.detail.totalCostLabel}</p>
            <p className="mt-0.5 font-semibold tabular-nums text-foreground">{formatCostUsd(run.total_usd)}</p>
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-medium text-foreground">
              {resolvedCalls ? t.detail.callsHeading(resolvedCalls.length) : t.detail.dataCostLabel}
            </span>
            {!hasEmbeddedCalls && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setExpanded((prev) => !prev)}
                className="h-7 px-2 text-xs"
              >
                {expanded ? (
                  <>
                    <ChevronUp className="size-3.5" />
                    {t.detail.hideCalls}
                  </>
                ) : (
                  <>
                    <ChevronDown className="size-3.5" />
                    {t.detail.loadCalls}
                  </>
                )}
              </Button>
            )}
          </div>

          {expanded && (
            <>
              {detailQuery.isError && (
                <ApiErrorNotice error={detailQuery.error} onRetry={() => void detailQuery.refetch()} />
              )}
              {!hasEmbeddedCalls && detailQuery.isPending ? (
                <p className="text-xs text-muted-foreground">{t.detail.loadingCalls}</p>
              ) : resolvedCalls ? (
                <CallsTable calls={resolvedCalls} />
              ) : null}
            </>
          )}
        </div>
      </CardContent>
    </Card>
  )
}

export function CostDetailSheet({
  token,
  target,
  onClose,
}: {
  token: string
  target: CostDetailTarget
  onClose: () => void
}) {
  const t = useT().adminCosts

  const conversationQuery = useAdminCostConversationDetail(
    token,
    target?.kind === "conversation" ? target.item.conversation_id : null,
  )

  const reportRunsQuery = useAdminCostRuns(
    token,
    target?.kind === "report",
    target?.kind === "report" ? { report_id: target.item.report_id, limit: 100 } : undefined,
  )

  const monitorRunsQuery = useAdminCostRuns(
    token,
    target?.kind === "monitor",
    target?.kind === "monitor" ? { monitor_id: target.item.monitor_id, limit: 100 } : undefined,
  )

  const title =
    target?.kind === "conversation"
      ? t.detail.conversationTitle
      : target?.kind === "report"
        ? t.detail.reportTitle
        : target?.kind === "monitor"
          ? t.detail.monitorTitle
          : ""

  const subtitle =
    target?.kind === "conversation"
      ? `${target.item.title || t.common.noTitle} · ${target.item.email || (target.item.is_guest ? t.common.guest : target.item.user_id)}`
      : target?.kind === "report"
        ? `${target.item.subject || t.common.noTitle} · ${target.item.email || target.item.user_id}`
        : target?.kind === "monitor"
          ? `${target.item.name || t.common.noTitle} · ${target.item.email || target.item.user_id}`
          : ""

  const summary =
    target?.kind === "conversation"
      ? conversationQuery.data?.summary ?? target.item
      : target?.item

  const runs =
    target?.kind === "conversation"
      ? conversationQuery.data?.runs
      : target?.kind === "report"
        ? reportRunsQuery.data?.items
        : target?.kind === "monitor"
          ? monitorRunsQuery.data?.items
          : undefined

  const isLoading =
    target?.kind === "conversation"
      ? conversationQuery.isPending
      : target?.kind === "report"
        ? reportRunsQuery.isPending
        : target?.kind === "monitor"
          ? monitorRunsQuery.isPending
          : false

  const error =
    target?.kind === "conversation"
      ? conversationQuery.error
      : target?.kind === "report"
        ? reportRunsQuery.error
        : target?.kind === "monitor"
          ? monitorRunsQuery.error
          : null

  const retry = () => {
    if (target?.kind === "conversation") void conversationQuery.refetch()
    if (target?.kind === "report") void reportRunsQuery.refetch()
    if (target?.kind === "monitor") void monitorRunsQuery.refetch()
  }

  return (
    <Sheet open={Boolean(target)} onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-3xl">
        <SheetHeader className="border-b border-border pb-4">
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription className="break-all">{subtitle}</SheetDescription>
        </SheetHeader>

        {summary && (
          <div className="space-y-5 px-4 pb-8">
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
              <div className="rounded-xl border border-border bg-card p-3">
                <p className="text-[11px] text-muted-foreground">{t.columns.totalUsd}</p>
                <p className="mt-1 text-base font-semibold tabular-nums text-foreground">
                  {formatCostUsd(summary.total_usd)}
                </p>
              </div>
              <div className="rounded-xl border border-border bg-card p-3">
                <p className="text-[11px] text-muted-foreground">{t.columns.modelUsd}</p>
                <p className="mt-1 text-base font-semibold tabular-nums text-foreground">
                  {formatCostUsd(summary.model_usd)}
                </p>
              </div>
              <div className="rounded-xl border border-border bg-card p-3">
                <p className="text-[11px] text-muted-foreground">{t.columns.dataforseoUsd}</p>
                <p className="mt-1 text-base font-semibold tabular-nums text-foreground">
                  {formatCostUsd(summary.dataforseo_usd)}
                </p>
              </div>
              <div className="rounded-xl border border-border bg-card p-3">
                <p className="text-[11px] text-muted-foreground">{t.columns.aisaUsd}</p>
                <p className="mt-1 text-base font-semibold tabular-nums text-foreground">
                  {formatCostUsd(summary.aisa_usd)}
                </p>
              </div>
              <div className="rounded-xl border border-border bg-card p-3">
                <p className="text-[11px] text-muted-foreground">{t.columns.apifyUsd}</p>
                <p className="mt-1 text-base font-semibold tabular-nums text-foreground">
                  {formatCostUsd(summary.apify_usd)}
                </p>
              </div>
            </div>

            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-foreground">
                {t.detail.runsHeading(runs?.length ?? 0)}
              </h3>

              {error && <ApiErrorNotice error={error} onRetry={retry} />}

              {isLoading && (
                <div className="space-y-3">
                  <Skeleton className="h-32 w-full" />
                  <Skeleton className="h-32 w-full" />
                  <p className="text-xs text-muted-foreground">{t.detail.loadingRuns}</p>
                </div>
              )}

              {!isLoading && !error && runs && runs.length === 0 && (
                <p className="rounded-xl border border-border bg-card p-6 text-center text-sm text-muted-foreground">
                  {t.detail.noRuns}
                </p>
              )}

              {!isLoading && !error && runs && runs.length > 0 && (
                <div className="space-y-3">
                  {runs.map((run) => (
                    <RunDetailCard
                      key={String(run.id)}
                      token={token}
                      run={run}
                      defaultExpanded={runs.length <= 2}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </SheetContent>
    </Sheet>
  )
}
