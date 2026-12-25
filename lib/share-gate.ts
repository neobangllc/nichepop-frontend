/**
 * A signed-in reader opening a shared report (/r/:id) gets the whole report from the API after the
 * page loads. So that they do not first see the trimmed copy and then watch it change, a small script
 * in <head> (app/layout.tsx) checks this browser's session before anything is painted: when there is
 * one it marks <html> with SHARE_PENDING_ATTR, and app/globals.css hides the report and shows a
 * loading line instead. The page (components/share/shared-report-content.tsx) removes the mark when
 * the full report is in or the request failed; the script itself removes it after SHARE_PENDING_MS so
 * the trimmed copy shows even if the page script never runs. Signed-out visitors and crawlers never
 * get the mark.
 */

import { SESSION_KEY } from "./auth"

export const SHARE_PENDING_ATTR = "data-share-pending"
export const SHARE_PENDING_MS = 2000

/** Same test as readSession (lib/auth.ts): a token, a user, and an expiry still ahead. */
export const sharePendingScript = `(function(){try{if(!/^\\/r\\/[^/]+\\/?$/.test(location.pathname))return;var s=JSON.parse(localStorage.getItem(${JSON.stringify(SESSION_KEY)})||"null");if(!s||!s.token||!s.expires_at||!s.user||!s.user.id)return;var e=new Date(s.expires_at).getTime();if(!(e>Date.now()))return;var d=document.documentElement;d.setAttribute(${JSON.stringify(SHARE_PENDING_ATTR)},"");setTimeout(function(){d.removeAttribute(${JSON.stringify(SHARE_PENDING_ATTR)})},${SHARE_PENDING_MS})}catch(_){}})()`

/** Shows the page: the full report is in, or there will not be one. */
export function endSharePending(): void {
  if (typeof document !== "undefined") document.documentElement.removeAttribute(SHARE_PENDING_ATTR)
}
