"use client"

import { Suspense, useCallback, useEffect, useRef, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { X } from "lucide-react"
import { useT } from "@/components/i18n/locale-provider"
import { PricingModal } from "@/components/pricing-modal"
import { useAccount } from "@/hooks/use-account"
import { useQueryClient } from "@tanstack/react-query"
import { useReportHistory } from "@/hooks/use-daily-reports"
import { createReport } from "@/lib/api/report-list"
import { refreshChatList } from "@/lib/data/ask-about-report"
import { DEMO_MODE } from "@/lib/demo"
import { usePoll } from "@/hooks/use-report-monitors"
import {
  clearPending,
  isLeavingPage,
  isNewReportKind,
  keepPending,
  listedSince,
  readPending,
  resendOutcome,
  watchLeaving,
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
  const client = useQueryClient()
  // The dialog is mounted fresh each time it opens (`opened` is its key), so it starts from its draft.
  const [dialog, setDialog] = useState<{ opened: number; draft?: NewReportDraft } | null>(null)
  const [pricing, setPricing] = useState(false)
  const refresh = history.refresh

  // /reports?new=product&subject=… (trying a failed report again) opens the dialog with it filled in.
  const asked = searchParams.get("new")
  const linked: NewReportDraft | undefined = signedIn && isNewReportKind(asked) ? { kind: asked, subject: searchParams.get("subject") ?? "" } : undefined
  const shown = dialog ?? (linked ? { opened: 0, draft: linked } : null)
  const close = () => {
    setDialog(null)
    if (linked) router.replace("/reports")
  }

  // A request still on its way when the page was reloaded or closed (the browser aborted it, so its
  // answer never reached the reader): sent again, by the account that sent it, with the same request id,
  // so its report is in the list and made once. Whatever answer comes back clears the record; only
  // another reload in the middle keeps it (the same id again, so still one report).
  const resent = useRef(false)
  const [resend, setResend] = useState<{ subject: string; kind: string; sentAt: number; outcome: ResendOutcome } | null>(null)
  useEffect(() => {
    if (!userId || resent.current) return
    resent.current = true
    const pending = readPending(PENDING_REPORT_KEY, userId)
    if (!pending) return
    watchLeaving()
    const about = { subject: pending.subject, kind: pending.kind, sentAt: pending.sent_at }
    const sent = createReport(pending)
    // Answered, even after the wait: the report is in the list, and nothing more needs saying.
    void sent.then(
      () => {
        clearPending(PENDING_REPORT_KEY, pending.request_id)
        setResend(null)
        // Written in a new conversation: Ask AI lists it.
        void refreshChatList(client)
        return refresh()
      },
      (error) => {
        // Refused after the wait ran out: say why instead of "not confirmed".
        const outcome = resendOutcome(error)
        if (outcome.kind === "refused") setResend((shown) => (shown ? { ...shown, outcome } : shown))
      },
    )
    withTimeout(sent).catch((error) => {
      if (keepPending(error, isLeavingPage())) return
      clearPending(PENDING_REPORT_KEY, pending.request_id)
      const outcome = resendOutcome(error)
      setResend({ ...about, outcome })
      // It may well have started: look at the list now, not only on the next poll.
      if (outcome.kind === "unsure") void refresh()
    })
  }, [userId, refresh, client])
  // Not sure it started: the list is read again until it shows up there (then nothing more needs saying).
  const unsure = resend?.outcome.kind === "unsure"
  const arrived = unsure && listedSince(history.reports, resend, resend.sentAt)
  usePoll(unsure && !arrived, refresh)

  // The new report is listed (as being generated) once the list is read again, and the conversation the
  // backend made for it is listed in Ask AI at once (not only after a reload).
  const created = useCallback(() => {
    void refreshChatList(client)
    return refresh().then(() => undefined)
  }, [refresh, client])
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
              ? t.create.resendUnsure(resend.subject)
              : t.create.resendRefused(resend.subject, resendReason(t.create.resendReasons, resend.outcome.error))}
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
