"use client"

import { useRef, useState } from "react"
import { Loader2, RotateCcw, Sparkles } from "lucide-react"
import { usePricing } from "@/components/chat/run-steps"
import { useLocale, useT } from "@/components/i18n/locale-provider"
import { usePoints } from "@/components/monitors/use-plan"
import { useAccount } from "@/hooks/use-account"
import { DEMO_MODE } from "@/lib/demo"
import { buttonStyles } from "@/components/radar/ui"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { createReport, type OneOffReport } from "@/lib/api/report-list"
import {
  DESCRIPTION_MAX,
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
  type ConfirmedSubject,
  type NewReportError,
} from "@/lib/data/new-report"
import { heldPoints } from "@/lib/data/run-error"
import { PENDING_REPORT_KEY } from "@/lib/storageKeys"
import { cn } from "@/lib/utils"
import { charCount, sendsOnEnter } from "@/lib/composer-keys"
import { useAutoGrow } from "@/hooks/use-auto-grow"

export interface NewReportDraft {
  description: string
}

/**
 * "New report" on the Reports page (2026-12-12): one box to describe what to see, the price and the
 * balance, and start it. No kind to pick: the backend works out who to analyse and how, and when it
 * cannot tell, its reason shows under the box. When who to analyse was worked out rather than written
 * (a product's website, a kind of product named by the AI; rule 12, 2026-12-14), the backend asks first:
 * its question shows here with 「是，生成」 and 「换一个」. The report then shows in the list as being generated.
 * Not enough points turns the button into "Get more points", as the report card in Ask AI does.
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
  const [description, setDescription] = useState(draft?.description ?? "")
  const [problem, setProblem] = useState<"empty" | "long" | null>(null)
  const [failure, setFailure] = useState<NewReportError | null>(null)
  const [busy, setBusy] = useState(false)
  const { user } = useAccount()
  const userId = user?.id ?? (DEMO_MODE ? "demo" : "")
  const input = useRef<HTMLTextAreaElement>(null)
  // Grows with the text in every browser (not only where CSS field-sizing works), up to its max height.
  useAutoGrow(input, description)
  // Closed while the request was on its way: its answer still refreshes the list, but closes nothing.
  const closed = useRef(false)
  const close = () => {
    closed.current = true
    onClose()
  }
  // One request id per description: sending the same again (a retry after a lost answer) makes one report.
  const request = useRef<{ key: string; id: string } | null>(null)

  const price = reportPrice(pricing)
  // Never gate report creation on browser-cached balance; wait for live /usage (backend checks on submit either way).
  const enough = canAfford(freshBalance, price)

  // What 「是，生成」 sent last for this description: a confirmed send that failed (402, 503, timed out) is
  // tried again with it, from 「再试一次」, not asked about again. Dropped when the description changes.
  const confirmed = useRef<ConfirmedSubject | undefined>(undefined)
  // 「换一个」: the backend's 「分析谁」 question shows under the box until the next send.
  const [askWho, setAskWho] = useState<string | null>(null)
  /**
   * Sends the description; with `confirm` (「是，生成」, rule 12) the `kind`, `subject` and `description`
   * the backend named, as it gave them: the report is then written on them at once. The same request
   * id as the send that was asked about (it made nothing; the backend takes it again).
   */
  const submit = async (confirm: ConfirmedSubject | undefined = confirmed.current) => {
    confirmed.current = confirm
    setAskWho(null)
    const check = subjectProblem(description)
    setProblem(check)
    setFailure(null)
    if (check) {
      input.current?.focus()
      return
    }
    const key = description.trim()
    if (request.current?.key !== key) request.current = { key, id: newRequestId() }
    const sent = {
      description: confirm?.description ?? key,
      request_id: request.current.id,
      locale,
      ...(confirm?.kind ? { kind: confirm.kind } : {}),
      ...(confirm?.subject ? { subject: confirm.subject } : {}),
    }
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

  // Rule 12 (2026-12-14): who to analyse was worked out, not written; the backend asks first. 「是，生成」
  // sends its confirmation back; 「换一个」 goes back to the box; changing the description drops the question.
  const asking = failure?.code === "CONFIRM_SUBJECT" ? failure : null
  const backToBox = () => {
    confirmed.current = undefined
    setAskWho(asking?.askWho ?? t.askWho)
    setFailure(null)
    input.current?.focus()
    input.current?.select()
  }

  // Over the limit: said as soon as it is (a long paste is kept whole, never cut), and it cannot be sent.
  const length = charCount(description)
  const tooLong = length > DESCRIPTION_MAX
  const fieldError = tooLong || problem === "long" ? t.errors.long(DESCRIPTION_MAX, length) : problem === "empty" ? t.errors.empty : failure?.code === "INVALID" ? (failure.message ?? t.errors.INVALID) : null
  const serverError =
    failure && failure.code !== "INVALID" && failure.code !== "CONFIRM_SUBJECT"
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
          <div>
            <label htmlFor="new-report-description" className="mb-1.5 block text-sm font-medium text-foreground">
              {t.description} <span className="text-destructive" aria-hidden>*</span>
            </label>
            <Textarea
              id="new-report-description"
              ref={input}
              autoFocus
              required
              rows={3}
              value={description}
              onChange={(e) => {
                setDescription(e.target.value)
                setProblem(null)
                confirmed.current = undefined
                if (failure?.code === "INVALID" || failure?.code === "CONFIRM_SUBJECT") setFailure(null)
              }}
              onKeyDown={(e) => {
                // Enter starts it, as a one-line box would; Shift+Enter breaks the line.
                if (sendsOnEnter(e)) {
                  e.preventDefault()
                  e.currentTarget.form?.requestSubmit()
                }
              }}
              placeholder={t.placeholder}
              aria-invalid={Boolean(fieldError)}
              aria-describedby="new-report-description-note"
              className="max-h-[min(12rem,30dvh)] min-h-20 resize-none overflow-y-auto bg-card"
            />
            <p id="new-report-description-note" className={cn("mt-1.5 text-xs", fieldError ? "text-destructive" : "text-muted-foreground")}>
              {fieldError ?? askWho ?? t.hint}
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

          {asking && (
            <div role="alert" className="space-y-3 rounded-lg border border-primary/30 bg-primary-soft/50 px-3 py-3 text-sm text-foreground">
              <p>{asking.message ?? t.confirmFallback}</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={busy} onClick={() => void submit(asking.confirmed)} className={cn(buttonStyles.primary, "h-8")}>
                  {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                  {asking.options?.[0] ?? t.confirmYes}
                </button>
                <button type="button" disabled={busy} onClick={backToBox} className={cn(buttonStyles.secondary, "h-8")}>
                  {asking.options?.[1] ?? t.confirmOther}
                </button>
              </div>
            </div>
          )}

          {serverError && (
            <div role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-border bg-subtle px-3 py-2.5 text-sm text-body">
              <span className="min-w-0 flex-1">{serverError}</span>
              {/* An older backend's BUSY names no report, and a conversation is only opened from here
                  through POST /reports/:id/conversation (it may be hidden): no link. */}
            </div>
          )}

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
            {short && !serverError && <span className="text-xs text-warning sm:mr-auto">{t.notEnough}</span>}
            <button type="button" onClick={close} className={cn(buttonStyles.secondary, "h-9")}>
              {t.cancel}
            </button>
            {asking ? null : short ? (
              <button type="button" onClick={onGetPoints} className={cn(buttonStyles.primary, "h-9")}>
                {t.getPoints}
              </button>
            ) : (
              <button type="submit" disabled={busy || tooLong} className={cn(buttonStyles.primary, "h-9")}>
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
