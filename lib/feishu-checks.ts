import { scrubDiagnostics } from './diagnostics'
/**
 * What each setup check (backend #193, lib/api/channels.ts) tells the reader: a sentence by its id,
 * status and reason, the guide step it belongs to, and whether to go to the Feishu developer console.
 * The words are in lib/i18n/channels.ts (`feishu.checks`); this only picks and fills them, so a check
 * the page does not know yet (a new reason, a new id) still gets a sentence by its status, never an error.
 *
 * Feishu's own words and codes (binding.connection_error, feishu_code) are never part of a sentence
 * (backend #190): every case has its own words and what to do. They are only in the diagnostics the
 * reader can copy for support (feishuDiagnostics).
 */

import { ApiError } from './api'
import { feishuErrorCode, feishuErrorReason, type FeishuBinding, type FeishuCheck, type FeishuHealth, type FeishuSetupResult, type FeishuStep } from './api/channels'

/**
 * The guide's steps (components/channels/channels-page.tsx, task #62), as keys: the app, the permissions
 * and the credentials are done before saving (screen 1); the events, publishing and adding the bot to a
 * group after it (screen 2), since Feishu only saves the persistent-connection settings while NichePop is
 * connected. One version published once the events are in carries everything. A check or a problem
 * points at one of them by key ("see the step …"), never by a number.
 */
export const FEISHU_STEP = { app: 'app', scopes: 'scopes', credentials: 'credentials', events: 'events', publish: 'publish', group: 'group' } as const
export type FeishuGuideStep = (typeof FEISHU_STEP)[keyof typeof FEISHU_STEP]

export interface FeishuCheckWords {
  /** What each check is about, by id. */
  titles: Record<string, string>
  /** The short state next to the icon, by status. */
  statuses: Record<string, string>
  /** Sentences by `id:status:reason`, then `id:status`; may hold {scopes} and {count}. */
  texts: Record<string, string>
  /** By status, for a check without a sentence of its own. */
  fallback: Record<string, string>
  /** For a check id the page does not know. */
  otherTitle: string
}

export interface CheckView {
  id: string
  status: string
  title: string
  label: string
  text: string
  /** The guide step to do or redo, if any. */
  step: FeishuGuideStep | null
  /** The fix is in the Feishu developer console. */
  console: boolean
}

const STEP_OF: Record<string, FeishuGuideStep> = {
  credentials: FEISHU_STEP.credentials,
  bot: FEISHU_STEP.app,
  scopes: FEISHU_STEP.scopes,
  published: FEISHU_STEP.publish,
  connection: FEISHU_STEP.publish,
  events: FEISHU_STEP.events,
  callbacks: FEISHU_STEP.events,
  chats: FEISHU_STEP.group,
}

const KNOWN_STATUSES = ['ok', 'fail', 'warn', 'unknown', 'skipped', 'manual']

/**
 * What a sentence depends on beyond its own check. `ready: false` with the groups listed: they cannot be
 * picked yet, so the groups' sentence does not say "pick one below". `publishedOk`: a version is out, so a
 * failed connection is not put down to publishing.
 */
export interface CheckContext {
  chatCount: number
  ready?: boolean
  publishedOk?: boolean
}

/** The context of every check of one answer. */
export function checkContext(checks: FeishuCheck[], ready: boolean, chatCount: number): CheckContext {
  const published = checks.find((c) => c.id === 'published')
  return { chatCount, ready, publishedOk: published?.status === 'ok' || published?.status === 'warn' }
}

/** The sentence's key, when its context changes it (see CheckContext). */
function contextKey(check: FeishuCheck, status: string, context: CheckContext): string {
  if (check.id === 'chats' && status === 'ok' && context.ready === false) return 'chats:ok:not_ready'
  if (check.id === 'connection' && status === 'fail' && context.publishedOk) return 'connection:fail:published'
  return ''
}

