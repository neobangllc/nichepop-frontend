"use client"

import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ArrowLeft, ArrowRight, ChevronRight, Loader2, MessageSquare, Search, Trash2 } from "lucide-react"
import { ApiErrorNotice } from "@/components/account/ui"
import { useLocale, useT } from "@/components/i18n/locale-provider"
import { ReportView as OneOffReportView } from "@/components/radar/report-view"
import { buttonStyles, cardStyles } from "@/components/radar/ui"
import { EmptyState, ErrorState, LoadingState } from "@/components/workspace/resource-states"
import { useReport, useReportHistory } from "@/hooks/use-daily-reports"
import { SECTION_KEYS } from "@/lib/api/daily-reports"
import { deleteReport, type OneOffReport, type ReportRow, type ReportRowKind } from "@/lib/api/report-list"
import { cn } from "@/lib/utils"
import { formatMoment, formatReportDate } from "./report-frame"
import { Tag } from "./report-item"
import { ReportNotices } from "./report-notices"
import { ReportView as DailyReportView } from "./report-view"

/** Reports are made in Ask AI: the way to a new one. */
function AskLink({ className }: { className?: string }) {
  const t = useT().dailyReports
  return (
    <Link href="/ask" className={cn(buttonStyles.primary, "h-9", className)}>
      {t.list.ask}
      <ArrowRight className="h-4 w-4" />
    </Link>
  )
}

function StatusTag({ status }: { status: string }) {
  const t = useT().dailyReports
  if (status === "generating") {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-primary-soft px-1.5 py-0.5 text-[11px] font-semibold text-primary">
        <Loader2 className="h-3 w-3 animate-spin" />
        {t.list.generating}
      </span>
    )
  }
  if (status === "failed") return <Tag tone="bad">{t.history.failed}</Tag>
  return null
}

function HistoryRow({ report }: { report: ReportRow }) {
  const dict = useT()
  const t = dict.dailyReports
  const locale = useLocale()
  const daily = report.kind === "daily"
  const counts = daily ? SECTION_KEYS.filter((key) => key !== "actions" && (report.counts?.[key] ?? 0) > 0) : []
  const title = daily ? (report.date ? formatReportDate(report.date, locale) : formatMoment(report.created_at, locale)) : report.subject
  const detail = daily
    ? counts.map((key) => `${t.sections[key]} ${t.history.items(report.counts?.[key] ?? 0)}`).join(" · ")
    : report.status === "generating"
      ? t.list.generatingText
      : report.status === "failed"
        ? t.list.failedText
        : report.headline

  return (
    <li>
      <Link href={`/reports/${encodeURIComponent(report.id)}`} className="flex items-center gap-3 px-4 py-3.5 transition-colors hover:bg-paper-3 sm:px-5">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Tag>{daily ? t.list.daily : dict.reports.kinds[report.kind as Exclude<ReportRow["kind"], "daily">]?.label ?? report.kind}</Tag>
            <span className="min-w-0 truncate text-sm font-semibold text-foreground">{title}</span>
            <StatusTag status={report.status} />
            {report.demo && <Tag>{t.history.demo}</Tag>}
          </div>
          {detail && <p className="mt-1 truncate text-xs text-muted-foreground">{detail}</p>}
        </div>
        <span className="hidden shrink-0 text-xs text-muted-foreground tabular-nums sm:block">{formatMoment(report.created_at, locale)}</span>
        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
      </Link>
    </li>
  )
}

/** The filter's order. Product and market are always there; the kinds no longer offered and the scheduled ones only when the list has some. */
const FILTER_KINDS: ReportRowKind[] = ["product", "market", "keyword", "idea"]
const ALWAYS: ReportRowKind[] = ["product", "market"]

