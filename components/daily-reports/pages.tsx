"use client"

import Link from "next/link"
import { ArrowRight } from "lucide-react"
import { useT } from "@/components/i18n/locale-provider"
import { buttonStyles } from "@/components/radar/ui"
import { cn } from "@/lib/utils"
import { ReportFrame } from "./report-frame"
import { ReportHistory, SingleReport } from "./report-history"
import { ReportSettingsPage } from "./report-settings"

// Reports only keep and show what was generated: the list and one report. What a report is about is
// decided in Ask AI; anything on a schedule belongs to Monitors.

export function HistoryPage() {
  const t = useT().dailyReports
  return (
    <ReportFrame
      title={t.history.title}
      intro={t.list.intro}
      action={
        <Link href="/ask" className={cn(buttonStyles.primary, "h-9")}>
          {t.list.ask}
          <ArrowRight className="h-4 w-4" />
        </Link>
      }
    >
      <ReportHistory />
    </ReportFrame>
  )
}

export function ReportPage({ id }: { id: string }) {
  const t = useT().dailyReports
  return (
    <ReportFrame title={t.nav}>
      <SingleReport id={id} />
    </ReportFrame>
  )
}

/** The schedule's settings, no longer linked from Reports; they move to Monitors. */
export function SettingsPage() {
  const t = useT().dailyReports
  return (
    <ReportFrame title={t.settings.title}>
      <ReportSettingsPage />
    </ReportFrame>
  )
}
