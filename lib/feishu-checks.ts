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
import { feishuErrorCode, feishuErrorReason, type FeishuCheck } from './api/channels'

/** The guide's steps (components/channels/channels-page.tsx), numbered as the page shows them. */
export const FEISHU_STEP = { app: 1, scopes: 2, publish: 3, credentials: 4, events: 5, group: 6, pick: 7 } as const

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
  step: number | null
  /** The fix is in the Feishu developer console. */
  console: boolean
}

const STEP_OF: Record<string, number> = {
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
 * A check NichePop cannot settle (`cannot_check`: the events, or whether the app is published when
 * Feishu cannot tell): the reader makes sure. Shown as "please confirm", never as passed.
 */
export const isForReader = (check: FeishuCheck) => check.status === 'manual' || check.reason === 'cannot_check'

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

export type FeishuTone = 'on' | 'half' | 'off'

/**
 * The connection's state at a glance, the same in the panel's label and the tab's dot. Only a chosen
 * group gets pushes: until then it is one step short, even when every check passed.
 */
export function feishuStatus(binding: { bound?: boolean; state?: string } | null | undefined, ready: boolean): { tone: FeishuTone; label: 'connected' | 'pickGroup' | 'unfinished' | 'notConnected' } {
  if (!binding?.bound) return { tone: 'off', label: 'notConnected' }
  if (binding.state === 'active') return { tone: 'on', label: 'connected' }
  return { tone: 'half', label: ready ? 'pickGroup' : 'unfinished' }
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
 * The first thing to fix, for the line above the list: a failed check first, then one the reader has
 * to confirm before the app is ready (unknown / cannot_check), then one that could not be told.
 */
export function firstProblem(checks: FeishuCheck[]): FeishuCheck | null {
  return (
    checks.find((c) => c.status === 'fail') ??
    checks.find((c) => c.status === 'unknown' && c.reason === 'cannot_check') ??
    checks.find((c) => !KNOWN_STATUSES.includes(c.status) || c.status === 'unknown') ??
    null
  )
}

/** The checks that hold the app back and the reader can act on: failed, or to confirm (manual ones that do not block aside). */
export function toDo(checks: FeishuCheck[]): FeishuCheck[] {
  return checks.filter((c) => c.status === 'fail' || (c.status === 'unknown' && c.reason === 'cannot_check'))
}

/**
 * What the page knows about the last check, as plain text the reader can copy for support: Feishu's own
 * codes and connection error, which the page itself does not show. No secret is in it (the backend never returns one).
 */
export function feishuDiagnostics(input: { appId?: string; connected?: boolean; connectionError?: string; checks: FeishuCheck[]; at?: Date }): string {
  const lines = [`NichePop Feishu setup check · ${(input.at ?? new Date()).toISOString()}`, `app_id: ${input.appId || '-'}`, `connected: ${input.connected ?? '-'}`]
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

export type StepState = 'done' | 'problem' | 'open'

/**
 * Each guide step's state (the connection aside) from the checks: done when all of its checks passed (warn counts, it works),
 * a problem when one failed, open otherwise (not checked yet, or the reader has to make sure, like the events).
 */
export function stepStates(checks: FeishuCheck[]): Record<number, StepState> {
  const byStep: Record<number, FeishuCheck[]> = {}
  for (const check of checks) {
    // The connection is NichePop's own, not a step in the guide.
    if (check.id === 'connection') continue
    const step = check.id === 'chats' && check.reason === 'missing' ? FEISHU_STEP.scopes : STEP_OF[check.id]
    if (step) (byStep[step] ??= []).push(check)
  }
  const states: Record<number, StepState> = {}
  for (const [step, list] of Object.entries(byStep)) {
    states[Number(step)] = list.some((c) => c.status === 'fail') ? 'problem' : list.every((c) => c.status === 'ok' || c.status === 'warn') ? 'done' : 'open'
  }
  return states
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
