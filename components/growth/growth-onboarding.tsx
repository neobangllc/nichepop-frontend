"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { AlertTriangle, ArrowLeft, ArrowRight, Check, Globe, Loader2, Plus, Sparkles, X } from "lucide-react"
import { useLocale, useT } from "@/components/i18n/locale-provider"
import { buttonStyles, cardStyles, inputStyles } from "@/components/radar/ui"
import {
  analyzeGrowthProfile,
  diagnoseGrowth,
  extractDomain,
  getGrowthWorkspace,
  GROWTH_GOALS,
  normalizeWebsiteUrl,
  saveGrowthProfile,
  type GrowthGoal,
  type GrowthProfile,
  type GrowthWorkspace,
} from "@/lib/api/growth"
import { cn } from "@/lib/utils"

type Step = "url" | "confirm" | "generating"

const isGrowthGoal = (value: string | undefined): value is GrowthGoal =>
  Boolean(value && (GROWTH_GOALS as readonly string[]).includes(value))

interface GrowthOnboardingProps {
  /** Pre-filled website URL carried from homepage or query string (?url=...). */
  initialUrl?: string
  /** Auto-trigger website analysis immediately when initialUrl is present. */
  autoAnalyze?: boolean
  /** Edit mode: starts directly on the confirmation card with existing profile values. */
  mode?: "create" | "edit"
  initialProfile?: GrowthProfile | null
  onCancel?: () => void
  onCompleted: (workspace: GrowthWorkspace) => void
  onProfileSavedOnly?: (profile: GrowthProfile) => void
}

