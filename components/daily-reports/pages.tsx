"use client"

import { Suspense, useCallback, useEffect, useRef, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { X } from "lucide-react"
import { useT } from "@/components/i18n/locale-provider"
import { PricingModal } from "@/components/pricing-modal"
import { useAccount } from "@/hooks/use-account"
import { useReportHistory } from "@/hooks/use-daily-reports"
import { createReport } from "@/lib/api/report-list"
import { DEMO_MODE } from "@/lib/demo"
import { usePoll } from "@/hooks/use-report-monitors"
import {
  clearPending,
  listedSince,
  readPending,
  resendOutcome,
  withTimeout,
  type NewReportError,
  type ResendOutcome,
} from "@/lib/data/new-report"
import { cn } from "@/lib/utils"
import { PENDING_REPORT_KEY } from "@/lib/storageKeys"
import { NewReportDialog, type NewReportDraft } from "./new-report-dialog"
import { ReportFrame } from "./report-frame"
import { AskLink, NewReportButton, ReportHistory, SingleReport } from "./report-history"

// Two ways to a report: "New report" here when the reader knows what they want, Ask AI when they are
// not sure yet (frontend #55). Both end up in this one list. Anything on a schedule belongs to Monitors.

export function HistoryPage() {
  return (
    <Suspense>
      <History />
    </Suspense>
  )
}

function History() {
  const t = useT().dailyReports
  const router = useRouter()
  const searchParams = useSearchParams()
  const { isAuthenticated, user } = useAccount()
  const signedIn = DEMO_MODE || isAuthenticated
  const userId = DEMO_MODE ? "demo" : (user?.id ?? "")
  const history = useReportHistory()
  // The dialog is mounted fresh each time it opens (`opened` is its key), so it starts from its draft.
  const [dialog, setDialog] = useState<{ opened: number; draft?: NewReportDraft } | null>(null)
  const [pricing, setPricing] = useState(false)
  const refresh = history.refresh

  // /reports?new=1&description=… opens the dialog with it filled in (older links: ?new=product&subject=…).
  const asked = searchParams.get("new")
  const linked: NewReportDraft | undefined = signedIn && asked ? { description: searchParams.get("description") ?? searchParams.get("subject") ?? "" } : undefined
  const shown = dialog ?? (linked ? { opened: 0, draft: linked } : null)
  const close = () => {
    setDialog(null)
    if (linked) router.replace("/reports")
  }

  // A request still on its way when the page was reloaded or closed, kept by an earlier version of this
  // page: sent again once, by the account that sent it, with the same request id. New requests are no
  // longer kept (2026-12-15: leaving the page cancels them). Leaving the page while this one is on its
  // way drops it too; its record is cleared either way.
  const resent = useRef(false)
  const resendAbort = useRef<AbortController | null>(null)
  useEffect(() => () => resendAbort.current?.abort(), [])
  const [resend, setResend] = useState<{ description: string; sentAt: number; outcome: ResendOutcome } | null>(null)
  useEffect(() => {
    if (!userId || resent.current) return
    resent.current = true
    const pending = readPending(PENDING_REPORT_KEY, userId)
    if (!pending) return
    const about = { description: pending.description, sentAt: pending.sent_at }
    const controller = new AbortController()
    resendAbort.current = controller
    const sent = createReport(pending, { signal: controller.signal })
    // Answered, even after the wait: the report is in the list, and nothing more needs saying.
    void sent.then(
      () => {
        clearPending(PENDING_REPORT_KEY, pending.request_id)
        setResend(null)
        return refresh()
      },
      (error) => {
        // Refused after the wait ran out: say why instead of "not confirmed".
        const outcome = resendOutcome(error)
        if (outcome.kind === "refused") setResend((shown) => (shown ? { ...shown, outcome } : shown))
      },
    )
    withTimeout(sent).catch((error) => {
      clearPending(PENDING_REPORT_KEY, pending.request_id)
      if (controller.signal.aborted) return
      const outcome = resendOutcome(error)
      setResend({ ...about, outcome })
      // It may well have started: look at the list now, not only on the next poll.
      if (outcome.kind === "unsure") void refresh()
    })
  }, [userId, refresh])
  // Not sure it started: the list is read again until it shows up there (then nothing more needs saying).
  const unsure = resend?.outcome.kind === "unsure"
  const arrived = unsure && listedSince(history.reports, resend, resend.sentAt)
  usePoll(unsure && !arrived, refresh)

  // The new report is listed (as being generated) once the list is read again.
  const created = useCallback(() => refresh().then(() => undefined), [refresh])
  const start = () => setDialog({ opened: Date.now() })
  // With no reports, the empty card holds the entries (new report, Ask AI): the header does not repeat them (#57).
  const empty = signedIn && !history.error && !history.loading && history.reports.length === 0

  return (
    <ReportFrame
      title={t.history.title}
      intro={t.list.intro}
      action={
        empty ? undefined : (
          <div className="flex flex-wrap items-center gap-2">
            <AskLink />
            {signedIn && <NewReportButton onClick={start} />}
          </div>
        )
      }
    >
      {resend && !arrived && (
        <div role="status" className={cn("mb-4 flex items-start gap-3 rounded-lg px-3 py-2.5 text-sm", unsure ? "bg-subtle text-body" : "bg-danger-soft text-destructive")}>
          <span className="min-w-0 flex-1">
            {resend.outcome.kind === "unsure"
              ? t.create.resendUnsure(resend.description)
              : t.create.resendRefused(resend.description, resendReason(t.create.resendReasons, resend.outcome.error))}
          </span>
          <button type="button" onClick={() => setResend(null)} aria-label={t.list.cancel} className="cursor-pointer opacity-70 hover:opacity-100">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
      <ReportHistory history={history} onNew={start} />
      {shown && (
        <NewReportDialog
          key={shown.opened}
          draft={shown.draft}
          onClose={close}
          onCreated={created}
          // Dropped on its way: it had perhaps just started (202 crossing the cancel); the list says.
          onAbandoned={() => {
            void refresh()
            setTimeout(() => void refresh(), 2000)
          }}
          onGetPoints={() => {
            close()
            setPricing(true)
          }}
        />
      )}
      <PricingModal open={pricing} onOpenChange={setPricing} feature={t.create.title} />
    </ReportFrame>
  )
}

export function ReportPage({ id }: { id: string }) {
  const t = useT().dailyReports
  return (
    <ReportFrame title={t.nav}>
      <SingleReport id={id} />
    </ReportFrame>
  )
}

/** Why a request sent again was refused, in the reader's words. */
function resendReason(reasons: Record<string, string>, error: NewReportError): string {
  return reasons[error.code] ?? reasons.generic
}
