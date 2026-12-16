import { InvitePage } from "@/components/invite/invite-page"
import { LocaleProvider } from "@/components/i18n/locale-provider"
import { getRequestLocale } from "@/lib/i18n/server"

/**
 * The invitation landing page. The link carries the inviter's language (?lang=zh, task #55 item 12),
 * which wins over a saved one; a first-time visitor keeps it for the rest of the site.
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ lang?: string }> }) {
  const { lang } = await searchParams
  const locale = await getRequestLocale(lang)
  return (
    <LocaleProvider locale={locale} remember>
      <InvitePage />
    </LocaleProvider>
  )
}
