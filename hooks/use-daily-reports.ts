"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query"
import { useAccount } from "@/hooks/use-account"
import { useCachedQuery, useWorkspaceOwner, type PersistAdapter } from "@/hooks/use-cached-query"
import { usePoll } from "@/hooks/use-report-monitors"
import {
  setItemState,
  type DailyReport,
  type ItemState,
} from "@/lib/api/daily-reports"
import { getAnyReport, listAllReports, type AnyReport, type OneOffReport, type ReportRow } from "@/lib/api/report-list"
import { laterPagesAfter, mergePages, withReads } from "@/lib/data/report-pages"
import { readSession } from "@/lib/auth"
import {
  browserStorage,
  CACHE_LIMITS,
  deleteAccountLruEntriesWhere,
  deleteAccountLruEntry,
  filterDeletedReports,
  isReportDeleted,
  markReportsDeleted,
  readAccountLruCache,
  removeReportsFromConversationCache,
  workspaceKeys,
  writeAccountLruCache,
} from "@/lib/data/workspace-cache"
import { useLocale } from "@/components/i18n/locale-provider"
import { DEMO_MODE } from "@/lib/demo"
import { REPORT_DETAILS_CACHE_KEY, REPORTS_LIST_CACHE_KEY } from "@/lib/storageKeys"

/** While a report is being made, the page asks again this often (as a monitor's run does). */
const GENERATING_POLL_MS = 10_000
const HISTORY_PAGE = 30
const NO_MARKS: Record<string, ItemState | ""> = {}
const NO_ROWS: ReportRow[] = []

/**
 * Removes deleted reports from TanStack Query and browser caches for `owner` / `userId`,
 * cancels any in-flight list/detail reads that might write them back, and invalidates the list.
 */
export function forgetReportsFromCache(
  client: QueryClient,
  owner: string,
  userId: string,
  ids: string[],
  runIds: string[] = [],
) {
  if (!owner || ids.length === 0) return
  markReportsDeleted(owner, ids, runIds)
  const drop = new Set(ids)
  void client.cancelQueries({ queryKey: workspaceKeys.reportsAll(owner) })
  client.setQueriesData<ReportRow[]>(
    { queryKey: workspaceKeys.reportsAll(owner) },
    (rows) => (rows ? rows.filter((r) => !drop.has(r.id)) : rows),
  )
  for (const id of ids) {
    void client.cancelQueries({ queryKey: workspaceKeys.reportAnyLocale(owner, id) })
    client.removeQueries({ queryKey: workspaceKeys.reportAnyLocale(owner, id) })
  }
  if (userId && readSession()?.user.id === userId) {
    const store = browserStorage()
    const canWrite = () => readSession()?.user.id === userId
    // Update each cached locale's report list so a reload never brings deleted rows back.
    for (const loc of ["zh", "en"]) {
      if (!canWrite()) break
      const cached = readAccountLruCache<ReportRow[]>(store, REPORTS_LIST_CACHE_KEY, userId, loc)
      if (cached) {
        writeAccountLruCache(
          store,
          REPORTS_LIST_CACHE_KEY,
          userId,
          loc,
          cached.data.filter((r) => !drop.has(r.id)),
          { maxEntries: 2, maxBytes: CACHE_LIMITS.reportsListMaxBytes, canWrite },
        )
      }
    }
    if (canWrite()) {
      deleteAccountLruEntriesWhere(store, REPORT_DETAILS_CACHE_KEY, userId, (key) => {
        const id = key.slice(0, key.lastIndexOf(":"))
        return drop.has(id)
      })
      // Also strip deleted report bodies/follow-ups from cached conversations so reloading that chat never shows them.
      removeReportsFromConversationCache(store, userId, ids, runIds, canWrite)
    }
  }
  void client.invalidateQueries({ queryKey: workspaceKeys.reportsAll(owner) })
}

