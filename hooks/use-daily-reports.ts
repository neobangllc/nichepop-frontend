"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useAccount } from "@/hooks/use-account"
import { usePoll } from "@/hooks/use-report-monitors"
import { useResource } from "@/hooks/use-resource"
import {
  setItemState,
  type DailyReport,
  type ItemState,
} from "@/lib/api/daily-reports"
import { getAnyReport, listAllReports, type ReportRow } from "@/lib/api/report-list"
import { useLocale } from "@/components/i18n/locale-provider"
import { DEMO_MODE } from "@/lib/demo"

/** While a report is being made, the page asks again this often (as a monitor's run does). */
const GENERATING_POLL_MS = 10_000
const HISTORY_PAGE = 30
const NO_MARKS: Record<string, ItemState | ""> = {}

function useSignedIn() {
  const { isAuthenticated } = useAccount()
  return DEMO_MODE || isAuthenticated
}

/** One report of either sort, polled while it is being written; data null when there is no such report. */
export function useReport(id: string) {
  const locale = useLocale()
  const load = useCallback(() => getAnyReport(id, locale), [id, locale])
  const report = useResource(useSignedIn() && id ? load : null)
  const data = report.data
  const generating = Boolean(data && data.kind !== "daily" && data.oneOff.status === "generating")
  // Asked again quietly: a failed read keeps what is shown, and the next one tries again.
  usePoll(generating, report.refresh, GENERATING_POLL_MS)
  useBalanceAfter(generating ? [id] : [])
  return report
}

/**
 * Reads the balance again when a report that was being written is no longer: it was charged when it
 * was delivered (nothing when it failed), so the points shown are up to date.
 */
function useBalanceAfter(generating: string[]) {
  const { refresh } = useAccount()
  const seen = useRef<Set<string>>(new Set())
  const key = generating.join(",")
  useEffect(() => {
    const now = new Set(key ? key.split(",") : [])
    const finished = [...seen.current].some((id) => !now.has(id))
    seen.current = now
    if (finished && !DEMO_MODE) void refresh()
  }, [key, refresh])
}

/** Every report, newest first, a page at a time; asked again while one is being written. */
export function useReportHistory() {
  const locale = useLocale()
  const load = useCallback(() => listAllReports({ limit: HISTORY_PAGE }, locale), [locale])
  const first = useResource(useSignedIn() ? load : null)
  // Deleted on this page: gone from every loaded page at once, without reading the list again.
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set())
  // One deleted while it was being written is not waited for any more.
  const generatingIds = (first.data ?? []).filter((r) => r.status === "generating" && !removed.has(r.id)).map((r) => r.id)
  // Asked again quietly while one is being written: a failed read keeps the list shown.
  usePoll(generatingIds.length > 0, first.refresh, GENERATING_POLL_MS)
  useBalanceAfter(generatingIds)
  // Later pages belong to the first page they continue; a fresh first page starts again.
  const [more, setMore] = useState<{ after: ReportRow[] | null; reports: ReportRow[]; done: boolean }>({ after: null, reports: [], done: false })
  const [loadingMore, setLoadingMore] = useState(false)
  const [moreError, setMoreError] = useState<unknown>(null)

  const later = more.after === first.data ? more : { reports: [], done: false }
  // Pages are counted on every row the API lists; the page shows the reports made in Ask AI. What a monitor
  // found on its schedule (kind `daily`) is in that monitor's own history.
  const all = useMemo(() => [...(first.data ?? []), ...later.reports], [first.data, later.reports])
  const reports = useMemo(() => all.filter((r) => r.kind !== "daily" && !removed.has(r.id)), [all, removed])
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

  const forget = useCallback((ids: string[]) => setRemoved((previous) => new Set([...previous, ...ids])), [])

  return { ...first, reports, exhausted, loadMore, loadingMore, moreError, forget }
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
