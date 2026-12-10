"use client"
/* Hallmark · genre: playful · macrostructure: workbench · design-system: design.md · designed-as-app */

import { Suspense, useEffect, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { ArrowLeft, Check, ChevronRight, Clock, Loader2, Mail, MessageSquare, Pause, Pencil, Play, Plus, Send, Trash2, Zap } from "lucide-react"
import { AccountGate, ApiErrorNotice } from "@/components/account/ui"
import { ReportFrame, formatMoment } from "@/components/daily-reports/report-frame"
import { ReportView } from "@/components/daily-reports/report-view"
import { useLocale, useT } from "@/components/i18n/locale-provider"
import { buttonStyles, cardStyles } from "@/components/radar/ui"
import { EmptyState, ErrorState, LoadingState } from "@/components/workspace/resource-states"
import { useAccount } from "@/hooks/use-account"
import { useMonitorCacheActions, useMonitorRun, useMonitorRuns, useReportMonitor, useReportMonitors, useWaitFor } from "@/hooks/use-report-monitors"
import type { SectionKey } from "@/lib/api/daily-reports"
import {
  createMonitor,
  deleteMonitor,
  EVERY_HOURS,
  MONITOR_LIMITS,
  checkRuns,
  foundNothing,
  getRun,
  isRunning,
  limitCode,
  pauseMonitor,
  resumeMonitor,
  runMonitorNow,
  updateMonitor,
  type MonitorChannel,
  type MonitorRun,
  type MonitorSettings,
  type ReportMonitor,
} from "@/lib/api/report-monitors"
import { parseMonitorPrefill } from "@/lib/data/ask-intents"
import { DEMO_MODE } from "@/lib/demo"
import { LIMIT_CHECK_MS, limitsJustTimedOut, monitorRoom } from "@/lib/monitor-limit"
import type { Dictionary } from "@/lib/i18n/en"
import { cn } from "@/lib/utils"
import { MonitorForm, newMonitorSettings } from "./monitor-form"
import { MonitorLimitPanel, NewMonitorLink } from "./monitor-limit"

type Words = Dictionary["reportMonitors"]

/** The schedule in a few words: "每天 09:00", "每周一 10:00", "每 6 小时". */
export function describeSchedule(s: Pick<MonitorSettings, "frequency" | "hour" | "weekdays" | "every_hours">, w: Words["schedule"]): string {
  if (s.frequency === "hourly") return w.hourly(s.every_hours ?? 24)
  if (s.frequency === "weekly") {
    const days = [...(s.weekdays?.length ? s.weekdays : [1])].sort((a, b) => a - b).map((d) => w.weekdaysShort[d])
    return w.weekly(days.join(w.listJoin), s.hour)
  }
  return w.daily(s.hour)
}

const CHANNEL_ICONS: Record<MonitorChannel, typeof Mail> = { email: Mail, feishu: Send }

function Frame({ title, intro, action, children }: { title: string; intro?: ReactNode; action?: ReactNode; children: ReactNode }) {
  const t = useT().reportMonitors
  return (
    <ReportFrame title={title} intro={intro} action={action} gateText={t.gateText}>
      {children}
    </ReportFrame>
  )
}

/** How many items a run found in each section, as chips; the first is the section people act on. */
function CountChips({ run }: { run: MonitorRun }) {
  const dict = useT()
  const order: SectionKey[] = ["leads", "sentiment", "competitors", "launches", "trends"]
  const counts = order.filter((key) => (run.counts[key] ?? 0) > 0)
  if (counts.length === 0) return null
  return (
    <div className="flex flex-wrap gap-1.5">
      {counts.map((key) => (
        <span key={key} className={cn("inline-flex h-6 items-center gap-1 whitespace-nowrap rounded-full px-2 text-[11px] font-medium ring-1", key === "leads" ? "bg-sky-soft text-sky-ink ring-sky/40" : "bg-raised text-body ring-rule")}>
          {dict.dailyReports.sections[key]}
          <span className="font-mono tabular-nums">{run.counts[key]}</span>
        </span>
      ))}
    </div>
  )
}

/** What a run found: its findings a line each and the counts of each section. Only for a run that found something. */
function Findings({ run, max = 3 }: { run: MonitorRun; max?: number }) {
  const highlights = (run.highlights ?? []).slice(0, max)
  return (
    <div className="space-y-2.5">
      {highlights.length > 0 && (
        <ul className="space-y-1.5">
          {highlights.map((line, index) => (
            <li key={`${line}-${index}`} className="flex gap-2.5 text-sm leading-relaxed text-foreground">
              <span aria-hidden className="mt-[0.6em] h-1.5 w-1.5 shrink-0 rounded-full bg-sky" />
              <span className="min-w-0">{line}</span>
            </li>
          ))}
        </ul>
      )}
      <CountChips run={run} />
    </div>
  )
}

type RunKind = "found" | "quiet" | "running" | "failed"
/** A run still going is running, not failed; one that ended in anything but ready (failed, no credits) did not work. */
const kindOf = (run: MonitorRun): RunKind => (isRunning(run) ? "running" : run.status !== "ready" ? "failed" : foundNothing(run) ? "quiet" : "found")

/** "Run now", pause or resume, edit and delete; delete asks once more in place. "Run now" waits while a run is going. */
function MonitorActions({ monitor, running, onChanged, onDeleted, onRan }: { monitor: ReportMonitor; running: boolean; onChanged: () => void; onDeleted: () => void; onRan: (run: MonitorRun) => void }) {
  const { refresh: refreshAccount } = useAccount()
  const t = useT().reportMonitors
  const locale = useLocale()
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [starting, setStarting] = useState(false)
  const [problem, setProblem] = useState<{ error?: unknown; message?: string } | null>(null)

  const run = async (action: () => Promise<unknown>, after: () => void) => {
    setBusy(true)
    setProblem(null)
    try {
      await action()
      after()
    } catch (error) {
      setProblem(limitCode(error) === "INSUFFICIENT_CREDITS" ? { message: t.form.errors.noCredits } : limitCode(error) === "TOO_FREQUENT" ? { message: t.fastest(24) } : { error })
    } finally {
      setBusy(false)
    }
  }

  if (confirming) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-body">{t.removeConfirm(monitor.name)}</span>
        <button type="button" disabled={busy} onClick={() => void run(() => deleteMonitor(monitor.id, locale), onDeleted)} className={cn(buttonStyles.secondary, "h-8 text-destructive")}>
          {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          {t.remove}
        </button>
        <button type="button" disabled={busy} onClick={() => setConfirming(false)} className={cn(buttonStyles.ghost, "h-8")}>
          {t.cancel}
        </button>
      </div>
    )
  }
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={busy || starting || running}
          onClick={async () => {
            setStarting(true)
            setProblem(null)
            try {
              onRan(await runMonitorNow(monitor.id))
              // The run is charged when it starts: the sidebar's points change now, not when it ends (#60).
              void refreshAccount()
            } catch (error) {
              const code = limitCode(error)
              setProblem(code === "INSUFFICIENT_CREDITS" ? { message: t.form.errors.noCredits } : code === "MONITOR_LIMIT" ? { message: t.runNeedsPlan } : { error })
            } finally {
              setStarting(false)
            }
          }}
          className={cn(buttonStyles.secondary, "h-9")}
        >
          {starting || running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Zap className="h-3.5 w-3.5" />}
          {starting || running ? t.runningNow : t.runNow}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void run(() => (monitor.paused ? resumeMonitor(monitor.id, locale) : pauseMonitor(monitor.id, locale)), onChanged)}
          className={cn(buttonStyles.secondary, "h-9")}
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : monitor.paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
          {monitor.paused ? t.resume : t.pause}
        </button>
        <Link href={`/monitors/${encodeURIComponent(monitor.id)}/edit`} className={cn(buttonStyles.secondary, "h-9")}>
          <Pencil className="h-3.5 w-3.5" />
          {t.edit}
        </Link>
        <button type="button" disabled={busy} onClick={() => setConfirming(true)} aria-label={t.remove} title={t.remove} className={cn(buttonStyles.ghost, "h-9 px-2.5")}>
          <Trash2 className="h-4 w-4" />
        </button>
      </div>
      {problem?.message && (
        <p role="alert" className="text-sm text-destructive">
          {problem.message}{" "}
          <Link href="/pricing" className="font-medium underline">
            {t.upgrade}
          </Link>
        </p>
      )}
      {problem?.error != null && <ApiErrorNotice error={problem.error} />}
    </div>
  )
}

