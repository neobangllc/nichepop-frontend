import assert from "node:assert/strict"
import { afterEach, test } from "node:test"
import { ApiError } from "../lib/api"
import {
  analyzeGrowthProfile,
  buildAskAiPromptForTask,
  channelsListToMonitorChannel,
  diagnoseGrowth,
  enableGrowthMonitor,
  extractDomain,
  formatStageMix,
  getGrowthProfile,
  getGrowthWorkspace,
  isSubscriptionRequired,
  normalizeWebsiteUrl,
  parsePushTime,
  readRoadmap,
  saveGrowthProfile,
  updateGrowthMonitor,
  updateGrowthTask,
} from "../lib/api/growth"
import { getAnyReport } from "../lib/api/report-list"
import { isGrowthMonitor, readMonitor } from "../lib/api/report-monitors"
import { getSharedReport, shareReport } from "../lib/api/reports"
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

/** Exact backend httpresp envelope (`code: 0, msg: "ok"` on HTTP 200). */
function backendOk(data: unknown): Response {
  return new Response(JSON.stringify({ code: 0, msg: "ok", data }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  })
}

function backendError(status: number, code: number, msg: string, data: unknown = null): Response {
  return new Response(JSON.stringify({ code, msg, data }), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

/* ---------- Exact backend fixtures from growth_api_contract.md (c9d7270) ---------- */

const FIXTURE_PROFILE = {
  id: "gprof_2d7892cf-5ac1-42ed-8e99-02b2f8e9d62f",
  user_id: "u-gw-1",
  url: "https://nichepop.app",
  domain: "nichepop.app",
  name: "NichePop",
  summary: "90-day social + SEO growth copilot",
  competitors: ["ahrefs.com", "semrush.com"],
  goal: "first_users",
  current_stage: "stage_1_launch",
  plan_started_at: "2026-12-21T05:55:46Z",
  latest_report_id: "rpt_79184fa8-f2ec-440b-9185-379aa0ed755e",
  created_at: "2026-12-21T05:55:46Z",
  updated_at: "2026-12-21T05:55:47Z",
}

const FIXTURE_STAGE = {
  code: "stage_1_launch",
  label: "起步期",
  subtitle: "冷启动获客：优先公域高意向求替代/吐槽帖拿首批用户，同步铺设首批低竞争长尾页",
  ratio: { social: 70, seo: 30 },
  summary_line:
    "当前处于起步期（排名词 0 / 估算月流量 0 / 社媒提及 0），建议 70% 公域社媒高意向互动 + 30% 低竞争长尾页与高质量外链。",
}

const FIXTURE_ROADMAP = {
  id: "rpt_79184fa8-f2ec-440b-9185-379aa0ed755e",
  kind: "growth_roadmap",
  headline: "NichePop 90 天增长诊断：起步期（社媒 70% / SEO 30%）",
  product_name: "NichePop",
  domain: "nichepop.app",
  stage: FIXTURE_STAGE,
  criteria: "当前暂未检测到有效搜索收录与品牌社媒提及数据，按新站起步期规则自动判定为起步期。",
  metrics: {
    organic_keywords: 0,
    monthly_traffic: 0,
    social_mentions: 0,
    competitor_mentions: 12,
    data_source: "fallback",
    collected_at: "2026-12-21T05:55:46Z",
  },
  do_list: ["每天回复 2-3 条竞品求替代帖", "上线低竞争对比长尾页"],
  dont_list: ["起步期不要写泛泛行业科普文"],
  phases: [
    {
      phase: 1,
      days: "Day 1-30",
      title: "公域冷启动拿首批用户",
      focus: "每天 3 条高意向任务：竞品求替代拦截 + 首批启动目录外链",
      milestones: ["拿到首批 20 个试用用户", "上线 4 个对比落地页"],
    },
  ],
  action_cards: [
    {
      task_id: "gtask_f5aaec20-1e79-4c2c-bc62-d90e046408eb",
      bucket: "today",
      type: "social_reply",
      title: "在 Reddit 回复寻找「Ahrefs 替代品」的高意向帖",
      why: "明确带有切换预算与痛点",
    },
  ],
  generated_at: "2026-12-21T05:55:46Z",
}

const FIXTURE_SOCIAL_TASK = {
  id: "gtask_f5aaec20-1e79-4c2c-bc62-d90e046408eb",
  product_id: FIXTURE_PROFILE.id,
  stage: "stage_1_launch",
  scheduled_date: "2026-12-21",
  bucket: "today",
  type: "social_reply",
  title: "在 Reddit 回复寻找「Ahrefs 替代品」的高意向帖",
  why: "Reddit 上求 Ahrefs 替代品的帖子通常带有明确切换预算与痛点",
  status: "todo",
  dedup_key: "social_reply:dc95179a73f38d03c4d3ec3f",
  completed_at: null,
  result_url: "",
  payload: {
    platform: "reddit",
    intent_tag: "competitor_alternative",
    source_url: "https://www.reddit.com/search/?q=Ahrefs+alternative&sort=new",
    source_summary: "用户吐槽 Ahrefs 涨价，求轻量替代方案",
    reply_draft: "Totally feel this — ...",
    keyword: "",
    search_volume: 0,
    difficulty: 0,
    page_type: "",
    suggested_title: "",
    pain_quotes: ["「有没有比 Ahrefs 更轻量、上手更快的选择？」"],
    channel_name: "",
    submission_url: "",
    promo_copy: "",
    expected_benefit: "",
    ask_ai_prompt: "帮我围绕 NichePop 重写这条 Reddit 回复",
  },
}

const FIXTURE_SEO_TASK = {
  id: "gtask_seo_1",
  product_id: FIXTURE_PROFILE.id,
  stage: "stage_1_launch",
  scheduled_date: "2026-12-21",
  bucket: "weekly",
  type: "seo_page",
  title: "上线 Ahrefs Alternative 对比页",
  why: "低竞争高转化长尾词",
  status: "todo",
  dedup_key: "seo_page:ahrefs-alt",
  completed_at: null,
  result_url: "",
  payload: {
    platform: "",
    intent_tag: "",
    source_url: "",
    source_summary: "",
    reply_draft: "",
    keyword: "ahrefs alternative for indie hackers",
    search_volume: 880,
    difficulty: 19,
    page_type: "comparison",
    suggested_title: "Best Ahrefs Alternative for Indie Hackers (2026)",
    pain_quotes: ["Ahrefs pricing is way too high for solo founders"],
    channel_name: "",
    submission_url: "",
    promo_copy: "",
    expected_benefit: "",
    ask_ai_prompt: "帮我写 ahrefs alternative 对比页大纲",
  },
}

const FIXTURE_STATS = {
  completed_tasks: 1,
  replied_posts: 1,
  seo_pages_planned: 2,
  day1_completed: 1,
  day1_total: 3,
}

test("helper utilities normalize URLs, domains, push times, channels, and stage mix", () => {
  assert.equal(normalizeWebsiteUrl("nichepop.app"), "https://nichepop.app")
  assert.equal(normalizeWebsiteUrl("not-a-domain"), "")
  assert.equal(extractDomain("https://www.Ahrefs.com/pricing"), "ahrefs.com")
  assert.deepEqual(parsePushTime("9:05"), { hour: 9, minute: 5, time: "09:05" })
  assert.equal(channelsListToMonitorChannel(["email", "feishu"]), "both")
  assert.equal(channelsListToMonitorChannel(["feishu"]), "feishu")
  assert.equal(channelsListToMonitorChannel(["email"]), "email")
  assert.equal(formatStageMix(FIXTURE_STAGE, "zh"), "70% 社媒截流 + 30% 长尾页")
})

test("OAuth return paths accept /growth with query parameters for landing handoff & checkout return", () => {
  const dest = "/growth?url=https%3A%2F%2Fnichepop.app"
  assert.equal(resolveOAuthReturnTo(dest, "user"), dest)
  assert.equal(resolveSignInDestination(dest), dest)
  assert.equal(
    resolveOAuthReturnTo("/growth?checkout=success&activate_monitor=1", "user"),
    "/growth?checkout=success&activate_monitor=1",
  )
})

test("1:1 contract — all 8 /api/v1/growth/* endpoints serialize exact bodies and unwrap exact responses", async () => {
  const calls: Array<{ method: string; url: string; body?: Record<string, unknown> }> = []
  let profileStage = 0

  mockFetch((url, init) => {
    const method = init?.method || "GET"
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : undefined
    calls.push({ method, url, body })

    if (url.endsWith("/growth/profile") && method === "GET") {
      profileStage += 1
      return backendOk({ profile: profileStage === 1 ? null : FIXTURE_PROFILE })
    }
    if (url.endsWith("/growth/profile/analyze") && method === "POST") {
      return backendOk({
        url: "https://nichepop.app",
        name: "NichePop",
        summary: "90-day social + SEO growth copilot",
        suggested_competitors: ["ahrefs.com", "semrush.com"],
        degraded: true,
      })
    }
    if (url.endsWith("/growth/profile") && method === "PUT") {
      return backendOk({ profile: FIXTURE_PROFILE })
    }
    if (url.endsWith("/growth/diagnose") && method === "POST") {
      return backendOk({
        profile: FIXTURE_PROFILE,
        report_id: FIXTURE_ROADMAP.id,
        roadmap: FIXTURE_ROADMAP,
        tasks: [FIXTURE_SOCIAL_TASK, FIXTURE_SEO_TASK],
        steps: [
          { key: "profile_context", label: "读取产品档案", status: "done", detail: "NichePop" },
          { key: "seo_metrics", label: "检索搜索收录与流量", status: "degraded", detail: "fallback" },
        ],
      })
    }
    if (url.endsWith("/growth/workspace") && method === "GET") {
      return backendOk({
        profile: FIXTURE_PROFILE,
        day_number: 1,
        stage: FIXTURE_STAGE,
        stats: FIXTURE_STATS,
        latest_report_id: FIXTURE_ROADMAP.id,
        roadmap: FIXTURE_ROADMAP,
        today_tasks: [FIXTURE_SOCIAL_TASK],
        weekly_tasks: [FIXTURE_SEO_TASK],
        completed_tasks: [],
        monitor: {
          enabled: false,
          monitor_id: "",
          channel: "",
          schedule_time: "09:00",
          next_run_at: null,
          subscription_required: true,
        },
      })
    }
    if (url.endsWith(`/growth/tasks/${FIXTURE_SOCIAL_TASK.id}`) && method === "PATCH") {
      if (body?.status === "done") {
        return backendOk({
          task: { ...FIXTURE_SOCIAL_TASK, status: "done", result_url: "https://reddit.com/r/SaaS/comment/1", completed_at: "2026-12-21T06:00:00Z" },
          replacement_task: null,
          stats: { ...FIXTURE_STATS, completed_tasks: 2, replied_posts: 2, day1_completed: 2 },
        })
      }
      return backendOk({
        task: { ...FIXTURE_SOCIAL_TASK, status: "skipped" },
        replacement_task: { ...FIXTURE_SOCIAL_TASK, id: "gtask_replacement_2", title: "补位高意向帖" },
        stats: FIXTURE_STATS,
      })
    }
    if (url.endsWith("/growth/monitor/enable") && method === "POST") {
      return backendOk({
        monitor: {
          enabled: true,
          monitor_id: "rcfg_01j",
          channel: "both",
          schedule_time: "09:00",
          timezone: "Asia/Shanghai",
          next_run_at: "2026-12-22T01:00:00Z",
          subscription_required: false,
        },
      })
    }
    if (url.endsWith("/growth/monitor") && method === "PATCH") {
      return backendOk({
        monitor: {
          enabled: false,
          monitor_id: "rcfg_01j",
          channel: "email",
          schedule_time: "10:30",
          timezone: "Asia/Shanghai",
          next_run_at: null,
          subscription_required: false,
        },
      })
    }
    return backendError(404, 404, "not found")
  })

  // 1. GET /growth/profile (un-onboarded -> null, then onboarded -> ProductProfile)
  assert.equal(await getGrowthProfile(), null)
  const existingProfile = await getGrowthProfile()
  assert.equal(existingProfile?.name, "NichePop")
  assert.equal(existingProfile?.latest_report_id, FIXTURE_ROADMAP.id)

  // 2. POST /growth/profile/analyze -> exact { url }
  const analyzed = await analyzeGrowthProfile("nichepop.app")
  assert.deepEqual(calls[2].body, { url: "https://nichepop.app" })
  assert.equal(analyzed.name, "NichePop")
  assert.deepEqual(analyzed.suggested_competitors, ["ahrefs.com", "semrush.com"])
  assert.equal(analyzed.degraded, true)

  // 3. PUT /growth/profile -> exact { url, name, summary, competitors, goal }
  const saved = await saveGrowthProfile({
    url: "https://nichepop.app",
    name: "NichePop",
    summary: "90-day social + SEO growth copilot",
    competitors: ["ahrefs.com", "semrush.com"],
    goal: "first_users",
  })
  assert.deepEqual(calls[3].body, {
    url: "https://nichepop.app",
    name: "NichePop",
    summary: "90-day social + SEO growth copilot",
    competitors: ["ahrefs.com", "semrush.com"],
    goal: "first_users",
  })
  assert.equal(saved.id, FIXTURE_PROFILE.id)

  // 4. POST /growth/diagnose -> exact { force_refresh }
  const diagnosed = await diagnoseGrowth({ force_refresh: false })
  assert.deepEqual(calls[4].body, { force_refresh: false })
  assert.equal(diagnosed.report_id, FIXTURE_ROADMAP.id)
  assert.equal(diagnosed.steps.length, 2)
  assert.equal(diagnosed.tasks.length, 2)

  // 5. GET /growth/workspace -> exact WorkspaceResponse fields
  const ws = await getGrowthWorkspace()
  assert.equal(ws?.day_number, 1)
  assert.equal(ws?.stage?.code, "stage_1_launch")
  assert.deepEqual(ws?.stage?.ratio, { social: 70, seo: 30 })
  assert.equal(ws?.stats.replied_posts, 1)
  assert.equal(ws?.stats.seo_pages_planned, 2)
  assert.equal(ws?.stats.day1_completed, 1)
  assert.equal(ws?.stats.day1_total, 3)
  assert.equal(ws?.latest_report_id, FIXTURE_ROADMAP.id)
  assert.equal(ws?.today_tasks[0].status, "todo")
  assert.equal(ws?.today_tasks[0].payload.intent_tag, "competitor_alternative")
  assert.equal(ws?.weekly_tasks[0].payload.difficulty, 19)
  assert.equal(ws?.monitor.subscription_required, true)
  assert.equal(
    buildAskAiPromptForTask(ws!.today_tasks[0], ws!.profile, "zh"),
    "帮我围绕 NichePop 重写这条 Reddit 回复",
  )

  // 6a. PATCH /growth/tasks/:id (done) -> exact { status: "done", result_url }
  const doneRes = await updateGrowthTask(FIXTURE_SOCIAL_TASK.id, {
    status: "done",
    result_url: "https://reddit.com/r/SaaS/comment/1",
  })
  assert.deepEqual(calls[6].body, {
    status: "done",
    result_url: "https://reddit.com/r/SaaS/comment/1",
  })
  assert.equal(doneRes.task.status, "done")
  assert.equal(doneRes.stats.replied_posts, 2)

  // 6b. PATCH /growth/tasks/:id (skipped) -> exact { status: "skipped" } + replacement_task
  const skippedRes = await updateGrowthTask(FIXTURE_SOCIAL_TASK.id, { status: "skipped" })
  assert.deepEqual(calls[7].body, { status: "skipped" })
  assert.equal(skippedRes.replacement_task?.id, "gtask_replacement_2")

  // 7. POST /growth/monitor/enable -> exact { channel, schedule_time, timezone }
  const enabledMon = await enableGrowthMonitor({
    channel: "both",
    schedule_time: "09:00",
    timezone: "Asia/Shanghai",
  })
  assert.deepEqual(calls[8].body, {
    channel: "both",
    schedule_time: "09:00",
    timezone: "Asia/Shanghai",
  })
  assert.equal(enabledMon.enabled, true)
  assert.equal(enabledMon.monitor_id, "rcfg_01j")
  assert.equal(enabledMon.channel, "both")
  assert.equal(enabledMon.schedule_time, "09:00")

  // 8. PATCH /growth/monitor -> exact { channel, schedule_time, timezone, enabled }
  const patchedMon = await updateGrowthMonitor({
    channel: "email",
    schedule_time: "10:30",
    timezone: "Asia/Shanghai",
    enabled: false,
  })
  assert.deepEqual(calls[9].body, {
    channel: "email",
    schedule_time: "10:30",
    timezone: "Asia/Shanghai",
    enabled: false,
  })
  assert.equal(patchedMon.enabled, false)
  assert.equal(patchedMon.schedule_time, "10:30")
})

test("HTTP 402 SUBSCRIPTION_REQUIRED from POST /growth/monitor/enable is accurately intercepted", async () => {
  mockFetch(() =>
    backendError(402, 402, "需要有效订阅或试用才能开启 Growth Monitor 每日自动供弹与推送。", {
      error: "subscription_required",
      code: "SUBSCRIPTION_REQUIRED",
      message: "需要有效订阅或试用才能开启 Growth Monitor 每日自动供弹与推送。",
    }),
  )

  let caught: unknown = null
  try {
    await enableGrowthMonitor({ channel: "email", schedule_time: "09:00", timezone: "Asia/Shanghai" })
  } catch (err) {
    caught = err
  }
  assert.ok(caught instanceof ApiError)
  assert.equal(caught.status, 402)
  assert.equal(isSubscriptionRequired(caught), true)
})

test("growth_roadmap parses accurately across GET /reports/:id, POST .../share, and GET /shared-reports/:shareID", async () => {
  mockFetch((url, init) => {
    if (url.endsWith(`/reports/${FIXTURE_ROADMAP.id}`)) {
      return backendOk({
        id: FIXTURE_ROADMAP.id,
        kind: "growth_roadmap",
        subject: "nichepop.app",
        language: "zh",
        status: "ready",
        headline: FIXTURE_ROADMAP.headline,
        conversation_id: "",
        run_id: "growth_rpt_1",
        actions: ["delete", "ask_ai"],
        report: FIXTURE_ROADMAP,
        share_id: null,
        requested_by: null,
        created_at: "2026-12-21T05:55:46Z",
        finished_at: "2026-12-21T05:55:46Z",
      })
    }
    if (url.endsWith(`/agent/platform/reports/${FIXTURE_ROADMAP.id}/share`) && init?.method === "POST") {
      // Backend returns ReportView with share_id (without a separate path field)
      return backendOk({
        id: FIXTURE_ROADMAP.id,
        kind: "growth_roadmap",
        share_id: "shr_growth_123",
        shared_at: "2026-12-21T06:00:00Z",
        report: FIXTURE_ROADMAP,
      })
    }
    if (url.endsWith("/shared-reports/shr_growth_123")) {
      return backendOk({
        kind: "growth_roadmap",
        subject: "nichepop.app",
        language: "zh",
        report: FIXTURE_ROADMAP,
        hidden: {},
        created_at: "2026-12-21T05:55:46Z",
      })
    }
    return backendError(404, 404, "not found")
  })

  const anyReport = await getAnyReport(FIXTURE_ROADMAP.id, "zh")
  assert.equal(anyReport?.kind, "growth_roadmap")
  if (anyReport?.kind === "growth_roadmap") {
    assert.equal(anyReport.oneOff.roadmap?.metrics.competitor_mentions, 12)
    assert.equal(anyReport.oneOff.roadmap?.metrics.data_source, "fallback")
    assert.equal(anyReport.oneOff.roadmap?.phases[0].phase, 1)
    assert.equal(anyReport.oneOff.roadmap?.phases[0].milestones.length, 2)
    assert.equal(anyReport.oneOff.roadmap?.action_cards.length, 1)
    assert.match(anyReport.oneOff.roadmap?.criteria ?? "", /起步期/)
  }

  const share = await shareReport(FIXTURE_ROADMAP.id)
  assert.equal(share.share_id, "shr_growth_123")
  assert.equal(share.path, "/r/shr_growth_123")

  const shared = await getSharedReport("shr_growth_123", "zh")
  assert.equal(shared?.kind, "growth_roadmap")
  const parsedShared = readRoadmap(shared?.report, shared?.subject)
  assert.equal(parsedShared?.stage.code, "stage_1_launch")
  assert.equal(parsedShared?.metrics.organic_keywords, 0)
  assert.equal(parsedShared?.do_list.length, 2)
})

test("readMonitor & isGrowthMonitor accurately recognize backend settings.source='growth' and settings.stage", () => {
  const growthMon = readMonitor({
    id: "rcfg_01j",
    name: "Growth Monitor · NichePop",
    settings: {
      name: "Growth Monitor · NichePop",
      question: "为 NichePop 按起步期每日筛选高意向增长线索",
      description: "Growth 每日任务供弹：NichePop（起步期）",
      channels: ["email", "feishu"],
      frequency: "daily",
      hour: 9,
      minute: 0,
      timezone: "Asia/Shanghai",
      source: "growth",
      stage: "stage_1_launch",
    },
    status: "active",
    actions: ["run_now", "pause", "edit", "delete"],
  })
  assert.equal(isGrowthMonitor(growthMon), true)
  assert.equal(growthMon.source, "growth")
  assert.equal(growthMon.stage, "stage_1_launch")
  assert.equal(channelsListToMonitorChannel(growthMon.settings.channels), "both")
})
