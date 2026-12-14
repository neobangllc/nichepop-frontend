"use client"

import { useCallback, useEffect, useRef, type RefObject } from "react"

/** How close to the bottom (px) still counts as being at the bottom. */
export const NEAR_BOTTOM = 80

/** The reader is at the bottom of the page, or near it. */
export const isNearBottom = (scrollTop: number, viewport: number, scrollHeight: number, slack = NEAR_BOTTOM) => scrollHeight - viewport - scrollTop <= slack

/**
 * Where to scroll to keep the page at its bottom: the very bottom of the document (the input box then
 * stands in its own place under the last message, covering nothing). Null when that is not further
 * down: following the conversation never moves the page up.
 */
export function followTarget(scrollTop: number, viewport: number, scrollHeight: number): number | null {
  const bottom = Math.max(0, scrollHeight - viewport)
  return bottom > scrollTop + 1 ? bottom : null
}

/**
 * Keeps the window at the bottom while what is in `ref` grows (a reply being written, its steps, a
 * card loading), as long as the reader is at the bottom or near it. A reader who scrolled up is left
 * where they are; scrolling back down to the bottom follows again. `pin()` follows from now on (the
 * reader sent something, or opened a chat).
 */
export function useStickToBottom(ref: RefObject<HTMLElement | null>) {
  const pinned = useRef(true)

  const follow = useCallback(() => {
    if (!pinned.current) return
    const root = document.scrollingElement ?? document.documentElement
    const top = followTarget(root.scrollTop, window.innerHeight, root.scrollHeight)
    if (top !== null) window.scrollTo({ top, behavior: "auto" })
  }, [])

  useEffect(() => {
    const onScroll = () => {
      const root = document.scrollingElement ?? document.documentElement
      pinned.current = isNearBottom(root.scrollTop, window.innerHeight, root.scrollHeight)
    }
    window.addEventListener("scroll", onScroll, { passive: true })
    return () => window.removeEventListener("scroll", onScroll)
  }, [])

  useEffect(() => {
    const element = ref.current
    if (!element || typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(follow)
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref, follow])

  return useCallback(() => {
    pinned.current = true
    follow()
  }, [follow])
}
