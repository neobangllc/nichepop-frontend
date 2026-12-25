"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { ArrowRight, Loader2 } from "lucide-react"
import { useLocale, useT } from "@/components/i18n/locale-provider"
import { ReportView } from "@/components/radar/report-view"
import { getFullSharedReport } from "@/lib/api/reports"
import { endSharePending } from "@/lib/share-gate"
import type { RadarReport } from "@/lib/types"

interface SharedReportBodyProps {
  report: RadarReport
  /** The whole report (signed in): no locked notes and no sign-up call to action. */
  full: boolean
}

/** The report card and, for a trimmed copy, the call to try NichePop. */
export function SharedReportBody({ report, full }: SharedReportBodyProps) {
  const t = useT().share
  // Keyword readers often want the same word checked; for products and sites they bring their own.
  const askHref = report.kind === "keyword" ? `/ask?q=${encodeURIComponent(report.query)}` : "/ask"
  return (
    <>
      <div className="rounded-2xl border border-border bg-background p-5 shadow-sm sm:p-8">
        <ReportView report={report} shared={!full} />
      </div>
      {!full && (
        <div className="mt-6 flex flex-col gap-4 rounded-2xl bg-foreground px-6 py-7 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-lg font-semibold text-white">{t.cta[report.kind]}</p>
            <p className="mt-1 text-sm text-white/70">{t.ctaText}</p>
          </div>
          <Link
            href={askHref}
            className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-primary px-4 text-sm font-semibold text-white transition-colors hover:bg-primary-hover"
          >
            {t.tryFree}
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      )}
    </>
  )
}

interface SharedReportContentProps {
  shareId: string
  /** The trimmed copy the server rendered from the public endpoint. */
  report: RadarReport
}

/**
 * /r/:id body. The server renders the trimmed copy; a signed-in reader then asks for the whole
 * report and, when it comes, sees it without the locked notes or the sign-up call. Signed out, a
 * stale session (401), a link turned off (404) or a failed request keep the trimmed copy. The
 * loading line shows only while <html> carries the mark from lib/share-gate.ts.
 */
export function SharedReportContent({ shareId, report }: SharedReportContentProps) {
  const t = useT().share
  const locale = useLocale()
  const [full, setFull] = useState<RadarReport | null>(null)
  const [settled, setSettled] = useState(false)

  useEffect(() => {
    let live = true
    getFullSharedReport(shareId, locale)
      .then((shared) => {
        if (live && shared?.report) setFull(shared.report)
      })
      .catch(() => undefined)
      .finally(() => {
        if (live) setSettled(true)
      })
    return () => {
      live = false
    }
  }, [shareId, locale])

  // After the render that shows the result, so the trimmed copy never flashes in between.
  useEffect(() => {
    if (settled) endSharePending()
  }, [settled])

  return (
    <>
      <div data-share-loading className="flex items-center justify-center gap-2 py-24 text-sm text-muted-foreground" role="status">
        <Loader2 className="h-4 w-4 animate-spin" />
        {t.loading}
      </div>
      <div data-share-content>
        <SharedReportBody report={full ?? report} full={full !== null} />
      </div>
    </>
  )
}
