"use client"

import { useId, useState } from "react"
import { Sparkles } from "lucide-react"
import { useT } from "@/components/i18n/locale-provider"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import type { RunError } from "@/lib/data/chat"
import { offerProblem, startProblem, type OfferKind } from "@/lib/data/report-offer"
import { heldPoints } from "@/lib/data/run-error"
import { cn } from "@/lib/utils"

const KINDS: OfferKind[] = ["product", "market"]

/**
 * The card to confirm a report (report_offer, 2026-12-11): while it waits, the reader may change its
 * type and what it is on. The changes stay on this page only (they are not saved: a reload shows what
 * the analyst suggested). 「生成报告 · 20 点」 starts it with what the card says; a refusal (not enough
 * points, a subject the backend cannot use, the same report being generated) is said on the card,
 * nothing starts, and the card keeps waiting.
 */
export function ReportOfferCard({
  kind: suggestedKind,
  subject: suggestedSubject,
  price,
  balance,
  refusal,
  readOnly,
  onGenerate,
  onUpgrade,
}: {
  kind: OfferKind
  subject: string
  /** What a report costs (GET /pricing `report_analysis`, or the offer's estimate). */
  price: number | null
  /** The balance fresh from the backend (null while unknown: the backend checks it anyway). */
  balance: number | null
  /** The start from this card was refused (lib/data/report-card.ts `refused`). */
  refusal: RunError | null
  readOnly?: boolean
  onGenerate: (kind: OfferKind, subject: string) => void
  onUpgrade: () => void
}) {
  const dict = useT()
  const t = dict.ask.reportOffer
  const inputId = useId()
  const [kind, setKind] = useState<OfferKind>(suggestedKind)
  const [subject, setSubject] = useState(suggestedSubject)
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
  const submit = () => {
    if (readOnly) return
    const found = startProblem(subject, price, balance)
    if (found) return setLocal(found)
    setLocal(null)
    onGenerate(kind, subject.trim())
  }

  return (
    <Card className="gap-0 py-0 p-4">
      <p className="mb-3 text-sm font-semibold text-foreground">{t.title}</p>
      <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] items-center gap-x-3 gap-y-2.5 text-sm">
        <span className="text-muted-foreground">{t.kind}</span>
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          value={kind}
          disabled={readOnly}
          onValueChange={(value) => value && edit(() => setKind(value as OfferKind))}
          aria-label={t.kind}
        >
          {KINDS.map((k) => (
            <ToggleGroupItem key={k} value={k} className="px-3 data-[state=on]:bg-foreground data-[state=on]:text-background">
              {dict.reports.kinds[k].label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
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
          onChange={(e) => edit(() => setSubject(e.target.value))}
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
        <Button size="sm" disabled={readOnly} onClick={submit}>
          <Sparkles className="size-3.5" />
          {t.generate(price)}
        </Button>
        <span className="text-xs text-muted-foreground">{t.duration}</span>
      </div>
      {words && (
        <p role="alert" className={cn("mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs", problem?.code === "canceled" ? "text-muted-foreground" : "text-destructive")}>
          {words}
          {problem?.code === "INSUFFICIENT_CREDITS" && (
            <button type="button" onClick={onUpgrade} className="cursor-pointer font-medium text-primary hover:text-primary-hover">
              {dict.ask.getPoints}
            </button>
          )}
        </p>
      )}
    </Card>
  )
}
