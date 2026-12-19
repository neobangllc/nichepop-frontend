"use client"

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useLocale } from "@/components/i18n/locale-provider"
import { useAccount } from "@/hooks/use-account"
import { readSession } from "@/lib/auth"
import { chatDraftStorage, forgetChatDraft } from "@/lib/data/chat-drafts"
import { deleteConversation, getConversation, listConversations, listMessages, renameConversation as renameOnAccount, resumeRun, type StreamOptions } from "@/lib/api/agent"
import type { AnyReport } from "@/lib/api/report-list"
import { activeRunMessage, failRun, isRunMessage, runEventUpdate, fromStored, getSeedConversations, isReplyRunMessage, listedAt, markReportsDeleted, type ChatMessage, type Conversation, type RunError } from "@/lib/data/chat"
import { changeListFirst, CHAT_LIST_ROOT, chatListKey, chatListQueryOptions, forgetChatLists, removeAfterServer, removeFromList, renameInList, summariesFromPage, withoutDeleted, writeChatListCache, type ChatSummary } from "@/lib/data/chat-list"
import { cachedReportRows, liveReportsOf, type LiveReport } from "@/lib/data/ask-about-report"
import { loadSavedConversation, sameAccountAs } from "@/lib/data/open-conversation"
import { runError } from "@/lib/data/run-error"
import { HIDDEN_RELEASE_MS, RunFollowers, type RunKind } from "@/lib/data/run-followers"
import {
  deleteConversationCache,
  readConversationCache,
  renameConversationCache,
  workspaceKeys,
  writeConversationCache,
} from "@/lib/data/workspace-cache"
import { DEMO_MODE } from "@/lib/demo"
import { readRequestedBy } from "@/lib/requested-by"
import { ApiError } from "@/lib/api"
import { CHAT_KEY, CHAT_REMOVED_KEY } from "@/lib/storageKeys"

/** How many of the account's conversations the workspace lists. */
const HISTORY_LIMIT = 100

/** This browser's storage, where it can be used. */
const browserStorage = () => {
  try {
    return typeof window === "undefined" ? undefined : window.localStorage
  } catch {
    return undefined
  }
}

interface ChatStore {
  conversations: Conversation[]
  /** Update or create a conversation; demo conversations become the user's own once continued. */
  updateConversation: (id: string, update: (messages: ChatMessage[]) => ChatMessage[]) => void
  /**
   * Deletes a conversation: on the account for a real build, in this browser for a demo. One still
   * answering or waiting for a slot is deleted too: the backend stops its reply run first (backend
   * #156/#190; an older one refuses with 409 BUSY). Its reports are not touched (owner's skeleton,
   * 2026-12-09): one being written goes on, is charged when delivered, and stays on the Reports page,
   * where it can be stopped. It leaves the list at once and comes back when the account refuses (this
   * rejects then); with `waitForServer` (the one being read, or one still running) it stays until the
   * account has deleted it. Once deleted, the streams this page read for it are closed (the runs go
   * on), and nothing they or a list read late bring writes it back.
   */
  removeConversation: (id: string, options?: { waitForServer?: boolean }) => Promise<void>
  /** Gives a conversation a name; an empty one goes back to its first question. Shown at once; when the account refuses, the old name comes back and this rejects. */
  renameConversation: (id: string, title: string) => Promise<void>
  /**
   * Reports deleted on the Reports page (by id, and the run of one still being written): their cards
   * in the chats this visit holds say they were deleted, and one still running stops showing as such.
   */
  forgetReports: (reports: readonly { id: string; runId?: string }[]) => void
  /**
   * The reports of a conversation this visit knows are still being written or waiting for a slot (its
   * report cards being written, and `generating` rows of the Reports list naming it): deleting the
   * conversation leaves them going, and the dialog says so.
   */
  liveReports: (id: string) => LiveReport[]
  /**
   * A conversation changed elsewhere (a failed report retried in it from the Reports page): what this
   * visit holds of it is read again the next time it is opened, so its report card shows being written
   * again. One still writing a reply is left alone (its own stream keeps it current); report cards being
   * written are read again with it.
   */
  reloadConversation: (id: string) => void
  /** Fetches a saved conversation's messages the first time it is opened. Rejects when it cannot be read. */
  openConversation: (id: string) => Promise<void>
  /** Returns this account's browser-cached snapshot of a saved conversation (completed messages only) while fresh messages load. */
  peekCachedConversation: (id: string) => Conversation | null
  /** The account's saved conversations are still being listed. */
  loadingHistory: boolean
  /** Demo builds: points spent in this session, on top of the plan's demo usage. */
  spent: number
  spend: (points: number) => void
  /**
   * Reads a run into the message it writes, once for the whole workspace: a page that is left and
   * opened again does not read it a second time, and the reply keeps coming while the reader is
   * elsewhere. `toError` says why a reading failed; the balance is read again when it ends.
   */
  followRun: (
    conversationId: string,
    messageId: string,
    start: (options: StreamOptions, after?: string) => Promise<void>,
    toError: (error: unknown) => RunError,
    /** The backend deleted the conversation with the refusal (`conversationDeleted`): it has left the list already. */
    onDeleted?: (error: RunError) => void,
    kind?: RunKind,
  ) => Promise<void>
  /** The message's run is being read. */
  isFollowing: (messageId: string) => boolean
}

