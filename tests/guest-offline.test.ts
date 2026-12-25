import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { GuestAskError, type GuestQuestion, type GuestSession } from '../lib/api/guest-ask'
import {
  GUEST_CHAT_KEY, GUEST_DISCONNECTED, GUEST_OFFLINE, GUEST_USED_KEY, blockingPending, guestTiming, readGuestChat, submitGuestQuestion,
} from '../lib/data/guest-chat'
import { en } from '../lib/i18n/en'
import { zh } from '../lib/i18n/zh'

// Owner 12-25 (live test: signed out, offline, a question kept retrying with 「回答还在生成」 for 15 minutes):
// a question that never got through says 「连不上服务器」 within a few seconds (at once when the browser knows
// it is offline); one whose connection went after it got through says 「正在重新连接…」, picks up at once when
// the network comes back, and gives up after a minute with 「联网后刷新页面可以看到回答」.

const defaults = { ...guestTiming }
const envelope = (data: unknown, status = 200, msg = '') => Response.json({ code: status, msg, data }, { status })
const sse = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
const credential: GuestSession = { guest_token: 'guest-token', conversation_id: 'conv_g', remaining: 1, expires_at: '2099-01-01T00:00:00Z' }
const question: GuestQuestion = { request_id: 'request-1', content: '断网时发问', locale: 'zh' }

/** What each /guest/messages call does in turn; then an answer. */
type Step = 'offline' | 'drop' | 'busy' | 'answer'
type Server = { steps: Step[]; requests: string[]; sessions: number; at: number[] }

function answer(request_id: string, content: string) {
  return new Response(sse('run.started', { run_id: 'r' }) + sse('message.delta', { delta: 'Answer' }) + sse('message.completed', {
    conversation_id: credential.conversation_id, message_id: 'm', request_id, user_content: content, content: 'Answer', receipt: `receipt-${request_id}`, remaining: 0,
  }) + sse('run.completed', { remaining: 0 }))
}

function setUp(t: TestContext, { stored = true, online = true } = {}) {
  const values = new Map<string, string>()
  const server: Server = { steps: [], requests: [], sessions: 0, at: [] }
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname
    if (path.endsWith('/guest/session')) {
      server.sessions++
      return envelope(credential)
    }
    if (path.endsWith('/guest/messages')) {
      const body = JSON.parse(String(init.body)) as GuestQuestion
      server.requests.push(body.request_id)
      server.at.push(Date.now())
      const step = server.steps.shift() ?? 'answer'
      if (step === 'offline') throw new TypeError('Failed to fetch')
      if (step === 'busy') return envelope({ error: 'GUEST_BUSY' }, 409, 'GUEST_BUSY')
      // Got through, some text, then the connection went.
      if (step === 'drop') return new Response(sse('run.started', { run_id: 'r' }) + sse('message.delta', { delta: 'Partial ' }))
      return answer(body.request_id, body.content)
    }
    assert.fail(`Unexpected network request: ${path}`)
  })
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  const browser = Object.assign(new EventTarget(), {
    localStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    },
  })
  const nav = { onLine: online }
  Object.defineProperty(globalThis, 'window', { configurable: true, value: browser })
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: nav })
  t.mock.method(console, 'info', () => undefined)
  t.after(() => {
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow)
    else Reflect.deleteProperty(globalThis, 'window')
    if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator)
    else Reflect.deleteProperty(globalThis, 'navigator')
    Object.assign(guestTiming, defaults)
  })
  // The credential Ask AI took when it opened (the owner's case): the send does not need a new one.
  if (stored) values.set(GUEST_CHAT_KEY, JSON.stringify({ session: credential, history: [] }))
  return { server, nav, browser }
}

const offlineError = (error: unknown) => error instanceof GuestAskError && error.code === GUEST_OFFLINE

test('the browser knows it is offline: 「连不上服务器」 at once, nothing sent, the question kept with its ID; Retry online sends that ID once', async (t) => {
  const { server, nav } = setUp(t, { online: false })
  Object.assign(guestTiming, { lostBackoffMs: 10_000 })
  const began = Date.now()
  await assert.rejects(submitGuestQuestion(question, false, () => {}, () => {}), offlineError)
  assert.ok(Date.now() - began < 1000, 'said at once, not after the backoff')
  assert.deepEqual(server.requests, [])
  // Kept in the conversation, with Retry (the page shows blockingPending's Retry); not marked used, not incomplete.
  assert.deepEqual(blockingPending(readGuestChat()), question)
  assert.equal(readGuestChat()?.incomplete, undefined)
  assert.equal(window.localStorage.getItem(GUEST_USED_KEY), null)
  // Online again, Retry: the same request ID, sent once, answered and counted once.
  nav.onLine = true
  assert.equal(await submitGuestQuestion(question, true, () => {}, () => {}), true)
  assert.deepEqual(server.requests, ['request-1'])
  assert.equal(readGuestChat()?.pending, undefined)
  assert.deepEqual(readGuestChat()?.history.map((turn) => turn.request_id), ['request-1'])
})

