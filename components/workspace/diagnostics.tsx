"use client"

import { useState } from "react"
import { Check, Copy } from "lucide-react"
import { useT } from "@/components/i18n/locale-provider"
import { ApiError } from "@/lib/api"
import { diagnosticsPage, scrubDiagnostics } from "@/lib/diagnostics"
import { cn } from "@/lib/utils"

/**
 * What support needs about a failure (#190): the request ID, the status, the backend's code and its
 * own message. Never shown on the page: the reader copies it with CopyDiagnostics.
 */
export function diagnosticsOf(error: unknown, extra: Record<string, string | number | undefined> = {}): string {
  const lines: [string, unknown][] = Object.entries(extra)
  if (error instanceof ApiError) {
    lines.push(["request_id", error.requestId], ["status", error.status], ["code", error.code], ["reason", error.reason], ["message", error.message])
    const code = (error.data as { code?: unknown } | null | undefined)?.code
    if (typeof code === "string") lines.push(["error_code", code])
  } else if (error instanceof Error) {
    lines.push(["error", `${error.name}: ${error.message}`])
  }
  return lines.filter(([, value]) => value !== undefined && value !== "").map(([key, value]) => `${key}: ${value}`).join("\n")
}

/**
 * A small link that copies a failure's details for support. The details go to the console as well,
 * so nothing technical is shown on the page itself.
 */
export function CopyDiagnostics({ text, className, words }: { text: string; className?: string; words?: { copyDiagnostics: string; diagnosticsCopied: string } }) {
  const common = useT().common
  const t = words ?? common
  const [copied, setCopied] = useState(false)
  const [shown, setShown] = useState("")
  // When the problem was shown: for a live failure that is when it happened, not when it is copied.
  const [seen] = useState(() => new Date().toISOString())
  if (!text) return null
  const copy = async () => {
    // The path only: a query may carry a one-time sign-in code (/login?code=…). A run or a conversation is named in the text itself.
    const full = scrubDiagnostics(`${text}\npage: ${diagnosticsPage(window.location.pathname)}\nshown: ${seen}\ncopied: ${new Date().toISOString()}`)
    console.info("[nichepop] diagnostics\n" + full)
    try {
      await navigator.clipboard.writeText(full)
      setCopied(true)
      setTimeout(() => setCopied(false), 2500)
    } catch {
      // No clipboard (plain http, permission denied): the reader asked for it, so it is shown to select.
      setShown(full)
    }
  }
  if (shown) {
    return <textarea readOnly value={shown} rows={4} onFocus={(event) => event.currentTarget.select()} className={cn("w-full max-w-sm rounded-md border border-border bg-card p-2 font-mono text-[11px] text-muted-foreground", className)} />
  }
  return (
    <button
      type="button"
      onClick={() => void copy()}
      className={cn("inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-muted-foreground underline-offset-2 hover:text-foreground hover:underline", className)}
    >
      {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
      {copied ? t.diagnosticsCopied : t.copyDiagnostics}
    </button>
  )
}
