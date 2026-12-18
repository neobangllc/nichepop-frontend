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
  /**
   * The connection's state, kept once on the backend for every server (rule 1): `unbound` no app,
   * `choose_chat` app saved and no group yet, `ok`, `problem` (health.reason says what), `unknown`
   * not checked yet (shown as ok). A backend from before it leaves it out: see feishuStatus.
   */
  status?: FeishuConnStatus
  health?: FeishuHealth
  /**
   * Whether the bot got an @ from the chosen group (task #62): the only proof the event is set up, since
   * Feishu does not let NichePop read the event settings. Absent on a backend from before it.
   */
  events?: FeishuEvents
  /**
   * The guide's screen, its three steps and how many are left, as of the last check (task #62): GET
   * answers them too, so the page opens on the right screen before checking again. Absent on an older backend.
   */
  stage?: FeishuStage
  steps?: FeishuStep[] | null
  remaining?: number
  /** Old: whether the server that answered holds a live connection. Kept by the backend, not read any more (status/health say it). */
  connected?: boolean
  connection_error?: string
  updated_at?: string
}

/** `awaiting_message`: no longer sent (owner 12-17: a chosen group is `ok`); an older backend's value reads as connected. */
export type FeishuConnStatus = 'unbound' | 'choose_chat' | 'awaiting_message' | 'ok' | 'problem' | 'unknown' | (string & {})

/**
 * `ok`: an @ came from the chosen group. `waiting`: not yet. `no_message`: no longer sent (batch 12-18
 * rule 5: no time limit); an older backend's reads as `waiting`.
 */
export interface FeishuEvents {
  status: 'ok' | 'waiting' | 'no_message' | (string & {})
  waiting_since?: string
  received_at?: string
}

/**
 * The last health check of the binding (backend docs/feishu.md): checked every 10 minutes, at once
 * when Feishu refuses a reply or a push, and on "check again". Events and callbacks cannot be checked,
 * so they are never a reason.
 */