test('no credential yet and the browser offline: 「连不上服务器」 at once, no credential asked for', async (t) => {
  const { server } = setUp(t, { stored: false, online: false })
  Object.assign(guestTiming, { lostBackoffMs: 10_000 })
  const began = Date.now()
  await assert.rejects(submitGuestQuestion(question, false, () => {}, () => {}), offlineError)
  assert.ok(Date.now() - began < 1000)
  assert.equal(server.sessions, 0)
  assert.equal(window.localStorage.getItem(GUEST_USED_KEY), null)
})

test('never got through (no headers, no event): tried 1, 2, 4 apart, then 「连不上服务器」; no 「重新连接」; the question kept, not marked', async (t) => {
  const { server } = setUp(t)
  // 1, 2, 4 seconds scaled down to 10, 20, 40 ms: about 7 seconds in all at the real 1000.
  Object.assign(guestTiming, { lostBackoffMs: 10, lostLimitMs: 60_000 })
  server.steps = Array(50).fill('offline')
  const reconnecting: boolean[] = []
  const began = Date.now()
  await assert.rejects(submitGuestQuestion(question, false, () => {}, () => {}, (value) => reconnecting.push(value)), offlineError)
  const took = Date.now() - began
  assert.equal(server.requests.length, guestTiming.sessionTries)
  assert.ok(took >= 65 && took < 1000, `about 1+2+4 backoffs, took ${took} ms`)
  const gaps = server.at.slice(1).map((at, i) => at - server.at[i])
  assert.ok(gaps[0] >= 9 && gaps[1] >= 19 && gaps[2] >= 39, `1, 2, 4 apart: ${gaps}`)
  assert.deepEqual(reconnecting, [])
  assert.deepEqual(new Set(server.requests), new Set(['request-1']))
  assert.deepEqual(blockingPending(readGuestChat()), question)
  assert.equal(window.localStorage.getItem(GUEST_USED_KEY), null)
  // The real timing is 1 s base, 4 tries: 1 + 2 + 4 = 7 seconds.
  assert.equal(defaults.lostBackoffMs, 1000)
  assert.equal(defaults.sessionTries, 4)
})

test('a network that drops packets (each try hangs, the browser thinks it is online): 「连不上服务器」 after about 7 seconds, not 15 per try', async (t) => {
  const { server } = setUp(t)
  // Scaled down 100×: a 5 s wait for headers per try, about 7 s in all.
  Object.assign(guestTiming, { lostBackoffMs: 10, firstConnectMs: 50, unreachedLimitMs: 70 })
  t.mock.method(globalThis, 'fetch', (_url: string, init: RequestInit) => {
    server.requests.push('hang')
    return new Promise<Response>((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(init.signal?.reason)))
  })
  const began = Date.now()
  await assert.rejects(submitGuestQuestion(question, false, () => {}, () => {}), offlineError)
  const took = Date.now() - began
  assert.ok(took >= 70 && took < 400, `about the limit, took ${took} ms`)
  assert.equal(server.requests.length, 2)
  assert.deepEqual(blockingPending(readGuestChat()), question)
  assert.equal(defaults.firstConnectMs, 5000)
  assert.equal(defaults.unreachedLimitMs, 7000)
})

