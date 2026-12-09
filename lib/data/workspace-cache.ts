import type { QueryClient } from '@tanstack/react-query'
import type { Usage } from '../account'
import {
  CONVERSATIONS_CACHE_KEY,
  USAGE_CACHE_KEY,
  WORKSPACE_BROWSER_CACHE_KEYS,
} from '../storageKeys'
import { isRunMessage, type Conversation } from './chat'
import { forgetChatLists } from './chat-list'

/**
 * Unified per-account caching helpers for the workspace, following the same owner-scoped pattern
 * as lib/data/chat-list.ts.
 *
 * - Every browser-persisted entry carries `{ owner }` (the signed-in user's id).
 * - Reading for a different owner drops the mismatched entry and returns undefined.
 * - Signing out or switching accounts clears both TanStack Query memory caches and browser storage.
 * - Storage quota / disabled-storage errors are caught so the workspace always works without cache.
 */

export type CacheStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

/** This browser's localStorage when available and permitted. */
export function browserStorage(): CacheStore | undefined {
  try {
    return typeof window === 'undefined' ? undefined : window.localStorage
  } catch {
    return undefined
  }
}

export const WORKSPACE_QUERY_ROOT = ['workspace'] as const
export const ACCOUNT_RESOURCE_ROOT = ['account-resource'] as const

/** Query key builders for workspace and account data (always scoped by owner at index 1). */
export const workspaceKeys = {
  reports: (owner: string, locale: string) => ['workspace', owner, 'reports', locale] as const,
  reportsAll: (owner: string) => ['workspace', owner, 'reports'] as const,
  report: (owner: string, id: string, locale: string) => ['workspace', owner, 'report', id, locale] as const,
  reportAnyLocale: (owner: string, id: string) => ['workspace', owner, 'report', id] as const,
  monitors: (owner: string, locale: string) => ['workspace', owner, 'monitors', locale] as const,
  monitorsAll: (owner: string) => ['workspace', owner, 'monitors'] as const,
  monitor: (owner: string, id: string, locale: string) => ['workspace', owner, 'monitor', id, locale] as const,
  monitorAnyLocale: (owner: string, id: string) => ['workspace', owner, 'monitor', id] as const,
  monitorRuns: (owner: string, monitorId: string) => ['workspace', owner, 'monitor-runs', monitorId] as const,
  monitorRun: (owner: string, monitorId: string, runId: string) => ['workspace', owner, 'monitor-run', monitorId, runId] as const,
  monitorRunAll: (owner: string, monitorId: string) => ['workspace', owner, 'monitor-run', monitorId] as const,
  feishuBinding: (owner: string) => ['workspace', owner, 'feishu-binding'] as const,
  feishuGuide: (owner: string) => ['workspace', owner, 'feishu-guide'] as const,
  pricing: (owner: string) => ['workspace', owner, 'pricing'] as const,
  accountResource: (owner: string, resource: string, ...params: unknown[]) =>
    ['account-resource', owner, resource, ...params] as const,
}

interface StoredSingle<T> {
  owner: string
  savedAt: number
  data: T
}

interface StoredLruEntry<T> {
  savedAt: number
  data: T
}

interface StoredLru<T> {
  owner: string
  entries: Record<string, StoredLruEntry<T>>
}

function safeRemove(store: CacheStore | undefined, key: string): void {
  if (!store) return
  try {
    store.removeItem(key)
  } catch {
    // Storage disabled or unavailable.
  }
}

/**
 * Reads a single per-account value from browser storage.
 * Returns undefined when signed out (`!owner`), missing, corrupted, or belonging to another account
 * (in which case the mismatched entry is removed).
 */
export function readAccountCache<T>(
  store: CacheStore | undefined,
  key: string,
  owner: string,
  validate?: (value: unknown) => value is T,
): { data: T; savedAt: number } | undefined {
  if (!store || !owner) return undefined
  try {
    const raw = store.getItem(key)
    if (!raw) return undefined
    const parsed = JSON.parse(raw) as StoredSingle<T>
    if (!parsed || parsed.owner !== owner || !('data' in parsed)) {
      safeRemove(store, key)
      return undefined
    }
    if (validate && !validate(parsed.data)) {
      safeRemove(store, key)
      return undefined
    }
    return { data: parsed.data, savedAt: Number(parsed.savedAt) || 0 }
  } catch {
    safeRemove(store, key)
    return undefined
  }
}

