"use client"

import Link from "next/link"
import { CalendarClock, MessageSquare } from "lucide-react"
import { useT } from "@/components/i18n/locale-provider"
import { buttonStyles, cardStyles } from "@/components/radar/ui"
import { monitorPrefillHref, type MonitorPrefill } from "@/lib/data/ask-intents"
import { cn } from "@/lib/utils"

type Copy = ReturnType<typeof useT>["ask"]["scheduleOffer"]

const pad = (n: number) => String(n).padStart(2, "0")

/** "每周一 10:00", "Every 6 hours", or null when the request named no schedule. */
export function scheduleText(t: Copy, prefill: MonitorPrefill): string | null {
  const time = prefill.hour === undefined ? "" : `${pad(prefill.hour)}:${pad(prefill.minute ?? 0)}`
  switch (prefill.schedule) {
    case "hourly":
      return t.hourly(prefill.every ?? 1)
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

/** The analyst offers a scheduled monitor for a "每天提醒我…" request; creating it happens on /monitors/new. */
export function ScheduleOfferCard({ prefill, answered, onAnswer }: { prefill: MonitorPrefill; answered: boolean; onAnswer: () => void }) {
  const t = useT().ask.scheduleOffer
  const when = scheduleText(t, prefill)
  const rows = [
    { label: t.content, value: prefill.prompt },
    { label: t.time, value: when },
    { label: t.channels, value: prefill.channels.length ? prefill.channels.map((c) => t.channelNames[c]).join(t.join) : null },
  ]
  return (
    <>
      <p className="text-sm leading-relaxed text-foreground">{t.intro}</p>
      {!answered && (
        <div className={cn(cardStyles, "p-4")}>
          <p className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <CalendarClock className="h-4 w-4 text-primary" />
            {t.title}
          </p>
          <dl className="mt-3 space-y-1.5 border-t border-border pt-3 text-xs">
            {rows.map((row) => (
              <div key={row.label} className="flex gap-3">
                <dt className="w-14 shrink-0 text-muted-foreground">{row.label}</dt>
                <dd className={cn("min-w-0 break-words", row.value ? "text-body" : "text-faint")}>{row.value ?? t.pickLater}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Link href={monitorPrefillHref(prefill)} className={cn(buttonStyles.primary, "h-9")}>
              <CalendarClock className="h-3.5 w-3.5" />
              {t.create}
            </Link>
            <button onClick={onAnswer} className={cn(buttonStyles.secondary, "h-9")}>
              <MessageSquare className="h-3.5 w-3.5" />
              {t.justAnswer}
            </button>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">{t.note}</p>
        </div>
      )}
    </>
  )
}
