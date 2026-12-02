"use client"

import type { ReactNode } from "react"
import { AlertTriangle, FlaskConical } from "lucide-react"
import { useT } from "@/components/i18n/locale-provider"
import type { DailyReport } from "@/lib/api/daily-reports"
import { cn } from "@/lib/utils"

function Notice({ tone = "info", icon, children }: { tone?: "info" | "warn"; icon: ReactNode; children: ReactNode }) {
  return (
    <div className={cn("flex items-start gap-2.5 rounded-lg px-4 py-3 text-sm leading-relaxed", tone === "warn" ? "bg-warning-soft text-body" : "bg-primary-soft text-body")}>
      <span className={cn("mt-0.5 shrink-0", tone === "warn" ? "text-warning" : "text-primary")}>{icon}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}

/** Notices above what a run found: that it failed, or that it was made from test data. */
export function ReportNotices({ report }: { report: DailyReport }) {
  const t = useT().dailyReports
  return (
    <div className="space-y-2.5 empty:hidden">
      {report.status === "failed" && (
        <Notice tone="warn" icon={<AlertTriangle className="h-4 w-4" />}>
          {t.failed}
        </Notice>
      )}
      {report.demo && <Notice icon={<FlaskConical className="h-4 w-4" />}>{t.demoData}</Notice>}
    </div>
  )
}