/** /reports: every report, newest first, with a filter by kind. */
export function ReportHistory() {
  const dict = useT()
  const t = dict.dailyReports
  const history = useReportHistory()
  const [kind, setKind] = useState<ReportRowKind | "all">("all")
  const [query, setQuery] = useState("")

  if (history.error) return <ErrorState error={history.error} onRetry={() => void history.reload()} />
  if (history.loading && history.reports.length === 0) return <LoadingState />
  if (history.reports.length === 0) return <EmptyState title={t.list.emptyTitle} text={t.list.emptyText} action={<AskLink />} />

  // The filter works on the rows loaded so far: the API lists every kind together.
  const q = query.trim().toLowerCase()
  const shown = history.reports.filter((report) => (kind === "all" || report.kind === kind) && (!q || `${report.subject ?? ""} ${report.headline ?? ""}`.toLowerCase().includes(q)))
  const present = new Set(history.reports.map((report) => report.kind))
  const filters: { id: ReportRowKind | "all"; label: string }[] = [
    { id: "all", label: t.list.all },
    ...FILTER_KINDS.filter((k) => ALWAYS.includes(k) || present.has(k)).map((k) => ({ id: k, label: dict.reports.kinds[k as Exclude<ReportRowKind, "daily">].short })),
  ]

  return (
    <div className="space-y-4">
      <label className="relative block">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t.list.search}
          aria-label={t.list.search}
          className="h-10 w-full rounded-lg bg-raised pl-9 pr-3 text-sm text-foreground outline-none ring-1 ring-rule placeholder:text-faint focus:ring-2 focus:ring-sky"
        />
      </label>
      <div role="group" aria-label={t.list.filter} className="flex flex-wrap gap-1.5">
        {filters.map((filter) => (
          <button
            key={filter.id}
            type="button"
            aria-pressed={kind === filter.id}
            onClick={() => setKind(filter.id)}
            className={cn(
              "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3 text-sm ring-1 transition-colors",
              kind === filter.id ? "bg-foreground font-medium text-background ring-foreground" : "bg-card text-body ring-rule hover:bg-paper-3",
            )}
          >
            {filter.label}
            <span className={cn("text-xs tabular-nums", kind === filter.id ? "opacity-70" : "text-muted-foreground")}>
              {filter.id === "all" ? history.reports.length : history.reports.filter((report) => report.kind === filter.id).length}
            </span>
          </button>
        ))}
      </div>
      {shown.length === 0 ? (
        <p className={cn(cardStyles, "px-5 py-8 text-center text-sm text-muted-foreground")}>{q ? (history.exhausted ? t.list.noneFound : t.list.noneFoundYet) : history.exhausted ? t.list.noneOfKind : t.list.noneOfKindYet}</p>
      ) : (
        <ul className={cn(cardStyles, "divide-y divide-border overflow-hidden")}>
          {shown.map((report) => (
            <HistoryRow key={report.id} report={report} />
          ))}
        </ul>
      )}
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

/** A one-off report of the four kinds: being written, failed, or the report itself. */
function OneOff({ report }: { report: OneOffReport }) {
  const dict = useT()
  const t = dict.dailyReports
  const locale = useLocale()
  const chat = report.conversation_id && report.conversation_id !== "demo" ? `/ask?c=${encodeURIComponent(report.conversation_id)}` : "/ask"
  const router = useRouter()
  const [confirming, setConfirming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [failure, setFailure] = useState<unknown>(null)
  const remove = async () => {
    setDeleting(true)
    setFailure(null)
    try {
      await deleteReport(report.id)
      router.push("/reports")
    } catch (error) {
      setFailure(error)
      setDeleting(false)
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground">
            {dict.reports.kinds[report.kind]?.label ?? report.kind} · {formatMoment(report.created_at, locale)}
          </p>
          <h2 className="mt-1 truncate text-lg font-semibold text-foreground">{report.subject}</h2>
        </div>
        {confirming ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm text-body">{t.list.deleteConfirm}</span>
            <button type="button" onClick={() => void remove()} disabled={deleting} className={cn(buttonStyles.secondary, "h-9 text-destructive")}>
              {deleting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {t.list.delete}
            </button>
            <button type="button" onClick={() => setConfirming(false)} disabled={deleting} className={cn(buttonStyles.ghost, "h-9")}>
              {t.list.cancel}
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <Link href={chat} className={cn(buttonStyles.secondary, "h-9")}>
              <MessageSquare className="h-4 w-4" />
              {t.list.openChat}
            </Link>
            {report.status !== "generating" && (
              <button type="button" onClick={() => setConfirming(true)} aria-label={t.list.delete} title={t.list.delete} className={cn(buttonStyles.ghost, "h-9 px-2.5")}>
                <Trash2 className="h-4 w-4" />
              </button>
            )}
          </div>
        )}
      </div>
      {failure != null && <ApiErrorNotice error={failure} />}
      {report.status === "ready" && report.report ? (
        <div className={cn(cardStyles, "p-5 sm:p-6")}>
          <OneOffReportView report={report.report} />
        </div>
      ) : report.status === "generating" ? (
        <p className={cn(cardStyles, "flex items-center gap-2 px-5 py-8 text-sm text-muted-foreground")}>
          <Loader2 className="h-4 w-4 animate-spin" />
          {t.list.generatingText}
        </p>
      ) : (
        <EmptyState title={t.history.failed} text={t.list.failedText} action={<AskLink />} />
      )}
    </div>
  )
}

/** /reports/:id: one report from the list. */
export function SingleReport({ id }: { id: string }) {
  const t = useT().dailyReports
  const locale = useLocale()
  const report = useReport(id)

  const back = (
    <Link href="/reports" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
      <ArrowLeft className="h-4 w-4" />
      {t.backToHistory}
    </Link>
  )

  if (report.error) return <ErrorState error={report.error} onRetry={() => void report.reload()} />
  if (report.loading && !report.data) return <LoadingState />
  if (!report.data) {
    return (
      <div className="space-y-4">
        {back}
        <p className={cn(cardStyles, "px-5 py-8 text-center text-sm text-muted-foreground")}>{t.notFound}</p>
      </div>
    )
  }
  if (report.data.kind !== "daily") {
    return (
      <div className="space-y-5">
        {back}
        <OneOff report={report.data.oneOff} />
      </div>
    )
  }
  const daily = report.data.daily
  return (
    <div className="space-y-5">
      {back}
      <h2 className="text-lg font-semibold text-foreground">{t.reportOf(formatReportDate(daily.date, locale))}</h2>
      <ReportNotices report={daily} />
      {daily.status !== "failed" && <DailyReportView report={daily} />}
    </div>
  )
}
