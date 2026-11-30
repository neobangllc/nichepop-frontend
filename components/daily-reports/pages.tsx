"use client"

import { useT } from "@/components/i18n/locale-provider"
import { ReportFrame } from "./report-frame"
import { ReportHistory, SingleReport } from "./report-history"
import { ReportSettingsPage } from "./report-settings"
import { TodayReport } from "./today-report"

// The four report pages (frontend#23), each in the shared frame.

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

export function SettingsPage() {
  const t = useT().dailyReports
  return (
    <ReportFrame title={t.settings.title}>
      <ReportSettingsPage />
    </ReportFrame>
  )
}
