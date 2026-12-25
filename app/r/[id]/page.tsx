import type { Metadata } from "next"
import { cache } from "react"
import { notFound } from "next/navigation"
import { Footer } from "@/components/footer"
import { LocaleProvider } from "@/components/i18n/locale-provider"
import { Navbar } from "@/components/navbar"
import { SharedReportContent } from "@/components/share/shared-report-content"
import { getSharedReport } from "@/lib/api/reports"
import { PUBLIC_DELAY_HOURS } from "@/lib/data/radar"
import { getDictionary, type Locale } from "@/lib/i18n"
import { getRequestLocale } from "@/lib/i18n/server"

// The metadata and the page read the same shared report once per request.
const loadReport = cache(async (shareId: string, locale: Locale) => (await getSharedReport(shareId, locale))?.report ?? null)

type Params = { id: string }
type SearchParams = { lang?: string }

export async function generateMetadata({ params, searchParams }: { params: Promise<Params>; searchParams: Promise<SearchParams> }): Promise<Metadata> {
  const { id } = await params
  const { lang } = await searchParams
  const locale = await getRequestLocale(lang)
  const t = getDictionary(locale).share
  const report = await loadReport(id, locale)
  if (!report) return { title: t.notFound }

  // Words still inside the Pro window stay out of search results until it passes.
  const fresh = report.kind === "keyword" && report.wordAgeHours !== null && report.wordAgeHours < PUBLIC_DELAY_HOURS
  const title = t.meta[report.kind](report.query)
  const path = `/r/${id}`
  return {
    title,
    description: report.headline,
    alternates: {
      canonical: locale === "zh" ? `${path}?lang=zh` : path,
      languages: { en: path, "zh-CN": `${path}?lang=zh`, "x-default": path },
    },
    // Only keyword reports past the Pro window are indexed; idea, product and market reports stay out of search.
    robots: report.kind === "keyword" && !fresh ? { index: true, follow: true } : { index: false, follow: true },
    openGraph: { title: `${title} — NichePop`, description: report.headline, locale: locale === "zh" ? "zh_CN" : "en_US" },
  }
}

export default async function SharedReportPage({ params, searchParams }: { params: Promise<Params>; searchParams: Promise<SearchParams> }) {
  const { id } = await params
  const { lang } = await searchParams
  const locale = await getRequestLocale(lang)
  const report = await loadReport(id, locale)
  if (!report) notFound()

  return (
    <LocaleProvider locale={locale}>
      <div className="min-h-screen bg-subtle">
        <Navbar />
        <main className="mx-auto max-w-3xl px-4 pb-20 pt-28 sm:px-6">
          {/* key: another link starts over, never showing the previous link's full report. */}
          <SharedReportContent key={`${id}:${locale}`} shareId={id} report={report} />
        </main>
        <Footer />
      </div>
    </LocaleProvider>
  )
}
