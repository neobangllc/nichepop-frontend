"use client"

import { useRef, useState } from "react"
import Link from "next/link"
import { Loader2, Map, Package, RotateCcw, Sparkles, type LucideIcon } from "lucide-react"
import { usePricing } from "@/components/chat/run-steps"
import { useLocale, useT } from "@/components/i18n/locale-provider"
import { usePoints } from "@/components/monitors/use-plan"
import { useAccount } from "@/hooks/use-account"
import { DEMO_MODE } from "@/lib/demo"
import { buttonStyles, inputStyles } from "@/components/radar/ui"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { createReport, type OneOffReport } from "@/lib/api/report-list"
import {
  NEW_REPORT_KINDS,
  SUBJECT_MAX,
  canAfford,
  clearPending,
  newReportError,
  newRequestId,
  reportPrice,
  savePending,
  subjectProblem,
  withTimeout,
  NewReportTimeout,
  isLeavingPage,
  keepPending,
  watchLeaving,
  type NewReportError,
  type NewReportKind,
} from "@/lib/data/new-report"
import { heldPoints } from "@/lib/data/run-error"
import { PENDING_REPORT_KEY } from "@/lib/storageKeys"
import { cn } from "@/lib/utils"

const KIND_ICONS: Record<NewReportKind, LucideIcon> = { product: Package, market: Map }

export interface NewReportDraft {
  kind: NewReportKind
  subject: string
}

/**
 * "New report" on the Reports page: pick product or market, name it, see the price and the balance,
 * and start it. The report then shows in the list as being generated. Not enough points turns the
 * button into "Get more points", as the report offer in Ask AI does.
 */
