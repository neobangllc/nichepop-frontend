/* Hallmark · genre: playful · macrostructure: report-first (hero: text-left / sample report right · six numbered sections · three steps · more) · design-system: design.md */
import type { CSSProperties } from "react"
import Link from "next/link"
import { ArrowRight } from "lucide-react"
import { Footer } from "@/components/footer"
import { LocaleProvider } from "@/components/i18n/locale-provider"
import { SampleReport } from "@/components/marketing/sample-report"
import { Navbar } from "@/components/navbar"
import { OrganizationSchema, WebApplicationSchema } from "@/components/seo/structured-data"
import { getDictionary, localizedHref, type Locale } from "@/lib/i18n"

/** Where each "what else" card leads: the AI analyst, then the workspace with past reports. */
const MORE_HREFS = ["/ask", "/monitors"]

const reveal = (i: number) => ({ "--i": i }) as CSSProperties

/** Homepage: the daily report up front, what's inside it, how to start, and what else the workspace does. */
export function HomePage({ locale }: { locale: Locale }) {
  const dict = getDictionary(locale)
  const t = dict.home
  const pricing = localizedHref("/pricing", locale)

  return (
    <LocaleProvider locale={locale} remember>
      <div className="min-h-screen bg-background">
        <OrganizationSchema />
        <WebApplicationSchema />
        <Navbar />

        <main>
          {/* Hero: the promise on the left, a sample report on the right. */}
          <section className="mx-auto max-w-6xl px-4 pb-20 pt-28 sm:px-6 sm:pt-36 lg:pb-28">
            <h1 className="display hero-in max-w-5xl text-foreground" style={{ ...reveal(0), fontSize: "clamp(2.1rem, 3vw + 1rem, 3.75rem)" }}>
              {t.h1Lead}
              {locale === "en" ? " " : <br />}
              {/* Keep each Chinese clause on one line on wide screens, so the break lands after a comma. */}
              {t.h1Accent.split(/(?<=，)/).map((part) => (
                <span key={part} className="hl sm:whitespace-nowrap">
                  {part}
                </span>
              ))}
            </h1>

            <div className="mt-10 grid gap-12 lg:mt-14 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-14">
              <div className="hero-in min-w-0" style={reveal(1)}>
                <p className="text-lg leading-relaxed text-body">{t.sub}</p>

                <dl className="mt-8 space-y-3 text-sm">
                  {[
                    { label: t.sourcesLabel, values: t.sources },
                    { label: t.deliveryLabel, values: t.delivery },
                  ].map((row) => (
                    <div key={row.label} className="flex flex-wrap items-baseline gap-x-3 gap-y-2">
                      <dt className="mono-label min-w-20 shrink-0 whitespace-nowrap text-ink-3">{row.label}</dt>
                      <dd className="flex min-w-0 flex-wrap gap-1.5">
                        {row.values.map((value) => (
                          <span key={value} className="rounded-full bg-paper-2 px-2.5 py-1 text-xs font-medium text-foreground ring-1 ring-rule">
                            {value}
                          </span>
                        ))}
                      </dd>
                    </div>
                  ))}
                </dl>

                <div className="mt-9 flex flex-wrap items-center gap-3">
                  <Link href="/start" className="btn btn--lg">
                    {dict.common.startTrial}
                    <ArrowRight className="btn__arrow h-4 w-4" />
                  </Link>
                  <Link href={pricing} className="btn btn--soft btn--lg">
                    {t.ctaPricing}
                  </Link>
                </div>
                <p className="mt-3 text-xs text-muted-foreground">{t.trialNote}</p>
              </div>

              <div id="sample" className="hero-in min-w-0 scroll-mt-28" style={reveal(2)}>
                <SampleReport t={t.sample} />
              </div>
            </div>
          </section>

          {/* What's inside: the report's six sections, in the order they appear. */}
          <section id="features" className="scroll-mt-24 border-t-2 border-ink bg-pear-soft py-20 sm:py-24" aria-labelledby="features-title">
            <div className="mx-auto max-w-6xl px-4 sm:px-6">
              <div className="mb-12 max-w-2xl">
                <p className="mono-label text-ink-3">{t.sectionsEyebrow}</p>
                <h2 id="features-title" className="display-s mt-3 text-foreground">
                  {t.sectionsTitle}
                </h2>
                <p className="mt-4 text-lg leading-relaxed text-body">{t.sectionsText}</p>
              </div>

              <ol className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {t.sections.map((section, i) => (
                  <li key={section.label} className="rounded-2xl bg-raised p-6 shadow-card ring-1 ring-rule">
                    <p className="flex items-baseline gap-3">
                      <span className="text-3xl font-bold leading-none tracking-[-0.04em] text-ink tabular-nums">{i + 1}</span>
                      <span className="mono-label text-ink-3">{section.label}</span>
                    </p>
                    <h3 className="mt-4 text-lg font-semibold leading-snug text-foreground">{section.title}</h3>
                    <p className="mt-2 text-sm leading-relaxed text-body">{section.text}</p>
                  </li>
                ))}
              </ol>
            </div>
          </section>

          {/* How it starts: three steps from a domain to the first report. */}
          <section className="border-t-2 border-ink py-20 sm:py-24" aria-labelledby="steps-title">
            <div className="mx-auto max-w-6xl px-4 sm:px-6">
              <p className="mono-label text-ink-3">{t.stepsEyebrow}</p>
              <h2 id="steps-title" className="display-s mt-3 max-w-3xl text-foreground">
                {t.stepsTitle}
              </h2>
              <ol className="mt-12 grid gap-10 md:grid-cols-3 md:gap-8">
                {t.steps.map((step, i) => (
                  <li key={step.title} className="border-t-2 border-dashed border-ink/25 pt-5">
                    <span
                      className="hl text-5xl font-bold leading-none tracking-[-0.04em] text-ink tabular-nums"
                      style={{ backgroundSize: "100% 0.16em", backgroundPosition: "0 94%" } as CSSProperties}
                    >
                      {i + 1}.0
                    </span>
                    <h3 className="mt-5 text-xl font-semibold text-foreground">{step.title}</h3>
                    <p className="mt-2 leading-relaxed text-body">{step.text}</p>
                  </li>
                ))}
              </ol>
            </div>
          </section>

          {/* What else: the AI analyst and the web workspace, after the report. */}
          <section className="border-t-2 border-ink bg-sky-soft py-16 sm:py-20" aria-labelledby="more-title">
            <div className="mx-auto max-w-6xl px-4 sm:px-6">
              <h2 id="more-title" className="mono-label text-ink-3">
                {t.moreEyebrow}
              </h2>
              <div className="mt-6 grid gap-4 md:grid-cols-2">
                {t.more.map((item, i) => (
                  <div key={item.title} className="rounded-2xl bg-raised p-6 shadow-card ring-1 ring-rule">
                    <h3 className="text-xl font-semibold text-foreground">{item.title}</h3>
                    <p className="mt-2 leading-relaxed text-body">{item.text}</p>
                    {/* Ask straight from the homepage: /ask?q= asks it once the reader is signed in. */}
                    {MORE_HREFS[i] === "/ask" && (
                      <form action="/ask" method="get" className="mt-5 flex gap-2">
                        <input
                          name="q"
                          required
                          maxLength={500}
                          aria-label={t.askLabel}
                          placeholder={t.askPlaceholder}
                          className="h-11 min-w-0 flex-1 rounded-xl bg-paper px-3.5 text-sm text-foreground ring-1 ring-rule outline-none placeholder:text-ink-3 focus:ring-2 focus:ring-sky"
                        />
                        <button type="submit" className="btn btn--sky shrink-0">
                          {t.askSubmit}
                        </button>
                      </form>
                    )}
                    <Link
                      href={MORE_HREFS[i]}
                      className="group mt-5 inline-flex items-center gap-1.5 whitespace-nowrap text-sm font-semibold text-sky-ink underline decoration-sky/40 decoration-2 underline-offset-[6px] transition-colors hover:decoration-sky"
                    >
                      {item.link}
                      <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none motion-reduce:group-hover:translate-x-0" />
                    </Link>
                  </div>
                ))}
              </div>
            </div>
          </section>

          {/* Start strip: one sentence, one push. */}
          <section className="border-t-2 border-ink">
            <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-14 sm:px-6 sm:py-16 lg:flex-row lg:items-center lg:justify-between">
              <div className="min-w-0 max-w-2xl">
                <h2 className="text-2xl font-semibold leading-tight text-foreground sm:text-3xl">{t.ctaTitle}</h2>
                <p className="mt-2 text-body">{t.ctaText}</p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <Link href="/start" className="btn btn--lg">
                  {dict.common.startTrial}
                  <ArrowRight className="btn__arrow h-4 w-4" />
                </Link>
                <Link href={pricing} className="btn btn--soft btn--lg">
                  {t.ctaPricing}
                </Link>
              </div>
            </div>
          </section>
        </main>

        <Footer />
      </div>
    </LocaleProvider>
  )
}
