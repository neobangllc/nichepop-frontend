/**
 * A signed-in reader opening a shared report (/r/:id) gets the whole report from the API after the
 * page loads. So that they do not first see the trimmed copy and then watch it change, a small script
 * in <head> (app/layout.tsx) checks this browser's session before anything is painted: when there is
 * one it marks <html> with SHARE_PENDING_ATTR, and app/globals.css hides the report and shows a
 * loading line instead.
 *
 * Who removes the mark:
 * - The page (components/share/shared-report-content.tsx) takes over as soon as it runs
 *   (takeOverSharePending cancels the script's fallback) and removes the mark when the full report is
 *   in, the request failed, or SHARE_FULL_TIMEOUT_MS passed. A slow full report therefore shows the
 *   loading line, never the trimmed copy first.
 * - The script's own fallback, after SHARE_PENDING_MS, only for when the page script has not run by
 *   then (it failed to load or is very slow), so the trimmed copy still shows.
 * Signed-out visitors and crawlers never get the mark.
 */

import { SESSION_KEY } from "./auth"

export const SHARE_PENDING_ATTR = "data-share-pending"
/** Fallback for a page whose script never runs. */
export const SHARE_PENDING_MS = 2000
/** How long the page waits for the full report before showing the trimmed copy. */
export const SHARE_FULL_TIMEOUT_MS = 10000
/** Where the script keeps its fallback timer, so the page can cancel it. */
export const SHARE_PENDING_TIMER = "__npSharePendingTimer"

/** Same test as readSession (lib/auth.ts): a token, a user, and an expiry still ahead. */
export const sharePendingScript = `(function(){try{if(!/^\\/r\\/[^/]+\\/?$/.test(location.pathname))return;var s=JSON.parse(localStorage.getItem(${JSON.stringify(SESSION_KEY)})||"null");if(!s||!s.token||!s.expires_at||!s.user||!s.user.id)return;var e=new Date(s.expires_at).getTime();if(!(e>Date.now()))return;var d=document.documentElement;d.setAttribute(${JSON.stringify(SHARE_PENDING_ATTR)},"");window[${JSON.stringify(SHARE_PENDING_TIMER)}]=setTimeout(function(){d.removeAttribute(${JSON.stringify(SHARE_PENDING_ATTR)})},${SHARE_PENDING_MS})}catch(_){}})()`

type TimerWindow = { [SHARE_PENDING_TIMER]?: ReturnType<typeof setTimeout> }

/** The page script is running: cancel the head script's fallback; the page removes the mark itself. */
export function takeOverSharePending(): void {
  if (typeof window === "undefined") return
  const w = window as unknown as TimerWindow
  const timer = w[SHARE_PENDING_TIMER]
  if (timer !== undefined) clearTimeout(timer)
  delete w[SHARE_PENDING_TIMER]
}

/** Shows the page: the full report is in, or there will not be one. */
export function endSharePending(): void {
  if (typeof document !== "undefined") document.documentElement.removeAttribute(SHARE_PENDING_ATTR)
}

/**
 * Asks for the full report, giving up after `timeoutMs` (the request is aborted). Resolves to the
 * report, or null when there is none (signed out, 401, 404), it failed, or it took too long.
 * `cancel` aborts it without resolving to anything useful (the page went away).
 */
export function loadFullReport<T>(load: (signal: AbortSignal) => Promise<{ report: T } | null>, timeoutMs = SHARE_FULL_TIMEOUT_MS): { done: Promise<T | null>; cancel: () => void } {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const timedOut = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      controller.abort()
      resolve(null)
    }, timeoutMs)
  })
  const loaded = load(controller.signal).then(
    (shared) => shared?.report ?? null,
    () => null,
  )
  const done = Promise.race([loaded, timedOut]).finally(() => clearTimeout(timer))
  return {
    done,
    cancel: () => {
      clearTimeout(timer)
      controller.abort()
    },
  }
}