export function describeCheck(check: FeishuCheck, words: FeishuCheckWords, context: CheckContext): CheckView {
  const status = KNOWN_STATUSES.includes(check.status) ? check.status : 'unknown'
  const reason = check.reason ?? ''
  const special = contextKey(check, status, context)
  const template = (special && words.texts[special]) || (reason && words.texts[`${check.id}:${status}:${reason}`]) || words.texts[`${check.id}:${status}`] || words.fallback[status] || words.fallback.unknown
  const text = template
    .replaceAll('{scopes}', (check.missing_scopes ?? []).join(', ') || '—')
    .replaceAll('{count}', String(context.chatCount))
  // A missing permission found by listing the groups is fixed where the permissions are.
  const step = check.id === 'chats' && reason === 'missing' ? FEISHU_STEP.scopes : STEP_OF[check.id] ?? null
  // Approving a version and enabling the app are done by the admin in the Admin Console, not on the Open Platform.
  const adminFix = check.id === 'published' && (reason === 'pending_approval' || reason === 'app_disabled')
  const fixInConsole = (status === 'fail' || status === 'warn' || status === 'manual') && !adminFix && check.id !== 'chats' && check.id !== 'connection' && check.id !== 'credentials'
  // What cannot be checked automatically is the reader's to confirm, whatever its status.
  const shownStatus = status === 'unknown' && reason === 'cannot_check' ? 'manual' : status
  return {
    id: check.id,
    status: shownStatus,
    title: words.titles[check.id] ?? words.otherTitle,
    label: words.statuses[shownStatus] ?? shownStatus,
    text,
    // A connection that failed after publishing is not about step 3: check again, or copy the diagnostics.
    step: status === 'ok' || status === 'skipped' || special === 'connection:fail:published' ? null : step,
    console: fixInConsole || shownStatus === 'manual' || (check.id === 'chats' && reason === 'missing') || (check.id === 'credentials' && status === 'fail'),
  }
}

export type FeishuTone = 'on' | 'half' | 'off' | 'bad'

export interface FeishuStatusView {
  tone: FeishuTone
  label: 'connected' | 'unfinished' | 'notConnected' | 'problem'
  /** Steps left, when known: "setup not finished · N steps left". */
  left?: number
}

/**
 * The connection's state at a glance, the same in the panel's label and the tab's dot, as the backend
 * keeps it (`status`): not connected, setup not finished (with the steps left when the last check is
 * known), connected, or a problem. A group picked without an @ from it yet is one step short: the @ is
 * what proves the event is set up (task #62). `unknown` (not checked yet) reads as connected. A backend
 * without `status` is read from `bound` and `state`.
 *
 * The steps left: on screen 2 the backend's `remaining` (events, publishing, the group); with only the
 * group to pick, picking it and the @ (2, not "one step left: pick a group": the @ is still to come); waiting for the @, 1.
 * Unfinished while no group is picked, even when the backend's status says `problem` (not published yet).
 */
export function feishuStatus(binding: Pick<FeishuBinding, 'bound' | 'state' | 'status' | 'stage' | 'remaining'> | null | undefined, setup?: Pick<FeishuSetupResult, 'stage' | 'remaining'> | null): FeishuStatusView {
  if (!binding?.bound || binding.status === 'unbound') return { tone: 'off', label: 'notConnected' }
  // Without a check on this page, the binding's own (its last check, task #62).
  if (!setup && binding.stage && typeof binding.remaining === 'number') setup = { stage: binding.stage, remaining: binding.remaining }
  // A group is picked: a problem shows as one, also while waiting for the @ (the screen still asks for the @).
  if (binding.state === 'active' && binding.status === 'problem') return { tone: 'bad', label: 'problem' }
  if (awaitingMessage(binding)) return { tone: 'half', label: 'unfinished', left: 1 }
  if (binding.state === 'active') return { tone: 'on', label: 'connected' }
  if (setup?.stage === 'choose_chat') return { tone: 'half', label: 'unfinished', left: 2 }
  if (setup?.stage === 'steps' && setup.remaining > 0) return { tone: 'half', label: 'unfinished', left: setup.remaining }
  return { tone: 'half', label: 'unfinished' }
}