export interface WriteCacheOptions {
  maxBytes?: number
  now?: number
  /** Guard against late async responses writing after an account switch or sign-out. */
  canWrite?: () => boolean
}

/** Writes a single per-account value to browser storage. Silently skips on quota or disabled storage. */
export function writeAccountCache<T>(
  store: CacheStore | undefined,
  key: string,
  owner: string,
  data: T,
  options: WriteCacheOptions = {},
): boolean {
  if (!store || !owner) return false
  try {
    if (options.canWrite && !options.canWrite()) return false
    const payload = JSON.stringify({
      owner,
      savedAt: options.now ?? Date.now(),
      data,
    } satisfies StoredSingle<T>)
    if (options.maxBytes && payload.length > options.maxBytes) return false
    store.setItem(key, payload)
    return true
  } catch {
    // Storage full or blocked: workspace continues without browser persistence.
    return false
  }
}

/** Reads one item from a per-account LRU map in browser storage. */
export function readAccountLruCache<T>(
  store: CacheStore | undefined,
  key: string,
  owner: string,
  itemKey: string,
  validate?: (value: unknown) => value is T,
): { data: T; savedAt: number } | undefined {
  if (!store || !owner || !itemKey) return undefined
  try {
    const raw = store.getItem(key)
    if (!raw) return undefined
    const parsed = JSON.parse(raw) as StoredLru<T>
    if (!parsed || parsed.owner !== owner || !parsed.entries || typeof parsed.entries !== 'object') {
      safeRemove(store, key)
      return undefined
    }
    const entry = parsed.entries[itemKey]
    if (!entry || !('data' in entry)) return undefined
    if (validate && !validate(entry.data)) {
      delete parsed.entries[itemKey]
      try {
        store.setItem(key, JSON.stringify(parsed))
      } catch {
        safeRemove(store, key)
      }
      return undefined
    }
    return { data: entry.data, savedAt: Number(entry.savedAt) || 0 }
  } catch {
    safeRemove(store, key)
    return undefined
  }
}

export interface WriteLruOptions extends WriteCacheOptions {
  maxEntries: number
}

function pruneLruEntries<T>(entries: Record<string, StoredLruEntry<T>>, maxEntries: number): Record<string, StoredLruEntry<T>> {
  const keys = Object.keys(entries)
  if (keys.length <= maxEntries) return entries
  const sorted = keys.sort((a, b) => (Number(entries[b]?.savedAt) || 0) - (Number(entries[a]?.savedAt) || 0))
  const kept: Record<string, StoredLruEntry<T>> = {}
  for (const k of sorted.slice(0, maxEntries)) kept[k] = entries[k]
  return kept
}

/**
 * Writes one item into a per-account LRU map in browser storage.
 * Evicts oldest entries beyond `maxEntries` and skips items larger than `maxBytes`.
 * On QuotaExceededError, trims older entries and retries once; if still full, skips silently.
 */
export function writeAccountLruCache<T>(
  store: CacheStore | undefined,
  key: string,
  owner: string,
  itemKey: string,
  data: T,
  options: WriteLruOptions,
): boolean {
  if (!store || !owner || !itemKey) return false
  try {
    if (options.canWrite && !options.canWrite()) return false
  } catch {
    return false
  }
  const now = options.now ?? Date.now()
  let entryJson: string
  try {
    entryJson = JSON.stringify({ savedAt: now, data } satisfies StoredLruEntry<T>)
  } catch {
    return false
  }
  if (options.maxBytes && entryJson.length > options.maxBytes) return false

  let existing: Record<string, StoredLruEntry<T>> = {}
  try {
    const raw = store.getItem(key)
    if (raw) {
      const parsed = JSON.parse(raw) as StoredLru<T>
      if (parsed && parsed.owner === owner && parsed.entries && typeof parsed.entries === 'object') {
        existing = parsed.entries
      }
    }
  } catch {
    existing = {}
  }

  let next = pruneLruEntries({ ...existing, [itemKey]: { savedAt: now, data } }, Math.max(1, options.maxEntries))
  try {
    store.setItem(key, JSON.stringify({ owner, entries: next } satisfies StoredLru<T>))
    return true
  } catch {
    // Storage tight: keep only this newest entry and try once more.
    try {
      next = { [itemKey]: { savedAt: now, data } }
      store.setItem(key, JSON.stringify({ owner, entries: next } satisfies StoredLru<T>))
      return true
    } catch {
      return false
    }
  }
}