/** One report of either sort, polled while it is being written; data null when there is no such report. */
export function useReport(id: string) {
  const locale = useLocale()
  const { owner, userId, signedIn } = useWorkspaceOwner()
  const client = useQueryClient()
  const itemKey = `${id}:${locale}`

  const queryFn = useCallback(async () => {
    if (isReportDeleted(owner, id)) return null
    const loaded = await getAnyReport(id, locale)
    return isReportDeleted(owner, id) ? null : loaded
  }, [owner, id, locale])

  const persist = useMemo<PersistAdapter<AnyReport | null> | undefined>(() => {
    if (!userId || !id) return undefined
    return {
      read: () => {
        if (isReportDeleted(owner, id)) return undefined
        return readAccountLruCache<AnyReport | null>(browserStorage(), REPORT_DETAILS_CACHE_KEY, userId, itemKey)
      },
      write: (data, canWrite) => {
        if (!canWrite()) return
        // Never persist 404/deleted or in-flight generating/queued reports: reloads must not show stale states.
        const isGenerating = Boolean(data && data.kind !== "daily" && data.oneOff.status === "generating")
        if (!data || isGenerating || isReportDeleted(owner, id)) {
          deleteAccountLruEntry(browserStorage(), REPORT_DETAILS_CACHE_KEY, userId, itemKey)
          if (!data) {
            markReportsDeleted(owner, [id])
            removeReportsFromConversationCache(browserStorage(), userId, [id], [], canWrite)
          }
          return
        }
        writeAccountLruCache(browserStorage(), REPORT_DETAILS_CACHE_KEY, userId, itemKey, data, {
          maxEntries: CACHE_LIMITS.reportDetailsMaxEntries,
          maxBytes: CACHE_LIMITS.reportDetailsMaxBytes,
          canWrite,
        })
      },
    }
  }, [owner, userId, id, itemKey])

  const report = useCachedQuery<AnyReport | null>({
    queryKey: workspaceKeys.report(owner, id, locale),
    queryFn,
    enabled: signedIn && Boolean(id),
    persist,
  })

  const data = report.data
  const generating = Boolean(data && data.kind !== "daily" && data.oneOff.status === "generating")
  // Asked again quietly: a failed read keeps what is shown, and the next one tries again.
  usePoll(generating, report.refresh, GENERATING_POLL_MS)
  useBalanceAfter(generating ? [id] : [], () => {
    if (owner) void client.invalidateQueries({ queryKey: workspaceKeys.reportsAll(owner) })
  })
  return report
}

/**
 * Reads the balance again when a report that was being written is no longer: it was charged when it
 * was delivered (nothing when it failed), so the points shown are up to date.
 */
function useBalanceAfter(generating: string[], onFinished?: () => void) {
  const { refresh } = useAccount()
  const seen = useRef<Set<string>>(new Set())
  const latestOnFinished = useRef(onFinished)
  useEffect(() => {
    latestOnFinished.current = onFinished
  })
  const key = generating.join(",")
  useEffect(() => {
    const now = new Set(key ? key.split(",") : [])
    const finished = [...seen.current].some((id) => !now.has(id))
    seen.current = now
    if (finished) {
      if (!DEMO_MODE) void refresh()
      latestOnFinished.current?.()
    }
  }, [key, refresh])
}

