"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import LoginDialog from "@/components/LoginDialog"
import { useAccount } from "@/hooks/use-account"
import { GatedAction } from "@/lib/auth-gate"
import { DEMO_MODE } from "@/lib/demo"

export type GateReason = "save" | "ask" | "monitor"

/**
 * Runs an action that needs an account. Signed-out readers get the login dialog first;
 * after an in-page (email) sign-in the action runs automatically (lib/auth-gate.ts).
 * Google sign-in leaves the page, so callers keep drafts in localStorage.
 */
export function useAuthGate() {
  const { isAuthenticated } = useAccount()
  const [reason, setReason] = useState<GateReason | null>(null)
  const pending = useRef(new GatedAction())

  const gate = useCallback(
    (why: GateReason, action: () => void) => {
      if (isAuthenticated || DEMO_MODE) {
        action()
        return
      }
      pending.current.hold(action)
      setReason(why)
    },
    [isAuthenticated],
  )

  useEffect(() => {
    if (!isAuthenticated || !pending.current.waiting) return
    const action = pending.current.take()
    setReason(null)
    action?.()
  }, [isAuthenticated])

  const dialog = (
    <LoginDialog
      open={reason !== null}
      reason={reason ?? undefined}
      onSignedIn={() => pending.current.signIn()}
      onClose={() => {
        pending.current.close()
        setReason(null)
      }}
    />
  )

  return { gate, dialog }
}