/** The plan's monitors in use, as a bar. */
function QuotaBar({ label, used, max }: { label: string; used: number; max: number }) {
  return (
    <div className={cn(cardStyles, "px-4 py-3")}>
      <p className="text-xs text-muted-foreground">{label}</p>
      <div className="mt-2 h-1.5 rounded-full bg-border">
        {max > 0 && <div className={cn("h-1.5 rounded-full", used >= max ? "bg-warning" : "bg-primary")} style={{ width: `${Math.min(100, (used / max) * 100)}%` }} />}
      </div>
    </div>
  )
}

/** One monitor in the list: what it watches, when and where. What it found is on its own page. */
function MonitorCard({ monitor }: { monitor: ReportMonitor }) {
  const t = useT().reportMonitors
  const locale = useLocale()
  const s = monitor.settings
  const credits = monitor.paused && monitor.paused_reason === "credits"
  return (
    <Link href={`/monitors/${encodeURIComponent(monitor.id)}`} className={cn(cardStyles, "group flex min-w-0 flex-col p-5 transition-colors hover:border-primary/40")}>
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1 rounded-md bg-subtle px-1.5 py-0.5 font-medium text-body ring-1 ring-border">
          <Clock className="h-3 w-3" />
          {describeSchedule(s, t.schedule)}
        </span>
        {monitor.paused && <span className={cn("rounded-md px-1.5 py-0.5 font-medium", credits ? "bg-warning-soft text-warning" : "bg-muted text-muted-foreground")}>{credits ? t.pausedCredits : t.paused}</span>}
        <span className="ml-auto truncate">{!monitor.paused && monitor.next_run_at ? t.nextRun(formatMoment(monitor.next_run_at, locale)) : ""}</span>
      </div>
      <p className="mt-3 text-base font-semibold text-foreground group-hover:text-primary">{monitor.name}</p>
      <p className="mt-0.5 text-sm leading-relaxed text-muted-foreground">{s.question}</p>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {s.channels.length === 0 ? (
          <span className="rounded-full border border-border px-2 py-0.5 text-[11px] text-body">{t.channelsNone}</span>
        ) : (
          s.channels.map((channel, index) => {
            const Icon = CHANNEL_ICONS[channel]
            return (
              <span key={`${channel}-${index}`} className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-[11px] text-body">
                <Icon className="h-3 w-3" />
                {t.channelNames[channel]}
              </span>
            )
          })
        )}
      </div>
    </Link>
  )
}

