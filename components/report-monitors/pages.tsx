"use client"

import { Suspense, useCallback, useMemo, useState, type ReactNode } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { ArrowLeft, Pause, Pencil, Play, Plus, Trash2 } from "lucide-react"
import { AccountGate } from "@/components/account/ui"
import { formatMoment } from "@/components/daily-reports/report-frame"
import { defaults, formSettings, MonitorSettingsForm } from "@/components/daily-reports/report-settings"
import { useLocale, useT } from "@/components/i18n/locale-provider"
import { buttonStyles, cardStyles } from "@/components/radar/ui"
import { EmptyState, ErrorState, LoadingState } from "@/components/workspace/resource-states"
import { useAccount } from "@/hooks/use-account"
import { useResource } from "@/hooks/use-resource"
import { saveReportConfig, type ReportSettings } from "@/lib/api/daily-reports"
import {
  createMonitor,
  deleteMonitor,
  getMonitor,
  listMonitors,
  pauseMonitor,
  resumeMonitor,
  updateMonitor,
  type ReportMonitor,
} from "@/lib/api/report-monitors"
import { describeSchedule, prefillFromParams } from "@/lib/data/monitor-schedule"
import { DEMO_MODE } from "@/lib/demo"
import { cn } from "@/lib/utils"

// Monitors (backend #152): the list, a new monitor and a monitor's settings.

function useSignedIn() {
  const { isAuthenticated } = useAccount()
  return DEMO_MODE || isAuthenticated
}

function useMonitorList() {
  const load = useCallback(() => listMonitors(), [])
  return useResource(useSignedIn() ? load : null)
}

function MonitorFrame({ title, intro, back = false, children }: { title: string; intro?: ReactNode; back?: boolean; children: ReactNode }) {
  const t = useT()
  const tm = t.reportMonitors
  return (
    <main className="mx-auto max-w-4xl px-4 pb-24 pt-6 sm:px-8 sm:pt-8">
      {back && (
        <Link href="/monitors" className="mb-4 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-4 w-4" />
          {tm.back}
        </Link>
      )}
      <header>
        <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">{title}</h1>
        {intro && <div className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{intro}</div>}
      </header>
      <div className="mt-6">{DEMO_MODE ? children : <AccountGate text={tm.gateText}>{children}</AccountGate>}</div>
      {DEMO_MODE && <p className="mt-8 text-xs text-muted-foreground">{t.common.demoNote}</p>}
    </main>
  )
}

