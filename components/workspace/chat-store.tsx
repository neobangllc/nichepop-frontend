"use client"

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { useLocale } from "@/components/i18n/locale-provider"
import { useAccount } from "@/hooks/use-account"
import { deleteConversation, getConversation, listConversations, listMessages, renameConversation as renameOnAccount, type StreamOptions } from "@/lib/api/agent"
import { getReport } from "@/lib/api/reports"
import { activeRunMessage, applyRunEvent, failRun, fromStored, getSeedConversations, messagesFromServer, type ChatMessage, type Conversation, type RunError } from "@/lib/data/chat"
import { RunFollowers } from "@/lib/data/run-followers"
import { DEMO_MODE } from "@/lib/demo"
import { CHAT_KEY, CHAT_REMOVED_KEY } from "@/lib/storageKeys"

/** How many of the account's conversations the workspace lists. */
const HISTORY_LIMIT = 100

interface ChatStore {
  conversations: Conversation[]
  /** Update or create a conversation; demo conversations become the user's own once continued. */
  updateConversation: (id: string, update: (messages: ChatMessage[]) => ChatMessage[]) => void
  /** Deletes a conversation: on the account for a real build (the API refuses while it is answering), in this browser for a demo. */
  removeConversation: (id: string) => Promise<void>
  /** Gives a conversation a name; an empty one goes back to its first question. */
  renameConversation: (id: string, title: string) => Promise<void>
  /** Fetches a saved conversation's messages the first time it is opened. Rejects when it cannot be read. */
  openConversation: (id: string) => Promise<void>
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
  ) => Promise<void>
  /** The message's run is being read. */
  isFollowing: (messageId: string) => boolean
}

const ChatStoreContext = createContext<ChatStore | null>(null)

/**
 * Chats shared by the workspace sidebar and the Ask AI page, so a reply keeps streaming into its
 * chat while the reader is on another page. Demo builds keep them in localStorage next to the
 * seeded examples. Real builds list the account's saved conversations and fetch each one's
 * messages when it is opened; what this visit adds sits on top.
 */
