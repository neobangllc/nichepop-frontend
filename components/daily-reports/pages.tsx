"use client"

import { useT } from "@/components/i18n/locale-provider"
import { ReportFrame } from "./report-frame"
import { ReportHistory, SingleReport } from "./report-history"
import { TodayReport } from "./today-report"

// The report pages (frontend#23), each in the shared frame. Their settings moved to /monitors (backend #152).

export function TodayPage() {
  const t = useT().dailyReports
  return (
    <ReportFrame title={t.title}>
      <TodayReport />
    </ReportFrame>
  )
}

export function HistoryPage() {
  const t = useT().dailyReports
  return (
    <ReportFrame title={t.history.title}>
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
