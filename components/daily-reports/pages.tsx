"use client"

import { Suspense, useCallback, useEffect, useRef, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { useT } from "@/components/i18n/locale-provider"
import { PricingModal } from "@/components/pricing-modal"
import { useAccount } from "@/hooks/use-account"
import { useReportHistory } from "@/hooks/use-daily-reports"
import { createReport } from "@/lib/api/report-list"
import { DEMO_MODE } from "@/lib/demo"
import { clearPending, isNewReportKind, newReportError, readPending } from "@/lib/data/new-report"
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
  const { isAuthenticated } = useAccount()
  const signedIn = DEMO_MODE || isAuthenticated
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

  // A request sent just before the page was reloaded or left: sent again with the same request id, so
  // its report is in the list (made once) even if the answer never arrived.
  const resent = useRef(false)
  useEffect(() => {
    if (!signedIn || resent.current) return
    resent.current = true
    const pending = readPending(PENDING_REPORT_KEY)
    if (!pending) return
    void createReport(pending)
      .then(() => {
        clearPending(PENDING_REPORT_KEY, pending.request_id)
        return refresh()
      })
      .catch((error) => {
        // Refused (no points, busy, not a product): there is nothing to recover. A lost answer is tried on the next visit.
        if (newReportError(error).code !== "generic") clearPending(PENDING_REPORT_KEY, pending.request_id)
      })
  }, [signedIn, refresh])

  // The new report is listed (as being generated) once the list is read again.
  const created = useCallback(() => refresh().then(() => undefined), [refresh])
  const start = () => setDialog({ opened: Date.now() })

  return (
    <ReportFrame
      title={t.history.title}
      intro={t.list.intro}
      action={
        <div className="flex flex-wrap items-center gap-2">
          <AskLink />
          {signedIn && <NewReportButton onClick={start} />}
        </div>
      }
    >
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