/** No room for another monitor: none in the plan (no plan yet), or all in use. */
function MonitorLimitNotice({ max, className }: { max: number; className?: string }) {
  const t = useT().reportMonitors
  return (
    <div className={cn(cardStyles, "flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between", className)}>
      <p className="text-sm text-body">{max === 0 ? t.form.errors.noMonitors : t.form.errors.monitorLimit}</p>
      <Link href="/pricing" className={cn(buttonStyles.primary, "h-9 shrink-0")}>
        {t.upgrade}
      </Link>
    </div>
  )
}

function MonitorList({ list }: { list: ReturnType<typeof useReportMonitors> }) {
  const t = useT().reportMonitors

  if (list.error) return <ErrorState error={list.error} onRetry={() => void list.reload()} className="mt-6" />
  if (!list.data) return <LoadingState className="mt-6" />
  const { monitors, limits } = list.data
  const atLimit = limits.monitors >= 0 && limits.used >= limits.monitors

  return (
    <>
      {limits.monitors >= 0 && (
        <div className="mt-6">
          <QuotaBar label={[t.usage(limits.used, limits.monitors), t.fastest(limits.min_interval_hours)].join(" · ")} used={limits.used} max={limits.monitors} />
        </div>
      )}
      {atLimit && <MonitorLimitNotice max={limits.monitors} className="mt-3" />}
      {monitors.length === 0 ? (
        <EmptyState
          className="mt-6"
          title={t.emptyTitle}
          text={t.emptyText}
          action={
            <NewMonitorLink limits={list.fresh ? limits : undefined} className={cn(buttonStyles.primary, "h-9")}>
              <Plus className="h-4 w-4" />
              {t.newMonitor}
            </NewMonitorLink>
          }
        />
      ) : (
        <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2">
          {monitors.map((monitor) => (
            <MonitorCard key={monitor.id} monitor={monitor} />
          ))}
        </div>
      )}
    </>
  )
}

