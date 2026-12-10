/**
 * Push channels: where reports and what monitors find are sent. One place for the account, used by
 * both. Email goes to the account's address. Feishu follows backend docs/feishu.md (#25): the
 * reader creates an app in their own Feishu, gives its App ID and Secret, then picks a group the
 * bot is in. One account binds one app and one group.
 */

import { ApiError } from '../api'
import { DEMO_MODE, demoOr } from '../demo'
import { apiClient, errorCode } from './client'
import { demoChannelFixed } from './report-monitors'
import { DEMO_NEXT, FEISHU_DEMO_EXAMPLES, FEISHU_DEMO_GUIDE, demoScenario, type FeishuDemoStage } from '../data/feishu-setup'

export interface FeishuBinding {
  bound: boolean
  app_id?: string
  /** `pending`: the app is saved, no group picked yet. `active`: a group is picked. */
  state?: 'pending' | 'active' | (string & {})
  chat_id?: string
  chat_name?: string
  /** Whether NichePop holds a live connection to the app. */
  connected?: boolean
  connection_error?: string
  updated_at?: string
}

export interface FeishuChat {
  chat_id: string
  name: string
}

/**
 * Whether `chat` is the bound group, as Feishu names it now. Matched by its ID; the name only tells
 * whether it was renamed since it was picked (then it can be picked again to save the new name).
 * The backend leaves out an empty chat_name, while the group list gives "" (#60 follow-up).
 */
export function isBoundChat(binding: Pick<FeishuBinding, 'chat_id' | 'chat_name'>, chat: FeishuChat): boolean {
  return Boolean(binding.chat_id) && binding.chat_id === chat.chat_id && (binding.chat_name ?? '') === (chat.name ?? '')
}

/**
 * The codes of a refusal (backend docs/feishu.md): BAD_CREDENTIALS (with `data.checks`), APP_TAKEN,
 * CHAT_NOT_FOUND, NOT_BOUND, INVALID, SECRET_UNREADABLE (the key that seals secrets changed: enter
 * the secret again), FEISHU_ERROR (Feishu refused, 502, with `feishu_code` and maybe `reason`),
 * FEISHU_UNAVAILABLE (Feishu could not be reached, 502).
 */
export const FEISHU_ERROR_CODES = ['BAD_CREDENTIALS', 'APP_TAKEN', 'CHAT_NOT_FOUND', 'NOT_BOUND', 'INVALID', 'SECRET_UNREADABLE', 'FEISHU_ERROR', 'FEISHU_UNAVAILABLE'] as const
export type FeishuErrorCode = (typeof FEISHU_ERROR_CODES)[number]

export function feishuErrorCode(error: unknown): FeishuErrorCode | null {
  const code = errorCode(error)
  return (FEISHU_ERROR_CODES as readonly string[]).includes(code) ? (code as FeishuErrorCode) : null
}

/** FEISHU_ERROR's `reason`: the setup step Feishu's code points at (not_published, app_disabled, not_enabled, missing), or "". */
export function feishuErrorReason(error: unknown): string {
  return error instanceof ApiError ? error.reason : ''
}

/** FEISHU_ERROR's `feishu_code`, or 0. */
export function feishuErrorFeishuCode(error: unknown): number {
  const code = error instanceof ApiError ? (error.data as { feishu_code?: unknown } | null | undefined)?.feishu_code : undefined
  return typeof code === 'number' ? code : 0
}

// ---- The setup check (backend #193, docs/feishu.md「接入检查」) ----
// Every field name of the check lives here: if the backend renames one, only this block changes.

/** The checks, in the order of the setup steps. A later backend may add others: they are shown by status. */
export type FeishuCheckId = 'credentials' | 'bot' | 'scopes' | 'published' | 'connection' | 'events' | 'callbacks' | 'chats' | (string & {})
/**
 * ok: done. fail: not done, `reason` says what is missing. warn: works, a little worse. unknown: could
 * not be told (Feishu answered something else, or could not be reached). skipped: an earlier step has to
 * be done first. manual: Feishu does not let it be checked, the reader makes sure.
 */
export type FeishuCheckStatus = 'ok' | 'fail' | 'warn' | 'unknown' | 'skipped' | 'manual' | (string & {})

export interface FeishuCheck {
  id: FeishuCheckId
  status: FeishuCheckStatus
  reason?: string
  /** Scopes to add or to publish (scopes, chats). */
  missing_scopes?: string[]
  /** Feishu's own error code, when Feishu answered one. */
  feishu_code?: number
}

/** What saving the app and checking it again both answer. */
export interface FeishuSetupResult {
  binding: FeishuBinding
  /** The groups the bot is in; always a list, maybe empty. */
  chats: FeishuChat[]
  checks: FeishuCheck[]
  /** Nothing failed, is unknown or skipped: only the group is left to pick. */
  ready: boolean
}

