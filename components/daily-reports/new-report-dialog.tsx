"use client"

import { useEffect, useRef, useState } from "react"
import { Loader2, RotateCcw, Sparkles } from "lucide-react"
import { usePricing } from "@/components/chat/run-steps"
import { useLocale, useT } from "@/components/i18n/locale-provider"
import { usePoints } from "@/components/monitors/use-plan"
import { buttonStyles } from "@/components/radar/ui"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { createReport, type OneOffReport } from "@/lib/api/report-list"
import {
  DESCRIPTION_MAX,
  canAfford,
  newReportError,
  newRequestId,
  reportPrice,
  subjectProblem,
  withTimeout,
  NewReportTimeout,
  type ConfirmedSubject,
  type NewReportError,
} from "@/lib/data/new-report"
import { heldPoints } from "@/lib/data/run-error"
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
/** Drops the request on its way, if any, and says so (the list is then read again). */
function abandonRequest(inFlight: { current: AbortController | null }, onAbandoned?: () => void) {
  const pending = inFlight.current
  if (!pending) return
  inFlight.current = null
  pending.abort()
  onAbandoned?.()
}

export function NewReportDialog({
  draft,
  onClose,
  onCreated,
  onGetPoints,
  onAbandoned,
}: {
  /** What the dialog opens with, e.g. a failed report to try again. Mounted fresh for each opening. */
  draft?: NewReportDraft
  onClose: () => void
  onCreated: (report: OneOffReport) => void | Promise<void>
  onGetPoints: () => void
  /** A request was dropped on its way (cancelled, closed, page left): read the list again, in case it had just started. */
  onAbandoned?: () => void
}) {
  const t = useT().dailyReports.create
  const locale = useLocale()
  const pricing = usePricing()
  const { balance, freshBalance } = usePoints()
  const [description, setDescription] = useState(draft?.description ?? "")
  const [problem, setProblem] = useState<"empty" | "long" | null>(null)
  const [failure, setFailure] = useState<NewReportError | null>(null)
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLTextAreaElement>(null)
  // Grows with the text in every browser (not only where CSS field-sizing works), up to its max height.
  useAutoGrow(input, description)
  // Closed while the request was on its way: its answer still refreshes the list, but closes nothing.
  const closed = useRef(false)
  // The request on its way (joint run 2026-12-15). Cancel, Esc, a click outside, the close button and
  // leaving the page all abort it: while the backend still reads the description or looks for the site,
  // the report then never starts and nothing is charged. One that had already answered 202 has started:
  // the list is read again so it shows there.
  const inFlight = useRef<AbortController | null>(null)
  const abandonedHook = useRef(onAbandoned)
  useEffect(() => {
    abandonedHook.current = onAbandoned
  }, [onAbandoned])
  const close = () => {
    closed.current = true
    abandonRequest(inFlight, abandonedHook.current)
    onClose()
  }
  // Leaving the page (the dialog goes away with it): the same as closing it.
  useEffect(() => {
    const request = inFlight
    const hook = abandonedHook
    return () => abandonRequest(request, hook.current)
  }, [])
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
  // Rule 14 (2026-12-15): the backend found no site for the product and asked (409 ASK_SITE). The
  // reader answers in a box of its own; the description stays as written, and 「改描述」 goes back to it.
  const [site, setSite] = useState<{ message: string; description: string } | null>(null)
  const [answer, setAnswer] = useState("")
  const answerBox = useRef<HTMLTextAreaElement>(null)
  useAutoGrow(answerBox, answer)
  // One send at a time: a second click or Enter while one is on its way sends nothing.
  const sending = useRef(false)
  /**
   * Sends the description; with `confirm` (「是，生成」, rule 12) the `kind`, `subject` and `description`
   * the backend named, as it gave them: the report is then written on them at once. The same request
   * id as the send that was asked about (it made nothing; the backend takes it again).
   */
  const submit = async (confirm: ConfirmedSubject | undefined = confirmed.current) => {
    if (sending.current) return
    confirmed.current = confirm
    setAskWho(null)
    // Answering 「没找到…的网站」: the answer is what is sent, with the description and the question it answers.
    const text = site ? answer : description
    const check = subjectProblem(text)
    setProblem(check)
    setFailure(null)
    if (check) {
      ;(site ? answerBox : input).current?.focus()
      return
    }
    const key = site ? `${site.description}\u0000${text.trim()}` : text.trim()
    if (request.current?.key !== key) request.current = { key, id: newRequestId() }
    const sent = {
      description: confirm?.description ?? text.trim(),
      request_id: request.current.id,
      locale,
      ...(confirm?.kind ? { kind: confirm.kind } : {}),
      ...(confirm?.subject ? { subject: confirm.subject } : {}),
      ...(confirm?.compare_with?.length ? { compare_with: confirm.compare_with } : {}),
      ...(site && !confirm ? { earlier: site.description, asked: site.message } : {}),
    }
    sending.current = true
    setBusy(true)
    // Not kept for the next visit any more (2026-12-15): leaving the page is cancelling it, and the
    // backend does not start a report whose request was dropped.
    const controller = new AbortController()
    inFlight.current = controller
    const started = createReport(sent, { signal: controller.signal })
    let late = false
    // Answered after the wait ran out, or after the dialog was closed: the list still shows it.
    void started.then((report) => (late || closed.current) && onCreated(report), () => undefined)
    try {
      const report = await withTimeout(started)
      if (inFlight.current === controller) inFlight.current = null
      if (!closed.current) {
        await onCreated(report)
        close()
      }
    } catch (error) {
      if (inFlight.current === controller) inFlight.current = null
      // Cancelled or closed (or the page left): nothing to say; the dialog is gone.
      if (controller.signal.aborted || closed.current) return
      if (error instanceof NewReportTimeout) late = true
      const reason = newReportError(error)
      if (reason.code === "ASK_SITE") {
        // Asked for the site: the answer box opens under the question; nothing was made or charged.
        setSite({ message: reason.message ?? t.errors.ASK_SITE, description: reason.description ?? text.trim() })
        setAnswer("")
        setTimeout(() => answerBox.current?.focus(), 0)
        return
      }
      if (reason.code === "INVALID") {
        // Who to analyse could not be told (also after an answer): back to the description, with the reason under it.
        setSite(null)
        setTimeout(() => input.current?.focus(), 0)
      }
      setFailure(reason)
    } finally {
      // Answered, refused, failed or timed out: the reader has seen what happened. Trying again is
      // theirs to do, from this dialog and with the same request id; nothing is sent behind their back.
      sending.current = false
      if (!closed.current) setBusy(false)
    }
  }

  // Rule 12 (2026-12-14): who to analyse was worked out, not written; the backend asks first. 「是，生成」
  // sends its confirmation back; 「换一个」 goes back to the box; changing the description drops the question.
  const asking = failure?.code === "CONFIRM_SUBJECT" ? failure : null
  const backToBox = () => {
    confirmed.current = undefined
    setAskWho(asking?.askWho ?? t.askWho)
    setFailure(null)
    setSite(null)
    setTimeout(() => {
      input.current?.focus()
      input.current?.select()
    }, 0)
  }
  // 「改描述」: back to the description as written; the question and the answer are dropped.
  const editDescription = () => {
    confirmed.current = undefined
    setSite(null)
    setAnswer("")
    setFailure(null)
    setProblem(null)
    setTimeout(() => input.current?.focus(), 0)
  }

  // Over the limit: said as soon as it is (a long paste is kept whole, never cut), and it cannot be sent.
  const length = charCount(site ? answer : description)
  const tooLong = length > DESCRIPTION_MAX
  const fieldError = tooLong || problem === "long" ? t.errors.long(DESCRIPTION_MAX, length) : problem === "empty" ? t.errors.empty : failure?.code === "INVALID" ? (failure.message ?? t.errors.INVALID) : null
  const serverError =
    failure && failure.code !== "INVALID" && failure.code !== "CONFIRM_SUBJECT" && failure.code !== "ASK_SITE"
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
          {site ? (
            <div className="space-y-3">
              {/* What was written stays: 「改描述」 goes back to it (rule 14). */}
              <div className="flex items-start gap-2 rounded-lg border border-border bg-subtle px-3 py-2 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="text-xs text-muted-foreground">{t.siteYours}</p>
                  <p className="whitespace-pre-wrap break-words text-body">{site.description}</p>
                </div>
                <button type="button" onClick={editDescription} disabled={busy} className="shrink-0 text-xs font-medium text-primary hover:text-primary-hover">
                  {t.siteEdit}
                </button>
              </div>
              {/* The backend's question, as it wrote it. */}
              <p role="status" className="text-sm text-foreground">{site.message}</p>
              <div>
                <label htmlFor="new-report-site-answer" className="mb-1.5 block text-sm font-medium text-foreground">
                  {t.siteAnswer} <span className="text-destructive" aria-hidden>*</span>
                </label>
                <Textarea
                  id="new-report-site-answer"
                  ref={answerBox}
                  required
                  rows={2}
                  value={answer}
                  onChange={(e) => {
                    setAnswer(e.target.value)
                    setProblem(null)
                    confirmed.current = undefined
                    if (failure?.code === "CONFIRM_SUBJECT") setFailure(null)
                  }}
                  onKeyDown={(e) => {
                    if (sendsOnEnter(e)) {
                      e.preventDefault()
                      e.currentTarget.form?.requestSubmit()
                    }
                  }}
                  placeholder={t.sitePlaceholder}
                  aria-invalid={Boolean(fieldError)}
                  aria-describedby="new-report-site-note"
                  className="max-h-[min(12rem,30dvh)] min-h-14 resize-none overflow-y-auto bg-card"
                />
                {fieldError && (
                  <p id="new-report-site-note" className="mt-1.5 text-xs text-destructive">
                    {fieldError}
                  </p>
                )}
              </div>
            </div>
          ) : (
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
          )}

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
                {failure?.code === "generic" || failure?.code === "TIMEOUT" ? t.retry : site ? t.siteSend : t.submit}
              </button>
            )}
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