/** /monitors: every monitor as a card; a card opens the monitor and what it found. */
export function MonitorsPage() {
  const dict = useT()
  const t = dict.reportMonitors
  const list = useReportMonitors()
  // With no monitors, the empty card holds the one "New monitor" (#57).
  const empty = list.data?.monitors.length === 0
  return (
    <div className="radar-theme min-h-screen bg-radar-bg text-radar-text">
      <main className="mx-auto max-w-6xl px-4 pb-24 pt-10 sm:px-6">
        <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="max-w-2xl">
            <h1 className="text-3xl font-semibold tracking-tight text-foreground">{t.title}</h1>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{t.intro}</p>
          </div>
          {!empty && (
            <NewMonitorLink limits={list.fresh ? list.data?.limits : undefined} className={cn(buttonStyles.primary, "h-10 shrink-0")}>
              <Plus className="h-4 w-4" />
              {t.newMonitor}
            </NewMonitorLink>
          )}
        </header>

        {/* Real builds keep monitors on the account; demo builds show the examples to anyone. */}
        {DEMO_MODE ? (
          <MonitorList list={list} />
        ) : (
          <div className="mt-6">
            <AccountGate text={t.gateText}>
              <MonitorList list={list} />
            </AccountGate>
          </div>
        )}

        {DEMO_MODE && <p className="mt-6 text-xs text-muted-foreground">{dict.common.demoNote}</p>}
      </main>
    </div>
  )
}

function BackLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
      <ArrowLeft className="h-4 w-4" />
      {children}
    </Link>
  )
}

function Missing({ back, text }: { back: ReactNode; text: string }) {
  return (
    <div className="space-y-4">
      {back}
      <p className={cn(cardStyles, "px-5 py-8 text-center text-sm text-muted-foreground")}>{text}</p>
    </div>
  )
}

/**
 * What the sentence came down to, as the reader confirmed it: what is watched, what to look out
 * for, and where. Quiet on purpose: labels in a narrow column, values as paper pills, two columns
 * on a wide card. The sentence above stays the loudest thing in the card.
 */
function PlanFacts({ settings }: { settings: MonitorSettings }) {
  const dict = useT()
  const t = dict.reportMonitors
  const pill = "inline-flex h-6 items-center gap-1.5 whitespace-nowrap rounded-full bg-paper-2 px-2.5 text-xs text-foreground ring-1 ring-rule"
  const lists: [string, string[]][] = [
    [t.plan.keywords, settings.keywords],
    [t.plan.platforms, settings.platforms.map((p) => dict.dailyReports.platforms[p] ?? p)],
  ]
  return (
    <dl className="grid gap-x-8 gap-y-2.5 border-t border-border pt-3.5 sm:grid-cols-2">
      {settings.targets.length > 0 && (
        <div className="flex items-baseline gap-3 sm:col-span-2">
          <dt className="w-12 shrink-0 text-xs text-muted-foreground">{t.plan.targets}</dt>
          <dd className="flex min-w-0 flex-wrap gap-1.5">
            {settings.targets.map((target, index) => (
              <span key={`${target.name}-${index}`} className={pill}>
                <span className="font-medium">{target.name}</span>
                {target.domain && <span className="text-muted-foreground">{target.domain}</span>}
              </span>
            ))}
          </dd>
        </div>
      )}
      {lists
        .filter(([, values]) => values.length > 0)
        .map(([label, values]) => (
          <div key={label} className="flex items-baseline gap-3">
            <dt className="w-12 shrink-0 text-xs text-muted-foreground">{label}</dt>
            <dd className="flex min-w-0 flex-wrap gap-1.5">
              {values.map((value, index) => (
                <span key={`${value}-${index}`} className={pill}>
                  {value}
                </span>
              ))}
            </dd>
          </div>
        ))}
    </dl>
  )
}

/** Runs in a row that found nothing (or failed) are one line: what matters is the runs that found something. */
type TimelineEntry = { type: "found"; run: MonitorRun } | { type: "running"; run: MonitorRun } | { type: "failed"; run: MonitorRun } | { type: "quiet"; runs: MonitorRun[] }

