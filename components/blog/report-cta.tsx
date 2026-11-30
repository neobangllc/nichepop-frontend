import Link from "next/link"
import { ArrowRight } from "lucide-react"

/**
 * The call to action under the blog, on the daily-report positioning (frontend#23).
 * Blog pages are English only, so the copy is too.
 */
export function ReportCta() {
  return (
    <section className="rounded-2xl border border-rule bg-raised px-6 py-10 text-center shadow-card sm:px-10">
      <p className="mono-label text-muted-foreground">Daily report</p>
      <h2 className="mt-3 text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">Know what overseas users say about you, every morning</h2>
      <p className="mx-auto mt-3 max-w-xl text-body">
        NichePop watches X, Reddit, LinkedIn and the app stores for your brand and your competitors, and sends you one report a day: mentions, competitor moves, new launches, trends and posts worth replying to.
      </p>
      <Link href="/reports" className="btn mt-6 inline-flex">
        Get your first report
        <ArrowRight className="h-4 w-4" />
      </Link>
    </section>
  )
}
