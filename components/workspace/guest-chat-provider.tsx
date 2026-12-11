"use client"

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { useAccount } from "@/hooks/use-account"
import type { GuestQuestion } from "@/lib/api/guest-ask"
import { readSession } from "@/lib/auth"
import { chatListKey } from "@/lib/data/chat-list"
import { GUEST_CHAT_KEY, guestSignupOwner, readGuestChat, saveGuestChat, submitGuestQuestion, subscribeGuestChat, type GuestChat } from "@/lib/data/guest-chat"
import { DEMO_MODE } from "@/lib/demo"

function useGuestChatState() {
  const { session } = useAccount()
  const client = useQueryClient()
  const [chat, setChat] = useState<GuestChat | null>(null)
  const [asked, setAsked] = useState<GuestQuestion>()
  const [answer, setAnswer] = useState("")
  const [sending, setSending] = useState(false)
  const inFlight = useRef(false)
  const [importState, setImportState] = useState<{ key: string; failed: boolean }>()
  const attemptedImport = useRef("")
  const guestToken = chat?.session.guest_token
  const signupOwner = guestToken ? guestSignupOwner(guestToken) : undefined
  const importKey = session && session.user.id === signupOwner && chat?.history.length ? guestToken : undefined

  useEffect(() => {
    if (DEMO_MODE) return
    const sync = () => setChat(readGuestChat())
    sync()
    return subscribeGuestChat(sync)
  }, [])

  const send = useCallback(async (question: GuestQuestion, retry = false) => {
    if (inFlight.current) return
    inFlight.current = true
    setSending(true)
    try {
      await submitGuestQuestion(question, retry, setAsked, (delta) => setAnswer((text) => text + delta))
    } finally {
      inFlight.current = false
      setSending(false)
      setAsked(undefined)
      setAnswer("")
    }
  }, [])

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
      await saveGuestChat(session, async () => {
        if (readSession()?.token === session.token) {
          await refreshConversations(session.user.id)
        }
      })
      setImportState(undefined)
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

  return { chat, asked, answer, sending, send, save, signupOwner, importing: Boolean(importKey), importFailed: importState?.key === importKey && importState?.failed }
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
