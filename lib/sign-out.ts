import { LOCALE_COOKIE } from './i18n'

/**
 * Where the reader goes after signing out (owner, 2026-12-10): the home page in their language,
 * never the page they were on. A private page's address (a monitor, a report, a chat, billing)
 * belongs to the account that just left, so it is not kept.
 */
export function homeAfterSignOut(cookie: string): string {
  const saved = cookie.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${LOCALE_COOKIE}=`))
  return saved?.slice(LOCALE_COOKIE.length + 1) === 'zh' ? '/zh' : '/'
}
