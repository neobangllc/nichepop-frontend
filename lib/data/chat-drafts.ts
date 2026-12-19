/**
 * What the reader typed in the Ask AI box and has not sent, kept per account and per conversation (task
 * #90, 2026-12-19): each conversation keeps its own unsent text, a new chat (no `?c=`) its own too, and
 * going back to a conversation finds its text there again, after a reload as well. Kept in this
 * browser's localStorage, one entry per account ("" — a guest, or an expired session whose account is not
 * known — under GUEST_OWNER). Storage blocked or full changes nothing but that: the box still works.
 *
 * Signing out or another account signing in forgets the previous account's texts (boxOwnerChanged, as the
 * box itself was emptied before); a guest signing in takes the text in the box along into the account.
 */

export const CHAT_DRAFTS_KEY = 'nichepop.ask-drafts.v1'
/** The account of a guest (or of an expired session whose account is not known). */
export const GUEST_OWNER = '*guest'
/** The new chat (「新对话」, no conversation yet). */
export const NEW_CHAT = '*new'
/** Texts kept per account at most; the oldest go first. */
export const MAX_DRAFTS = 50

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
type Saved = Record<string, { text: string; at: number }>

const storageKey = (owner: string) => `${CHAT_DRAFTS_KEY}:${owner || GUEST_OWNER}`
const chatKey = (chat: string | null) => chat || NEW_CHAT

function readSaved(storage: Store | null, owner: string): Saved {
  if (!storage) return {}
  try {
    const raw = storage.getItem(storageKey(owner))
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const saved: Saved = {}
    for (const [chat, entry] of Object.entries(parsed as Record<string, unknown>)) {
      const value = entry as { text?: unknown; at?: unknown } | null
      if (value && typeof value.text === 'string' && value.text) saved[chat] = { text: value.text, at: typeof value.at === 'number' ? value.at : 0 }
    }
    return saved
  } catch {
    return {}
  }
}

function writeSaved(storage: Store | null, owner: string, saved: Saved): void {
  if (!storage) return
  try {
    const entries = Object.entries(saved)
    if (entries.length === 0) {
      storage.removeItem(storageKey(owner))
      return
    }
    const kept = entries.sort((a, b) => b[1].at - a[1].at).slice(0, MAX_DRAFTS)
    storage.setItem(storageKey(owner), JSON.stringify(Object.fromEntries(kept)))
  } catch {
    // Storage blocked or full: the box still has it while the page is open.
  }
}

/** The unsent text kept for `chat` (null: the new chat) of `owner`; "" when none. */
export function chatDraft(storage: Store | null, owner: string, chat: string | null): string {
  return readSaved(storage, owner)[chatKey(chat)]?.text ?? ''
}

/** Keeps `text` as the unsent text of `chat`; an empty (or blank) text forgets it. */
export function keepChatDraft(storage: Store | null, owner: string, chat: string | null, text: string, now = Date.now()): void {
  const saved = readSaved(storage, owner)
  const key = chatKey(chat)
  if (text.trim()) {
    if (saved[key]?.text === text) return
    saved[key] = { text, at: now }
  } else {
    if (!(key in saved)) return
    delete saved[key]
  }
  writeSaved(storage, owner, saved)
}

/**
 * A question that did not go, back in the box of the conversation it was sent from while another one is
 * shown: kept as that conversation's text, unless something else was typed there since.
 */
export function putBackChatDraft(storage: Store | null, owner: string, chat: string | null, text: string, now = Date.now()): void {
  if (chatDraft(storage, owner, chat).trim()) return
  keepChatDraft(storage, owner, chat, text, now)
}

/** Forgets the unsent text of one conversation (deleted, task #90). */
export function forgetChatDraft(storage: Store | null, owner: string, chat: string | null): void {
  const saved = readSaved(storage, owner)
  const key = chatKey(chat)
  if (!(key in saved)) return
  delete saved[key]
  writeSaved(storage, owner, saved)
}

/** Forgets every unsent text of `owner` (signed out, or another account signed in). */
export function forgetChatDrafts(storage: Store | null, owner: string): void {
  if (!storage) return
  try {
    storage.removeItem(storageKey(owner))
  } catch {
    // Storage blocked.
  }
}

/** The box: whose and which conversation's text it shows. Not `loaded` until the account is known. */
export interface DraftBox {
  owner: string
  chat: string | null
  text: string
  loaded: boolean
}

/**
 * The box once the account (`next.owner`) or the open conversation (`next.chat`) is not the one it shows.
 * - First load (the account just became known): its kept text, unless something was typed meanwhile.
 * - `cleared` (signed out, another account; lib/data/lapsed-draft.ts boxOwnerChanged): the previous
 *   account's texts are forgotten, and the box shows the new account's own.
 * - Otherwise a change of account (a guest signing in) keeps the box's text, now the account's.
 * - `carry`: the page itself moved the conversation (the new chat got its conversation on the first
 *   send; refused, it went back to a new chat): the box's text goes with it, and stays no longer where it was.
 * - Any other change of conversation shows that conversation's own text ("" when none).
 * A signed-in account forgets what a guest kept in this browser: it is not left for the next guest.
 */
export function moveBox(storage: Store | null, box: DraftBox, next: { owner: string; chat: string | null }, { cleared = false, carry = false } = {}): DraftBox {
  const stored = () => chatDraft(storage, next.owner, next.chat)
  let text: string
  if (!box.loaded) {
    text = box.text || stored()
  } else if (box.owner !== next.owner) {
    if (cleared) {
      forgetChatDrafts(storage, box.owner)
      text = stored()
    } else {
      text = box.chat === next.chat || carry ? box.text || stored() : stored()
    }
  } else if (box.chat !== next.chat && carry) {
    text = box.text || stored()
    forgetChatDraft(storage, box.owner, box.chat)
  } else {
    text = stored()
  }
  if (next.owner) forgetChatDrafts(storage, '')
  return { owner: next.owner, chat: next.chat, text, loaded: true }
}

export function chatDraftStorage(): Store | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}
