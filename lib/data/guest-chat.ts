import { GUEST_CONNECT_MS, createGuestSession, askAsGuest, GUEST_DAILY_LIMIT, GuestAskError, importGuestChat, type GuestCardEdit, type GuestQuestion, type GuestSession, type GuestTurn } from '../api/guest-ask'
import type { RunEvent } from '../api/agent'
import type { MonitorSettings } from '../api/report-monitors'
import { StreamLostError } from '../api/run-stream'
import { readSession, writeSession, type AuthSession } from '../auth'
import { applyRunEvent, newRun, savedReply, type ChatMessage, type ReplyMessage, type RunStep } from './chat'

/**
 * The one conversation a signed-out reader has in Ask AI (2026-12-15, task #44): the same Ask AI as a
 * signed-in reader's (the same lookups, steps, sources, report and monitor cards), with 1 free answer
 * per browser (2026-12-23, task #104; 3 before). It lives in this browser until an account signs in here
 * and takes it in (`saveGuestChat`).
 *
 * - `history` holds only answers the server gave a receipt for, in the order they were answered: it is
 *   what the next question sends as context and what the import carries (`payload` exactly as received).
 * - `incomplete` holds answers cut off midway (a real failure after some text came): shown where they
 *   were asked, marked 「回答未写完」, never sent or imported, and replaced when a retry completes them.
 * - `order` is the order the questions were asked in, so each shows where it was asked.
 * - `cards`: the report and monitor cards each turn brought, as the page folded them from the stream
 *   (shown again after a reload; the import takes them from the signed payload). `edits`: what the reader
 *   had set on a card when they clicked it (sent as that turn's `card_edits`).
 */
export const GUEST_CHAT_KEY = 'nichepop.guest-chat.v1'
// The pre-2026-12-15 record of which new account a guest chat was bound to; only cleaned up now.
const LEGACY_SIGNUP_KEY = 'nichepop.guest-signup.v1'
const GUEST_EVENT = 'nichepop.guest-chat-change'
/** Fired with the conversation's ID once the guest conversation is in the signed-in account. */
export const GUEST_IMPORTED_EVENT = 'nichepop.guest-chat-imported'

/** How many free questions a guest has before asking any (the server says how many are left after). */
export const GUEST_FREE_QUESTIONS = 1

/**
 * This browser has had its free question counted (2026-12-23, task #104): one per browser, ever. Written
 * when an answer is counted (or the server says none are left), and never removed by this app: not on
 * sign-in, sign-out, import (`forgetGuestChat`) or an expired credential. With it and no guest conversation
 * here, Ask AI takes no new credential and says the free question is used.
 */
export const GUEST_USED_KEY = 'nichepop.guest-used.v1'

/** A cut-off answer: what it had written, and the lookups and sources it showed. */
export type GuestIncomplete = GuestQuestion & { partial: string; steps?: RunStep[]; sources?: string[] }

type CardMessage = Extract<ChatMessage, { role: 'ai'; type: 'offer' | 'monitor_offer' }>

export type GuestChat = {
  session: GuestSession
  history: GuestTurn[]
  order?: string[]
  incomplete?: GuestIncomplete[]
  /** Sent, and its answer not in yet: fetched again with the same request ID (after a reload too). */
  pending?: GuestQuestion
  exhausted?: boolean
  /** The guest credential expired (GUEST_INVALID): nothing more can be asked or imported with it. */
  expired?: boolean
  /** Accounts that cannot take this conversation in (the server refused for good): not tried again, not shown to them. */
  skip?: string[]
  cards?: Record<string, CardMessage[]>
  edits?: Record<string, GuestCardEdit[]>
  /** The choices under an answer's follow-up question, by request ID. */
  quick?: Record<string, string[]>
}

export type GuestEntry =
  | { kind: 'answered'; id: string; question: string; reply: ReplyMessage }
  | { kind: 'incomplete'; id: string; question: GuestQuestion; reply: ReplyMessage }
  | { kind: 'pending'; id: string; question: GuestQuestion }

export const guestQuestionId = (id: string) => `guest-q-${id}`
export const guestReplyId = (id: string) => `guest-${id}`

/** A guest answer as the page shows a reply: being written, with its queue place, steps and sources. */
export const startedReply = (id: string): ReplyMessage => ({ id: guestReplyId(id), role: 'ai', type: 'text', text: '', sources: [], ...newRun() })

