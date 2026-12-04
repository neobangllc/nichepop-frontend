import type { QueryClient } from '@tanstack/react-query'
import { CHAT_LIST_KEY } from '../storageKeys'

/**
 * The sidebar's list of the account's saved conversations (GET /agent/platform/conversations), kept
 * by TanStack Query and copied into this browser, so a reload shows the last list at once and then
 * the fresh one. Only names and times are kept, never messages.
 *
 * The copy belongs to one account: it is read only for the account that wrote it, and it is removed
 * when that account signs out or another one signs in (lib/auth.ts), so nobody sees someone else's list.
 */

/** One conversation in the list. */
export interface ChatSummary {
  id: string
  title?: string
  updatedAt: number
}

/** The list of one signed-in account (its user id). */
export const chatListKey = (owner: string) => ['chat-list', owner] as const

/** Every account's list, to forget them all. */
export const CHAT_LIST_ROOT = ['chat-list'] as const

/** A page of the API's conversations as the list keeps them. */
export function summariesFromPage(items: { id: string; title?: string | null; updated_at: string }[] | null | undefined): ChatSummary[] {
  return (items ?? []).map((c) => ({ id: c.id, title: c.title || undefined, updatedAt: Date.parse(c.updated_at) || Date.now() }))
}

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

interface Stored {
  owner: string
  savedAt: number
  items: ChatSummary[]
}

const isSummary = (value: unknown): value is ChatSummary => {
  const c = value as ChatSummary
  return Boolean(c) && typeof c.id === 'string' && typeof c.updatedAt === 'number' && (c.title === undefined || typeof c.title === 'string')
}

/**
 * The list this browser kept for `owner`, or nothing: when signed out, when nothing was kept, or when
 * what was kept is another account's (it is removed then).
 */
export function readChatListCache(store: Store | undefined, owner: string): { items: ChatSummary[]; savedAt: number } | undefined {
  if (!store || !owner) return undefined
  try {
    const raw = store.getItem(CHAT_LIST_KEY)
    if (!raw) return undefined
    const stored = JSON.parse(raw) as Stored
    if (stored?.owner !== owner || !Array.isArray(stored.items) || !stored.items.every(isSummary)) {
      store.removeItem(CHAT_LIST_KEY)
      return undefined
    }
    return { items: stored.items, savedAt: Number(stored.savedAt) || 0 }
  } catch {
    store.removeItem(CHAT_LIST_KEY)
    return undefined
  }
}

/** Keeps `owner`'s list in this browser (one account's at a time). */
export function writeChatListCache(store: Store | undefined, owner: string, items: ChatSummary[], now = Date.now()) {
  if (!store || !owner) return
  try {
    store.setItem(CHAT_LIST_KEY, JSON.stringify({ owner, savedAt: now, items } satisfies Stored))
  } catch {
    // Storage full or blocked: the list still works, only a reload starts empty.
  }
}

/**
 * How `owner`'s list is read: the browser's copy first (only that account's, and nothing when signed
 * out), then the API's (`fetchList`) every time the workspace opens.
 */
export function chatListQueryOptions(owner: string, store: () => Store | undefined, fetchList: () => Promise<ChatSummary[]>) {
  return {
    queryKey: chatListKey(owner),
    queryFn: fetchList,
    enabled: Boolean(owner),
    // Read again whenever the workspace opens: the copy may be from before a change on another device.
    staleTime: 0,
    initialData: () => readChatListCache(store(), owner)?.items,
    initialDataUpdatedAt: () => readChatListCache(store(), owner)?.savedAt,
  }
}

/** Forgets the lists: in memory (all accounts but `keep`) and the copy in this browser unless it is `keep`'s. */
export function forgetChatLists(client: QueryClient, store: Store | undefined, keep = '') {
  client.removeQueries({ queryKey: CHAT_LIST_ROOT, predicate: (query) => !keep || query.queryKey[1] !== keep })
  if (!store) return
  try {
    const raw = store.getItem(CHAT_LIST_KEY)
    const owner = raw ? (JSON.parse(raw) as Stored)?.owner : undefined
    if (raw && (!keep || owner !== keep)) store.removeItem(CHAT_LIST_KEY)
  } catch {
    store.removeItem(CHAT_LIST_KEY)
  }
}

export const renameInList = (list: ChatSummary[], id: string, title: string | undefined) => list.map((c) => (c.id === id ? { ...c, title } : c))
export const removeFromList = (list: ChatSummary[], id: string) => list.filter((c) => c.id !== id)

/**
 * Changes `owner`'s list at once, then asks the server (`call`). When the server refuses, the list
 * goes back to how it was (unless it has changed again since) and the error is passed on.
 */
export async function changeListFirst<T>(client: QueryClient, owner: string, change: (list: ChatSummary[]) => ChatSummary[], call: () => Promise<T>): Promise<T> {
  const key = chatListKey(owner)
  // A list still on its way would put the old name back.
  await client.cancelQueries({ queryKey: key })
  const before = client.getQueryData<ChatSummary[]>(key)
  // What the cache holds afterwards (it may share parts with `before`), to tell whether it changed again since.
  const after = before ? client.setQueryData<ChatSummary[]>(key, change(before)) : undefined
  try {
    const result = await call()
    // A list read while the server was answering may have brought the old state back.
    client.setQueryData<ChatSummary[]>(key, (list) => list && change(list))
    return result
  } catch (error) {
    if (after && client.getQueryData(key) === after) client.setQueryData(key, before)
    throw error
  } finally {
    // Then the server's own list, to be sure.
    void client.invalidateQueries({ queryKey: key })
  }
}