type SetupAnswer = { binding: FeishuBinding; chats?: FeishuChat[] | null; checks?: FeishuCheck[] | null; ready?: boolean }

export function toSetupResult(data: SetupAnswer): FeishuSetupResult {
  const checks = Array.isArray(data.checks) ? data.checks.filter((c) => c && typeof c.id === 'string' && typeof c.status === 'string') : []
  return {
    binding: data.binding,
    chats: Array.isArray(data.chats) ? data.chats : [],
    checks,
    // A backend from before the check (#193) answers neither: then the groups are shown as before.
    ready: typeof data.ready === 'boolean' ? data.ready : data.checks == null,
  }
}

/** BAD_CREDENTIALS carries the credentials check in `data.checks`; [] for any other error. */
export function refusedChecks(error: unknown): FeishuCheck[] {
  if (!(error instanceof ApiError)) return []
  const checks = (error.data as { checks?: unknown } | null | undefined)?.checks
  return Array.isArray(checks) ? (checks as FeishuCheck[]).filter((c) => c && typeof c.id === 'string' && typeof c.status === 'string') : []
}

/** The guide's content (GET /feishu/setup): the same for every account. */
export interface FeishuSetupGuide {
  /** The JSON text to paste in 权限管理 → 批量导入/导出权限, as is. */
  scopes_import: string
  permissions: { scope: string; name: string; optional: boolean; why: string }[]
  events: { key: string; name: string; why: string }[]
  callbacks: { key: string; name: string; why: string }[]
}

function toGuide(data: Partial<FeishuSetupGuide> | null | undefined): FeishuSetupGuide {
  return {
    scopes_import: typeof data?.scopes_import === 'string' ? data.scopes_import : '',
    permissions: Array.isArray(data?.permissions) ? data.permissions : [],
    events: Array.isArray(data?.events) ? data.events : [],
    callbacks: Array.isArray(data?.callbacks) ? data.callbacks : [],
  }
}

// Demo builds keep the binding in memory, and pick what Feishu answers from the App ID (lib/data/feishu-setup.ts).
let demoBinding: FeishuBinding = { bound: false }
let demoStage: FeishuDemoStage = 'ready'
const later = <T,>(value: () => T, ms = 500) => new Promise<T>((resolve, reject) => setTimeout(() => { try { resolve(value()) } catch (error) { reject(error) } }, ms))
const refuse = (code: FeishuErrorCode, status = 400, data: Record<string, unknown> = {}): never => {
  throw new ApiError(code, status, status, { code, ...data })
}
const demoAnswer = (): FeishuSetupResult => {
  const example = FEISHU_DEMO_EXAMPLES[demoStage]
  return { binding: demoBinding, chats: example.chats, checks: example.checks, ready: example.ready }
}

/** GET /feishu/binding: `{bound: false}` before an app is saved. */
export function getFeishuBinding(): Promise<FeishuBinding> {
  return demoOr(
    () => demoBinding,
    () => apiClient.get<FeishuBinding>('/feishu/binding'),
  )
}

/**
 * PUT /feishu/binding: checks the app with Feishu, step by step, and saves it; answers the binding,
 * each step's check and the groups the bot is in, all at once (no second request for the groups).
 * Wrong credentials: BAD_CREDENTIALS, nothing saved, the check in refusedChecks(error).
 * Can take up to about 20 seconds.
 */
export function saveFeishuApp(appId: string, appSecret: string): Promise<FeishuSetupResult> {
  if (DEMO_MODE) {
    return later(() => {
      const scenario = demoScenario(appId, appSecret)
      if (scenario === 'bad_credentials') return refuse('BAD_CREDENTIALS', 400, { checks: FEISHU_DEMO_EXAMPLES.bad_credentials.checks })
      if (scenario === 'unavailable') return refuse('FEISHU_UNAVAILABLE', 502)
      demoStage = scenario
      demoBinding = { bound: true, app_id: appId, state: 'pending', connected: FEISHU_DEMO_EXAMPLES[scenario].connected, connection_error: FEISHU_DEMO_EXAMPLES[scenario].connectionError ?? '', updated_at: new Date().toISOString() }
      return demoAnswer()
    }, 1200)
  }
  return apiClient.put<SetupAnswer>('/feishu/binding', { app_id: appId, app_secret: appSecret }).then(toSetupResult)
}

/**
 * POST /feishu/binding/check: checks the saved app again, without the secret, after the reader did a
 * step in Feishu. Answers like saveFeishuApp; NOT_BOUND when there is no app. Can take up to about 20 seconds.
 */
