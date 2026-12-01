"use client"

import { useCallback, useState, type ReactNode } from "react"
import Link from "next/link"
import { AlertTriangle, FlaskConical, Loader2, PauseCircle, Sparkles } from "lucide-react"
import { useLocale, useT } from "@/components/i18n/locale-provider"
import { PricingModal } from "@/components/pricing-modal"
import { buttonStyles, cardStyles } from "@/components/radar/ui"
import { EmptyState, ErrorState, LoadingState } from "@/components/workspace/resource-states"
import { useAccount } from "@/hooks/use-account"
import { useDailyReport, useReportConfig, useTodayReport } from "@/hooks/use-daily-reports"
import { useResource } from "@/hooks/use-resource"
import { listReports, type DailyReport, type ReportConfig } from "@/lib/api/daily-reports"
import { SAMPLE_REPORT } from "@/lib/data/daily-reports"
import { DEMO_MODE } from "@/lib/demo"
import { cn } from "@/lib/utils"
import { formatMoment, formatReportDate } from "./report-frame"
import { ReportView } from "./report-view"

/**
 * Known to be on the free plan. While GET /usage has not answered (or failed) the reader
 * counts as paying, so paying readers never see the free plan's offers flash by.
 */
function useFreePlan() {
  const { usage } = useAccount()
  return !DEMO_MODE && usage?.plan === "free"
}

