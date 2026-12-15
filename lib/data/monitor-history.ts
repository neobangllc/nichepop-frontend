import type { MonitorRun } from '../api/report-monitors'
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