export function recheckFeishu(): Promise<FeishuSetupResult> {
  if (DEMO_MODE) {
    return later(() => {
      if (!demoBinding.bound) refuse('NOT_BOUND', 404)
      // The demo walks on as if the reader did the missing step.
      demoStage = DEMO_NEXT[demoStage] ?? demoStage
      demoBinding = { ...demoBinding, connected: FEISHU_DEMO_EXAMPLES[demoStage].connected, connection_error: FEISHU_DEMO_EXAMPLES[demoStage].connectionError ?? '' }
      return demoAnswer()
    }, 1200)
  }
  return apiClient.post<SetupAnswer>('/feishu/binding/check').then(toSetupResult, async (error: unknown) => {
    // A backend from before the check (#193) has no such route (a 404 without NichePop's code): list the groups as before.
    if (error instanceof ApiError && error.status === 404 && !errorCode(error)) {
      const [binding, chats] = await Promise.all([getFeishuBinding(), listFeishuChats()])
      return toSetupResult({ binding, chats })
    }
    throw error
  })
}

let guideRequest: Promise<FeishuSetupGuide> | null = null

/** GET /feishu/setup: the permissions to import, the events and callbacks. Asked once per page load. */
export function getFeishuSetupGuide(): Promise<FeishuSetupGuide> {
  if (DEMO_MODE) return Promise.resolve(FEISHU_DEMO_GUIDE)
  guideRequest ??= apiClient.get<Partial<FeishuSetupGuide>>('/feishu/setup').then(toGuide)
  // A failed read is asked again next time.
  guideRequest.catch(() => {
    guideRequest = null
  })
  return guideRequest
}

/** GET /feishu/chats: the groups the bot is in. */
export function listFeishuChats(): Promise<FeishuChat[]> {
  return demoOr(
    () => (demoBinding.bound ? FEISHU_DEMO_EXAMPLES.ready.chats : []),
    async () => (await apiClient.get<{ chats: FeishuChat[] | null }>('/feishu/chats')).chats ?? [],
  )
}

/** PUT /feishu/binding/chat: binds the group and sends it a welcome card. */
export function chooseFeishuChat(chatId: string): Promise<FeishuBinding> {
  if (DEMO_MODE) {
    return later(() => {
      const chat = FEISHU_DEMO_EXAMPLES.ready.chats.find((c) => c.chat_id === chatId) ?? refuse('CHAT_NOT_FOUND')
      demoBinding = { ...demoBinding, state: 'active', chat_id: chat.chat_id, chat_name: chat.name, updated_at: new Date().toISOString() }
      return demoBinding
    })
  }
  return apiClient.put<FeishuBinding | { binding: FeishuBinding }>('/feishu/binding/chat', { chat_id: chatId }).then((data) => ('binding' in data ? data.binding : data))
}

/** POST /feishu/binding/test: a test card to the bound group. */
export function testFeishu(): Promise<void> {
  if (DEMO_MODE) return later(() => undefined)
  return apiClient.post('/feishu/binding/test').then(() => undefined)
}

/** DELETE /feishu/binding */
export function unbindFeishu(): Promise<void> {
  if (DEMO_MODE) {
    return later(() => {
      demoBinding = { bound: false }
    }, 200)
  }
  return apiClient.delete('/feishu/binding').then(() => undefined)
}

/* ---------- Email (rule 12) ---------- */

/** The push category monitor emails go out under; unsubscribing from a monitor email turns it off. */
export const MONITOR_EMAIL_CATEGORY = 'daily_report'

/** Monitor emails: the address they go to, and whether the reader unsubscribed from them. */
export interface EmailSubscription {
  email: string
  subscribed: boolean
}

type PushSettings = { email?: string; subscribed?: Record<string, boolean> | null }

/** A category the backend does not list is received: only `false` is an unsubscribe. */
const readSubscription = (data: PushSettings): EmailSubscription => ({ email: data.email ?? '', subscribed: data.subscribed?.[MONITOR_EMAIL_CATEGORY] !== false })

// The demo reader has unsubscribed, so the page shows how to subscribe again.
let demoSubscribed = false
const demoSubscription = (): EmailSubscription => ({ email: 'you@example.com', subscribed: demoSubscribed })

/** GET /push/settings: whether monitor emails reach the reader (`subscribed.daily_report`). */
export function getEmailSubscription(): Promise<EmailSubscription> {
  if (DEMO_MODE) return later(demoSubscription, 200)
  return apiClient.get<PushSettings>('/push/settings').then(readSubscription)
}

/** PUT /push/settings `{ subscribed: { daily_report: true } }`: monitor emails are sent again. */
export function resubscribeEmail(): Promise<EmailSubscription> {
  if (DEMO_MODE) {
    return later(() => {
      demoSubscribed = true
      demoChannelFixed('email', 'UNSUBSCRIBED')
      return demoSubscription()
    }, 300)
  }
  return apiClient.put<PushSettings>('/push/settings', { subscribed: { [MONITOR_EMAIL_CATEGORY]: true } }).then(readSubscription)
}
