import type { Metadata } from "next"
import { cache } from "react"
import Link from "next/link"
import { notFound } from "next/navigation"
import { ArrowRight, Sparkles } from "lucide-react"
import { Footer } from "@/components/footer"
import { GrowthRoadmapView } from "@/components/growth/growth-roadmap-view"
import { LocaleProvider } from "@/components/i18n/locale-provider"
import { Navbar } from "@/components/navbar"
import { ReportView } from "@/components/radar/report-view"
import { readRoadmap } from "@/lib/api/growth"
import { getSharedReport } from "@/lib/api/reports"
import { PUBLIC_DELAY_HOURS } from "@/lib/data/radar"
import { getDictionary, type Locale } from "@/lib/i18n"
import { getRequestLocale } from "@/lib/i18n/server"
import type { RadarReport } from "@/lib/types"

// The metadata and the page read the same shared report once per request.
const loadShared = cache(async (shareId: string, locale: Locale) => getSharedReport(shareId, locale))

type Params = { id: string }
type SearchParams = { lang?: string }

export async function generateMetadata({ params, searchParams }: { params: Promise<Params>; searchParams: Promise<SearchParams> }): Promise<Metadata> {
  const { id } = await params
  const { lang } = await searchParams
  const locale = await getRequestLocale(lang)
  const dict = getDictionary(locale)
  const t = dict.share
  const shared = await loadShared(id, locale)
  if (!shared?.report) return { title: t.notFound }

  const path = `/r/${id}`
  const isGrowth = shared.kind === "growth_roadmap" || shared.report.kind === "growth_roadmap"
  if (isGrowth) {
    const roadmap = readRoadmap(shared.report, shared.subject)
    const title = roadmap?.headline || `${shared.subject || roadmap?.product_name || "Growth"} — ${dict.growth.roadmap.badge}`
    const description = roadmap?.stage.summary_line || roadmap?.criteria || dict.growth.metaDescription
    return {
      title,
      description,
      alternates: {
        canonical: locale === "zh" ? `${path}?lang=zh` : path,
        languages: { en: path, "zh-CN": `${path}?lang=zh`, "x-default": path },
      },
      robots: { index: false, follow: true },
      openGraph: { title: `${title} — NichePop`, description, locale: locale === "zh" ? "zh_CN" : "en_US" },
    }
  }

  const report = shared.report as RadarReport
  // Words still inside the Pro window stay out of search results until it passes.
  const fresh = report.kind === "keyword" && report.wordAgeHours !== null && report.wordAgeHours < PUBLIC_DELAY_HOURS
  const title = t.meta[report.kind](report.query)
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
  const dict = getDictionary(locale)
  const t = dict.share
  const shared = await loadShared(id, locale)
  if (!shared?.report) notFound()

  const isGrowth = shared.kind === "growth_roadmap" || shared.report.kind === "growth_roadmap"
  const roadmap = isGrowth ? readRoadmap(shared.report, shared.subject) : null
  if (isGrowth && !roadmap) notFound()

  const radarReport = !isGrowth ? (shared.report as RadarReport) : null
  const cta = isGrowth ? dict.growth.roadmap.sharedCtaTitle : t.cta[radarReport!.kind]
  const ctaButton = isGrowth ? dict.growth.roadmap.sharedCtaButton : t.tryFree
  // Keyword readers often want the same word checked; growth roadmap readers go straight to /growth.
  const ctaHref = isGrowth
    ? "/growth"
    : radarReport!.kind === "keyword"
      ? `/ask?q=${encodeURIComponent(radarReport!.query)}`
      : "/ask"

  return (
    <LocaleProvider locale={locale}>
      <div className="min-h-screen bg-subtle">
        <Navbar />
        <main className="mx-auto max-w-3xl px-4 pb-20 pt-28 sm:px-6">
          <p className="mb-4 inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-3 py-1 text-xs text-muted-foreground">
            <Sparkles className="h-3.5 w-3.5 text-primary" />
            {isGrowth ? dict.growth.roadmap.badge : t.badge}
          </p>
          <div className="rounded-2xl border border-border bg-background p-5 shadow-sm sm:p-8">
            {roadmap ? <GrowthRoadmapView report={roadmap} hideMonitorCta /> : <ReportView report={radarReport!} shared />}
          </div>

          <div className="mt-6 flex flex-col gap-4 rounded-2xl bg-foreground px-6 py-7 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-lg font-semibold text-white">{cta}</p>
              <p className="mt-1 text-sm text-white/70">{t.ctaText}</p>
            </div>
            <Link
              href={ctaHref}
              className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-primary px-4 text-sm font-semibold text-white transition-colors hover:bg-primary-hover"
            >
              {ctaButton}
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </main>
        <Footer />
      </div>
    </LocaleProvider>
  )
}
