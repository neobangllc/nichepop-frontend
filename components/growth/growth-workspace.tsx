"use client"

import { Suspense, useCallback, useEffect, useRef, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import {
  ArrowRight,
  Bell,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileBarChart2,
  Loader2,
  Lock,
  PartyPopper,
  Pencil,
  Rocket,
  Sparkles,
} from "lucide-react"
import { toast } from "sonner"
import LoginDialog from "@/components/LoginDialog"
import { GrowthMonitorDialog } from "@/components/growth/growth-monitor-dialog"
import { GrowthOnboarding } from "@/components/growth/growth-onboarding"
import { GrowthRoadmapView } from "@/components/growth/growth-roadmap-view"
import { GrowthTaskCard } from "@/components/growth/growth-task-card"
import { useLocale, useT } from "@/components/i18n/locale-provider"
import { buttonStyles, cardStyles } from "@/components/radar/ui"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { ErrorState, LoadingState } from "@/components/workspace/resource-states"
import { useAccount } from "@/hooks/use-account"
import {
  enableGrowthMonitor,
  getGrowthWorkspace,
  GROWTH_PENDING_MONITOR_KEY,
  normalizeWebsiteUrl,
  parsePushTime,
  updateGrowthTask,
  type EnableGrowthMonitorInput,
  type GrowthMonitorState,
  type GrowthProfile,
  type GrowthTask,
  type GrowthWorkspace,
} from "@/lib/api/growth"
import { DEMO_MODE } from "@/lib/demo"
import { cn } from "@/lib/utils"
import { browserZone } from "@/lib/utils/timezones"

export function GrowthWorkspacePage() {
  return (
    <Suspense>
      <GrowthWorkspaceInner />
    </Suspense>
  )
}

function GrowthWorkspaceInner() {
  const locale = useLocale()
  const dict = useT()
  const t = dict.growth
  const router = useRouter()
  const searchParams = useSearchParams()
  const { ready, isAuthenticated, refresh: refreshAccount } = useAccount()

  const queryUrl = searchParams.get("url")?.trim() || ""
  const normalizedQueryUrl = normalizeWebsiteUrl(queryUrl) || queryUrl
  const activateMonitorParam = searchParams.get("activate_monitor") === "1"
  const checkoutParam = searchParams.get("checkout")
  const openMonitorParam = searchParams.get("open_monitor") === "1"

  const signedIn = DEMO_MODE || isAuthenticated
  const [loginOpen, setLoginOpen] = useState(false)

  const [workspace, setWorkspace] = useState<GrowthWorkspace | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<unknown>(null)
  const [reloadTick, setReloadTick] = useState(0)

  // Default only the 1st today task expanded to avoid cognitive overload.
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null)
  const [busyTask, setBusyTask] = useState<{ id: string; action: "complete" | "skip" } | null>(null)
  const [completedOpen, setCompletedOpen] = useState(false)

  // Soft check-in prompt when user clicks "Copy draft & open post" and returns to this tab.
  const [outboundTaskIds, setOutboundTaskIds] = useState<ReadonlySet<string>>(() => new Set())
  const [returnedTaskIds, setReturnedTaskIds] = useState<ReadonlySet<string>>(() => new Set())
  const outboundRef = useRef(outboundTaskIds)
  useEffect(() => {
    outboundRef.current = outboundTaskIds
  }, [outboundTaskIds])

  // Modals
  const [reportOpen, setReportOpen] = useState(false)
  const [editProfileOpen, setEditProfileOpen] = useState(false)
  const [monitorDialogOpen, setMonitorDialogOpen] = useState(false)

  // Post-Stripe checkout auto-activation banner
  const [activatingMonitor, setActivatingMonitor] = useState(false)
  const [activationError, setActivationError] = useState(false)
  const checkoutHandled = useRef(false)
  const openMonitorHandled = useRef(false)

  const loadWorkspace = () => {
    setLoading(true)
    setError(null)
    setReloadTick((n) => n + 1)
  }

  useEffect(() => {
    if (!ready || !signedIn) return
    let cancelled = false
    getGrowthWorkspace(locale)
      .then((data) => {
        if (cancelled) return
        setWorkspace(data)
        if (data && data.today_tasks.length > 0) {
          const allPending = [...data.today_tasks, ...data.weekly_tasks]
          const firstId = data.today_tasks[0].id
          setExpandedTaskId((prev) => (prev && allPending.some((task) => task.id === prev) ? prev : firstId))
        } else {
          setExpandedTaskId(null)
        }
        setError(null)
      })
      .catch((err) => {
        if (!cancelled) setError(err)
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [ready, signedIn, locale, reloadTick])

  // Track tab visibility / window focus to show gentle check-in prompt after outbound post open.
  useEffect(() => {
    const onReturn = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return
      if (outboundRef.current.size === 0) return
      setReturnedTaskIds((prev) => {
        const next = new Set(prev)
        for (const id of outboundRef.current) next.add(id)
        return next
      })
    }
    document.addEventListener("visibilitychange", onReturn)
    window.addEventListener("focus", onReturn)
    return () => {
      document.removeEventListener("visibilitychange", onReturn)
      window.removeEventListener("focus", onReturn)
    }
  }, [])

  // Auto-open monitor dialog when linked from /reports/[id] via /growth?open_monitor=1
  useEffect(() => {
    if (!openMonitorParam || openMonitorHandled.current || !workspace?.profile) return
    openMonitorHandled.current = true
    setMonitorDialogOpen(true)
    router.replace("/growth", { scroll: false })
  }, [openMonitorParam, router, workspace?.profile])

  const activatePendingMonitor = useCallback(async () => {
    setActivatingMonitor(true)
    setActivationError(false)
    let saved: Partial<EnableGrowthMonitorInput> | null = null
    try {
      const raw = window.sessionStorage.getItem(GROWTH_PENDING_MONITOR_KEY)
      if (raw) saved = JSON.parse(raw) as Partial<EnableGrowthMonitorInput>
    } catch {
      saved = null
    }
    const parsed = parsePushTime(saved?.time, saved?.hour ?? 9, saved?.minute ?? 0)
    const input: EnableGrowthMonitorInput = {
      channels: saved?.channels && saved.channels.length > 0 ? saved.channels : ["email"],
      time: parsed.time,
      hour: parsed.hour,
      minute: parsed.minute,
      timezone: saved?.timezone || browserZone(),
      locale,
    }

    // Retry briefly in case Stripe webhook is still finalizing subscription state.
    const delays = [0, 2000, 3500]
    let activated: GrowthMonitorState | null = null
    for (const delay of delays) {
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay))
      await refreshAccount().catch(() => undefined)
      try {
        activated = await enableGrowthMonitor(input)
        break
      } catch {
        // Keep retrying within short window.
      }
    }

    setActivatingMonitor(false)
    if (activated) {
      try {
        window.sessionStorage.removeItem(GROWTH_PENDING_MONITOR_KEY)
      } catch {
        // Ignore storage error.
      }
      setWorkspace((prev) =>
        prev
          ? {
              ...prev,
              monitor: activated,
              day2_preview: { ...prev.day2_preview, refresh_time: activated.time },
            }
          : prev,
      )
      toast.success(t.monitorModal.activatedAfterCheckout(activated.time))
      router.replace("/growth", { scroll: false })
    } else {
      setActivationError(true)
    }
  }, [locale, refreshAccount, router, t.monitorModal])

  // Auto-activate Growth Monitor when returning from Stripe free-trial checkout.
  useEffect(() => {
    if (!signedIn || loading || !workspace?.profile) return
    if (checkoutParam === "success" && activateMonitorParam && !checkoutHandled.current) {
      checkoutHandled.current = true
      void activatePendingMonitor()
    }
  }, [activateMonitorParam, activatePendingMonitor, checkoutParam, loading, signedIn, workspace?.profile])

  const handleOutboundOpen = useCallback((taskId: string) => {
    setOutboundTaskIds((prev) => {
      const next = new Set(prev)
      next.add(taskId)
      return next
    })
  }, [])

  const handleDismissReturnCheckIn = useCallback((taskId: string) => {
    setOutboundTaskIds((prev) => {
      const next = new Set(prev)
      next.delete(taskId)
      return next
    })
    setReturnedTaskIds((prev) => {
      const next = new Set(prev)
      next.delete(taskId)
      return next
    })
  }, [])

  const handleCompleteTask = async (taskId: string, resultUrl?: string) => {
    if (!workspace) return
    setBusyTask({ id: taskId, action: "complete" })
    try {
      const result = await updateGrowthTask(taskId, { status: "completed", result_url: resultUrl }, locale)
      handleDismissReturnCheckIn(taskId)
      toast.success(t.task.completedToast)
      const matched =
        workspace.today_tasks.find((item) => item.id === taskId) ??
        workspace.weekly_tasks.find((item) => item.id === taskId)
      const doneTask: GrowthTask = matched
        ? {
            ...matched,
            ...result.task,
            status: "completed",
            result_url: resultUrl || result.task.result_url,
            completed_at: result.task.completed_at || new Date().toISOString(),
          }
        : result.task
      const nextToday = workspace.today_tasks.filter((item) => item.id !== taskId)
      const nextWeekly = workspace.weekly_tasks.filter((item) => item.id !== taskId)
      const nextCompleted = [doneTask, ...workspace.completed_tasks.filter((item) => item.id !== taskId)]
      const nextStats = result.stats ?? {
        completed_tasks: workspace.stats.completed_tasks + 1,
        replied_leads:
          workspace.stats.replied_leads +
          (doneTask.type === "social_reply" || doneTask.type === "brand_mention" ? 1 : 0),
        published_seo_pages: workspace.stats.published_seo_pages + (doneTask.type === "seo_page" ? 1 : 0),
      }
      setWorkspace({
        ...workspace,
        today_tasks: nextToday,
        weekly_tasks: nextWeekly,
        completed_tasks: nextCompleted,
        stats: nextStats,
      })
      if (expandedTaskId === taskId) {
        setExpandedTaskId(nextToday[0]?.id ?? nextWeekly[0]?.id ?? null)
      }
    } catch {
      toast.error(dict.account.errors.generic)
    } finally {
      setBusyTask(null)
    }
  }

  const handleSkipTask = async (taskId: string) => {
    if (!workspace) return
    setBusyTask({ id: taskId, action: "skip" })
    try {
      const result = await updateGrowthTask(taskId, { status: "skipped" }, locale)
      handleDismissReturnCheckIn(taskId)
      toast.success(t.task.skippedToast)
      const replacement = result.replacement_task
      const inToday = workspace.today_tasks.some((item) => item.id === taskId)
      const nextToday = inToday
        ? replacement
          ? workspace.today_tasks.map((item) => (item.id === taskId ? replacement : item))
          : workspace.today_tasks.filter((item) => item.id !== taskId)
        : workspace.today_tasks
      const nextWeekly = !inToday
        ? replacement
          ? workspace.weekly_tasks.map((item) => (item.id === taskId ? replacement : item))
          : workspace.weekly_tasks.filter((item) => item.id !== taskId)
        : workspace.weekly_tasks
      setWorkspace({
        ...workspace,
        today_tasks: nextToday,
        weekly_tasks: nextWeekly,
      })
      if (expandedTaskId === taskId) {
        setExpandedTaskId(replacement?.id ?? nextToday[0]?.id ?? nextWeekly[0]?.id ?? null)
      }
    } catch {
      toast.error(dict.account.errors.generic)
    } finally {
      setBusyTask(null)
    }
  }

  const handleOnboardingCompleted = (nextWorkspace: GrowthWorkspace) => {
    setWorkspace(nextWorkspace)
    setEditProfileOpen(false)
    setExpandedTaskId(nextWorkspace.today_tasks[0]?.id ?? nextWorkspace.weekly_tasks[0]?.id ?? null)
    if (queryUrl) {
      router.replace("/growth", { scroll: false })
    }
  }

  const handleProfileSavedOnly = (profile: GrowthProfile) => {
    setWorkspace((prev) => (prev ? { ...prev, profile } : prev))
    setEditProfileOpen(false)
    toast.success(dict.dailyReports.settings.saved)
  }

  const handleMonitorSaved = (monitor: GrowthMonitorState) => {
    setWorkspace((prev) =>
      prev
        ? {
            ...prev,
            monitor,
            day2_preview: { ...prev.day2_preview, refresh_time: monitor.time },
          }
        : prev,
    )
  }

  // Signed-out gate — carries ?url=... smoothly through OAuth and email login without re-entry.
  if (!ready) {
    return (
      <div className="min-h-dvh">
        <main className="mx-auto max-w-4xl px-4 pb-24 pt-8 sm:px-8">
          <LoadingState />
        </main>
      </div>
    )
  }

  if (!signedIn) {
    const returnTo = queryUrl ? `/growth?${new URLSearchParams({ url: normalizedQueryUrl }).toString()}` : "/growth"
    return (
      <div className="min-h-dvh">
        <main className="mx-auto max-w-3xl px-4 pb-24 pt-10 sm:px-8">
          <div className={cn(cardStyles, "p-8 text-center sm:p-10")}>
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-pear text-ink">
              <Rocket className="h-6 w-6" />
            </div>
            <h1 className="mt-4 text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
              {t.gateTitle}
            </h1>
            <p className="mx-auto mt-2 max-w-lg text-sm leading-relaxed text-muted-foreground">
              {queryUrl ? t.gateWithUrl(normalizedQueryUrl) : t.gateText}
            </p>
            {queryUrl && (
              <div className="mx-auto mt-4 inline-flex items-center gap-2 rounded-full bg-paper-2 px-4 py-1.5 font-mono text-xs font-medium text-foreground ring-1 ring-rule">
                {normalizedQueryUrl}
              </div>
            )}
            <div className="mt-6">
              <button
                type="button"
                onClick={() => setLoginOpen(true)}
                className={cn(buttonStyles.primary, "h-11 px-6")}
              >
                {t.gateSignIn}
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>

          <LoginDialog
            open={loginOpen}
            reason="growth"
            returnTo={returnTo}
            onClose={() => setLoginOpen(false)}
          />
        </main>
      </div>
    )
  }

  if (loading) {
    return (
      <div className="min-h-dvh">
        <main className="mx-auto max-w-4xl px-4 pb-24 pt-8 sm:px-8">
          <LoadingState />
        </main>
      </div>
    )
  }

  if (error) {
    return (
      <div className="min-h-dvh">
        <main className="mx-auto max-w-4xl px-4 pb-24 pt-8 sm:px-8">
          <ErrorState error={error} onRetry={() => void loadWorkspace()} />
        </main>
      </div>
    )
  }

  // Flow 1: Un-onboarded 60-second cold-start funnel
  if (!workspace || !workspace.profile) {
    return (
      <div className="min-h-dvh">
        <main className="mx-auto max-w-4xl px-4 pb-24 pt-8 sm:px-8 sm:pt-10">
          <GrowthOnboarding
            initialUrl={normalizedQueryUrl}
            autoAnalyze={Boolean(queryUrl)}
            onCompleted={handleOnboardingCompleted}
          />
        </main>
      </div>
    )
  }

  // Flow 2: Onboarded 90-Day Task Workbench
  const stageLabel = workspace.stage_label || t.stages[workspace.stage] || workspace.stage
  const progressPct = Math.min(100, Math.max(1, Math.round((workspace.day / Math.max(1, workspace.total_days)) * 100)))
  const monitorActive = Boolean(workspace.monitor?.enabled && workspace.monitor.status === "active")
  const monitorPaused = Boolean(workspace.monitor && workspace.monitor.status === "paused")
  const refreshTime = workspace.monitor?.time || workspace.day2_preview.refresh_time || "09:00"
  const todayCleared = workspace.today_tasks.length === 0
  const showDay1Celebration = todayCleared && !monitorActive && workspace.stats.completed_tasks > 0

  const channelNamesText = (workspace.monitor?.channels ?? ["email"])
    .map((ch) => dict.reportMonitors.channelNames[ch] ?? ch)
    .join(locale === "zh" ? " + " : " & ")

  const fallbackRoadmap = workspace.roadmap ?? {
    id: workspace.report_id || "growth-roadmap",
    kind: "growth_roadmap" as const,
    subject: workspace.profile.product_name,
    stage: workspace.stage,
    stage_label: stageLabel,
    day: workspace.day,
    total_days: workspace.total_days,
    mix_label: workspace.mix_label,
    summary: workspace.profile.one_liner,
    metrics: [],
    do_list: [],
    dont_list: [],
    phases: [],
  }

  return (
    <div className="min-h-dvh">
      <main className="mx-auto max-w-4xl space-y-6 px-4 pb-28 pt-6 sm:px-8 sm:pt-8">
        {/* Post-checkout auto-activation notice */}
        {activatingMonitor && (
          <div role="status" className="flex items-center gap-2.5 rounded-xl border border-sky/40 bg-sky-soft px-4 py-3 text-sm text-sky-ink">
            <Loader2 className="h-4 w-4 animate-spin shrink-0" />
            <span>{t.monitorModal.activatingAfterCheckout}</span>
          </div>
        )}
        {activationError && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-danger-soft px-4 py-3 text-sm text-destructive">
            <span>{dict.account.errors.generic}</span>
            <button type="button" onClick={() => void activatePendingMonitor()} className={cn(buttonStyles.secondary, "h-8 text-xs")}>
              {t.monitorModal.activateRetry}
            </button>
          </div>
        )}

        {/* Top Minimal Stage Summary Bar + 90-Day Progress + 3 Outcome Counters */}
        <section className={cn(cardStyles, "p-5 sm:p-6")}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            {/* Clickable single-line stage summary pill */}
            <button
              type="button"
              onClick={() => setReportOpen(true)}
              className="group flex min-w-0 cursor-pointer flex-wrap items-center gap-2 rounded-full bg-paper-2 py-1.5 pl-2 pr-3.5 text-left text-xs transition-colors ring-1 ring-rule hover:bg-pear-soft/70 hover:ring-pear-deep/50 sm:text-sm"
            >
              <span className="inline-flex items-center gap-1 rounded-full bg-pear px-2.5 py-0.5 text-xs font-semibold text-ink">
                <Sparkles className="h-3 w-3" />
                {stageLabel}
              </span>
              <span className="font-mono font-semibold text-foreground tabular-nums">
                {t.header.dayProgress(workspace.day, workspace.total_days)}
              </span>
              {workspace.mix_label && (
                <>
                  <span className="text-muted-foreground">·</span>
                  <span className="truncate font-medium text-body group-hover:text-foreground">
                    {workspace.mix_label}
                  </span>
                </>
              )}
            </button>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setReportOpen(true)}
                className={cn(buttonStyles.secondary, "h-9 px-3 text-xs")}
              >
                <FileBarChart2 className="h-3.5 w-3.5 text-sky-ink" />
                {t.header.viewReport}
              </button>
              <button
                type="button"
                onClick={() => setEditProfileOpen(true)}
                className={cn(buttonStyles.secondary, "h-9 px-3 text-xs")}
              >
                <Pencil className="h-3.5 w-3.5" />
                {t.header.editProfile}
              </button>
              <button
                type="button"
                onClick={() => setMonitorDialogOpen(true)}
                className={cn(
                  monitorActive ? buttonStyles.secondary : buttonStyles.secondary,
                  "h-9 px-3 text-xs",
                  monitorActive && "border-mint/70 bg-mint-soft/50 text-success",
                )}
              >
                <Bell className="h-3.5 w-3.5" />
                {monitorActive ? t.header.pushActive(refreshTime) : t.header.pushSettings}
              </button>
            </div>
          </div>

          {/* 90-day progress bar */}
          <div className="mt-4">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span className="font-medium text-foreground">{workspace.profile.product_name}</span>
              <span className="font-mono tabular-nums">
                {t.header.dayProgress(workspace.day, workspace.total_days)} ({progressPct}%)
              </span>
            </div>
            <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-paper-2 ring-1 ring-rule">
              <div
                className="h-full rounded-full bg-sky transition-all duration-300"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>

          {/* 3 cumulative outcome counters */}
          <div className="mt-4 grid grid-cols-3 gap-2.5 sm:gap-3">
            <div className="rounded-xl bg-paper-2 px-3 py-2.5 sm:px-4">
              <p className="text-[11px] font-medium text-muted-foreground sm:text-xs">{t.header.stats.completed}</p>
              <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-foreground sm:text-2xl">
                {workspace.stats.completed_tasks}
              </p>
            </div>
            <div className="rounded-xl bg-paper-2 px-3 py-2.5 sm:px-4">
              <p className="text-[11px] font-medium text-muted-foreground sm:text-xs">{t.header.stats.replied}</p>
              <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-foreground sm:text-2xl">
                {workspace.stats.replied_leads}
              </p>
            </div>
            <div className="rounded-xl bg-paper-2 px-3 py-2.5 sm:px-4">
              <p className="text-[11px] font-medium text-muted-foreground sm:text-xs">{t.header.stats.seoPages}</p>
              <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-foreground sm:text-2xl">
                {workspace.stats.published_seo_pages}
              </p>
            </div>
          </div>
        </section>

        {/* Trigger B: Day 1 completion celebration card (#112) */}
        {showDay1Celebration && (
          <section className="rounded-2xl border-2 border-pear-deep bg-pear-soft p-5 shadow-card sm:p-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-raised px-2.5 py-0.5 text-xs font-semibold text-ink ring-1 ring-rule">
                  <PartyPopper className="h-3.5 w-3.5 text-coral-ink" />
                  {t.celebration.badge}
                </span>
                <h2 className="mt-2 text-lg font-semibold text-foreground">{t.celebration.title}</h2>
                <p className="mt-1 text-sm leading-relaxed text-body">{t.celebration.text}</p>
              </div>
              <button
                type="button"
                onClick={() => setMonitorDialogOpen(true)}
                className={cn(buttonStyles.primary, "h-11 shrink-0 px-5")}
              >
                <Bell className="h-4 w-4" />
                {t.celebration.cta}
              </button>
            </div>
          </section>
        )}

        {/* Today's Tasks (1–3 ammo-loaded cards) */}
        <section className="space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h2 className="text-lg font-semibold tracking-tight text-foreground">{t.sections.todayTitle}</h2>
              {!todayCleared && <p className="text-xs text-muted-foreground">{t.sections.todayHint}</p>}
            </div>
            <span className="font-mono text-xs text-muted-foreground tabular-nums">
              {workspace.today_tasks.length} {locale === "zh" ? "条待办" : "pending"}
            </span>
          </div>

          {todayCleared ? (
            <div className={cn(cardStyles, "border-mint/60 bg-mint-soft/40 px-5 py-7 text-center")}>
              <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-success text-raised">
                <Check className="h-5 w-5" />
              </div>
              <h3 className="mt-3 text-base font-semibold text-foreground">
                {t.sections.allClearTitle(refreshTime)}
              </h3>
              <p className="mx-auto mt-1 max-w-md text-sm text-body">{t.sections.allClearText}</p>
            </div>
          ) : (
            <div className="space-y-3">
              {workspace.today_tasks.map((task) => (
                <GrowthTaskCard
                  key={task.id}
                  task={task}
                  profile={workspace.profile}
                  expanded={expandedTaskId === task.id}
                  onToggleExpand={() => setExpandedTaskId((cur) => (cur === task.id ? null : task.id))}
                  showReturnCheckIn={returnedTaskIds.has(task.id)}
                  onDismissReturnCheckIn={() => handleDismissReturnCheckIn(task.id)}
                  onOutboundOpen={handleOutboundOpen}
                  onComplete={handleCompleteTask}
                  onSkip={handleSkipTask}
                  busyAction={busyTask?.id === task.id ? busyTask.action : null}
                />
              ))}
            </div>
          )}

          {/* Trigger A: Day 2 Locked Preview Slot (lights up once Growth Monitor is active) */}
          {monitorActive ? (
            <div className="flex flex-col gap-3 rounded-2xl border border-mint/70 bg-mint-soft/50 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-success px-2.5 py-0.5 text-xs font-semibold text-raised">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {t.day2.activeBadge(refreshTime)}
                  </span>
                  <span className="font-mono text-xs text-muted-foreground">
                    Day {workspace.day2_preview.day}
                  </span>
                </div>
                <p className="mt-1.5 text-sm text-foreground">
                  {workspace.day2_preview.summary || t.day2.lockedFallbackSummary}
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {t.day2.activeSubtitle(channelNamesText)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMonitorDialogOpen(true)}
                className={cn(buttonStyles.secondary, "h-9 shrink-0 text-xs")}
              >
                {t.day2.adjustCta}
              </button>
            </div>
          ) : (
            <div className="flex flex-col gap-4 rounded-2xl border border-dashed border-rule-strong bg-paper-2/75 p-4 opacity-90 sm:flex-row sm:items-center sm:justify-between sm:p-5">
              <div className="flex min-w-0 items-start gap-3">
                <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-raised text-muted-foreground ring-1 ring-rule">
                  <Lock className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-semibold text-foreground">
                      {t.day2.lockedTitle(workspace.day2_preview.day, refreshTime)}
                    </p>
                    {monitorPaused && (
                      <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                        {t.day2.activePausedBadge}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    （{workspace.day2_preview.summary || t.day2.lockedFallbackSummary}）
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMonitorDialogOpen(true)}
                className={cn(buttonStyles.primary, "h-10 shrink-0 px-4 text-xs sm:text-sm")}
              >
                <Sparkles className="h-4 w-4" />
                {t.day2.lockedCta}
              </button>
            </div>
          )}
        </section>

        {/* Weekly SEO / Backlink Tasks (1–2 cards) */}
        {workspace.weekly_tasks.length > 0 && (
          <section className="space-y-3">
            <div>
              <h2 className="text-lg font-semibold tracking-tight text-foreground">{t.sections.weeklyTitle}</h2>
              <p className="text-xs text-muted-foreground">{t.sections.weeklyHint}</p>
            </div>
            <div className="space-y-3">
              {workspace.weekly_tasks.map((task) => (
                <GrowthTaskCard
                  key={task.id}
                  task={task}
                  profile={workspace.profile}
                  expanded={expandedTaskId === task.id}
                  onToggleExpand={() => setExpandedTaskId((cur) => (cur === task.id ? null : task.id))}
                  showReturnCheckIn={returnedTaskIds.has(task.id)}
                  onDismissReturnCheckIn={() => handleDismissReturnCheckIn(task.id)}
                  onOutboundOpen={handleOutboundOpen}
                  onComplete={handleCompleteTask}
                  onSkip={handleSkipTask}
                  busyAction={busyTask?.id === task.id ? busyTask.action : null}
                />
              ))}
            </div>
          </section>
        )}

        {/* Collapsible Completed Tasks Section */}
        {workspace.completed_tasks.length > 0 && (
          <section className={cn(cardStyles, "overflow-hidden")}>
            <button
              type="button"
              onClick={() => setCompletedOpen((open) => !open)}
              aria-expanded={completedOpen}
              className="flex w-full cursor-pointer items-center justify-between px-4 py-3.5 text-left transition-colors hover:bg-paper-2 sm:px-5"
            >
              <span className="flex items-center gap-2 text-sm font-semibold text-success">
                <CheckCircle2 className="h-4 w-4" />
                {t.sections.completedTitle(workspace.completed_tasks.length)}
              </span>
              {completedOpen ? (
                <ChevronUp className="h-4 w-4 text-muted-foreground" />
              ) : (
                <ChevronDown className="h-4 w-4 text-muted-foreground" />
              )}
            </button>
            {completedOpen && (
              <ul className="divide-y divide-rule border-t border-rule">
                {workspace.completed_tasks.map((task) => (
                  <li
                    key={task.id}
                    className="flex flex-wrap items-center justify-between gap-2 bg-mint-soft/25 px-4 py-3 text-sm sm:px-5"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-success text-raised">
                        <Check className="h-3 w-3" />
                      </span>
                      <span className="rounded-full bg-raised px-2 py-0.5 text-[11px] font-medium text-muted-foreground ring-1 ring-rule">
                        {t.taskTypes[task.type] ?? task.type}
                      </span>
                      <span className="truncate font-medium text-body line-through decoration-success/50">
                        {task.title}
                      </span>
                    </div>
                    {task.result_url && (
                      <a
                        href={normalizeWebsiteUrl(task.result_url) || task.result_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-medium text-sky-ink hover:underline"
                      >
                        {t.task.viewResult}
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {DEMO_MODE && <p className="text-xs text-muted-foreground">{dict.common.demoNote}</p>}
      </main>

      {/* Full Diagnosis Report Dialog (reuses GrowthRoadmapView) */}
      <Dialog open={reportOpen} onOpenChange={setReportOpen}>
        <DialogContent className="radar-theme max-h-[88vh] max-w-4xl overflow-y-auto bg-paper p-5 sm:p-7">
          <DialogHeader className="sr-only">
            <DialogTitle>{t.roadmap.badge}</DialogTitle>
          </DialogHeader>
          <GrowthRoadmapView
            report={fallbackRoadmap}
            monitor={workspace.monitor}
            reportHref={workspace.report_id && !workspace.report_id.startsWith("growth-roadmap") ? `/reports/${encodeURIComponent(workspace.report_id)}` : undefined}
            onEnableMonitor={() => {
              setReportOpen(false)
              setMonitorDialogOpen(true)
            }}
          />
        </DialogContent>
      </Dialog>

      {/* Edit Product Profile Dialog */}
      <Dialog open={editProfileOpen} onOpenChange={setEditProfileOpen}>
        <DialogContent className="radar-theme max-h-[90vh] max-w-2xl overflow-y-auto bg-paper p-5 sm:p-7">
          <DialogHeader className="sr-only">
            <DialogTitle>{t.onboarding.editTitle}</DialogTitle>
          </DialogHeader>
          <GrowthOnboarding
            mode="edit"
            initialProfile={workspace.profile}
            onCancel={() => setEditProfileOpen(false)}
            onCompleted={handleOnboardingCompleted}
            onProfileSavedOnly={handleProfileSavedOnly}
          />
        </DialogContent>
      </Dialog>

      {/* 1-Step Enable / Edit Growth Monitor Dialog */}
      <GrowthMonitorDialog
        open={monitorDialogOpen}
        onOpenChange={setMonitorDialogOpen}
        monitor={workspace.monitor}
        stageLabel={stageLabel}
        mixLabel={workspace.mix_label}
        onSaved={handleMonitorSaved}
      />
    </div>
  )
}
