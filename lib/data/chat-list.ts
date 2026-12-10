import type { QueryClient } from '@tanstack/react-query'
import { refusedWhileGenerating } from '../api/client'
import { CHAT_LIST_KEY } from '../storageKeys'
import { readRequestedBy, type RequestedBy } from '../requested-by'
import { isRunMessage, type Conversation } from './chat'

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
  /** Asked from Feishu: who asked (shown as 「飞书 · 名字」). */
  requestedBy?: RequestedBy
}

/** The list of one signed-in account (its user id). */
export const chatListKey = (owner: string) => ['chat-list', owner] as const

/** Every account's list, to forget them all. */
export const CHAT_LIST_ROOT = ['chat-list'] as const

/** A page of the API's conversations as the list keeps them. */
export function summariesFromPage(items: { id: string; title?: string | null; updated_at: string; requested_by?: unknown }[] | null | undefined): ChatSummary[] {
  return (items ?? []).map((c) => {
    const requestedBy = readRequestedBy(c.requested_by)
    return { id: c.id, title: c.title || undefined, updatedAt: Date.parse(c.updated_at) || Date.now(), ...(requestedBy ? { requestedBy } : {}) }
  })
}

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

interface Stored {
  owner: string
  savedAt: number
  items: ChatSummary[]
}

const isSummary = (value: unknown): value is ChatSummary => {
  const c = value as ChatSummary
  return Boolean(c) && typeof c.id === 'string' && typeof c.updatedAt === 'number' && (c.title === undefined || typeof c.title === 'string') && (c.requestedBy === undefined || readRequestedBy(c.requestedBy) !== undefined)
}

function safeRemove(store: Store | undefined, key: string) {
  if (!store) return
  try {
    store.removeItem(key)
  } catch {
    // Storage blocked or unavailable.
  }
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
      safeRemove(store, CHAT_LIST_KEY)
      return undefined
    }
    return { items: stored.items, savedAt: Number(stored.savedAt) || 0 }
  } catch {
    safeRemove(store, CHAT_LIST_KEY)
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
    if (raw && (!keep || owner !== keep)) safeRemove(store, CHAT_LIST_KEY)
  } catch {
    safeRemove(store, CHAT_LIST_KEY)
  }
}

/** The list without the conversations known to be deleted: a list read before they were still has them. */
export const withoutDeleted = (list: ChatSummary[] | undefined, deleted: readonly string[]) => (list && deleted.length ? list.filter((c) => !deleted.includes(c.id)) : list)

export const renameInList = (list: ChatSummary[], id: string, title: string | undefined) => list.map((c) => (c.id === id ? { ...c, title } : c))
export const removeFromList = (list: ChatSummary[], id: string) => list.filter((c) => c.id !== id)

/** Per list: the latest change asked for each conversation, and how many changes are still waiting for the server. */
const changes = new WeakMap<QueryClient, Map<string, { latest: Map<string, number>; pending: number; next: number }>>()
function changesOf(client: QueryClient, owner: string) {
  let lists = changes.get(client)
  if (!lists) changes.set(client, (lists = new Map()))
  let list = lists.get(owner)
  if (!list) lists.set(owner, (list = { latest: new Map(), pending: 0, next: 0 }))
  return list
}

/**
 * Changes conversation `id` in `owner`'s list at once, then asks the server (`call`). When the server
 * refuses, the list goes back to how it was (unless it has changed again since) and the error is
 * passed on. Only the latest change of a conversation counts: an earlier rename the server confirms
 * late never puts its name back over a newer one. The list is read again from the server once no
 * change is waiting any more (read earlier, it would bring back names the server has not saved yet).
 */
export async function changeListFirst<T>(client: QueryClient, owner: string, id: string, change: (list: ChatSummary[]) => ChatSummary[], call: () => Promise<T>): Promise<T> {
  const key = chatListKey(owner)
  const book = changesOf(client, owner)
  const turn = ++book.next
  book.latest.set(id, turn)
  book.pending++
  const isLatest = () => book.latest.get(id) === turn
  // A list still on its way would put the old name back.
  await client.cancelQueries({ queryKey: key })
  const before = client.getQueryData<ChatSummary[]>(key)
  // What the cache holds afterwards (it may share parts with `before`), to tell whether it changed again since.
  const after = before ? client.setQueryData<ChatSummary[]>(key, change(before)) : undefined
  try {
    const result = await call()
    // A list read while the server was answering may have brought the old state back.
    if (isLatest()) client.setQueryData<ChatSummary[]>(key, (list) => list && change(list))
    return result
  } catch (error) {
    if (after && isLatest() && client.getQueryData(key) === after) client.setQueryData(key, before)
    throw error
  } finally {
    if (isLatest()) book.latest.delete(id)
    // Then the server's own list, to be sure, once nothing else is on its way.
    if (--book.pending === 0) void client.invalidateQueries({ queryKey: key })
  }
}

/**
 * Deletes conversation `id` on the server first and only then takes it out of `owner`'s list: for the
 * one being read or still answering, where leaving it at once would send the reader away from a chat
 * the server may well keep (it refuses while answering).
 */
export async function removeAfterServer(client: QueryClient, owner: string, id: string, call: () => Promise<void>): Promise<void> {
  await call()
  const key = chatListKey(owner)
  await client.cancelQueries({ queryKey: key })
  client.setQueryData<ChatSummary[]>(key, (list) => list && removeFromList(list, id))
  if (changesOf(client, owner).pending === 0) void client.invalidateQueries({ queryKey: key })
}

/** Deleting the chat being read, or one with a running message, waits for the server; any other leaves the list at once. */
export const deleteWaitsForServer = (conversation: Pick<Conversation, 'id' | 'messages'>, activeId: string | null | undefined) =>
  conversation.id === activeId || conversation.messages.some((m) => isRunMessage(m) && m.status === 'running')

/** Inline notice kind for a failed conversation delete: `deleteBusy` when an older backend refused with 409. */
export const deleteFailureKind = (error: unknown): 'deleteBusy' | 'delete' => (refusedWhileGenerating(error) ? 'deleteBusy' : 'delete')