/**
 * Waiting for an @ from the chosen group (task #62): the page asks the binding again every few seconds.
 * The screen follows `stage`: a group picked, no @ yet and a problem on top (`status: problem`, `stage:
 * awaiting_message`) is still this screen, with the problem under its step. A backend without `stage`: by status.
 */
export const awaitingMessage = (binding: Pick<FeishuBinding, 'bound' | 'status' | 'state' | 'stage'> | null | undefined) =>
  Boolean(binding?.bound && (binding.status === 'awaiting_message' || (binding.state === 'active' && binding.stage === 'awaiting_message')))

/** Which step a health problem belongs to, while waiting for the @ (a backend that gives no `steps`). */
const HEALTH_STEP_OF: Record<string, 'events' | 'publish' | 'group'> = {
  connection_failed: 'events',
  not_published: 'publish',
  pending_approval: 'publish',
  app_disabled: 'publish',
  no_bot: 'publish',
  missing_scopes: 'publish',
  bot_not_in_chat: 'group',
  chat_dissolved: 'group',
}

/**
 * The steps to show with a red sentence on the waiting-for-@ screen: the events when no @ came in time,
 * and any step the backend found broken meanwhile (its `steps`, or else the health's reason). The secret
 * (bad_credentials, secret_unreadable) is not a step: the form comes back instead.
 */
export function awaitingProblems(binding: Pick<FeishuBinding, 'status' | 'health' | 'events'>, steps: FeishuStep[] | null | undefined): FeishuStep[] {
  const out: FeishuStep[] = []
  const given = (steps ?? []).filter((st) => st.status === 'problem')
  if (binding.events?.status === 'no_message') out.push({ id: 'events', status: 'problem', reason: 'no_message' })
  for (const st of given) if (!out.some((o) => o.id === st.id)) out.push(st)
  const reason = binding.health?.reason ?? ''
  const at = HEALTH_STEP_OF[reason]
  if (binding.status === 'problem' && at && !out.some((o) => o.id === at)) out.push({ id: at, status: 'problem', reason, missing_scopes: binding.health?.missing_scopes })
  const order = ['events', 'publish', 'group']
  return out.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id))
}

/**
 * Why the form is back before a group is picked (task #62): the saved secret stopped working, said in the
 * same words as a refused save. '' when it is not about the secret.
 */
export function prepareReason(binding: Pick<FeishuBinding, 'stage' | 'health'>, checks: FeishuCheck[] | null | undefined): 'bad_credentials' | 'secret_unreadable' | '' {
  if (binding.health?.reason === 'secret_unreadable') return 'secret_unreadable'
  if (checks?.some((c) => c.id === 'credentials' && c.status === 'fail')) return 'bad_credentials'
  if (binding.health?.reason === 'bad_credentials' || binding.stage === 'prepare') return 'bad_credentials'
  return ''
}

/** "Try it now" and the test card only help while the connection works (task #62). */
export const canTryIt = (binding: Pick<FeishuBinding, 'status'>) => binding.status !== 'problem'

/** The three steps in "show the steps again" of a chosen group: all done while it works, else as last checked. */
export function reviewSteps(binding: Pick<FeishuBinding, 'status'>, steps: FeishuStep[] | null | undefined): FeishuStep[] {
  const ids = ['events', 'publish', 'group'] as const
  if (binding.status !== 'problem') return ids.map((id) => ({ id, status: 'done' }))
  return ids.map((id) => steps?.find((st) => st.id === id) ?? { id, status: 'todo' })
}

/** What one step of screen 2 says under its title: nothing, a muted note (todo), or one red sentence (problem). */
export interface StepNote {
  tone: 'none' | 'muted' | 'problem'
  text: string
  /** The fix is on the app's permissions page. */
  permissions: boolean
}

/**
 * The sentence under a step, by `id:reason`: a problem always has one (a reason the page does not know gets
 * the general one); a step to do only has one when its reason tells the reader something (waiting for the
 * admin), never for the normal "not done yet".
 */
