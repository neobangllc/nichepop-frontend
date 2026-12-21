"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { ArrowRight, Globe, Rocket } from "lucide-react"
import { useT } from "@/components/i18n/locale-provider"
import { normalizeWebsiteUrl } from "@/lib/api/growth"

/**
 * Lightweight homepage conversion strip for Growth（「今日增长」90 天任务流）.
 * Passes the entered URL via ?url=... through sign-in/register into /growth so the user never types it twice.
 */
export function GrowthEntryStrip() {
  const router = useRouter()
  const t = useT().growth.landing
  const [url, setUrl] = useState("")
  const [error, setError] = useState("")

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const normalized = normalizeWebsiteUrl(url)
    if (!normalized) {
      setError(t.invalidUrl)
      return
    }
    setError("")
    router.push(`/growth?${new URLSearchParams({ url: normalized }).toString()}`)
  }

  return (
    <section className="border-t-2 border-ink bg-paper-2 py-12 sm:py-14" aria-labelledby="growth-strip-title">
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="rounded-2xl bg-raised p-6 shadow-card ring-1 ring-rule sm:p-8">
          <div className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
            <div className="min-w-0 max-w-xl">
              <p className="mono-label flex items-center gap-1.5 text-sky-ink">
                <Rocket className="h-3.5 w-3.5" />
                {t.eyebrow}
              </p>
              <h2 id="growth-strip-title" className="mt-2 text-xl font-semibold leading-snug tracking-tight text-foreground sm:text-2xl">
                {t.title}
              </h2>
              <p className="mt-1.5 text-xs text-muted-foreground">{t.hint}</p>
            </div>

            <form onSubmit={handleSubmit} className="w-full max-w-lg">
              <div className="flex flex-col gap-2.5 sm:flex-row">
                <div className="relative flex-1">
                  <Globe className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <input
                    type="text"
                    inputMode="url"
                    value={url}
                    onChange={(e) => {
                      setUrl(e.target.value)
                      if (error) setError("")
                    }}
                    placeholder={t.placeholder}
                    aria-label={t.placeholder}
                    className="h-11 w-full rounded-full border border-rule-strong bg-paper pl-10 pr-4 text-sm text-foreground outline-none transition-colors placeholder:text-faint focus:border-sky focus:ring-2 focus:ring-sky/20"
                  />
                </div>
                <button type="submit" className="btn h-11 shrink-0 px-5">
                  {t.cta}
                  <ArrowRight className="btn__arrow h-4 w-4" />
                </button>
              </div>
              {error && (
                <p role="alert" className="mt-2 text-xs text-destructive">
                  {error}
                </p>
              )}
            </form>
          </div>
        </div>
      </div>
    </section>
  )
}
