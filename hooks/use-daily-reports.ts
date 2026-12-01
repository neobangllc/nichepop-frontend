"use client"

import { useCallback, useMemo, useState } from "react"
import { useAccount } from "@/hooks/use-account"
import { usePolling } from "@/hooks/use-monitors"
import { useResource } from "@/hooks/use-resource"
import {
  getReport,
  getReportConfig,
  getTodayReport,
  setItemState,
  type DailyReport,
  type ItemState,
} from "@/lib/api/daily-reports"
import { getAnyReport, listAllReports, type ReportRow } from "@/lib/api/report-list"
import { useLocale } from "@/components/i18n/locale-provider"
import { DEMO_MODE } from "@/lib/demo"

/** While a report is being made, the page asks again this often. */
const GENERATING_POLL_MS = 15_000
const HISTORY_PAGE = 30
const NO_MARKS: Record<string, ItemState | ""> = {}

function useSignedIn() {
  const { isAuthenticated } = useAccount()
  return DEMO_MODE || isAuthenticated
}

/** The reader's report config; data null before the first save. */
export function useReportConfig() {
  const load = useCallback(() => getReportConfig(), [])
  return useResource(useSignedIn() ? load : null)
}

/** Today's report, polled while it is being made; data null before the first save. */
export function useTodayReport() {
  const load = useCallback(() => getTodayReport(), [])
  const today = useResource(useSignedIn() ? load : null)
  const reload = today.reload
  const tick = useCallback(() => void reload(), [reload])
  usePolling(Boolean(today.data?.generating), tick, GENERATING_POLL_MS)
  return today
}

/** One scheduled report; data null when there is no such report. An empty id asks nothing. */
export function useDailyReport(id: string) {
  const load = useCallback(() => getReport(id), [id])
  return useResource(useSignedIn() && id ? load : null)
}

/** One report of either sort, polled while it is being written; data null when there is no such report. */
export function useReport(id: string) {
  const locale = useLocale()
  const load = useCallback(() => getAnyReport(id, locale), [id, locale])
  const report = useResource(useSignedIn() && id ? load : null)
  const reload = report.reload
  const tick = useCallback(() => void reload(), [reload])
  const data = report.data
  usePolling(Boolean(data && data.kind !== "daily" && data.oneOff.status === "generating"), tick, GENERATING_POLL_MS)
  return report
}

/** Every report, newest first, a page at a time; asked again while one is being written. */
export function useReportHistory() {
  const locale = useLocale()
  const load = useCallback(() => listAllReports({ limit: HISTORY_PAGE }, locale), [locale])
  const first = useResource(useSignedIn() ? load : null)
  const reloadFirst = first.reload
  const tick = useCallback(() => void reloadFirst(), [reloadFirst])
  usePolling(Boolean(first.data?.some((r) => r.status === "generating")), tick, GENERATING_POLL_MS)
  // Later pages belong to the first page they continue; a fresh first page starts again.
  const [more, setMore] = useState<{ after: ReportRow[] | null; reports: ReportRow[]; done: boolean }>({ after: null, reports: [], done: false })
  const [loadingMore, setLoadingMore] = useState(false)
  const [moreError, setMoreError] = useState<unknown>(null)

  const later = more.after === first.data ? more : { reports: [], done: false }
  // Pages are counted on every row the API lists; the page shows the reports made in Ask AI. What a monitor
  // found on its schedule (kind `daily`) is in that monitor's own history.
  const all = useMemo(() => [...(first.data ?? []), ...later.reports], [first.data, later.reports])
  const reports = useMemo(() => all.filter((r) => r.kind !== "daily"), [all])
  const exhausted = later.done || (first.data !== null && first.data.length < HISTORY_PAGE)

  const loadMore = useCallback(async () => {
    const last = all[all.length - 1]
    if (!last || loadingMore) return
    const base = first.data
    setLoadingMore(true)
    setMoreError(null)
    try {
      const page = await listAllReports({ limit: HISTORY_PAGE, before: last.created_at }, locale)
      setMore((previous) => ({
        after: base,
        reports: [...(previous.after === base ? previous.reports : []), ...page],
        done: page.length < HISTORY_PAGE,
      }))
    } catch (error) {
      setMoreError(error)
    } finally {
      setLoadingMore(false)
    }
  }, [all, loadingMore, first.data, locale])

  return { ...first, reports, exhausted, loadMore, loadingMore, moreError }
}

/**
 * The marks on a report's posts, changed on the page first and then saved; a failed save
 * puts the old mark back and leaves the error for the page to show.
 */
export function useItemStates(report: DailyReport | null) {
  const reportId = report?.id ?? ""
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
      } catch (err) {
        setOverrides((o) => ({ ...o, [item.id]: previous }))
        setError(err)
      }
    },
    [reportId, overrides, setOverrides],
  )

  return { stateOf, mark, error, clearError: () => setError(null) }
}