/** Deletes a single item from a per-account LRU map in browser storage. */
export function deleteAccountLruEntry(store: CacheStore | undefined, key: string, owner: string, itemKey: string): void {
  if (!store || !owner || !itemKey) return
  try {
    const raw = store.getItem(key)
    if (!raw) return
    const parsed = JSON.parse(raw) as StoredLru<unknown>
    if (!parsed || parsed.owner !== owner || !parsed.entries || !(itemKey in parsed.entries)) return
    delete parsed.entries[itemKey]
    if (Object.keys(parsed.entries).length === 0) store.removeItem(key)
    else store.setItem(key, JSON.stringify(parsed))
  } catch {
    safeRemove(store, key)
  }
}

/** Deletes all items matching `predicate` from a per-account LRU map in browser storage. */
export function deleteAccountLruEntriesWhere(
  store: CacheStore | undefined,
  key: string,
  owner: string,
  predicate: (itemKey: string) => boolean,
): void {
  if (!store || !owner) return
  try {
    const raw = store.getItem(key)
    if (!raw) return
    const parsed = JSON.parse(raw) as StoredLru<unknown>
    if (!parsed || parsed.owner !== owner || !parsed.entries) return
    let changed = false
    for (const k of Object.keys(parsed.entries)) {
      if (predicate(k)) {
        delete parsed.entries[k]
        changed = true
      }
    }
    if (!changed) return
    if (Object.keys(parsed.entries).length === 0) store.removeItem(key)
    else store.setItem(key, JSON.stringify(parsed))
  } catch {
    safeRemove(store, key)
  }
}

/**
 * Reports deleted by each owner during this session: prevents an in-flight list/detail poll that
 * started before deletion from writing a deleted report back into memory or browser storage.
 */
const deletedReportsByOwner = new Map<string, Set<string>>()

export function markReportsDeleted(owner: string, ids: readonly string[]): void {
  if (!owner || ids.length === 0) return
  let set = deletedReportsByOwner.get(owner)
  if (!set) deletedReportsByOwner.set(owner, (set = new Set()))
  for (const id of ids) set.add(id)
}

export function isReportDeleted(owner: string, id: string): boolean {
  return Boolean(owner && deletedReportsByOwner.get(owner)?.has(id))
}

export function filterDeletedReports<T extends { id: string }>(owner: string, rows: T[]): T[] {
  const set = owner ? deletedReportsByOwner.get(owner) : undefined
  return set && set.size > 0 ? rows.filter((r) => !set.has(r.id)) : rows
}

/**
 * Forgets all workspace and account-resource caches that do not belong to `keepOwner`
 * (or every cache when `keepOwner` is empty, i.e. signed out).
 */
export function forgetWorkspaceCaches(client: QueryClient, store: CacheStore | undefined, keepOwner = ''): void {
  for (const owner of [...deletedReportsByOwner.keys()]) {
    if (!keepOwner || owner !== keepOwner) deletedReportsByOwner.delete(owner)
  }
  const shouldDrop = (query: { queryKey: readonly unknown[] }) => !keepOwner || query.queryKey[1] !== keepOwner
  client.removeQueries({ queryKey: WORKSPACE_QUERY_ROOT, predicate: shouldDrop })
  client.removeQueries({ queryKey: ACCOUNT_RESOURCE_ROOT, predicate: shouldDrop })
  forgetChatLists(client, store, keepOwner)

  if (!store) return
  for (const key of WORKSPACE_BROWSER_CACHE_KEYS) {
    try {
      const raw = store.getItem(key)
      if (!raw) continue
      const parsed = JSON.parse(raw) as { owner?: unknown }
      if (!keepOwner || parsed?.owner !== keepOwner) store.removeItem(key)
    } catch {
      safeRemove(store, key)
    }
  }
}