const ChatStoreContext = createContext<ChatStore | null>(null)

/**
 * Chats shared by the workspace sidebar and the Ask AI page, so a reply keeps streaming into its
 * chat while the reader is on another page. Demo builds keep them in localStorage next to the
 * seeded examples. Real builds list the account's saved conversations (TanStack Query, with a copy in
 * this browser for the next visit: lib/data/chat-list.ts) and fetch each one's messages when it is
 * opened; what this visit adds sits on top.
 */
export function ChatStoreProvider({ children }: { children: ReactNode }) {
  const locale = useLocale()
  const { ready, isAuthenticated, session, refresh } = useAccount()
  const client = useQueryClient()
  // The runs being read, kept here so leaving the Ask AI page and coming back never reads one twice.
  const runs = useRef(new RunFollowers())
  const seeds = useMemo(() => (DEMO_MODE ? getSeedConversations(locale) : []), [locale])
  const [custom, setCustom] = useState<Conversation[]>([])
  const [spent, setSpent] = useState(0)
  // Demo: the seeded examples the reader deleted.
  const [removed, setRemoved] = useState<string[]>([])
  // Real builds: conversations being deleted, out of the list until the account answers.
  const [removing, setRemoving] = useState<string[]>([])
  // Conversations the backend deleted with a refusal: kept out of the list even if a list read before that brings them back.
  const [gone, setGone] = useState<string[]>([])
  const opening = useRef(new Map<string, Promise<void>>())
  // Goes up whenever the account changes (or signs out), so a conversation still being read for the previous one is dropped.
  const accountTurn = useRef(0)
  // Conversations the backend deleted when it refused their first message: never read (they are gone).
  const deleted = useRef(new Set<string>())

  useEffect(() => {
    if (!DEMO_MODE) return
    try {
      const stored = window.localStorage.getItem(CHAT_KEY)
      if (stored) setCustom(fromStored(JSON.parse(stored)))
      const gone = window.localStorage.getItem(CHAT_REMOVED_KEY)
      if (gone) setRemoved(JSON.parse(gone))
    } catch {
      window.localStorage.removeItem(CHAT_KEY)
      window.localStorage.removeItem(CHAT_REMOVED_KEY)
    }
  }, [])

  // Real builds: the account's conversations, newest first. Another account starts from its own list.
  const token = !DEMO_MODE && isAuthenticated ? session?.token || "" : ""
  // What this visit added belongs to the account it was added for: another one never sees it, not even for one render.
  const [customFor, setCustomFor] = useState(token)
  if (customFor !== token) {
    setCustomFor(token)
    setCustom([])
    setRemoving([])
    setGone([])
  }
  useEffect(() => {
    if (DEMO_MODE || !token) return
    const followers = runs.current
    const pending = opening.current
    const turn = accountTurn
    return () => {
      // Signing out, or another account: its conversations leave with it.
      turn.current++
      pending.clear()
      followers.closeAll()
    }
  }, [token])

  // The saved list, kept per account (its user id): shown at once from this browser's copy, then read again.
  const owner = !DEMO_MODE && isAuthenticated ? session?.user.id || "" : ""
  const listQuery = useQuery(chatListQueryOptions(owner, browserStorage, async () => summariesFromPage((await listConversations({ limit: HISTORY_LIMIT })).items)))
  const fetched = owner ? listQuery.data : undefined
  const listed = useMemo(() => withoutDeleted(fetched, gone), [fetched, gone])
  useEffect(() => {
    if (owner && listed) writeChatListCache(browserStorage(), owner, listed)
  }, [owner, listed])
  // Signed out: every list goes, in memory and in this browser. Another account: the previous one's does.
  // (lib/auth.ts also clears the browser's copy when the session ends or changes hands, wherever that happens.)
  useEffect(() => {
    if (ready) forgetChatLists(client, browserStorage(), owner)
  }, [client, ready, owner])
  const loadingHistory = Boolean(owner) && listQuery.isPending

  const persist = useCallback((list: Conversation[]) => {
    if (DEMO_MODE) window.localStorage.setItem(CHAT_KEY, JSON.stringify(list))
  }, [])

  const peekCachedConversation = useCallback(
    (id: string): Conversation | null => {
      if (DEMO_MODE || !owner || !id || deleted.current.has(id)) return null
      return readConversationCache(browserStorage(), owner, id) ?? null
    },
    [owner],
  )

  const updateConversation = useCallback(
    (id: string, update: (messages: ChatMessage[]) => ChatMessage[]) => {
      // A deleted conversation stays deleted: a late event, error or queue read of its run is dropped.
      if (deleted.current.has(id)) return
      setCustom((prev) => {
        const base = prev.find((c) => c.id === id) ?? seeds.find((c) => c.id === id) ?? { id, messages: [], updatedAt: Date.now() }
        const messages = update(base.messages)
        // A chat moves to the top only when the reader asks something new; what a reply or report
        // brings while it is written leaves it where it is (two chats writing at once no longer swap places).
        const next: Conversation = { ...base, demo: false, remote: false, messages, updatedAt: listedAt(base.messages, messages, base.updatedAt, Date.now()) }
        const list = [next, ...prev.filter((c) => c.id !== id)]
        persist(list)
        return list
      })
    },
    [seeds, persist],
  )

  const openConversation = useCallback(
    (id: string) => {
      if (DEMO_MODE || !token || deleted.current.has(id)) return Promise.resolve()
      const known = custom.find((c) => c.id === id)
      // Only a saved conversation not opened yet, or one this visit has never seen (a link from a report).
      if (known && !known.remote) return Promise.resolve()
      const running = opening.current.get(id)
      if (running) return running
      // The account it is opened for: what comes back after another one signed in is dropped.
      const account = accountTurn.current
      const load = (async () => {
        // Checked against the session in storage when the answer lands: another tab's sign-in is there before this page re-renders.
        const stillSameAccount = sameAccountAs(token, () => readSession()?.token, () => accountTurn.current === account)
        let loaded: Awaited<ReturnType<typeof loadSavedConversation>>
        try {
          loaded = await loadSavedConversation(id, { getConversation, listMessages }, stillSameAccount)
        } catch (error) {
          if (error instanceof ApiError && (error.status === 404 || error.status === 400)) {
            deleteConversationCache(browserStorage(), owner, id)
          }
          throw error
        }
        // Deleted while its messages were on their way: it stays deleted.
        if (!loaded || deleted.current.has(id)) return
        const { detail, saved, messages: filled } = loaded
        setCustom((prev) => {
          if (deleted.current.has(id)) return prev
          const base = prev.find((c) => c.id === id)
          // The reader may have asked something here while the messages were on their way: keep what was added.
          if (base && !base.remote) return prev
          const running = activeRunMessage(detail.active_run, saved)
          // The list's name wins: it may have been renamed while the messages were on their way.
          const summary = client.getQueryData<ChatSummary[]>(chatListKey(owner))?.find((c) => c.id === id)
          const title = base?.title ?? (summary ? summary.title : detail.conversation.title || undefined)
          const updatedAt = base?.updatedAt ?? summary?.updatedAt ?? (Date.parse(detail.conversation.updated_at) || Date.now())
          const requestedBy = base?.requestedBy ?? summary?.requestedBy ?? readRequestedBy(detail.conversation.requested_by)
          const next: Conversation = { id, title, updatedAt, messages: running ? [...filled, running] : filled, remote: false, ...(requestedBy ? { requestedBy } : {}) }
          writeConversationCache(browserStorage(), owner, next, () => readSession()?.user.id === owner)
          return base ? prev.map((c) => (c.id === id ? next : c)) : [next, ...prev]
        })
      })().finally(() => opening.current.delete(id))
      opening.current.set(id, load)
      return load
    },
    [client, custom, owner, token],
  )

  // The conversations as last rendered, to put a name back when renaming fails.
  const customRef = useRef(custom)
  useEffect(() => {
    customRef.current = custom
  }, [custom])

  const removeConversation = useCallback(
    async (id: string, { waitForServer = false } = {}) => {
      if (!DEMO_MODE && waitForServer) {
        await removeAfterServer(client, owner, id, () => deleteConversation(id))
      } else if (!DEMO_MODE) {
        // Out of the list at once; back where it was when the account refuses.
        setRemoving((prev) => [...prev, id])
        try {
          await changeListFirst(client, owner, id, (list) => removeFromList(list, id), () => deleteConversation(id))
        } finally {
          setRemoving((prev) => prev.filter((c) => c !== id))
        }
      }
      // Deleted: the backend stopped its replies; its reports go on (the Reports page keeps showing and
      // polling them). Every reading of it is closed, and nothing brings the deleted conversation back.
      deleted.current.add(id)
      runs.current.drop(id)
      // A reply it stopped may have held points (this visit may not have known of it): the balance is read again.
      if (!DEMO_MODE) void refresh()
      if (!DEMO_MODE) setGone((prev) => (prev.includes(id) ? prev : [...prev, id]))
      if (!DEMO_MODE && owner) deleteConversationCache(browserStorage(), owner, id)
      // Its unsent text in the Ask AI box goes with it (task #90).
      forgetChatDraft(chatDraftStorage(), owner, id)
      setCustom((prev) => {
        const list = prev.filter((c) => c.id !== id)
        persist(list)
        return list
      })
      if (DEMO_MODE) {
        setRemoved((prev) => {
          const list = prev.includes(id) ? prev : [...prev, id]
          window.localStorage.setItem(CHAT_REMOVED_KEY, JSON.stringify(list))
          return list
        })
      }
    },
    [client, owner, persist, refresh],
  )

  const renameConversation = useCallback(
    async (id: string, title: string) => {
      const name = title.trim().slice(0, 120) || undefined
      const before = customRef.current.find((c) => c.id === id)
      setCustom((prev) => {
        // A seeded example becomes the reader's own once it is renamed.
        const base = prev.find((c) => c.id === id) ?? seeds.find((c) => c.id === id)
        if (!base) return prev
        const next: Conversation = { ...base, demo: false, title: name }
        const list = prev.some((c) => c.id === id) ? prev.map((c) => (c.id === id ? next : c)) : [next, ...prev]
        persist(list)
        return list
      })
      if (DEMO_MODE) return
      try {
        await changeListFirst(client, owner, id, (list) => renameInList(list, id, name), () => renameOnAccount(id, name ?? ""))
        if (owner) renameConversationCache(browserStorage(), owner, id, name, () => readSession()?.user.id === owner)
      } catch (error) {
        // The old name comes back, unless it has been renamed again since.
        if (before) setCustom((prev) => prev.map((c) => (c.id === id && c.title === name ? { ...c, title: before.title } : c)))
        throw error
      }
    },
    [client, owner, seeds, persist],
  )

  const spend = useCallback((points: number) => setSpent((value) => value + points), [])

  const reloadConversation = useCallback(
    (id: string) => {
      if (DEMO_MODE) return
      // A reply being written is left alone (its words would be read over). Report cards being written
      // are not (step two: they run beside the conversation): their readings are closed, and the cards
      // the backend sends are followed again under their own ids.
      const replying = (messages: ChatMessage[]) => messages.some((m) => isReplyRunMessage(m) && m.status === "running")
      const known = customRef.current.find((c) => c.id === id)
      if (!known || known.remote || replying(known.messages)) return
      runs.current.drop(id, "report")
      setCustom((prev) => {
        const now = prev.find((c) => c.id === id)
        if (!now || now.remote || replying(now.messages)) return prev
        return prev.map((c) => (c.id === id ? { ...c, remote: true } : c))
      })
      // The copy this browser kept shows the failed card: not shown first any more.
      if (owner) deleteConversationCache(browserStorage(), owner, id)
    },
    [owner],
  )

  const liveReports = useCallback(
    (id: string) =>
      liveReportsOf(id, customRef.current.find((c) => c.id === id)?.messages ?? [], DEMO_MODE ? [] : cachedReportRows(client, owner), (reportId) => {
        // The report as this visit last read it by id (its card, or its page on the Reports page).
        for (const [, data] of client.getQueriesData<AnyReport | null>({ queryKey: workspaceKeys.reportAnyLocale(owner, reportId) })) {
          if (data === null) return "deleted"
          if (data && data.kind !== "daily") return data.oneOff.status
        }
        return undefined
      }),
    [client, owner],
  )

  const forgetReports = useCallback(
    (reports: readonly { id: string; runId?: string }[]) => {
      if (reports.length === 0) return
      setCustom((prev) => {
        let changed = false
        const list = prev.map((c) => {
          const messages = markReportsDeleted(c.messages, reports)
          if (messages === c.messages) return c
          changed = true
          return { ...c, messages }
        })
        if (!changed) return prev
        persist(list)
        return list
      })
    },
    [persist],
  )

  // Leaving the workspace (signing out, another account) closes every reading.
  useEffect(() => {
    const followers = runs.current
    return () => followers.closeAll()
  }, [])

  /** Takes a conversation the backend deleted out of the list, without asking the backend again. */
  const forgetConversation = useCallback(
    (id: string) => {
      deleted.current.add(id)
      setGone((prev) => (prev.includes(id) ? prev : [...prev, id]))
      runs.current.close(id)
      if (!DEMO_MODE && owner) deleteConversationCache(browserStorage(), owner, id)
      client.setQueryData<ChatSummary[]>(chatListKey(owner), (list) => list && removeFromList(list, id))
      setCustom((prev) => {
        const list = prev.filter((c) => c.id !== id)
        persist(list)
        return list
      })
    },
    [client, owner, persist],
  )

  const followRun = useCallback(
    (
      conversationId: string,
      messageId: string,
      start: (options: StreamOptions, after?: string) => Promise<void>,
      toError: (error: unknown) => RunError,
      onDeleted?: (error: RunError) => void,
      kind: RunKind = "reply",
    ) =>
      runs.current.follow(
        conversationId,
        messageId,
        ({ signal, onEvent, after }) => start({ signal, onEvent, locale }, after),
        {
          onEvent: (event) => {
            // The backend handed back a report already shown on another card here (the same subject
            // started again): the event drops this card, and its reading is closed with it (once the
            // update has run on the latest messages; closing twice is harmless).
            updateConversation(conversationId, runEventUpdate(messageId, event, () => queueMicrotask(() => runs.current.stop(messageId))))
            if (event.type === "run.completed" && event.data.credits_charged) spend(event.data.credits_charged)
          },
          onError: (error) => {
            const problem = toError(error)
            if (!problem.conversationDeleted) return updateConversation(conversationId, (messages) => failRun(messages, messageId, problem))
            forgetConversation(conversationId)
            onDeleted?.(problem)
          },
          onEnd: (last) => {
            void refresh()
            // Persist completed messages of this conversation so a reload shows the latest turn at once.
            if (!DEMO_MODE && owner && !deleted.current.has(conversationId)) {
              setCustom((prev) => {
                const latest = prev.find((c) => c.id === conversationId)
                if (latest && !deleted.current.has(conversationId)) {
                  writeConversationCache(browserStorage(), owner, latest, () => readSession()?.user.id === owner)
                }
                return prev
              })
              void client.invalidateQueries({ queryKey: workspaceKeys.reportsAll(owner) })
              // A report's run ended: its card reads the report again, which says how it ended.
              if (kind === "report") void client.invalidateQueries({ queryKey: ["workspace", owner, "report"] })
            }
            // The list again: a new conversation is on it now, with the name the backend gave it.
            void client.invalidateQueries({ queryKey: CHAT_LIST_ROOT })
            // A lookup still running when a run stops is charged and refunded after its last event; read the balance again.
            if (last === "run.canceled" || last === "run.failed") setTimeout(() => void refresh(), 15_000)
          },
        },
        kind,
      ),
    [client, forgetConversation, locale, owner, refresh, spend, updateConversation],
  )
  const isFollowing = useCallback((messageId: string) => runs.current.isFollowing(messageId), [])

  // A tab left in the background gives its streams back after HIDDEN_RELEASE_MS (each run's stream is a
  // connection held open; over HTTP/1.1 a browser keeps at most 6 per host, across tabs, and a tab full
  // of streams would hold every other request back). The runs go on; once the tab is shown again each
  // run still being written here is read again from the last event shown.
  useEffect(() => {
    if (DEMO_MODE || typeof document === "undefined") return
    let timer: ReturnType<typeof setTimeout> | undefined
    const onChange = () => {
      clearTimeout(timer)
      if (document.hidden) {
        timer = setTimeout(() => {
          if (document.hidden) runs.current.closeShown()
        }, HIDDEN_RELEASE_MS)
        return
      }
      for (const conversation of customRef.current) {
        if (conversation.remote || deleted.current.has(conversation.id)) continue
        for (const m of conversation.messages) {
          if (!isRunMessage(m) || m.status !== "running" || !m.runId || runs.current.isFollowing(m.id)) continue
          const runId = m.runId
          void followRun(conversation.id, m.id, (options, after) => resumeRun(runId, options, after), runError, undefined, m.role === "report" ? "report" : "reply")
        }
      }
    }
    document.addEventListener("visibilitychange", onChange)
    return () => {
      clearTimeout(timer)
      document.removeEventListener("visibilitychange", onChange)
    }
  }, [followRun])

  const conversations = useMemo(() => {
    const summaries = new Map((listed ?? []).map((c) => [c.id, c]))
    // What this visit holds wins over the saved copy; a chat without a name of its own takes the account's (the backend names new ones).
    const own = custom.map((c) => (c.title === undefined && summaries.get(c.id)?.title ? { ...c, title: summaries.get(c.id)?.title } : c))
    const saved: Conversation[] = (listed ?? []).filter((c) => !custom.some((p) => p.id === c.id)).map((c) => ({ ...c, messages: [], remote: true }))
    const examples = seeds.filter((seed) => !removed.includes(seed.id) && !custom.some((c) => c.id === seed.id))
    return [...own, ...saved, ...examples].filter((c) => !removing.includes(c.id)).sort((a, b) => b.updatedAt - a.updatedAt)
  }, [custom, listed, seeds, removed, removing])

  const value = useMemo(
    () => ({ conversations, updateConversation, removeConversation, renameConversation, forgetReports, liveReports, reloadConversation, openConversation, peekCachedConversation, loadingHistory, spent, spend, followRun, isFollowing }),
    [conversations, updateConversation, removeConversation, renameConversation, forgetReports, liveReports, reloadConversation, openConversation, peekCachedConversation, loadingHistory, spent, spend, followRun, isFollowing],
  )
  return <ChatStoreContext.Provider value={value}>{children}</ChatStoreContext.Provider>
}

export function useChatStore() {
  const store = useContext(ChatStoreContext)
  if (!store) throw new Error("useChatStore must be used inside the workspace")
  return store
}
