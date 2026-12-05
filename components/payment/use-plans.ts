"use client"

// YOURS. The plans on sale for the pricing page and the upgrade dialog (GET /plans,
// lib/plans.ts). A demo build shows its demo copy; every other build asks the API
// and shows an error, never a price of its own, when it cannot.

import { useCallback, useEffect, useState } from "react"
import { DEMO_PLANS } from "@/lib/data/plans"
import { demoOr } from "@/lib/demo"
import { fetchPlans, type PlansView } from "@/lib/plans"

// One answer per page load: the dialog opens again without another request. A failure is not kept.
let cached: PlansView | null = null

export function usePlans() {
  const [plans, setPlans] = useState<PlansView | null>(cached)
  const [error, setError] = useState<unknown>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (cached) return
    const controller = new AbortController()
    setError(null)
    demoOr(() => DEMO_PLANS, () => fetchPlans(controller.signal)).then(
      (view) => {
        cached = view
        if (!controller.signal.aborted) setPlans(view)
      },
      (failure) => {
        if (!controller.signal.aborted) setError(failure)
      },
    )
    return () => controller.abort()
  }, [attempt])

  const retry = useCallback(() => setAttempt((n) => n + 1), [])
  return { plans, error, loading: !plans && !error, retry }
}
