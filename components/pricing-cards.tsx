"use client"

import { useEffect, useState } from "react"
import { ArrowRight, Check } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import Link from "next/link"
import { Notice, usePlanName } from "@/components/account/ui"
import { useT } from "@/components/i18n/locale-provider"
import { usePlanCheckout, type CheckoutReturnPaths } from "@/components/payment/use-plan-checkout"
import { usePlans } from "@/components/payment/use-plans"
import { useAccount } from "@/hooks/use-account"
import { getCapabilities, getSubscription, type CapabilitiesView, type SubscriptionView } from "@/lib/api"
import { isOngoingSubscription } from "@/lib/billing-state"
import { DEMO_MODE } from "@/lib/demo"
import { everyLabel, formatUSD, hadSubscription, isComingSoonPlan, monthlyExample, planAction, planPrice, POPULAR_PLAN, soldPlanName, subscribeWording, subscriberNote, unavailableReason, yearlySavingPercent, type PlansView } from "@/lib/plans"
import { cn } from "@/lib/utils"

export const SALES_EMAIL = "support@nichepop.app"

function BillingToggle({ isYearly, onChange, savePercent }: { isYearly: boolean; onChange: (yearly: boolean) => void; savePercent: number }) {
  const t = useT().pricing
  return (
    <div className="inline-flex items-center rounded-full bg-paper-2 p-1 ring-1 ring-rule" role="group" aria-label={t.billingPeriod}>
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
          {option.yearly && savePercent > 0 && (
            <span className="rounded-full bg-mint-soft px-1.5 py-0.5 text-[11px] font-semibold text-success">{t.yearlySave(savePercent)}</span>
          )}
        </button>
      ))}
    </div>
  )
}

/** While GET /plans loads: three empty cards, so the page does not jump. */
function LoadingCards() {
  const t = useT().pricing
  return (
    <div role="status" aria-label={t.loading}>
      <div className="grid gap-6 md:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <Card key={i} className="gap-4 p-7">
            <Skeleton className="h-5 w-24" />
            <Skeleton className="h-4 w-48" />
            <Skeleton className="h-10 w-32" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-24 w-full" />
          </Card>
        ))}
      </div>
      <p className="mt-4 text-center text-sm text-muted-foreground">{t.loading}</p>
    </div>
  )
}

/** GET /plans failed: say so and offer a retry. No price is shown that the backend did not give. */
export function PlansError({ onRetry }: { onRetry: () => void }) {
  const t = useT().pricing
  return (
    <Notice tone="error">
      <span className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        {t.loadError}
        <Button type="button" variant="secondary" size="sm" onClick={onRetry} className="shrink-0">
          {t.retry}
        </Button>
      </span>
    </Notice>
  )
}

/**
 * The plans of GET /plans as cards with the monthly/yearly switch, then the Enterprise row. Used
 * on the pricing page and in the upgrade dialog. There is no free card: Free is what a reader has
 * without a plan, not something sold (#25, 2026-11-28).
 * Every button buys its plan's billing_plan through components/payment/use-plan-checkout.tsx.
 */
export function PricingCards({ checkoutReturnPaths }: { checkoutReturnPaths?: CheckoutReturnPaths } = {}) {
  const { plans, error, retry } = usePlans()
  if (plans) return <PlanCards view={plans} checkoutReturnPaths={checkoutReturnPaths} />
  if (error) return <PlansError onRetry={retry} />
  return <LoadingCards />
}

/**
 * What the buttons need besides the plans: which plans checkout sells (GET /capabilities; null
 * until known or in a demo), the signed-in reader's subscription state (GET /usage `subscription`):
 * an ongoing one turns the buttons into plan changes, an overdue one into "pay first", an ended one
 * means checkout gives no trial; and, for an ongoing one, the change Stripe has booked for the next
 * period (GET /stripe/subscription `scheduled_change`, a detail only).
 */