function timeline(runs: MonitorRun[], onlyFound: boolean): TimelineEntry[] {
  const entries: TimelineEntry[] = []
  for (const run of runs) {
    const kind = kindOf(run)
    if (kind === "found") entries.push({ type: "found", run })
    else if (kind === "running") entries.push({ type: "running", run })
    else if (onlyFound) continue
    else if (kind === "failed") entries.push({ type: "failed", run })
    else {
      const last = entries[entries.length - 1]
      if (last?.type === "quiet") last.runs.push(run)
      else entries.push({ type: "quiet", runs: [run] })
    }
  }
  return entries
}

type Runs = ReturnType<typeof useMonitorRuns>

/**
 * A monitor's history as a timeline: a filled dot and a card for a run that found something, a
 * spinning dot for one still running, a hollow dot and one line for the quiet ones. `runs` is the
 * history with a run just started by hand in front, until the history has it.
 */
function History({ monitorId, history, runs }: { monitorId: string; history: Runs; runs: MonitorRun[] }) {
  const t = useT().reportMonitors
  const locale = useLocale()
  const [onlyFound, setOnlyFound] = useState(false)

  if (history.error && runs.length === 0) return <ErrorState error={history.error} onRetry={() => void history.reload()} />
  if (history.loading && runs.length === 0) return <LoadingState />
  if (runs.length === 0) return <p className={cn(cardStyles, "px-5 py-8 text-center text-sm text-muted-foreground")}>{t.historyEmpty}</p>

  const kinds = runs.map(kindOf)
  const count = (kind: RunKind) => kinds.filter((k) => k === kind).length
  const entries = timeline(runs, onlyFound)
  const span = (runs: MonitorRun[]) => {
    const newest = formatMoment(runs[0].created_at, locale)
    return runs.length === 1 ? newest : `${formatMoment(runs[runs.length - 1].created_at, locale)} – ${newest}`
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="text-sm text-muted-foreground">
          <span className="font-medium text-foreground">{t.statsOf(runs.length)}</span> · {t.stats(count("found"), count("quiet"), count("failed"))}
        </p>
        <button
          type="button"
          aria-pressed={onlyFound}
          onClick={() => setOnlyFound((v) => !v)}
          className={cn("inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3 text-sm ring-1 transition-colors", onlyFound ? "bg-foreground font-medium text-background ring-foreground" : "bg-raised text-body ring-rule hover:bg-paper-3")}
        >
          {onlyFound && <Check className="h-3.5 w-3.5" />}
          {t.onlyFound}
        </button>
      </div>

      {entries.length === 0 ? (
        <p className={cn(cardStyles, "px-5 py-8 text-center text-sm text-muted-foreground")}>{t.noneFound}</p>
      ) : (
        <ol className="relative space-y-3 pl-7 before:absolute before:bottom-3 before:left-[7px] before:top-3 before:w-px before:bg-rule">
          {entries.map((entry) =>
            entry.type === "found" ? (
              <li key={entry.run.id} className="relative">
                <span aria-hidden className="absolute -left-7 top-5 h-[15px] w-[15px] rounded-full bg-sky ring-4 ring-paper" />
                <Link href={`/monitors/${encodeURIComponent(monitorId)}/runs/${encodeURIComponent(entry.run.id)}`} className={cn(cardStyles, "group block p-4 transition-colors hover:border-sky/60 sm:p-5")}>
                  <p className="mb-2.5 flex items-baseline justify-between gap-3">
                    <span className="text-sm font-semibold tabular-nums text-foreground">{formatMoment(entry.run.created_at, locale)}</span>
                    <span className="inline-flex items-center gap-0.5 whitespace-nowrap text-xs font-semibold text-sky-ink">
                      {t.details}
                      <ChevronRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" />
                    </span>
                  </p>
                  <Findings run={entry.run} />
                </Link>
              </li>
            ) : entry.type === "running" ? (
              <li key={entry.run.id} className="relative flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-1 text-sm">
                <span aria-hidden className="absolute -left-7 top-2 flex h-[15px] w-[15px] items-center justify-center rounded-full bg-sky-soft ring-4 ring-paper">
                  <Loader2 className="h-2.5 w-2.5 animate-spin text-sky-ink motion-reduce:animate-none" />
                </span>
                <span className="tabular-nums text-muted-foreground">{formatMoment(entry.run.created_at, locale)}</span>
                <span role="status" className="text-body">{t.runGenerating}</span>
              </li>
            ) : entry.type === "failed" ? (
              <li key={entry.run.id} className="relative flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-1 text-sm">
                <span aria-hidden className="absolute -left-7 top-2 h-[15px] w-[15px] rounded-full bg-warning-soft ring-4 ring-paper" />
                <span className="tabular-nums text-muted-foreground">{formatMoment(entry.run.created_at, locale)}</span>
                <span className="text-body">{t.runFailed}</span>
              </li>
            ) : (
              <li key={entry.runs[0].id} className="relative flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-1 text-sm text-muted-foreground">
                <span aria-hidden className="absolute -left-7 top-2 h-[15px] w-[15px] rounded-full border-2 border-rule bg-paper ring-4 ring-paper" />
                <span className="tabular-nums">{span(entry.runs)}</span>
                <span>{entry.runs.length === 1 ? t.nothingNew : t.quietRuns(entry.runs.length)}</span>
              </li>
            ),
          )}
        </ol>
      )}

      {history.moreError != null && <ErrorState error={history.moreError} onRetry={() => void history.loadMore()} />}
      {!history.exhausted && (
        <button type="button" onClick={() => void history.loadMore()} disabled={history.loadingMore} className={cn(buttonStyles.secondary, "h-9 w-full")}>
          {history.loadingMore && <Loader2 className="h-4 w-4 animate-spin" />}
          {t.loadMore}
        </button>
      )}
    </div>
  )
}

