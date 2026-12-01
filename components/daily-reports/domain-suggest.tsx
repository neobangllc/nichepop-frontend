"use client"

import { useEffect, useRef, useState, type FormEvent } from "react"
import { Loader2, Sparkles } from "lucide-react"
import { ApiErrorNotice } from "@/components/account/ui"
import { useT } from "@/components/i18n/locale-provider"
import { buttonStyles, cardStyles, inputStyles } from "@/components/radar/ui"
import { errorCode } from "@/lib/api/client"
import { getSuggestion, isTooManySuggestions, requestSuggestion, suggestionDone, type ReportSuggestion, type SuggestedSettings } from "@/lib/api/daily-reports"
import { cn } from "@/lib/utils"
import { cleanDomain, isDomain } from "@/lib/utils/domain"

/** How often a suggestion being made is polled, and when the page stops waiting. */
const POLL_MS = 3000
const GIVE_UP_MS = 8 * 60_000

type Phase = "idle" | "working" | "done" | "failed" | "timeout"

/**
 * First set-up (backend #93): the reader gives their domain, NichePop reads the site and suggests
 * the brand, competitors, keywords, platforms and languages; the form below is filled with them to
 * check and change before saving.
 */
export function DomainSuggest({ locale, initialDomain, onSuggested }: { locale: "zh" | "en"; initialDomain?: string; onSuggested: (s: SuggestedSettings) => void }) {
  const t = useT().dailyReports.settings.suggest
  const [domain, setDomain] = useState(initialDomain ?? "")
  const [phase, setPhase] = useState<Phase>("idle")
  const [current, setCurrent] = useState<ReportSuggestion | null>(null)
  const [invalid, setInvalid] = useState(false)
  const [failure, setFailure] = useState<unknown>(null)
  const started = useRef(0)
  // Only the latest request's answers count.
  const run = useRef(0)
  const onSuggestedRef = useRef(onSuggested)
  useEffect(() => {
    onSuggestedRef.current = onSuggested
  }, [onSuggested])

  const settle = (s: ReportSuggestion) => {
    setCurrent(s)
    if (s.status === "ready" && s.suggestion) {
      setPhase("done")
      onSuggestedRef.current(s.suggestion)
    } else if (s.status === "failed") {
      setPhase("failed")
    }
  }

  // Poll the suggestion until it is ready or failed.
  useEffect(() => {
    if (phase !== "working" || !current || suggestionDone(current)) return
    const mine = run.current
    const timer = window.setTimeout(async () => {
      if (Date.now() - started.current > GIVE_UP_MS) {
        setPhase("timeout")
        return
      }
      try {
        const next = await getSuggestion(current.id)
        if (mine === run.current) {
          setCurrent(next)
          if (suggestionDone(next)) settle(next)
        }
      } catch (error) {
        if (mine === run.current) {
          setFailure(error)
          setPhase("idle")
        }
      }
    }, POLL_MS)
    return () => window.clearTimeout(timer)
  }, [phase, current])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setFailure(null)
    if (!isDomain(domain)) {
      setInvalid(true)
      return
    }
    setInvalid(false)
    run.current += 1
    const mine = run.current
    started.current = Date.now()
    setPhase("working")
    setCurrent(null)
    try {
      const s = await requestSuggestion({ domain: cleanDomain(domain), locale })
      if (mine !== run.current) return
      setCurrent(s)
      if (suggestionDone(s)) settle(s)
    } catch (error) {
      if (mine !== run.current) return
      if (errorCode(error) === "INVALID") setInvalid(true)
      else setFailure(error)
      setPhase("idle")
    }
  }

  const working = phase === "working"
  const status = current?.status === "running" ? t.running : t.queued

  return (
    <form onSubmit={submit} noValidate className={cn(cardStyles, "space-y-3 p-5")}>
      <div>
        <p className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
          <Sparkles className="h-4 w-4 text-primary" />
          {t.title}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">{t.intro}</p>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          className={cn(inputStyles, "min-w-0 flex-1")}
          value={domain}
          onChange={(e) => setDomain(e.target.value)}
          placeholder="yourproduct.com"
          inputMode="url"
          aria-label={t.domain}
          aria-invalid={invalid || undefined}
          disabled={working}
        />
        <button type="submit" disabled={working || !domain.trim()} className={cn(buttonStyles.primary, "h-10 shrink-0")}>
          {working && <Loader2 className="h-4 w-4 animate-spin" />}
          {working ? t.working : phase === "done" ? t.again : t.submit}
        </button>
      </div>
      <div aria-live="polite" className="space-y-2 empty:hidden">
        {working && <p className="text-sm text-muted-foreground">{status}</p>}
        {invalid && (
          <p role="alert" className="text-sm text-destructive">
            {t.invalid}
          </p>
        )}
        {phase === "done" && (
          <p className="text-sm text-success">
            {current?.reused ? t.doneReused : t.done}
            {current?.demo && <span className="ml-1 text-muted-foreground">{t.demo}</span>}
          </p>
        )}
        {phase === "failed" && (
          <p role="alert" className="text-sm text-destructive">
            {t.failed}
          </p>
        )}
        {phase === "timeout" && (
          <p role="alert" className="text-sm text-destructive">
            {t.timeout}
          </p>
        )}
        {failure != null && (isTooManySuggestions(failure) ? <p role="alert" className="text-sm text-destructive">{t.tooMany}</p> : <ApiErrorNotice error={failure} />)}
      </div>
    </form>
  )
}