export function stepNote(step: FeishuStep, words: { problems: Record<string, string>; notes: Record<string, string>; problemOther: string }): StepNote {
  const key = `${step.id}:${step.reason ?? ''}`
  const fill = (text: string) => text.replaceAll('{scopes}', (step.missing_scopes ?? []).join(', ') || '—')
  const permissions = step.reason === 'missing_scopes'
  if (step.status === 'problem') return { tone: 'problem', text: fill(words.problems[key] ?? words.problemOther), permissions }
  if (step.status !== 'done' && words.notes[key]) return { tone: 'muted', text: fill(words.notes[key]), permissions: false }
  return { tone: 'none', text: '', permissions: false }
}

/** "Check again" found the saved App Secret unreadable (400 SECRET_UNREADABLE): it has to be entered again. */
export const needsSecretAgain = (error: unknown) => feishuErrorCode(error) === 'SECRET_UNREADABLE'

/** A group is chosen and the backend's last check found it broken: the page and the monitors say "Feishu is not connected". */
export function feishuBroken(binding: Pick<FeishuBinding, 'bound' | 'state' | 'status'> | null | undefined): boolean {
  return Boolean(binding?.bound && binding.state === 'active' && binding.status === 'problem')
}

/** What a health problem means for the reader: the sentence's key, the guide step to redo, and whether the App Secret has to be entered again. */
export interface HealthView {
  reason: string
  /** The sentence in `health` words; `{scopes}` filled in. */
  text: string
  step: FeishuGuideStep | null
  /** The fix is in the Feishu developer console. */
  console: boolean
  /** The secret no longer works or can no longer be read: the form comes back, with the App ID filled in. */
  reenter: boolean
}

const HEALTH_STEP: Record<string, FeishuGuideStep> = {
  bad_credentials: FEISHU_STEP.credentials,
  secret_unreadable: FEISHU_STEP.credentials,
  not_published: FEISHU_STEP.publish,
  no_bot: FEISHU_STEP.app,
  missing_scopes: FEISHU_STEP.scopes,
  bot_not_in_chat: FEISHU_STEP.group,
}

/** The reasons whose fix is on the Open Platform (not the admin console, not this page). */
const HEALTH_CONSOLE = new Set(['not_published', 'no_bot', 'missing_scopes'])

/** A problem as the page tells it; a reason it does not know yet gets the general sentence, never an error. */
export function describeHealth(health: Pick<FeishuHealth, 'reason' | 'missing_scopes'> | null | undefined, words: Record<string, string>): HealthView {
  const reason = health?.reason ?? ''
  const known = Boolean(reason && words[reason])
  const text = (known ? words[reason] : words.other).replaceAll('{scopes}', (health?.missing_scopes ?? []).join(', ') || '—')
  return {
    reason: known ? reason : 'other',
    text,
    step: known ? HEALTH_STEP[reason] ?? null : null,
    console: known && HEALTH_CONSOLE.has(reason),
    reenter: reason === 'bad_credentials' || reason === 'secret_unreadable',
  }
}

const SECTIONS = { auth: 'auth', baseinfo: 'baseinfo' } as const

/**
 * A page of the app in the Feishu developer console, for the steps once the App ID is known. Only the
 * pages whose address is confirmed are linked (PR notes): 权限管理 `/app/<id>/auth` (Feishu's own API
 * error responses link it) and 凭证与基础信息 `/app/<id>/baseinfo`. The others (events, versions)
 * open the console's app list, and the step says where to click.
 */
export function feishuConsoleUrl(appId: string | undefined, page?: keyof typeof SECTIONS): string {
  const id = (appId ?? '').trim()
  if (!page || !/^cli_[A-Za-z0-9]+$/.test(id)) return 'https://open.feishu.cn/app'
  return `https://open.feishu.cn/app/${id}/${SECTIONS[page]}`
}

