import Link from "next/link"
import { getDictionary, localizedHref } from "@/lib/i18n"
import { getRequestLocale } from "@/lib/i18n/server"
import { BackButton } from "./back-button"

/**
 * "Page not found" in the reader's language (the saved cookie); home goes to that language's home page.
 * `shared`: a shared report link that does not exist or was turned off says so.
 */
export async function NotFoundView({ shared = false }: { shared?: boolean }) {
  const locale = await getRequestLocale()
  const t = getDictionary(locale).notFoundPage

  return (
    <div lang={locale === "zh" ? "zh-CN" : "en"} className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="w-full max-w-md space-y-6 text-center">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-muted text-muted-foreground">
          <svg xmlns="http://www.w3.org/2000/svg" className="h-8 w-8" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden>
            <path strokeLinecap="round" strokeLinejoin="round" d="M9.172 16.172a4 4 0 015.656 0M9 10h.01M15 10h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
        </div>
        <div className="space-y-2">
          <h1 className="text-xl font-semibold text-foreground">{shared ? t.sharedTitle : t.title}</h1>
          <p className="text-sm text-muted-foreground">{shared ? t.sharedText : t.text}</p>
        </div>
        <div className="flex flex-col gap-3 sm:flex-row sm:justify-center">
          <Link href={localizedHref("/", locale)} className="rounded-full bg-primary px-6 py-3 text-sm font-semibold text-primary-foreground transition hover:bg-primary-hover">
            {t.home}
          </Link>
          <BackButton label={t.back} />
        </div>
      </div>
    </div>
  )
}