// ---------------------------------------------------------------------------
// Usage cache (sidebar balance & plan — display only, never used to gate actions)
// ---------------------------------------------------------------------------

const isUsage = (value: unknown): value is Usage => {
  const u = value as Usage | null | undefined
  return Boolean(
    u &&
      typeof u === 'object' &&
      typeof u.plan === 'string' &&
      u.credits &&
      typeof u.credits.balance === 'number' &&
      typeof u.credits.monthly === 'number' &&
      u.limits &&
      typeof u.limits.monthly_credits === 'number',
  )
}

export function readUsageCache(store: CacheStore | undefined, owner: string): { data: Usage; savedAt: number } | undefined {
  return readAccountCache(store, USAGE_CACHE_KEY, owner, isUsage)
}

export function writeUsageCache(store: CacheStore | undefined, owner: string, usage: Usage, canWrite?: () => boolean): boolean {
  return writeAccountCache(store, USAGE_CACHE_KEY, owner, usage, { maxBytes: 16_000, canWrite })
}

// ---------------------------------------------------------------------------
// Conversation content cache (LRU in localStorage, strips in-flight running runs)
// ---------------------------------------------------------------------------

export const CONVERSATION_CACHE_MAX_ENTRIES = 5
export const CONVERSATION_CACHE_MAX_BYTES = 200_000

const isCachedConversation = (value: unknown): value is Conversation => {
  const c = value as Conversation | null | undefined
  return Boolean(c && typeof c.id === 'string' && typeof c.updatedAt === 'number' && Array.isArray(c.messages))
}

/**
 * Prepares a conversation for browser persistence: strips any in-flight `running` messages so a
 * reload never shows a stale spinner/queue state or tries to resume a run that already ended.
 */
export function sanitizeConversationForCache(conversation: Conversation): Conversation | null {
  if (conversation.demo || conversation.remote) return null
  const messages = conversation.messages.filter((m) => !(isRunMessage(m) && m.status === 'running'))
  if (messages.length === 0) return null
  return {
    id: conversation.id,
    title: conversation.title,
    updatedAt: conversation.updatedAt,
    messages,
    remote: false,
  }
}

export function readConversationCache(store: CacheStore | undefined, owner: string, id: string): Conversation | undefined {
  return readAccountLruCache(store, CONVERSATIONS_CACHE_KEY, owner, id, isCachedConversation)?.data
}

export function writeConversationCache(
  store: CacheStore | undefined,
  owner: string,
  conversation: Conversation,
  canWrite?: () => boolean,
): boolean {
  const clean = sanitizeConversationForCache(conversation)
  if (!clean) return false
  return writeAccountLruCache(store, CONVERSATIONS_CACHE_KEY, owner, clean.id, clean, {
    maxEntries: CONVERSATION_CACHE_MAX_ENTRIES,
    maxBytes: CONVERSATION_CACHE_MAX_BYTES,
    canWrite,
  })
}

export function deleteConversationCache(store: CacheStore | undefined, owner: string, id: string): void {
  deleteAccountLruEntry(store, CONVERSATIONS_CACHE_KEY, owner, id)
}

export function renameConversationCache(
  store: CacheStore | undefined,
  owner: string,
  id: string,
  title: string | undefined,
  canWrite?: () => boolean,
): void {
  const existing = readConversationCache(store, owner, id)
  if (!existing) return
  writeConversationCache(store, owner, { ...existing, title }, canWrite)
}

/** Standard size & entry caps for workspace LRU caches. */
export const CACHE_LIMITS = {
  reportsListMaxBytes: 100_000,
  reportDetailsMaxEntries: 5,
  reportDetailsMaxBytes: 200_000,
  monitorsListMaxBytes: 100_000,
  monitorDetailsMaxEntries: 10,
  monitorDetailsMaxBytes: 50_000,
  monitorRunsMaxEntries: 10,
  monitorRunsMaxBytes: 100_000,
  monitorRunDetailsMaxEntries: 5,
  monitorRunDetailsMaxBytes: 200_000,
  feishuBindingMaxBytes: 16_000,
} as const