export function NewReportDialog({
  draft,
  onClose,
  onCreated,
  onGetPoints,
}: {
  /** What the dialog opens with, e.g. a failed report to try again. Mounted fresh for each opening. */
  draft?: NewReportDraft
  onClose: () => void
  onCreated: (report: OneOffReport) => void | Promise<void>
  onGetPoints: () => void
}) {
  const t = useT().dailyReports.create
  const locale = useLocale()
  const pricing = usePricing()
  const { balance, freshBalance } = usePoints()
  const [kind, setKind] = useState<NewReportKind>(draft?.kind ?? "product")
  const [subject, setSubject] = useState(draft?.subject ?? "")
  const [problem, setProblem] = useState<"empty" | "long" | null>(null)
  const [failure, setFailure] = useState<NewReportError | null>(null)
  const [busy, setBusy] = useState(false)
  const { user } = useAccount()
  const userId = user?.id ?? (DEMO_MODE ? "demo" : "")
  const input = useRef<HTMLInputElement>(null)
  // Closed while the request was on its way: its answer still refreshes the list, but closes nothing.
  const closed = useRef(false)
  const close = () => {
    closed.current = true
    onClose()
  }
  // One request id per kind and subject: sending the same again (a retry after a lost answer) makes one report.
  const request = useRef<{ key: string; id: string } | null>(null)

  const price = reportPrice(pricing, kind)
  // Never gate report creation on browser-cached balance; wait for live /usage (backend checks on submit either way).
  const enough = canAfford(freshBalance, price)

  const submit = async () => {
    const check = subjectProblem(subject)
    setProblem(check)
    setFailure(null)
    if (check) {
      input.current?.focus()
      return
    }
    const key = `${kind}\n${subject.trim()}`
    if (request.current?.key !== key) request.current = { key, id: newRequestId() }
    const sent = { kind, subject: subject.trim(), request_id: request.current.id, locale }
    setBusy(true)
    // Kept only while it is on its way: a reload or a closed tab in between sends it again (same id) on the next visit.
    watchLeaving()
    if (userId) savePending(PENDING_REPORT_KEY, sent, userId)
    let keep = false
    const started = createReport(sent)
    let late = false
    // Answered after the wait ran out, or after the dialog was closed: the list still shows it.
    void started.then((report) => (late || closed.current) && onCreated(report), () => undefined)
    try {
      const report = await withTimeout(started)
      if (!closed.current) {
        await onCreated(report)
        close()
      }
    } catch (error) {
      // Aborted by the browser because the page is going away: the reader saw nothing, so the next visit sends it again.
      keep = keepPending(error, isLeavingPage())
      if (keep) return
      if (error instanceof NewReportTimeout) late = true
      setFailure(newReportError(error))
      if (newReportError(error).code === "INVALID") input.current?.focus()
    } finally {
      // Answered, refused, failed or timed out: the reader has seen what happened. Trying again is
      // theirs to do, from this dialog and with the same request id; nothing is sent behind their back.
      if (!keep) clearPending(PENDING_REPORT_KEY, sent.request_id)
      setBusy(false)
    }
  }

  const fieldError = problem === "empty" ? t.errors.empty[kind] : problem === "long" ? t.errors.long : failure?.code === "INVALID" ? t.errors.INVALID[kind] : null
  const serverError =
    failure && failure.code !== "INVALID"
      ? failure.code === "INSUFFICIENT_CREDITS"
        ? t.errors.INSUFFICIENT_CREDITS(failure.need ?? price ?? 0, failure.balance ?? balance ?? 0, heldPoints(failure.balance, balance))
        : t.errors[failure.code]
      : null
  const short = !enough || failure?.code === "INSUFFICIENT_CREDITS"

  return (
    <Dialog open onOpenChange={(next) => !next && close()}>
      <DialogContent className="radar-theme max-w-lg bg-paper">
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
          <DialogDescription>{t.intro}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            if (!short) void submit()
          }}
          className="space-y-5"
        >
          <fieldset>
            <legend className="mb-2 text-sm font-medium text-foreground">{t.kind}</legend>
            <div role="radiogroup" aria-label={t.kind} className="grid gap-2 sm:grid-cols-2">
              {NEW_REPORT_KINDS.map((k) => {
                const Icon = KIND_ICONS[k]
                const on = kind === k
                return (
                  <button
                    key={k}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => {
                      setKind(k)
                      setProblem(null)
                      setFailure(null)
                    }}
                    className={cn(
                      "flex cursor-pointer flex-col items-start gap-1 rounded-lg border p-3 text-left transition-colors",
                      on ? "border-primary bg-primary-soft/60 ring-2 ring-primary/20" : "border-border bg-card hover:bg-paper-3",
                    )}
                  >
                    <span className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                      <Icon className={cn("h-4 w-4", on ? "text-primary" : "text-muted-foreground")} />
                      {t.kinds[k].title}
                    </span>
                    <span className="text-xs leading-relaxed text-muted-foreground">{t.kinds[k].text}</span>
                  </button>
                )
              })}
            </div>
          </fieldset>

          <div>
            <label htmlFor="new-report-subject" className="mb-1.5 block text-sm font-medium text-foreground">
              {t.subject[kind]} <span className="text-destructive" aria-hidden>*</span>
            </label>
            <input
              id="new-report-subject"
              ref={input}
              autoFocus
              required
              value={subject}
              maxLength={SUBJECT_MAX + 50}
              onChange={(e) => {
                setSubject(e.target.value)
                setProblem(null)
                if (failure?.code === "INVALID") setFailure(null)
              }}
              placeholder={t.placeholder[kind]}
              aria-invalid={Boolean(fieldError)}
              aria-describedby="new-report-subject-note"
              className={cn(inputStyles, fieldError && "border-destructive focus:border-destructive focus:ring-destructive/15")}
            />
            <p id="new-report-subject-note" className={cn("mt-1.5 text-xs", fieldError ? "text-destructive" : "text-muted-foreground")}>
              {fieldError ?? t.hint[kind]}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-border bg-subtle px-3 py-2.5 text-xs text-muted-foreground">
            {price !== null && <span className="font-semibold text-foreground">{t.price(price)}</span>}
            {price !== null && <span aria-hidden>·</span>}
            <span>{t.noChargeOnFail}</span>
            {balance !== null && (
              <span className={cn("ml-auto tabular-nums", short && "font-medium text-warning")}>{t.balance(balance)}</span>
            )}
          </div>

          {serverError && (
            <div role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-border bg-subtle px-3 py-2.5 text-sm text-body">
              <span className="min-w-0 flex-1">{serverError}</span>
              {failure?.code === "BUSY" && failure.conversationId && (
                <Link href={`/ask?c=${encodeURIComponent(failure.conversationId)}`} className="text-xs font-medium text-primary hover:text-primary-hover">
                  {t.openBusy}
                </Link>
              )}
            </div>
          )}

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
            {short && !serverError && <span className="text-xs text-warning sm:mr-auto">{t.notEnough}</span>}
            <button type="button" onClick={close} className={cn(buttonStyles.secondary, "h-9")}>
              {t.cancel}
            </button>
            {short ? (
              <button type="button" onClick={onGetPoints} className={cn(buttonStyles.primary, "h-9")}>
                {t.getPoints}
              </button>
            ) : (
              <button type="submit" disabled={busy} className={cn(buttonStyles.primary, "h-9")}>
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : failure?.code === "generic" || failure?.code === "TIMEOUT" ? <RotateCcw className="h-3.5 w-3.5" /> : <Sparkles className="h-3.5 w-3.5" />}
                {failure?.code === "generic" || failure?.code === "TIMEOUT" ? t.retry : t.submit}
              </button>
            )}
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
