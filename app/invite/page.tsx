import type { Metadata } from "next"
import { InvitePage } from "@/components/invite/invite-page"
import { LocaleProvider } from "@/components/i18n/locale-provider"
import { getDictionary } from "@/lib/i18n"
import { getRequestLocale } from "@/lib/i18n/server"

type SearchParams = Promise<{ lang?: string }>

export async function generateMetadata({ searchParams }: { searchParams: SearchParams }): Promise<Metadata> {
  const { lang } = await searchParams
  const t = getDictionary(await getRequestLocale(lang)).referrals.invite
  return { title: t.metaTitle, robots: { index: false, follow: false } }
}

/**
 * The invitation landing page. The link carries the inviter's language (?lang=zh, task #55 item 12),
 * which wins over a saved one; a first-time visitor keeps it for the rest of the site.
 */
export default async function Page({ searchParams }: { searchParams: SearchParams }) {
  const { lang } = await searchParams
  const locale = await getRequestLocale(lang)
  return (
    <LocaleProvider locale={locale} remember>
      <InvitePage />
    </LocaleProvider>
  )
}
