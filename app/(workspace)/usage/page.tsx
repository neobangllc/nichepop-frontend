"use client"

import Link from "next/link"
import { useCallback, useEffect, useState } from "react"
import { AccountGate, ApiErrorNotice, useAccountDate } from "@/components/account/ui"
import { EndTrialDialog } from "@/components/account/end-trial-dialog"
import { useLocale, usePick, useT } from "@/components/i18n/locale-provider"
import { usePlan, usePoints } from "@/components/monitors/use-plan"
import { PricingModal } from "@/components/pricing-modal"
import { buttonStyles, cardStyles } from "@/components/radar/ui"
import { usePageReturn } from "@/components/use-page-return"
import { useAccount } from "@/hooks/use-account"
import { useAccountResource } from "@/hooks/use-account-resource"
import { creditNote, creditSource, getRecentGrants, hasPlanPeriod, isTopPlan, planPointsStatus, usedThisPeriod } from "@/lib/account"
import { getSubscription, type SubscriptionView } from "@/lib/api"
import { canEndTrialNow } from "@/lib/end-trial"
import { signedCredits } from "@/lib/customer-records"
import { DEMO_MODE } from "@/lib/demo"
import { DEMO_POINTS_USED, demoPointHistory } from "@/lib/data/plans"
import { listCreditTransactions } from "@/lib/operations-api"
import { cn } from "@/lib/utils"

function Meter({ label, value, used, max, hint }: { label: string; value: string; used: number; max: number; hint?: string }) {
  return (
    <div className={cn(cardStyles, "flex-1 p-4")}>
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="mt-1.5 text-lg font-semibold tabular-nums text-foreground">{value}</p>
      <div className="mt-2 h-1.5 rounded-full bg-border">
        {max > 0 && <div className="h-1.5 rounded-full bg-primary" style={{ width: `${Math.min(100, Math.max(0, (used / max) * 100) || 0)}%` }} />}
      </div>
      {hint && <p className="mt-2 text-xs text-muted-foreground">{hint}</p>}
    </div>
  )
}

const loadRecent = (token: string) => listCreditTransactions(token, 1)

/**
 * This period's points (backend #210: the billing period, a trial, or without a plan the calendar
 * month) and monitors from GET /usage, and the latest point transactions.
 */
