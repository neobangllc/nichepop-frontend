"use client"
/* Hallmark · genre: playful · macrostructure: workbench · design-system: design.md · designed-as-app */

import { Suspense, useEffect, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { AlertTriangle, ArrowLeft, Bell, Check, ChevronRight, CircleSlash, Clock, Loader2, Mail, MessageSquare, Pause, Pencil, Play, Plus, Rocket, RotateCcw, Send, Square, Trash2, Zap } from "lucide-react"
import { GrowthMonitorDialog } from "@/components/growth/growth-monitor-dialog"
import { channelsListToMonitorChannel } from "@/lib/api/growth"
import { AccountGate, ApiErrorNotice } from "@/components/account/ui"
import { EndTrialDialog, useEndTrialAvailability } from "@/components/account/end-trial-dialog"
import { ReportFrame, formatMoment } from "@/components/daily-reports/report-frame"
import { ReportView } from "@/components/daily-reports/report-view"
import { useLocale, useLocalizedHref, useT } from "@/components/i18n/locale-provider"
import { buttonStyles, cardStyles } from "@/components/radar/ui"
import { useChatStore } from "@/components/workspace/chat-store"
import { EmptyState, ErrorState, LoadingState } from "@/components/workspace/resource-states"
import { useAccount } from "@/hooks/use-account"
import { useFeishuBinding, useMonitorCacheActions, useMonitorRun, useMonitorRuns, useReportMonitor, useReportMonitors, useWaitFor } from "@/hooks/use-report-monitors"
import type { SectionKey } from "@/lib/api/daily-reports"
import {
  can,
  canRun,
  checkRuns,
  createMonitor,
  creditsShort,
  deleteMonitor,
  getMonitor,
  getRun,
  isGrowthMonitor,
  isRunning,
  isSettling,
  limitCode,
  MonitorChanged,
  MONITOR_LIMITS,
  pauseMonitor,
  resumeMonitor,
  retryRun,
  runMonitorNow,
  runRefused,
  stopRun,
  updateMonitor,
  type Delivery,
  type MonitorChannel,
  type MonitorRun,
  type MonitorSettings,
  type ReportMonitor,
} from "@/lib/api/report-monitors"
import { offerMonitorOf, parseMonitorPrefill } from "@/lib/data/ask-intents"
import { linkMonitorOffer } from "@/lib/data/chat"
import { FIRST_READ_MS, opensDetails, quietLine, runMoved, runStateLabel, runsAhead, sayingItAll } from "@/lib/data/monitor-history"
import { targetParts } from "@/lib/data/monitor-targets"
import { DEMO_MODE } from "@/lib/demo"
import { feishuDownFor, noChannelDelivers } from "@/lib/monitor-channels"
import { LIMIT_CHECK_MS, limitsJustTimedOut, monitorRoom } from "@/lib/monitor-limit"
import type { Dictionary } from "@/lib/i18n/en"
import { cn } from "@/lib/utils"
import { MonitorForm, newMonitorSettings } from "./monitor-form"
import { MonitorLimitPanel, NewMonitorLink } from "./monitor-limit"
import { describeSchedule } from "./schedule"
import { browserZone } from "@/lib/utils/timezones"

export { describeSchedule } from "./schedule"

type Words = Dictionary["reportMonitors"]

const CHANNEL_ICONS: Record<string, typeof Mail> = { email: Mail, feishu: Send }

/** Where to fix a channel that will not deliver: the tab on Connections & push. */
const fixHref = (channel: string) => `/channels?tab=${channel === "email" ? "email" : "feishu"}`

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

/** One push result as a tag: "飞书 · 已推送", "邮件 · 未推送". The tag says only the state (owner, 2026-12-10). */
export function deliveryLabel(d: Delivery, t: Words): string {
  const name = t.channelNames[d.channel] ?? d.channel
  const state = t.push.state[d.status] ?? t.push.state.not_sent
  return `${name} · ${state}`
}

/** Why a push did not go out, in a few words, for hovering a tag and for the run's page; "" when it went out or the page does not know why. */
export function deliveryReason(d: Delivery, t: Words): string {
  if (d.status === "sent" || d.status === "pending") return ""
  const name = t.channelNames[d.channel] ?? d.channel
  if (d.status === "failed") return t.push.reasons.SEND_FAILED(name)
  return (d.reason && t.push.reasons[d.reason] ? t.push.reasons[d.reason] : t.push.reasons.NOT_SENT)(name)
}

/**
 * Where a run's result went (rule 11): one tag per chosen channel, the state only; why a push did not
 * go out is on hover and, with `reasons`, a line under the tags (the run's page). "Nothing new, so
 * nothing was pushed" once when that is all there is to say.
 */
function Deliveries({ deliveries, reasons = false }: { deliveries: Delivery[]; reasons?: boolean }) {
  const t = useT().reportMonitors
  if (deliveries.length === 0) return null
  if (deliveries.every((d) => d.status === "not_sent" && d.reason === "NO_NEWS")) return <p className="text-xs text-muted-foreground">{t.push.noNews}</p>
  const why = deliveries.map((d) => ({ d, reason: deliveryReason(d, t) })).filter((x) => x.reason)
  return (
    <div className="space-y-1">
      <ul className="flex flex-wrap gap-1.5" aria-label={t.push.title}>
        {deliveries.map((d, index) => {
          const Icon = CHANNEL_ICONS[d.channel] ?? Send
          const tone = d.status === "sent" ? "text-success ring-mint" : d.status === "failed" ? "text-destructive ring-destructive/30" : "text-muted-foreground ring-rule"
          const reason = deliveryReason(d, t)
          return (
            <li key={`${d.channel}-${index}`} title={reason || undefined} className={cn("inline-flex h-6 items-center gap-1 rounded-full bg-raised px-2 text-[11px] ring-1", tone)}>
              <Icon className="h-3 w-3" />
              {deliveryLabel(d, t)}
            </li>
          )
        })}
      </ul>
      {reasons && why.length > 0 && (
        <ul className="space-y-0.5 text-xs text-muted-foreground">
          {why.map(({ d, reason }, index) => (
            <li key={`${d.channel}-why-${index}`}>{reason}</li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** Why a run ended as it did, in a few words for the history line ("数据来源出错"); the label says the state. */
export function runShortReason(run: MonitorRun, t: Words): string {
  if (run.status === "failed") return t.failureShort[run.failure_code ?? ""] ?? t.failureShort.other
  if (run.status === "skipped") return t.skipShort[run.skip_reason ?? ""] ?? ""
  return ""
}

/** Why a run ended as it did, in a sentence for the run's page, with what was charged where it matters. */
export function runReason(run: MonitorRun, t: Words): string {
  if (run.status === "failed") return `${t.failure[run.failure_code ?? ""] ?? t.failure.other}${t.notCharged}`
  if (run.status === "canceled") return t.canceledText
  if (run.status === "skipped") return t.skip[run.skip_reason ?? ""] ?? t.skip.other
  return ""
}

/** A run's state as a short label: "排队中：前面大约还有 2 个", "运行中", "失败"… */
export const runLabel = (run: MonitorRun, t: Words): string => runStateLabel(run, t)

/** A failed refusal of a run action, said in place. */
type RunProblem = { message?: string; upgrade?: boolean; error?: unknown }

/**
 * Stop (queued, generating) and Run again (failed, stopped): only what the run's `actions` offer (rule 7).
 * `onChanged(run)` with the run as the backend answered; `onChanged(undefined, true)` when the run had
 * changed meanwhile (409): the page reads it again and says so where the row's change does not take it away.
 */
function RunButtons({ monitorId, run, onChanged, size = "h-8" }: { monitorId: string; run: MonitorRun; onChanged: (run?: MonitorRun, changed?: boolean) => void; size?: string }) {
  const hrefOf = useLocalizedHref()
  const dict = useT()
  const t = dict.reportMonitors
  const canEndTrial = useEndTrialAvailability()
  const [endTrialOpen, setEndTrialOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<RunProblem | null>(null)
  const act = async (call: () => Promise<MonitorRun>) => {
    setBusy(true)
    setProblem(null)
    try {
      onChanged(await call())
    } catch (error) {
      if (runRefused(error)) onChanged(undefined, true)
      else if (limitCode(error) === "INSUFFICIENT_CREDITS") {
        const short = creditsShort(error)
        setProblem({ message: short ? t.form.errors.creditsShort(short.need, short.balance) : t.form.errors.noCredits, upgrade: true })
      }
      else setProblem({ error })
    } finally {
      setBusy(false)
    }
  }
  const stop = canRun(run, "stop")
  const retry = canRun(run, "retry")
  if (!stop && !retry && !problem) return null
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      {stop && (
        <button type="button" disabled={busy} onClick={() => void act(() => stopRun(monitorId, run.id))} className={cn(buttonStyles.secondary, size, "px-2.5 text-xs")}>
          {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Square className="h-3 w-3" />}
          {t.stop}
        </button>
      )}
      {retry && (
        <button type="button" disabled={busy} onClick={() => void act(() => retryRun(monitorId, run.id))} className={cn(buttonStyles.secondary, size, "px-2.5 text-xs")}>
          {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <RotateCcw className="h-3 w-3" />}
          {t.retryRun}
        </button>
      )}
      {problem?.message && (
        <span role="alert" className="text-xs text-destructive">
          {problem.message}
          {problem.upgrade && (
            canEndTrial ? (
              <button type="button" onClick={() => setEndTrialOpen(true)} className="ml-1 cursor-pointer font-medium text-primary underline hover:text-primary-hover">
                {dict.billing.endTrial.triggerForCredits}
              </button>
            ) : (
              <Link href={hrefOf("/pricing")} className="ml-1 font-medium underline">
                {t.topUp}
              </Link>
            )
          )}
        </span>
      )}
      {problem?.error != null && <ApiErrorNotice error={problem.error} />}
      <EndTrialDialog open={endTrialOpen} onOpenChange={setEndTrialOpen} onSuccess={() => setProblem(null)} />
    </span>
  )
}

/**
 * Run now, pause or resume, edit and delete: only what the monitor's `actions` offer (rule 2).
 * Delete asks once more in place. "Run now" waits while a run is going.
 */
function MonitorActions({ monitor, running, minIntervalHours, onChanged, onDeleted, onRan }: { monitor: ReportMonitor; running: boolean; minIntervalHours?: number; onChanged: () => void; onDeleted: () => void; onRan: (run: MonitorRun) => void }) {
  const hrefOf = useLocalizedHref()
  const dict = useT()
  const t = dict.reportMonitors
  const tf = t.form
  const locale = useLocale()
  const canEndTrial = useEndTrialAvailability()
  const [endTrialOpen, setEndTrialOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [starting, setStarting] = useState(false)
  const [problem, setProblem] = useState<{ error?: unknown; message?: string; insufficientCredits?: boolean } | null>(null)

  /** What a refusal says: the plan or the credits, with the way to fix it; anything else as an error. */
  const refused = (error: unknown) => {
    const code = limitCode(error)
    if (code === "INSUFFICIENT_CREDITS") {
      const short = creditsShort(error)
      return { message: short ? tf.errors.creditsShort(short.need, short.balance) : tf.errors.noCredits, insufficientCredits: true }
    }
    if (code === "MONITOR_LIMIT") return { message: tf.errors.monitorLimit }
    if (code === "TOO_FREQUENT") return { message: tf.errors.tooFrequent(minIntervalHours ?? 24) }
    return { error }
  }

  const run = async (action: () => Promise<unknown>, after: () => void) => {
    setBusy(true)
    setProblem(null)
    try {
      await action()
      after()
    } catch (error) {
      setProblem(refused(error))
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
        {problem?.error != null && <ApiErrorNotice error={problem.error} />}
      </div>
    )
  }
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {can(monitor, "run_now") && (
          <button
            type="button"
            disabled={busy || starting || running}
            onClick={async () => {
              setStarting(true)
              setProblem(null)
              try {
                // Credits are checked now and charged once the run is done (rule 8).
                onRan(await runMonitorNow(monitor.id))
              } catch (error) {
                setProblem(limitCode(error) === "MONITOR_LIMIT" ? { message: t.runNeedsPlan } : refused(error))
              } finally {
                setStarting(false)
              }
            }}
            className={cn(buttonStyles.secondary, "h-9")}
          >
            {starting || running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Zap className="h-3.5 w-3.5" />}
            {starting || running ? t.runningNow : t.runNow}
          </button>
        )}
        {(can(monitor, "pause") || can(monitor, "resume")) && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(() => (can(monitor, "resume") ? resumeMonitor(monitor.id, locale) : pauseMonitor(monitor.id, locale)), onChanged)}
            className={cn(buttonStyles.secondary, "h-9")}
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : can(monitor, "resume") ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
            {can(monitor, "resume") ? t.resume : t.pause}
          </button>
        )}
        {can(monitor, "edit") && (
          <Link href={`/monitors/${encodeURIComponent(monitor.id)}/edit`} className={cn(buttonStyles.secondary, "h-9")}>
            <Pencil className="h-3.5 w-3.5" />
            {t.edit}
          </Link>
        )}
        {can(monitor, "delete") && (
          <button type="button" disabled={busy} onClick={() => setConfirming(true)} aria-label={t.remove} title={t.remove} className={cn(buttonStyles.ghost, "h-9 px-2.5")}>
            <Trash2 className="h-4 w-4" />
          </button>
        )}
      </div>
      {problem?.message && (
        <p role="alert" className="text-sm text-destructive">
          {problem.message}{" "}
          {problem.insufficientCredits && canEndTrial ? (
            <button type="button" onClick={() => setEndTrialOpen(true)} className="cursor-pointer font-medium text-primary underline hover:text-primary-hover">
              {dict.billing.endTrial.triggerForCredits}
            </button>
          ) : (
            <Link href={hrefOf("/pricing")} className="font-medium underline">
              {t.upgrade}
            </Link>
          )}
        </p>
      )}
      {problem?.error != null && <ApiErrorNotice error={problem.error} />}
      <EndTrialDialog open={endTrialOpen} onOpenChange={setEndTrialOpen} onSuccess={() => setProblem(null)} />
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

/** The monitor's state as a badge: 正常, or paused and why (rule 2). */
function StatusBadge({ monitor, className }: { monitor: ReportMonitor; className?: string }) {
  const t = useT().reportMonitors
  // The tag says the state only; why it is paused is one sentence on the monitor's page (MonitorNotes).
  if (monitor.status !== "paused") return <span className={cn("rounded-md bg-mint-soft px-1.5 py-0.5 font-medium text-success", className)}>{t.status.active}</span>
  return <span className={cn("rounded-md bg-muted px-1.5 py-0.5 font-medium text-muted-foreground", className)}>{t.status.paused}</span>
}

/**
 * What the reader should know about a monitor, each with the way to fix it: beyond the plan,
 * runs skipped for want of credits (rule 8), a channel that will not deliver (rules 10, 12), the
 * schedule slowed by a plan change (rule 5). `compact`: the list's card, one line each, no links.
 */
function MonitorNotes({ monitor, compact = false }: { monitor: ReportMonitor; compact?: boolean }) {
  const hrefOf = useLocalizedHref()
  const dict = useT()
  const t = dict.reportMonitors
  const canEndTrial = useEndTrialAvailability()
  const [endTrialOpen, setEndTrialOpen] = useState(false)
  const feishuDown = feishuDownFor(monitor, useFeishuBinding().data)
  const notes: { key: string; text: string; href?: string; fix?: string; endTrial?: boolean }[] = []
  if (monitor.credit_skip) {
    notes.push({
      key: "credits",
      text: t.creditSkip(monitor.credit_skip.count),
      href: hrefOf("/pricing"),
      fix: canEndTrial ? dict.billing.endTrial.triggerForCredits : t.topUp,
      endTrial: canEndTrial,
    })
  }
  // The list's card keeps to the credits (rule 8); the reasons are on the monitor's page. A channel
  // that will not deliver is its tag ("飞书 · 未连接", ChannelList), not a line here.
  if (!compact && monitor.status === "paused" && monitor.paused_reason === "over_plan") notes.push({ key: "over_plan", text: t.overPlanText, href: hrefOf("/pricing"), fix: t.upgrade })
  // Every channel it sends to cannot deliver (E9): one sentence says it reaches nowhere but the web; each tag says why.
  if (!compact && noChannelDelivers(monitor, feishuDown)) notes.push({ key: "no_channel", text: t.noChannelDelivers })
  for (const [index, notice] of compact ? [] : monitor.notices.entries()) {
    if (notice.code !== "SCHEDULE_SLOWED" || !notice.from?.frequency) continue
    const from = describeSchedule({ ...notice.from, frequency: notice.from.frequency }, t.schedule)
    notes.push({ key: `slowed-${index}`, text: t.slowed(from, describeSchedule(monitor.settings, t.schedule)), href: hrefOf("/pricing"), fix: t.upgrade })
  }
  if (notes.length === 0) return null
  return (
    <>
    <ul className={cn("space-y-1.5", compact ? "mt-3" : "")}>
      {notes.map((note) => (
        <li key={note.key} className={cn("flex items-start gap-2 text-xs leading-relaxed", compact ? "text-warning" : "rounded-lg bg-warning-soft px-3 py-2 text-body")}>
          <AlertTriangle className={cn("mt-0.5 h-3.5 w-3.5 shrink-0", compact ? "" : "text-warning")} />
          <span className="min-w-0">
            {note.text}
            {!compact && note.endTrial && note.fix ? (
              <button
                type="button"
                onClick={() => setEndTrialOpen(true)}
                className="ml-1 cursor-pointer font-medium text-sky-ink underline decoration-sky/40 underline-offset-4 hover:decoration-sky"
              >
                {note.fix}
              </button>
            ) : !compact && note.href && note.fix && (
              <Link href={note.href} className="ml-1 font-medium text-sky-ink underline decoration-sky/40 underline-offset-4 hover:decoration-sky">
                {note.fix}
              </Link>
            )}
          </span>
        </li>
      ))}
    </ul>
    {!compact && <EndTrialDialog open={endTrialOpen} onOpenChange={setEndTrialOpen} />}
    </>
  )
}

function ChannelList({ monitor, chip }: { monitor: ReportMonitor; chip: boolean }) {
  const t = useT().reportMonitors
  const feishuDown = feishuDownFor(monitor, useFeishuBinding().data)
  const s = monitor.settings
  if (s.channels.length === 0) return <span className={chip ? "rounded-full border border-border px-2 py-0.5 text-[11px] text-body" : undefined}>{t.channelsNone}</span>
  return (
    <>
      {s.channels.map((channel: MonitorChannel, index) => {
        const Icon = CHANNEL_ICONS[channel]
        // A channel that will not deliver says so in its tag: "飞书 · 未连接"; the sentence is on hover,
        // and on the monitor's page the tag opens where to fix it.
        // The backend's health check found the connected group broken (rules 1–2): the same "飞书 · 未连接" tag, unless the monitor already says so.
        const healthDown = channel === "feishu" && feishuDown
        const issue = monitor.channel_issues.find((i) => i.channel === channel) ?? (healthDown ? { channel, code: "NOT_CONNECTED" } : undefined)
        const name = t.channelNames[channel] ?? channel
        const label = issue ? `${name} · ${t.issueState[issue.code] ?? t.issueState.other}` : name
        const hint = healthDown ? t.issue.FEISHU_PROBLEM : issue ? (issue.code === "NOT_CONNECTED" ? t.issue.NOT_CONNECTED : issue.code === "UNSUBSCRIBED" ? t.issue.UNSUBSCRIBED : issue.code === "NO_ADDRESS" ? t.issue.NO_ADDRESS : t.issue.other)(name) : undefined
        const className = cn("inline-flex items-center gap-1", chip && "rounded-full border border-border px-2 py-0.5 text-[11px] text-body", issue && "text-warning", issue && chip && "border-warning/40")
        const body = (
          <>
            <Icon className={chip ? "h-3 w-3" : "h-3.5 w-3.5"} />
            {label}
          </>
        )
        return issue && !chip ? (
          <Link key={`${channel}-${index}`} href={fixHref(channel)} title={hint} className={cn(className, "underline decoration-warning/40 underline-offset-4 hover:decoration-warning")}>
            {body}
          </Link>
        ) : (
          <span key={`${channel}-${index}`} title={hint} className={className}>
            {body}
          </span>
        )
      })}
    </>
  )
}

/** One monitor in the list: what it watches, when, where, and its state. What it found is on its own page. */
function MonitorCard({ monitor }: { monitor: ReportMonitor }) {
  const dict = useT()
  const t = dict.reportMonitors
  const locale = useLocale()
  const s = monitor.settings
  const fromGrowth = isGrowthMonitor(monitor)
  return (
    <Link href={`/monitors/${encodeURIComponent(monitor.id)}`} className={cn(cardStyles, "group flex min-w-0 flex-col p-5 transition-colors hover:border-primary/40")}>
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        {fromGrowth && (
          <span className="inline-flex items-center gap-1 rounded-full bg-pear px-2 py-0.5 text-[11px] font-semibold text-ink">
            <Rocket className="h-3 w-3" />
            {dict.growth.monitorsBadge.label}
          </span>
        )}
        <span className="inline-flex items-center gap-1 rounded-md bg-subtle px-1.5 py-0.5 font-medium text-body ring-1 ring-border">
          <Clock className="h-3 w-3" />
          {describeSchedule(s, t.schedule, browserZone())}
        </span>
        <StatusBadge monitor={monitor} />
        {/* Paused: no next run (rule 2). */}
        <span className="ml-auto truncate">{monitor.status === "active" && monitor.next_run_at ? t.nextRun(formatMoment(monitor.next_run_at, locale)) : ""}</span>
      </div>
      <p className="mt-3 min-w-0 break-words [overflow-wrap:anywhere] text-base font-semibold text-foreground group-hover:text-primary">{monitor.name}</p>
      {/* What it watches, without how often (task #54): the clock above says that. None made: no line. */}
      {s.description && <p className="mt-0.5 min-w-0 break-words [overflow-wrap:anywhere] text-sm leading-relaxed text-muted-foreground">{s.description}</p>}
      <div className="mt-3 flex flex-wrap gap-1.5">
        <ChannelList monitor={monitor} chip />
      </div>
      <MonitorNotes monitor={monitor} compact />
    </Link>
  )
}

/** No room for another monitor: none in the plan (no plan yet), or all in use. */
function MonitorLimitNotice({ max, className }: { max: number; className?: string }) {
  const hrefOf = useLocalizedHref()
  const t = useT().reportMonitors
  return (
    <div className={cn(cardStyles, "flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between", className)}>
      <p className="text-sm text-body">{max === 0 ? t.form.errors.noMonitors : t.form.errors.monitorLimit}</p>
      <Link href={hrefOf("/pricing")} className={cn(buttonStyles.primary, "h-9 shrink-0")}>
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
  const { isAuthenticated } = useAccount()
  // With no monitors, the empty card holds the one "New monitor" (#57). Signed out, the page asks the
  // reader to sign in and has no "New monitor" (owner 12-25), as Reports has no "New report".
  const empty = list.data?.monitors.length === 0
  const canCreate = DEMO_MODE || isAuthenticated
  return (
    <div className="radar-theme min-h-screen bg-radar-bg text-radar-text">
      <main className="mx-auto max-w-6xl px-4 pb-24 pt-10 sm:px-6">
        <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="max-w-2xl">
            <h1 className="text-3xl font-semibold tracking-tight text-foreground">{t.title}</h1>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{t.intro}</p>
          </div>
          {canCreate && !empty && (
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
            {settings.targets.map((target, index) => {
              // The website alone when it already says the name (task #52), as on the tags.
              const { name, domain } = targetParts(target)
              return (
                <span key={`${target.name}-${index}`} className={pill}>
                  {name && <span className="font-medium">{name}</span>}
                  {domain && <span className={name ? "text-muted-foreground" : "font-medium"}>{domain}</span>}
                </span>
              )
            })}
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

/** Ready runs in a row that found nothing are one line: what matters is the runs that found something, and the ones that did not go well. */
type TimelineEntry = { type: "found"; run: MonitorRun } | { type: "state"; run: MonitorRun } | { type: "quiet"; runs: MonitorRun[] }

type RunKind = "found" | "quiet" | "running" | "failed" | "stopped" | "skipped"
const kindOf = (run: MonitorRun): RunKind =>
  opensDetails(run) ? "found" : isRunning(run) ? "running" : run.status === "skipped" ? "skipped" : run.status === "canceled" ? "stopped" : run.status !== "ready" ? "failed" : "quiet"

export function timeline(runs: MonitorRun[], onlyFound: boolean): TimelineEntry[] {
  const entries: TimelineEntry[] = []
  for (const run of runs) {
    const kind = kindOf(run)
    if (kind === "found") entries.push({ type: "found", run })
    else if (kind === "running") entries.push({ type: "state", run })
    else if (onlyFound) continue
    else if (kind !== "quiet") entries.push({ type: "state", run })
    else {
      const last = entries[entries.length - 1]
      if (last?.type === "quiet") last.runs.push(run)
      else entries.push({ type: "quiet", runs: [run] })
    }
  }
  return entries
}

type Runs = ReturnType<typeof useMonitorRuns>

/** The dot on the timeline for a run's state. */
function Dot({ run }: { run: MonitorRun }) {
  const base = "absolute -left-7 top-2 flex h-[15px] w-[15px] items-center justify-center rounded-full ring-4 ring-paper"
  if (isRunning(run))
    return (
      <span aria-hidden className={cn(base, "bg-sky-soft")}>
        <Loader2 className="h-2.5 w-2.5 animate-spin text-sky-ink motion-reduce:animate-none" />
      </span>
    )
  if (run.status === "skipped")
    return (
      <span aria-hidden className={cn(base, "bg-paper")}>
        <CircleSlash className="h-3 w-3 text-muted-foreground" />
      </span>
    )
  return <span aria-hidden className={cn(base, run.status === "canceled" ? "bg-muted" : "bg-warning-soft")} />
}

/**
 * A run that did not end in findings, as one line: its time, its state and why (queued and its
 * place, failed and why, stopped, skipped and why, how many times in a row), and Stop or Run again.
 */
function StateLine({ monitorId, run, onChanged }: { monitorId: string; run: MonitorRun; onChanged: (run?: MonitorRun, changed?: boolean) => void }) {
  const t = useT().reportMonitors
  const locale = useLocale()
  const time =
    run.status === "skipped" && run.skipped_from && run.skipped_to && (run.skipped_count ?? 1) > 1
      ? `${formatMoment(run.skipped_from, locale)} – ${formatMoment(run.skipped_to, locale)}`
      : formatMoment(run.created_at, locale)
  // The label says the state; a few words say why (no state name again, no charge note: those are on the run's page).
  const reason = isRunning(run) ? "" : runShortReason(run, t)
  // A reason that already says it did not run («上一次还没查完，这次没查», 2026-12-15) stands alone, without the 「跳过」 label.
  const said = sayingItAll(run)
  const times = run.status === "skipped" && (run.skipped_count ?? 1) > 1 ? ` · ${t.skippedTimes(run.skipped_count!)}` : ""
  return (
    <li className="relative flex flex-wrap items-center gap-x-3 gap-y-1 py-1 text-sm">
      <Dot run={run} />
      <span className="tabular-nums text-muted-foreground">{time}</span>
      <span role={isRunning(run) ? "status" : undefined} className="font-medium text-body">
        {said ? reason : runLabel(run, t)}
        {times}
      </span>
      {reason && !said && <span className="text-muted-foreground">{reason}</span>}
      {run.kind === "manual" && <span className="text-xs text-muted-foreground">{t.manual}</span>}
      <RunButtons monitorId={monitorId} run={run} onChanged={onChanged} />
      {/* No 「查看详情」 here (task #52, issue 8): only a run that found something has more to show. */}
    </li>
  )
}

/**
 * A monitor's history as a timeline: a filled dot and a card for a run that found something, one
 * line for every other run (rule 6: every time a run was due is in it), nothing-new runs in a row
 * as one line. `runs` is the history with a run just started by hand in front, until the history has it.
 */
function History({ monitorId, history, runs, onChanged }: { monitorId: string; history: Runs; runs: MonitorRun[]; onChanged: (run?: MonitorRun, changed?: boolean) => void }) {
  const t = useT().reportMonitors
  const locale = useLocale()
  const [onlyFound, setOnlyFound] = useState(false)

  if (history.error && runs.length === 0) return <ErrorState error={history.error} onRetry={() => void history.reload()} />
  if (history.loading && runs.length === 0) return <LoadingState />
  if (runs.length === 0) return <p className={cn(cardStyles, "px-5 py-8 text-center text-sm text-muted-foreground")}>{t.historyEmpty}</p>

  const kinds = runs.map(kindOf)
  const count = (kind: RunKind) => kinds.filter((k) => k === kind).length
  const skipped = runs.filter((r) => r.status === "skipped").reduce((n, r) => n + (r.skipped_count ?? 1), 0)
  const entries = timeline(runs, onlyFound)
  const span = (runs: MonitorRun[]) => {
    const newest = formatMoment(runs[0].created_at, locale)
    return runs.length === 1 ? newest : `${formatMoment(runs[runs.length - 1].created_at, locale)} – ${newest}`
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="text-sm text-muted-foreground">
          <span className="font-medium text-foreground">{t.statsOf(runs.length)}</span> · {t.stats(count("found"), count("quiet"), count("failed"), skipped, count("stopped"))}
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
                <Link href={`/monitors/${encodeURIComponent(monitorId)}/runs/${encodeURIComponent(entry.run.id)}`} className={cn(cardStyles, "group block space-y-3 p-4 transition-colors hover:border-sky/60 sm:p-5")}>
                  <p className="flex items-baseline justify-between gap-3">
                    <span className="text-sm font-semibold tabular-nums text-foreground">
                      {formatMoment(entry.run.created_at, locale)}
                      {entry.run.kind === "manual" && <span className="ml-2 text-xs font-normal text-muted-foreground">{t.manual}</span>}
                    </span>
                    <span className="inline-flex items-center gap-0.5 whitespace-nowrap text-xs font-semibold text-sky-ink">
                      {t.details}
                      <ChevronRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" />
                    </span>
                  </p>
                  <Findings run={entry.run} />
                  <Deliveries deliveries={entry.run.deliveries} />
                </Link>
              </li>
            ) : entry.type === "state" ? (
              <StateLine key={entry.run.id} monitorId={monitorId} run={entry.run} onChanged={onChanged} />
            ) : (
              <li key={entry.runs[0].id} className="relative flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-1 text-sm text-muted-foreground">
                <span aria-hidden className="absolute -left-7 top-2 h-[15px] w-[15px] rounded-full border-2 border-rule bg-paper ring-4 ring-paper" />
                <span className="tabular-nums">{span(entry.runs)}</span>
                <span>{quietLine(entry.runs, t)}</span>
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

/** /monitors/:id: what the monitor watches and its state, then every run, newest first. */
export function MonitorPage({ id }: { id: string }) {
  const dict = useT()
  const t = dict.reportMonitors
  const locale = useLocale()
  const router = useRouter()
  const [growthSettingsOpen, setGrowthSettingsOpen] = useState(false)
  const { refresh: refreshAccount } = useAccount()
  const monitor = useReportMonitor(id)
  const list = useReportMonitors()
  const { onMonitorUpdated, onMonitorDeleted, onMonitorRan } = useMonitorCacheActions()
  const back = <BackLink href="/monitors">{t.back}</BackLink>
  const m = monitor.data
  const history = useMonitorRuns(id)
  // A run just started, stopped or run again, as the backend answered: shown in its place (or first)
  // until the history has been read again since.
  const [started, setStarted] = useState<MonitorRun | null>(null)
  // A Stop or Run again that found the run already changed (409): said above the history, which now shows it as it is.
  const [runChanged, setRunChanged] = useState(false)
  const runs = started ? (history.runs.some((r) => r.id === started.id) ? history.runs.map((r) => (r.id === started.id ? started : r)) : [started, ...history.runs]) : history.runs
  // `last_run` is the latest finished run: what is running shows in the history only. A run done
  // but still being pushed is read on too, so "正在推送…" turns into where it went.
  const going = runs.filter(isSettling).map((r) => r.id)
  const runningNow = runs.some(isRunning)
  const running = going.length > 0
  // A run finished but reading the history or the monitor again failed: the next read only does that.
  const [stale, setStale] = useState(false)

  // A run just started or run again is read once more soon (it usually starts within 2 s), then every 10 s.
  const soon = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(soon.current), [])

  const afterRunAction = (run?: MonitorRun, changed = false) => {
    setRunChanged(changed)
    setStarted(run ?? null)
    onMonitorRan(id)
    void history.refresh().then((ok) => {
      if (ok) setStarted(null)
    })
    void monitor.reload()
    if (run && isSettling(run)) {
      clearTimeout(soon.current)
      soon.current = setTimeout(() => void wait.retry(), FIRST_READ_MS)
    }
  }

  // While a run is queued or going, read it every 10 s or so; once one ends, read the history and the
  // monitor again, and the balance (a run is charged when it is done). A failed read leaves the page as it is.
  // One that moved on (queued → running, its place in the queue) has the history read again, so the line says so.
  const wait = useWaitFor(running || stale, async () => {
    const shown = new globalThis.Map(runs.map((r) => [r.id, r]))
    let moved = false
    const read = async (runId: string) => {
      const now = await getRun(id, runId)
      if (runMoved(shown.get(runId), now)) moved = true
      return now
    }
    const result = await checkRuns(going, read, async () => (await Promise.all([history.refresh(), monitor.refresh()])).every(Boolean), stale, isSettling)
    setStale(result.stale)
    if (result.outcome === "done") {
      setStarted(null)
      onMonitorRan(id)
      void refreshAccount()
    } else if (result.outcome === "running" && moved) {
      void history.refresh().then((ok) => {
        if (ok) setStarted(null)
      })
    }
    return result.outcome
  })

  return (
    <Frame
      title={m?.name ?? t.title}
      action={
        m ? (
          <MonitorActions
            monitor={m}
            running={runningNow}
            minIntervalHours={list.data?.limits.min_interval_hours}
            onChanged={() => {
              onMonitorUpdated(id)
              void monitor.reload()
            }}
            onDeleted={() => {
              onMonitorDeleted(id)
              router.push("/monitors")
            }}
            onRan={(run) => afterRunAction(run)}
          />
        ) : undefined
      }
    >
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
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t.watching}</p>
              <StatusBadge monitor={m} className="font-semibold" />
              {isGrowthMonitor(m) && (
                <>
                  <span className="inline-flex items-center gap-1 rounded-full bg-pear px-2.5 py-0.5 text-[11px] font-semibold text-ink">
                    <Rocket className="h-3 w-3" />
                    {dict.growth.monitorsBadge.label}
                  </span>
                  <div className="ml-auto flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setGrowthSettingsOpen(true)}
                      className={cn(buttonStyles.secondary, "h-7 px-2.5 text-xs")}
                    >
                      <Bell className="h-3 w-3" />
                      {dict.growth.monitorsBadge.adjust}
                    </button>
                    <Link href="/growth" className={cn(buttonStyles.ghost, "h-7 px-2 text-xs text-sky-ink")}>
                      {dict.growth.monitorsBadge.openGrowth}
                    </Link>
                  </div>
                </>
              )}
            </div>
            {m.settings.description && (
              <p className="flex items-start gap-2 text-base leading-relaxed text-foreground">
                <MessageSquare className="mt-1 h-4 w-4 shrink-0 text-muted-foreground" />
                {/* A long word or website wraps instead of running out of the box. */}
                <span className="min-w-0 break-words [overflow-wrap:anywhere]">{m.settings.description}</span>
              </p>
            )}
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <Clock className="h-3.5 w-3.5" />
                {describeSchedule(m.settings, t.schedule, browserZone())}
              </span>
              <ChannelList monitor={m} chip={false} />
              {m.status === "active" && m.next_run_at && <span>{t.nextRun(formatMoment(m.next_run_at, locale))}</span>}
            </p>
            <MonitorNotes monitor={m} />
            <PlanFacts settings={m.settings} />
          </section>
          {isGrowthMonitor(m) && (
            <GrowthMonitorDialog
              open={growthSettingsOpen}
              onOpenChange={setGrowthSettingsOpen}
              monitor={{
                enabled: m.status === "active",
                monitor_id: m.id,
                channel: channelsListToMonitorChannel(m.settings.channels),
                schedule_time: `${String(m.settings.hour).padStart(2, "0")}:${String(m.settings.minute).padStart(2, "0")}`,
                timezone: m.settings.timezone,
                next_run_at: m.next_run_at,
                subscription_required: false,
              }}
              stageLabel={(m.stage && dict.growth.stages[m.stage]) || dict.growth.monitorsBadge.label}
              onSaved={() => {
                onMonitorUpdated(id)
                void monitor.reload()
              }}
            />
          )}

          <section aria-labelledby="monitor-history-title">
            <h2 id="monitor-history-title" className="mb-3 text-xl font-semibold tracking-tight text-foreground">
              {t.history}
            </h2>
            {runChanged && (
              <p role="status" className="mb-3 text-sm text-body">
                {t.runChanged}
              </p>
            )}
            <History
              monitorId={id}
              history={history}
              runs={runs}
              onChanged={(run, changed) => afterRunAction(run, changed)}
            />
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

/** /monitors/:id/runs/:runId: one run: its state and why, where it was pushed, and what it found, section by section. */
export function MonitorRunPage({ id, runId }: { id: string; runId: string }) {
  const t = useT().reportMonitors
  const locale = useLocale()
  const { refresh: refreshAccount } = useAccount()
  const monitor = useReportMonitor(id)
  const run = useMonitorRun(id, runId)
  const { onMonitorRan } = useMonitorCacheActions()
  // A run still going is read again until it is done; a failed read keeps "running" shown and the next one tries again.
  const runGoing = isSettling(run.data)
  const wait = useWaitFor(runGoing, async () => ((await run.refresh()) ? "running" : "missed"))
  const sawRunning = useRef(false)
  useEffect(() => {
    if (runGoing) {
      sawRunning.current = true
    } else if (sawRunning.current && run.data) {
      sawRunning.current = false
      onMonitorRan(id)
      void refreshAccount()
    }
  }, [runGoing, run.data, id, onMonitorRan, refreshAccount])
  const back = <BackLink href={`/monitors/${encodeURIComponent(id)}`}>{monitor.data?.name ?? t.backToMonitor}</BackLink>
  const r = run.data
  const [runChanged, setRunChanged] = useState(false)
  // Run again: read once more after 2 s (it usually starts by then), then every 10 s (task #52, issue 9).
  const soon = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(soon.current), [])

  return (
    <Frame title={monitor.data?.name ?? t.title}>
      {run.error ? (
        <ErrorState error={run.error} onRetry={() => void run.reload()} />
      ) : run.loading && !r ? (
        <LoadingState />
      ) : !r ? (
        <Missing back={back} text={t.runNotFound} />
      ) : (
        <div className="space-y-5">
          {back}
          <div className="space-y-2">
            <h2 className="text-xl font-semibold tracking-tight text-foreground">{t.runTitle(formatMoment(r.created_at, locale))}</h2>
            {monitor.data?.settings.description && <p className="min-w-0 break-words [overflow-wrap:anywhere] text-sm leading-relaxed text-muted-foreground">{monitor.data.settings.description}</p>}
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
              {/* Done needs no tag (its findings are below); failed, stopped, queued or running still says so. */}
              {r.status !== "ready" && <span className="font-medium text-foreground">{runLabel(r, t)}</span>}
              {r.kind === "manual" && <span className="text-xs text-muted-foreground">{t.manual}</span>}
              <RunButtons
                monitorId={id}
                run={r}
                size="h-8"
                onChanged={(next, changed) => {
                  setRunChanged(Boolean(changed))
                  onMonitorRan(id)
                  void run.reload()
                  if (next && isSettling(next)) {
                    clearTimeout(soon.current)
                    soon.current = setTimeout(() => void run.refresh(), FIRST_READ_MS)
                  }
                }}
              />
            </p>
            {runChanged && (
              <p role="status" className="text-sm text-body">
                {t.runChanged}
              </p>
            )}
            <Deliveries deliveries={r.deliveries} reasons />
          </div>
          {r.status === "ready" && r.report ? (
            <ReportView report={r.report} />
          ) : r.status === "ready" ? (
            <p className={cn(cardStyles, "px-5 py-8 text-center text-sm text-muted-foreground")}>{t.nothingNew}</p>
          ) : isRunning(r) ? (
            <div className="space-y-3">
              <p role="status" className={cn(cardStyles, "flex items-center justify-center gap-2 px-5 py-8 text-center text-sm text-muted-foreground")}>
                <Loader2 className="h-4 w-4 shrink-0 animate-spin motion-reduce:animate-none" />
                {runsAhead(r) > 0 ? t.runStatus.queued(r.queue_position) : t.runGenerating}
              </p>
              {wait.stuck && <StuckNotice onRetry={() => void wait.retry()} />}
            </div>
          ) : (
            <p className={cn(cardStyles, "px-5 py-8 text-center text-sm text-muted-foreground")}>{runReason(r, t) || t.runFailed}</p>
          )}
        </div>
      )}
    </Frame>
  )
}

/** What a link from Ask AI carries (lib/data/ask-intents.ts): the sentence, the time it said, the channels, and the card it came from. */
export function settingsFromLink(params: URLSearchParams): { prefill: Partial<MonitorSettings>; fromAsk: boolean; offerMessageId?: string; planned?: boolean; asked?: { text: string } } {
  const link = parseMonitorPrefill(params)
  if (!link) return { prefill: {}, fromAsk: false }
  const prefill: Partial<MonitorSettings> = { question: link.prompt.slice(0, MONITOR_LIMITS.question) }
  if (link.schedule) prefill.frequency = link.schedule
  if (link.hour !== undefined) {
    prefill.hour = link.hour
    prefill.minute = link.minute ?? 0
  }
  if (link.weekdays?.length) prefill.weekdays = [...link.weekdays].sort((a, b) => a - b)
  // Only the intervals monitors run at come through (parseMonitorPrefill); nothing is changed here.
  if (link.every) prefill.every_hours = link.every
  if (link.channels.length) prefill.channels = link.channels
  // Set on the card (「更多设置」, 2026-12-11): the plan comes along, and the AI does not read the sentence again.
  if (link.name) prefill.name = link.name
  if (link.keywords?.length) prefill.keywords = link.keywords
  if (link.platforms?.length) prefill.platforms = link.platforms
  const planned = Boolean(link.targets?.length)
  if (link.targets?.length) prefill.targets = link.targets
  // The card's channels as set there, none included (only on the web).
  if (planned) prefill.channels = link.channels
  // The card ran at another frequency than asked for (task #52): the form says so.
  const asked = planned && link.scheduleAsked ? { text: link.scheduleAsked } : undefined
  return { prefill, fromAsk: Boolean(link.prompt), ...(link.offerMessageId ? { offerMessageId: link.offerMessageId } : {}), ...(planned ? { planned } : {}), ...(asked ? { asked } : {}) }
}

function NewMonitor() {
  const t = useT().reportMonitors
  const locale = useLocale()
  const router = useRouter()
  const params = useSearchParams()
  const list = useReportMonitors()
  const { conversations, updateConversation } = useChatStore()
  const { onMonitorCreated } = useMonitorCacheActions()
  const [link] = useState(() => settingsFromLink(new URLSearchParams(params.toString())))
  const [initial] = useState(() => newMonitorSettings(locale, link.prefill))
  // With no room for another monitor the page says so instead of the form (#60): nothing to fill in only to be refused.
  // Only freshly fetched backend limits may gate /monitors/new; cached limits are display-only.
  const limits = list.fresh ? list.data?.limits : undefined
  const full = monitorRoom(limits) !== "room"
  // Created, on the way to its page (owner 12-25): the count it just used is not shown as "no room left"
  // meanwhile, which flashed the limit card before the monitor's page opened when it took the last one.
  const [leaving, setLeaving] = useState(false)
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
        ) : full && limits && !leaving ? (
          <MonitorLimitPanel limits={limits} />
        ) : (
          <MonitorForm
            initial={initial}
            isNew
            readAtOnce={link.fromAsk && !link.planned}
            planned={link.planned}
            initialAsked={link.asked}
            noMonitors={limits?.monitors === 0}
            minIntervalHours={limits?.min_interval_hours}
            cancelHref="/monitors"
            onSubmit={async (settings) => {
              const offerMessageId = link.offerMessageId
              const created = await createMonitor(settings, { offerMessageId })
              // Before the cache counts it: the form stays until the monitor's page opens.
              setLeaving(true)
              onMonitorCreated(created)
              // The card it came from shows this monitor now, as the backend will say when the chat is read again (rule 1).
              if (offerMessageId) {
                const snapshot = offerMonitorOf(created)
                for (const c of conversations) {
                  if (c.messages.some((msg) => msg.role === "ai" && msg.type === "monitor_offer" && msg.offerMessageId === offerMessageId)) updateConversation(c.id, (messages) => linkMonitorOffer(messages, offerMessageId, snapshot))
                }
              }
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
  // The monitor as the form opened on it, fresh from the backend (task #54): its settings version goes
  // with the save, so a change made meanwhile elsewhere (Ask AI, another tab) is not written over. Changed
  // elsewhere: the form opens again on the monitor as it is now, and says so.
  const [opened, setOpened] = useState<{ monitor: ReportMonitor; n: number; changed: boolean } | null>(null)
  if (!opened && monitor.fresh && monitor.data) setOpened({ monitor: monitor.data, n: 0, changed: false })
  const notice = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (opened?.changed) notice.current?.scrollIntoView({ behavior: "smooth", block: "center" })
  }, [opened])

  return (
    <Frame title={t.form.editTitle}>
      {monitor.error ? (
        <ErrorState error={monitor.error} onRetry={() => void monitor.reload()} />
      ) : !opened && (monitor.loading || (monitor.data && !monitor.fresh)) ? (
        <LoadingState />
      ) : !opened ? (
        <Missing back={<BackLink href="/monitors">{t.back}</BackLink>} text={t.notFound} />
      ) : (
        <div className="space-y-5">
          {back}
          {opened.changed && (
            <p ref={notice} role="alert" className="scroll-mt-32 rounded-lg bg-warning-soft px-4 py-3 text-sm font-medium leading-relaxed text-foreground lg:scroll-mt-20">
              {t.form.changedElsewhere}
            </p>
          )}
          <MonitorForm
            key={`${opened.monitor.id}:${opened.n}`}
            initial={newMonitorSettings(opened.monitor.settings.locale, opened.monitor.settings)}
            isNew={false}
            minIntervalHours={list.fresh ? list.data?.limits.min_interval_hours : undefined}
            cancelHref={href}
            onSubmit={async (settings) => {
              try {
                await updateMonitor(id, settings, opened.monitor.settings_version)
              } catch (error) {
                if (!(error instanceof MonitorChanged)) throw error
                const latest = error.latest ?? (await getMonitor(id, settings.locale))
                onMonitorUpdated(id)
                if (!latest) throw error
                setOpened({ monitor: latest, n: opened.n + 1, changed: true })
                return
              }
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
