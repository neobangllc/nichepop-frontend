"use client"

import Link from "next/link"
import { CalendarClock, Eye } from "lucide-react"
import { useT } from "@/components/i18n/locale-provider"
import { buttonStyles, cardStyles } from "@/components/radar/ui"
import type { MonitorOffer } from "@/lib/api/agent"
import type { ReportMonitor } from "@/lib/api/report-monitors"
import { monitorOfferPrefill, monitorPrefillHref, type MonitorPrefill } from "@/lib/data/ask-intents"
import { cn } from "@/lib/utils"

type Copy = ReturnType<typeof useT>["ask"]["monitorOffer"]

const pad = (n: number) => String(n).padStart(2, "0")

/** "每周一 10:00", "Every 6 hours", or null without a schedule. */
export function scheduleText(t: Copy, prefill: Pick<MonitorPrefill, "schedule" | "hour" | "minute" | "weekdays" | "every">): string | null {
  const time = prefill.hour === undefined ? "" : `${pad(prefill.hour)}:${pad(prefill.minute ?? 0)}`
  switch (prefill.schedule) {
    case "hourly":
      return prefill.every ? t.hourly(prefill.every) : t.hourlyNoEvery
    case "daily":
      return time ? t.daily(time) : t.dailyNoTime
    case "weekly": {
      const days = prefill.weekdays ?? []
      if (days.join(",") === "1,2,3,4,5") return t.workdays(time)
      return t.weekly(days.map((d) => t.weekdays[d]).join(t.join), time)
    }
    default:
      return null
  }
}

/**
 * The analyst suggests a monitor (backend #46, frontend #45). Like a report offer: under a reply it
 * carries on from the answer; on its own (the reader asked for something on a schedule) it is the
 * answer. The button opens /monitors/new prefilled, where the reader confirms; the card itself
 * creates nothing and costs nothing.
 */
export function MonitorOfferCard({ offer, followsReply, taken }: { offer: MonitorOffer; followsReply: boolean; taken?: ReportMonitor }) {
  const t = useT().ask.monitorOffer
  const prefill = monitorOfferPrefill(offer)
  const rows = [
    { label: t.content, value: offer.prompt },
    { label: t.time, value: scheduleText(t, prefill) },
  ]
  return (
    <>
      <p className="text-sm leading-relaxed text-foreground">{(followsReply ? t.intro : t.introAsked)(offer.subject)}</p>
      {taken ? (
        <Link href={`/monitors/${encodeURIComponent(taken.id)}`} className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-primary">
          <Eye className="h-3.5 w-3.5" />
          {t.taken}
          <span className="font-medium text-foreground">{taken.name}</span>
        </Link>
      ) : (
        <div className={cn(cardStyles, "p-4")}>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-semibold text-foreground">{t.title}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">{t.free}</p>
            </div>
            <Link href={monitorPrefillHref(prefill)} className={cn(buttonStyles.primary, "h-9 shrink-0")}>
              <CalendarClock className="h-3.5 w-3.5" />
              {t.create}
            </Link>
          </div>
          <dl className="mt-3 space-y-1.5 border-t border-border pt-3 text-xs">
            {rows.map((row) => (
              <div key={row.label} className="flex gap-3">
                <dt className="w-14 shrink-0 text-muted-foreground">{row.label}</dt>
                <dd className="min-w-0 break-words text-body">{row.value}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-3 text-xs text-muted-foreground">{t.note}</p>
        </div>
      )}
    </>
  )
}
