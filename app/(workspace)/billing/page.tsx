"use client"

// The template's /billing page (app/(default)/(private)/(customer)/billing)
// in NichePop's style: the plan and points, renewal, plan changes, the
// return from Stripe Checkout and the payment history. Behaviour stays the
// template's; only the presentation is NichePop's.

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useLocale, usePick, useT } from "@/components/i18n/locale-provider"
import { buttonStyles, cardStyles } from "@/components/radar/ui"
import { AccountGate, AccountPage, ApiErrorNotice, Notice, useAccountDate, usePlanName } from "@/components/account/ui"
import { BillingFailure } from "@/components/account/billing-failure"
import { BillingHistory } from "@/components/account/billing-history"
import { EndTrialDialog } from "@/components/account/end-trial-dialog"
import { PaymentPortalButton } from "@/components/account/payment-portal"
import { SubscriptionChangeDialog } from "@/components/account/subscription-change-dialog"
import { usePageReturn } from "@/components/use-page-return"
import { useAccount } from "@/hooks/use-account"
import { useAccountResource } from "@/hooks/use-account-resource"
import {
  ApiError,
  cancelScheduledChange,
  cancelSubscription,
  getCapabilities,
  getMembership,
  getSubscription,
  reactivateSubscription,
  type CapabilitiesView,
  type SubscriptionView,
} from "@/lib/api"
import { readSession } from "@/lib/auth"
import { billingPrimaryAction, billingPrimaryText, billingText, subscriptionStatusText, type BillingRequestFailure } from "@/lib/billing-presentation"
import { CHECKOUT_REFRESH_DELAYS_MS, checkoutReturnStatus, hasOngoingRecurringSubscription, stripeInvoiceURL } from "@/lib/billing-state"
import { PORTAL_RETURN_PARAM, cardExpired, hasBillingCustomer, isPortalReturn, overdueStep, paymentAttention, paymentDuePlan, takePortalOpened } from "@/lib/billing-portal"
import { readBillingIntent, type BillingIntent } from "@/lib/billing-intent"
import { isBillingIntentAvailable } from "@/lib/billing-selection"
import { appEnv } from "@/lib/env"
import { isComingSoonPlan } from "@/lib/plans"
import { localizedHref } from "@/lib/i18n"
import { getRecentGrants, planPointsStatus } from "@/lib/account"
import { getCreditBalance } from "@/lib/operations-api"
import { pricingPurchaseHref } from "@/lib/pricing-checkout"
import {
  describeRequestFailure,
  idleResource,
  loadingResource,
  reconcileResourceRefresh,
  settleResource,
  startResourceRefresh,
  type RequestFailure,
  type ResourceState,
} from "@/lib/request-state"
import { beginRequestGeneration, invalidateRequestGeneration, isCurrentRequestGeneration } from "@/lib/request-generation"
import { cancelRenewalForSubscription, subscriptionRenewalAction } from "@/lib/subscription-management"
import { canEndTrialNow } from "@/lib/end-trial"
import { cn } from "@/lib/utils"

type FeedbackTarget = "current" | "plans"

const defaultPlan = ["starter", "lifetime"].includes(appEnv.defaultPlan) ? appEnv.defaultPlan : "starter"
const defaultInterval = appEnv.defaultInterval === "yearly" ? "yearly" : "monthly"

// NICHEPOP: copy says points (点数), not credits; billingText.canceledRenewal is
// replaced by t.canceledRenewal for that reason.
// BillingFailure shows billingFailureText's wording for the kind, never these.
const signedOutFailure: RequestFailure = { kind: "auth", title: "", message: "", retryable: false }
const disabledFailure: RequestFailure = { kind: "configuration", title: "", message: "", retryable: false }

const PAYMENT_DUE_STATUSES = ["past_due", "incomplete", "unpaid", "payment_failed", "trialing"]

