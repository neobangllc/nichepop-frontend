"use client"

import { useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { QueryClientContext } from "@tanstack/react-query"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"
import { BillingFailure } from "@/components/account/billing-failure"
import { Notice, useAccountDate, usePlanName } from "@/components/account/ui"
import { useLocale, useT } from "@/components/i18n/locale-provider"
import { buttonStyles } from "@/components/radar/ui"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { useAccount } from "@/hooks/use-account"
import {
  endTrialNow,
  previewEndTrial,
  type EndTrialPreview,
  type EndTrialResult,
} from "@/lib/api"
import { readSession } from "@/lib/auth"
import { getUsage } from "@/lib/account"
import { CHECKOUT_REFRESH_DELAYS_MS } from "@/lib/billing-state"
import { ACCOUNT_RESOURCE_ROOT } from "@/lib/data/workspace-cache"
import {
  canEndTrialNow,
  endTrialErrorReason,
  endTrialNextBillingDate,
  executeEndTrial,
  waitForPlanPoints,
  formatEndTrialAmount,
  isValidEndTrialPreview,
  shouldRefreshOnEndTrialError,
  type EndTrialErrorReason,
  type EndTrialOutcome,
} from "@/lib/end-trial"
import { cn } from "@/lib/utils"

type PreviewState =
  | { status: "loading" }
  | { status: "ready"; data: EndTrialPreview }
  | { status: "error"; reason: EndTrialErrorReason }

type EndTrialDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Optional extra refresh (e.g. billing page reloads subscription, membership, credits, history). */
  onRefreshed?: () => void | Promise<void>
  /** Optional callback after successful conversion (`status === "active"`). */
  onSuccess?: (result: EndTrialResult) => void
}

function Rows({ rows }: { rows: { label: string; value: ReactNode }[] }) {
  return (
    <dl className="divide-y divide-border rounded-xl border border-border text-sm">
      {rows.map((row) => (
        <div key={row.label} className="flex items-start justify-between gap-4 px-4 py-2.5">
          <dt className="shrink-0 text-muted-foreground">{row.label}</dt>
          <dd className="text-right text-foreground">{row.value}</dd>
        </div>
      ))}
    </dl>
  )
}

function ErrorNotice({
  reason,
  onClose,
  onRetry,
}: {
  reason: EndTrialErrorReason
  onClose: () => void
  onRetry?: () => void
}) {
  const t = useT().billing.endTrial
  if (reason === "auth") {
    return <BillingFailure failure={{ kind: "auth", title: "", message: "", retryable: false }} />
  }
  const message = t.errors[reason]
  const showBillingLink = reason === "subscription_change_pending"
  const retryable = (reason === "network" || reason === "unavailable") && Boolean(onRetry)
  return (
    <Notice tone="error">
      <p>{message}</p>
      {(showBillingLink || retryable) && (
        <div className="mt-2.5 flex flex-wrap gap-2">
          {showBillingLink && (
            <Link href="/billing" onClick={onClose} className={cn(buttonStyles.secondary, "h-8")}>
              {t.reviewBilling}
            </Link>
          )}
          {retryable && onRetry && (
            <button type="button" onClick={onRetry} className={cn(buttonStyles.secondary, "h-8")}>
              {t.retryPreview}
            </button>
          )}
        </div>
      )}
    </Notice>
  )
}

/** Whether the signed-in reader is offered "Start paid plan now": the account's subscription (GET /usage) says so. */
export function useEndTrialAvailability(): boolean {
  const { session, usage } = useAccount()
  return canEndTrialNow({
    authenticated: Boolean(session?.token),
    subscription: usage?.subscription,
  })
}

/**
 * Shared confirmation modal for ending a free trial immediately and charging the saved payment method.
 * Mounts fresh on each open, loads `/stripe/subscription/end-trial/preview`, and calls
 * `/stripe/subscription/end-trial` on confirmation with duplicate-submit protection and 3DS / failure handling.
 */
export function EndTrialDialog({ open, ...props }: EndTrialDialogProps) {
  if (!open) return null
  return <EndTrialDialogBody {...props} />
}

