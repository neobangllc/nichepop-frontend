"use client"

import { useState } from "react"
import Link from "next/link"
import { ArrowRight, Bell, Check, CheckCircle2, ExternalLink, Loader2, Share2, Sparkles, XCircle } from "lucide-react"
import { toast } from "sonner"
import { useLocale, useT } from "@/components/i18n/locale-provider"
import { buttonStyles, cardStyles } from "@/components/radar/ui"
import { formatStageMix, type GrowthMonitorStatus, type GrowthRoadmap } from "@/lib/api/growth"
import { shareReport } from "@/lib/api/reports"
import { cn } from "@/lib/utils"

interface GrowthRoadmapViewProps {
  report: GrowthRoadmap
  dayNumber?: number
  monitor?: GrowthMonitorStatus | null
  /** Called when the user clicks the bottom "Enable daily Growth Monitor" CTA inside /growth. */
  onEnableMonitor?: () => void
  /** Optional link to view the saved report on /reports/[id]. */
  reportHref?: string
  /** Hide the bottom Growth Monitor CTA (e.g., on public shared view). */
  hideMonitorCta?: boolean
}

/**
 * Exclusive renderer for `growth_roadmap` reports — used in /growth modal,
 * /reports/[id], and public shared page /r/[id].
 */
export function GrowthRoadmapView({
  report,
  dayNumber = 1,
  monitor,
  onEnableMonitor,
  reportHref,
  hideMonitorCta = false,
}: GrowthRoadmapViewProps) {
  const locale = useLocale()
  const t = useT().growth
  const tr = t.roadmap
  const [sharing, setSharing] = useState(false)
  const [sharedCopied, setSharedCopied] = useState(false)

  const stageLabel = report.stage.label || t.stages[report.stage.code] || report.stage.code
  const mixLabel = formatStageMix(report.stage, locale)
  const progressPct = Math.min(100, Math.max(1, Math.round((dayNumber / 90) * 100)))
  const monitorActive = Boolean(monitor?.enabled)

  const metricCards = [
    { key: "organic_keywords", label: tr.metricsLabels.organic_keywords, value: report.metrics.organic_keywords },
    { key: "monthly_traffic", label: tr.metricsLabels.monthly_traffic, value: report.metrics.monthly_traffic },
    { key: "social_mentions", label: tr.metricsLabels.social_mentions, value: report.metrics.social_mentions },
    { key: "competitor_mentions", label: tr.metricsLabels.competitor_mentions, value: report.metrics.competitor_mentions },
  ]

  const handleShare = async () => {
    setSharing(true)
    try {
      let textToCopy = ""
      if (report.id && !report.id.startsWith("growth-roadmap")) {
        try {
          const shared = await shareReport(report.id)
          const sharePath = shared.path || (shared.share_id ? `/r/${shared.share_id}` : "")
          if (sharePath) textToCopy = `${window.location.origin}${sharePath}`
        } catch {
          // Fallback to copying concise roadmap summary if sharing fails.
        }
      }
      if (textToCopy) {
        await navigator.clipboard.writeText(textToCopy)
        setSharedCopied(true)
        toast.success(tr.shareCopied)
      } else {
        const summary = [
          report.headline || `${report.product_name} · ${stageLabel}`,
          report.stage.summary_line,
          report.criteria,
          report.do_list.length ? `\n${tr.doTitle}:\n- ${report.do_list.join("\n- ")}` : "",
        ]
          .filter(Boolean)
          .join("\n")
        await navigator.clipboard.writeText(summary)
        setSharedCopied(true)
        toast.success(tr.summaryCopied)
      }
      setTimeout(() => setSharedCopied(false), 2500)
    } catch {
      toast.error(t.task.copyFailedToast)
    } finally {
      setSharing(false)
    }
  }

  return (
    <div className="space-y-6">
      {/* Header: stage badge + headline + share */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-rule pb-5">
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-pear px-3 py-1 text-xs font-semibold text-ink">
              <Sparkles className="h-3.5 w-3.5" />
              {stageLabel}
            </span>
            <span className="rounded-full bg-paper-2 px-2.5 py-1 font-mono text-xs font-medium text-body ring-1 ring-rule tabular-nums">
              {t.header.dayProgress(dayNumber, 90)} · {progressPct}%
            </span>
            {mixLabel && (
              <span className="rounded-full bg-sky-soft px-2.5 py-1 text-xs font-medium text-sky-ink">
                {mixLabel}
              </span>
            )}
          </div>
          <h2 className="text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
            {report.headline || `${report.product_name} · ${tr.badge}`}
          </h2>
          {(report.stage.summary_line || report.stage.subtitle) && (
            <p className="text-sm leading-relaxed text-body">
              {report.stage.summary_line || report.stage.subtitle}
            </p>
          )}
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {!hideMonitorCta && (
            <button
              type="button"
              onClick={() => void handleShare()}
              disabled={sharing}
              className={cn(buttonStyles.secondary, "h-9")}
            >
              {sharing ? <Loader2 className="h-4 w-4 animate-spin" /> : sharedCopied ? <Check className="h-4 w-4 text-success" /> : <Share2 className="h-4 w-4" />}
              {sharing ? tr.sharing : tr.share}
            </button>
          )}
          {reportHref && (
            <Link href={reportHref} className={cn(buttonStyles.ghost, "h-9")}>
              {tr.openFullPage}
              <ExternalLink className="h-3.5 w-3.5" />
            </Link>
          )}
        </div>
      </div>

      {/* Quantitative diagnostic criteria & baseline metrics */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="mono-label text-muted-foreground">{tr.criteriaTitle}</h3>
          {report.metrics.data_source && (
            <span className="text-[11px] text-muted-foreground">
              {tr.dataSourceNote(report.metrics.data_source)}
            </span>
          )}
        </div>
        {report.criteria && (
          <p className="rounded-xl border border-rule bg-paper-2 px-4 py-3 text-sm leading-relaxed text-body">
            {report.criteria}
          </p>
        )}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {metricCards.map((item) => (
            <div key={item.key} className="rounded-xl border border-rule bg-raised p-3.5">
              <p className="text-xs font-medium text-muted-foreground">{item.label}</p>
              <p className="mt-1.5 font-mono text-xl font-semibold tabular-nums text-foreground">
                {item.value.toLocaleString("en-US")}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* Do vs Don't list (红黑榜) */}
      {(report.do_list.length > 0 || report.dont_list.length > 0) && (
        <section className="grid gap-4 md:grid-cols-2">
          {report.do_list.length > 0 && (
            <div className="rounded-xl border border-mint/50 bg-mint-soft/50 p-4 sm:p-5">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-success">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                {tr.doTitle}
              </h3>
              <ul className="mt-3 space-y-2.5 text-sm leading-relaxed text-foreground">
                {report.do_list.map((item, idx) => (
                  <li key={`do-${idx}`} className="flex items-start gap-2">
                    <span aria-hidden className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-success" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {report.dont_list.length > 0 && (
            <div className="rounded-xl border border-coral/35 bg-coral-soft/60 p-4 sm:p-5">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-destructive">
                <XCircle className="h-4 w-4 shrink-0" />
                {tr.dontTitle}
              </h3>
              <ul className="mt-3 space-y-2.5 text-sm leading-relaxed text-foreground">
                {report.dont_list.map((item, idx) => (
                  <li key={`dont-${idx}`} className="flex items-start gap-2">
                    <span aria-hidden className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-destructive" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {/* 90-day three-phase rhythm cards */}
      {report.phases.length > 0 && (
        <section>
          <h3 className="mono-label mb-3 text-muted-foreground">{tr.phasesTitle}</h3>
          <div className="grid gap-3 md:grid-cols-3">
            {report.phases.map((phase, idx) => (
              <div
                key={`phase-${phase.phase}-${idx}`}
                className={cn(
                  cardStyles,
                  "flex flex-col p-4",
                  idx === 0 && "border-pear-deep/60 bg-pear-soft/40",
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-semibold text-sky-ink">
                    {phase.days || `Phase ${phase.phase}`}
                  </span>
                  <span className="rounded-full bg-raised px-2 py-0.5 font-mono text-[11px] text-muted-foreground ring-1 ring-rule">
                    P{phase.phase}
                  </span>
                </div>
                <h4 className="mt-2 text-sm font-semibold text-foreground">{phase.title}</h4>
                {phase.focus && <p className="mt-1 text-xs leading-relaxed text-body">{phase.focus}</p>}
                {phase.milestones.length > 0 && (
                  <ul className="mt-3 space-y-1.5 border-t border-rule pt-3 text-xs leading-relaxed text-body">
                    {phase.milestones.map((milestone, mIdx) => (
                      <li key={`ms-${idx}-${mIdx}`} className="flex items-start gap-1.5">
                        <span aria-hidden className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-ink-3" />
                        <span>{milestone}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Action cards preview (when returned by backend) */}
      {report.action_cards.length > 0 && (
        <section>
          <h3 className="mono-label mb-3 text-muted-foreground">{tr.actionCardsTitle}</h3>
          <ul className="space-y-2">
            {report.action_cards.map((card, idx) => (
              <li key={card.task_id || `ac-${idx}`} className="rounded-xl border border-rule bg-raised px-4 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-paper-2 px-2 py-0.5 text-[11px] font-semibold text-body ring-1 ring-rule">
                    {t.taskTypes[card.type] ?? card.type}
                  </span>
                  <span className="text-sm font-semibold text-foreground">{card.title}</span>
                </div>
                {card.why && <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{card.why}</p>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Bottom CTA: Enable daily Growth Monitor */}
      {!hideMonitorCta && (
        <div className="flex flex-col gap-4 rounded-2xl border border-rule bg-paper-2 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <Bell className="h-4 w-4 text-sky-ink" />
              {monitorActive
                ? tr.monitorActiveNote(monitor?.schedule_time ?? "09:00")
                : tr.enableMonitorCta}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {t.monitorModal.subtitleEnable}
            </p>
          </div>
          {onEnableMonitor ? (
            <button type="button" onClick={onEnableMonitor} className={cn(monitorActive ? buttonStyles.secondary : buttonStyles.primary, "h-10 shrink-0")}>
              {monitorActive ? t.day2.adjustCta : tr.enableMonitorCta}
              <ArrowRight className="h-4 w-4" />
            </button>
          ) : (
            <Link href="/growth?open_monitor=1" className={cn(buttonStyles.primary, "h-10 shrink-0")}>
              {tr.enableMonitorCta}
              <ArrowRight className="h-4 w-4" />
            </Link>
          )}
        </div>
      )}
    </div>
  )
}
