import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { exchangeToken, verifyCode } from '../lib/api'
import { GUEST_DAILY_LIMIT, GuestAskError, askAsGuest, type GuestQuestion, type GuestTurn } from '../lib/api/guest-ask'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { zh } from '../lib/i18n/zh'
import { en } from '../lib/i18n/en'
import { StreamLostError } from '../lib/api/run-stream'
import { readSession, writeSession, type AuthSession } from '../lib/auth'
import type { ChatMessage } from '../lib/data/chat'
import {
  GUEST_DISCONNECTED, GUEST_FREE_QUESTIONS, GUEST_USED_KEY, blockingPending, checkGuestAvailable, guestUsed, commitGuestAwareSignIn, guestChatTitle, guestEntries, guestMessages, guestMonitorSettings, guestRemaining, guestTiming,
  incompleteReplies, keepGuestCardEdit, readGuestChat, saveGuestChat, sentHistory, submitGuestQuestion, subscribeGuestChat,
} from '../lib/data/guest-chat'

const credential = { guest_token: 'guest-token', conversation_id: 'conv_guest', remaining: 1, expires_at: '2099-01-01T00:00:00Z' }
const existing: AuthSession = { token: 'account-token', expires_at: credential.expires_at, user: { id: 'old-user', email: 'old@example.test', is_new: false } }
const envelope = (data: unknown, status = 200, msg = '') => Response.json({ code: status, msg, data }, { status })
const sse = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
const question = (number: number): GuestQuestion => ({ content: `Question ${number}`, request_id: `request-${number}`, locale: 'zh' })
const payloadOf = (id: string) => JSON.stringify({ steps: [{ id: `s-${id}`, tool: 'serp_top', detail: 'pagepulse', status: 'done' }], sources: ['https://example.test/a'], notices: [] })

guestTiming.busyPollMs = 0
guestTiming.lostBackoffMs = 0
guestTiming.lostLimitMs = 300

type Server = {
  answers: Map<string, GuestTurn>
  /** What the next request for a request ID does instead of answering. */
  next: Map<string, Array<'busy' | 'drop' | 'failed' | 'incomplete' | 'cards' | 'limited' | 'daily' | 'free'>>
  requests: Array<{ request_id: string; history: GuestTurn[] }>
  imports: Array<{ token: string; body: unknown }>
  importReply: (body: unknown) => Response
  sessionReply: () => Response
  sessions: number
  /** Free questions per credential: 1 since task #104; tests that need several answers in a conversation raise it. */
  limit: number
}

/** A browser (localStorage, events) and a guest API that answers each question once, with a receipt and a payload. */
function setUp(t: TestContext, limit = 1): Server {
  const values = new Map<string, string>()
  const server: Server = { answers: new Map(), next: new Map(), requests: [], imports: [], importReply: () => envelope({ conversation_id: credential.conversation_id }), sessionReply: () => envelope({ ...credential, remaining: server.limit }), sessions: 0, limit }
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname
    const headers = new Headers(init.headers)
    if (path.endsWith('/guest/session')) {
      server.sessions++
      return server.sessionReply()
    }
    if (path.endsWith('/guest/messages')) {
      assert.equal(headers.get('Authorization'), 'Bearer guest-token')
      const input = JSON.parse(String(init.body)) as GuestQuestion & { history: GuestTurn[] }
      server.requests.push({ request_id: input.request_id, history: input.history })
      const step = server.next.get(input.request_id)?.shift()
      if (step === 'busy') return envelope({ error: 'GUEST_BUSY' }, 409, 'GUEST_BUSY')
      if (step === 'limited') return envelope({ error: 'GUEST_RATE_LIMITED', retry_after_seconds: 60 }, 429, 'GUEST_RATE_LIMITED')
      if (step === 'daily') return envelope({ error: 'GUEST_DAILY_LIMIT', retry_after_seconds: 32400 }, 429, 'GUEST_DAILY_LIMIT')
      if (step === 'failed') return new Response(sse('run.started', { run_id: 'r' }) + sse('run.failed', { code: 'GUEST_ANSWER_FAILED', message: 'no' }))
      if (!server.answers.has(input.request_id) && step !== 'free' && server.answers.size >= server.limit) return envelope({ error: 'GUEST_EXHAUSTED', remaining: 0 }, 429, 'GUEST_EXHAUSTED')
      const answer = server.answers.get(input.request_id) ?? {
        request_id: input.request_id, content: input.content, answer: `Answer to ${input.content}`, receipt: `receipt-${input.request_id}`, payload: payloadOf(input.request_id),
      }
      const start = sse('run.queued', { run_id: 'r', position: 2 }) + sse('run.started', { run_id: 'r' })
        + sse('tool.started', { id: `s-${input.request_id}`, tool: 'serp_top', detail: 'pagepulse' }) + sse('message.delta', { delta: 'Partial ' })
      if (step === 'incomplete') return new Response(start + sse('run.failed', { code: 'GUEST_ANSWER_INCOMPLETE', message: 'cut' }))
      if (step === 'drop') return new Response(start)
      const cards = step === 'cards'
        ? sse('report.offer', { kind: 'product', subject: 'PagePulse', estimate_credits: [20, 20], kinds: ['product'], message_id: `offer-${input.request_id}` })
          + sse('monitor.offer', { subject: 'PagePulse', prompt: 'Watch PagePulse', message_id: `monitor-${input.request_id}` })
        : ''
      // 'free': an account question's fixed answer (task #46), not counted.
      if (step !== 'free') server.answers.set(input.request_id, answer)
      const used = [...server.answers.values()].length
      return new Response(start + sse('message.delta', { delta: 'rest' }) + sse('message.completed', {
        conversation_id: credential.conversation_id, message_id: 'message', request_id: input.request_id,
        user_content: answer.content, content: answer.answer, receipt: answer.receipt, remaining: server.limit - used, payload: answer.payload,
      }) + cards + sse('run.completed', { remaining: server.limit - used }))
    }
    if (path.endsWith('/auth/verify-code') || path.endsWith('/auth/exchange-token')) {
      // The registration binding still goes with the sign-in.
      assert.equal(headers.get('Idempotency-Key'), 'guest-token')
      return envelope(existing)
    }
    if (path.endsWith('/platform/guest-import')) {
      const body = JSON.parse(String(init.body))
      server.imports.push({ token: headers.get('Authorization') ?? '', body })
      return server.importReply(body)
    }
    assert.fail(`Unexpected network request: ${path}`)
  })
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const browser = Object.assign(new EventTarget(), {
    localStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    },
  })
  Object.defineProperty(globalThis, 'window', { configurable: true, value: browser })
  t.after(() => {
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow)
    else Reflect.deleteProperty(globalThis, 'window')
  })
  return server
}