function AccountUsage({
  subscription,
  onRefreshSubscription,
}: {
  subscription: { data: SubscriptionView | null; settled: boolean }
  onRefreshSubscription: () => Promise<void>
}) {
  const locale = useLocale()
  const t = useT()
  const tu = t.usage
  const pick = usePick()
  const formatDate = useAccountDate()
  const { session, usage, usageError, refresh } = useAccount()
  const [endTrialOpen, setEndTrialOpen] = useState(false)
  const recent = useAccountResource(session?.token || "", loadRecent, undefined, ["credit-transactions", 1])
  // Plan and trial points still valid, told apart (/usage's granted_this_period adds them together, backend #210).
  const grants = useAccountResource(session?.token || "", getRecentGrants, undefined, ["recent-grants"])
  const { revalidate } = recent
  const { revalidate: revalidateGrants } = grants
  // The usage itself is read again on every return by the workspace (WorkspaceShell); the records after a longer absence.
  usePageReturn(useCallback(() => void Promise.all([revalidate(), revalidateGrants()]), [revalidate, revalidateGrants]))
  // The account's usage is shared by every page and read once per sign-in: opening this page reads it
  // again, so it never stays on what an earlier page saw (C7). What was shown stays until the new one comes.
  useEffect(() => {
    void refresh()
  }, [refresh])

  if (!usage && usageError) return <ApiErrorNotice error={usageError} onRetry={() => void refresh()} />
  if (!usage) return <p role="status" className="text-sm text-muted-foreground">{t.account.gate.loading}</p>
  const rows = (recent.data?.items ?? []).slice(0, 10)
  const { credits } = usage
  const trialing = Boolean(usage.trialing)
  const periodic = hasPlanPeriod(usage)
  const used = usedThisPeriod(credits)
  // During a trial, users spend their existing/sign-up balance (trial_credits is 0); a plan's bar is a whole period's.
  const scale = trialing ? Math.max(credits.balance + used, credits.granted_this_period ?? 0) : Math.max(credits.balance, credits.monthly)
  const periodEnd = usage.period_end ? formatDate(usage.period_end) : ""
  // Said once the subscription and the grants are read (a failure reads as unknown, never as "none").
  const settled = subscription.settled && Boolean(grants.data || grants.error)
  const status = settled ? planPointsStatus(usage, subscription.data, grants.data) : null
  const leftHint = !status ? undefined
    : status.kind === "trial" ? tu.leftHintTrial(status.monthly)
      : status.kind === "payment_due" ? tu.leftHintPaymentDue
        : status.kind === "awaiting" ? (status.sure ? tu.leftHintUnpaid(status.monthly) : tu.leftHintUnpaidUnsure)
          : status.kind === "lifetime" ? tu.leftHintLifetime(status.monthly, formatDate(status.end))
          // No subscription read: an administrator's plan, unless reading it failed.
          : status.kind === "granted" ? (subscription.data ? tu.leftHintGranted(status.monthly, formatDate(status.end)) : tu.leftHint(status.monthly, formatDate(status.end)))
            : status.kind === "period" ? tu.leftHint(status.monthly, formatDate(status.end))
              : status.kind === "kept" ? tu.leftHintKept(status.source, status.expiry ? formatDate(status.expiry) : "")
                : tu.leftHintFree
  // Without a plan the period is the calendar month, which "this month" already says.
  const range = periodic && usage.period_start && usage.period_end ? tu.periodRange(formatDate(usage.period_start), periodEnd) : undefined
  const canEndTrial = canEndTrialNow({
    authenticated: Boolean(session?.token),
    trialing: usage.trialing,
    subscription: subscription.data ?? undefined,
  })

  return (
    <>
      {status?.kind === "payment_due" && (
        <div role="status" className="mb-4 flex flex-col gap-2 rounded-xl bg-paper-2 px-4 py-3 text-sm ring-1 ring-rule sm:flex-row sm:items-center sm:justify-between">
          <p className="text-body">{tu.paymentDue}</p>
          <Link href="/billing" className={cn(buttonStyles.primary, "h-9 shrink-0")}>{tu.payNow}</Link>
        </div>
      )}
      {canEndTrial && status?.kind !== "payment_due" && (
        <div role="status" className="mb-4 flex flex-col gap-3 rounded-xl bg-paper-2 px-4 py-3 text-sm ring-1 ring-rule sm:flex-row sm:items-center sm:justify-between">
          <p className="text-body">{t.billing.endTrial.usageTrialBanner(credits.monthly)}</p>
          <button
            type="button"
            onClick={() => setEndTrialOpen(true)}
            className={cn(buttonStyles.primary, "h-9 shrink-0")}
          >
            {t.billing.endTrial.triggerForCredits}
          </button>
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Meter label={tu.left} value={credits.balance.toLocaleString("en-US")} used={credits.balance} max={scale} hint={leftHint} />
        {/* With a plan (or a trial) points are counted by billing period; without one /usage's period is the calendar month. */}
        <Meter label={periodic ? tu.usedThisPeriod : tu.usedThisMonth} value={used.toLocaleString("en-US")} used={used} max={trialing ? scale : credits.monthly} hint={range} />
        {/* The monitors page's count and limit (backend, task #55: the same source), in its words. X posts are not shown until plans say what they are (item 9). */}
        <Meter label={tu.monitors} value={t.reportMonitors.usage(usage.monitors.used, usage.monitors.limit)} used={usage.monitors.used} max={usage.monitors.limit} />
        {usage.api_keys.limit > 0 && (
          <Meter label={tu.apiKeys} value={tu.used(usage.api_keys.used, usage.api_keys.limit)} used={usage.api_keys.used} max={usage.api_keys.limit} />
        )}
      </div>

      <section className="mt-8">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-foreground">{tu.recent}</h2>
          <Link href="/credits" className="text-xs font-medium text-primary hover:text-primary-hover">{tu.allHistory} →</Link>
        </div>
        <ApiErrorNotice error={recent.error} onRetry={() => void recent.refresh()} />
        {!recent.error && (
          <ul className={cn(cardStyles, "divide-y divide-border text-sm")}>
            {rows.map((item) => {
              const description = creditNote(item, locale)
              return (
                <li key={item.id} className="flex items-center justify-between gap-4 px-4 py-3">
                  <span className="min-w-0">
                    <span className="block truncate text-foreground">{pick(creditSource(item))}</span>
                    <span className="block truncate text-xs text-muted-foreground">{formatDate(item.created_at)}{description ? ` · ${description}` : ""}</span>
                  </span>
                  <span className={cn("shrink-0 font-semibold tabular-nums", item.amount > 0 ? "text-success" : "text-foreground")}>{signedCredits(item.amount)}</span>
                </li>
              )
            })}
            {rows.length === 0 && (
              <li className="px-4 py-6 text-center text-muted-foreground">{recent.loading ? t.account.credits.loading : t.account.credits.empty}</li>
            )}
          </ul>
        )}
      </section>
      <EndTrialDialog
        open={endTrialOpen}
        onOpenChange={setEndTrialOpen}
        onRefreshed={async () => {
          await Promise.all([revalidate(), revalidateGrants(), onRefreshSubscription()])
        }}
      />
    </>
  )
}

/** The demo usage page for signed-out demo visits (NEXT_PUBLIC_DEMO_MODE). */
function DemoUsage() {
  const locale = useLocale()
  const t = useT()
  const tu = t.usage
  const { plan } = usePlan()
  // The same starting points as the sidebar: the signup bonus without a plan (components/monitors/use-plan.ts).
  const { monthly } = usePoints()
  const dateFormat = new Intl.DateTimeFormat(locale === "zh" ? "zh-CN" : "en-US", { month: "short", day: "numeric" })

  return (
    <>
      <div className="flex flex-col gap-3 sm:flex-row">
        <Meter label={tu.points} value={tu.used(DEMO_POINTS_USED[plan], monthly)} used={DEMO_POINTS_USED[plan]} max={monthly} />
      </div>

      <section className="mt-8">
        <h2 className="mb-3 text-sm font-semibold text-foreground">{tu.history}</h2>
        <div className={cn(cardStyles, "overflow-x-auto")}>
          <table className="w-full min-w-[480px] text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-muted-foreground">
                <th className="px-4 py-2.5 font-medium">{tu.date}</th>
                <th className="px-2 py-2.5 font-medium">{tu.task}</th>
                <th className="px-2 py-2.5 font-medium">{tu.query}</th>
                <th className="px-4 py-2.5 text-right font-medium">{tu.cost}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {demoPointHistory(plan).map((charge, i) => (
                <tr key={i}>
                  <td className="px-4 py-2.5 tabular-nums text-muted-foreground">{dateFormat.format(new Date(`${charge.date}T12:00:00Z`))}</td>
                  <td className="px-2 py-2.5 text-body">{charge.task === "followUp" ? tu.followUp : t.reports.kinds[charge.task].short}</td>
                  <td className="px-2 py-2.5 text-foreground">{charge.query}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums text-foreground">−{charge.points}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <p className="mt-8 text-xs text-muted-foreground">{t.common.demoNote}</p>
    </>
  )
}

/** Where the AI points went and how many monitors are in use, so the point system stays trustworthy. */
export default function UsagePage() {
  const t = useT()
  const tu = t.usage
  const { ready, isAuthenticated, session, usageFresh } = useAccount()
  const { name: plan } = usePlan()
  const [showPricing, setShowPricing] = useState(false)
  // The subscription says what /usage cannot: a payment due (/usage then says free) or none at all (an administrator's plan).
  // Kept uncached (fresh per visit) so Stripe/payment state is never stale.
  const subscription = useAccountResource(session?.token || "", getSubscription)
  const subscriptionView = { data: subscription.data, settled: Boolean(subscription.data || subscription.error) }
  const paymentDue = ["past_due", "unpaid", "incomplete", "payment_failed"].includes((subscription.data?.status || "").toLowerCase())
  const billingActionReady = DEMO_MODE || !isAuthenticated || (usageFresh && subscriptionView.settled)

  return (
    <div className="radar-theme min-h-screen bg-radar-bg text-radar-text">

      <main className="mx-auto max-w-3xl px-4 pb-24 pt-10 sm:px-6">
        <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-3xl font-semibold tracking-tight text-foreground">{tu.title}</h1>
            <p className="mt-2 text-sm text-muted-foreground">{tu.intro}</p>
          </div>
          {/* Signed out there is no plan to show (task #55, item 16). */}
          {(DEMO_MODE || isAuthenticated) && <div className="flex items-center gap-3">
            <span className="whitespace-nowrap text-sm text-body">
              {tu.planLabel}<strong className="text-foreground">{tu.planNames[plan]}</strong>
            </span>
            {/* A payment due is settled in Plan & billing, not by buying a plan again. */}
            {billingActionReady && (
              paymentDue ? (
                <Link href="/billing" className={cn(buttonStyles.primary, "h-9")}>{tu.payNow}</Link>
              ) : !isTopPlan(plan) && (
                <button onClick={() => setShowPricing(true)} className={cn(buttonStyles.primary, "h-9")}>
                  {t.common.upgrade}
                </button>
              )
            )}
          </div>}
        </header>

        <div className="mt-6">
          {ready && !isAuthenticated && DEMO_MODE ? <DemoUsage /> : <AccountGate text={tu.gate}><AccountUsage subscription={subscriptionView} onRefreshSubscription={subscription.revalidate} /></AccountGate>}
        </div>
      </main>

      <PricingModal open={showPricing} onOpenChange={setShowPricing} feature={tu.points} />
    </div>
  )
}