/** /monitors/:id: what the monitor watches, then everything it found, newest first. */
export function MonitorPage({ id }: { id: string }) {
  const t = useT().reportMonitors
  const locale = useLocale()
  const router = useRouter()
  const monitor = useReportMonitor(id)
  const { onMonitorUpdated, onMonitorDeleted, onMonitorRan } = useMonitorCacheActions()
  const back = <BackLink href="/monitors">{t.back}</BackLink>
  const m = monitor.data
  const credits = m?.paused && m.paused_reason === "credits"
  const history = useMonitorRuns(id)
  // The run started by hand, shown first until the history has it.
  const [started, setStarted] = useState<MonitorRun | null>(null)
  const runs = started && !history.runs.some((r) => r.id === started.id) ? [started, ...history.runs] : history.runs
  // `last_run` is the latest finished run (backend #157): what is running shows in the history only.
  const going = runs.filter(isRunning).map((r) => r.id)
  const running = going.length > 0
  // A run finished but reading the history or the monitor again failed: the next read only does that.
  const [stale, setStale] = useState(false)

  // While a run is going, read it every 10 s or so; once one is done, read the history and the
  // monitor again. A failed read leaves the page as it is and the next one tries again.
  const wait = useWaitFor(running || stale, async () => {
    const result = await checkRuns(going, (runId) => getRun(id, runId), async () => (await Promise.all([history.refresh(), monitor.refresh()])).every(Boolean), stale)
    setStale(result.stale)
    if (result.outcome === "done") {
      setStarted(null)
      onMonitorRan(id)
    }
    return result.outcome
  })

  return (
    <Frame title={m?.name ?? t.title} action={
        m ? (
          <MonitorActions
            monitor={m}
            running={running}
            onChanged={() => {
              onMonitorUpdated(id)
              void monitor.reload()
            }}
            onDeleted={() => {
              onMonitorDeleted(id)
              router.push("/monitors")
            }}
            onRan={(run) => {
              setStarted(run)
              onMonitorRan(id)
              void history.reload()
              void monitor.reload()
            }}
          />
        ) : undefined
      }>
      {monitor.error ? (
        <ErrorState error={monitor.error} onRetry={() => void monitor.reload()} />
      ) : monitor.loading && !m ? (
        <LoadingState />
      ) : !m ? (
        <Missing back={back} text={t.notFound} />
      ) : (
        <div className="space-y-8">
          {back}
          <section className={cn(cardStyles, "space-y-3 p-5")}>
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t.watching}</p>
              {m.paused && <span className={cn("rounded-md px-1.5 py-0.5 text-[11px] font-semibold", credits ? "bg-warning-soft text-warning" : "bg-muted text-muted-foreground")}>{credits ? t.pausedCredits : t.paused}</span>}
            </div>
            <p className="flex items-start gap-2 text-base leading-relaxed text-foreground">
              <MessageSquare className="mt-1 h-4 w-4 shrink-0 text-muted-foreground" />
              {m.settings.question}
            </p>
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <Clock className="h-3.5 w-3.5" />
                {describeSchedule(m.settings, t.schedule)}
              </span>
              {m.settings.channels.length === 0 ? (
                <span>{t.channelsNone}</span>
              ) : (
                m.settings.channels.map((channel, index) => {
                  const Icon = CHANNEL_ICONS[channel]
                  return (
                    <span key={`${channel}-${index}`} className="inline-flex items-center gap-1">
                      <Icon className="h-3.5 w-3.5" />
                      {t.channelNames[channel]}
                    </span>
                  )
                })
              )}
              {!m.paused && m.next_run_at && <span>{t.nextRun(formatMoment(m.next_run_at, locale))}</span>}
            </p>
            {credits && <p className="text-xs text-muted-foreground">{t.pausedCreditsText}</p>}
            <PlanFacts settings={m.settings} />
          </section>

          <section aria-labelledby="monitor-history-title">
            <h2 id="monitor-history-title" className="mb-3 text-xl font-semibold tracking-tight text-foreground">
              {t.history}
            </h2>
            <History monitorId={id} history={history} runs={runs} />
            {wait.stuck && <StuckNotice onRetry={() => void wait.retry()} />}
          </section>
        </div>
      )}
    </Frame>
  )
}