// Several counted answers in one conversation (a server allowing more than 1, as before task #104): the
// mark the first one wrote is taken away so the next can be asked.
const forgetMark = () => window.localStorage.removeItem(GUEST_USED_KEY)
const send = (number: number, retry = false, seen: ChatMessage[][] = []) => submitGuestQuestion(question(number), retry, () => {}, (messages) => seen.push(messages))

test('task #104: one free question, counted by the server; the second asks to sign in without a request', async (t) => {
  const server = setUp(t)
  assert.equal(GUEST_FREE_QUESTIONS, 1)
  assert.equal(guestRemaining(readGuestChat()), 1)
  assert.equal(guestUsed(), false)
  assert.equal(await send(1), true)
  // Asked once: this browser's mark is written, apart from the conversation.
  assert.equal(guestUsed(), true)
  assert.ok(window.localStorage.getItem(GUEST_USED_KEY))
  assert.equal(guestRemaining(readGuestChat()), 0)
  await assert.rejects(send(2), (error) => error instanceof GuestAskError && error.code === 'GUEST_EXHAUSTED')
  assert.equal(server.requests.filter((r) => r.request_id === 'request-2').length, 0)
  assert.equal(guestChatTitle(readGuestChat()), 'Question 1')
})

test('steps, sources and the queue stream as a signed-in reply; the payload is kept and sent back exactly', async (t) => {
  const server = setUp(t, 3)
  const seen: ChatMessage[][] = []
  await send(1, false, seen)
  const replies = seen.map((messages) => messages.find((m) => m.id === 'guest-request-1')).filter((m) => m?.role === 'ai' && m.type === 'text')
  assert.ok(replies.some((m) => m?.role === 'ai' && m.type === 'text' && m.queuePosition === 2))
  assert.ok(replies.some((m) => m?.role === 'ai' && m.type === 'text' && m.steps.length === 1 && m.steps[0].status === 'running'))
  const chat = readGuestChat()
  assert.equal(chat?.history[0].payload, payloadOf('request-1'))
  // Shown after a reload from the payload: its steps and sources.
  const reply = guestMessages(chat).find((m) => m.id === 'guest-request-1')
  assert.ok(reply?.role === 'ai' && reply.type === 'text' && reply.status === 'done' && reply.steps.length === 1 && reply.sources[0] === 'https://example.test/a')
  forgetMark()
  await send(2)
  assert.equal(server.requests.at(-1)?.history[0].payload, payloadOf('request-1'))
})

