"use client"

import type { ReactNode } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { AccountGate } from "@/components/account/ui"
import { useT } from "@/components/i18n/locale-provider"
import type { Locale } from "@/lib/i18n"
import { DEMO_MODE } from "@/lib/demo"
import { cn } from "@/lib/utils"

const TABS = [
  { key: "today", href: "/reports" },
  { key: "history", href: "/reports/history" },
  { key: "settings", href: "/reports/settings" },
] as const

/** The frame of every report page: title, the Today / History / Settings tabs, and the sign-in gate. */
export function ReportFrame({ title, intro, children }: { title: string; intro?: ReactNode; children: ReactNode }) {
  const t = useT()
  const pathname = usePathname()
  // A single report (/reports/:id) belongs to the history tab.
  const active = pathname === "/reports" ? "today" : pathname.startsWith("/reports/settings") ? "settings" : "history"

  return (
    <div className="min-h-dvh">
      {/* The bar runs the full width; its tabs line up with the centred content below. */}
      <nav
        aria-label={t.dailyReports.nav}
        className="sticky top-14 z-30 border-b border-rule bg-paper/90 backdrop-blur lg:top-0"
      >
        <div className="mx-auto flex max-w-4xl gap-1 px-4 sm:px-8">
          {TABS.map((tab) => (
            <Link
              key={tab.key}
              href={tab.href}
              aria-current={active === tab.key ? "page" : undefined}
              className={cn(
                "-mb-px border-b-2 px-3 py-3 text-sm font-medium transition-colors",
                active === tab.key ? "border-foreground text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {t.dailyReports.tabs[tab.key]}
            </Link>
          ))}
        </div>
      </nav>
      <main className="mx-auto max-w-4xl px-4 pb-24 pt-6 sm:px-8 sm:pt-8">
        <header>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">{title}</h1>
          {intro && <div className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{intro}</div>}
        </header>
        <div className="mt-6">{DEMO_MODE ? children : <AccountGate text={t.dailyReports.gateText}>{children}</AccountGate>}</div>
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
