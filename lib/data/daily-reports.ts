/**
 * Demo data for the scheduled reports (frontend#23), in the API's shape (lib/api/daily-reports.ts).
 * Demo builds answer every call from here; real builds use SAMPLE_REPORT only as the example
 * shown to free readers who have not set up a report yet.
 */

import type { DailyReport, ItemState, ReportConfig, ReportSettings, ReportSuggestion, ReportSummary, SectionKey, TodayView } from '../api/daily-reports'

const DAY = 86_400_000

function isoDate(daysAgo: number): string {
  return new Date(Date.now() - daysAgo * DAY).toISOString().slice(0, 10)
}

function hoursAgo(hours: number): string {
  return new Date(Date.now() - hours * 3_600_000).toISOString()
}

const SETTINGS: ReportSettings = {
  brand: { name: 'PagePulse', domain: 'pagepulse.dev', description: 'Uptime monitoring for indie hackers' },
  competitors: [{ name: 'Pingward', domain: 'pingward.com' }, { name: 'UptimeBot' }, { name: 'StatusCake', domain: 'statuscake.com' }],
  keywords: ['uptime monitoring', 'status page'],
  platforms: ['x', 'reddit', 'linkedin'],
  post_languages: ['en'],
  locale: 'zh',
  frequency: 'daily',
  hour: 9,
  timezone: 'Asia/Shanghai',
  paused: false,
}

function content(): DailyReport['content'] {
  return {
    sentiment: {
      summary: '整体偏正面：用户称赞告警速度，也有人反映移动端状态页加载慢。',
      items: [
        {
          id: 'itm_demo_s1', platform: 'x', url: 'https://x.com/devjane/status/1', author: 'devjane',
          excerpt: 'Been using PagePulse for a month, the alerts are fast and setup took five minutes. Solid.',
          published_at: hoursAgo(5), summary: '用户称已使用 PagePulse 一个月，告警响应快，配置只花了五分钟。', sentiment: 'positive',
        },
        {
          id: 'itm_demo_s2', platform: 'reddit', url: 'https://www.reddit.com/r/selfhosted/comments/demo1/', author: 'u/ops_guy',
          title: 'PagePulse status page slow on mobile?',
          excerpt: 'Our public status page takes 4+ seconds to load on phones. Anyone else seeing this with PagePulse?',
          published_at: hoursAgo(9), summary: '用户反映 PagePulse 的公开状态页在手机上加载超过 4 秒。', sentiment: 'negative',
        },
        {
          id: 'itm_demo_s3', platform: 'producthunt', url: 'https://www.producthunt.com/products/pagepulse/reviews', author: 'Maria K.',
          excerpt: 'Great value, but I wish the free tier had SMS alerts.', rating: 4,
          published_at: hoursAgo(20), summary: '用户给了 4 星：性价比高，希望免费版也有短信告警。', sentiment: 'positive',
        },
      ],
    },
    competitors: {
      summary: 'Pingward 推出新版仪表盘但仍缺少 API；StatusCake 有用户抱怨涨价。',
      items: [
        {
          id: 'itm_demo_c1', platform: 'reddit', url: 'https://www.reddit.com/r/devops/comments/demo2/', author: 'u/ops',
          excerpt: 'Pingward shipped a new dashboard today, looks nice but still no API.', published_at: hoursAgo(6),
          summary: '用户称 Pingward 发布了新版仪表盘，但仍然没有 API。', competitor: 'Pingward', kind: 'feature',
        },
        {
          id: 'itm_demo_c2', platform: 'x', url: 'https://x.com/saasmike/status/2', author: 'saasmike',
          excerpt: 'StatusCake just doubled the price of the plan we are on. Time to look around.', published_at: hoursAgo(11),
          summary: '用户称 StatusCake 把他们的套餐价格翻倍，打算看看别家。', competitor: 'StatusCake', kind: 'pricing',
        },
        {
          id: 'itm_demo_c3', platform: 'linkedin', url: 'https://www.linkedin.com/posts/demo3', author: 'Alex Chen',
          excerpt: 'We moved from UptimeBot to a self-hosted setup after three missed outages last quarter.', published_at: hoursAgo(30),
          summary: '用户称上季度 UptimeBot 漏报了三次故障，已换成自建方案。', competitor: 'UptimeBot', kind: 'switching',
        },
      ],
    },
    launches: {
      summary: '品类里有一个新产品上了 Product Hunt。',
      items: [
        {
          id: 'itm_demo_l1', platform: 'producthunt', url: 'https://www.producthunt.com/posts/beaconly', author: 'beaconly',
          excerpt: 'Beaconly: status pages that update themselves from your incidents.', published_at: hoursAgo(14),
          summary: 'Beaconly 上线 Product Hunt：根据故障自动更新的状态页。', name: 'Beaconly', kind: 'product_hunt',
        },
      ],
    },
    trends: { summary: '', items: [] },
    leads: {
      summary: '两个人在找替代品，一个在问开源方案。',
      items: [
        {
          id: 'itm_demo_r1', platform: 'x', url: 'https://x.com/founder/status/3', author: 'founder',
          excerpt: 'Pingward just raised their prices again, looking for an alternative that has a proper API. Recommendations?',
          published_at: hoursAgo(3), summary: '用户称 Pingward 再次涨价，正在找带 API 的替代品。',
          reason: '有明确的替换意向，且需要 PagePulse 已有的 API',
          reply_draft: 'Which Pingward features do you rely on most? PagePulse has a full REST API and imports Pingward checks in one click, happy to help you move over.',
        },
        {
          id: 'itm_demo_r2', platform: 'reddit', url: 'https://www.reddit.com/r/SaaS/comments/demo4/', author: 'u/bootstrapped',
          title: 'Cheap uptime monitoring for 30 endpoints?',
          excerpt: 'Looking for something under $20/mo that can watch ~30 endpoints with a public status page.', published_at: hoursAgo(8),
          summary: '用户想找月费 20 美元以内、能监控 30 个接口并带公开状态页的工具。',
          reason: '预算和需求都和 PagePulse 的 Pro 套餐吻合',
          reply_draft: 'PagePulse Pro covers 50 endpoints with a public status page for $12/mo. Free trial if you want to try it on your setup.',
          state: 'handled',
        },
        {
          id: 'itm_demo_r3', platform: 'x', url: 'https://x.com/randomdev/status/4', author: 'randomdev',
          excerpt: 'Is there an open source alternative to Pingward I can self-host?', published_at: hoursAgo(16),
          summary: '用户在找能自建的开源 Pingward 替代品。',
          reason: '在找替代品，但更想要开源自建',
          reply_draft: 'If self-hosting is a must, Uptime Kuma is great. If you would rather not run it yourself, PagePulse has a free tier.',
          state: 'ignored',
        },
      ],
    },
    actions: {
      items: [
        { title: '回复找 Pingward 替代品的帖子', detail: '用回复草稿回复第一条，突出 API 和一键迁移。', urls: ['https://x.com/founder/status/3'] },
        { title: '排查移动端状态页加载慢', detail: '有用户反映手机上要 4 秒以上，可能影响口碑。', urls: ['https://www.reddit.com/r/selfhosted/comments/demo1/'] },
        { title: '写一篇「从 StatusCake 迁移」的指南', detail: 'StatusCake 涨价后有人在看别家，正是发迁移指南的时机。' },
      ],
    },
  }
}