/** Reads while waiting for a run have failed several times in a row; the page keeps trying, and this reads at once. */
function StuckNotice({ onRetry }: { onRetry: () => void }) {
  const t = useT().reportMonitors
  return (
    <p role="alert" className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-body">
      {t.pollStuck}
      <button type="button" onClick={onRetry} className={cn(buttonStyles.secondary, "h-8")}>
        {t.retry}
      </button>
    </p>
  )
}

/** /monitors/:id/runs/:runId: what one run found, section by section. */
export function MonitorRunPage({ id, runId }: { id: string; runId: string }) {
  const t = useT().reportMonitors
  const locale = useLocale()
  const monitor = useReportMonitor(id)
  const run = useMonitorRun(id, runId)
  const { onMonitorRan } = useMonitorCacheActions()
  // A run still going is read again until it is done; a failed read keeps "running" shown and the next one tries again.
  const runGoing = isRunning(run.data)
  const wait = useWaitFor(runGoing, async () => ((await run.refresh()) ? "running" : "missed"))
  const sawRunning = useRef(false)
  useEffect(() => {
    if (runGoing) {
      sawRunning.current = true
    } else if (sawRunning.current && run.data) {
      sawRunning.current = false
      onMonitorRan(id)
    }
  }, [runGoing, run.data, id, onMonitorRan])
  const back = <BackLink href={`/monitors/${encodeURIComponent(id)}`}>{monitor.data?.name ?? t.backToMonitor}</BackLink>

  return (
    <Frame title={monitor.data?.name ?? t.title}>
      {run.error ? (
        <ErrorState error={run.error} onRetry={() => void run.reload()} />
      ) : run.loading && !run.data ? (
        <LoadingState />
      ) : !run.data ? (
        <Missing back={back} text={t.runNotFound} />
      ) : (
        <div className="space-y-5">
          {back}
          <div>
            <h2 className="text-xl font-semibold tracking-tight text-foreground">{t.runTitle(formatMoment(run.data.created_at, locale))}</h2>
            {monitor.data && <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{monitor.data.settings.question}</p>}
          </div>
          {run.data.status === "ready" ? (
            <ReportView report={run.data} />
          ) : isRunning(run.data) ? (
            <div className="space-y-3">
              <p role="status" className={cn(cardStyles, "flex items-center justify-center gap-2 px-5 py-8 text-center text-sm text-muted-foreground")}>
                <Loader2 className="h-4 w-4 shrink-0 animate-spin motion-reduce:animate-none" />
                {t.runGenerating}
              </p>
              {wait.stuck && <StuckNotice onRetry={() => void wait.retry()} />}
            </div>
          ) : (
            <p className={cn(cardStyles, "px-5 py-8 text-center text-sm text-muted-foreground")}>{t.runFailed}</p>
          )}
        </div>
      )}
    </Frame>
  )
}

