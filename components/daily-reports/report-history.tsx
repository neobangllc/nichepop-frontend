"use client"

import Link from "next/link"
import { ArrowLeft, ChevronRight, Loader2 } from "lucide-react"
import { useLocale, useT } from "@/components/i18n/locale-provider"
import { buttonStyles, cardStyles } from "@/components/radar/ui"
import { EmptyState, ErrorState, LoadingState } from "@/components/workspace/resource-states"
import { useReport, useReportConfig, useReportHistory } from "@/hooks/use-daily-reports"
import { SECTION_KEYS, type ReportSummary } from "@/lib/api/daily-reports"
import { cn } from "@/lib/utils"
import { formatReportDate } from "./report-frame"
import { Tag } from "./report-item"
import { ReportNotices } from "./today-report"
import { ReportView } from "./report-view"

function SetUpFirst() {
  const t = useT().dailyReports
  return (
    <EmptyState
      title={t.setupTitle}
      text={t.setupText}
      action={
        <Link href="/reports/settings" className={cn(buttonStyles.primary, "h-9")}>
          {t.setupButton}
        </Link>
      }
    />
  )
}

function HistoryRow({ report }: { report: ReportSummary }) {
  const t = useT().dailyReports
  const locale = useLocale()
  const failed = report.status === "failed"
  const counts = SECTION_KEYS.filter((key) => key !== "actions" && (report.counts[key] ?? 0) > 0)

  return (
    <li>
      <Link href={`/reports/${encodeURIComponent(report.id)}`} className="flex items-center gap-3 px-4 py-3.5 transition-colors hover:bg-paper-3 sm:px-5">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-foreground">{formatReportDate(report.date, locale)}</span>
            {failed && <Tag tone="bad">{t.history.failed}</Tag>}
            {report.demo && <Tag>{t.history.demo}</Tag>}
          </div>
          {!failed && counts.length > 0 && (
            <p className="mt-1 truncate text-xs text-muted-foreground">
              {counts.map((key) => `${t.sections[key]} ${t.history.items(report.counts[key] ?? 0)}`).join(" · ")}
            </p>
          )}
        </div>
        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
      </Link>
    </li>
  )
}

/** /reports/history: every report, newest first. */
export function ReportHistory() {
  const t = useT().dailyReports
  const config = useReportConfig()
  const history = useReportHistory()

  const error = config.error ?? history.error
  if (error) return <ErrorState error={error} onRetry={() => void Promise.all([config.reload(), history.reload()])} />
  if (config.loading || history.loading) return <LoadingState />
  if (config.data === null && history.reports.length === 0) return <SetUpFirst />
  if (history.reports.length === 0) return <p className={cn(cardStyles, "px-5 py-8 text-center text-sm text-muted-foreground")}>{t.history.empty}</p>

  return (
    <div className="space-y-4">
      <ul className={cn(cardStyles, "divide-y divide-border overflow-hidden")}>
        {history.reports.map((report) => (
          <HistoryRow key={report.id} report={report} />
        ))}
      </ul>
      {history.moreError != null && <ErrorState error={history.moreError} onRetry={() => void history.loadMore()} />}
      {!history.exhausted && (
        <button type="button" onClick={() => void history.loadMore()} disabled={history.loadingMore} className={cn(buttonStyles.secondary, "h-9 w-full")}>
          {history.loadingMore && <Loader2 className="h-4 w-4 animate-spin" />}
          {t.history.loadMore}
        </button>
      )}
    </div>
  )
}

/** /reports/:id: one report from the history. */
export function SingleReport({ id }: { id: string }) {
  const t = useT().dailyReports
  const locale = useLocale()
  const report = useReport(id)
  const config = useReportConfig()

  const back = (
    <Link href="/reports/history" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
      <ArrowLeft className="h-4 w-4" />
      {t.backToHistory}
    </Link>
  )

  if (report.error) return <ErrorState error={report.error} onRetry={() => void report.reload()} />
  if (report.loading) return <LoadingState />
  if (!report.data) {
    return (
      <div className="space-y-4">
        {back}
        <p className={cn(cardStyles, "px-5 py-8 text-center text-sm text-muted-foreground")}>{t.notFound}</p>
      </div>
    )
  }
  return (
    <div className="space-y-5">
      {back}
      <h2 className="text-lg font-semibold text-foreground">{t.reportOf(formatReportDate(report.data.date, locale))}</h2>
      <ReportNotices report={report.data} config={config.data} />
      {report.data.status !== "failed" && <ReportView report={report.data} />}
    </div>
  )
}
