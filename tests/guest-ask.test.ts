import assert from 'node:assert/strict'
import { test } from 'node:test'
import { exchangeToken, verifyCode } from '../lib/api'
import { GuestAskError, type GuestQuestion, type GuestTurn } from '../lib/api/guest-ask'
import { writeSession, type AuthSession } from '../lib/auth'
import { commitGuestAwareSignIn, readGuestChat, saveGuestChat, submitGuestQuestion } from '../lib/data/guest-chat'

const credential = { guest_token: 'guest-token', conversation_id: 'conv_guest', remaining: 3, expires_at: '2099-01-01T00:00:00Z' }
const session: AuthSession = { token: 'account-token', expires_at: credential.expires_at, user: { id: 'new-user', email: 'new@example.test', is_new: true } }
const envelope = (data: unknown, status = 200, msg = '') => Response.json({ code: status, msg, data }, { status })
const sse = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
const question = (number: number): GuestQuestion => ({ content: `Question ${number}`, request_id: `request-${number}`, locale: 'zh' })

test('guest ask uses server quota, restores completed turns, resumes a lost answer and imports only for the new account', async (t) => {
  const values = new Map<string, string>()
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname
    const headers = new Headers(init.headers)
    if (path.endsWith('/guest/session')) {
      assert.equal(headers.has('Authorization'), false)
      return envelope(credential)
    }
    if (path.endsWith('/guest/messages')) {
      assert.equal(headers.get('Authorization'), 'Bearer guest-token')
      const input = JSON.parse(String(init.body)) as GuestQuestion & { history: GuestTurn[] }
      assert.equal(input.locale, 'zh')
      assert.deepEqual(input.history, Array.from(answers.values()).filter((turn) => turn.request_id !== input.request_id))
      if (answerFailure) {
        answerFailure = false
        return new Response(sse('run.failed', { code: 'GUEST_ANSWER_FAILED' }))
      }
      const existing = answers.get(input.request_id)
      if (!existing && answers.size === 3) {
        exhaustedChecks++
        return envelope({ error: 'GUEST_EXHAUSTED', remaining: 0 }, 429)
      }
      const answer = existing ?? { request_id: input.request_id, content: input.content, answer: `Answer to ${input.content}`, receipt: `receipt-${input.request_id}` }
      answers.set(input.request_id, answer)
      const delta = sse('message.delta', { delta: answer.answer })
      if (dropAnswer) {
        dropAnswer = false
        return new Response(delta)
      }
      return new Response(delta + sse('message.completed', {
        conversation_id: credential.conversation_id, message_id: 'message', request_id: input.request_id,
        user_content: answer.content, content: answer.answer, receipt: answer.receipt, remaining: 3 - answers.size,
      }))
    }
    if (path.endsWith('/auth/verify-code') || path.endsWith('/auth/exchange-token')) {
      assert.equal(headers.get('Idempotency-Key'), 'guest-token')
      return envelope(session)
    }
    if (path.endsWith('/platform/guest-import')) {
      importRequests++
      assert.equal(headers.get('Authorization'), 'Bearer account-token')
      assert.deepEqual(JSON.parse(String(init.body)), { guest_token: 'guest-token', history: [...answers.values()] })
      if (!imported) {
        imported = true
        throw new TypeError('Import committed but the response was lost')
      }
      return envelope({ conversation_id: credential.conversation_id })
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
  const answers = new Map<string, GuestTurn>()
  let answerFailure = true
  let dropAnswer = false
  let exhaustedChecks = 0
  let importRequests = 0
  let imported = false
  let refreshes = 0
  const send = (number: number, retry = false) => submitGuestQuestion(question(number), retry, () => {}, () => {})
  const refresh = async () => {
    assert.equal(readGuestChat()?.history.length, 3)
    refreshes++
  }

  await assert.rejects(send(0), { code: 'GUEST_ANSWER_FAILED' })
  assert.equal(readGuestChat()?.history.length, 0)
  assert.equal(readGuestChat()?.session.remaining, 3)
  await send(1)
  assert.equal(readGuestChat()?.history[0].answer, 'Answer to Question 1')

  dropAnswer = true
  await assert.rejects(send(2), { name: 'StreamLostError' })
  assert.equal(readGuestChat()?.history.length, 1)
  assert.deepEqual(readGuestChat()?.pending, question(2))
  await send(2, true)
  await send(3)
  assert.equal(readGuestChat()?.history.length, 3)
  assert.equal(readGuestChat()?.session.remaining, 0)
  assert.equal(readGuestChat()?.exhausted, undefined)
  await assert.rejects(send(4), (error) => error instanceof GuestAskError && error.code === 'GUEST_EXHAUSTED')
  assert.equal(exhaustedChecks, 1)
  assert.equal(readGuestChat()?.exhausted, true)
  assert.equal(readGuestChat()?.history.length, 3)

  const existing: AuthSession = { ...session, user: { ...session.user, is_new: false } }
  commitGuestAwareSignIn(existing, 'guest-token')
  assert.equal(await saveGuestChat(existing, refresh), false)
  commitGuestAwareSignIn(session, 'another-guest-token')
  assert.equal(await saveGuestChat(session, refresh), false)
  assert.equal(importRequests, 0)
  writeSession(null)

  const registered = await verifyCode(session.user.email, '123456', undefined, 'guest-token')
  assert.deepEqual(await exchangeToken('oauth-code', undefined, 'verifier', 'guest-token'), session)
  commitGuestAwareSignIn(registered, 'guest-token')
  await assert.rejects(saveGuestChat(session, refresh), /response was lost/)
  assert.equal(readGuestChat()?.history.length, 3)

  // Retrying from a later session for the same account works, even though it is no longer new.
  writeSession(existing)
  assert.deepEqual(await Promise.all([saveGuestChat(existing, refresh), saveGuestChat(existing, refresh)]), [true, false])
  assert.equal(importRequests, 2)
  assert.equal(refreshes, 1)
  assert.equal(readGuestChat(), null)
})
