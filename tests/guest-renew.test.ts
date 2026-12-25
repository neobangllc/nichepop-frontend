import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { GuestAskError, type GuestQuestion, type GuestSession } from '../lib/api/guest-ask'
import { writeSession, type AuthSession } from '../lib/auth'
import {
  GUEST_CHAT_KEY, GUEST_OFFLINE, GUEST_USED_KEY, dropEmptyGuestChat, guestRemaining, guestTiming, guestUsed, readGuestChat, submitGuestQuestion,
} from '../lib/data/guest-chat'
import { en } from '../lib/i18n/en'
import { zh } from '../lib/i18n/zh'

// Owner 12-23/12-25 and the 12-24 report §0: one free question per browser, the mark written only once it is used.

guestTiming.busyPollMs = 0
guestTiming.lostBackoffMs = 0
guestTiming.lostLimitMs = 50

const envelope = (data: unknown, status = 200, msg = '') => Response.json({ code: status, msg, data }, { status })
const sse = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
const old: GuestSession = { guest_token: 'old-token', conversation_id: 'conv_old', remaining: 1, expires_at: '2099-01-01T00:00:00Z' }
const fresh: GuestSession = { guest_token: 'new-token', conversation_id: 'conv_new', remaining: 1, expires_at: '2099-01-01T00:00:00Z' }
const asked: GuestQuestion = { request_id: 'request-1', content: '分析一下ins', locale: 'zh' }

type Step = Response | Error | (() => Response)
type Api = {
  /** What each /guest/session call does in turn (then a new credential). */
  sessions: Step[]
  sessionCalls: number
  /** What a question sent with a token does: a refusal for that token, or else an answer. */
  refuse: Map<string, () => Response>
  requests: Array<{ token: string; request_id: string; content: string }>
}

function answer(request_id: string, content: string) {
  return new Response(sse('run.started', { run_id: 'r' }) + sse('message.delta', { delta: 'Answer' }) + sse('message.completed', {
    conversation_id: 'conv_new', message_id: 'm', request_id, user_content: content, content: 'Answer', receipt: `receipt-${request_id}`, remaining: 0,
  }) + sse('run.completed', { remaining: 0 }))
}

function setUp(t: TestContext, stored?: GuestSession): Api {
  const values = new Map<string, string>()
  const api: Api = { sessions: [], sessionCalls: 0, refuse: new Map(), requests: [] }
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname
    if (path.endsWith('/guest/session')) {
      api.sessionCalls++
      const step = api.sessions.shift()
      if (step instanceof Error) throw step
      if (typeof step === 'function') return step()
      return step ?? envelope(fresh)
    }
    if (path.endsWith('/guest/messages')) {
      const token = new Headers(init.headers).get('Authorization')?.replace('Bearer ', '') ?? ''
      const body = JSON.parse(String(init.body)) as GuestQuestion
      api.requests.push({ token, request_id: body.request_id, content: body.content })
      const refusal = api.refuse.get(token)
      return refusal ? refusal() : answer(body.request_id, body.content)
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
  t.mock.method(console, 'info', () => undefined)
  t.after(() => {
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow)
    else Reflect.deleteProperty(globalThis, 'window')
  })
  // A credential kept from before: never asked with, bound to an account at sign-up (the 12-24 case).
  if (stored) values.set(GUEST_CHAT_KEY, JSON.stringify({ session: stored, history: [] }))
  return api
}

const imported = () => envelope({ error: 'GUEST_ALREADY_IMPORTED' }, 409, 'GUEST_ALREADY_IMPORTED')
const signupRequired = () => envelope({ error: 'GUEST_SIGNUP_REQUIRED' }, 403, 'GUEST_SIGNUP_REQUIRED')
// The same refusals saying none are left on that credential: still not this browser's free question.
const importedNoneLeft = () => envelope({ error: 'GUEST_ALREADY_IMPORTED', remaining: 0 }, 409, 'GUEST_ALREADY_IMPORTED')
const signupRequiredNoneLeft = () => envelope({ error: 'GUEST_SIGNUP_REQUIRED', remaining: 0 }, 403, 'GUEST_SIGNUP_REQUIRED')