function Notice({ tone = "info", icon, children }: { tone?: "info" | "warn"; icon: ReactNode; children: ReactNode }) {
  return (
    <div className={cn("flex items-start gap-2.5 rounded-lg px-4 py-3 text-sm leading-relaxed", tone === "warn" ? "bg-warning-soft text-body" : "bg-primary-soft text-body")}>
      <span className={cn("mt-0.5 shrink-0", tone === "warn" ? "text-warning" : "text-primary")}>{icon}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}

/** Notices above a report: test data, a failed report, the free plan, paused reports. */
export function ReportNotices({ report, config }: { report: DailyReport; config?: ReportConfig | null }) {
  const t = useT().dailyReports
  const free = useFreePlan()
  return (
    <div className="space-y-2.5 empty:hidden">
      {report.status === "failed" && (
        <Notice tone="warn" icon={<AlertTriangle className="h-4 w-4" />}>
          {t.failed}
        </Notice>
      )}
      {report.demo && (
        <Notice icon={<FlaskConical className="h-4 w-4" />}>{t.demoData}</Notice>
      )}
      {free && <FreeNotice />}
      {config?.settings.paused && (
        <Notice icon={<PauseCircle className="h-4 w-4" />}>
          <Link href="/reports/settings" className="hover:underline">
            {t.paused}
          </Link>
        </Notice>
      )}
    </div>
  )
}

function FreeNotice() {
  const t = useT().dailyReports
  const [open, setOpen] = useState(false)
  return (
    <Notice icon={<Sparkles className="h-4 w-4" />}>
      <span>{t.freeNote}</span>{" "}
      <button type="button" onClick={() => setOpen(true)} className="cursor-pointer font-semibold text-primary hover:text-primary-hover">
        {t.startTrial}
      </button>
      <PricingModal open={open} onOpenChange={setOpen} feature={t.nav} />
    </Notice>
  )
}

/** A report with its date line and notices; a failed report shows only the notice. */
function ShownReport({ report, config, lead }: { report: DailyReport; config: ReportConfig | null; lead?: string }) {
  const t = useT().dailyReports
  const locale = useLocale()
  return (
    <div className="space-y-5">
      <p className="text-sm text-muted-foreground">{lead ?? t.reportOf(formatReportDate(report.date, locale))}</p>
      <ReportNotices report={report} config={config} />
      {report.status !== "failed" && <ReportView report={report} />}
    </div>
  )
}

/** No report today (yet): the latest one, or a line saying none was made yet. */
function LatestReport({ config }: { config: ReportConfig | null }) {
  const t = useT().dailyReports
  const locale = useLocale()
  const loadList = useCallback(() => listReports({ limit: 1 }), [])
  const list = useResource(loadList)
  const latestId = list.data?.[0]?.id ?? ""
  const latest = useDailyReport(latestId)

  if (list.error) return <ErrorState error={list.error} onRetry={() => void list.reload()} />
  if (list.loading) return <LoadingState />
  if (!latestId) return <p className={cn(cardStyles, "px-5 py-8 text-center text-sm text-muted-foreground")}>{t.noReportYet}</p>
  if (latest.error) return <ErrorState error={latest.error} onRetry={() => void latest.reload()} />
  if (latest.loading || !latest.data) return <LoadingState />
  return <ShownReport report={latest.data} config={config} lead={t.latestShown(formatReportDate(latest.data.date, locale))} />
}

function Generating() {
  const t = useT().dailyReports
  return (
    <div className={cn(cardStyles, "flex items-start gap-3 p-6")} role="status">
      <Loader2 className="mt-0.5 h-5 w-5 shrink-0 animate-spin text-primary" />
      <div>
        <p className="text-base font-semibold text-foreground">{t.generatingTitle}</p>
        <p className="mt-1 text-sm leading-relaxed text-body">{t.generatingText}</p>
      </div>
    </div>
  )
}

/** Not set up yet: free readers see the example report and a trial; paying readers go to the settings. */
function NotSetUp() {
  const t = useT().dailyReports
  const free = useFreePlan()
  const [open, setOpen] = useState(false)

  if (!free) {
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

  return (
    <div className="space-y-6">
      <div className={cn(cardStyles, "p-6")}>
        <span className="rounded-md bg-pear px-2 py-0.5 text-xs font-semibold text-ink">{t.sampleBadge}</span>
        <p className="mt-3 text-base font-semibold text-foreground">{t.sampleTitle}</p>
        <p className="mt-1 max-w-xl text-sm leading-relaxed text-body">{t.sampleText}</p>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button type="button" onClick={() => setOpen(true)} className={cn(buttonStyles.primary, "h-9")}>
            {t.startTrial}
          </button>
          <Link href="/reports/settings" className={cn(buttonStyles.secondary, "h-9")}>
            {t.orSetUp}
          </Link>
        </div>
        <PricingModal open={open} onOpenChange={setOpen} feature={t.nav} />
      </div>
      <div className="relative">
        <span className="absolute -top-2.5 right-3 z-10 rounded-md bg-pear px-2 py-0.5 text-xs font-semibold text-ink">{t.sampleBadge}</span>
        <div className="rounded-2xl border border-dashed border-rule p-3 sm:p-5">
          <ReportView report={SAMPLE_REPORT} interactive={false} />
        </div>
      </div>
    </div>
  )
}

/** /reports: today's report, or what stands in for it. */
export function TodayReport() {
  const t = useT().dailyReports
  const locale = useLocale()
  const config = useReportConfig()
  const today = useTodayReport()

  const error = config.error ?? today.error
  if (error) {
    return (
      <ErrorState
        error={error}
        onRetry={() => {
          void config.reload()
          void today.reload()
        }}
      />
    )
  }
  // Polling keeps the shown data, so only the first load shows the spinner.
  if ((config.loading && config.data === null) || (today.loading && today.data === null)) return <LoadingState />
  if (config.data === null || today.data === null) return <NotSetUp />

  const view = today.data
  const next = view.next_run_at && !config.data.settings.paused ? formatMoment(view.next_run_at, locale) : ""

  return (
    <div className="space-y-5">
      {next && <p className="text-xs text-muted-foreground">{t.nextRun(next)}</p>}
      {view.report ? (
        <ShownReport report={view.report} config={config.data} />
      ) : view.generating ? (
        <Generating />
      ) : (
        <LatestReport config={config.data} />
      )}
    </div>
  )
}