/** Every report, newest first, a page at a time; asked again while one is being written. */
export function useReportHistory() {
  const locale = useLocale()
  const { owner, userId, signedIn } = useWorkspaceOwner()
  const client = useQueryClient()

  const queryFn = useCallback(async () => {
    const rows = await listAllReports({ limit: HISTORY_PAGE }, locale)
    return filterDeletedReports(owner, rows)
  }, [owner, locale])

  const persist = useMemo<PersistAdapter<ReportRow[]> | undefined>(() => {
    if (!userId) return undefined
    return {
      read: () => {
        const cached = readAccountLruCache<ReportRow[]>(
          browserStorage(),
          REPORTS_LIST_CACHE_KEY,
          userId,
          locale,
          (v): v is ReportRow[] => Array.isArray(v),
        )
        return cached ? { ...cached, data: filterDeletedReports(owner, cached.data) } : undefined
      },
      write: (data, canWrite) => {
        // Persist only settled rows so a reload never shows stale generating/queued status.
        const settled = filterDeletedReports(owner, data).filter((r) => r.status !== "generating")
        writeAccountLruCache(browserStorage(), REPORTS_LIST_CACHE_KEY, userId, locale, settled, {
          maxEntries: 2,
          maxBytes: CACHE_LIMITS.reportsListMaxBytes,
          canWrite,
        })
      },
    }
  }, [owner, userId, locale])

  const first = useCachedQuery<ReportRow[]>({
    queryKey: workspaceKeys.reports(owner, locale),
    queryFn,
    enabled: signedIn,
    persist,
  })

  // Deleted on this page: gone from every loaded page at once, without reading the list again.
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set())

  // The pages loaded with "load more", kept in the query cache under the list's key so a change to a
  // row (retried, its conversation deleted, deleted) reaches them as it reaches the first page. They
  // stay when the first page is read again (lib/data/report-pages.ts).
  const moreKey = useMemo(() => workspaceKeys.reportsMore(owner, locale), [owner, locale])
  const { data: later = NO_ROWS } = useQuery<ReportRow[]>({ queryKey: moreKey, queryFn: () => client.getQueryData<ReportRow[]>(moreKey) ?? NO_ROWS, enabled: false, initialData: NO_ROWS, staleTime: Infinity })
  const [doneFor, setDoneFor] = useState("")
  const keyText = moreKey.join("\u0000")
  const firstSeen = useRef<{ key: string; data: ReportRow[] | null }>({ key: keyText, data: first.data })
  useEffect(() => {
    const previous = firstSeen.current
    firstSeen.current = { key: keyText, data: first.data }
    if (previous.key !== keyText || previous.data === first.data) return
    client.setQueryData<ReportRow[]>(moreKey, (rows) => laterPagesAfter(previous.data, rows ?? NO_ROWS, first.data, HISTORY_PAGE))
  }, [client, moreKey, keyText, first.data])

  // Pages are counted on every row the API lists; the page shows the reports made in Ask AI. What a monitor
  // found on its schedule (kind `daily`) is in that monitor's own history.
  const all = useMemo(() => mergePages(first.data, later), [first.data, later])
  const reports = useMemo(() => all.filter((r) => r.kind !== "daily" && !removed.has(r.id)), [all, removed])
  const exhausted = doneFor === keyText || (first.data !== null && first.data.length < HISTORY_PAGE)
  // One deleted while it was being written is not waited for any more.
  const generatingIds = reports.filter((r) => r.status === "generating").map((r) => r.id)
  // The first page is asked again quietly while one of its rows is being written (a failed read keeps
  // the list shown). A later page's row being written (generated again there: it keeps its place, or
  // one that was being written when it was loaded) never comes back to the first page, so it is read by
  // id instead and changed where it is. Each poll stops once none of its rows is being written.
  const onFirst = useMemo(() => new Set((first.data ?? NO_ROWS).map((r) => r.id)), [first.data])
  const firstGenerating = generatingIds.some((id) => onFirst.has(id))
  const laterGenerating = generatingIds.filter((id) => !onFirst.has(id)).join(",")
  usePoll(firstGenerating, first.refresh, GENERATING_POLL_MS)
  useBalanceAfter(generatingIds)
  const [loadingMore, setLoadingMore] = useState(false)
  const [moreError, setMoreError] = useState<unknown>(null)

  const loadMore = useCallback(async () => {
    const last = all[all.length - 1]
    if (!last || loadingMore) return
    const key = moreKey
    const done = keyText
    setLoadingMore(true)
    setMoreError(null)
    try {
      const page = filterDeletedReports(owner, await listAllReports({ limit: HISTORY_PAGE, before: last.created_at }, locale))
      client.setQueryData<ReportRow[]>(key, (rows) => mergePages(rows, page))
      if (page.length < HISTORY_PAGE) setDoneFor(done)
    } catch (error) {
      setMoreError(error)
    } finally {
      setLoadingMore(false)
    }
  }, [all, loadingMore, client, owner, locale, moreKey, keyText])

  const forget = useCallback(
    (ids: string[]) => {
      if (ids.length === 0) return
      const runIds = all.filter((r) => ids.includes(r.id) && r.run_id).map((r) => r.run_id!)
      setRemoved((previous) => new Set([...previous, ...ids]))
      forgetReportsFromCache(client, owner, userId, ids, runIds)
    },
    [all, client, owner, userId],
  )

  const readLater = useCallback(async () => {
    const ids = laterGenerating ? laterGenerating.split(",") : []
    if (ids.length === 0) return
    const key = moreKey
    // Each row as it is when the reads are sent: one changed meanwhile keeps its newer state.
    const readFrom = new Map((client.getQueryData<ReportRow[]>(key) ?? NO_ROWS).filter((r) => ids.includes(r.id)).map((r) => [r.id, r]))
    const results = await Promise.all(ids.map((id) => getAnyReport(id, locale).then((read) => ({ id, read }), () => ({ id, read: undefined }))))
    const reads = new Map<string, OneOffReport>()
    for (const { id, read } of results) if (read && read.kind !== "daily" && !isReportDeleted(owner, id)) reads.set(id, read.oneOff)
    client.setQueryData<ReportRow[]>(key, (rows) => withReads(rows ?? NO_ROWS, reads, readFrom))
    // Gone on the server (404): off every page.
    const gone = results.filter((r) => r.read === null).map((r) => r.id)
    if (gone.length > 0) forget(gone)
  }, [laterGenerating, moreKey, locale, client, owner, forget])
  usePoll(laterGenerating.length > 0, readLater, GENERATING_POLL_MS)

  return { ...first, reports, exhausted, loadMore, loadingMore, moreError, forget }
}