/**
 * The checks as the page shows them. While the bot cannot be told (`bot` unknown), whatever listing the
 * groups answered is a consequence of it, not a step of its own: the groups wait for the earlier steps
 * ("skipped / needs_bot") instead of adding a second hint. The diagnostics keep the backend's answer.
 */
export function presentChecks(checks: FeishuCheck[]): FeishuCheck[] {
  const botUnknown = checks.some((c) => c.id === 'bot' && c.status === 'unknown')
  if (!botUnknown) return checks
  return checks.map((c) => (c.id === 'chats' && c.status !== 'ok' && c.status !== 'skipped' ? { id: 'chats', status: 'skipped', reason: 'needs_bot' } : c))
}

/**
 * What the page knows about the last check, as plain text the reader can copy for support: Feishu's own
 * codes and connection error, which the page itself does not show. No secret is in it (the backend never returns one).
 */
export function feishuDiagnostics(input: { appId?: string; connected?: boolean; connectionError?: string; status?: string; health?: FeishuHealth; checks: FeishuCheck[]; at?: Date }): string {
  const lines = [`NichePop Feishu setup check · ${(input.at ?? new Date()).toISOString()}`, `app_id: ${input.appId || '-'}`, `status: ${input.status || '-'}`, `connected: ${input.connected ?? '-'}`]
  const h = input.health
  if (h) {
    const parts = [`health: ${h.status || '-'}`]
    if (h.reason) parts.push(`reason=${h.reason}`)
    if (h.missing_scopes?.length) parts.push(`missing=${h.missing_scopes.join(',')}`)
    if (h.checked_at) parts.push(`checked_at=${h.checked_at}`)
    lines.push(parts.join(' '))
    // Feishu's code or error: copied for support, never shown on the page; any URL query or token in it stays out.
    if (h.detail) lines.push(`health_detail: ${scrubDiagnostics(h.detail)}`)
  }
  // The connection error is Feishu's text: any URL query or token in it stays out of what is copied.
  if (input.connectionError) lines.push(`connection_error: ${scrubDiagnostics(input.connectionError)}`)
  for (const c of input.checks) {
    const parts = [`${c.id}: ${c.status}`]
    if (c.reason) parts.push(`reason=${c.reason}`)
    if (c.feishu_code) parts.push(`feishu_code=${c.feishu_code}`)
    if (c.missing_scopes?.length) parts.push(`missing=${c.missing_scopes.join(',')}`)
    lines.push(parts.join(' '))
  }
  return lines.join('\n')
}

/**
 * The sentence for a failed Feishu request, by its code and, for FEISHU_ERROR, the step its reason points
 * at. `when` is what the reader did: after a failed save they save again, after a failed check they check
 * again. null: not a Feishu answer (offline, signed out…), shown by the page's general error notice.
 */
export function feishuErrorMessage(error: unknown, words: { errors: Record<string, string>; errorReasons: Record<string, string> }, when: 'save' | 'check' | 'other'): string | null {
  const unavailable = when === 'save' ? words.errors.FEISHU_UNAVAILABLE : when === 'check' ? words.errors.unavailableRecheck : words.errors.unavailableOther
  const code = feishuErrorCode(error)
  if (code === 'FEISHU_UNAVAILABLE') return unavailable
  if (code === 'FEISHU_ERROR') {
    const reason = words.errorReasons[feishuErrorReason(error)]
    if (reason) return reason
    // Saving only asks Feishu for a token: a code that is not about the credentials (a rate limit, Feishu's own error) is passing.
    if (when === 'save') return words.errors.feishuErrorSave
    return words.errors.FEISHU_ERROR
  }
  if (code) return words.errors[code] ?? words.errors.FEISHU_ERROR
  if (!(error instanceof ApiError)) return null
  if (error.status === 429) return words.errors.tooMany
  // A gateway that gave up waiting (the check can take 20 seconds).
  if (error.status === 504 || error.status === 408) return words.errors.slow
  // Feishu unreachable, or the backend's own trouble talking to it, without a code.
  if (error.status === 502 || error.status === 500) return unavailable
  return null
}