export function GrowthOnboarding({
  initialUrl = "",
  autoAnalyze = false,
  mode = "create",
  initialProfile = null,
  onCancel,
  onCompleted,
  onProfileSavedOnly,
}: GrowthOnboardingProps) {
  const locale = useLocale()
  const dict = useT().growth
  const t = dict.onboarding

  const [step, setStep] = useState<Step>(mode === "edit" ? "confirm" : "url")
  const [url, setUrl] = useState(initialProfile?.url || initialUrl)
  const [name, setName] = useState(initialProfile?.name || "")
  const [summary, setSummary] = useState(initialProfile?.summary || "")
  const [competitors, setCompetitors] = useState<string[]>(initialProfile?.competitors ?? [])
  const [competitorInput, setCompetitorInput] = useState("")
  const [goal, setGoal] = useState<GrowthGoal | "">(isGrowthGoal(initialProfile?.goal) ? initialProfile.goal : "")
  const [degraded, setDegraded] = useState(false)

  const [analyzing, setAnalyzing] = useState(false)
  const [savingOnly, setSavingOnly] = useState(false)
  const [error, setError] = useState("")
  const [activeProgressStep, setActiveProgressStep] = useState(0)
  const [progressPct, setProgressPct] = useState(12)

  const autoTriggered = useRef(false)
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const runAnalyze = useCallback(
    async (rawUrl: string) => {
      const normalized = normalizeWebsiteUrl(rawUrl)
      if (!normalized) {
        setError(t.invalidUrl)
        return
      }
      setError("")
      setDegraded(false)
      setAnalyzing(true)
      try {
        const result = await analyzeGrowthProfile(normalized, locale)
        if (!mounted.current) return
        setUrl(result.url || normalized)
        setName(result.name)
        setSummary(result.summary)
        setCompetitors(result.suggested_competitors.slice(0, 3))
        setDegraded(Boolean(result.degraded))
        setStep("confirm")
      } catch {
        if (!mounted.current) return
        setError(t.analyzeFailed)
      } finally {
        if (mounted.current) setAnalyzing(false)
      }
    },
    [locale, t.analyzeFailed, t.invalidUrl],
  )

  // Auto-analyze when user came from landing page (?url=...) without making them re-enter or click twice.
  useEffect(() => {
    if (mode !== "create" || !autoAnalyze || !initialUrl || autoTriggered.current) return
    if (!normalizeWebsiteUrl(initialUrl)) return
    autoTriggered.current = true
    const timer = window.setTimeout(() => {
      void runAnalyze(initialUrl)
    }, 0)
    return () => clearTimeout(timer)
  }, [autoAnalyze, initialUrl, mode, runAnalyze])

  // Animate visual generation steps smoothly while diagnose runs.
  useEffect(() => {
    if (step !== "generating") return
    const timers = [
      window.setTimeout(() => {
        setActiveProgressStep(1)
        setProgressPct(42)
      }, 900),
      window.setTimeout(() => {
        setActiveProgressStep(2)
        setProgressPct(68)
      }, 2200),
      window.setTimeout(() => {
        setActiveProgressStep(3)
        setProgressPct(88)
      }, 3600),
    ]
    return () => timers.forEach(clearTimeout)
  }, [step])

  const addCompetitor = () => {
    const domain = extractDomain(competitorInput)
    if (!domain || !domain.includes(".")) return
    if (competitors.includes(domain)) {
      setCompetitorInput("")
      return
    }
    if (competitors.length >= 3) return
    setCompetitors((prev) => [...prev, domain])
    setCompetitorInput("")
  }

  const removeCompetitor = (domain: string) => {
    setCompetitors((prev) => prev.filter((item) => item !== domain))
  }

  const submitGenerate = async () => {
    if (!name.trim() || !summary.trim()) {
      setError(t.requiredFields)
      return
    }
    setError("")
    setActiveProgressStep(0)
    setProgressPct(16)
    setStep("generating")
    try {
      const saved = await saveGrowthProfile({
        url: normalizeWebsiteUrl(url) || url.trim(),
        name: name.trim(),
        summary: summary.trim(),
        competitors,
        goal: goal || undefined,
      })
      const diagnosed = await diagnoseGrowth({ force_refresh: mode === "edit", locale })
      // Refresh authoritative workspace state immediately after diagnose.
      let workspace: GrowthWorkspace | null = null
      try {
        workspace = await getGrowthWorkspace()
      } catch {
        workspace = null
      }
      if (!mounted.current) return
      const finalWorkspace: GrowthWorkspace = workspace ?? {
        profile: diagnosed.profile ?? saved,
        day_number: 1,
        stage: diagnosed.roadmap?.stage ?? null,
        stats: {
          completed_tasks: 0,
          replied_posts: 0,
          seo_pages_planned: diagnosed.tasks.filter((item) => item.type === "seo_page").length,
          day1_completed: 0,
          day1_total: diagnosed.tasks.filter((item) => item.bucket === "today").length,
        },
        latest_report_id: diagnosed.report_id,
        roadmap: diagnosed.roadmap,
        today_tasks: diagnosed.tasks.filter((item) => item.bucket === "today" && item.status === "todo"),
        weekly_tasks: diagnosed.tasks.filter((item) => item.bucket === "weekly" && item.status === "todo"),
        completed_tasks: diagnosed.tasks.filter((item) => item.status === "done"),
        monitor: {
          enabled: false,
          monitor_id: "",
          channel: "",
          schedule_time: "09:00",
          next_run_at: null,
          subscription_required: false,
        },
      }
      setActiveProgressStep(t.steps.length)
      setProgressPct(100)
      onCompleted(finalWorkspace)
    } catch {
      if (!mounted.current) return
      setStep("confirm")
      setError(t.diagnoseFailed)
    }
  }

  const submitSaveOnly = async () => {
    if (!name.trim() || !summary.trim()) {
      setError(t.requiredFields)
      return
    }
    setError("")
    setSavingOnly(true)
    try {
      const saved = await saveGrowthProfile({
        url: normalizeWebsiteUrl(url) || url.trim(),
        name: name.trim(),
        summary: summary.trim(),
        competitors,
        goal: goal || undefined,
      })
      if (!mounted.current) return
      onProfileSavedOnly?.(saved)
    } catch {
      if (!mounted.current) return
      setError(t.diagnoseFailed)
    } finally {
      if (mounted.current) setSavingOnly(false)
    }
  }

  if (step === "generating") {
    return (
      <div className={cn(cardStyles, "mx-auto max-w-2xl p-6 sm:p-8")}>
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-pear text-ink">
            <Sparkles className="h-4 w-4 animate-pulse" />
          </span>
          <div>
            <h2 className="text-lg font-semibold text-foreground">{t.progressTitle}</h2>
            <p className="text-xs text-muted-foreground">{t.progressSubtitle}</p>
          </div>
        </div>

        {/* Visual progress bar */}
        <div className="mt-6">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span className="font-medium text-foreground">{name || extractDomain(url)}</span>
            <span className="font-mono tabular-nums">{progressPct}%</span>
          </div>
          <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-paper-2 ring-1 ring-rule">
            <div
              className="h-full rounded-full bg-pear-deep transition-all duration-500 ease-out"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>

        {/* Multi-step live checklist */}
        <ol className="mt-6 space-y-3" aria-live="polite">
          {t.steps.map((label, idx) => {
            const done = idx < activeProgressStep
            const current = idx === activeProgressStep
            return (
              <li
                key={label}
                className={cn(
                  "flex items-center gap-3 rounded-xl border px-4 py-3 text-sm transition-colors",
                  done
                    ? "border-mint/60 bg-mint-soft/50 text-foreground"
                    : current
                      ? "border-sky/50 bg-sky-soft/60 font-medium text-foreground"
                      : "border-rule bg-raised text-muted-foreground",
                )}
              >
                <span
                  className={cn(
                    "flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs",
                    done
                      ? "bg-success text-raised"
                      : current
                        ? "bg-sky text-raised"
                        : "bg-paper-2 text-muted-foreground",
                  )}
                >
                  {done ? (
                    <Check className="h-3.5 w-3.5" />
                  ) : current ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <span className="font-mono">{idx + 1}</span>
                  )}
                </span>
                <span>{label}</span>
              </li>
            )
          })}
        </ol>
      </div>
    )
  }

  if (step === "url") {
    return (
      <div className={cn(cardStyles, "mx-auto max-w-2xl p-6 sm:p-10")}>
        <p className="mono-label text-sky-ink">{t.eyebrow}</p>
        <h2 className="mt-2 text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
          {t.title}
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-body">{t.subtitle}</p>

        <form
          className="mt-6 space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            void runAnalyze(url)
          }}
        >
          <div>
            <label htmlFor="growth-url-input" className="mb-1.5 block text-sm font-medium text-foreground">
              {t.urlLabel}
            </label>
            <div className="flex flex-col gap-3 sm:flex-row">
              <div className="relative flex-1">
                <Globe className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <input
                  id="growth-url-input"
                  type="text"
                  inputMode="url"
                  value={url}
                  onChange={(e) => {
                    setUrl(e.target.value)
                    if (error) setError("")
                  }}
                  placeholder={t.urlPlaceholder}
                  disabled={analyzing}
                  className={cn(inputStyles, "h-12 pl-10 text-base")}
                />
              </div>
              <button
                type="submit"
                disabled={analyzing || !url.trim()}
                className={cn(buttonStyles.primary, "h-12 shrink-0 px-6")}
              >
                {analyzing ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                {analyzing ? t.analyzing : t.analyzeCta}
                {!analyzing && <ArrowRight className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {error && (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-danger-soft px-4 py-3 text-sm text-destructive">
              <span>{error}</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void runAnalyze(url)}
                  className={cn(buttonStyles.secondary, "h-8 px-3 text-xs")}
                >
                  {t.retry}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setError("")
                    if (!name && url.trim()) {
                      const d = extractDomain(url)
                      setName(d ? d.split(".")[0].replace(/^./, (c) => c.toUpperCase()) : "")
                    }
                    setStep("confirm")
                  }}
                  className={cn(buttonStyles.ghost, "h-8 px-2 text-xs")}
                >
                  {t.fillManually}
                </button>
              </div>
            </div>
          )}
        </form>
      </div>
    )
  }

  // Step 2: 1-step lightweight confirmation card (or Edit profile)
  return (
    <div className={cn(mode === "create" && cardStyles, mode === "create" && "mx-auto max-w-2xl p-6 sm:p-8")}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-foreground">
            {mode === "edit" ? t.editTitle : t.confirmTitle}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {mode === "edit" ? t.editSubtitle : t.confirmSubtitle}
          </p>
        </div>
        {mode === "create" && (
          <button
            type="button"
            onClick={() => {
              setError("")
              setStep("url")
            }}
            className={cn(buttonStyles.ghost, "h-8 shrink-0 px-2.5 text-xs")}
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            {t.backToUrl}
          </button>
        )}
      </div>

      {degraded && (
        <div role="status" className="mt-4 flex items-start gap-2 rounded-xl border border-warning/30 bg-warning-soft px-3.5 py-2.5 text-xs leading-relaxed text-body">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" />
          <span>{t.degradedNote}</span>
        </div>
      )}

      <form
        className="mt-5 space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          void submitGenerate()
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="growth-product-name" className="mb-1.5 block text-sm font-medium text-foreground">
              {t.productNameLabel}
            </label>
            <input
              id="growth-product-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t.productNamePlaceholder}
              className={inputStyles}
            />
          </div>
          <div>
            <label htmlFor="growth-product-url" className="mb-1.5 block text-sm font-medium text-foreground">
              {t.urlLabel}
            </label>
            <input
              id="growth-product-url"
              type="text"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder={t.urlPlaceholder}
              className={inputStyles}
            />
          </div>
        </div>

        <div>
          <label htmlFor="growth-one-liner" className="mb-1.5 block text-sm font-medium text-foreground">
            {t.oneLinerLabel}
          </label>
          <input
            id="growth-one-liner"
            type="text"
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            placeholder={t.oneLinerPlaceholder}
            className={inputStyles}
          />
        </div>

        {/* Competitors (1-3 editable domains) */}
        <div>
          <label htmlFor="growth-competitor-input" className="mb-1.5 block text-sm font-medium text-foreground">
            {t.competitorsLabel}
          </label>
          <div className="flex flex-wrap gap-2">
            {competitors.map((domain) => (
              <span
                key={domain}
                className="inline-flex items-center gap-1.5 rounded-full bg-paper-2 px-3 py-1 text-xs font-medium text-foreground ring-1 ring-rule"
              >
                {domain}
                <button
                  type="button"
                  onClick={() => removeCompetitor(domain)}
                  aria-label={`Remove ${domain}`}
                  className="cursor-pointer rounded-full p-0.5 text-muted-foreground hover:bg-paper-3 hover:text-foreground"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
          </div>
          {competitors.length < 3 && (
            <div className="mt-2 flex gap-2">
              <input
                id="growth-competitor-input"
                type="text"
                value={competitorInput}
                onChange={(e) => setCompetitorInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault()
                    addCompetitor()
                  }
                }}
                placeholder={t.competitorsPlaceholder}
                className={cn(inputStyles, "h-9 flex-1")}
              />
              <button
                type="button"
                onClick={addCompetitor}
                disabled={!competitorInput.trim()}
                className={cn(buttonStyles.secondary, "h-9 shrink-0 px-3 text-xs")}
              >
                <Plus className="h-3.5 w-3.5" />
                {t.addCompetitor}
              </button>
            </div>
          )}
        </div>

        {/* Optional goal (exact backend enum: first_users | steal_competitors | organic_seo) */}
        <div>
          <p className="mb-2 text-sm font-medium text-foreground">{t.goalLabel}</p>
          <div className="flex flex-wrap gap-2">
            {GROWTH_GOALS.map((goalKey) => {
              const selected = goal === goalKey
              return (
                <button
                  key={goalKey}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setGoal((prev) => (prev === goalKey ? "" : goalKey))}
                  className={cn(
                    "cursor-pointer rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors ring-1",
                    selected
                      ? "bg-sky-soft text-sky-ink ring-sky/50"
                      : "bg-raised text-body ring-rule hover:bg-paper-2",
                  )}
                >
                  {dict.goals[goalKey] ?? goalKey}
                </button>
              )
            })}
          </div>
        </div>

        {error && (
          <p role="alert" className="rounded-xl border border-destructive/30 bg-danger-soft px-4 py-3 text-sm text-destructive">
            {error}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2">
          {onCancel && (
            <button type="button" onClick={onCancel} className={cn(buttonStyles.ghost, "h-10")}>
              {t.cancel}
            </button>
          )}
          {mode === "edit" && onProfileSavedOnly && (
            <button
              type="button"
              disabled={savingOnly}
              onClick={() => void submitSaveOnly()}
              className={cn(buttonStyles.secondary, "h-10")}
            >
              {savingOnly ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {savingOnly ? t.saving : t.saveOnlyCta}
            </button>
          )}
          <button type="submit" disabled={savingOnly} className={cn(buttonStyles.primary, "h-10 px-5")}>
            <Sparkles className="h-4 w-4" />
            {mode === "edit" ? t.saveProfileCta : t.generateCta}
          </button>
        </div>
      </form>
    </div>
  )
}