/**
 * The marks on a report's posts, changed on the page first and then saved; a failed save
 * puts the old mark back and leaves the error for the page to show.
 */
export function useItemStates(report: DailyReport | null) {
  const reportId = report?.id ?? ""
  const { owner, userId } = useWorkspaceOwner()
  const client = useQueryClient()
  // Marks made on this page, kept per report so another report starts clean.
  const [marked, setMarked] = useState<{ reportId: string; states: Record<string, ItemState | ""> }>({ reportId: "", states: {} })
  const [error, setError] = useState<unknown>(null)
  const overrides = marked.reportId === reportId ? marked.states : NO_MARKS
  const setOverrides = useCallback(
    (change: (states: Record<string, ItemState | "">) => Record<string, ItemState | "">) =>
      setMarked((previous) => ({ reportId, states: change(previous.reportId === reportId ? previous.states : {}) })),
    [reportId],
  )

  const stateOf = useCallback(
    (item: { id: string; state?: ItemState }): ItemState | "" => (item.id in overrides ? overrides[item.id] : item.state ?? ""),
    [overrides],
  )

  const mark = useCallback(
    async (item: { id: string; state?: ItemState }, state: ItemState | "") => {
      if (!reportId) return
      const previous = item.id in overrides ? overrides[item.id] : item.state ?? ""
      setError(null)
      setOverrides((o) => ({ ...o, [item.id]: state }))
      try {
        await setItemState(reportId, item.id, state)
        if (userId && readSession()?.user.id === userId) {
          deleteAccountLruEntriesWhere(browserStorage(), REPORT_DETAILS_CACHE_KEY, userId, (key) => {
            const id = key.slice(0, key.lastIndexOf(":"))
            return id === reportId
          })
        }
        if (owner) {
          void client.invalidateQueries({ queryKey: workspaceKeys.reportAnyLocale(owner, reportId) })
        }
      } catch (err) {
        setOverrides((o) => ({ ...o, [item.id]: previous }))
        setError(err)
      }
    },
    [reportId, overrides, setOverrides, owner, userId, client],
  )

  return { stateOf, mark, error, clearError: () => setError(null) }
}