/** A completed turn as a reply: its text, and the steps, sources and notices of its `payload` (none for an older turn). */
export function answeredReply(turn: GuestTurn, quickReplies?: string[]): ReplyMessage {
  let saved: ReturnType<typeof savedReply> = null
  try {
    const payload = turn.payload ? JSON.parse(turn.payload) : null
    if (payload && typeof payload === 'object') saved = savedReply({ ...payload, status: 'completed' })
  } catch {
    // An unreadable payload: the answer's text still shows.
  }
  return { ...startedReply(turn.request_id), ...(saved ?? {}), status: 'done', text: turn.answer, final: true, points: 0, refunded: 0, ...(quickReplies?.length ? { quickReplies } : {}) }
}

function cutReply(cut: GuestIncomplete): ReplyMessage {
  // Lookups still going when it stopped did not finish: shown as stopped, as a stopped reply's are.
  const steps = (cut.steps ?? []).map((step) => (step.status === 'running' ? { ...step, status: 'stopped' as const } : step))
  return { ...startedReply(cut.request_id), status: 'done', text: cut.partial, steps, sources: cut.sources ?? [] }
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

/** Whether this browser's one free question has been counted. */
export function guestUsed(): boolean {
  if (typeof window === 'undefined') return false
  try {
    return window.localStorage.getItem(GUEST_USED_KEY) !== null
  } catch {
    return false
  }
}

function markGuestUsed() {
  if (guestUsed()) return
  try {
    window.localStorage.setItem(GUEST_USED_KEY, new Date().toISOString())
  } catch {
    // Storage full or blocked: the server still counts.
  }
  window.dispatchEvent(new Event(GUEST_EVENT))
}

/**
 * A conversation from before task #104 (3 per credential then) carries no mark: one whose free questions were
 * counted (none left, or 2 of 3 left) is marked when it is seen, so that importing it and signing out does
 * not give this browser a new free question. One left with answers is not marked: today that is a free answer
 * only (an account question, task #46); a pre-#104 credential that had used 2 of 3 is missed this way.
 */
function adoptEarlierGuestUse(chat: GuestChat | null) {
  if (!chat?.history.length) return
  // 0: none left (now or then); 2: one of the old 3 counted. 3 (only free answers then) and 1 are not marked.
  if (chat.exhausted || chat.session.remaining <= 0 || chat.session.remaining === 2) markGuestUsed()
}

export function readGuestToken(): string | undefined {
  return readGuestChat()?.session.guest_token
}

const orderOf = (chat: GuestChat) => chat.order ?? [...chat.history.map((turn) => turn.request_id), ...(chat.pending ? [chat.pending.request_id] : [])]
const isIncomplete = (chat: GuestChat | null | undefined, id: string) => Boolean(chat?.incomplete?.some((item) => item.request_id === id))
const isAnswered = (chat: GuestChat | null | undefined, id: string) => Boolean(chat?.history.some((turn) => turn.request_id === id))

/** A question sent whose answer is not in yet (not a retry of one already shown as incomplete): it holds up the next. */
export function blockingPending(chat: GuestChat | null | undefined): GuestQuestion | undefined {
  return chat?.pending && !isIncomplete(chat, chat.pending.request_id) && !isAnswered(chat, chat.pending.request_id) ? chat.pending : undefined
}

/** The conversation's questions in the order asked, with their answer, cut-off answer or nothing yet. */
export function guestEntries(chat: GuestChat | null | undefined): GuestEntry[] {
  if (!chat) return []
  const ids = [...orderOf(chat)]
  for (const id of [...chat.history.map((turn) => turn.request_id), ...(chat.incomplete ?? []).map((item) => item.request_id)]) {
    if (!ids.includes(id)) ids.push(id)
  }
  const entries: GuestEntry[] = []
  for (const id of new Set(ids)) {
    const turn = chat.history.find((item) => item.request_id === id)
    const cut = chat.incomplete?.find((item) => item.request_id === id)
    if (turn) entries.push({ kind: 'answered', id, question: turn.content, reply: answeredReply(turn, chat.quick?.[id]) })
    else if (cut) entries.push({ kind: 'incomplete', id, question: { request_id: cut.request_id, content: cut.content, locale: cut.locale }, reply: cutReply(cut) })
    else if (chat.pending?.request_id === id) entries.push({ kind: 'pending', id, question: chat.pending })
  }
  return entries
}

/** A card with what the reader set on it when they clicked it (shown so after a reload too). */
function withEdit(card: CardMessage, edit: GuestCardEdit | undefined): CardMessage {
  if (!edit) return card
  if (card.type === 'offer' && edit.type === 'report_offer' && edit.subject) return { ...card, draft: { kind: card.kind, subject: edit.subject } }
  return card
}

/** The edit kept for a card of a turn: by the card's saved message ID, else by its place among the turn's cards of its type. */
function editOf(chat: GuestChat, turnId: string, card: CardMessage): GuestCardEdit | undefined {
  const type = card.type === 'offer' ? 'report_offer' : 'monitor_offer'
  const sameType = (chat.cards?.[turnId] ?? []).filter((c) => c.type === card.type)
  const index = sameType.findIndex((c) => c.id === card.id)
  return chat.edits?.[turnId]?.find((edit) => edit.type === type && ((card.offerMessageId && edit.message_id === card.offerMessageId) || edit.index === index))
}

/** The conversation as the page shows it: each question, its reply, and the cards under it. */
export function guestMessages(chat: GuestChat | null | undefined): ChatMessage[] {
  if (!chat) return []
  const out: ChatMessage[] = []
  for (const entry of guestEntries(chat)) {
    out.push({ id: guestQuestionId(entry.id), role: 'user', text: typeof entry.question === 'string' ? entry.question : entry.question.content })
    if (entry.kind === 'pending') continue
    out.push(entry.reply)
    for (const card of chat.cards?.[entry.id] ?? []) out.push(withEdit(card, editOf(chat, entry.id, card)))
  }
  return out
}

/** What the reader last set on a monitor card when they clicked it, to show it so. */
export function guestMonitorSettings(chat: GuestChat | null | undefined, cardId: string): MonitorSettings | undefined {
  if (!chat) return undefined
  for (const [turnId, cards] of Object.entries(chat.cards ?? {})) {
    const card = cards.find((c) => c.id === cardId)
    if (card) return editOf(chat, turnId, card)?.monitor as MonitorSettings | undefined
  }
  return undefined
}

/** The request IDs whose answers were cut off, by their reply's message ID. */
export function incompleteReplies(chat: GuestChat | null | undefined): Map<string, GuestQuestion> {
  return new Map((chat?.incomplete ?? []).map((cut) => [guestReplyId(cut.request_id), { request_id: cut.request_id, content: cut.content, locale: cut.locale }]))
}

/** The sidebar's name for the guest conversation: its first question. */
export function guestChatTitle(chat: GuestChat | null | undefined): string {
  const first = guestEntries(chat)[0]
  if (!first) return ''
  return (typeof first.question === 'string' ? first.question : first.question.content).replace(/\s+/g, ' ').trim()
}

/**
 * Free questions left: 1 before the first is asked, then what the server last said (never more than 1:
 * a credential from before task #104 may still say 2). None once this browser's free question was counted
 * (task #104): signed in and out, imported, expired, or a conversation from before the change.
 */
export function guestRemaining(chat: GuestChat | null | undefined, used: boolean = guestUsed()): number {
  // Marked: used up, with or without a conversation here (the server counts this one as used too).
  if (chat?.exhausted || used) return 0
  return Math.max(0, Math.min(GUEST_FREE_QUESTIONS, chat?.session.remaining ?? GUEST_FREE_QUESTIONS))
}

/**
 * Signs in, keeping the guest conversation for the account to take in (any account, new or not; the
 * import itself is started by the guest chat provider once the session is in place).
 */
export function commitGuestAwareSignIn(session: AuthSession) {
  writeSession(session)
}

function writeGuestChat(chat: GuestChat) {
  window.localStorage.setItem(GUEST_CHAT_KEY, JSON.stringify(chat))
  window.dispatchEvent(new Event(GUEST_EVENT))
}

function forgetGuestChat() {
  window.localStorage.removeItem(GUEST_CHAT_KEY)
  window.localStorage.removeItem(LEGACY_SIGNUP_KEY)
  window.dispatchEvent(new Event(GUEST_EVENT))
}

export function subscribeGuestChat(change: () => void) {
  const storage = (event: StorageEvent) => {
    if (event.key === GUEST_CHAT_KEY || event.key === GUEST_USED_KEY || event.key === null) change()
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
  if (typeof navigator !== 'undefined' && navigator.locks) return navigator.locks.request(GUEST_CHAT_KEY, action)
  // The API also deduplicates request IDs and imports when browser-wide locks are unavailable.
  const next = currentOperation.then(action)
  currentOperation = next.catch(() => undefined)
  return next
}

/** Something to take into the account `userId`: an answer, or a question whose answer is still on its way. */
export function guestImportable(chat: GuestChat | null | undefined, userId: string): boolean {
  return Boolean(chat && (chat.history.length || blockingPending(chat)) && !chat.expired && !chat.skip?.includes(userId))
}

/**
 * Whether guests can ask at all, found when Ask AI opens (2026-12-15 joint run, item 4): a browser without
 * a usable guest credential gets one now (the one its first question would have got); 503 GUEST_UNAVAILABLE
 * means guest questions are off. A browser that already has one is not asked again, nor one whose free
 * question was already counted (task #104): its count shows as used up.
 */
export function checkGuestAvailable(): Promise<'available' | 'unavailable' | 'daily' | 'unknown'> {
  const usable = () => {
    const chat = readGuestChat()
    return Boolean(chat && (Date.parse(chat.session.expires_at) > Date.now() || guestEntries(chat).length))
  }
  adoptEarlierGuestUse(readGuestChat())
  // Answered from what is here, without waiting for the lock (an answer may be streaming under it for minutes).
  if (usable() || guestUsed()) return Promise.resolve('available')
  return withGuestChatLock(async () => {
    if (readSession()) return 'unknown'
    if (usable() || guestUsed()) return 'available'
    try {
      const session = await createGuestSession()
      if (readSession()) return 'unknown'
      writeGuestChat({ session, history: [] })
      return 'available'
    } catch (error) {
      // Today's free questions on the site all used (task #46): said as soon as Ask AI opens too.
      if (error instanceof GuestAskError && error.code === GUEST_DAILY_LIMIT) return 'daily'
      return error instanceof GuestAskError && error.code === 'GUEST_UNAVAILABLE' ? 'unavailable' : 'unknown'
    }
  })
}

/** The history as sent: each turn with the card edits the reader made on it. */
export function sentHistory(chat: GuestChat): GuestTurn[] {
  return chat.history.map((turn) => {
    const edits = chat.edits?.[turn.request_id]
    return edits?.length ? { ...turn, card_edits: edits } : turn
  })
}

/**
 * Keeps what the reader set on a card when they clicked 「生成报告」「建监控」「更多设置」 as a guest
 * (2026-12-15): the sign-in dialog opens, and once the conversation is in the account the card there
 * has it (`card_edits`). Clicked again after signing in, it does what it says.
 */
export function keepGuestCardEdit(cardId: string, change: { subject: string } | { monitor: Record<string, unknown> }) {
  const chat = readGuestChat()
  if (!chat) return
  for (const [turnId, cards] of Object.entries(chat.cards ?? {})) {
    const card = cards.find((c) => c.id === cardId)
    if (!card) continue
    const type = card.type === 'offer' ? 'report_offer' : 'monitor_offer'
    const index = cards.filter((c) => c.type === card.type).findIndex((c) => c.id === cardId)
    if ('subject' in change && type !== 'report_offer') return
    if ('monitor' in change && type !== 'monitor_offer') return
    const edit: GuestCardEdit = { type, index, ...(card.offerMessageId ? { message_id: card.offerMessageId } : {}), ...change }
    const others = (chat.edits?.[turnId] ?? []).filter((e) => !(e.type === type && e.index === index))
    writeGuestChat({ ...chat, edits: { ...chat.edits, [turnId]: [...others, edit] } })
    return
  }
}

/** The page's messages with the reply of `id` starting afresh where it was (its old text and cards gone), or added after its question. */
function withStartedReply(messages: ChatMessage[], id: string): ChatMessage[] {
  const at = messages.findIndex((m) => m.id === guestQuestionId(id))
  if (at < 0) return messages
  let end = at + 1
  while (end < messages.length && messages[end].role !== 'user') end++
  return [...messages.slice(0, at + 1), startedReply(id), ...messages.slice(end)]
}

/** The cards under each question, by request ID, as they stand in the page's messages. */
function cardsByTurn(messages: ChatMessage[]): Record<string, CardMessage[]> {
  const cards: Record<string, CardMessage[]> = {}
  let turn = ''
  for (const m of messages) {
    if (m.role === 'user' && m.id.startsWith('guest-q-')) turn = m.id.slice('guest-q-'.length)
    else if (turn && m.role === 'ai' && (m.type === 'offer' || m.type === 'monitor_offer')) (cards[turn] ??= []).push(m)
  }
  return cards
}

/**
 * Waits while an answer is fetched again (2026-12-15): GUEST_BUSY means the server is still writing it,
 * asked again every few seconds. A question that never got through is tried `sessionTries` times (1, 2,
 * 4 seconds apart), then said as 「连不上服务器」; one whose connection went after it got through is
 * tried again for `lostLimitMs` (a minute, 12-25 owner: no longer 15 minutes). Tests make them instant.
 */
export const guestTiming = {
  busyPollMs: 3000, busyLimitMs: 15 * 60_000, lostLimitMs: 60_000, lostBackoffMs: 1000, sessionTries: 4, unreachedLimitMs: 7000,
  // How long a try may wait for the server's headers while nothing of this send has got through: a network
  // that drops packets says 「连不上服务器」 within seconds, not after 15 per try. A slow server is not lost
  // by it: the same request ID sent again finds its answer (GUEST_BUSY while it is written).
  firstConnectMs: 5000,
}
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** The browser knows it has no network (false is sure; true says nothing). */
const offlineNow = () => typeof navigator !== 'undefined' && navigator.onLine === false

/** Waits `ms`, or less: the network coming back (the window's `online`) ends the wait at once (12-25). */
function sleepUntilOnline(ms: number): Promise<void> {
  const target = typeof window !== 'undefined' && typeof window.addEventListener === 'function' ? window : undefined
  return new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer)
      target?.removeEventListener('online', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    target?.addEventListener('online', done)
  })
}