for (const [name, refusal] of [
  ['409 GUEST_ALREADY_IMPORTED', imported], ['403 GUEST_SIGNUP_REQUIRED', signupRequired],
  ['409 GUEST_ALREADY_IMPORTED with remaining 0', importedNoneLeft], ['403 GUEST_SIGNUP_REQUIRED with remaining 0', signupRequiredNoneLeft],
] as const) {
  test(`${name} on a credential kept here, no mark: a new credential, the question sent again once, unseen`, async (t) => {
    const api = setUp(t, old)
    api.refuse.set('old-token', refusal)
    assert.equal(guestRemaining(readGuestChat()), 1)
    const started: GuestQuestion[] = []
    assert.equal(await submitGuestQuestion(asked, false, (q) => started.push(q), () => {}), true)
    // Sent with the old credential, then again with the new one, as a new request with the same words.
    assert.deepEqual(api.requests.map((r) => r.token), ['old-token', 'new-token'])
    assert.equal(api.requests[1].content, asked.content)
    assert.notEqual(api.requests[1].request_id, asked.request_id)
    assert.equal(api.sessionCalls, 1)
    const chat = readGuestChat()
    assert.equal(chat?.session.guest_token, 'new-token')
    assert.equal(chat?.history.length, 1)
    assert.equal(chat?.history[0].content, asked.content)
    assert.equal(started.at(-1)?.content, asked.content)
    // Used now: the mark is written by the answer, not by the refusal.
    assert.equal(guestUsed(), true)
  })
}

test('a dead credential with the mark already written: used up, the sign-in dialog, no new credential', async (t) => {
  const api = setUp(t, old)
  // Marked meanwhile (another tab used the free question while this one sent).
  api.refuse.set('old-token', () => {
    window.localStorage.setItem(GUEST_USED_KEY, new Date().toISOString())
    return imported()
  })
  await assert.rejects(submitGuestQuestion(asked, false, () => {}, () => {}), (error) => error instanceof GuestAskError && error.code === 'GUEST_EXHAUSTED')
  assert.equal(api.sessionCalls, 0)
  assert.equal(api.requests.length, 1)
  // Marked before sending: nothing is sent at all.
  await assert.rejects(submitGuestQuestion({ ...asked, request_id: 'request-2' }, false, () => {}, () => {}), (error) => error instanceof GuestAskError && error.code === 'GUEST_EXHAUSTED')
  assert.equal(api.requests.length, 1)
  // The page opens the sign-in dialog for GUEST_EXHAUSTED and puts the question back in the box.
  const page = readFileSync(join(process.cwd(), 'app/(workspace)/ask/page.tsx'), 'utf8')
  assert.match(page, /if \(problem\.code === "GUEST_EXHAUSTED"\) setGuestLogin\(exhaustedReason\)/)
  assert.match(page, /if \(!incomplete && !keptPending\) setDraft\(\(current\) => current \|\| question\.content\)/)
})

test('sent again once only: refused again with the new credential, the error comes through', async (t) => {
  const api = setUp(t, old)
  api.refuse.set('old-token', imported)
  api.refuse.set('new-token', imported)
  await assert.rejects(submitGuestQuestion(asked, false, () => {}, () => {}), (error) => error instanceof GuestAskError && error.code === 'GUEST_ALREADY_IMPORTED')
  assert.equal(api.sessionCalls, 1)
  assert.equal(api.requests.length, 2)
  assert.equal(guestUsed(), false)
})

test('other 409 codes are not taken for a dead credential (by code, not by status)', async (t) => {
  const api = setUp(t, old)
  api.refuse.set('old-token', () => envelope({ error: 'GUEST_REQUEST_CONFLICT' }, 409, 'GUEST_REQUEST_CONFLICT'))
  await assert.rejects(submitGuestQuestion(asked, false, () => {}, () => {}), (error) => error instanceof GuestAskError && error.code === 'GUEST_REQUEST_CONFLICT')
  assert.equal(api.sessionCalls, 0)
  assert.equal(readGuestChat()?.session.guest_token, 'old-token')
})