test('an answer cut off midway stays where it was, costs nothing, and a retry replaces it', async (t) => {
  const server = setUp(t, 3)
  server.next.set('request-1', ['incomplete'])
  await assert.rejects(send(1), (error) => error instanceof GuestAskError && error.code === 'GUEST_ANSWER_INCOMPLETE')
  let chat = readGuestChat()
  assert.equal(chat?.history.length, 0)
  assert.equal(chat?.pending, undefined)
  assert.equal(blockingPending(chat), undefined)
  assert.equal(guestRemaining(chat), 1)
  // Not counted: no mark (task #104).
  assert.equal(guestUsed(), false)
  assert.deepEqual(guestEntries(chat).map((e) => [e.id, e.kind]), [['request-1', 'incomplete']])
  assert.ok(incompleteReplies(chat).has('guest-request-1'))
  // The next question goes; the cut-off answer is never sent as history.
  await send(2)
  assert.deepEqual(server.requests.at(-1)?.history, [])
  chat = readGuestChat()
  assert.deepEqual(guestEntries(chat).map((e) => [e.id, e.kind]), [['request-1', 'incomplete'], ['request-2', 'answered']])
  // Retried with the same request ID: answered in its own place.
  await send(1, true)
  chat = readGuestChat()
  assert.deepEqual(guestEntries(chat).map((e) => [e.id, e.kind]), [['request-1', 'answered'], ['request-2', 'answered']])
  assert.deepEqual(chat?.history.map((turn) => turn.request_id), ['request-2', 'request-1'])
  assert.equal(chat?.incomplete?.length, 0)
})

test('a failure before any text hands the question back; a dropped connection and BUSY are fetched again with the same ID', async (t) => {
  const server = setUp(t, 3)
  server.next.set('request-1', ['failed'])
  await assert.rejects(send(1), { code: 'GUEST_ANSWER_FAILED' })
  assert.deepEqual(guestEntries(readGuestChat()), [])
  // The connection drops after some text: fetched again, then busy (still writing), then the answer.
  server.next.set('request-2', ['drop', 'busy', 'busy'])
  await send(2)
  assert.deepEqual(server.requests.filter((r) => r.request_id === 'request-2').length, 4)
  assert.deepEqual(guestEntries(readGuestChat()).map((e) => e.kind), ['answered'])
  // Offline for longer than it keeps trying: not marked incomplete (the server may have written it), still pending.
  server.next.set('request-3', Array(100_000).fill('drop'))
  forgetMark()
  await assert.rejects(send(3), (error) => error instanceof GuestAskError && error.code === GUEST_DISCONNECTED)
  assert.deepEqual(readGuestChat()?.pending, question(3))
  assert.equal(readGuestChat()?.incomplete, undefined)
  assert.deepEqual(blockingPending(readGuestChat()), question(3))
  server.next.delete('request-3')
  await send(3, true)
  // Reloaded while it was on its way: the pending question is fetched again (retry), BUSY polled.
  server.next.set('request-4', ['busy', 'busy'])
  writeSessionlessPending(question(4))
  await send(4, true)
  assert.equal(readGuestChat()?.pending, undefined)
  assert.deepEqual(guestEntries(readGuestChat()).map((e) => [e.id, e.kind]), [['request-2', 'answered'], ['request-3', 'answered'], ['request-4', 'answered']])
})

/** As a reload finds it: the question sent, its answer not in. */
function writeSessionlessPending(pending: GuestQuestion) {
  const chat = readGuestChat()
  assert.ok(chat)
  window.localStorage.setItem('nichepop.guest-chat.v1', JSON.stringify({ ...chat, order: [...(chat.order ?? []), pending.request_id], pending }))
}

test('the stream counts as lost only after it has been silent too long, keep-alive comments included', async (t) => {
  setUp(t)
  t.mock.method(globalThis, 'fetch', async () => {
    const encoder = new TextEncoder()
    let beats = 0
    return new Response(new ReadableStream<Uint8Array>({
      async pull(controller) {
        // Three keep-alives 30ms apart (each sooner than the 80ms limit), then silence.
        if (beats++ < 3) {
          await new Promise((resolve) => setTimeout(resolve, 30))
          controller.enqueue(encoder.encode(': ping\n\n'))
        } else {
          await new Promise(() => undefined)
        }
      },
    }))
  })
  const started = Date.now()
  await assert.rejects(askAsGuest(credential, question(1), [], () => {}, 80), (error) => error instanceof StreamLostError)
  assert.ok(Date.now() - started >= 150)
})