/** The connection, not the answer, failed: the server goes on and keeps the answer for the same request ID. */
const connectionLost = (error: unknown) =>
  error instanceof StreamLostError || error instanceof TypeError || (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError'))

/**
 * Could not reach the server to take a guest credential when a question was sent (12-25): the connection,
 * a timeout or a 5xx, still so after a few tries. Said as 「连不上服务器」, not as a failed answer.
 */
export const GUEST_OFFLINE = 'GUEST_OFFLINE'

/**
 * The connection went after the question got through, and the network did not come back within
 * `lostLimitMs` (12-25): the server goes on and keeps the answer; it stays pending, fetched again with
 * the same request ID after a reload. Said as 「网络已断开，联网后刷新页面可以看到回答。」.
 */
export const GUEST_DISCONNECTED = 'GUEST_DISCONNECTED'

/**
 * A credential for this question's first send, taken when there is none here. A lost connection, a timeout
 * or a 5xx (not 503 GUEST_UNAVAILABLE, which means guest questions are off) is tried again as a lost
 * answer stream is (1, 2, 4 seconds…), a few times, then rejects with GUEST_OFFLINE (12-25, owner).
 */
async function takeGuestSession(): Promise<GuestSession> {
  const began = Date.now()
  for (let tries = 1; ; tries++) {
    if (offlineNow()) throw new GuestAskError(GUEST_OFFLINE)
    try {
      return await createGuestSession()
    } catch (error) {
      // A 5xx, or a reply whose JSON body is cut or broken (a proxy's error page).
      const serverDown = (error instanceof GuestAskError && (error.status ?? 0) >= 500 && error.code !== 'GUEST_UNAVAILABLE') || error instanceof SyntaxError
      if (!connectionLost(error) && !serverDown) throw error
      // Only the kind of failure: never the credential.
      console.info(`Guest credential not taken: ${error instanceof GuestAskError ? `HTTP ${error.status}` : (error as Error).name}`)
      if (tries >= guestTiming.sessionTries || Date.now() - began >= guestTiming.unreachedLimitMs) throw new GuestAskError(GUEST_OFFLINE)
      await sleep(Math.min(8 * guestTiming.lostBackoffMs, guestTiming.lostBackoffMs * 2 ** (tries - 1)))
    }
  }
}

/** The credential this browser kept was taken into an account (or bound to one at sign-up): nothing can be asked with it. */
const deadCredential = (error: unknown) =>
  error instanceof GuestAskError && (error.code === 'GUEST_ALREADY_IMPORTED' || error.code === 'GUEST_SIGNUP_REQUIRED')

const newRequestId = () =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`

/**
 * Asks `question` as a guest, or asks it again (`retry`): a question still pending (after a reload it is
 * fetched again by itself), or one whose answer was cut off. The conversation streams into `onMessages`
 * as a signed-in reply does (queue place, steps, sources, text, report and monitor cards). A dropped
 * connection, or GUEST_BUSY for a question the server already has, is fetched again with the same request
 * ID until the answer comes. A real failure after some text (GUEST_ANSWER_INCOMPLETE, or the connection
 * could not be got back) keeps what was written and rejects with GUEST_ANSWER_INCOMPLETE: the question is
 * not handed back. A failure before any text rejects with its own error, as before. Resolves whether the
 * answer counted against the free questions (an account question's fixed answer does not, task #46).
 */
export function submitGuestQuestion(
  question: GuestQuestion,
  retry: boolean,
  onStart: (question: GuestQuestion) => void,
  onMessages: (messages: ChatMessage[]) => void,
  onReconnecting: (reconnecting: boolean) => void = () => undefined,
): Promise<boolean> {
  return withGuestChatLock(async () => {
    try {
      return await askLocked(question, retry, onStart, onMessages, false, onReconnecting)
    } catch (error) {
      // A new question refused because the credential kept here is dead (409 GUEST_ALREADY_IMPORTED or 403
      // GUEST_SIGNUP_REQUIRED: e.g. an unused credential bound to an account at sign-up, 12-24 report). The
      // free question is this browser's, not the credential's (owner, 12-23/12-25): unused (no mark), the old
      // credential goes, a new one is taken and the question is sent again once, unseen by the reader. Used
      // (marked): as used up, so the sign-in dialog opens and the question goes back to the box.
      if (retry || !deadCredential(error) || readSession()) throw error
      if (guestUsed()) throw new GuestAskError('GUEST_EXHAUSTED', 0)
      forgetGuestChat()
      return askLocked({ ...question, request_id: newRequestId() }, false, onStart, onMessages, false, onReconnecting)
    }
  })
}

/**
 * submitGuestQuestion's work, under the lock. `forImport`: fetching, for the account just signed in,
 * an answer still on its way (2026-12-15 joint run): asked with the guest credential as before, even
 * though someone is signed in now.
 */
async function askLocked(
  question: GuestQuestion,
  retry: boolean,
  onStart: (question: GuestQuestion) => void,
  onMessages: (messages: ChatMessage[]) => void,
  forImport = false,
  onReconnecting: (reconnecting: boolean) => void = () => undefined,
): Promise<boolean> {
  {
    if (readSession() && !forImport) return false
    const current = readGuestChat()
    if (current?.expired) throw new GuestAskError('GUEST_INVALID')
    const id = question.request_id
    const previous = retry ? current?.incomplete?.find((item) => item.request_id === id) : undefined
    if (!previous) {
      if (retry && (current?.pending?.request_id !== id || isAnswered(current, id))) return false
      if (!retry && blockingPending(current)) throw new GuestAskError('GUEST_PENDING')
      // Past the free question it is not sent: the reader is asked to sign in (2026-12-15, rule 6). With
      // no conversation here too, once this browser's free question was counted (task #104).
      if (!retry && guestRemaining(current) <= 0) throw new GuestAskError('GUEST_EXHAUSTED', 0)
    }
    const chat = current ?? { session: await takeGuestSession(), history: [] }
    if (readSession() && !forImport) return false
    onStart(question)
    const order = orderOf(chat).includes(id) ? orderOf(chat) : [...orderOf(chat), id]
    writeGuestChat({ ...chat, order, pending: question })
    const replyId = guestReplyId(id)
    const shown = guestMessages({ ...chat, order, pending: question, incomplete: chat.incomplete?.filter((cut) => cut.request_id !== id) })
    let messages = withStartedReply(shown, id)
    onMessages(messages)
    const replyOf = () => messages.find((m): m is ReplyMessage => m.id === replyId && m.role === 'ai' && m.type === 'text')
    // Written while this was running (a card clicked meanwhile): kept, not overwritten with the copy read before.
    const latest = () => readGuestChat()?.edits ?? chat.edits
    let reconnecting = false
    const showReconnecting = (value: boolean) => {
      if (value === reconnecting) return
      reconnecting = value
      onReconnecting(value)
    }
    try {
      const began = Date.now()
      let lost = 0
      let attempt = 0
      // Whether the server has answered any request of this send (12-25): until it has, the question may
      // never have got through, and a failure is said as 「连不上服务器」 within a few seconds.
      let reached = false
      let unreached = 0
      // When the connection went after it got through: tried again for a minute from then.
      let lostSince: number | undefined
      let result: Awaited<ReturnType<typeof askAsGuest>>
      while (true) {
        let first = true
        try {
          // The browser knows it has no network: not tried, said now.
          if (offlineNow()) throw new TypeError('offline')
          result = await askAsGuest(chat.session, question, sentHistory({ ...chat, edits: latest() }), (event: RunEvent) => {
            // Fetched again: the stream starts over, so what showed before is replaced, not added to.
            if (first && attempt > 0) messages = withStartedReply(messages, id)
            first = false
            messages = applyRunEvent(messages, replyId, event)
            // A card is kept as soon as it comes, so a click on it before the answer ends keeps what it says.
            if (event.type === 'report.offer' || event.type === 'monitor.offer') {
              const stored = readGuestChat()
              if (stored?.session.guest_token === chat.session.guest_token) writeGuestChat({ ...stored, cards: { ...stored.cards, ...cardsByTurn(messages) } })
            }
            onMessages(messages)
          }, undefined, () => {
            reached = true
            showReconnecting(false)
          }, reached ? GUEST_CONNECT_MS : guestTiming.firstConnectMs)
          break
        } catch (error) {
          // The server already has this question (a retry, or a later attempt): BUSY is it still writing.
          const resumable = retry || attempt > 0
          if (error instanceof GuestAskError && error.code === 'GUEST_BUSY' && resumable && Date.now() - began < guestTiming.busyLimitMs) {
            // The network is there: a later loss gets its own minute.
            lostSince = undefined
            lost = 0
            attempt++
            await sleep(guestTiming.busyPollMs)
            continue
          }
          if (!connectionLost(error)) throw error
          const backoff = (n: number) => Math.min(8 * guestTiming.lostBackoffMs, guestTiming.lostBackoffMs * 2 ** (n - 1))
          if (!reached) {
            // Never got through: 1, 2, 4 seconds, then 「连不上服务器」 (at once when the browser knows it is
            // offline; after about 7 seconds when each try hangs until its connect timeout).
            unreached++
            if (offlineNow() || unreached >= guestTiming.sessionTries || Date.now() - began >= guestTiming.unreachedLimitMs) throw new GuestAskError(GUEST_OFFLINE)
            attempt++
            await sleep(backoff(unreached))
            continue
          }
          // Got through, then the connection went: 「正在重新连接…」, tried again (1, 2, 4, then every 8
          // seconds, at once when the network comes back) for a minute, then given up.
          lostSince ??= Date.now()
          if (Date.now() - lostSince >= guestTiming.lostLimitMs) throw new GuestAskError(GUEST_DISCONNECTED)
          showReconnecting(true)
          lost++
          attempt++
          await sleepUntilOnline(Math.min(backoff(lost), Math.max(0, lostSince + guestTiming.lostLimitMs - Date.now())))
          continue
        }
      }
      const { turn, remaining } = result
      const history = chat.history.some((item) => item.request_id === turn.request_id) ? chat.history : [...chat.history, turn]
      const quick = replyOf()?.quickReplies
      writeGuestChat({
        ...chat, order, history, edits: latest(), cards: cardsByTurn(messages),
        incomplete: chat.incomplete?.filter((cut) => cut.request_id !== id), pending: undefined,
        quick: { ...chat.quick, ...(quick?.length ? { [id]: quick } : {}) },
        session: { ...chat.session, remaining },
      })
      // Counted against the free questions: a free answer (an account question, task #46) is not.
      const counted = remaining < chat.session.remaining
      if (counted || remaining <= 0) markGuestUsed()
      return counted
    } catch (error) {
      const problem = error instanceof GuestAskError ? error : undefined
      // None left, or an answer counted whose text is lost: this browser's free question is used (task #104).
      // A cut-off answer (GUEST_ANSWER_INCOMPLETE / FAILED) is not counted and leaves no mark.
      if (problem && (problem.code === 'GUEST_EXHAUSTED' || problem.code === 'GUEST_REPLAY_UNAVAILABLE'
        || (problem.remaining === 0 && problem.code !== 'GUEST_ANSWER_INCOMPLETE' && problem.code !== 'GUEST_ANSWER_FAILED'
          // A dead credential says nothing about this browser: whatever it says is left, it is replaced, not counted (12-25).
          && !deadCredential(problem)))) markGuestUsed()
      const flags = {
        exhausted: problem?.code === 'GUEST_EXHAUSTED' || chat.exhausted,
        expired: problem?.code === 'GUEST_INVALID' || chat.expired,
        session: { ...chat.session, remaining: problem?.remaining ?? chat.session.remaining },
        edits: latest(),
      }
      const reply = replyOf()
      // Not reached, or the connection went and did not come back (12-25: GUEST_OFFLINE, GUEST_DISCONNECTED).
      const unreachable = connectionLost(error) || problem?.code === GUEST_OFFLINE || problem?.code === GUEST_DISCONNECTED
      // Still not reached after all that: not a failure of the answer, which the server may have written.
      // It stays pending, fetched again by itself after a reload or with Retry; never marked incomplete.
      if (unreachable && !previous) {
        writeGuestChat({ ...chat, ...flags, order, pending: question })
        throw error
      }
      if (reply?.text.trim() && !unreachable) {
        // Cut off after some text (2026-12-15, rule 2): what was written stays, marked, to retry; it costs nothing.
        const cut: GuestIncomplete = { ...question, partial: reply.text, steps: reply.steps, sources: reply.sources }
        writeGuestChat({
          ...chat, ...flags, order, pending: undefined, cards: cardsByTurn(messages),
          incomplete: [...(chat.incomplete?.filter((item) => item.request_id !== id) ?? []), cut],
        })
        throw new GuestAskError('GUEST_ANSWER_INCOMPLETE', problem?.remaining)
      }
      if (previous) {
        // A retry of a cut-off answer that wrote nothing: the earlier text stays, still to retry.
        writeGuestChat({ ...chat, ...flags, order, pending: undefined })
        // Nothing pending to fetch after a reload: said as 「连不上服务器」, retried from the cut-off answer.
        if (problem?.code === GUEST_DISCONNECTED) throw new GuestAskError(GUEST_OFFLINE)
        throw error
      }
      if (problem && problem.code !== 'GUEST_BUSY'
        && !(retry && (problem.code === 'GUEST_RATE_LIMITED' || problem.code === GUEST_DAILY_LIMIT || problem.code === 'GUEST_UNAVAILABLE'))) {
        // Answered with nothing: the question goes back to the box. Only a lost connection or an
        // in-progress request keeps it pending, to fetch again with the original ID.
        writeGuestChat({ ...chat, ...flags, order: order.filter((item) => item !== id), pending: undefined })
      } else {
        writeGuestChat({ ...chat, ...flags, order, pending: question })
      }
      throw error
    } finally {
      showReconnecting(false)
    }
  }
}

/**
 * Signed in with a guest conversation here that has nothing to take in (no answer, no question on its way,
 * 12-24 report): its credential goes, so that signing out later takes a new one rather than one the server
 * may have bound to this account at sign-up. The used mark stays as it is.
 */
export function dropEmptyGuestChat(): Promise<void> {
  return withGuestChatLock(async () => {
    const chat = readGuestChat()
    if (!readSession() || !chat || chat.history.length || chat.pending) return
    forgetGuestChat()
  })
}

/**
 * Takes the guest conversation into the signed-in account. Resolves with the conversation's ID, or null
 * when there was nothing to take in, or it cannot be taken into this account (not tried again, no error
 * shown): already taken by another account (it is that account's now; this browser's copy goes), bound
 * to another account at sign-up or refused as it is (this copy stays, for a guest or that account, but
 * is not shown to this one), or the guest credential expired. Rejects when it may work on a retry.
 */
export function saveGuestChat(session: AuthSession, refresh: () => Promise<unknown>): Promise<string | null> {
  return withGuestChatLock(async () => {
    let chat = readGuestChat()
    adoptEarlierGuestUse(chat)
    if (!chat || !guestImportable(chat, session.user.id) || readSession()?.token !== session.token) return null

    // An answer still on its way (a reload, or the tab closed and opened again, then signing in at once):
    // fetched first with the guest credential and the same request ID, so it is taken in with its receipt
    // rather than lost (2026-12-15 joint run). Only a real failure leaves it out; a lost connection is retried.
    const waiting = blockingPending(chat)
    if (waiting) {
      try {
        await askLocked(waiting, true, () => {}, () => {}, true)
      } catch (error) {
        // Still waiting after that (busy, offline, rate limited, unavailable): nothing is imported yet, so the
        // copy here (with that question) is not cleared; the save fails and is tried again.
        if (blockingPending(readGuestChat())) throw error
      }
      // Signed out or into another account meanwhile: not imported under it.
      if (readSession()?.token !== session.token) return null
      chat = readGuestChat()
      if (!chat?.history.length) return null
    }

    let conversationId: string
    try {
      const began = Date.now()
      while (true) {
        try {
          conversationId = await importGuestChat(session.token, chat.session.guest_token, sentHistory(chat))
          break
        } catch (error) {
          // A turn still being answered (another tab's): taken in once it ends; asked again every few seconds.
          if (!(error instanceof GuestAskError && error.code === 'GUEST_BUSY') || Date.now() - began >= guestTiming.busyLimitMs) throw error
          await sleep(guestTiming.busyPollMs)
          if (readSession()?.token !== session.token) return null
          chat = readGuestChat() ?? chat
        }
      }
    } catch (error) {
      const code = error instanceof GuestAskError ? error.code : ''
      // 403 (bound to another account at sign-up) and 422 (refused as it is), whatever the code: not for this account.
      const refused = error instanceof GuestAskError && (error.status === 403 || error.status === 422 || ['GUEST_SIGNUP_REQUIRED', 'GUEST_HISTORY_INVALID', 'GUEST_EMPTY'].includes(code))
      if (readGuestToken() !== chat.session.guest_token) throw error
      if (code === 'GUEST_ALREADY_IMPORTED' || code === 'GUEST_INVALID' || refused) {
        // Only the reason: never the conversation or the credential.
        console.info(`Guest conversation not imported: ${code}${error instanceof GuestAskError && error.status ? ` (${error.status})` : ''}`)
      }
      if (code === 'GUEST_ALREADY_IMPORTED') {
        forgetGuestChat()
        return null
      }
      if (code === 'GUEST_INVALID') {
        writeGuestChat({ ...chat, expired: true })
        return null
      }
      if (refused) {
        writeGuestChat({ ...chat, skip: [...(chat.skip ?? []), session.user.id] })
        return null
      }
      throw error
    }
    await refresh()
    if (readGuestToken() === chat.session.guest_token) forgetGuestChat()
    return conversationId
  })
}
