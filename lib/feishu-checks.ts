/**
 * What each setup check (backend #193, lib/api/channels.ts) tells the reader: a sentence by its id,
 * status and reason, the guide step it belongs to, and whether to go to the Feishu developer console.
 * The words are in lib/i18n/channels.ts (`feishu.checks`); this only picks and fills them, so a check
 * the page does not know yet (a new reason, a new id) still gets a sentence by its status, never an error.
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
  /** Sentences by `id:status:reason`, then `id:status`; may hold {scopes}, {error}, {count}. */
  texts: Record<string, string>
  /** By status, for a check without a sentence of its own. */
  fallback: Record<string, string>
  /** For a check id the page does not know. */
  otherTitle: string
  /** {error} when the backend gave no connection error. */
  noDetail: string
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
  feishuCode: number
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

/** Statuses the reader has something to do about. */
export const needsAction = (status: string) => status === 'fail' || status === 'unknown'

export function describeCheck(check: FeishuCheck, words: FeishuCheckWords, context: { connectionError?: string; chatCount: number }): CheckView {
  const status = KNOWN_STATUSES.includes(check.status) ? check.status : 'unknown'
  const reason = check.reason ?? ''
  const template = (reason && words.texts[`${check.id}:${status}:${reason}`]) || words.texts[`${check.id}:${status}`] || words.fallback[status] || words.fallback.unknown
  const text = template
    .replaceAll('{scopes}', (check.missing_scopes ?? []).join(', ') || '—')
    .replaceAll('{error}', context.connectionError?.trim() || words.noDetail)
    .replaceAll('{count}', String(context.chatCount))
  // A missing permission found by listing the groups is fixed where the permissions are.
  const step = check.id === 'chats' && reason === 'missing' ? FEISHU_STEP.scopes : STEP_OF[check.id] ?? null
  // Approving a version and enabling the app are done by the admin in the Admin Console, not on the Open Platform.
  const adminFix = check.id === 'published' && (reason === 'pending_approval' || reason === 'app_disabled')
  const fixInConsole = (status === 'fail' || status === 'warn' || status === 'manual') && !adminFix && check.id !== 'chats' && check.id !== 'connection' && check.id !== 'credentials'
  return {
    id: check.id,
    status,
    title: words.titles[check.id] ?? words.otherTitle,
    label: words.statuses[status] ?? status,
    text,
    step: status === 'ok' || status === 'skipped' ? null : step,
    console: fixInConsole || (check.id === 'chats' && reason === 'missing') || (check.id === 'credentials' && status === 'fail'),
    feishuCode: typeof check.feishu_code === 'number' ? check.feishu_code : 0,
  }
}

/** The first thing to fix, for the line above the list: a failed check first, then one that could not be told. */
export function firstProblem(checks: FeishuCheck[]): FeishuCheck | null {
  return checks.find((c) => c.status === 'fail') ?? checks.find((c) => !KNOWN_STATUSES.includes(c.status) || c.status === 'unknown') ?? null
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
