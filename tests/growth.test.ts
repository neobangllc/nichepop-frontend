import assert from "node:assert/strict"
import { afterEach, test } from "node:test"
import { ApiError } from "../lib/api"
import {
  analyzeGrowthProfile,
  buildAskAiPromptForTask,
  diagnoseGrowth,
  enableGrowthMonitor,
  extractDomain,
  getGrowthProfile,
  getGrowthWorkspace,
  isSubscriptionRequired,
  normalizeWebsiteUrl,
  parsePushTime,
  readRoadmapReport,
  readWorkspace,
  saveGrowthProfile,
  updateGrowthMonitor,
  updateGrowthTask,
} from "../lib/api/growth"
import { isGrowthMonitor, readMonitor } from "../lib/api/report-monitors"
import { resolveOAuthReturnTo, resolveSignInDestination } from "../lib/oauth-flow"

const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
})

function mockFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
    return Promise.resolve(handler(url, init))
  }) as typeof fetch
}

function jsonResponse(data: unknown, status = 200, code = 200, msg = "ok"): Response {
  return new Response(JSON.stringify({ code, msg, data }), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

test("normalizeWebsiteUrl and extractDomain handle bare domains and URLs cleanly", () => {
  assert.equal(normalizeWebsiteUrl("pagepulse.dev"), "https://pagepulse.dev")
  assert.equal(normalizeWebsiteUrl(" https://www.pagepulse.dev/ "), "https://www.pagepulse.dev")
  assert.equal(normalizeWebsiteUrl("not-a-domain"), "")
  assert.equal(extractDomain("https://www.Pingward.com/pricing?a=1"), "pingward.com")
  assert.deepEqual(parsePushTime("9:05"), { hour: 9, minute: 5, time: "09:05" })
  assert.equal(parsePushTime(undefined, 8, 30).time, "08:30")
})

test("isSubscriptionRequired detects 402 and SUBSCRIPTION_REQUIRED error codes", () => {
  assert.equal(isSubscriptionRequired(new ApiError("payment required", 402, 402)), true)
  assert.equal(isSubscriptionRequired(new ApiError("need sub", 403, 403, { code: "SUBSCRIPTION_REQUIRED" })), true)
  assert.equal(isSubscriptionRequired(new ApiError("need sub", 403, 403, { reason: "SUBSCRIPTION_REQUIRED" })), true)
  assert.equal(isSubscriptionRequired(new ApiError("server error", 500, 500)), false)
  assert.equal(isSubscriptionRequired(new Error("generic")), false)
})

test("OAuth return paths accept /growth with query parameters for landing page URL handoff", () => {
  const dest = "/growth?url=https%3A%2F%2Fpagepulse.dev"
  assert.equal(resolveOAuthReturnTo(dest, "user"), dest)
  assert.equal(resolveSignInDestination(dest), dest)
  assert.equal(resolveOAuthReturnTo("/growth?checkout=success&activate_monitor=1", "user"), "/growth?checkout=success&activate_monitor=1")
})

test("Growth API calls hit exact /growth/* endpoints and parse defensive shapes", async () => {
  const calls: Array<{ method: string; url: string; body?: unknown }> = []

  mockFetch((url, init) => {
    const method = init?.method || "GET"
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined
    calls.push({ method, url, body })

    if (url.endsWith("/growth/profile/analyze") && method === "POST") {
      return jsonResponse({
        url: "https://pagepulse.dev",
        product_name: "PagePulse",
        one_liner: "Simple uptime monitor",
        competitors: [{ domain: "pingward.com" }, "statuscake.com"],
      })
    }
    if (url.endsWith("/growth/profile") && method === "PUT") {
      return jsonResponse({
        id: "prof_1",
        url: "https://pagepulse.dev",
        product_name: "PagePulse",
        one_liner: "Simple uptime monitor",
        competitors: ["pingward.com", "statuscake.com"],
      })
    }
    if (url.endsWith("/growth/profile") && method === "GET") {
      return jsonResponse({
        id: "prof_1",
        url: "https://pagepulse.dev",
        product_name: "PagePulse",
        one_liner: "Simple uptime monitor",
        competitors: ["pingward.com"],
      })
    }
    if (url.endsWith("/growth/diagnose") && method === "POST") {
      return jsonResponse({
        profile: { id: "prof_1", url: "https://pagepulse.dev", product_name: "PagePulse", one_liner: "Simple uptime monitor", competitors: ["pingward.com"] },
        day: 1,
        total_days: 90,
        stage: "launch",
        mix_label: "70% 社媒截流 + 30% 长尾页",
        today_tasks: [
          {
            id: "task_1",
            type: "social_reply",
            title: "Reddit lead",
            status: "pending",
            source_url: "https://reddit.com/r/SaaS/1",
            payload: { platform: "reddit", reply_draft: "Hey there", ask_ai_prompt: "Rewrite warmly" },
          },
        ],
        weekly_tasks: [],
        completed_tasks: [],
      })
    }
    if (url.includes("/growth/workspace") && method === "GET") {
      return jsonResponse({
        profile: { id: "prof_1", url: "https://pagepulse.dev", product_name: "PagePulse", one_liner: "Simple uptime monitor", competitors: ["pingward.com"] },
        day: 1,
        total_days: 90,
        stage: "launch",
        stats: { completed_tasks: 1, replied_leads: 1, published_seo_pages: 0 },
        today_tasks: [],
        weekly_tasks: [],
        completed_tasks: [],
      })
    }
    if (url.endsWith("/growth/tasks/task_1") && method === "PATCH") {
      return jsonResponse({
        task: { id: "task_1", type: "social_reply", title: "Reddit lead", status: "skipped", payload: {} },
        replacement_task: { id: "task_2", type: "social_reply", title: "Replacement lead", status: "pending", payload: { platform: "x" } },
      })
    }
    if (url.endsWith("/growth/monitor/enable") && method === "POST") {
      return jsonResponse({
        id: "mon_1",
        enabled: true,
        status: "active",
        channels: ["email", "feishu"],
        time: "09:00",
        hour: 9,
        minute: 0,
        timezone: "Asia/Shanghai",
      })
    }
    if (url.endsWith("/growth/monitor") && method === "PATCH") {
      return jsonResponse({
        id: "mon_1",
        enabled: false,
        status: "paused",
        channels: ["email"],
        time: "10:00",
        hour: 10,
        minute: 0,
        timezone: "Asia/Shanghai",
      })
    }
    return jsonResponse(null, 404, 404, "not found")
  })

  const analyzed = await analyzeGrowthProfile("pagepulse.dev", "zh")
  assert.equal(analyzed.product_name, "PagePulse")
  assert.deepEqual(analyzed.competitors, ["pingward.com", "statuscake.com"])

  const saved = await saveGrowthProfile({
    url: "pagepulse.dev",
    product_name: "PagePulse",
    one_liner: "Simple uptime monitor",
    competitors: ["pingward.com", "statuscake.com"],
    locale: "zh",
  })
  assert.equal(saved.id, "prof_1")

  const profile = await getGrowthProfile()
  assert.equal(profile?.product_name, "PagePulse")

  const diagnosed = await diagnoseGrowth({ profile_id: "prof_1", locale: "zh" })
  assert.equal(diagnosed.today_tasks.length, 1)
  assert.equal(buildAskAiPromptForTask(diagnosed.today_tasks[0], diagnosed.profile, "zh"), "Rewrite warmly")

  const ws = await getGrowthWorkspace("zh")
  assert.equal(ws?.stats.replied_leads, 1)

  const skipped = await updateGrowthTask("task_1", { status: "skipped" }, "zh")
  assert.equal(skipped.replacement_task?.id, "task_2")

  const enabled = await enableGrowthMonitor({
    channels: ["email", "feishu"],
    time: "09:00",
    hour: 9,
    minute: 0,
    timezone: "Asia/Shanghai",
    locale: "zh",
  })
  assert.equal(enabled.enabled, true)
  assert.equal(enabled.time, "09:00")

  const patched = await updateGrowthMonitor({ channels: ["email"], time: "10:00", status: "paused" })
  assert.equal(patched.status, "paused")
  assert.equal(patched.time, "10:00")

  assert.equal(calls.length, 8)
})

test("readWorkspace partitions flat tasks array and readRoadmapReport parses growth_roadmap", () => {
  const ws = readWorkspace({
    profile: { url: "https://demo.app", product_name: "Demo", one_liner: "Demo app", competitors: [] },
    tasks: [
      { id: "t1", type: "social_reply", title: "Lead 1", status: "pending", payload: {} },
      { id: "t2", type: "seo_page", title: "SEO 1", status: "pending", payload: { keyword: "demo alt" } },
      { id: "t3", type: "backlink_promo", title: "Dir 1", status: "completed", payload: {} },
    ],
  })
  assert.equal(ws.today_tasks.length, 1)
  assert.equal(ws.weekly_tasks.length, 1)
  assert.equal(ws.completed_tasks.length, 1)

  const roadmap = readRoadmapReport({
    id: "rpt_g1",
    subject: "Demo",
    stage: "launch",
    summary: "Focus on social intercept first",
    metrics: [{ label: "DR", value: "12", tone: "warn" }],
    do_list: ["Reply to complaints"],
    dont_list: ["Skip head terms"],
    phases: [{ phase: "Phase 1", days: "Day 1-30", focus: "First 50 users", goals: ["Ship 4 pages"] }],
  })
  assert.equal(roadmap?.kind, "growth_roadmap")
  assert.equal(roadmap?.do_list.length, 1)
  assert.equal(roadmap?.phases.length, 1)
})

test("readMonitor and isGrowthMonitor detect Growth-created monitors", () => {
  const growthMon = readMonitor({
    id: "rmon_g1",
    name: "Growth Daily",
    source: "growth",
    settings: { question: "Daily growth tasks", channels: ["email"], hour: 9, minute: 0 },
  })
  const normalMon = readMonitor({
    id: "rmon_n1",
    name: "Custom monitor",
    settings: { question: "Watch competitor", channels: ["email"], hour: 9, minute: 0 },
  })
  assert.equal(isGrowthMonitor(growthMon), true)
  assert.equal(isGrowthMonitor(normalMon), false)
})
