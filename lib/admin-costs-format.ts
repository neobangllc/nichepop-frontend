/**
 * Pure formatting and validation helpers for the Admin Cost Breakdown page.
 * Kept free of React and path aliases so unit tests can import it directly.
 */

/**
 * Formats USD cost values with adaptive precision so small LLM / third-party API
 * charges (e.g. $0.000125) are never rounded away to $0.00.
 */
export function formatCostUsd(value?: number | null): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—"
  if (Object.is(value, -0) || value === 0) return "$0.00"

  const sign = value < 0 ? "-" : ""
  const abs = Math.abs(value)

  if (abs >= 1) {
    return `${sign}$${new Intl.NumberFormat("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(abs)}`
  }

  if (abs >= 0.01) {
    return `${sign}$${abs.toFixed(4)}`
  }

  if (abs >= 0.0001) {
    return `${sign}$${trimTrailingZeros(abs.toFixed(6), 4)}`
  }

  return `${sign}$${trimTrailingZeros(abs.toFixed(8), 6)}`
}

/** Formats USD per 1M tokens (e.g. $0.15, $0.075, $2.50). */
export function formatPricePerMtok(value?: number | null): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—"
  if (value === 0) return "$0"
  const abs = Math.abs(value)
  const sign = value < 0 ? "-" : ""
  if (abs >= 1) {
    return `${sign}$${trimTrailingZeros(abs.toFixed(4), 2)}`
  }
  return `${sign}$${trimTrailingZeros(abs.toFixed(6), 2)}`
}

function trimTrailingZeros(fixed: string, minDecimals: number): string {
  const dot = fixed.indexOf(".")
  if (dot === -1) return fixed
  const intPart = fixed.slice(0, dot)
  let frac = fixed.slice(dot + 1)
  while (frac.length > minDecimals && frac.endsWith("0")) {
    frac = frac.slice(0, -1)
  }
  return frac.length > 0 ? `${intPart}.${frac}` : intPart
}

/** Formats token counts in compact form (850, 12.4K, 1.85M). */
export function formatTokensCompact(value?: number | null): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—"
  const abs = Math.abs(value)
  const sign = value < 0 ? "-" : ""
  if (abs >= 1_000_000_000) return `${sign}${trimTrailingZeros((abs / 1_000_000_000).toFixed(2), 0)}B`
  if (abs >= 1_000_000) return `${sign}${trimTrailingZeros((abs / 1_000_000).toFixed(2), 0)}M`
  if (abs >= 1_000) return `${sign}${trimTrailingZeros((abs / 1_000).toFixed(1), 0)}K`
  return `${sign}${Math.round(abs).toLocaleString("en-US")}`
}

/** Formats exact integer token counts with thousands separators. */
export function formatTokensExact(value?: number | null): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—"
  return Math.round(value).toLocaleString("en-US")
}

/** Computes total tokens from input + cached input + output. */
export function sumTokens(input?: number | null, cached?: number | null, output?: number | null): number {
  return (input || 0) + (cached || 0) + (output || 0)
}

/** Formats millisecond durations cleanly (320ms, 1.45s, 2m 5s). */
export function formatDurationMs(value?: number | null): string {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return "—"
  if (value < 1000) return `${Math.round(value)}ms`
  if (value < 60_000) return `${trimTrailingZeros((value / 1000).toFixed(2), 1)}s`
  const minutes = Math.floor(value / 60_000)
  const seconds = Math.round((value % 60_000) / 1000)
  return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`
}

export interface PricingFormInput {
  match: string
  inputUsd: string
  cachedInputUsd: string
  outputUsd: string
  source: string
  recalculate: boolean
}

export type PricingValidationError =
  | "match_required"
  | "input_invalid"
  | "cached_input_invalid"
  | "output_invalid"

export interface ParsedPricingPayload {
  match: string
  input_usd_per_mtok: number
  cached_input_usd_per_mtok: number
  output_usd_per_mtok: number
  source: string
  recalculate: boolean
}

function parseNonNegativeNumber(raw: string): number | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  const num = Number(trimmed)
  if (!Number.isFinite(num) || num < 0) return null
  return num
}

export function validatePricingForm(
  form: PricingFormInput,
): { ok: true; payload: ParsedPricingPayload } | { ok: false; error: PricingValidationError } {
  const match = form.match.trim()
  if (!match) return { ok: false, error: "match_required" }

  const input = parseNonNegativeNumber(form.inputUsd)
  if (input === null) return { ok: false, error: "input_invalid" }

  const cached = form.cachedInputUsd.trim() === "" ? 0 : parseNonNegativeNumber(form.cachedInputUsd)
  if (cached === null) return { ok: false, error: "cached_input_invalid" }

  const output = parseNonNegativeNumber(form.outputUsd)
  if (output === null) return { ok: false, error: "output_invalid" }

  return {
    ok: true,
    payload: {
      match,
      input_usd_per_mtok: input,
      cached_input_usd_per_mtok: cached,
      output_usd_per_mtok: output,
      source: form.source.trim() || "manual",
      recalculate: form.recalculate,
    },
  }
}

/**
 * Returns the Next.js redirect rules for `/admin` so `/admin/costs` is served locally
 * while `/admin` and all other `/admin/*` paths continue forwarding to `NEXT_PUBLIC_ADMIN_URL`.
 */
export function buildAdminRedirects(adminUrl: string): Array<{ source: string; destination: string; permanent: false }> {
  const normalized = adminUrl.trim().replace(/\/+$/, "")
  if (!normalized) return []
  return [
    { source: "/admin", destination: normalized, permanent: false },
    { source: "/admin/:path((?!costs(?:/|$)).*)", destination: `${normalized}/:path`, permanent: false },
  ]
}
