"use client"

import Link from "next/link"
import { useState } from "react"
import { AccountGate, AccountPage, ApiErrorNotice, Card, usePlanName, useAccountDate } from "@/components/account/ui"
import { usePick, useT } from "@/components/i18n/locale-provider"
import { buttonStyles } from "@/components/radar/ui"
import { usePageReturn } from "@/components/use-page-return"
import { useAccount } from "@/hooks/use-account"
import { useAccountResource } from "@/hooks/use-account-resource"
import { getMembership } from "@/lib/api"
import { subscriptionStatusText } from "@/lib/billing-presentation"
import { subscribedPlan, subscriptionDate } from "@/lib/billing-state"
import { cn } from "@/lib/utils"

/** Who is signed in and on which plan (GET /account/membership), and sign-out. */
export default function AccountProfilePage() {
  const dict = useT()
  const t = dict.account.profile
  const tb = dict.billing
  const pick = usePick()
  const planName = usePlanName()
  const formatDate = useAccountDate()
  const { session, user, signOut } = useAccount()
  const membership = useAccountResource(session?.token || "", getMembership, undefined, ["membership"])
  usePageReturn(membership.revalidate)
  const [signingOut, setSigningOut] = useState(false)
  // #94: the plan and its state come from the account's subscription (GET /account/membership `subscription`).
  const subscription = membership.data?.subscription ?? null
  const shownPlan = subscription?.entitled_plan || membership.data?.plan
  const paid = Boolean(shownPlan && shownPlan !== "free")
  const tag = subscription ? subscriptionStatusText(subscription.state) : null
  const date = subscriptionDate(subscription)
  // A plan we granted without a subscription (an administrator's) still says until when.
  const granted = paid && (!subscription || subscription.state === "free") && membership.data?.valid_until ? t.until(formatDate(membership.data.valid_until)) : ""
  const line = !subscription ? granted
    : subscription.state === "free" ? granted
    : subscription.state === "past_due" ? tb.portal.overdueStatus(planName(subscribedPlan(subscription)))
      : !date ? ""
        : subscription.state === "trialing" ? tb.state.trialing(formatDate(date))
          : subscription.state === "trial_canceled" ? tb.state.trialCanceled(formatDate(date))
            : subscription.state === "active" ? tb.state.active(formatDate(date))
              : subscription.state === "active_canceled" ? tb.state.activeCanceled(formatDate(date))
                : ""

  return (
    <AccountPage title={t.title} intro={t.intro}>
      <AccountGate page="account">
        <Card>
          <dl className="divide-y divide-border text-sm">
            <div className="pb-4">
              <dt className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t.email}</dt>
              <dd className="mt-1 text-base font-medium text-foreground">{user?.email}</dd>
              <dd className="mt-0.5 text-xs text-muted-foreground">{t.emailNote}</dd>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 py-4">
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t.membership}</dt>
                <dd className="mt-1 flex flex-wrap items-center gap-2" aria-live="polite" data-state={subscription?.state}>
                  <span className={cn("rounded-full px-2.5 py-0.5 text-sm font-semibold", paid ? "bg-pear text-ink" : "bg-paper-2 text-foreground ring-1 ring-rule")}>
                    {membership.loading && !membership.data ? t.loading : planName(shownPlan)}
                  </span>
                  {tag && <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", subscription?.state === "past_due" ? "bg-danger-soft text-destructive" : "bg-paper-3 text-body")}>{pick(tag)}</span>}
                </dd>
                {line && <dd className={cn("mt-1 text-xs", subscription?.state === "past_due" ? "font-medium text-destructive" : "text-muted-foreground")}>{line}</dd>}
              </div>
              <Link href="/billing" className={cn(buttonStyles.secondary, "h-9")}>{t.managePlan}</Link>
            </div>
          </dl>
          <ApiErrorNotice error={membership.error} onRetry={() => void membership.refresh()} />
          <div className="border-t border-border pt-4">
            <button
              type="button"
              disabled={signingOut}
              onClick={async () => {
                setSigningOut(true)
                try {
                  await signOut()
                } finally {
                  setSigningOut(false)
                }
              }}
              className={cn(buttonStyles.ghost, "h-9 text-destructive")}
            >
              {signingOut ? t.signingOut : t.signOut}
            </button>
          </div>
        </Card>
      </AccountGate>
    </AccountPage>
  )
}
