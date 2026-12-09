import type { QueryClient } from '@tanstack/react-query'
import type { AnyReport, OneOffReport, ReportRow } from '../api/report-list'
import { REPORT_DETAILS_CACHE_KEY } from '../storageKeys'
import { browserStorage, deleteAccountLruEntriesWhere, workspaceKeys, type CacheStore } from './workspace-cache'

/**
 * A report changed by the reader, as the backend answered (`POST /reports/:id/retry` or `/stop`): it
 * shows as such at once wherever this visit holds it: its row in every cached Reports list (polled
 * while it is being written), its detail (the same entry its card in Ask AI reads), and not the copy
 * this browser kept of its detail. Then the list is read again from the server. The row keeps its
 * place (its `created_at`): the backend keeps it too when it generates a report again, so a row on a
 * later page stays there (and is read by id while it is written: hooks/use-daily-reports.ts). A report that is not
 * ready shows no old report body or verdict.
 */
export function showRetried(client: QueryClient, owner: string, retried: OneOffReport, store: CacheStore | undefined = browserStorage()) {
  showReport(client, owner, retried, store)
}

export function showReport(client: QueryClient, owner: string, retried: OneOffReport, store: CacheStore | undefined = browserStorage()) {
  if (!owner) return
  // Its row without a report body (a list row has none); the old body is not shown any more.
  // What the answer leaves out is gone, not unchanged: no place in the queue, no failure, no actions.
  const row: OneOffReport = { ...retried, report: undefined, queue_position: retried.queue_position, failure_code: retried.failure_code, actions: retried.actions ?? [] }
  void client.cancelQueries({ queryKey: workspaceKeys.reportsAll(owner) })
  client.setQueriesData<ReportRow[]>({ queryKey: workspaceKeys.reportsAll(owner) }, (rows) =>
    rows?.some((r) => r.id === retried.id) ? rows.map((r) => (r.id === retried.id ? { ...r, ...row, headline: undefined, created_at: r.created_at } : r)) : rows,
  )
  void client.cancelQueries({ queryKey: workspaceKeys.reportAnyLocale(owner, retried.id) })
  client.setQueriesData<AnyReport | null>({ queryKey: workspaceKeys.reportAnyLocale(owner, retried.id) }, (data) =>
    data && data.kind !== 'daily' ? { kind: data.kind, oneOff: { ...data.oneOff, ...row, report: undefined } } : data,
  )
  // The failed copy kept in this browser would show for a moment on the next visit.
  deleteAccountLruEntriesWhere(store, REPORT_DETAILS_CACHE_KEY, owner, (key) => key.slice(0, key.lastIndexOf(':')) === retried.id)
  void client.invalidateQueries({ queryKey: workspaceKeys.reportsAll(owner) })
}
