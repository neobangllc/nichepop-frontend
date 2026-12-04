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
import { clearPending, isNewReportKind, readPending, withTimeout } from "@/lib/data/new-report"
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

  // /reports?new=product&subject=… (trying a failed report again) opens the dialog with it filled in.
  const asked = searchParams.get("new")
  const linked: NewReportDraft | undefined = signedIn && isNewReportKind(asked) ? { kind: asked, subject: searchParams.get("subject") ?? "" } : undefined
  const shown = dialog ?? (linked ? { opened: 0, draft: linked } : null)
  const close = () => {
    setDialog(null)
    if (linked) router.replace("/reports")
  }

  // A request still on its way when the page was reloaded or closed (its answer never reached the
  // reader): sent again once, by the account that sent it, with the same request id, so its report is
  // in the list and made once. The record is dropped before sending: whatever happens, it is not sent
  // a third time; a failure is said on the page.
  const resent = useRef(false)
  const [resendFailed, setResendFailed] = useState<string | null>(null)
  useEffect(() => {
    if (!userId || resent.current) return
    resent.current = true
    const pending = readPending(PENDING_REPORT_KEY, userId)
    if (!pending) return
    clearPending(PENDING_REPORT_KEY, pending.request_id)
    const sent = createReport(pending)
    // An answer that comes after the wait still puts the report in the list.
    void sent.then(() => refresh(), () => undefined)
    withTimeout(sent).catch(() => setResendFailed(pending.subject))
  }, [userId, refresh])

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
      {resendFailed && (
        <div role="status" className="mb-4 flex items-start gap-3 rounded-lg bg-danger-soft px-3 py-2.5 text-sm text-destructive">
          <span className="min-w-0 flex-1">{t.create.resendFailed(resendFailed)}</span>
          <button type="button" onClick={() => setResendFailed(null)} aria-label={t.list.cancel} className="cursor-pointer opacity-70 hover:opacity-100">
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
