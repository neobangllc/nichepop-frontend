import test from "node:test"
import assert from "node:assert/strict"
import {
  buildAdminRedirects,
  formatCostUsd,
  formatDurationMs,
  formatPricePerMtok,
  formatTokensCompact,
  formatTokensExact,
  sumTokens,
  validatePricingForm,
} from "../lib/admin-costs-format"
import {
  buildCostQuery,
  deleteAdminCostPricing,
  getAdminCostConversationDetail,
  getAdminCostOverview,
  getAdminCostPricing,
  getAdminCostRunDetail,
  listAdminCostAccounts,
  listAdminCostConversations,
  listAdminCostMonitors,
  listAdminCostReports,
  listAdminCostRuns,
  recalculateAdminCosts,
  upsertAdminCostPricing,
} from "../lib/api/admin-costs"
import { switchLocalePath } from "../lib/i18n"

test("formatCostUsd preserves micro-dollar precision and formats larger amounts", () => {
  assert.equal(formatCostUsd(null), "—")
  assert.equal(formatCostUsd(undefined), "—")
  assert.equal(formatCostUsd(Number.NaN), "—")
  assert.equal(formatCostUsd(0), "$0.00")
  assert.equal(formatCostUsd(-0), "$0.00")
  assert.equal(formatCostUsd(0.000045), "$0.000045")
  assert.equal(formatCostUsd(0.0012), "$0.0012")
  assert.equal(formatCostUsd(0.001234), "$0.001234")
  assert.equal(formatCostUsd(0.0425), "$0.0425")
  assert.equal(formatCostUsd(1.5), "$1.50")
  assert.equal(formatCostUsd(1234.567), "$1,234.57")
  assert.equal(formatCostUsd(-0.0025), "-$0.0025")
})

test("formatPricePerMtok formats USD per 1M tokens cleanly", () => {
  assert.equal(formatPricePerMtok(null), "—")
  assert.equal(formatPricePerMtok(0), "$0")
  assert.equal(formatPricePerMtok(0.075), "$0.075")
  assert.equal(formatPricePerMtok(0.15), "$0.15")
  assert.equal(formatPricePerMtok(2.5), "$2.50")
  assert.equal(formatPricePerMtok(15), "$15.00")
})

test("token and duration formatters handle compact, exact, and edge inputs", () => {
  assert.equal(formatTokensCompact(null), "—")
  assert.equal(formatTokensCompact(850), "850")
  assert.equal(formatTokensCompact(12_400), "12.4K")
  assert.equal(formatTokensCompact(1_850_000), "1.85M")
  assert.equal(formatTokensCompact(2_000_000_000), "2B")
  assert.equal(formatTokensExact(1234567), "1,234,567")
  assert.equal(sumTokens(100, 50, 25), 175)
  assert.equal(sumTokens(null, 20, undefined), 20)

  assert.equal(formatDurationMs(320), "320ms")
  assert.equal(formatDurationMs(1450), "1.45s")
  assert.equal(formatDurationMs(65_000), "1m 5s")
  assert.equal(formatDurationMs(-1), "—")
})

test("validatePricingForm enforces non-negative numbers and defaults", () => {
  assert.deepEqual(
    validatePricingForm({
      match: "  deepseekv4flash  ",
      inputUsd: "0.14",
      cachedInputUsd: "",
      outputUsd: "0.28",
      source: "  ",
      recalculate: true,
    }),
    {
      ok: true,
      payload: {
        match: "deepseekv4flash",
        input_usd_per_mtok: 0.14,
        cached_input_usd_per_mtok: 0,
        output_usd_per_mtok: 0.28,
        source: "manual",
        recalculate: true,
      },
    },
  )

  assert.deepEqual(
    validatePricingForm({
      match: "free-model",
      inputUsd: "0",
      cachedInputUsd: "0",
      outputUsd: "0",
      source: "promo",
      recalculate: false,
    }),
    {
      ok: true,
      payload: {
        match: "free-model",
        input_usd_per_mtok: 0,
        cached_input_usd_per_mtok: 0,
        output_usd_per_mtok: 0,
        source: "promo",
        recalculate: false,
      },
    },
  )

  assert.deepEqual(
    validatePricingForm({ match: "  ", inputUsd: "1", cachedInputUsd: "0", outputUsd: "1", source: "", recalculate: true }),
    { ok: false, error: "match_required" },
  )
  assert.deepEqual(
    validatePricingForm({ match: "m", inputUsd: "-1", cachedInputUsd: "0", outputUsd: "1", source: "", recalculate: true }),
    { ok: false, error: "input_invalid" },
  )
  assert.deepEqual(
    validatePricingForm({ match: "m", inputUsd: "1", cachedInputUsd: "abc", outputUsd: "1", source: "", recalculate: true }),
    { ok: false, error: "cached_input_invalid" },
  )
  assert.deepEqual(
    validatePricingForm({ match: "m", inputUsd: "1", cachedInputUsd: "0", outputUsd: "", source: "", recalculate: true }),
    { ok: false, error: "output_invalid" },
  )
})

