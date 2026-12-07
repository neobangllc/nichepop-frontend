import type { AskTool } from '../types'

// The one table of where a step or a report's data came from, as the page names it (lib/i18n
// `tools`). The backend names a step `<server>.<data type>` (`dataforseo.dfs_labs`, `aisa.x`,
// `hackernews.community`, backend #189), an own research tool (`serp_top`, its data type in GET
// /pricing `ask_tool`), or a provider step (`web_search`). Anything else, such as a value a newer
// backend adds, is named neutrally ("数据查询"): never shown raw, never as another platform (#190).

/** The data types the page has a name for. */
export const SOURCES: readonly AskTool[] = ['nichepop', 'dfs_labs', 'dfs_serp', 'dfs_keywords', 'dfs_trends', 'dfs_content', 'x', 'community', 'web', 'gsc', 'ai', 'google_suggest']

/** A source the page names: a known data type, or `lookup` for one it does not know. */
export type SourceKey = AskTool | 'lookup'

/**
 * Names that are not data types: the model provider's own steps, and the backend's own research tools
 * (internal/tools/research.go, their `AskTool`), so a step is named before GET /pricing is read.
 */
const ALIASES: Record<string, AskTool> = {
  web_search: 'web', web_fetch: 'web', fetch_page: 'web', site_pages: 'web',
  google_suggest: 'google_suggest',
  keyword_metrics: 'dfs_keywords',
  related_keywords: 'dfs_labs', domain_overview: 'dfs_labs', domain_keywords: 'dfs_labs', domain_competitors: 'dfs_labs', domain_backlinks: 'dfs_labs', keyword_gap: 'dfs_labs',
  serp_top: 'dfs_serp',
  google_trends: 'dfs_trends',
  x_search: 'x', x_counts: 'x',
  reddit_search: 'community', hn_search: 'community', bluesky_search: 'community', youtube_search: 'community', tiktok_search: 'community', product_hunt: 'community', product_hunt_website: 'community',
}

const isSource = (value: unknown): value is AskTool => typeof value === 'string' && (SOURCES as readonly string[]).includes(value)

/**
 * Where a step's or a source's data came from. `askTool` reads an own research tool's data type
 * from GET /pricing (`serp_top` → `dfs_serp`).
 */
export function sourceKey(tool: unknown, askTool?: (name: string) => string | undefined): SourceKey {
  if (typeof tool !== 'string') return 'lookup'
  const name = tool.trim()
  if (isSource(name)) return name
  const base = name.slice(name.lastIndexOf('.') + 1)
  if (isSource(base)) return base
  const priced = askTool?.(base)
  if (isSource(priced)) return priced
  return Object.hasOwn(ALIASES, base) ? ALIASES[base] : 'lookup'
}
