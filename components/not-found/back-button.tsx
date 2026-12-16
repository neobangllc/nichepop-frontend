"use client"

import { buttonStyles } from "@/components/radar/ui"

export function BackButton({ label }: { label: string }) {
  return (
    <button
      type="button"
      onClick={() => window.history.back()}
      className={buttonStyles.secondary}
    >
      {label}
    </button>
  )
}