function MonitorCard({ monitor, onChanged }: { monitor: ReportMonitor; onChanged: () => void }) {
  const tm = useT().reportMonitors
  const locale = useLocale()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const s = monitor.settings
  const channels = s.channels ?? ["email"]

  const act = async (action: () => Promise<unknown>) => {
    setBusy(true)
    setFailed(false)
    try {
      await action()
      onChanged()
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <li className={cn(cardStyles, "flex flex-col gap-3 p-5")}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className="truncate text-base font-semibold text-foreground">{monitor.name}</p>
            {monitor.paused && <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground">{tm.paused}</span>}
          </div>
          {s.question && <p className="mt-1 line-clamp-2 text-sm text-body">{s.question}</p>}
          <p className="mt-1 text-sm text-muted-foreground">
            {describeSchedule(s, tm.scheduleWords)} · {s.timezone} ·{" "}
            {channels.length ? channels.map((c) => tm.form.channelNames[c] ?? c).join(tm.scheduleWords.listJoin) : tm.channelsNone}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap gap-1.5">
          {monitor.paused ? (
            <button type="button" disabled={busy} onClick={() => void act(() => resumeMonitor(monitor.id))} className={cn(buttonStyles.secondary, "h-8 px-2.5")}>
              <Play className="h-3.5 w-3.5" />
              {tm.resume}
            </button>
          ) : (
            <button type="button" disabled={busy} onClick={() => void act(() => pauseMonitor(monitor.id))} className={cn(buttonStyles.secondary, "h-8 px-2.5")}>
              <Pause className="h-3.5 w-3.5" />
              {tm.pause}
            </button>
          )}
          <Link href={`/monitors/${monitor.id}/edit`} className={cn(buttonStyles.secondary, "h-8 px-2.5")}>
            <Pencil className="h-3.5 w-3.5" />
            {tm.edit}
          </Link>
          <button
            type="button"
            disabled={busy}
            aria-label={tm.delete}
            onClick={() => {
              if (window.confirm(tm.confirmDelete(monitor.name))) void act(() => deleteMonitor(monitor.id))
            }}
            className={cn(buttonStyles.ghost, "h-8 px-2 text-muted-foreground hover:text-destructive")}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-border pt-3 text-xs text-muted-foreground">
        {!monitor.paused && <span>{tm.nextRun(formatMoment(monitor.next_run_at, locale))}</span>}
        <span>
          {monitor.last_run_at ? tm.lastRun(formatMoment(monitor.last_run_at, locale)) : tm.never}
          {monitor.last_status && ` · ${tm.lastStatus[monitor.last_status] ?? monitor.last_status}`}
        </span>
        {monitor.last_report && (
          <Link href={`/reports/${monitor.last_report.id}`} className="font-medium text-foreground hover:underline">
            {tm.openReport}
          </Link>
        )}
      </div>
      {monitor.paused_reason === "credits" && (
        <p className="text-sm text-destructive">
          {tm.pausedCredits}{" "}
          <Link href="/pricing" className="font-medium underline">
            {tm.upgrade}
          </Link>
        </p>
      )}
      {failed && (
        <p role="alert" className="text-sm text-destructive">
          {tm.actionFailed}
        </p>
      )}
    </li>
  )
}

function MonitorList() {
  const tm = useT().reportMonitors
  const list = useMonitorList()
  if (list.error) return <ErrorState error={list.error} onRetry={() => void list.reload()} />
  if (list.loading || !list.data) return <LoadingState />
  const { monitors, limits } = list.data
  const atLimit = limits.monitors >= 0 && limits.used >= limits.monitors

  return (
    <div className="space-y-5">
      <div className={cn(cardStyles, "flex flex-wrap items-center justify-between gap-3 px-4 py-3")}>
        <p className="text-sm text-body">
          {tm.usage(limits.used, limits.monitors)} · {tm.fastest(limits.min_interval_hours)}
          {limits.run_credits > 0 && ` · ${tm.perRun(limits.run_credits)}`}
          {limits.balance !== undefined && ` · ${tm.balance(limits.balance)}`}
        </p>
        {atLimit ? (
          <span className="flex items-center gap-3 text-sm text-muted-foreground">
            {tm.atLimit}
            <Link href="/pricing" className={cn(buttonStyles.primary, "h-9")}>
              {tm.upgrade}
            </Link>
          </span>
        ) : (
          <Link href="/monitors/new" className={cn(buttonStyles.primary, "h-9")}>
            <Plus className="h-4 w-4" />
            {tm.new}
          </Link>
        )}
      </div>
      {monitors.length === 0 ? (
        <EmptyState
          title={tm.empty}
          text={tm.emptyText}
          action={
            <Link href="/monitors/new" className={cn(buttonStyles.primary, "h-9")}>
              <Plus className="h-4 w-4" />
              {tm.new}
            </Link>
          }
        />
      ) : (
        <ul className="space-y-3">
          {monitors.map((monitor) => (
            <MonitorCard key={monitor.id} monitor={monitor} onChanged={() => void list.reload()} />
          ))}
        </ul>
      )}
    </div>
  )
}

/** /monitors */
export function MonitorsPage() {
  const tm = useT().reportMonitors
  return (
    <MonitorFrame title={tm.title} intro={tm.intro}>
      <MonitorList />
    </MonitorFrame>
  )
}

function NewMonitor() {
  const tm = useT().reportMonitors
  const locale = useLocale()
  const router = useRouter()
  const params = useSearchParams()
  const list = useMonitorList()
  const prefill = useMemo(() => prefillFromParams(new URLSearchParams(params.toString())), [params])

  if (list.error) return <ErrorState error={list.error} onRetry={() => void list.reload()} />
  if (list.loading || !list.data) return <LoadingState />
  const { monitors, limits } = list.data
  // The first monitor is the report config: saving it makes the first report right away.
  const first = monitors.length === 0
  // A new monitor starts from what the first one watches.
  const base: ReportSettings = monitors[0] ? { ...formSettings(monitors[0].settings, locale), name: "", question: "" } : defaults(locale)
  const initial: ReportSettings = { ...base, ...prefill }

  return (
    <div className="space-y-5">
      {prefill && <p className="text-sm text-muted-foreground">{tm.fromAsk}</p>}
      {first && <p className="text-sm text-muted-foreground">{tm.firstNote}</p>}
      <MonitorSettingsForm
        initial={initial}
        isNew
        submitLabel={first ? tm.form.createFirst : tm.form.create}
        minIntervalHours={limits.min_interval_hours}
        onSubmit={(settings) => (first ? saveReportConfig(settings) : createMonitor(settings))}
        // The first report is on its way: watch it arrive on /reports.
        onSaved={() => router.push(first ? "/reports" : "/monitors")}
      />
    </div>
  )
}

/** /monitors/new, prefilled from Ask AI's link when it carries one. */
export function NewMonitorPage() {
  const tm = useT().reportMonitors
  return (
    <MonitorFrame title={tm.newTitle} back>
      <Suspense>
        <NewMonitor />
      </Suspense>
    </MonitorFrame>
  )
}

function EditMonitor({ id }: { id: string }) {
  const tm = useT().reportMonitors
  const locale = useLocale()
  const load = useCallback(() => Promise.all([getMonitor(id), listMonitors()]), [id])
  const data = useResource(useSignedIn() ? load : null)
  if (data.error) return <ErrorState error={data.error} onRetry={() => void data.reload()} />
  if (data.loading || !data.data) return <LoadingState />
  const [monitor, list] = data.data
  if (!monitor) return <EmptyState title={tm.notFound} />
  return (
    <MonitorSettingsForm
      key={monitor.id}
      initial={formSettings(monitor.settings, locale)}
      isNew={false}
      submitLabel={tm.form.save}
      minIntervalHours={list.limits.min_interval_hours}
      onSubmit={(settings) => updateMonitor(monitor.id, settings)}
    />
  )
}

/** /monitors/:id/edit */
export function EditMonitorPage({ id }: { id: string }) {
  const tm = useT().reportMonitors
  return (
    <MonitorFrame title={tm.editTitle} back>
      <EditMonitor id={id} />
    </MonitorFrame>
  )
}
