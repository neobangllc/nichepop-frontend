"use client"

import type { ReactNode } from "react"
import { AccountGate } from "@/components/account/ui"
import { useT } from "@/components/i18n/locale-provider"
import type { Locale } from "@/lib/i18n"
import { DEMO_MODE } from "@/lib/demo"

/** The frame of every report page: title, an optional action beside it, and the sign-in gate. Reports have no tabs and no settings. */
export function ReportFrame({ title, intro, action, gateText, children }: { title: string; intro?: ReactNode; action?: ReactNode; gateText?: string; children: ReactNode }) {
  const t = useT()

  return (
    <div className="min-h-dvh">
      <main className="mx-auto max-w-4xl px-4 pb-24 pt-6 sm:px-8 sm:pt-8">
        <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">{title}</h1>
            {intro && <div className="mt-1.5 max-w-xl text-sm leading-relaxed text-muted-foreground">{intro}</div>}
          </div>
          {action}
        </header>
        <div className="mt-6">{DEMO_MODE ? children : <AccountGate text={gateText ?? t.dailyReports.gateText}>{children}</AccountGate>}</div>
        {DEMO_MODE && <p className="mt-8 text-xs text-muted-foreground">{t.common.demoNote}</p>}
      </main>
    </div>
  )
}

const tag = (locale: Locale) => (locale === "zh" ? "zh-CN" : "en")

/** A report's date ("2026-11-29") as the reader says it, e.g. "11月29日 周日" or "Sun, Nov 29". */
export function formatReportDate(date: string, locale: Locale): string {
  const [y, m, d] = date.split("-").map(Number)
  if (!y || !m || !d) return date
  const at = new Date(Date.UTC(y, m - 1, d))
  const sameYear = y === new Date().getFullYear()
  return new Intl.DateTimeFormat(tag(locale), { timeZone: "UTC", weekday: "short", month: "short", day: "numeric", year: sameYear ? undefined : "numeric" }).format(at)
}

/** A moment (RFC 3339) in the reader's time, e.g. "12月1日 09:00". */
export function formatMoment(iso: string, locale: Locale): string {
  const at = Date.parse(iso)
  if (Number.isNaN(at)) return ""
  return new Intl.DateTimeFormat(tag(locale), { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(at)
}