export interface FeishuHealth {
  status: FeishuConnStatus
  /**
   * When status is problem: bad_credentials, secret_unreadable, app_disabled, not_published,
   * pending_approval, no_bot, missing_scopes (listed in missing_scopes), connection_failed,
   * bot_not_in_chat, chat_dissolved. Another one reads as a general problem.
   */
  reason?: string
  missing_scopes?: string[]
  /** Feishu's code or error: only in the diagnostics the reader can copy, never on the page. */
  detail?: string
  checked_at?: string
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

/**
 * Which screen of the guide the saved app is at (task #62): `prepare` the saved secret no longer works
 * (the form again), `steps` events / publish / group left to do in Feishu, `choose_chat` a group to pick,
 * `awaiting_message` (no longer sent; read as `connected`), `connected` a group is picked.
 */
export type FeishuStage = 'prepare' | 'steps' | 'choose_chat' | 'awaiting_message' | 'connected' | (string & {})

/** The three things done in Feishu after saving the app, in this order. */
export type FeishuStepId = 'events' | 'publish' | 'group'

/**
 * One of them as NichePop found it: `done` only when NichePop saw it done (the events only once an @
 * came from the chosen group), `todo` not done yet (normal, not red), `problem` something to fix
 * (one red sentence by `reason`).
 */
export interface FeishuStep {
  id: FeishuStepId | (string & {})
  status: 'done' | 'todo' | 'problem' | (string & {})
  reason?: string
  missing_scopes?: string[]
}

/** What saving the app and checking it again both answer. */
export interface FeishuSetupResult {
  binding: FeishuBinding
  /** The groups the bot is in; always a list, maybe empty. */
  chats: FeishuChat[]
  checks: FeishuCheck[]
  /** Nothing failed, is unknown or skipped: only the group is left to pick. */
  ready: boolean
  stage: FeishuStage
  /** events, publish, group, in this order. */
  steps: FeishuStep[]
  /** How many of the steps are not done: the "N steps left". */
  remaining: number
}

/** The events step an older backend called a problem for want of a message (`no_message`): still to do, not wrong (batch 12-18 rule 5). */
function waitingNotProblem(step: FeishuStep): FeishuStep {
  return step.id === 'events' && step.reason === 'no_message' ? { id: 'events', status: 'todo', reason: 'not_received' } : step
}

type SetupAnswer = { binding: FeishuBinding; chats?: FeishuChat[] | null; checks?: FeishuCheck[] | null; ready?: boolean; stage?: string | null; steps?: FeishuStep[] | null; remaining?: number | null }

const STEP_IDS: FeishuStepId[] = ['events', 'publish', 'group']

/**
 * The steps as a backend from before task #62 tells them, from its checks: the events are never done
 * from the checks alone (only an @ from the group proves them), whatever the publishing says.
 */
export function stepsFromChecks(checks: FeishuCheck[], binding: FeishuBinding): FeishuStep[] {
  const get = (id: string) => checks.find((c) => c.id === id)
  const passed = (c?: FeishuCheck) => c?.status === 'ok' || c?.status === 'warn'
  const received = binding.events?.status === 'ok' || (binding.state === 'active' && binding.status !== 'awaiting_message' && !binding.events)
  const events: FeishuStep = received
    ? { id: 'events', status: 'done' }
    : get('connection')?.status === 'fail' && passed(get('published'))
        ? { id: 'events', status: 'problem', reason: 'connection_failed' }
        : { id: 'events', status: 'todo', reason: 'not_received' }
  const published = get('published')
  const bot = get('bot')
  const scopes = get('scopes')
  let publish: FeishuStep
  if (published?.reason === 'app_disabled') publish = { id: 'publish', status: 'problem', reason: 'app_disabled' }
  else if (published?.status === 'fail') publish = { id: 'publish', status: 'todo', reason: published.reason === 'pending_approval' ? 'pending_approval' : 'not_published' }
  else if (bot?.status === 'fail') publish = { id: 'publish', status: 'problem', reason: 'no_bot' }
  else if (scopes?.status === 'fail' && scopes.reason === 'missing') publish = { id: 'publish', status: 'problem', reason: 'missing_scopes', missing_scopes: scopes.missing_scopes }
  else if (passed(published) && passed(bot) && passed(scopes)) publish = { id: 'publish', status: 'done' }
  else publish = { id: 'publish', status: 'todo', reason: published?.status === 'unknown' ? 'cannot_check' : 'not_published' }
  const chats = get('chats')
  const group: FeishuStep =
    chats?.status === 'ok'
      ? { id: 'group', status: 'done' }
      : chats?.status === 'fail' && chats.reason === 'missing'
        ? { id: 'group', status: 'problem', reason: 'missing_scopes', missing_scopes: chats.missing_scopes }
        : { id: 'group', status: 'todo', reason: chats?.status === 'fail' ? 'no_chats' : 'cannot_check' }
  return [events, publish, group]
}

/** The stage a backend from before task #62 implies. */
function stageOf(binding: FeishuBinding, checks: FeishuCheck[], ready: boolean): FeishuStage {
  if (!binding.bound) return 'prepare'
  if (checks.some((c) => c.id === 'credentials' && c.status === 'fail')) return 'prepare'
  // A group picked is connected (an older backend's awaiting_message too).
  if (binding.state === 'active') return 'connected'
  return ready ? 'choose_chat' : 'steps'
}

/** The guide's state a binding carries from its last check (GET /feishu/binding, task #62), or null on an older backend. */
export function bindingGuide(binding: FeishuBinding): Pick<FeishuSetupResult, 'stage' | 'steps' | 'remaining'> | null {
  if (!binding.bound || typeof binding.stage !== 'string' || !binding.stage) return null
  const { stage, steps, remaining } = toSetupResult({ binding, checks: [], ready: binding.stage === 'choose_chat', stage: binding.stage, steps: binding.steps, remaining: binding.remaining })
  return { stage, steps, remaining }
}

export function toSetupResult(data: SetupAnswer): FeishuSetupResult {
  const checks = Array.isArray(data.checks) ? data.checks.filter((c) => c && typeof c.id === 'string' && typeof c.status === 'string') : []
  // A backend from before the check (#193) answers neither: then the groups are shown as before.
  const ready = typeof data.ready === 'boolean' ? data.ready : data.checks == null
  const given = Array.isArray(data.steps) ? data.steps.filter((s) => s && typeof s.id === 'string' && typeof s.status === 'string') : []
  // Always the three steps in their order; one the answer leaves out is told from the checks.
  const fallback = stepsFromChecks(checks, data.binding)
  // No message from the group is never a problem (batch 12-18 rule 5): an older backend's `no_message` reads as waiting.
  const steps = STEP_IDS.map((id, i) => given.find((s) => s.id === id) ?? fallback[i]).map(waitingNotProblem)
  return {
    binding: data.binding,
    chats: Array.isArray(data.chats) ? data.chats : [],
    checks,
    ready,
    stage: typeof data.stage === 'string' && data.stage ? data.stage : stageOf(data.binding, checks, ready),
    steps,
    remaining: typeof data.remaining === 'number' ? data.remaining : steps.filter((s) => s.status !== 'done').length,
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
const DEMO_UNBOUND: FeishuBinding = { bound: false, status: 'unbound', health: { status: 'unbound' } }
let demoBinding: FeishuBinding = DEMO_UNBOUND
let demoStage: FeishuDemoStage = 'ready'
const later = <T,>(value: () => T, ms = 500) => new Promise<T>((resolve, reject) => setTimeout(() => { try { resolve(value()) } catch (error) { reject(error) } }, ms))
const refuse = (code: FeishuErrorCode, status = 400, data: Record<string, unknown> = {}): never => {
  throw new ApiError(code, status, status, { code, ...data })
}
const demoAnswer = (): FeishuSetupResult => {
  const example = FEISHU_DEMO_EXAMPLES[demoStage]
  return toSetupResult({ binding: demoBinding, chats: example.chats, checks: example.checks, ready: example.ready })
}
// In the demo, the @ from the group "arrives" a few seconds after the group is picked.
const DEMO_AT_AFTER_MS = 8000
const demoNow = (): FeishuBinding => {
  const since = demoBinding.events?.waiting_since
  if (demoBinding.events?.status === 'waiting' && since && Date.now() - Date.parse(since) > DEMO_AT_AFTER_MS) {
    const at = new Date().toISOString()
    demoBinding = { ...demoBinding, events: { status: 'ok', waiting_since: since, received_at: at } }
  }
  return demoBinding
}

/** GET /feishu/binding: `{bound: false}` before an app is saved. */
export function getFeishuBinding(): Promise<FeishuBinding> {
  return demoOr(
    demoNow,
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
      demoBinding = { bound: true, app_id: appId, state: 'pending', status: 'choose_chat', health: { status: 'choose_chat', checked_at: new Date().toISOString() }, connected: FEISHU_DEMO_EXAMPLES[scenario].connected, connection_error: FEISHU_DEMO_EXAMPLES[scenario].connectionError ?? '', updated_at: new Date().toISOString() }
      return demoAnswer()
    }, 1200)
  }
  return apiClient.put<SetupAnswer>('/feishu/binding', { app_id: appId, app_secret: appSecret }).then(toSetupResult)
}

/**
 * POST /feishu/binding/check: checks the saved app again, without the secret, after the reader did a
 * step in Feishu, or at any time once a group is chosen (it then also checks the bot is still in the
 * group). Answers like saveFeishuApp, the binding with its new status/health; NOT_BOUND when there is no
 * app, SECRET_UNREADABLE (400) when the saved secret can no longer be read. Can take up to about 20 seconds.
 */
export function recheckFeishu(): Promise<FeishuSetupResult> {
  if (DEMO_MODE) {
    return later(() => {
      if (!demoBinding.bound) refuse('NOT_BOUND', 404)
      if (demoBinding.state === 'active') {
        const binding = demoNow()
        if (binding.status !== 'awaiting_message') demoBinding = { ...binding, status: 'ok', health: { status: 'ok', checked_at: new Date().toISOString() } }
        return toSetupResult({ binding: demoBinding, chats: FEISHU_DEMO_EXAMPLES.ready.chats, checks: FEISHU_DEMO_EXAMPLES.ready.checks, ready: true })
      }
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

/**
 * PUT /feishu/binding/chat: binds the group, sends it a welcome card, and checks the connection at once.
 * Picked without a problem it is connected (owner 12-17): `status: ok`, `stage: connected`, `remaining: 0`;
 * `events` says whether an @ came from the group yet (`waiting` until one does). An older backend answered
 * `awaiting_message`, read as connected.
 */
export function chooseFeishuChat(chatId: string): Promise<FeishuBinding> {
  if (DEMO_MODE) {
    return later(() => {
      const chat = FEISHU_DEMO_EXAMPLES.ready.chats.find((c) => c.chat_id === chatId) ?? refuse('CHAT_NOT_FOUND')
      // Picked: connected, the group gets the welcome card, and the page waits for an @ from it (the 群里提问 line).
      const now = new Date().toISOString()
      demoBinding = { ...demoBinding, state: 'active', status: 'ok', stage: 'connected', remaining: 0, health: { status: 'ok', checked_at: now }, events: { status: 'waiting', waiting_since: now }, chat_id: chat.chat_id, chat_name: chat.name, updated_at: now }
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
      demoBinding = DEMO_UNBOUND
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

/**
 * PUT /push/settings `{ subscribed: { daily_report: on } }`: monitor emails are sent again (true) or
 * no longer (false, task #55 item 11). Sign-in codes are not part of it.
 */
export function setEmailSubscribed(on: boolean): Promise<EmailSubscription> {
  if (DEMO_MODE) {
    return later(() => {
      demoSubscribed = on
      if (on) demoChannelFixed('email', 'UNSUBSCRIBED')
      return demoSubscription()
    }, 300)
  }
  return apiClient.put<PushSettings>('/push/settings', { subscribed: { [MONITOR_EMAIL_CATEGORY]: on } }).then(readSubscription)
}

