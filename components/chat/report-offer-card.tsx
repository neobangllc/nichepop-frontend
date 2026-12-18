"use client"

import { useId, useState } from "react"
import { Sparkles } from "lucide-react"
import { useT } from "@/components/i18n/locale-provider"
import { useEndTrialAvailability } from "@/components/account/end-trial-dialog"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import type { RunError } from "@/lib/data/chat"
import { offerProblem, startProblem, type OfferKind } from "@/lib/data/report-offer"
import { heldPoints } from "@/lib/data/run-error"
import { cn } from "@/lib/utils"
import { DraftNotSaved } from "./monitor-offer-card"

/**
 * The card the analyst suggests a report with in Ask AI (report_offer): nothing starts until
 * 「生成报告 · 20 点」 is clicked. While it waits, the reader may change what it is on; the kind is the
 * backend's own and never shown or picked (2026-12-12: to the reader there is only 「报告」). The change
 * is saved on the card's message (`onEdit`, task #52): it shows so after a reload. A refusal (not enough points, a
 * subject the backend cannot use, the same report being generated) is said on the card, nothing
 * starts, and the card keeps waiting.
 */
export function ReportOfferCard({
  kind,
  subject: suggestedSubject,
  price,
  balance,
  refusal,
  readOnly,
  onGenerate,
  onUpgrade,
  onGetPoints,
  onEdit,
  draftFailed,
  onRetryDraft,
}: {
  /** The backend's kind: only its words for an unusable subject depend on it. */
  kind: OfferKind
  subject: string
  /** What a report costs (GET /pricing `report_analysis`, or the offer's estimate). */
  price: number | null
  /** The balance fresh from the backend (null while unknown: the backend checks it anyway). */
  balance: number | null
  /** The start from this card was refused (lib/data/report-card.ts `refused`). */
  refusal: RunError | null
  readOnly?: boolean
  /** Settles once the report is asked for (after a change still waiting is saved): the card takes no second click meanwhile. */
  onGenerate: (subject: string) => void | Promise<void>
  onUpgrade: () => void
  onGetPoints?: () => void
  /** The subject changed by hand, to save on the card's message (task #52). */
  onEdit?: (subject: string) => void
  /** The last save of a change did not go through: said on the card, with `onRetryDraft`. */
  draftFailed?: boolean
  onRetryDraft?: () => void
}) {
  const dict = useT()
  const t = dict.ask.reportOffer
  const canEndTrial = useEndTrialAvailability()
  const inputId = useId()
  const [subject, setSubject] = useState(suggestedSubject)
  // A new subject from outside (the conversation read again after a reload or on another device, task #52):
  // the box takes it. The reader's own typing comes back as the same subject and changes nothing.
  const [given, setGiven] = useState(suggestedSubject)
  if (suggestedSubject !== given) {
    setGiven(suggestedSubject)
    if (suggestedSubject !== subject) setSubject(suggestedSubject)
  }
  // A problem found here before sending; a refusal from the backend shows until the card is changed or tried again.
  const [local, setLocal] = useState<RunError | null>(null)
  const [dismissed, setDismissed] = useState<RunError | null>(null)
  const problem = local ?? (refusal && refusal !== dismissed ? refusal : null)
  const words = problem ? offerProblem(dict, problem, kind, heldPoints(problem.balance, balance)) : null

  const edit = (apply: () => void) => {
    apply()
    setLocal(null)
    setDismissed(refusal)
  }
  // Asked for already, waiting for the card's change to be saved first: a second click or Enter starts nothing.
  const [sending, setSending] = useState(false)
  const submit = () => {
    if (readOnly || sending) return
    const found = startProblem(subject, price, balance)
    if (found) return setLocal(found)
    setLocal(null)
    setSending(true)
    void Promise.resolve(onGenerate(subject.trim())).finally(() => setSending(false))
  }

  return (
    <Card className="gap-0 py-0 p-4">
      <p className="mb-3 text-sm font-semibold text-foreground">{t.title}</p>
      <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] items-center gap-x-3 gap-y-2.5 text-sm">
        <label htmlFor={inputId} className="text-muted-foreground">
          {t.subject}
        </label>
        <Input
          id={inputId}
          data-offer-subject
          value={subject}
          disabled={readOnly}
          maxLength={400}
          aria-invalid={problem?.code === "INVALID" || problem?.code === "empty" || problem?.code === "long" ? true : undefined}
          placeholder={t.placeholder[kind]}
          onChange={(e) => {
            const value = e.target.value
            edit(() => setSubject(value))
            onEdit?.(value)
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault()
              submit()
            }
          }}
          className="h-9"
        />
        <span className="text-muted-foreground">{t.includes}</span>
        <span className="text-body">{t.includesText[kind]}</span>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2">
        <Button size="sm" disabled={readOnly || sending} onClick={submit}>
          <Sparkles className="size-3.5" />
          {t.generate(price)}
        </Button>
        <span className="text-xs text-muted-foreground">{t.duration}</span>
      </div>
      {draftFailed && onRetryDraft && <DraftNotSaved onRetry={onRetryDraft} />}
      {words && (
        <p role="alert" className={cn("mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs", problem?.code === "canceled" ? "text-muted-foreground" : "text-destructive")}>
          {words}
          {problem?.code === "INSUFFICIENT_CREDITS" && (
            <button type="button" onClick={onGetPoints ?? onUpgrade} className="cursor-pointer font-medium text-primary hover:text-primary-hover">
              {canEndTrial ? dict.billing.endTrial.triggerForCredits : dict.ask.getPoints}
            </button>
          )}
        </p>
      )}
    </Card>
  )
}