test('taking a credential on send: a lost connection, a timeout or a 5xx is tried again', async (t) => {
  const api = setUp(t)
  const timeout = new Error('timed out')
  timeout.name = 'TimeoutError'
  api.sessions = [new TypeError('Failed to fetch'), timeout, () => new Response('Bad gateway', { status: 502 }),
    () => new Response('<html>', { status: 502, headers: { 'Content-Type': 'application/json' } })]
  guestTiming.sessionTries = 5
  t.after(() => { guestTiming.sessionTries = 4 })
  assert.equal(await submitGuestQuestion(asked, false, () => {}, () => {}), true)
  assert.equal(api.sessionCalls, 5)
  assert.deepEqual(api.requests.map((r) => r.token), ['new-token'])
})

test('still unreachable after the tries: GUEST_OFFLINE, nothing sent or kept, said as 「连不上服务器」', async (t) => {
  const api = setUp(t)
  api.sessions = Array.from({ length: 10 }, () => () => new Response('Service unavailable', { status: 503 }))
  await assert.rejects(submitGuestQuestion(asked, false, () => {}, () => {}), (error) => error instanceof GuestAskError && error.code === GUEST_OFFLINE)
  assert.equal(api.sessionCalls, guestTiming.sessionTries)
  assert.equal(api.requests.length, 0)
  assert.equal(readGuestChat(), null)
  assert.equal(guestUsed(), false)
  // Apart from a failed answer.
  assert.equal(zh.ask.guest.offline, '连不上服务器，请检查网络后重试。')
  assert.notEqual(zh.ask.guest.offline, zh.ask.guest.failed)
  assert.ok(en.ask.guest.offline)
  const page = readFileSync(join(process.cwd(), 'app/(workspace)/ask/page.tsx'), 'utf8')
  assert.match(page, /: guestErrorCode === GUEST_OFFLINE \? ta\.guest\.offline/)
})

test('guest questions switched off (503 GUEST_UNAVAILABLE) is not retried', async (t) => {
  const api = setUp(t)
  api.sessions = [envelope({ error: 'GUEST_UNAVAILABLE' }, 503, 'GUEST_UNAVAILABLE')]
  await assert.rejects(submitGuestQuestion(asked, false, () => {}, () => {}), (error) => error instanceof GuestAskError && error.code === 'GUEST_UNAVAILABLE')
  assert.equal(api.sessionCalls, 1)
})

test('signed in with nothing to take in: the guest credential goes, the mark stays as it is', async (t) => {
  setUp(t, old)
  const account: AuthSession = { token: 'account-token', expires_at: '2099-01-01T00:00:00Z', user: { id: 'u', email: 'u@example.test', is_new: false } }
  // Signed out: kept.
  await dropEmptyGuestChat()
  assert.equal(readGuestChat()?.session.guest_token, 'old-token')
  writeSession(account)
  await dropEmptyGuestChat()
  assert.equal(readGuestChat(), null)
  assert.equal(guestUsed(), false)
  // A conversation with an answer is the import's, not dropped.
  window.localStorage.setItem(GUEST_CHAT_KEY, JSON.stringify({ session: old, history: [{ request_id: 'r', content: 'q', answer: 'a', receipt: 'x' }] }))
  await dropEmptyGuestChat()
  assert.equal(readGuestChat()?.history.length, 1)
  const provider = readFileSync(join(process.cwd(), 'components/workspace/guest-chat-provider.tsx'), 'utf8')
  assert.match(provider, /const emptyGuestChat = Boolean\(session && chat && !chat\.history\.length && !chat\.pending\)/)
  assert.match(provider, /if \(emptyGuestChat\) void dropEmptyGuestChat\(\)/)
})