test('cards come as a signed-in reply’s; what the reader set when clicking one is sent as card_edits and shown after a reload', async (t) => {
  const server = setUp(t, 3)
  server.next.set('request-1', ['cards'])
  await send(1)
  let chat = readGuestChat()
  const cards = guestMessages(chat).filter((m) => m.role === 'ai' && (m.type === 'offer' || m.type === 'monitor_offer'))
  assert.equal(cards.length, 2)
  const [report, monitor] = cards
  keepGuestCardEdit(report.id, { subject: 'PagePulse Pro' })
  keepGuestCardEdit(monitor.id, { monitor: { name: 'PagePulse', frequency: 'daily' } })
  chat = readGuestChat()
  const shown = guestMessages(chat).find((m) => m.id === report.id)
  assert.ok(shown?.role === 'ai' && shown.type === 'offer' && shown.draft?.subject === 'PagePulse Pro')
  assert.deepEqual(guestMonitorSettings(chat, monitor.id), { name: 'PagePulse', frequency: 'daily' })
  assert.deepEqual(sentHistory(chat!)[0].card_edits, [
    { type: 'report_offer', index: 0, message_id: 'offer-request-1', subject: 'PagePulse Pro' },
    { type: 'monitor_offer', index: 0, message_id: 'monitor-request-1', monitor: { name: 'PagePulse', frequency: 'daily' } },
  ])
  forgetMark()
  await send(2)
  assert.equal(server.requests.at(-1)?.history[0].card_edits?.length, 2)
  // Clicked while the answer is still coming in (before run.completed): what it says is kept too.
  server.next.set('request-3', ['cards'])
  forgetMark()
  let clicked = false
  await submitGuestQuestion(question(3), false, () => {}, (messages) => {
    const card = messages.find((m) => m.role === 'ai' && m.type === 'offer' && m.id.startsWith('guest-request-3'))
    if (card && !clicked) {
      clicked = true
      keepGuestCardEdit(card.id, { subject: 'Mid-stream subject' })
    }
  })
  assert.ok(clicked)
  assert.deepEqual(sentHistory(readGuestChat()!).find((turn) => turn.request_id === 'request-3')?.card_edits, [
    { type: 'report_offer', index: 0, message_id: 'offer-request-3', subject: 'Mid-stream subject' },
  ])
  // Kept through the later answers too: two cards under each of the two turns that brought them.
  assert.equal(guestMessages(readGuestChat()).filter((m) => m.role === 'ai' && m.type !== 'text').length, 4)
})

test('any account signed in here takes the conversation in; refusals are not retried and never sign the reader out', async (t) => {
  const server = setUp(t)
  await send(1)
  // Signing in no longer depends on is_new: an existing account takes it in.
  const signedIn = await verifyCode(existing.user.email, '123456', undefined, 'guest-token')
  assert.deepEqual(await exchangeToken('oauth-code', undefined, 'verifier', 'guest-token'), existing)
  commitGuestAwareSignIn(signedIn)

  // Bound to another account at sign-up: this account does not try again, the copy stays.
  server.importReply = () => envelope({ error: 'GUEST_SIGNUP_REQUIRED' }, 403, 'GUEST_SIGNUP_REQUIRED')
  let refreshes = 0
  const refresh = async () => void refreshes++
  assert.equal(await saveGuestChat(existing, refresh), null)
  assert.deepEqual(readGuestChat()?.skip, ['old-user'])
  assert.equal(await saveGuestChat(existing, refresh), null)
  assert.equal(server.imports.length, 1)

  // A 403 or 422 with another code is not for this account either.
  const third: AuthSession = { ...existing, token: 'third-token', user: { ...existing.user, id: 'third-user' } }
  writeSession(third)
  server.importReply = () => envelope({ error: 'SOMETHING_ELSE' }, 422, 'unprocessable')
  assert.equal(await saveGuestChat(third, refresh), null)
  assert.deepEqual(readGuestChat()?.skip, ['old-user', 'third-user'])

  // Another account: a lost response is retried; the import carries the payload and card edits.
  const other: AuthSession = { ...existing, token: 'other-token', user: { ...existing.user, id: 'other-user' } }
  writeSession(other)
  let lost = true
  server.importReply = () => {
    if (lost) {
      lost = false
      throw new TypeError('Import committed but the response was lost')
    }
    return envelope({ conversation_id: credential.conversation_id })
  }
  await assert.rejects(saveGuestChat(other, refresh), /response was lost/)
  assert.equal(readGuestChat()?.history.length, 1)
  assert.equal(await saveGuestChat(other, refresh), credential.conversation_id)
  assert.deepEqual((server.imports.at(-1)?.body as { history: GuestTurn[] }).history[0].payload, payloadOf('request-1'))
  assert.equal(refreshes, 1)
  assert.equal(readGuestChat(), null)
})

