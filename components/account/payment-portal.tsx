"use client"

// The "Manage payment method" button: opens Stripe's customer portal
// (POST /stripe/portal/session), which comes back to /billing?portal=return. When it does
// not open, the reason is said in the reader's words with a retry, never the
// backend's message.

import { useEffect, useRef, useState } from "react"
import LoginDialog from "@/components/LoginDialog"
import { useT } from "@/components/i18n/locale-provider"
import { buttonStyles } from "@/components/radar/ui"
import { Notice } from "@/components/account/ui"
import { CopyDiagnostics, diagnosticsOf } from "@/components/workspace/diagnostics"
import { createBillingPortalSession } from "@/lib/api"
import { readSession } from "@/lib/auth"
import { markPortalOpened, portalFailureKind, portalReturnURL, type PortalFailureKind } from "@/lib/billing-portal"
import { appEnv } from "@/lib/env"
import { cn } from "@/lib/utils"

type Failure = { kind: PortalFailureKind; diagnostics: string }

/** Key it by the session token, so a new sign-in starts without the last one's state. */
export function PaymentPortalButton({
  token,
  label,
  tone = "secondary",
  className,
}: {
  token: string
  label?: string
  tone?: "primary" | "secondary" | "link"
  className?: string
}) {
  const words = useT().billing
  const t = words.portal
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<Failure | null>(null)
  const [signIn, setSignIn] = useState(false)
  const attempt = useRef(0)

  // Coming back from Stripe with the browser's back button restores the page as it was: open again.
  useEffect(() => {
    const reset = (event: PageTransitionEvent) => {
      if (event.persisted) setBusy(false)
    }
    window.addEventListener("pageshow", reset)
    return () => window.removeEventListener("pageshow", reset)
  }, [])

  async function open() {
    if (busy || !token) return
    const current = ++attempt.current
    setBusy(true)
    setFailure(null)
    try {
      const { url } = await createBillingPortalSession(token, portalReturnURL(appEnv.appUrl))
      if (current !== attempt.current) return
      if (readSession()?.token !== token) {
        setBusy(false)
        return
      }
      // A missing or malformed URL is the backend's fault, not the connection's (URL throws a TypeError).
      let target: URL | null = null
      try {
        target = new URL(url)
      } catch {
        target = null
      }
      if (target?.protocol !== "https:") throw new Error("billing portal returned no https URL")
      markPortalOpened(typeof window === "undefined" ? null : window.sessionStorage)
      window.location.href = target.href
    } catch (error) {
      if (current !== attempt.current) return
      const kind = portalFailureKind(error)
      setFailure({ kind, diagnostics: kind === "other" ? diagnosticsOf(error, { action: "open billing portal" }) : "" })
      setBusy(false)
    }
  }

  const text = busy ? t.opening : label || t.manage
  return (
    <div className={cn("space-y-2", className)}>
      {tone === "link" ? (
        <button type="button" className="font-medium text-primary hover:text-primary-hover disabled:opacity-60" disabled={busy} aria-busy={busy} onClick={() => void open()}>
          {text} <span aria-hidden="true">→</span>
        </button>
      ) : (
        <button type="button" className={tone === "primary" ? buttonStyles.primary : buttonStyles.secondary} disabled={busy} aria-busy={busy} onClick={() => void open()}>
          {text}
        </button>
      )}
      {failure && (
        <Notice tone="error">
          <strong className="block font-semibold">{t.failures.title}</strong>
          <p className="mt-1">{t.failures[failure.kind]}</p>
          {failure.diagnostics && <CopyDiagnostics text={failure.diagnostics} className="mt-1 flex" />}
          {failure.kind === "auth" ? (
            <>
              <button type="button" onClick={() => setSignIn(true)} className={cn(buttonStyles.secondary, "mt-2 h-8")}>
                {words.failure.signIn}
              </button>
              <LoginDialog open={signIn} onClose={() => setSignIn(false)} />
            </>
          ) : failure.kind !== "no_customer" ? (
            <button type="button" onClick={() => void open()} disabled={busy} className={cn(buttonStyles.secondary, "mt-2 h-8")}>
              {t.retry}
            </button>
          ) : null}
        </Notice>
      )}
    </div>
  )
}