function EndTrialDialogBody({
  onOpenChange,
  onRefreshed,
  onSuccess,
}: Omit<EndTrialDialogProps, "open">) {
  const billing = useT().billing
  const t = billing.endTrial
  const locale = useLocale()
  const formatDate = useAccountDate()
  const planName = usePlanName()
  const { session, usage, refresh: refreshAccount } = useAccount()
  const queryClient = useContext(QueryClientContext)
  const token = session?.token || ""

  const [preview, setPreview] = useState<PreviewState>(() =>
    token ? { status: "loading" } : { status: "error", reason: "auth" },
  )
  const [reloadCount, setReloadCount] = useState(0)
  const [submitting, setSubmitting] = useState(false)
  const [outcome, setOutcome] = useState<Exclude<EndTrialOutcome, { kind: "active" }> | null>(null)
  const [submitError, setSubmitError] = useState<EndTrialErrorReason | null>(null)

  const generationRef = useRef(0)
  const submittingRef = useRef(false)
  const onRefreshedRef = useRef(onRefreshed)
  const onSuccessRef = useRef(onSuccess)
  const onOpenChangeRef = useRef(onOpenChange)

  useEffect(() => {
    onRefreshedRef.current = onRefreshed
    onSuccessRef.current = onSuccess
    onOpenChangeRef.current = onOpenChange
  }, [onRefreshed, onSuccess, onOpenChange])

  const refreshAll = useCallback(async () => {
    if (queryClient) {
      queryClient.removeQueries({ queryKey: ACCOUNT_RESOURCE_ROOT })
    }
    await Promise.all([
      refreshAccount(),
      Promise.resolve(onRefreshedRef.current?.()),
    ])
  }, [queryClient, refreshAccount])

  useEffect(() => {
    if (!token || readSession()?.token !== token) return
    const controller = new AbortController()
    const counter = generationRef
    const current = ++counter.current
    void previewEndTrial(token, controller.signal).then(
      (data) => {
        if (controller.signal.aborted || counter.current !== current || readSession()?.token !== token) return
        if (!isValidEndTrialPreview(data)) {
          setPreview({ status: "error", reason: "unavailable" })
          return
        }
        setPreview({ status: "ready", data })
      },
      (error: unknown) => {
        if (controller.signal.aborted || counter.current !== current) return
        const reason = endTrialErrorReason(error)
        if (readSession()?.token !== token && reason !== "auth") return
        setPreview({ status: "error", reason })
        if (shouldRefreshOnEndTrialError(reason)) {
          void refreshAll()
        }
      },
    )
    return () => {
      controller.abort()
      counter.current++
    }
  }, [token, reloadCount, refreshAll])

  const moneyLocale = locale === "zh" ? "zh-CN" : "en-US"
  const intervalName = (value?: string) => (value ? billing.intervals[value] ?? value : "")
  const readyPreview = preview.status === "ready" ? preview.data : null
  const formattedAmount = readyPreview ? formatEndTrialAmount(readyPreview.amount_due, readyPreview.currency, moneyLocale) : ""
  const nextBilling = endTrialNextBillingDate(readyPreview)
  const monthlyPoints = usage?.credits.monthly ?? 0

  const close = () => {
    if (!submitting) onOpenChange(false)
  }

  const retryPreview = () => {
    setSubmitError(null)
    setPreview({ status: "loading" })
    setReloadCount((n) => n + 1)
  }

  async function handleConfirm() {
    if (submittingRef.current || !readyPreview || !token || readSession()?.token !== token) return
    const attempt = ++generationRef.current
    submittingRef.current = true
    setSubmitting(true)
    setSubmitError(null)
    try {
      const executed = await executeEndTrial({
        submit: () => endTrialNow(token),
        refresh: refreshAll,
        current: () => generationRef.current === attempt && readSession()?.token === token,
      })
      if (!executed) return
      if (executed.kind === "active") {
        // The plan's points arrive with Stripe's invoice.paid, seconds later: keep reading /usage until they
        // have come, then refresh the page's figures (this runs on after the dialog closes).
        const before = usage
        void waitForPlanPoints({
          load: () => getUsage(token),
          before,
          delays: CHECKOUT_REFRESH_DELAYS_MS,
          current: () => readSession()?.token === token,
        }).then(() => (readSession()?.token === token ? refreshAll() : undefined)).catch(() => undefined)
        toast.success(t.successToast)
        onSuccessRef.current?.(executed.result)
        onOpenChangeRef.current(false)
        return
      }
      if (executed.kind === "error") {
        setSubmitError(executed.reason)
        return
      }
      setOutcome(executed)
    } finally {
      if (generationRef.current === attempt) {
        submittingRef.current = false
        setSubmitting(false)
      }
    }
  }

  const blockedSubmitError =
    submitError === "subscription_not_trialing" ||
    submitError === "subscription_change_pending" ||
    submitError === "auth"
  const canConfirm = !outcome && Boolean(readyPreview) && !submitting && !blockedSubmitError
  const previewRows: { label: string; value: ReactNode }[] = [
    ...(nextBilling ? [{ label: t.nextBilling, value: formatDate(nextBilling) }] : []),
    { label: t.creditsLabel, value: t.creditsNote(monthlyPoints) },
  ]

  return (
    <Dialog open onOpenChange={(next) => { if (!next) close() }}>
      <DialogContent
        showCloseButton={!submitting}
        className="radar-theme max-h-[90vh] overflow-y-auto rounded-2xl border-rule bg-raised sm:max-w-md"
        onEscapeKeyDown={(event) => { if (submitting) event.preventDefault() }}
        onInteractOutside={(event) => { if (submitting) event.preventDefault() }}
      >
        <DialogTitle className="pr-6 text-lg font-semibold text-foreground">{t.title}</DialogTitle>
        <DialogDescription className="text-sm text-muted-foreground">{t.description}</DialogDescription>

        {outcome ? (
          <div className="space-y-3">
            <Notice tone={outcome.kind === "requires_action" ? "info" : "error"}>
              <strong className="block font-semibold text-foreground">
                {outcome.kind === "requires_action" ? t.requiresActionTitle : t.paymentFailedTitle}
              </strong>
              <p className="mt-1 text-body">
                {outcome.kind === "requires_action" ? t.requiresActionBody : t.paymentFailedBody}
              </p>
            </Notice>
            <div className="flex flex-wrap gap-2">
              {outcome.invoiceUrl ? (
                <a
                  href={outcome.invoiceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={buttonStyles.primary}
                >
                  {t.completePayment} <span aria-hidden="true">↗</span>
                  <span className="sr-only"> {t.newTab}</span>
                </a>
              ) : (
                <Link href="/billing" onClick={close} className={buttonStyles.primary}>
                  {t.reviewBilling}
                </Link>
              )}
            </div>
          </div>
        ) : preview.status === "loading" ? (
          <div className="flex items-center gap-2 py-4 text-sm text-muted-foreground" role="status">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>{t.loadingPreview}</span>
          </div>
        ) : preview.status === "error" ? (
          <ErrorNotice reason={preview.reason} onClose={close} onRetry={retryPreview} />
        ) : (
          <div className="space-y-3" aria-live="polite">
            <p className="flex items-center gap-2 text-sm">
              <strong className="font-semibold text-foreground">{planName(preview.data.plan)}</strong>
              {preview.data.billing_cycle && (
                <span className="rounded-full bg-paper-3 px-2 py-0.5 text-xs text-muted-foreground">
                  {intervalName(preview.data.billing_cycle)}
                </span>
              )}
            </p>
            <div className="flex items-baseline justify-between gap-4">
              <span className="text-sm text-muted-foreground">{t.dueNow}</span>
              <strong className="text-2xl font-semibold tabular-nums text-foreground">
                {formattedAmount}
              </strong>
            </div>
            <Rows rows={previewRows} />
            <p className="text-xs leading-relaxed text-muted-foreground">{t.chargeNotice}</p>
            {submitError && <ErrorNotice reason={submitError} onClose={close} />}
          </div>
        )}

        <div className="flex flex-wrap justify-end gap-2 pt-1">
          {!outcome && readyPreview && !blockedSubmitError && (
            <button
              type="button"
              className={buttonStyles.primary}
              disabled={!canConfirm}
              aria-busy={submitting}
              onClick={() => void handleConfirm()}
            >
              {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
              {submitting
                ? t.submitting
                : formattedAmount && formattedAmount !== "—"
                  ? t.confirm(formattedAmount)
                  : t.confirmGeneric}
            </button>
          )}
          <button
            type="button"
            className={buttonStyles.secondary}
            disabled={submitting}
            onClick={close}
          >
            {outcome || preview.status === "error" || blockedSubmitError ? t.close : t.cancel}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