function usePurchaseContext() {
  const { session, usage } = useAccount()
  const token = session?.token || ""
  const subscription = token ? usage?.subscription ?? null : null
  const ongoing = isOngoingSubscription(subscription)
  const [capabilities, setCapabilities] = useState<CapabilitiesView | null>(null)
  const [details, setDetails] = useState<{ token: string; scheduled: SubscriptionView["scheduled_change"] } | null>(null)

  useEffect(() => {
    if (DEMO_MODE) return
    const controller = new AbortController()
    getCapabilities(controller.signal).then((caps) => { if (!controller.signal.aborted) setCapabilities(caps) }, () => undefined)
    return () => controller.abort()
  }, [])

  useEffect(() => {
    if (DEMO_MODE || !token || !ongoing) return
    let live = true
    getSubscription(token).then((stripe) => { if (live) setDetails({ token, scheduled: stripe.scheduled_change ?? null }) }, () => undefined)
    return () => {
      live = false
    }
  }, [token, ongoing])

  const scheduled = ongoing && details?.token === token ? details.scheduled : null
  return { capabilities, subscription, scheduled, hadSubscription: hadSubscription(subscription) }
}

function PlanCards({ view, checkoutReturnPaths }: { view: PlansView; checkoutReturnPaths?: CheckoutReturnPaths }) {
  const t = useT().pricing
  const { isYearly, setIsYearly, loading, processingTier, handleUpgrade, dialogs, notice } = usePlanCheckout(checkoutReturnPaths)
  const { capabilities, subscription, scheduled, hadSubscription: noTrial } = usePurchaseContext()
  const trialDays = noTrial ? 0 : view.trial_days
  const interval = isYearly ? "yearly" : "monthly"
  // With an ongoing subscription the buttons change it (no new checkout, no trial): say that instead.
  const subscriber = subscriberNote(subscription)
  const planName = usePlanName()
  // A payment to make comes first, where it is seen: overdue (the account is on Free until paid) or pending.
  const paymentNote = subscriber === "overdue" ? t.overdueNote(planName(subscription?.plan)) : subscriber === "payment" ? t.subscriberNote.payment : ""
  const trialNote = paymentNote ? "" : subscriber ? t.subscriberNote[subscriber] : noTrial && view.trial_days > 0 ? t.noTrialNote : t.trialNote(view.trial_days)

  return (
    <>
      <div className="mb-8 flex flex-col items-center gap-3">
        <BillingToggle isYearly={isYearly} onChange={setIsYearly} savePercent={yearlySavingPercent(view.plans)} />
        {trialNote && <p className="text-center text-sm text-muted-foreground">{trialNote}</p>}
      </div>
      {paymentNote && (
        <div className="mb-6" data-payment-note={subscriber}>
          <Notice tone={subscriber === "overdue" ? "error" : "info"}>
            {paymentNote}
            <Link href="/billing" className="mt-1 block font-medium text-primary hover:text-primary-hover">{t.openBilling} →</Link>
          </Notice>
        </div>
      )}
      {notice && <div className="mb-6">{notice}</div>}

      <div className={cn("grid gap-6", view.plans.length >= 3 ? "md:grid-cols-3" : "md:grid-cols-2")}>
        {view.plans.map((plan) => {
          const comingSoon = isComingSoonPlan(plan)
          const popular = !comingSoon && plan.plan === POPULAR_PLAN
          const price = planPrice(plan, interval)
          const action = planAction(plan.billing_plan, interval, subscription, scheduled)
          // The current plan is not bought again; coming-soon plans and missing prices/offers stay disabled.
          const blocked = action === "current" ? null : unavailableReason(plan, interval, capabilities)
          const label = comingSoon
            ? (action === "current" ? t.actions.current : t.comingSoon)
            : action === "subscribe" ? (subscribeWording(subscription, trialDays) === "resubscribe" ? t.resubscribe : t.trialCta(trialDays)) : action === "interval" ? t.actions.interval(isYearly) : t.actions[action]
          const every = t.every(everyLabel(plan.monitor_every_seconds))
          const example = monthlyExample(plan, view.costs)
          const exampleLines = [
            ...(example.monitors > 0 ? [t.example.monitor(every)] : []),
            ...(example.reports > 0 ? [t.example.reports(example.reports)] : []),
            ...(example.questions > 0 ? [t.example.questions(example.questions)] : []),
          ]
          const description = t.descriptions[plan.plan]
          const features = [t.points(plan.monthly_credits), t.monitorsUpTo(plan.monitors), t.fastest(every), ...(t.tierFeatures[plan.plan] ?? [])]

          return (
            <Card key={plan.plan} data-plan={plan.plan} data-action={comingSoon ? "coming_soon" : action} className={cn("relative gap-0 p-7 text-left", (popular || !comingSoon) && "shadow-lift ring-2 ring-pear-deep")}>
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-base font-semibold text-foreground">{soldPlanName(plan)}</h3>
                {comingSoon ? <Badge variant="secondary">{t.comingSoon}</Badge> : popular ? <Badge>{t.mostPopular}</Badge> : null}
              </div>
              {description && <p className="mt-1 min-h-10 text-sm text-muted-foreground">{description}</p>}

              <div className="mt-5 flex items-baseline gap-1">
                {price === null ? (
                  <span className="text-4xl font-semibold tracking-tight text-muted-foreground">—</span>
                ) : (
                  <>
                    <span className="text-4xl font-semibold tracking-tight tabular-nums text-foreground">{formatUSD(price)}</span>
                    <span className="text-sm text-muted-foreground">{t.perMonth}</span>
                  </>
                )}
              </div>
              <p id={`plan-${plan.plan}-price-note`} className="mt-1 h-5 text-xs text-muted-foreground tabular-nums">
                {price === null ? (
                  isYearly ? t.noYearly : t.noMonthly
                ) : isYearly ? (
                  <>
                    {plan.monthly_usd !== null && price < plan.monthly_usd && <span className="mr-1 line-through">{formatUSD(plan.monthly_usd)}</span>}
                    {t.billedYearly(formatUSD(price * 12))}
                  </>
                ) : (
                  t.billedMonthlyNote
                )}
              </p>

              <Button
                type="button"
                variant={comingSoon ? "secondary" : "default"}
                className="mt-6 w-full"
                onClick={() => {
                  if (!comingSoon) handleUpgrade(plan.billing_plan)
                }}
                disabled={loading || comingSoon || blocked !== null || action === "current"}
                loading={loading && processingTier === plan.billing_plan}
                aria-describedby={blocked === "no_price" ? `plan-${plan.plan}-price-note` : blocked === "not_on_sale" ? `plan-${plan.plan}-unavailable` : undefined}
              >
                {loading && processingTier === plan.billing_plan ? t.processing : label}
              </Button>
              {blocked === "not_on_sale" && (
                <p id={`plan-${plan.plan}-unavailable`} className="mt-2 text-center text-xs text-muted-foreground">{t.notOnSale}</p>
              )}

              {exampleLines.length > 0 && (
                <div className="mt-6 rounded-xl bg-paper-2 p-4">
                  <p className="text-xs font-semibold text-muted-foreground">{t.monthLabel}</p>
                  <ul className="mt-2 space-y-1 text-sm text-foreground tabular-nums">
                    {exampleLines.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                </div>
              )}

              <ul className="mt-5 flex-1 space-y-3 text-sm text-body tabular-nums">
                {features.map((feature) => (
                  <li key={feature} className="flex items-start gap-3">
                    <Check className="mt-0.5 size-4 shrink-0 text-sky-ink" />
                    {feature}
                  </li>
                ))}
              </ul>
            </Card>
          )
        })}
      </div>

      <Card className="mt-6 flex-col gap-4 p-6 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 className="text-base font-semibold text-foreground">{t.enterprise.name}</h3>
          <p className="mt-1 text-sm text-muted-foreground">{t.enterprise.text}</p>
        </div>
        <Button asChild variant="secondary" className="shrink-0">
          <a href={`mailto:${SALES_EMAIL}?subject=NichePop%20Enterprise`}>
            {t.enterprise.cta}
            <ArrowRight />
          </a>
        </Button>
      </Card>

      {view.costs.report > 0 && <p className="mt-6 text-center text-sm text-muted-foreground">{t.pointCosts(view.costs)}</p>}
      {dialogs}
    </>
  )
}

/** The comparison under the cards: what differs per plan (GET /plans), then what every plan gets. Nothing while the plans load or fail; the cards above say why. */
export function PricingTable() {
  const t = useT().pricing
  const tt = t.table
  const included = useT().plans.included
  const { plans: view } = usePlans()
  if (!view) return null
  const plans = view.plans
  const rows: { label: string; values: string[] }[] = [
    {
      label: tt.price,
      values: plans.map((p) => [p.monthly_usd !== null && tt.pricePerMonth(formatUSD(p.monthly_usd)), p.yearly_usd !== null && tt.yearlyPrice(formatUSD(p.yearly_usd))].filter(Boolean).join(" · ")),
    },
    { label: tt.points, values: plans.map((p) => p.monthly_credits.toLocaleString("en-US")) },
    { label: tt.monitors, values: plans.map((p) => String(p.monitors)) },
    { label: tt.frequency, values: plans.map((p) => t.every(everyLabel(p.monitor_every_seconds))) },
    { label: tt.growthPlan, values: plans.map((p) => tt.growthPlanValues[p.plan] ?? "—") },
    { label: tt.mcpApi, values: plans.map((p) => tt.mcpApiValues[p.plan] ?? "—") },
    { label: tt.sharedWorkspace, values: plans.map((p) => tt.sharedWorkspaceValues[p.plan] ?? "—") },
    ...(view.trial_days > 0 ? [{ label: tt.trial, values: plans.map((p) => (isComingSoonPlan(p) ? t.comingSoon : tt.trialDays(view.trial_days))) }] : []),
  ]

  return (
    <section className="mt-16">
      <h2 className="text-2xl font-semibold leading-tight text-foreground">{t.compareTitle}</h2>
      <Card className="mt-6 gap-0 overflow-x-auto py-0">
        <table className="w-full min-w-[640px] border-collapse text-left text-sm tabular-nums">
          <caption className="sr-only">{t.tableCaption}</caption>
          <thead>
            <tr>
              <th scope="col" className="w-[34%] p-5" />
              {plans.map((plan) => (
                <th key={plan.plan} scope="col" className={cn("p-5 text-base font-semibold text-foreground", !isComingSoonPlan(plan) && "bg-pear-soft")}>
                  <span className="inline-flex flex-wrap items-center gap-2">
                    {soldPlanName(plan)}
                    {isComingSoonPlan(plan) && <Badge variant="secondary" className="text-[11px] font-medium">{t.comingSoon}</Badge>}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.label} className="border-t border-rule">
                <th scope="row" className="px-5 py-3.5 font-medium text-body">{row.label}</th>
                {row.values.map((value, i) => (
                  <td key={plans[i].plan} className={cn("px-5 py-3.5 text-body", !isComingSoonPlan(plans[i]) && "bg-pear-soft font-medium text-foreground")}>
                    {value}
                  </td>
                ))}
              </tr>
            ))}
            {tt.included.map((label) => (
              <tr key={label} className="border-t border-rule">
                <th scope="row" className="px-5 py-3.5 font-medium text-body">{label}</th>
                {plans.map((plan) => (
                  <td key={plan.plan} className={cn("px-5 py-3.5", !isComingSoonPlan(plan) && "bg-pear-soft")}>
                    <Check className="size-4 text-success" aria-label={included} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </section>
  )
}