test("buildCostQuery serializes non-empty params and explicit booleans", () => {
  assert.equal(buildCostQuery(undefined), "")
  assert.equal(
    buildCostQuery({
      days: 30,
      query: "  alice@example.com ",
      from: "",
      to: undefined,
      include_guest: false,
      guest_only: true,
      page: 2,
    }),
    "?days=30&query=alice%40example.com&include_guest=false&guest_only=true&page=2",
  )
})

test("admin redirect rules serve /admin/costs locally while forwarding other /admin paths", () => {
  assert.deepEqual(buildAdminRedirects(""), [])
  const rules = buildAdminRedirects("https://admin.nichepop.app/")
  assert.equal(rules.length, 2)
  assert.equal(rules[0].source, "/admin")
  assert.equal(rules[0].destination, "https://admin.nichepop.app")

  // Verify the negative-lookahead segment matches non-costs paths and rejects /admin/costs
  const pattern = /^\/admin\/((?!costs(?:\/|$)).*)$/
  assert.equal(pattern.test("/admin/costs"), false)
  assert.equal(pattern.test("/admin/costs/details"), false)
  assert.equal(pattern.test("/admin/users"), true)
  assert.equal(pattern.test("/admin/users/123"), true)
  assert.equal(pattern.test("/admin/costs-archive"), true)

  // Language switching keeps /admin/costs on the same URL
  assert.equal(switchLocalePath("/admin/costs", "zh"), null)
  assert.equal(switchLocalePath("/admin/costs", "en"), null)
})

test("admin cost API client hits published /admin/costs/* contracts with auth headers", async () => {
  const calls: Array<{ url: string; method: string; auth: string | null; body: unknown }> = []
  const originalFetch = globalThis.fetch

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers)
    calls.push({
      url: String(input),
      method: init?.method || "GET",
      auth: headers.get("Authorization"),
      body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
    })
    return new Response(JSON.stringify({ code: 200, data: { ok: true } }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    })
  }) as typeof fetch

  try {
    await getAdminCostOverview("tok-1", { days: 30, user_id: "u-1" })
    await listAdminCostAccounts("tok-1", { days: 30, include_guest: true, sort: "total_usd", page: 1, limit: 20 })
    await listAdminCostConversations("tok-1", { days: 7, user_id: "u-1", guest_only: false, sort: "last_at", page: 2, limit: 20 })
    await getAdminCostConversationDetail("tok-1", "conv/1")
    await listAdminCostReports("tok-1", { days: 30, query: "seo", page: 1, limit: 20 })
    await listAdminCostMonitors("tok-1", { days: 90, page: 1, limit: 20 })
    await listAdminCostRuns("tok-1", { report_id: "rep-1", only_unpriced: true, limit: 100 })
    await getAdminCostRunDetail("tok-1", 42)
    await getAdminCostPricing("tok-1")
    await upsertAdminCostPricing("tok-1", {
      match: " deepseekv4flash ",
      input_usd_per_mtok: 0.14,
      cached_input_usd_per_mtok: 0.014,
      output_usd_per_mtok: 0.28,
      source: "manual",
      recalculate: true,
    })
    await deleteAdminCostPricing("tok-1", "deepseekv4flash")
    await recalculateAdminCosts("tok-1", { only_unpriced: true })
  } finally {
    globalThis.fetch = originalFetch
  }

  assert.equal(calls.length, 12)
  assert.ok(calls.every((c) => c.auth === "Bearer tok-1"))
  assert.ok(calls[0].url.endsWith("/admin/costs/overview?days=30&user_id=u-1"))
  assert.ok(calls[1].url.endsWith("/admin/costs/accounts?days=30&include_guest=true&sort=total_usd&page=1&limit=20"))
  assert.ok(calls[2].url.endsWith("/admin/costs/conversations?days=7&user_id=u-1&guest_only=false&sort=last_at&page=2&limit=20"))
  assert.ok(calls[3].url.endsWith("/admin/costs/conversations/conv%2F1"))
  assert.ok(calls[4].url.endsWith("/admin/costs/reports?days=30&query=seo&page=1&limit=20"))
  assert.ok(calls[5].url.endsWith("/admin/costs/monitors?days=90&page=1&limit=20"))
  assert.ok(calls[6].url.endsWith("/admin/costs/runs?report_id=rep-1&only_unpriced=true&limit=100"))
  assert.ok(calls[7].url.endsWith("/admin/costs/runs/42"))
  assert.ok(calls[8].url.endsWith("/admin/costs/pricing"))
  assert.equal(calls[9].method, "PUT")
  assert.deepEqual(calls[9].body, {
    match: "deepseekv4flash",
    input_usd_per_mtok: 0.14,
    cached_input_usd_per_mtok: 0.014,
    output_usd_per_mtok: 0.28,
    source: "manual",
    recalculate: true,
  })
  assert.equal(calls[10].method, "DELETE")
  assert.ok(calls[10].url.endsWith("/admin/costs/pricing?match=deepseekv4flash"))
  assert.equal(calls[11].method, "POST")
  assert.ok(calls[11].url.endsWith("/admin/costs/recalculate"))
  assert.deepEqual(calls[11].body, { only_unpriced: true })
})
