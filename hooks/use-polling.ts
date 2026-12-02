"use client"

import { useEffect } from "react"

/** Calls `tick` every `ms` while `on`; used to ask again while something is being generated. */
export function usePolling(on: boolean, tick: () => void, ms: number) {
  useEffect(() => {
    if (!on) return
    const timer = setInterval(tick, ms)
    return () => clearInterval(timer)
  }, [on, tick, ms])
}
