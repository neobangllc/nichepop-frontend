"use client"

import { useSyncExternalStore } from "react"

const subscribe = (onChange: () => void) => {
  document.addEventListener("visibilitychange", onChange)
  return () => document.removeEventListener("visibilitychange", onChange)
}

/**
 * Whether the tab is shown (not in the background), kept up to date. A tab opened in the background
 * starts hidden; the server renders as shown. Effects that open run streams wait for it, so a hidden
 * tab holds no connection and they run once it is shown.
 */
export function usePageShown(): boolean {
  return useSyncExternalStore(subscribe, () => !document.hidden, () => true)
}
