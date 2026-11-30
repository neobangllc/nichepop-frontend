"use client"

import { useCallback, useMemo, useState } from "react"
import { useAccount } from "@/hooks/use-account"
import { usePolling } from "@/hooks/use-monitors"
import { useResource } from "@/hooks/use-resource"
import {
  getReport,
  getReportConfig,
  getTodayReport,
  listReports,
  setItemState,
  type DailyReport,
  type ItemState,
  type ReportSummary,
} from "@/lib/api/daily-reports"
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

/** One report; data null when there is no such report. An empty id asks nothing. */
export function useReport(id: string) {
  const load = useCallback(() => getReport(id), [id])
  return useResource(useSignedIn() && id ? load : null)
}

/** The history, newest first, a page at a time. */
export function useReportHistory() {
  const load = useCallback(() => listReports({ limit: HISTORY_PAGE }), [])
  const first = useResource(useSignedIn() ? load : null)
  // Later pages belong to the first page they continue; a fresh first page starts again.
  const [more, setMore] = useState<{ after: ReportSummary[] | null; reports: ReportSummary[]; done: boolean }>({ after: null, reports: [], done: false })
  const [loadingMore, setLoadingMore] = useState(false)
  const [moreError, setMoreError] = useState<unknown>(null)

  const later = more.after === first.data ? more : { reports: [], done: false }
  const reports = useMemo(() => [...(first.data ?? []), ...later.reports], [first.data, later.reports])
  const exhausted = later.done || (first.data !== null && first.data.length < HISTORY_PAGE)

  const loadMore = useCallback(async () => {
    const last = reports[reports.length - 1]
    if (!last || loadingMore) return
    const base = first.data
    setLoadingMore(true)
    setMoreError(null)
    try {
      const page = await listReports({ limit: HISTORY_PAGE, before: last.created_at })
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
  }, [reports, loadingMore, first.data])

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