export default function BillingPage() {
  const t = useT().billing
  const tp = t.portal
  const pick = usePick()
  const locale = useLocale()
  const formatDate = useAccountDate()
  const planName = usePlanName()
  const { session, usage, usageFresh, refresh: refreshAccount } = useAccount()
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false)
  const [feedbackTarget, setFeedbackTarget] = useState<FeedbackTarget>("current")
  const [intentRequest, setIntentRequest] = useState<{ intent: BillingIntent | null } | null>(null)
  const [plansOpen, setPlansOpen] = useState(false)
  const [endTrialOpen, setEndTrialOpen] = useState(false)
  const [historyRevision, setHistoryRevision] = useState(0)
  const [busy, setBusy] = useState<"" | "cancel" | "reactivate">("")
  const [status, setStatus] = useState("")
  const [actionFailure, setActionFailure] = useState<BillingRequestFailure | null>(null)
  const [capabilitiesState, setCapabilitiesState] = useState<ResourceState<CapabilitiesView>>(idleResource())
  const [subscriptionState, setSubscriptionState] = useState<ResourceState<SubscriptionView>>(idleResource())
  const [plan, setPlan] = useState(defaultPlan)
  const [interval, setInterval] = useState(defaultInterval)
  const [checkoutReturn, setCheckoutReturn] = useState<"success" | "cancelled" | null>(null)
  const [checkoutRefreshActive, setCheckoutRefreshActive] = useState(false)
  const [checkoutRefreshComplete, setCheckoutRefreshComplete] = useState(false)
  // Back from Stripe's customer portal (its return URL, or the browser's Back button).
  const [portalReturned, setPortalReturned] = useState(false)
  const [rechecking, setRechecking] = useState(false)
  const capabilitiesGenerationRef = useRef(0)
  const capabilitiesMountedRef = useRef(false)
  const subscriptionGenerationRef = useRef(0)
  const actionGenerationRef = useRef(0)
  const checkoutRefreshGenerationRef = useRef(0)
  const checkoutRefreshTimerRef = useRef<number | null>(null)
  const cancelTriggerRef = useRef<HTMLButtonElement | null>(null)
  const subscription = subscriptionState.data
  const billingCapability = capabilitiesState.data?.billing
  const subscriptionOffers = useMemo(
    () => (billingCapability?.offers.subscriptions || []).filter((offer) => !isComingSoonPlan(offer.plan)),
    [billingCapability],
  )
  const availablePlans = useMemo(() => subscriptionOffers.map((offer) => offer.plan), [subscriptionOffers])
  const selectedOffer = subscriptionOffers.find((offer) => offer.plan === plan)
  const availableIntervals = useMemo(() => selectedOffer?.intervals || [], [selectedOffer])
  const ongoingRecurringSubscription = hasOngoingRecurringSubscription(subscription)
  const renewalAction = subscriptionRenewalAction(subscription)
  const cancellationPending = renewalAction === "renew"
  const selectedLifetime = plan === "lifetime"
  const billingReady = capabilitiesState.status === "ready" && capabilitiesState.data.billing.enabled
  const intentUnavailable = intentRequest !== null && (
    !intentRequest.intent || (capabilitiesState.status === "ready" && !isBillingIntentAvailable(intentRequest.intent, billingCapability))
  )
  const billingDisabled = (capabilitiesState.status === "ready" && !capabilitiesState.data.billing.enabled)
    || (subscriptionState.status === "error" && (subscriptionState.failure.kind === "disabled" || subscriptionState.failure.kind === "configuration"))
  const baseActionDisabled = !session || !billingReady || billingDisabled || busy !== ""
  const billingCapabilityFailure: RequestFailure | null = capabilitiesState.status === "error"
    ? capabilitiesState.failure
    : capabilitiesState.status === "ready" && !capabilitiesState.data.billing.enabled ? disabledFailure : null
  const sessionToken = session?.token || ""
  const membership = useAccountResource(sessionToken, getMembership, undefined, ["membership"])
  const credits = useAccountResource(sessionToken, getCreditBalance, undefined, ["credit-balance"])
  // Plan and trial points still valid: /usage adds them together, so they are told apart from the grants (backend #210).
  const grants = useAccountResource(sessionToken, getRecentGrants, undefined, ["recent-grants"])
  const refreshMembership = membership.refresh
  const refreshCredits = credits.refresh
  const revalidateMembership = membership.revalidate
  const revalidateCredits = credits.revalidate
  const revalidateGrants = grants.revalidate
  // Payment/plan action buttons must wait for live membership & subscription responses, never cached values.
  const upgradeAction = billingPrimaryAction(membership.fresh ? membership.data?.plan : undefined, subscription)
  const hasLifetime = upgradeAction === "lifetime"
  const upgradeLoading = !membership.fresh || membership.loading || upgradeAction === "loading" || (!subscription && subscriptionState.status !== "error")
  const pricingHref = localizedHref("/pricing", locale)
  const numberFormat = new Intl.NumberFormat(locale === "zh" ? "zh-CN" : "en-US")
  const intervalName = (value?: string) => (value ? t.intervals[value] ?? value : "—")

  const loadSubscriptionState = useCallback(async (token: string, background = false) => {
    if (readSession()?.token !== token) return
    const generation = beginRequestGeneration(subscriptionGenerationRef)
    setSubscriptionState((current) => startResourceRefresh(current, background))
    const nextState = await settleResource(getSubscription(token), "Subscription billing")
    if (readSession()?.token === token && isCurrentRequestGeneration(subscriptionGenerationRef, generation)) {
      setSubscriptionState((current) => reconcileResourceRefresh(current, nextState, background))
    }
  }, [])

  const loadBillingState = useCallback(async (token: string, background = false) => {
    await Promise.all([
      loadSubscriptionState(token, background),
      background ? revalidateMembership() : refreshMembership(),
      background ? revalidateCredits() : refreshCredits(),
      revalidateGrants(),
    ])
    if (readSession()?.token === token) {
      setHistoryRevision((value) => value + 1)
      // NICHEPOP: the sidebar's plan and credits follow billing changes.
      void refreshAccount()
    }
  }, [loadSubscriptionState, refreshMembership, refreshCredits, revalidateMembership, revalidateCredits, revalidateGrants, refreshAccount])

  const updateOnReturn = useCallback(() => {
    if (sessionToken && billingReady) void loadBillingState(sessionToken, true)
    else {
      void revalidateMembership()
      void revalidateCredits()
      void revalidateGrants()
      setHistoryRevision((value) => value + 1)
    }
  }, [revalidateMembership, revalidateCredits, revalidateGrants, sessionToken, billingReady, loadBillingState])
  usePageReturn(updateOnReturn)
  // Back from Stripe's portal may restore this page from the browser's cache: read billing again (the card may have changed).
  useEffect(() => {
    const restored = (event: PageTransitionEvent) => {
      if (!event.persisted) return
      if (takePortalOpened(window.sessionStorage)) setPortalReturned(true)
      updateOnReturn()
    }
    window.addEventListener("pageshow", restored)
    return () => window.removeEventListener("pageshow", restored)
  }, [updateOnReturn])

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (["product", "plan", "interval"].some((key) => params.has(key))) {
      const parsed = readBillingIntent(window.location.search)
      const intent = parsed?.product === "subscription" && isComingSoonPlan(parsed.plan) ? null : parsed
      setIntentRequest({ intent })
      setPlansOpen(intent?.product === "subscription")
      if (intent?.product === "subscription") {
        setPlan(intent.plan)
        setInterval(intent.interval)
      } else if (intent?.product === "lifetime") {
        setPlan("lifetime")
      }
    }
    if (isPortalReturn(window.location.search)) {
      takePortalOpened(window.sessionStorage)
      setPortalReturned(true)
      const url = new URL(window.location.href)
      url.searchParams.delete(PORTAL_RETURN_PARAM)
      window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`)
    }
    const returnStatus = checkoutReturnStatus(window.location.search)
    setCheckoutReturn(returnStatus)
    if (returnStatus) {
      const url = new URL(window.location.href)
      url.searchParams.delete("checkout")
      window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`)
    }
    return () => {
      invalidateRequestGeneration(checkoutRefreshGenerationRef)
      if (checkoutRefreshTimerRef.current !== null) {
        window.clearTimeout(checkoutRefreshTimerRef.current)
        checkoutRefreshTimerRef.current = null
      }
    }
  }, [])

  useEffect(() => {
    if (["#plans", "#subscription-checkout"].includes(window.location.hash) && !readBillingIntent(window.location.search)) {
      window.location.replace(pricingHref)
    }
  }, [pricingHref])

  useEffect(() => {
    capabilitiesMountedRef.current = true
    void loadCapabilitiesState()
    return () => {
      capabilitiesMountedRef.current = false
      invalidateRequestGeneration(capabilitiesGenerationRef)
    }
  }, [])

  useEffect(() => {
    invalidateRequestGeneration(actionGenerationRef)
    setBusy("")
    setStatus("")
    setActionFailure(null)
    setCancelConfirmOpen(false)
    setEndTrialOpen(false)
    if (!sessionToken || capabilitiesState.status !== "ready" || !capabilitiesState.data.billing.enabled) {
      invalidateRequestGeneration(subscriptionGenerationRef)
      setSubscriptionState(idleResource())
      return
    }
    void loadSubscriptionState(sessionToken)
    return () => {
      invalidateRequestGeneration(subscriptionGenerationRef)
      invalidateRequestGeneration(actionGenerationRef)
    }
  }, [sessionToken, capabilitiesState, loadSubscriptionState])

  useEffect(() => {
    const intent = intentRequest?.intent
    if (!intent || (intent.product === "subscription" && subscriptionState.status !== "ready")) return
    if (intent.product !== "subscription" || !ongoingRecurringSubscription) {
      window.location.replace(pricingPurchaseHref(intent, locale))
    }
  }, [intentRequest, subscriptionState.status, ongoingRecurringSubscription, locale])

  useEffect(() => {
    invalidateRequestGeneration(checkoutRefreshGenerationRef)
    if (checkoutRefreshTimerRef.current !== null) {
      window.clearTimeout(checkoutRefreshTimerRef.current)
      checkoutRefreshTimerRef.current = null
    }
    setCheckoutRefreshActive(false)
    setCheckoutRefreshComplete(false)
    if (checkoutReturn !== "success" || !sessionToken || !billingReady) return

    const generation = beginRequestGeneration(checkoutRefreshGenerationRef)
    let nextAttempt = 0
    const stale = () => readSession()?.token !== sessionToken || !isCurrentRequestGeneration(checkoutRefreshGenerationRef, generation)
    const scheduleRefresh = () => {
      const delay = CHECKOUT_REFRESH_DELAYS_MS[nextAttempt]
      checkoutRefreshTimerRef.current = window.setTimeout(async () => {
        checkoutRefreshTimerRef.current = null
        if (stale()) return
        setCheckoutRefreshActive(true)
        await loadBillingState(sessionToken, true)
        if (stale()) return
        nextAttempt += 1
        if (nextAttempt < CHECKOUT_REFRESH_DELAYS_MS.length) {
          scheduleRefresh()
          return
        }
        setCheckoutRefreshActive(false)
        setCheckoutRefreshComplete(true)
      }, delay)
    }
    scheduleRefresh()
    return () => {
      invalidateRequestGeneration(checkoutRefreshGenerationRef)
      if (checkoutRefreshTimerRef.current !== null) {
        window.clearTimeout(checkoutRefreshTimerRef.current)
        checkoutRefreshTimerRef.current = null
      }
    }
  }, [billingReady, checkoutReturn, loadBillingState, sessionToken])

  useEffect(() => {
    if (intentRequest !== null || capabilitiesState.status !== "ready" || !capabilitiesState.data.billing.enabled) return
    if (availablePlans.length > 0 && !availablePlans.includes(plan)) setPlan(availablePlans[0])
  }, [availablePlans, capabilitiesState, plan, intentRequest])

  useEffect(() => {
    if (intentRequest !== null || selectedLifetime || availableIntervals.length === 0 || availableIntervals.includes(interval)) return
    setInterval(availableIntervals[0])
  }, [availableIntervals, interval, selectedLifetime, intentRequest])

  async function loadCapabilitiesState() {
    if (!capabilitiesMountedRef.current) return
    const generation = beginRequestGeneration(capabilitiesGenerationRef)
    setCapabilitiesState((current) => loadingResource(current.data))
    const nextState = await settleResource(getCapabilities(), "API capabilities")
    if (capabilitiesMountedRef.current && isCurrentRequestGeneration(capabilitiesGenerationRef, generation)) {
      setCapabilitiesState(nextState)
    }
  }

  function handleActionError(error: unknown, capability: string) {
    if (error instanceof ApiError && error.reason === "subscription_change_pending") {
      setActionFailure({ kind: "unknown", title: "", message: "", reason: "subscription_change_pending", retryable: true })
      return
    }
    setActionFailure(describeRequestFailure(error, capability))
  }

  function canCommitAction(token: string, generation: number): boolean {
    return readSession()?.token === token && isCurrentRequestGeneration(actionGenerationRef, generation)
  }

  async function handleCancel() {
    setFeedbackTarget("current")
    if (!session) {
      setActionFailure(signedOutFailure)
      return
    }
    const requestToken = session.token
    const actionGeneration = beginRequestGeneration(actionGenerationRef)
    setBusy("cancel")
    setActionFailure(null)
    setStatus("")
    try {
      const result = await cancelRenewalForSubscription({
        load: () => getSubscription(requestToken),
        removeSchedule: () => cancelScheduledChange(requestToken),
        cancel: () => cancelSubscription(requestToken, "end_of_period"),
        current: () => canCommitAction(requestToken, actionGeneration),
      })
      if (!result || !canCommitAction(requestToken, actionGeneration)) return
      if (result.state === "blocked") {
        setActionFailure({ kind: "unknown", title: "", message: "", reason: "subscription_change_pending", retryable: true })
        await loadBillingState(requestToken, true)
        return
      }
      setStatus(result.state === "unconfirmed"
        ? t.cancelUnconfirmed
        : result.state === "ended"
          ? t.ended
          : result.subscription.current_period_end
            ? t.canceledUntil(formatDate(result.subscription.current_period_end))
            : t.canceledNoDate)
      setCancelConfirmOpen(false)
      await loadBillingState(requestToken, true)
    } catch (err) {
      if (canCommitAction(requestToken, actionGeneration)) {
        handleActionError(err, "Subscription cancellation")
        await loadBillingState(requestToken, true)
      }
    } finally {
      if (canCommitAction(requestToken, actionGeneration)) setBusy("")
    }
  }

  async function handleReactivate() {
    setFeedbackTarget("current")
    if (!session) {
      setActionFailure(signedOutFailure)
      return
    }
    const requestToken = session.token
    const actionGeneration = beginRequestGeneration(actionGenerationRef)
    setBusy("reactivate")
    setActionFailure(null)
    setStatus("")
    try {
      await reactivateSubscription(requestToken)
      if (!canCommitAction(requestToken, actionGeneration)) return
      setStatus(t.renewed)
      await loadBillingState(requestToken, true)
    } catch (err) {
      if (canCommitAction(requestToken, actionGeneration)) handleActionError(err, "Subscription reactivation")
    } finally {
      if (canCommitAction(requestToken, actionGeneration)) setBusy("")
    }
  }

  function actionFeedback(target: FeedbackTarget) {
    if (feedbackTarget !== target || (!status && !actionFailure)) return null
    return (
      <div className="space-y-2">
        {status && <Notice tone="success">{status}</Notice>}
        {actionFailure && <BillingFailure failure={actionFailure} onRetry={() => (session ? void loadBillingState(session.token, true) : undefined)} />}
      </div>
    )
  }

  function primaryPlanControl() {
    if (hasLifetime) return <button type="button" className={buttonStyles.secondary} disabled>{pick(billingText.lifetime)}</button>
    // NICHEPOP: with billing off the subscription never loads, so say so instead of loading forever.
    if (subscriptionState.status === "error" || billingDisabled) return <button type="button" className={buttonStyles.secondary} disabled>{t.planUnavailable}</button>
    if (upgradeLoading) return <button type="button" className={buttonStyles.primary} disabled>{pick(billingText.loading)}</button>
    const label = pick(billingPrimaryText(upgradeAction))
    // While a payment is due or a trial can convert now, that action is primary rather than changing plans.
    const style = attention || canEndTrial ? buttonStyles.secondary : buttonStyles.primary
    if (baseActionDisabled) return <button type="button" className={style} disabled>{label}</button>
    return <Link className={style} href={pricingHref}>{label}</Link>
  }

  // /usage's trialing (backend #205) stays true for a trial set to cancel, whose status reads canceling.
  const trialing = Boolean(usage?.trialing) || subscription?.status === "trialing"
  const canEndTrial = !hasLifetime && canEndTrialNow({
    authenticated: Boolean(sessionToken) && billingReady && !billingDisabled,
    subscription: subscriptionState.status === "ready" ? subscription : null,
  })
  const periodLabel = subscription && (cancellationPending
    ? t.accessUntil
    : trialing ? t.trialEnds
      : subscription.pending_payment || PAYMENT_DUE_STATUSES.includes(subscription.status) ? t.periodEnds : t.nextRenewal)
  // When plan points come and go (backend #210): by paid invoice, until the end of the period it paid for.
  // Not while the subscription is still loading: without it the line would read as a plan with no subscription.
  // Nor when it failed to load: a null subscription must mean "none" (an administrator's or lifetime plan), not "unknown".
  const subscriptionSettled = subscriptionState.status === "ready" || billingDisabled
  // Nor while the grants are loading; when they fail, the line says only what is certain.
  const grantsSettled = Boolean((grants.fresh && grants.data) || grants.error)
  const points = subscriptionSettled && grantsSettled && membership.fresh && usageFresh ? planPointsStatus(usage, subscription, grants.data, hasLifetime) : null
  const pointsText = !points ? ""
    : points.kind === "trial" ? (points.canceling ? t.points.trialCanceling : t.points.trial(points.monthly))
      : points.kind === "payment_due" ? t.points.paymentDue
        : points.kind === "awaiting" ? (points.sure ? t.points.awaiting(points.monthly) : t.points.awaitingUnsure)
          : points.kind === "granted" ? t.points.granted(points.monthly, formatDate(points.end))
            : points.kind === "lifetime" ? t.points.lifetime(points.monthly, formatDate(points.end))
            : points.kind === "kept" ? t.points.kept(points.source, points.expiry ? formatDate(points.expiry) : "")
              : points.kind === "free" ? ""
                : points.renewal === "yearly" ? t.points.yearly(points.monthly, formatDate(points.end))
                  : points.renewal === "canceling" ? t.points.canceling(formatDate(points.end))
                    : points.renewal === "changing" ? t.points.changing(formatDate(points.end))
                      : t.points.monthly(points.monthly, formatDate(points.end))

  // Stripe's customer portal: only for accounts Stripe knows (not free or administrator-granted plans).
  const portalAvailable = billingReady && !billingDisabled && subscriptionState.status === "ready" && hasBillingCustomer(subscription)
  const attention = subscriptionState.status === "ready" ? paymentAttention(subscription) : null
  // While a renewal is overdue, membership reads free: name the plan subscribed to, not "Free".
  // An administrator-granted plan still applies while the subscription is overdue: then the account is not on the free plan.
  const membershipPlan = membership.data?.active ? membership.data.plan.trim().toLowerCase() : "free"
  const overdueOnFree = attention === "overdue" && (!membershipPlan || membershipPlan === "free")
  const duePlan = overdueOnFree ? paymentDuePlan(subscription) : ""
  const shownPlan = duePlan || membership.data?.plan || subscription?.plan
  // Stripe's hosted invoice page, when the API gives one: the open invoice can be paid there directly.
  const step = overdueStep(attention, portalReturned)
  async function recheck() {
    if (!sessionToken || rechecking) return
    setRechecking(true)
    try {
      await loadBillingState(sessionToken, true)
    } finally {
      setRechecking(false)
    }
  }
  const dueInvoiceURL = attention ? stripeInvoiceURL(subscription?.pending_payment?.invoice_url) : null
  const card = subscription?.payment_method?.last4 ? subscription.payment_method : null

  return (
    <AccountPage title={t.title} intro={t.intro}>
      {billingCapabilityFailure && (
        <BillingFailure failure={billingCapabilityFailure} onRetry={capabilitiesState.status === "error" ? () => void loadCapabilitiesState() : undefined} />
      )}
      {intentUnavailable && (
        <Notice>
          <strong className="block font-semibold text-foreground">{t.intentUnavailableTitle}</strong>
          <p className="mt-1">{t.intentUnavailableText}</p>
          <Link className={cn(buttonStyles.secondary, "mt-2 h-8")} href={pricingHref}>{t.viewPlans}</Link>
        </Notice>
      )}
      {checkoutReturn === "success" ? (
        <Notice>
          {checkoutRefreshActive
            ? pick(billingText.checkoutChecking)
            : checkoutRefreshComplete
              ? pick(billingText.checkoutWaiting)
              : session ? pick(billingText.checkoutChecking) : t.checkoutSignedOut}
        </Notice>
      ) : checkoutReturn === "cancelled" ? (
        <Notice>{pick(billingText.checkoutCanceled)}</Notice>
      ) : null}

      <AccountGate page="billing">
        {attention && (
          <section
            id="payment-attention"
            aria-labelledby="payment-attention-title"
            className={cn("rounded-xl border px-4 py-4 text-sm", attention === "overdue" ? "border-destructive/30 bg-danger-soft" : "border-rule bg-paper-2")}
          >
            <h2 id="payment-attention-title" className="text-base font-semibold text-foreground">
              {step === "pay_remaining" ? tp.remainingTitle : attention === "overdue" ? tp.overdueTitle : tp.pendingTitle}
            </h2>
            {step === "pay_remaining" ? (
              <p className="mt-1 text-body">{tp.remainingText}</p>
            ) : (
              <p className="mt-1 text-body">
                {attention === "pending" ? tp.pendingText : !overdueOnFree ? tp.overdueTextKept : duePlan ? tp.overdueText(planName(duePlan)) : tp.overdueTextNoPlan}
              </p>
            )}
            {step === "steps" && (
              <ol className="mt-2 list-decimal space-y-1 pl-5 text-body">
                {tp.overdueSteps.map((text) => <li key={text}>{text}</li>)}
              </ol>
            )}
            <div className="mt-3 flex flex-wrap items-start gap-2">
              {portalAvailable && (
                <PaymentPortalButton
                  key={sessionToken}
                  token={sessionToken}
                  label={step === "pay_remaining" ? tp.payRemaining : step === "steps" ? tp.updateAndPay : tp.update}
                  tone="primary"
                />
              )}
              {step === "pay_remaining" && (
                <button type="button" className={buttonStyles.ghost} disabled={rechecking} aria-busy={rechecking} onClick={() => void recheck()}>
                  {rechecking ? tp.rechecking : tp.recheck}
                </button>
              )}
              {dueInvoiceURL && (
                <a className={buttonStyles.secondary} href={dueInvoiceURL} target="_blank" rel="noopener noreferrer">
                  {tp.payInvoice} <span aria-hidden="true">↗</span><span className="sr-only"> {tp.newTab}</span>
                </a>
              )}
            </div>
          </section>
        )}
        <section id="subscription-state" className={cn(cardStyles, "space-y-4 p-5")}>
          <h2 className="text-sm font-semibold text-foreground">{t.planAndPoints}</h2>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t.currentPlan}</p>
              <div className="mt-1.5 flex flex-wrap items-center gap-2">
                <strong className="text-2xl font-semibold tracking-tight text-foreground">
                  {membership.data || subscription ? planName(shownPlan) : "—"}
                </strong>
                {subscription && ongoingRecurringSubscription && (
                  <span className="rounded-full bg-paper-3 px-2 py-0.5 text-xs font-medium text-body">{pick(subscriptionStatusText(subscription.status))}</span>
                )}
                {subscription && ongoingRecurringSubscription && trialing && subscription.status !== "trialing" && (
                  <span className="rounded-full bg-paper-3 px-2 py-0.5 text-xs font-medium text-body">{t.trialBadge}</span>
                )}
              </div>
              {overdueOnFree && <p className="mt-1 text-sm font-medium text-destructive">{tp.overdueStatus}</p>}
              {subscription && ongoingRecurringSubscription && (
                <p className="mt-1 text-sm text-muted-foreground">
                  {intervalName(subscription.billing_cycle)} · {periodLabel} {formatDate(subscription.effective_cancel_at || subscription.current_period_end)}
                </p>
              )}
              {hasLifetime && <p className="mt-1 text-sm text-muted-foreground">{t.lifetimeAccess}</p>}
            </div>
            <div className="sm:text-right">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t.remainingPoints}</p>
              <p className="mt-1.5 text-2xl font-semibold tabular-nums text-foreground">{credits.data ? numberFormat.format(credits.data.balance) : "—"}</p>
              <Link href="/credits" className="text-sm font-medium text-primary hover:text-primary-hover">{t.pointHistory} →</Link>
            </div>
          </div>
          {pointsText && <p className="text-sm text-body" data-points-note={points?.kind}>{pointsText}</p>}
          <ApiErrorNotice error={membership.error} />
          <ApiErrorNotice error={credits.error} />
          {subscription?.scheduled_change && (
            <div className="rounded-xl bg-paper-2 px-4 py-3 text-sm ring-1 ring-rule">
              <strong className="font-semibold text-foreground">{t.scheduledTitle}</strong>
              <p className="mt-1 text-body">
                {planName(subscription.scheduled_change.plan)} · {intervalName(subscription.scheduled_change.billing_cycle)} · {formatDate(subscription.scheduled_change.effective_at)}
              </p>
            </div>
          )}
          {subscription && cancellationPending && <p className="text-sm text-muted-foreground">{t.canceledRenewal}</p>}
          <div className="flex flex-wrap gap-2">
            {canEndTrial && (
              <button
                type="button"
                className={buttonStyles.primary}
                disabled={baseActionDisabled}
                onClick={() => {
                  setFeedbackTarget("current")
                  setActionFailure(null)
                  setStatus("")
                  setEndTrialOpen(true)
                }}
              >
                {t.endTrial.trigger}
              </button>
            )}
            {primaryPlanControl()}
            {!hasLifetime && renewalAction === "renew" && (
              <button type="button" className={buttonStyles.secondary} disabled={baseActionDisabled} onClick={() => void handleReactivate()}>
                {busy === "reactivate" ? t.renewing : t.renew}
              </button>
            )}
            {!hasLifetime && renewalAction === "cancel" && (
              <button
                ref={cancelTriggerRef}
                type="button"
                className={buttonStyles.ghost}
                disabled={baseActionDisabled}
                aria-expanded={cancelConfirmOpen}
                aria-controls="cancel-renewal-confirmation"
                onClick={() => setCancelConfirmOpen((value) => !value)}
              >
                {t.cancelSubscription}
              </button>
            )}
          </div>
          {subscription && !hasLifetime && cancelConfirmOpen && ongoingRecurringSubscription && !cancellationPending && (
            <div id="cancel-renewal-confirmation" role="group" aria-labelledby="cancel-renewal-title" className="space-y-2 rounded-xl border border-destructive/30 bg-danger-soft/40 px-4 py-3 text-sm">
              <h3 id="cancel-renewal-title" className="font-semibold text-foreground">{t.cancelConfirmTitle}</h3>
              <p className="text-body">{subscription.current_period_end ? t.cancelConfirmUntil(formatDate(subscription.current_period_end)) : t.cancelConfirmNoDate}</p>
              {subscription.scheduled_change && <p className="text-body">{t.cancelConfirmScheduled}</p>}
              <p className="text-body">{t.cancelConfirmPoints}</p>
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  className={buttonStyles.secondary}
                  disabled={busy !== ""}
                  onClick={() => {
                    setCancelConfirmOpen(false)
                    cancelTriggerRef.current?.focus()
                  }}
                >
                  {t.keepRenewal}
                </button>
                <button type="button" className={cn(buttonStyles.secondary, "text-destructive")} disabled={baseActionDisabled} onClick={() => void handleCancel()}>
                  {busy === "cancel" ? t.canceling : t.confirmCancel}
                </button>
              </div>
            </div>
          )}
          {subscriptionState.status === "error" && (
            <BillingFailure failure={subscriptionState.failure} onRetry={() => (session ? void loadSubscriptionState(session.token) : undefined)} />
          )}
          {actionFeedback("current")}
        </section>

        {plansOpen && ongoingRecurringSubscription && !hasLifetime && subscription && (
          <SubscriptionChangeDialog
            token={sessionToken}
            subscription={subscription}
            offers={subscriptionOffers}
            selection={{ plan, interval }}
            onClose={() => setPlansOpen(false)}
            onChanged={() => loadBillingState(sessionToken, true)}
          />
        )}

        <EndTrialDialog
          open={endTrialOpen}
          onOpenChange={setEndTrialOpen}
          onRefreshed={() => (sessionToken ? loadBillingState(sessionToken, true) : undefined)}
          onSuccess={() => {
            setFeedbackTarget("current")
            setActionFailure(null)
            setStatus(t.endTrial.successToast)
          }}
        />

        {portalAvailable && subscription && (
          <section id="payment-method" className={cn(cardStyles, "space-y-3 p-5")}>
            <h2 className="text-sm font-semibold text-foreground">{tp.title}</h2>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0 text-sm">
                {card ? (
                  <p className="font-medium text-foreground">
                    {tp.card(card.brand && card.brand.toLowerCase() !== "unknown" ? card.brand.charAt(0).toUpperCase() + card.brand.slice(1) : tp.cardFallback, card.last4)}
                    {card.exp_month > 0 && card.exp_year > 0 && <span className="ml-2 font-normal text-muted-foreground">{tp.expires(card.exp_month, card.exp_year)}</span>}
                    {cardExpired(card) && <span className="ml-2 rounded-full bg-danger-soft px-2 py-0.5 text-xs font-medium text-destructive">{tp.expired}</span>}
                  </p>
                ) : (
                  <p className="text-body">{tp.noCard}</p>
                )}
                <p className="mt-1 text-muted-foreground">{tp.text}</p>
              </div>
              <PaymentPortalButton key={sessionToken} token={sessionToken} className="shrink-0" />
            </div>
          </section>
        )}

        {session && (
          <BillingHistory
            key={session.token}
            token={session.token}
            revision={historyRevision}
            invoicesEnabled={billingReady}
            unpaidAction={portalAvailable ? <PaymentPortalButton key={session.token} token={session.token} tone="link" /> : null}
          />
        )}
      </AccountGate>
    </AccountPage>
  )
}
