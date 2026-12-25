"use client"

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { usePathname } from "next/navigation"
import { useQueryClient } from "@tanstack/react-query"
import { useAccount } from "@/hooks/use-account"
import { GUEST_DAILY_LIMIT, GuestAskError, type GuestQuestion } from "@/lib/api/guest-ask"
import { readSession } from "@/lib/auth"
import { chatListKey } from "@/lib/data/chat-list"
import type { ChatMessage } from "@/lib/data/chat"
import {
  GUEST_CHAT_KEY, GUEST_IMPORTED_EVENT, blockingPending, checkGuestAvailable, dropEmptyGuestChat, guestImportable, guestChatTitle, guestEntries, guestMessages, guestMonitorSettings, guestRemaining, guestUsed,
  incompleteReplies, readGuestChat, saveGuestChat, submitGuestQuestion, subscribeGuestChat, type GuestChat,
} from "@/lib/data/guest-chat"
import { DEMO_MODE } from "@/lib/demo"

function useGuestChatState() {
  const { session, ready, isAuthenticated } = useAccount()
  const client = useQueryClient()
  const [chat, setChat] = useState<GuestChat | null>(null)
  // This browser's one free question was counted (task #104): kept apart from the conversation, which goes on import.
  const [used, setUsed] = useState(false)
  const [asked, setAsked] = useState<GuestQuestion>()
  // The conversation while an answer streams in (its reply, steps and cards as they come).
  const [live, setLive] = useState<ChatMessage[] | null>(null)
  const [sending, setSending] = useState(false)
  // The connection went after the question got through: being picked up again (12-25).
  const [reconnecting, setReconnecting] = useState(false)
  const inFlight = useRef(false)
  const [importState, setImportState] = useState<{ key: string; failed: boolean }>()
  const attemptedImport = useRef("")
  const guestToken = chat?.session.guest_token
  // Any account signed in in this browser takes the conversation in (2026-12-15, rule 7), unless the
  // server has already said it cannot (then it is not tried again for that account).
  // An answer still on its way counts too: the import fetches it first (2026-12-15 joint run).
  const importKey = session && guestImportable(chat, session.user.id) ? `${guestToken}:${session.user.id}` : undefined

  useEffect(() => {
    if (DEMO_MODE) return
    const sync = () => {
      setChat(readGuestChat())
      setUsed(guestUsed())
    }
    sync()
    return subscribeGuestChat(sync)
  }, [])

  // What Ask AI knew when it opened (GUEST_UNAVAILABLE, GUEST_DAILY_LIMIT); null until known.
  const [availability, setAvailability] = useState<"available" | "unavailable" | "daily" | "unknown" | null>(null)
  const send = useCallback(async (question: GuestQuestion, retry = false) => {
    if (inFlight.current) return
    inFlight.current = true
    setSending(true)
    try {
      const counted = await submitGuestQuestion(question, retry, setAsked, setLive, setReconnecting)
      // A counted answer: today's free questions on the site were not all used after all (a new day). An
      // account question's fixed answer is free and says nothing about them (task #46 joint run, item 4).
      if (counted) setAvailability((state) => (state === "daily" ? "available" : state))
    } catch (error) {
      // Today's free questions on the site all used: said until a counted answer comes, whatever else is asked meanwhile.
      if (error instanceof GuestAskError && error.code === GUEST_DAILY_LIMIT) setAvailability("daily")
      throw error
    } finally {
      inFlight.current = false
      setSending(false)
      setReconnecting(false)
      setAsked(undefined)
      setLive(null)
    }
  }, [])

  const guestNow = ready && !isAuthenticated && !DEMO_MODE
  // Guest questions switched off (503 GUEST_UNAVAILABLE): said as soon as Ask AI opens, not after a question.
  // Checked on Ask AI only (it may take a guest credential), once per visit; null until known.
  const pathname = usePathname()
  const onAsk = pathname === "/ask"
  useEffect(() => {
    if (!guestNow || !onAsk || availability !== null) return
    let current = true
    void checkGuestAvailable().then((state) => {
      if (current) setAvailability(state)
    })
    return () => {
      current = false
    }
  }, [guestNow, onAsk, availability])

  const refreshConversations = useCallback(async (owner: string) => {
    const query = { queryKey: chatListKey(owner), exact: true }
    // An initial list read may have started before the import committed.
    await client.cancelQueries(query)
    await client.invalidateQueries(query, { throwOnError: true })
  }, [client])

  const save = useCallback(async () => {
    if (!session || !importKey) return
    setImportState({ key: importKey, failed: false })
    try {
      const conversationId = await saveGuestChat(session, async () => {
        if (readSession()?.token === session.token) {
          await refreshConversations(session.user.id)
        }
      })
      setImportState(undefined)
      if (conversationId) window.dispatchEvent(new CustomEvent(GUEST_IMPORTED_EVENT, { detail: conversationId }))
    } catch {
      setImportState({ key: importKey, failed: true })
    }
  }, [importKey, refreshConversations, session])

  useEffect(() => {
    if (!importKey) {
      attemptedImport.current = ""
      return
    }
    if (attemptedImport.current === importKey) return
    attemptedImport.current = importKey
    void save()
  }, [importKey, save])

  // Signed in with a guest credential here and nothing in its conversation to take in (12-24 report): the
  // credential goes, so a later sign-out takes a new one (the used mark is not touched).
  const emptyGuestChat = Boolean(session && chat && !chat.history.length && !chat.pending)
  useEffect(() => {
    if (emptyGuestChat) void dropEmptyGuestChat()
  }, [emptyGuestChat])

  useEffect(() => {
    if (!importKey || !session) return
    const onStorage = (event: StorageEvent) => {
      if (event.key === GUEST_CHAT_KEY && event.newValue === null && readSession()?.token === session.token) {
        void refreshConversations(session.user.id).catch(() => undefined)
      }
    }
    window.addEventListener("storage", onStorage)
    return () => window.removeEventListener("storage", onStorage)
  }, [importKey, refreshConversations, session])

  const entries = useMemo(() => guestEntries(chat), [chat])
  const messages = useMemo(() => live ?? guestMessages(chat), [chat, live])
  const incomplete = useMemo(() => incompleteReplies(chat), [chat])
  const importing = Boolean(importKey)
  // Signed out (not in a demo): the reader is a guest, whose one conversation is this one.
  const guest = guestNow
  return {
    chat,
    entries,
    /** The conversation as the page shows it, as a signed-in one's messages (live while an answer streams in). */
    messages,
    /** Replies cut off midway, by message ID, with the question to ask again. */
    incomplete,
    monitorSettings: (cardId: string) => guestMonitorSettings(chat, cardId),
    title: guestChatTitle(chat) || asked?.content.trim() || "",
    remaining: guestRemaining(chat, used),
    blockingPending: blockingPending(chat),
    /** The guest conversation has a question in it, shown in the sidebar (as a guest, or while it is being taken in). */
    visible: (guest || importing) && (entries.length > 0 || Boolean(asked)),
    /** A guest with a conversation already: 「新对话」 asks them to sign in (2026-12-15, rule 5). */
    hasChat: guest && (entries.length > 0 || Boolean(asked)),
    unavailable: guest && availability === "unavailable",
    /** Today's free questions on the site are all used (task #46), known when Ask AI opened. */
    dailyLimit: guest && availability === "daily",
    /** Whether guests can ask is not known yet: the count waits for it. */
    checking: guest && availability === null,
    asked, sending, send, save,
    /** While sending: the connection went and is being picked up again (「正在重新连接…」, 12-25). */
    reconnecting: sending && reconnecting,
    importing,
    importFailed: importState?.key === importKey && importState?.failed,
  }
}

const GuestChatContext = createContext<ReturnType<typeof useGuestChatState> | null>(null)

export function GuestChatProvider({ children }: { children: ReactNode }) {
  const value = useGuestChatState()
  return <GuestChatContext.Provider value={value}>{children}</GuestChatContext.Provider>
}

export function useGuestChat() {
  const context = useContext(GuestChatContext)
  if (!context) throw new Error("useGuestChat must be used within GuestChatProvider")
  return context
}
