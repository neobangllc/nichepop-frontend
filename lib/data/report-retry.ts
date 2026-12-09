import type { QueryClient } from '@tanstack/react-query'
import type { AnyReport, OneOffReport, ReportRow } from '../api/report-list'
import { REPORT_DETAILS_CACHE_KEY } from '../storageKeys'
import { browserStorage, deleteAccountLruEntriesWhere, workspaceKeys, type CacheStore } from './workspace-cache'

/**
 * A failed report retried in place (`POST /reports/:id/retry`): the same id is being written again. It
 * shows as such at once wherever this visit holds it: its row in every cached Reports list (which then
 * polls it), its detail (which polls it too, without the old report body or failure), and not the
 * failed copy this browser kept of its detail. Then the list is read again from the server. The row
 * keeps its place (its `created_at`) until then: "load more" pages after it by that time.
 */
export function showRetried(client: QueryClient, owner: string, retried: OneOffReport, store: CacheStore | undefined = browserStorage()) {
  if (!owner) return
  // Its row without a report body (a list row has none); the old body is not shown any more.
  const row: OneOffReport = { ...retried, report: undefined }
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