function countsOf(report: DailyReport['content']): Record<SectionKey, number> {
  return {
    sentiment: report.sentiment.items.length,
    competitors: report.competitors.items.length,
    launches: report.launches.items.length,
    trends: report.trends.items.length,
    leads: report.leads.items.length,
    actions: report.actions.items.length,
  }
}

function makeReport(daysAgo: number): DailyReport {
  const failed = daysAgo === 4
  const body = content()
  const empty: DailyReport['content'] = {
    sentiment: { summary: '', items: [] }, competitors: { summary: '', items: [] }, launches: { summary: '', items: [] },
    trends: { summary: '', items: [] }, leads: { summary: '', items: [] }, actions: { items: [] },
  }
  const shown = failed ? empty : body
  return {
    id: `rpt_demo_${daysAgo}`,
    config_id: 'rcfg_demo',
    date: isoDate(daysAgo),
    status: failed ? 'failed' : 'ready',
    demo: false,
    content: shown,
    counts: countsOf(shown),
    created_at: new Date(Date.now() - daysAgo * DAY - 3_600_000).toISOString(),
  }
}

/**
 * A monitor's run for the demo monitors (lib/api/report-monitors.ts): the full sample, only the
 * posts worth replying to, nothing new, or a failed run.
 */
export function demoRunReport(id: string, monitorId: string, hoursAgoRun: number, variant: 'full' | 'leads' | 'empty' | 'failed'): DailyReport {
  const body = content()
  const none = <T,>(): { summary: string; items: T[] } => ({ summary: '', items: [] })
  const shown: DailyReport['content'] =
    variant === 'full'
      ? body
      : variant === 'leads'
        ? { sentiment: none(), competitors: none(), launches: none(), trends: none(), leads: body.leads, actions: { items: body.actions.items.slice(0, 1) } }
        : { sentiment: none(), competitors: none(), launches: none(), trends: none(), leads: none(), actions: { items: [] } }
  const at = new Date(Date.now() - hoursAgoRun * 3_600_000)
  return { id, config_id: monitorId, date: at.toISOString().slice(0, 10), status: variant === 'failed' ? 'failed' : 'ready', demo: false, content: shown, counts: countsOf(shown), created_at: at.toISOString() }
}

/** The example report free readers see before they set one up. */
export const SAMPLE_REPORT: DailyReport = { ...makeReport(0), id: 'rpt_sample' }