/** What a link from Ask AI carries (lib/data/ask-intents.ts): the sentence, and the time (and channels) the monitor offer prefilled. */
function settingsFromLink(params: URLSearchParams): { prefill: Partial<MonitorSettings>; fromAsk: boolean } {
  const link = parseMonitorPrefill(params)
  if (!link) return { prefill: {}, fromAsk: false }
  const prefill: Partial<MonitorSettings> = { question: link.prompt.slice(0, MONITOR_LIMITS.question) }
  if (link.schedule) prefill.frequency = link.schedule
  // Runs are on the hour: the minute is dropped.
  if (link.hour !== undefined) prefill.hour = link.hour
  if (link.weekdays?.length) prefill.weekdays = [...link.weekdays].sort((a, b) => a - b)
  // An interval the backend does not run (5 hours) becomes the next one it does (6).
  if (link.every) prefill.every_hours = EVERY_HOURS.find((h) => h >= (link.every as number)) ?? 12
  if (link.channels.length) prefill.channels = link.channels
  return { prefill, fromAsk: Boolean(link.prompt) }
}

function NewMonitor() {
  const t = useT().reportMonitors
  const locale = useLocale()
  const router = useRouter()
  const params = useSearchParams()
  const list = useReportMonitors()
  const { onMonitorCreated } = useMonitorCacheActions()
  const [link] = useState(() => settingsFromLink(new URLSearchParams(params.toString())))
  const [initial] = useState(() => newMonitorSettings(locale, link.prefill))
  // With no room for another monitor the page says so instead of the form (#60): nothing to fill in only to be refused.
  // Only freshly fetched backend limits may gate /monitors/new; cached limits are display-only.
  const limits = list.fresh ? list.data?.limits : undefined
  const full = monitorRoom(limits) !== "room"
  // Limits that do not come in time do not keep the reader out: the form shows, and the save is checked (#60 follow-up).
  const [waitedOut, setWaitedOut] = useState(limitsJustTimedOut)
  useEffect(() => {
    const timer = setTimeout(() => setWaitedOut(true), LIMIT_CHECK_MS)
    return () => clearTimeout(timer)
  }, [])

  return (
    <Frame title={t.form.newTitle} intro={t.intro}>
      <div className="space-y-5">
        <BackLink href="/monitors">{t.back}</BackLink>
        {!limits && !waitedOut && !list.settled && !list.error ? (
          <LoadingState />
        ) : full && limits ? (
          <MonitorLimitPanel limits={limits} />
        ) : (
          <MonitorForm
            initial={initial}
            isNew
            readAtOnce={link.fromAsk}
            noMonitors={limits?.monitors === 0}
            minIntervalHours={limits?.min_interval_hours}
            cancelHref="/monitors"
            onSubmit={async (settings) => {
              const created = await createMonitor(settings)
              onMonitorCreated(created)
              router.push(`/monitors/${encodeURIComponent(created.id)}`)
            }}
          />
        )}
      </div>
    </Frame>
  )
}

export function NewMonitorPage() {
  return (
    <Suspense>
      <NewMonitor />
    </Suspense>
  )
}

/** /monitors/:id/edit */
export function EditMonitorPage({ id }: { id: string }) {
  const t = useT().reportMonitors
  const router = useRouter()
  const monitor = useReportMonitor(id)
  const list = useReportMonitors()
  const { onMonitorUpdated } = useMonitorCacheActions()
  const href = `/monitors/${encodeURIComponent(id)}`
  const back = <BackLink href={href}>{monitor.data?.name ?? t.backToMonitor}</BackLink>

  return (
    <Frame title={t.form.editTitle}>
      {monitor.error ? (
        <ErrorState error={monitor.error} onRetry={() => void monitor.reload()} />
      ) : monitor.loading && !monitor.data ? (
        <LoadingState />
      ) : !monitor.data ? (
        <Missing back={<BackLink href="/monitors">{t.back}</BackLink>} text={t.notFound} />
      ) : (
        <div className="space-y-5">
          {back}
          <MonitorForm
            key={monitor.data.id}
            initial={newMonitorSettings(monitor.data.settings.locale, monitor.data.settings)}
            isNew={false}
            minIntervalHours={list.fresh ? list.data?.limits.min_interval_hours : undefined}
            cancelHref={href}
            onSubmit={async (settings) => {
              await updateMonitor(id, settings)
              onMonitorUpdated(id)
              // Saved: back to the monitor, which reads it again (#57).
              router.push(href)
            }}
          />
        </div>
      )}
    </Frame>
  )
}