test('the connection goes after it got through: 「正在重新连接」, given up after the minute with GUEST_DISCONNECTED; kept pending, no mark', async (t) => {
  const { server } = setUp(t)
  Object.assign(guestTiming, { lostBackoffMs: 5, lostLimitMs: 80 })
  server.steps = ['drop', ...Array(200).fill('offline')]
  const reconnecting: boolean[] = []
  await assert.rejects(
    submitGuestQuestion(question, false, () => {}, () => {}, (value) => reconnecting.push(value)),
    (error) => error instanceof GuestAskError && error.code === GUEST_DISCONNECTED,
  )
  assert.equal(reconnecting[0], true)
  assert.equal(reconnecting.at(-1), false, 'not said once it stops')
  // More than the 4 tries of a question that never got through: it kept trying for the minute.
  assert.ok(server.requests.length > guestTiming.sessionTries)
  assert.deepEqual(new Set(server.requests), new Set(['request-1']))
  // The server goes on and keeps it: pending, fetched again after a reload with the same ID; not incomplete.
  assert.deepEqual(blockingPending(readGuestChat()), question)
  assert.equal(readGuestChat()?.incomplete, undefined)
  assert.equal(window.localStorage.getItem(GUEST_USED_KEY), null)
  // After a reload (online): the same ID, still being written (BUSY), then the answer.
  server.steps = ['busy', 'busy']
  assert.equal(await submitGuestQuestion(question, true, () => {}, () => {}), true)
  assert.deepEqual(readGuestChat()?.history.map((turn) => turn.request_id), ['request-1'])
  // The real limit is a minute, not 15.
  assert.equal(defaults.lostLimitMs, 60_000)
})

test('the network coming back (online) picks it up at once, not after the backoff; 「重新连接」 goes once it is through', async (t) => {
  const { server, browser } = setUp(t)
  Object.assign(guestTiming, { lostBackoffMs: 30_000, lostLimitMs: 60_000, busyPollMs: 0 })
  server.steps = ['drop', 'busy']
  const reconnecting: boolean[] = []
  const began = Date.now()
  const sent = submitGuestQuestion(question, false, () => {}, () => {}, (value) => {
    reconnecting.push(value)
    if (value) setTimeout(() => browser.dispatchEvent(new Event('online')), 20)
  })
  assert.equal(await sent, true)
  assert.ok(Date.now() - began < 5000, 'not after the 30 s backoff')
  assert.deepEqual(reconnecting, [true, false])
  assert.deepEqual(server.requests, ['request-1', 'request-1', 'request-1'])
})

test('once through, a lost connection that comes back goes on as before: BUSY polled with the same ID, then the answer', async (t) => {
  const { server } = setUp(t)
  Object.assign(guestTiming, { lostBackoffMs: 1, lostLimitMs: 60_000, busyPollMs: 0 })
  server.steps = ['drop', 'offline', 'offline', 'busy', 'busy', 'drop', 'busy']
  const reconnecting: boolean[] = []
  assert.equal(await submitGuestQuestion(question, false, () => {}, () => {}, (value) => reconnecting.push(value)), true)
  assert.equal(server.requests.length, 8)
  assert.deepEqual(new Set(server.requests), new Set(['request-1']))
  assert.equal(reconnecting.at(-1), false)
  assert.deepEqual(readGuestChat()?.history.map((turn) => turn.request_id), ['request-1'])
  assert.equal(readGuestChat()?.pending, undefined)
})

test('the page says it plainly, in the error colour, under the box; while reconnecting it no longer says 「回答还在生成」', () => {
  assert.equal(zh.ask.guest.offline, '连不上服务器，请检查网络后重试。')
  assert.equal(zh.ask.guest.reconnecting, '网络已断开，正在重新连接…')
  assert.equal(zh.ask.guest.disconnected, '网络已断开，联网后刷新页面可以看到回答。')
  assert.equal(en.ask.guest.offline, 'Can’t reach the server. Check your connection and try again.')
  assert.equal(en.ask.guest.reconnecting, 'Connection lost. Reconnecting…')
  assert.equal(en.ask.guest.disconnected, 'Connection lost. Reload the page once you’re back online to see the answer.')
  const page = readFileSync(join(process.cwd(), 'app/(workspace)/ask/page.tsx'), 'utf8')
  assert.match(page, /guest\.sending \? \(guest\.reconnecting \? ta\.guest\.reconnecting : ta\.guest\.writing\)/)
  assert.match(page, /: guestErrorCode === GUEST_DISCONNECTED \? ta\.guest\.disconnected/)
  assert.match(page, /guestNoticeNetwork \? "font-medium text-destructive"/)
  assert.match(page, /role=\{guestNoticeNetwork \? "alert" : "status"\}/)
  // Left pending here because the network failed: waits for Retry or a reload, not sent again at once by the
  // effect that picks up a pending question (which would hide the message behind another 7 seconds).
  assert.match(page, /if \(keptPending\) resumed\.current\.add\(question\.request_id\)/)
  assert.match(page, /resumed\.current\.has\(waiting\.request_id\)\) return/)
})