test('an expired guest credential on import is not the account expiring; taken by another account, the copy goes', async (t) => {
  const server = setUp(t, 3)
  await send(1)
  writeSession(existing)
  server.importReply = () => envelope({ error: 'GUEST_INVALID' }, 401, 'GUEST_INVALID')
  assert.equal(await saveGuestChat(existing, async () => undefined), null)
  assert.equal(readSession()?.token, 'account-token')
  assert.equal(readGuestChat()?.expired, true)
  assert.equal(await saveGuestChat(existing, async () => undefined), null)
  assert.equal(server.imports.length, 1)

  writeSession(null)
  window.localStorage.setItem('nichepop.guest-chat.v1', JSON.stringify({ ...readGuestChat(), expired: undefined }))
  writeSession(existing)
  server.importReply = () => envelope({ error: 'GUEST_ALREADY_IMPORTED' }, 409, 'GUEST_ALREADY_IMPORTED')
  assert.equal(await saveGuestChat(existing, async () => undefined), null)
  assert.equal(readGuestChat(), null)

  // Signed out after that (task #104): this browser's free question is used, so nothing is sent.
  writeSession(null)
  assert.equal(guestUsed(), true)
  await assert.rejects(send(2), (error) => error instanceof GuestAskError && error.code === 'GUEST_EXHAUSTED')
  assert.equal(server.requests.filter((r) => r.request_id === 'request-2').length, 0)
  // The account's own session refused (401 without a guest code): that is the session expiring (another browser).
  window.localStorage.removeItem(GUEST_USED_KEY)
  await send(2)
  writeSession(existing)
  server.importReply = () => envelope(null, 401, 'unauthorized')
  await assert.rejects(saveGuestChat(existing, async () => undefined))
  assert.equal(readSession(), null)
})

test('signed in while an answer is still on its way: the import fetches it with the guest credential first, then takes it in', async (t) => {
  const server = setUp(t, 3)
  await send(1)
  // Reloaded (or the tab closed and opened again) while question 2 was being answered, then signed in at once.
  writeSessionlessPending(question(2))
  server.next.set('request-2', ['busy', 'busy'])
  writeSession(existing)
  assert.equal(await saveGuestChat(existing, async () => undefined), credential.conversation_id)
  assert.equal(server.requests.filter((r) => r.request_id === 'request-2').length, 3)
  const imported = (server.imports.at(-1)?.body as { history: GuestTurn[] }).history
  assert.deepEqual(imported.map((turn) => turn.request_id), ['request-1', 'request-2'])
  assert.equal(server.imports.length, 1)
  assert.equal(readGuestChat(), null)
})

test('an import refused as busy (a turn still being answered elsewhere) is asked again until it goes through', async (t) => {
  const server = setUp(t)
  await send(1)
  writeSession(existing)
  let busy = 2
  server.importReply = () => (busy-- > 0 ? envelope({ error: 'GUEST_BUSY' }, 409, 'GUEST_BUSY') : envelope({ conversation_id: credential.conversation_id }))
  assert.equal(await saveGuestChat(existing, async () => undefined), credential.conversation_id)
  assert.equal(server.imports.length, 3)
  assert.equal(readGuestChat(), null)
})

test('guest questions switched off are known when Ask AI opens; a browser with a credential is not asked again', async (t) => {
  const server = setUp(t, 3)
  server.sessionReply = () => envelope({ error: 'GUEST_UNAVAILABLE' }, 503, 'GUEST_UNAVAILABLE')
  assert.equal(await checkGuestAvailable(), 'unavailable')
  assert.equal(readGuestChat(), null)
  // Today's free questions on the site all used (task #46): known as soon as Ask AI opens too.
  server.sessionReply = () => envelope({ error: 'GUEST_DAILY_LIMIT', retry_after_seconds: 32400 }, 429, 'GUEST_DAILY_LIMIT')
  assert.equal(await checkGuestAvailable(), 'daily')
  assert.equal(readGuestChat(), null)
  server.sessionReply = () => envelope(credential)
  assert.equal(await checkGuestAvailable(), 'available')
  assert.equal(readGuestChat()?.history.length, 0)
  assert.equal(await checkGuestAvailable(), 'available')
  assert.equal(server.sessions, 3)
  // The first question uses that credential: no second session.
  await send(1)
  assert.equal(server.sessions, 3)
  // A server saying more than 1 (a credential from before task #104) is shown as 1 at most.
  assert.equal(guestRemaining(readGuestChat()), 1)
})

