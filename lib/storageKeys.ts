/**
 * LocalStorage 键名管理
 * 使用应用名称作为前缀，避免与其他应用冲突
 */

// 生成带前缀的键名。前缀和以前一样（未设置 NEXT_PUBLIC_APP_NAME 时为 MyApp），已保存的数据不会丢。
const createStorageKey = (key: string): string => {
  const prefix = (process.env.NEXT_PUBLIC_APP_NAME || 'MyApp').toLowerCase().replace(/\s+/g, '_');
  return `${prefix}_${key}`;
};

/**
 * 旧版登录（frontend#6 之前）存的 token 和用户信息，现在只用来清理
 */
export const LEGACY_TOKEN_KEY = createStorageKey('token');
export const LEGACY_USER_KEY = createStorageKey('user');

/**
 * 其他存储键可以在这里添加
 * 例如：
 * export const THEME_KEY = createStorageKey('theme');
 * export const LANGUAGE_KEY = createStorageKey('language');
 */

/**
 * Radar（机会雷达）相关的存储键
 */
export const RADAR_WATCHLIST_KEY = createStorageKey('radar_watchlist');
export const RADAR_VIEWS_KEY = createStorageKey('radar_views');
export const RADAR_MONITORS_KEY = createStorageKey('radar_monitors');
// Demo chats; v2 since messages became runs (frontend#10), older ones are dropped.
export const CHAT_KEY = createStorageKey('chat_v2');
// Demo chats the reader deleted, so a deleted example does not come back.
export const CHAT_REMOVED_KEY = createStorageKey('chat_removed');
// The signed-in account's conversation list (names and times only), so a reload shows it at once (frontend#65). One account's at a time; cleared on sign-out and when the account changes.
export const CHAT_LIST_KEY = createStorageKey('chat_list');
// Reports made from the Reports page in demo mode, so they are still there after a reload.
export const DEMO_REPORTS_KEY = createStorageKey('demo_reports');
// A new report sent from the Reports page whose answer has not come back yet (a reload in between sends it again with the same request id).
export const PENDING_REPORT_KEY = createStorageKey('pending_report');

/**
 * Per-account workspace caches persisted in localStorage so reloads show the last known content
 * immediately before fresh backend data arrives. Every key stores an `owner` user id and is
 * cleared on sign-out, session expiry, and account switches (lib/auth.ts, lib/data/workspace-cache.ts).
 */
export const USAGE_CACHE_KEY = createStorageKey('usage_cache');
export const REPORTS_LIST_CACHE_KEY = createStorageKey('reports_list_cache');
export const REPORT_DETAILS_CACHE_KEY = createStorageKey('report_details_cache');
export const MONITORS_LIST_CACHE_KEY = createStorageKey('monitors_list_cache_v2');
export const MONITOR_DETAILS_CACHE_KEY = createStorageKey('monitor_details_cache_v2');
export const MONITOR_RUNS_CACHE_KEY = createStorageKey('monitor_runs_cache_v2');
export const MONITOR_RUN_DETAILS_CACHE_KEY = createStorageKey('monitor_run_details_cache_v2');
export const CONVERSATIONS_CACHE_KEY = createStorageKey('conversations_cache');
export const FEISHU_BINDING_CACHE_KEY = createStorageKey('feishu_binding_cache');
/**
 * Monitor caches written before the monitor rules of 2026-12-10 (no `status`, `actions`, run
 * `deliveries`): never read again (the keys above are `_v2`), only cleared with the account's data.
 */
export const LEGACY_MONITOR_CACHE_KEYS = ['monitors_list_cache', 'monitor_details_cache', 'monitor_runs_cache', 'monitor_run_details_cache'].map(createStorageKey);

/** All browser storage keys scoped to a signed-in workspace account (cleared on sign-out / account switch). */
export const WORKSPACE_BROWSER_CACHE_KEYS = [
  USAGE_CACHE_KEY,
  REPORTS_LIST_CACHE_KEY,
  REPORT_DETAILS_CACHE_KEY,
  MONITORS_LIST_CACHE_KEY,
  MONITOR_DETAILS_CACHE_KEY,
  MONITOR_RUNS_CACHE_KEY,
  MONITOR_RUN_DETAILS_CACHE_KEY,
  CONVERSATIONS_CACHE_KEY,
  FEISHU_BINDING_CACHE_KEY,
] as const;

/** Every account-scoped key cleared by lib/auth.ts when a session ends or changes hands. */
export const ACCOUNT_DATA_KEYS = [
  PENDING_REPORT_KEY,
  CHAT_LIST_KEY,
  ...WORKSPACE_BROWSER_CACHE_KEYS,
  ...LEGACY_MONITOR_CACHE_KEYS,
] as const;
