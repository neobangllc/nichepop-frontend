"use client"

import { useLayoutEffect, type RefObject } from "react"

/**
 * A text box that grows with what is typed (as mature chat products do): its height follows the text
 * up to the box's CSS max-height, beyond which it scrolls inside; it shrinks back as text is deleted,
 * and to one line once emptied (after sending), even when its placeholder is longer than one line.
 * Measured after each change of `value`.
 */
export function useAutoGrow(ref: RefObject<HTMLTextAreaElement | null>, value: string) {
  useLayoutEffect(() => {
    const box = ref.current
    if (!box) return
    box.style.height = "auto"
    // Empty: one line (its CSS min-height), however long the placeholder (which is cut short with … in CSS).
    box.style.height = value ? `${box.scrollHeight}px` : ""
  }, [ref, value])
}
