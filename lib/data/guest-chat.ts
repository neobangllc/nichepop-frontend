import { createGuestSession, askAsGuest, GuestAskError, importGuestChat, type GuestQuestion, type GuestSession, type GuestTurn } from '../api/guest-ask'
import { readSession, writeSession, type AuthSession } from '../auth'

export const GUEST_CHAT_KEY = 'nichepop.guest-chat.v1'
const SIGNUP_KEY = 'nichepop.guest-signup.v1'
const GUEST_EVENT = 'nichepop.guest-chat-change'

export type GuestChat = {
  session: GuestSession
  history: GuestTurn[]
  pending?: GuestQuestion
  exhausted?: boolean
}

function readLocal<T>(key: string): T | null {
  if (typeof window === 'undefined') return null
  try {
    return JSON.parse(window.localStorage.getItem(key) ?? 'null') as T | null
  } catch {
    return null
  }
}

export function readGuestChat(): GuestChat | null {
  const chat = readLocal<GuestChat>(GUEST_CHAT_KEY)
  return chat?.session?.guest_token && Array.isArray(chat.history) ? chat : null
}

export function readGuestToken(): string | undefined {
  return readGuestChat()?.session.guest_token
}

export function guestSignupOwner(guestToken: string): string | undefined {
  const signup = readLocal<{ guestToken: string; owner: string }>(SIGNUP_KEY)
  return signup?.guestToken === guestToken ? signup.owner : undefined
}

export function commitGuestAwareSignIn(session: AuthSession, guestToken?: string) {
  // Only the just-completed authentication response can establish this association.
  // The import API independently verifies that the token was bound at registration.
  if (session.user.is_new === true && guestToken && guestToken === readGuestToken()) {
    try {
      window.localStorage.setItem(SIGNUP_KEY, JSON.stringify({ guestToken, owner: session.user.id }))
    } catch {
      // Continue signing in if storage has become unavailable.
    }
  }
  writeSession(session)
}

function writeGuestChat(chat: GuestChat) {
  window.localStorage.setItem(GUEST_CHAT_KEY, JSON.stringify(chat))
  window.dispatchEvent(new Event(GUEST_EVENT))
}

export function subscribeGuestChat(change: () => void) {
  const storage = (event: StorageEvent) => {
    if (event.key === GUEST_CHAT_KEY || event.key === SIGNUP_KEY || event.key === null) change()
  }
  window.addEventListener('storage', storage)
  window.addEventListener(GUEST_EVENT, change)
  return () => {
    window.removeEventListener('storage', storage)
    window.removeEventListener(GUEST_EVENT, change)
  }
}

let currentOperation: Promise<unknown> = Promise.resolve()

async function withGuestChatLock<T>(action: () => Promise<T>): Promise<T> {
  if (navigator.locks) return navigator.locks.request(GUEST_CHAT_KEY, action)
  // The API also deduplicates request IDs and imports when browser-wide locks are unavailable.
  const next = currentOperation.then(action)
  currentOperation = next.catch(() => undefined)
  return next
}

export function submitGuestQuestion(
  question: GuestQuestion,
  retry: boolean,
  onStart: (question: GuestQuestion) => void,
  onDelta: (delta: string) => void,
): Promise<void> {
  return withGuestChatLock(async () => {
    if (readSession()) return
    const current = readGuestChat()
    if (current && guestSignupOwner(current.session.guest_token)) throw new GuestAskError('GUEST_SIGNUP_REQUIRED')
    if (current?.exhausted) throw new GuestAskError('GUEST_EXHAUSTED')
    if (retry && current?.pending?.request_id !== question.request_id) return
    if (!retry && current?.pending) throw new GuestAskError('GUEST_PENDING')
    const chat = current ?? { session: await createGuestSession(), history: [] }
    if (readSession()) return
    onStart(question)
    writeGuestChat({ ...chat, pending: question })
    try {
      const { turn, remaining } = await askAsGuest(chat.session, question, chat.history, onDelta)
      const history = chat.history.some((item) => item.request_id === turn.request_id) ? chat.history : [...chat.history, turn]
      writeGuestChat({ ...chat, history, pending: undefined, session: { ...chat.session, remaining } })
    } catch (error) {
      if (error instanceof GuestAskError && error.code !== 'GUEST_BUSY'
        && !(retry && (error.code === 'GUEST_RATE_LIMITED' || error.code === 'GUEST_UNAVAILABLE'))) {
        // Only a transport failure or an in-progress request needs the original ID on retry.
        // Preserve all receipts we have even if the server can no longer replay one lost answer.
        writeGuestChat({
          ...chat,
          pending: undefined,
          exhausted: error.code === 'GUEST_EXHAUSTED' || chat.exhausted,
          session: { ...chat.session, remaining: error.remaining ?? chat.session.remaining },
        })
      }
      throw error
    }
  })
}

export function saveGuestChat(session: AuthSession, refresh: () => Promise<unknown>): Promise<boolean> {
  return withGuestChatLock(async () => {
    const chat = readGuestChat()
    if (!chat?.history.length || guestSignupOwner(chat.session.guest_token) !== session.user.id || readSession()?.token !== session.token) return false

    await importGuestChat(session.token, chat.session.guest_token, chat.history)
    await refresh()
    if (readGuestToken() === chat.session.guest_token) {
      window.localStorage.removeItem(GUEST_CHAT_KEY)
      window.localStorage.removeItem(SIGNUP_KEY)
      window.dispatchEvent(new Event(GUEST_EVENT))
    }
    return true
  })
}