// Demo builds: what this visit changed, in memory only.
let demoSettings: ReportSettings = SETTINGS
const demoStates = new Map<string, ItemState | ''>()

function withStates(report: DailyReport): DailyReport {
  if (demoStates.size === 0) return report
  const mark = <T extends { id: string; state?: ItemState }>(items: T[]) =>
    items.map((item) => {
      const state = demoStates.get(item.id)
      if (state === undefined) return item
      const next = { ...item }
      if (state) next.state = state
      else delete next.state
      return next
    })
  const c = report.content
  return {
    ...report,
    content: {
      ...c,
      sentiment: { ...c.sentiment, items: mark(c.sentiment.items) },
      competitors: { ...c.competitors, items: mark(c.competitors.items) },
      launches: { ...c.launches, items: mark(c.launches.items) },
      trends: { ...c.trends, items: mark(c.trends.items) },
      leads: { ...c.leads, items: mark(c.leads.items) },
    },
  }
}

const HISTORY_DAYS = 12

function summaryOf(report: DailyReport): ReportSummary {
  const { id, date, status, demo, counts, created_at } = report
  return { id, date, status, demo, counts, created_at }
}

export function demoConfig(): ReportConfig {
  return { id: 'rcfg_demo', settings: demoSettings, next_run_at: nextRun(demoSettings), last_report_id: 'rpt_demo_0', created_at: isoDate(HISTORY_DAYS), updated_at: isoDate(1) }
}

export function saveDemoConfig(settings: ReportSettings): ReportConfig {
  demoSettings = settings
  return demoConfig()
}

export function demoToday(): TodayView {
  return { date: isoDate(0), generating: false, next_run_at: nextRun(demoSettings), report: withStates(makeReport(0)) }
}

export function demoHistory({ limit = 30, before }: { limit?: number; before?: string }): ReportSummary[] {
  const all = Array.from({ length: HISTORY_DAYS }, (_, i) => summaryOf(makeReport(i)))
  return all.filter((r) => !before || r.created_at < before).slice(0, limit)
}

export function demoReport(id: string): DailyReport | null {
  const match = /^rpt_demo_(\d+)$/.exec(id)
  const days = match ? Number(match[1]) : -1
  return days >= 0 && days < HISTORY_DAYS ? withStates(makeReport(days)) : null
}

export function demoSetItemState(itemId: string, state: ItemState | ''): void {
  demoStates.set(itemId, state)
}

/** The next time the demo config's hour comes round, in UTC; close enough for a demo. */
function nextRun(settings: ReportSettings): string {
  const next = new Date()
  next.setUTCHours(settings.hour, 0, 0, 0)
  if (next.getTime() <= Date.now()) next.setTime(next.getTime() + DAY)
  return next.toISOString()
}

let demoSuggestion: ReportSuggestion | null = null

/** A suggestion of PagePulse's settings for any domain, ready at once (backend #93's shape). */
export function demoSuggest(domain: string, locale: 'zh' | 'en'): ReportSuggestion {
  const host = domain.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0] || 'pagepulse.dev'
  const zh = locale === 'zh'
  demoSuggestion = {
    id: 'sug_demo',
    domain: host,
    status: 'ready',
    demo: true,
    reused: false,
    created_at: new Date().toISOString(),
    finished_at: new Date().toISOString(),
    suggestion: {
      brand: { name: SETTINGS.brand.name, domain: host, description: zh ? '面向独立开发者的网站可用性监控和状态页' : 'Uptime monitoring and status pages for indie hackers' },
      competitors: [
        { name: 'Pingward', domain: 'pingward.com', reason: zh ? '同样做网站可用性监控，价格更高' : 'Same uptime monitoring, priced higher' },
        { name: 'UptimeBot', domain: 'uptimebot.io', reason: zh ? '同类监控工具，免费版更大方' : 'A similar monitor with a bigger free tier' },
        { name: 'StatusCake', domain: 'statuscake.com', reason: zh ? '老牌监控，用户在找更便宜的替代' : 'An older monitor whose users look for cheaper options' },
      ],
      keywords: ['uptime monitoring', 'status page', 'website monitoring'],
      platforms: ['x', 'reddit', 'hn'],
      platform_reasons: zh
        ? { x: '独立开发者常在 X 上讨论工具', reddit: 'r/SaaS、r/selfhosted 常有人求推荐', hn: '开发者工具常在 HN 上被讨论' }
        : { x: 'Indie hackers talk tools on X', reddit: 'r/SaaS and r/selfhosted ask for picks', hn: 'Developer tools get discussed on HN' },
      post_languages: ['en'],
      locale,
    },
  }
  return demoSuggestion
}

export function demoGetSuggestion(id: string): ReportSuggestion {
  if (demoSuggestion && demoSuggestion.id === id) return demoSuggestion
  return demoSuggest('pagepulse.dev', 'zh')
}
