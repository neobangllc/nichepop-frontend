"use client"

import { Loader2, Check, ArrowRight } from "lucide-react"
import { cn } from "@/lib/utils"
import { usePlanCheckout } from "@/components/payment/use-plan-checkout"
import { useT } from "@/components/i18n/locale-provider"
import { MONTHLY_EXAMPLES, PLANS, formatUSD } from "@/lib/plans"

export const SALES_EMAIL = "support@nichepop.app"

function BillingToggle({ isYearly, onChange, className }: { isYearly: boolean; onChange: (yearly: boolean) => void; className?: string }) {
  const t = useT().pricing
  return (
    <div className={cn("inline-flex items-center rounded-full bg-paper-2 p-1 ring-1 ring-rule", className)} role="group" aria-label={t.billingPeriod}>
      {[
        { yearly: false, label: t.monthly },
        { yearly: true, label: t.yearly },
      ].map((option) => (
        <button
          key={option.label}
          type="button"
          onClick={() => onChange(option.yearly)}
          aria-pressed={isYearly === option.yearly}
          className={cn(
            "inline-flex items-center gap-2 whitespace-nowrap rounded-full px-4 py-1.5 text-sm font-medium transition-colors cursor-pointer",
            isYearly === option.yearly ? "bg-raised text-foreground shadow-card ring-1 ring-rule" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {option.label}
          {option.yearly && <span className="rounded-full bg-mint-soft px-1.5 py-0.5 text-[11px] font-semibold text-success">{t.yearlySave}</span>}
        </button>
      ))}
    </div>
  )
}

/**
 * Starter, Growth and Team with the monthly/yearly switch, then the Enterprise row.
 * Used on the pricing page and in the upgrade dialog. Every button starts the
 * 3-day trial through the template's checkout (components/payment/use-plan-checkout.tsx).
 */
export function PricingCards() {
  const t = useT().pricing
  const { isYearly, setIsYearly, loading, processingTier, handleUpgrade, dialogs, notice } = usePlanCheckout()

  return (
    <>
      <div className="mb-8 flex flex-col items-center gap-3">
        <BillingToggle isYearly={isYearly} onChange={setIsYearly} />
        <p className="text-center text-sm text-muted-foreground">{t.trialNote}</p>
      </div>
      {notice && <div className="mb-6">{notice}</div>}

      <div className="grid gap-6 md:grid-cols-3">
        {PLANS.map((plan) => {
          const price = isYearly ? plan.yearlyMonthlyPrice : plan.monthlyPrice
          const example = MONTHLY_EXAMPLES[plan.key]
          const exampleLines = [
            ...example.monitors.map((m) => t.example.monitor(m.count, m.every)),
            t.example.reports(example.reports),
            t.example.questions(example.questions),
          ]

          return (
            <div
              key={plan.key}
              className={cn(
                "relative flex flex-col rounded-2xl bg-card p-7 text-left",
                plan.popular ? "shadow-lift ring-2 ring-pear-deep" : "shadow-card ring-1 ring-rule",
              )}
            >
              <div className="flex items-center justify-between">
                <h3 className="text-base font-semibold text-foreground">{plan.name}</h3>
                {plan.popular && <span className="rounded-full bg-pear px-2.5 py-0.5 text-xs font-semibold text-ink">{t.mostPopular}</span>}
              </div>
              <p className="mt-1 min-h-10 text-sm text-muted-foreground">{t.tiers[plan.key].description}</p>

              <div className="mt-5 flex items-baseline gap-1">
                <span className="text-4xl font-semibold tracking-tight tabular-nums text-foreground">{formatUSD(price)}</span>
                <span className="text-sm text-muted-foreground">{t.perMonth}</span>
              </div>
              <p className="mt-1 h-5 text-xs text-muted-foreground tabular-nums">
                {isYearly ? (
                  <>
                    <span className="mr-1 line-through">{formatUSD(plan.monthlyPrice)}</span>
                    {t.billedYearly(formatUSD(plan.yearlyMonthlyPrice * 12))}
                  </>
                ) : (
                  t.billedMonthlyNote
                )}
              </p>

              <button
                type="button"
                onClick={() => handleUpgrade(plan.key)}
                disabled={loading}
                className={cn("btn mt-6 w-full", !plan.popular && "btn--soft")}
              >
                {loading && processingTier === plan.key ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    {t.processing}
                  </>
                ) : (
                  t.trialCta
                )}
              </button>

              <div className="mt-6 rounded-xl bg-paper-2 p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t.monthLabel}</p>
                <ul className="mt-2 space-y-1 text-sm text-foreground">
                  {exampleLines.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </div>

              <ul className="mt-5 flex-1 space-y-3 text-sm text-body tabular-nums">
                {[t.points(plan.monthlyPoints.toLocaleString("en-US")), t.monitorsUpTo(plan.monitors), t.fastest[plan.fastestCheck]].map((feature) => (
                  <li key={feature} className="flex items-start gap-3">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-sky-ink" />
                    {feature}
                  </li>
                ))}
              </ul>
            </div>
          )
        })}
      </div>

      <div className="mt-6 flex flex-col gap-4 rounded-2xl bg-card p-6 shadow-card ring-1 ring-rule sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 className="text-base font-semibold text-foreground">{t.enterprise.name}</h3>
          <p className="mt-1 text-sm text-muted-foreground">{t.enterprise.text}</p>
        </div>
        <a href={`mailto:${SALES_EMAIL}?subject=NichePop%20Enterprise`} className="btn btn--soft shrink-0">
          {t.enterprise.cta}
          <ArrowRight className="h-4 w-4" />
        </a>
      </div>

      <p className="mt-6 text-center text-sm text-muted-foreground">{t.pointCosts}</p>
      {dialogs}
    </>
  )
}

/** The feature comparison under the cards: what differs per plan, then what every plan gets. */
export function PricingTable() {
  const t = useT().pricing
  const tt = t.table
  const included = useT().plans.included
  const rows: { label: string; values: string[] }[] = [
    { label: tt.price, values: PLANS.map((p) => `${tt.pricePerMonth(formatUSD(p.monthlyPrice))} · ${t.yearly} ${tt.pricePerMonth(formatUSD(p.yearlyMonthlyPrice))}`) },
    { label: tt.points, values: PLANS.map((p) => p.monthlyPoints.toLocaleString("en-US")) },
    { label: tt.monitors, values: PLANS.map((p) => String(p.monitors)) },
    { label: tt.frequency, values: PLANS.map((p) => tt.frequencies[p.fastestCheck]) },
  ]

  return (
    <div className="overflow-x-auto rounded-2xl bg-card shadow-card ring-1 ring-rule">
      <table className="w-full min-w-[640px] border-collapse text-left text-sm tabular-nums">
        <caption className="sr-only">{t.tableCaption}</caption>
        <thead>
          <tr>
            <th scope="col" className="w-[34%] p-5" />
            {PLANS.map((plan) => (
              <th key={plan.key} scope="col" className={cn("w-[22%] p-5 text-base font-semibold text-foreground", plan.popular && "bg-pear-soft")}>
                {plan.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.label} className="border-t border-rule">
              <th scope="row" className="px-5 py-3.5 font-medium text-body">{row.label}</th>
              {row.values.map((value, i) => (
                <td key={PLANS[i].key} className={cn("px-5 py-3.5 text-body", PLANS[i].popular && "bg-pear-soft font-medium text-foreground")}>
                  {value}
                </td>
              ))}
            </tr>
          ))}
          {tt.included.map((label) => (
            <tr key={label} className="border-t border-rule">
              <th scope="row" className="px-5 py-3.5 font-medium text-body">{label}</th>
              {PLANS.map((plan) => (
                <td key={plan.key} className={cn("px-5 py-3.5", plan.popular && "bg-pear-soft")}>
                  <Check className="h-4 w-4 text-success" aria-label={included} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