export function ChatStoreProvider({ children }: { children: ReactNode }) {
  const locale = useLocale()
  const { isAuthenticated, session, refresh } = useAccount()
  // The runs being read, kept here so leaving the Ask AI page and coming back never reads one twice.
  const runs = useRef(new RunFollowers())
  const seeds = useMemo(() => (DEMO_MODE ? getSeedConversations(locale) : []), [locale])
  const [custom, setCustom] = useState<Conversation[]>([])
  const [spent, setSpent] = useState(0)
  // Demo: the seeded examples the reader deleted.
  const [removed, setRemoved] = useState<string[]>([])
  // The account whose saved conversations have been listed (or could not be).
  const [listedFor, setListedFor] = useState("")
  const opening = useRef(new Map<string, Promise<void>>())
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
  useEffect(() => {
    if (DEMO_MODE || !token) return
    let stale = false
    const followers = runs.current
    listConversations({ limit: HISTORY_LIMIT })
      .then((page) => {
        if (stale) return
        const saved: Conversation[] = (page.items ?? []).map((c) => ({ id: c.id, title: c.title || undefined, messages: [], updatedAt: Date.parse(c.updated_at) || Date.now(), remote: true }))
        // What this visit already holds (a chat started before the list arrived) wins over the saved copy.
        setCustom((prev) => [...prev, ...saved.filter((c) => !prev.some((p) => p.id === c.id))])
      })
      .catch(() => {
        // The list is a convenience: without it the workspace still works for this visit's chats.
      })
      .finally(() => {
        if (!stale) setListedFor(token)
      })
    return () => {
      // Signing out, or another account: its conversations leave with it.
      stale = true
      opening.current.clear()
      followers.closeAll()
      setCustom([])
    }
  }, [token])
  const loadingHistory = Boolean(token) && listedFor !== token

  const persist = useCallback((list: Conversation[]) => {
    if (DEMO_MODE) window.localStorage.setItem(CHAT_KEY, JSON.stringify(list))
  }, [])

  const updateConversation = useCallback(
    (id: string, update: (messages: ChatMessage[]) => ChatMessage[]) => {
      setCustom((prev) => {
        const base = prev.find((c) => c.id === id) ?? seeds.find((c) => c.id === id) ?? { id, messages: [], updatedAt: Date.now() }
        const next: Conversation = { ...base, demo: false, remote: false, messages: update(base.messages), updatedAt: Date.now() }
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
      const load = (async () => {
        // The conversation itself too: its title (the list may not have arrived yet) and a run still going.
        const [detail, saved] = await Promise.all([getConversation(id), listMessages(id)])
        const messages = messagesFromServer(saved)
        // A report message carries its id; the body is read separately, and one that cannot be read is left out.
        const filled = await Promise.all(
          messages.map(async (message) => {
            if (message.role !== "report" || !message.reportId || message.report) return message
            try {
              return { ...message, report: (await getReport(message.reportId)).report }
            } catch {
              return { ...message, status: "failed" as const, error: { code: "generic" } }
            }
          }),
        )
        setCustom((prev) => {
          const base = prev.find((c) => c.id === id)
          // The reader may have asked something here while the messages were on their way: keep what was added.
          if (base && !base.remote) return prev
          const running = activeRunMessage(detail.active_run, saved)
          const title = base?.title ?? (detail.conversation.title || undefined)
          const updatedAt = base?.updatedAt ?? (Date.parse(detail.conversation.updated_at) || Date.now())
          const next: Conversation = { id, title, updatedAt, messages: running ? [...filled, running] : filled, remote: false }
          return base ? prev.map((c) => (c.id === id ? next : c)) : [next, ...prev]
        })
      })().finally(() => opening.current.delete(id))
      opening.current.set(id, load)
      return load
    },
    [custom, token],
  )

  const removeConversation = useCallback(
    async (id: string) => {
      if (!DEMO_MODE) await deleteConversation(id)
      runs.current.close(id)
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
    [persist],
  )

  const renameConversation = useCallback(
    async (id: string, title: string) => {
      const name = title.trim().slice(0, 120)
      if (!DEMO_MODE) await renameOnAccount(id, name)
      setCustom((prev) => {
        // A seeded example becomes the reader's own once it is renamed.
        const base = prev.find((c) => c.id === id) ?? seeds.find((c) => c.id === id)
        if (!base) return prev
        const next: Conversation = { ...base, demo: false, title: name || undefined }
        const list = prev.some((c) => c.id === id) ? prev.map((c) => (c.id === id ? next : c)) : [next, ...prev]
        persist(list)
        return list
      })
    },
    [seeds, persist],
  )

  const spend = useCallback((points: number) => setSpent((value) => value + points), [])

  // Leaving the workspace (signing out, another account) closes every reading.
  useEffect(() => {
    const followers = runs.current
    return () => followers.closeAll()
  }, [])

  /** Takes a conversation the backend deleted out of the list, without asking the backend again. */
  const forgetConversation = useCallback(
    (id: string) => {
      deleted.current.add(id)
      runs.current.close(id)
      setCustom((prev) => {
        const list = prev.filter((c) => c.id !== id)
        persist(list)
        return list
      })
    },
    [persist],
  )

  const followRun = useCallback(
    (
      conversationId: string,
      messageId: string,
      start: (options: StreamOptions, after?: string) => Promise<void>,
      toError: (error: unknown) => RunError,
      onDeleted?: (error: RunError) => void,
    ) =>
      runs.current.follow(conversationId, messageId, ({ signal, onEvent, after }) => start({ signal, onEvent, locale }, after), {
        onEvent: (event) => {
          updateConversation(conversationId, (messages) => applyRunEvent(messages, messageId, event))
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
          // A lookup still running when a run stops is charged and refunded after its last event; read the balance again.
          if (last === "run.canceled" || last === "run.failed") setTimeout(() => void refresh(), 15_000)
        },
      }),
    [forgetConversation, locale, refresh, spend, updateConversation],
  )
  const isFollowing = useCallback((messageId: string) => runs.current.isFollowing(messageId), [])

  const conversations = useMemo(
    () => [...custom, ...seeds.filter((seed) => !removed.includes(seed.id) && !custom.some((c) => c.id === seed.id))].sort((a, b) => b.updatedAt - a.updatedAt),
    [custom, seeds, removed],
  )

  const value = useMemo(
    () => ({ conversations, updateConversation, removeConversation, renameConversation, openConversation, loadingHistory, spent, spend, followRun, isFollowing }),
    [conversations, updateConversation, removeConversation, renameConversation, openConversation, loadingHistory, spent, spend, followRun, isFollowing],
  )
  return <ChatStoreContext.Provider value={value}>{children}</ChatStoreContext.Provider>
}

export function useChatStore() {
  const store = useContext(ChatStoreContext)
  if (!store) throw new Error("useChatStore must be used inside the workspace")
  return store
}
