import { foundNothing, type MonitorRun } from '../api/report-monitors'
import type { Dictionary } from '../i18n/en'

/**
 * Runs that found nothing, in one line: «没有新情况», or, when nothing was pushed because there was
 * nothing new, only «没有新内容，未推送» (2026-12-15: not both). Several such runs: «3 次没有新内容，未推送».
 */
export function quietLine(runs: MonitorRun[], t: Dictionary['reportMonitors']): string {
  const notPushed = runs.every((r) => r.deliveries.length > 0 && r.deliveries.every((d) => d.status === 'not_sent' && d.reason === 'NO_NEWS'))
  if (runs.length === 1) return notPushed ? t.push.noNews : t.nothingNew
  return notPushed ? t.quietNotPushed(runs.length) : t.quietRuns(runs.length)
}

/** A skipped run whose short reason already says that it did not run: shown without the 「跳过」 label. */
export const sayingItAll = (run: MonitorRun) => run.status === 'skipped' && run.skip_reason === 'PREVIOUS_RUNNING'


/**
 * Only a run that ended well and found something has a page worth opening: 「查看详情」 is on it and on
 * nothing else in the history (task #52, issue 8: not on nothing new, stopped, failed or skipped).
 */
export const opensDetails = (run: Pick<MonitorRun, 'status' | 'counts'>) => run.status === 'ready' && !foundNothing(run)

/**
 * Runs ahead of a queued run, when there are any. A run first in line (or without a place yet) starts
 * within a second or two, so it is shown as running, not queued (task #52, issue 9).
 */
export const runsAhead = (run: Pick<MonitorRun, 'status' | 'queue_position'>) => (run.status === 'queued' && (run.queue_position ?? 0) > 1 ? run.queue_position! - 1 : 0)

/** A run's state as a short label: "排队中：前面大约还有 2 个" (others really ahead), "运行中", "失败"… */
export function runStateLabel(run: Pick<MonitorRun, 'status' | 'queue_position'>, t: Dictionary['reportMonitors']): string {
  if (run.status === 'queued') return runsAhead(run) > 0 ? t.runStatus.queued(run.queue_position) : t.runStatus.generating
  const label = (t.runStatus as Record<string, unknown>)[run.status]
  return typeof label === 'string' ? label : run.status
}

/** How soon a run just started (Run now, Run again) is read again: it usually starts within 2 s (task #52, issue 9). */
export const FIRST_READ_MS = 2_000

/** Whether a run read again shows otherwise than the line on the page: it started, or its place in the queue changed. */
export const runMoved = (shown: Pick<MonitorRun, 'status' | 'queue_position'> | undefined, now: Pick<MonitorRun, 'status' | 'queue_position'> | null) =>
  !shown || !now || shown.status !== now.status || (shown.queue_position ?? 0) !== (now.queue_position ?? 0)
