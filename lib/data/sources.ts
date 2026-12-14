import type { AskTool } from '../types'

// The one table of where a step or a report's data came from, as the page names it (lib/i18n
// `tools`). Since backend #200 a step is `<server>.<source>` (`dataforseo.dfs_labs`, `aisa.reddit`,
// `hackernews.hackernews`: a free public source's server goes through the backend's `platformAsk`,
// so its source is in this table too) and a report's `sources[].tool` is the source alone. An older
// backend sends its own research tools (`serp_top`, their data type in GET /pricing `ask_tool`) and
// provider steps (`web_fetch`). Anything else is named neutrally ("数据查询"): never shown raw,
// never as another platform (#190).

/** Sources of backend #200 beyond the data types the reports already name (AskTool). */
const PLATFORM_SOURCES = [
  'dfs_backlinks', 'ai_search', 'site_tech',
  'reddit', 'hackernews', 'linkedin', 'youtube', 'tiktok', 'instagram', 'facebook', 'threads', 'bluesky',
  'producthunt', 'github', 'reviews', 'app_store', 'amazon', 'maps', 'web_page', 'web_search',
  // The reader's own account (plan, points, usage): the backend's `nichepop.my_account` tool.
  'my_account',
] as const

/** The sources the page has a name for. */
export const SOURCES: readonly string[] = ['nichepop', 'dfs_labs', 'dfs_serp', 'dfs_keywords', 'dfs_trends', 'dfs_content', 'x', 'community', 'web', 'gsc', 'ai', 'google_suggest', ...PLATFORM_SOURCES] satisfies readonly (AskTool | (typeof PLATFORM_SOURCES)[number])[]

/** A source the page names: a known one, or `lookup` for one it does not know. */
export type SourceKey = AskTool | (typeof PLATFORM_SOURCES)[number] | 'lookup'

/**
 * Names that are not data types: the model provider's own steps, and the backend's own research tools
 * (internal/tools/research.go, their `AskTool`), so a step is named before GET /pricing is read.
 */
const ALIASES: Record<string, SourceKey> = {
  web_fetch: 'web_page', fetch_page: 'web_page', site_pages: 'web',
  keyword_metrics: 'dfs_keywords',
  related_keywords: 'dfs_labs', domain_overview: 'dfs_labs', domain_keywords: 'dfs_labs', domain_competitors: 'dfs_labs', keyword_gap: 'dfs_labs',
  domain_backlinks: 'dfs_backlinks',
  serp_top: 'dfs_serp',
  google_trends: 'dfs_trends',
  x_search: 'x', x_counts: 'x',
  reddit_search: 'reddit', hn_search: 'hackernews', bluesky_search: 'bluesky', youtube_search: 'youtube', tiktok_search: 'tiktok',
  product_hunt: 'producthunt', product_hunt_website: 'producthunt',
}

const isSource = (value: unknown): value is SourceKey => typeof value === 'string' && SOURCES.includes(value)

/**
 * Where a step's or a source's data came from. `askTool` reads an own research tool's data type
 * from GET /pricing (`serp_top` → `dfs_serp`).
 */
export function sourceKey(tool: unknown, askTool?: (name: string) => string | undefined): SourceKey {
  if (typeof tool !== 'string') return 'lookup'
  const raw = tool.trim()
  const name = raw.toLowerCase()
  if (isSource(name)) return name
  const base = name.slice(name.lastIndexOf('.') + 1)
  if (isSource(base)) return base
  // The finer platform name wins over the pricing data type (main prices reddit_search as `community`).
  if (Object.hasOwn(ALIASES, base)) return ALIASES[base]
  const rawBase = raw.slice(raw.lastIndexOf('.') + 1)
  const priced = askTool?.(rawBase) ?? askTool?.(base)
  return isSource(priced) ? priced : 'lookup'
}

/**
 * Calls per source for a report's "Data sources" section: merges entries that resolve to the same
 * display name and hides `ai` (old reports recorded `{"tool": "ai", "calls": 1}`, which is not a
 * data source).
 */
export function reportSources(sources: readonly { tool: unknown; calls: number }[] | null | undefined): [SourceKey, number][] {
  if (!sources || sources.length === 0) return []
  const calls: Partial<Record<SourceKey, number>> = {}
  for (const source of sources) {
    if (!source || !Number.isFinite(source.calls) || source.calls <= 0) continue
    const key = sourceKey(source.tool)
    if (key === 'ai') continue
    calls[key] = (calls[key] ?? 0) + source.calls
  }
  return Object.entries(calls) as [SourceKey, number][]
}
