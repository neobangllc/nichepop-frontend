"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { createDraftSaver } from "@/lib/data/card-drafts"

/** How long after the last change on a card it is saved (task #52): changes in a row are saved once. */
export const DRAFT_SAVE_MS = 700

/**
 * The cards' changes saved for the page (task #52): `queue` saves one a moment after the reader's last
 * change, `flush` sends it now (before a card is used, and when the page is left), and `failed` names
 * the cards whose last save did not go through, said on the card with `retry`.
 */
export function useCardDrafts() {
  const [failed, setFailed] = useState<ReadonlySet<string>>(() => new Set())
  const mark = useCallback((key: string, on: boolean) => {
    setFailed((before) => {
      if (before.has(key) === on) return before
      const next = new Set(before)
      if (on) next.add(key)
      else next.delete(key)
      return next
    })
  }, [])
  const saver = useRef(createDraftSaver({ wait: DRAFT_SAVE_MS, onSaved: (key) => mark(key, false), onFailed: (key) => mark(key, true) }))
  // Leaving the page (another page, a reload, the tab closed): what is waiting is sent at once.
  useEffect(() => {
    const leave = () => void saver.current.flush(undefined, true)
    window.addEventListener("pagehide", leave)
    return () => {
      window.removeEventListener("pagehide", leave)
      leave()
    }
  }, [])
  return useMemo(
    () => ({
      failed,
      queue: (key: string, send: (leaving: boolean) => Promise<unknown>) => saver.current.queue(key, send),
      flush: (key?: string) => saver.current.flush(key),
      retry: (key: string) => saver.current.retry(key),
    }),
    [failed],
  )
}
