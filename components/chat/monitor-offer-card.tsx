"use client"

import Link from "next/link"
import { ArrowRight, CalendarClock, Clock } from "lucide-react"
import { useT } from "@/components/i18n/locale-provider"
import { buttonStyles, cardStyles } from "@/components/radar/ui"
import { NewMonitorLink } from "@/components/report-monitors/monitor-limit"
import { describeSchedule } from "@/components/report-monitors/schedule"
import type { MonitorOffer } from "@/lib/api/agent"
import { monitorOfferPrefill, monitorPrefillHref, scheduleText, type OfferMonitor } from "@/lib/data/ask-intents"
import { cn } from "@/lib/utils"

/**
 * The analyst suggests a monitor (backend #46, frontend #45). Like a report offer: under a reply it
 * carries on from the answer; on its own (the reader asked for something on a schedule) it is the
 * answer. The card is only a way in (rule 1): its button opens /monitors/new prefilled, where the
 * reader confirms; the card creates nothing and costs nothing. Once a monitor was made from it the
 * card shows that monitor as the backend has it (`monitor`): its name, schedule, state and a link;
 * once it was deleted, that it was. Nothing is guessed from subjects or times.
 */
export function MonitorOfferCard({ offer, followsReply, offerMessageId, monitor }: { offer: MonitorOffer; followsReply: boolean; offerMessageId?: string; monitor: OfferMonitor | null }) {
  const dict = useT()
  const t = dict.ask.monitorOffer
  const tm = dict.reportMonitors
  const prefill = monitorOfferPrefill(offer, offerMessageId)
  const intro = <p className="text-sm leading-relaxed text-foreground">{(followsReply ? t.intro : t.introAsked)(offer.subject)}</p>

  if (monitor && !monitor.deleted) {
    const paused = monitor.status === "paused"
    // The tag says the state only; why it is paused is on the monitor's page.
    const state = paused ? tm.status.paused : tm.status.active
    return (
      <>
        {intro}
        <div className={cn(cardStyles, "flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between")}>
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">{t.made}</p>
            <p className="mt-0.5 truncate text-sm font-semibold text-foreground">{monitor.name || offer.subject}</p>
            <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <Clock className="h-3 w-3" />
                {describeSchedule(monitor.schedule, tm.schedule)}
              </span>
              <span className={cn("rounded-md px-1.5 py-0.5 font-medium", paused ? "bg-muted text-muted-foreground" : "bg-mint-soft text-success")}>{state}</span>
            </p>
          </div>
          <Link href={`/monitors/${encodeURIComponent(monitor.id)}`} className={cn(buttonStyles.secondary, "h-9 shrink-0")}>
            {t.toMonitor}
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </>
    )
  }

  const rows = [
    { label: t.content, value: offer.prompt },
    { label: t.time, value: scheduleText(t, prefill) },
  ]
  return (
    <>
      {intro}
      {monitor?.deleted && <p className="text-sm text-muted-foreground">{t.deleted}</p>}
      <div className={cn(cardStyles, "p-4")}>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-semibold text-foreground">{t.title}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">{t.free}</p>
          </div>
          <NewMonitorLink href={monitorPrefillHref(prefill)} className={cn(buttonStyles.primary, "h-9 shrink-0")}>
            <CalendarClock className="h-3.5 w-3.5" />
            {monitor?.deleted ? t.createAgain : t.create}
          </NewMonitorLink>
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
    </>
  )
}