test('an answer that still cannot be fetched at sign-in is not dropped: nothing is imported and the save is tried again', async (t) => {
  const server = setUp(t, 3)
  await send(1)
  writeSessionlessPending(question(2))
  server.next.set('request-2', ['limited'])
  writeSession(existing)
  await assert.rejects(saveGuestChat(existing, async () => undefined), { code: 'GUEST_RATE_LIMITED' })
  assert.equal(server.imports.length, 0)
  assert.deepEqual(readGuestChat()?.pending, question(2))
  // Tried again: fetched this time, and both turns go in.
  assert.equal(await saveGuestChat(existing, async () => undefined), credential.conversation_id)
  assert.deepEqual((server.imports.at(-1)?.body as { history: GuestTurn[] }).history.map((turn) => turn.request_id), ['request-1', 'request-2'])
})

test('task #46: the site\'s free questions for today all used: its own words with a way to sign in, not "too many requests"; the question goes back to the box', async (t) => {
  const server = setUp(t)
  // The first question: the session itself is refused.
  server.sessionReply = () => envelope({ error: 'GUEST_DAILY_LIMIT', retry_after_seconds: 32400 }, 429, 'GUEST_DAILY_LIMIT')
  await assert.rejects(send(1), (error) => error instanceof GuestAskError && error.code === GUEST_DAILY_LIMIT && error.retryAfterSeconds === 32400)
  assert.deepEqual(server.requests, [])
  assert.deepEqual(guestEntries(readGuestChat()), [])
  assert.equal(readGuestChat()?.pending, undefined)
  // A later question: the answer is refused.
  server.sessionReply = () => envelope(credential)
  server.next.set('request-2', ['daily'])
  await assert.rejects(send(2), (error) => error instanceof GuestAskError && error.code === GUEST_DAILY_LIMIT && error.retryAfterSeconds === 32400)
  // Nothing kept: the page puts the question back in the box.
  assert.deepEqual(guestEntries(readGuestChat()), [])
  assert.equal(readGuestChat()?.pending, undefined)
  // Joint run, item 4: an account question's fixed answer meanwhile is free, and says nothing about the
  // site's limit; only a counted answer does.
  server.next.set('request-3', ['free'])
  assert.equal(await send(3), false)
  assert.equal(await send(4), true)
  assert.equal(zh.ask.guest.dailyLimit, '今天的免费名额用完了，登录后可以继续问 AI。')
  assert.equal(en.ask.guest.dailyLimit, "Today's free questions are used up. Sign in to keep using Ask AI.")
  const page = readFileSync(join(process.cwd(), 'app/(workspace)/ask/page.tsx'), 'utf8')
  // Known when Ask AI opened, or from a question just sent: the same words and a way to sign in.
  assert.match(page, /const guestDaily = guest\.dailyLimit \|\| guestErrorCode === GUEST_DAILY_LIMIT/)
  assert.match(page, /: guestDaily \? ta\.guest\.dailyLimit\s*: guestErrorCode === "GUEST_RATE_LIMITED"/)
  assert.match(page, /\(guestDaily \|\| guestErrorCode === "GUEST_SIGNUP_REQUIRED"\) && \(/)
  // The reader's own count is not shown above the box meanwhile.
  assert.match(page, /\{guestMode && !lapsed && mode === "ask" && !guest\.checking && !guestDaily && \(/)
  // An answer that comes after all (a new day) takes back what Ask AI knew when it opened.
  const provider = readFileSync(join(process.cwd(), 'components/workspace/guest-chat-provider.tsx'), 'utf8')
  assert.match(provider, /const counted = await submitGuestQuestion\(question, retry, setAsked, setLive, setReconnecting\)[\s\S]{0,300}?if \(counted\) setAvailability\(\(state\) => \(state === "daily" \? "available" : state\)\)/)
  // A daily limit from a question sent is kept the same way, until a counted answer.
  assert.match(provider, /if \(error instanceof GuestAskError && error\.code === GUEST_DAILY_LIMIT\) setAvailability\("daily"\)/)
  assert.match(provider, /dailyLimit: guest && availability === "daily"/)
  assert.match(page, /if \(!incomplete && !keptPending\) setDraft\(\(current\) => current \|\| question\.content\)/)
})

test('task #104: a new browser that never asked takes a credential when Ask AI opens and has 1 free question', async (t) => {
  const server = setUp(t)
  assert.equal(await checkGuestAvailable(), 'available')
  assert.equal(server.sessions, 1)
  assert.equal(readGuestChat()?.session.remaining, 1)
  assert.equal(guestRemaining(readGuestChat()), 1)
  assert.equal(guestUsed(), false)
})

test('task #104: the mark outlives the import; signed out afterwards, no new credential, used up, and nothing is sent', async (t) => {
  const server = setUp(t)
  await send(1)
  writeSession(existing)
  assert.equal(await saveGuestChat(existing, async () => undefined), credential.conversation_id)
  // The import cleared the conversation (forgetGuestChat), not the mark.
  assert.equal(readGuestChat(), null)
  assert.equal(guestUsed(), true)
  writeSession(null)
  assert.equal(await checkGuestAvailable(), 'available')
  assert.equal(server.sessions, 1)
  assert.equal(readGuestChat(), null)
  assert.equal(guestRemaining(readGuestChat()), 0)
  await assert.rejects(send(2), (error) => error instanceof GuestAskError && error.code === 'GUEST_EXHAUSTED')
  assert.equal(server.requests.filter((r) => r.request_id === 'request-2').length, 0)
  assert.equal(server.sessions, 1)
  // Taken by another account (GUEST_ALREADY_IMPORTED) clears the conversation too, never the mark.
  window.localStorage.setItem('nichepop.guest-chat.v1', JSON.stringify({ session: credential, history: [{ request_id: 'request-1', content: 'Question 1', answer: 'A', receipt: 'r' }] }))
  writeSession(existing)
  server.importReply = () => envelope({ error: 'GUEST_ALREADY_IMPORTED' }, 409, 'GUEST_ALREADY_IMPORTED')
  assert.equal(await saveGuestChat(existing, async () => undefined), null)
  assert.equal(readGuestChat(), null)
  assert.equal(guestUsed(), true)
})

test('task #104: an expired credential after the free question: no new credential either', async (t) => {
  const server = setUp(t)
  await send(1)
  // Seven days on: the credential has expired, the conversation is still here.
  const chat = readGuestChat()
  assert.ok(chat)
  window.localStorage.setItem('nichepop.guest-chat.v1', JSON.stringify({ ...chat, session: { ...chat.session, expires_at: '2000-01-01T00:00:00Z' } }))
  assert.equal(await checkGuestAvailable(), 'available')
  assert.equal(server.sessions, 1)
  // Marked expired by the server (GUEST_INVALID), then the copy is gone: still no new credential.
  writeSession(existing)
  server.importReply = () => envelope({ error: 'GUEST_INVALID' }, 401, 'GUEST_INVALID')
  assert.equal(await saveGuestChat(existing, async () => undefined), null)
  assert.equal(readGuestChat()?.expired, true)
  writeSession(null)
  window.localStorage.removeItem('nichepop.guest-chat.v1')
  assert.equal(await checkGuestAvailable(), 'available')
  assert.equal(server.sessions, 1)
  assert.equal(guestRemaining(readGuestChat()), 0)
  await assert.rejects(send(2), (error) => error instanceof GuestAskError && error.code === 'GUEST_EXHAUSTED')
  assert.equal(server.sessions, 1)
  // A credential taken when Ask AI opened that expired unused: the mark is not there, so a new one is taken.
  window.localStorage.removeItem(GUEST_USED_KEY)
  window.localStorage.setItem('nichepop.guest-chat.v1', JSON.stringify({ session: { ...credential, expires_at: '2000-01-01T00:00:00Z' }, history: [] }))
  assert.equal(await checkGuestAvailable(), 'available')
  assert.equal(server.sessions, 2)
})

test('task #104: answers that are not counted leave no mark; GUEST_EXHAUSTED from the server writes it', async (t) => {
  const server = setUp(t)
  server.next.set('request-1', ['failed'])
  await assert.rejects(send(1), (error) => error instanceof GuestAskError && error.code === 'GUEST_ANSWER_FAILED')
  server.next.set('request-2', ['incomplete'])
  await assert.rejects(send(2), (error) => error instanceof GuestAskError && error.code === 'GUEST_ANSWER_INCOMPLETE')
  // An account question's fixed answer (task #46) is free.
  server.next.set('request-3', ['free'])
  assert.equal(await send(3), false)
  assert.equal(guestUsed(), false)
  assert.equal(guestRemaining(readGuestChat()), 1)
  // A credential that says 1 is left while the server has already counted it (another tab, or older numbers).
  server.limit = 0
  await assert.rejects(send(4), (error) => error instanceof GuestAskError && error.code === 'GUEST_EXHAUSTED')
  assert.equal(guestUsed(), true)
  assert.equal(guestRemaining(readGuestChat()), 0)
})

test('task #104: tabs share the mark: another tab writing it is heard', async (t) => {
  setUp(t)
  let changes = 0
  const stop = subscribeGuestChat(() => changes++)
  const storage = Object.assign(new Event('storage'), { key: GUEST_USED_KEY })
  window.dispatchEvent(storage)
  assert.equal(changes, 1)
  // Written in this tab: heard here too (the page re-reads it).
  let heardUsed = false
  const stopUsed = subscribeGuestChat(() => { heardUsed ||= guestUsed() })
  await send(1)
  assert.equal(heardUsed, true)
  stop()
  stopUsed()
})

test('task #104: the words say 1 free question; with no conversation here the dialog does not speak of saving one', () => {
  assert.equal(zh.ask.guest.exhausted, '1 次免费提问已用完，登录后可继续。')
  assert.equal(en.ask.guest.exhausted, 'You’ve used your free question. Sign in to continue.')
  assert.match(zh.login.reasons.guestExhausted, /^1 次免费提问已用完。/)
  assert.match(en.login.reasons.guestExhausted, /^You’ve used your free question\./)
  assert.doesNotMatch(zh.login.reasons.guestUsed, /对话/)
  assert.doesNotMatch(en.login.reasons.guestUsed, /conversation/)
  for (const text of [zh.ask.guest.exhausted, en.ask.guest.exhausted, zh.login.reasons.guestExhausted, en.login.reasons.guestExhausted]) assert.doesNotMatch(text, /3/)
  const page = readFileSync(join(process.cwd(), 'app/(workspace)/ask/page.tsx'), 'utf8')
  assert.match(page, /const exhaustedReason = guest\.chat\?\.history\.length \? "guestExhausted" : "guestUsed"/)
  // Used up: the dialog opens and the send returns before the box is emptied, so the question stays in it.
  assert.match(page, /if \(!retry && \(guest\.remaining <= 0 \|\| guest\.chat\?\.expired\)\) \{\s*setGuestLogin\(guest\.chat\?\.expired \? "guest" : exhaustedReason\)\s*return\s*\}/)
  const provider = readFileSync(join(process.cwd(), 'components/workspace/guest-chat-provider.tsx'), 'utf8')
  assert.match(provider, /remaining: guestRemaining\(chat, used\)/)
})

test('task #104: a conversation asked before this change (no mark) is marked when seen, so importing it and signing out gives nothing new', async (t) => {
  const server = setUp(t)
  const turn = { request_id: 'old-1', content: 'Old question', answer: 'Old answer', receipt: 'r-old' }
  // Asked once under the old 3: 2 left, no mark.
  window.localStorage.setItem('nichepop.guest-chat.v1', JSON.stringify({ session: { ...credential, remaining: 2 }, history: [turn] }))
  assert.equal(guestUsed(), false)
  writeSession(existing)
  assert.equal(await saveGuestChat(existing, async () => undefined), credential.conversation_id)
  assert.equal(readGuestChat(), null)
  assert.equal(guestUsed(), true)
  writeSession(null)
  assert.equal(await checkGuestAvailable(), 'available')
  assert.equal(server.sessions, 0)
  assert.equal(guestRemaining(readGuestChat()), 0)
  // Opening Ask AI with such a conversation marks it too; a free answer only (1 left) does not.
  window.localStorage.removeItem(GUEST_USED_KEY)
  window.localStorage.setItem('nichepop.guest-chat.v1', JSON.stringify({ session: { ...credential, remaining: 1 }, history: [turn] }))
  assert.equal(await checkGuestAvailable(), 'available')
  assert.equal(guestUsed(), false)
  // Only free answers under the old 3 (3 left): not marked either.
  window.localStorage.setItem('nichepop.guest-chat.v1', JSON.stringify({ session: { ...credential, remaining: 3 }, history: [turn] }))
  assert.equal(await checkGuestAvailable(), 'available')
  assert.equal(guestUsed(), false)
  window.localStorage.setItem('nichepop.guest-chat.v1', JSON.stringify({ session: { ...credential, remaining: 0 }, history: [turn] }))
  assert.equal(await checkGuestAvailable(), 'available')
  assert.equal(guestUsed(), true)
})

test('task #104: marked with the conversation still here (asked before the change, 2 of 3 left): shown used up, nothing sent', async (t) => {
  const server = setUp(t)
  const turn = { request_id: 'old-1', content: 'Old question', answer: 'Old answer', receipt: 'r-old' }
  window.localStorage.setItem('nichepop.guest-chat.v1', JSON.stringify({ session: { ...credential, remaining: 2 }, history: [turn] }))
  assert.equal(await checkGuestAvailable(), 'available')
  assert.equal(guestUsed(), true)
  // Not 「还剩 1 次」: used up at once, as the server counts it.
  assert.equal(guestRemaining(readGuestChat()), 0)
  assert.equal(guestRemaining(readGuestChat(), true), 0)
  await assert.rejects(send(2), (error) => error instanceof GuestAskError && error.code === 'GUEST_EXHAUSTED')
  assert.equal(server.requests.length, 0)
  assert.equal(server.sessions, 0)
})
