"use client"

// YOURS. The plans on sale for the pricing page and the upgrade dialog (GET /plans,
// lib/plans.ts). A demo build shows its demo copy; every other build asks the API
// and shows an error, never a price of its own, when it cannot.
//
// One state for the whole page: the cards and the comparison table read the same
// answer, so a retry from the cards' error brings the table back too.

import { useCallback, useEffect, useSyncExternalStore } from "react"
import { DEMO_PLANS } from "@/lib/data/plans"
import { demoOr } from "@/lib/demo"
import { fetchPlans, type PlansView } from "@/lib/plans"

type State = { plans: PlansView | null; error: unknown; loading: boolean }

const IDLE: State = { plans: null, error: null, loading: false }
let state: State = IDLE
let pending: Promise<void> | null = null
const listeners = new Set<() => void>()

function set(next: State) {
  state = next
  listeners.forEach((listener) => listener())
}

/** Loads the plans once; again only after a failure. A success is kept for the page's life. */
function load() {
  if (state.plans || pending) return
  set({ plans: null, error: null, loading: true })
  pending = demoOr(() => DEMO_PLANS, () => fetchPlans()).then(
    (plans) => set({ plans, error: null, loading: false }),
    (error) => set({ plans: null, error: error ?? new Error("GET /plans failed"), loading: false }),
  ).finally(() => {
    pending = null
  })
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function usePlans() {
  const current = useSyncExternalStore(subscribe, () => state, () => IDLE)
  // A new mount (the dialog opened again) tries again after a failure; otherwise it shares the answer.
  useEffect(() => load(), [])
  const retry = useCallback(() => load(), [])
  return { plans: current.plans, error: current.error, loading: !current.plans && !current.error, retry }
}

