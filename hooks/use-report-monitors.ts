"use client"

import { useCallback, useMemo, useState } from "react"
import { useLocale } from "@/components/i18n/locale-provider"
import { useAccount } from "@/hooks/use-account"
import { useResource } from "@/hooks/use-resource"
import { getMonitor, getRun, listMonitors, listRuns, type MonitorRun } from "@/lib/api/report-monitors"
import { DEMO_MODE } from "@/lib/demo"

const RUNS_PAGE = 20

function useSignedIn() {
  const { isAuthenticated } = useAccount()
  return DEMO_MODE || isAuthenticated
}

/** The reader's monitors and their plan's limits. */
export function useReportMonitors() {
  const locale = useLocale()
  const load = useCallback(() => listMonitors(locale), [locale])
  return useResource(useSignedIn() ? load : null)
}

/** One monitor; data null when there is no such monitor. */
export function useReportMonitor(id: string) {
  const locale = useLocale()
  const load = useCallback(() => getMonitor(id, locale), [id, locale])
  return useResource(useSignedIn() && id ? load : null)
}

/** A monitor's runs, newest first, a page at a time. */
export function useMonitorRuns(monitorId: string) {
  const load = useCallback(() => listRuns(monitorId, { limit: RUNS_PAGE }), [monitorId])
  const first = useResource(useSignedIn() && monitorId ? load : null)
  // Later pages belong to the first page they continue; a fresh first page starts again.
  const [more, setMore] = useState<{ after: MonitorRun[] | null; runs: MonitorRun[]; done: boolean }>({ after: null, runs: [], done: false })
  const [loadingMore, setLoadingMore] = useState(false)
  const [moreError, setMoreError] = useState<unknown>(null)

  const later = more.after === first.data ? more : { runs: [], done: false }
  const runs = useMemo(() => [...(first.data ?? []), ...later.runs], [first.data, later.runs])
  const exhausted = later.done || (first.data !== null && first.data.length < RUNS_PAGE)

  const loadMore = useCallback(async () => {
    const last = runs[runs.length - 1]
    if (!last || loadingMore) return
    const base = first.data
    setLoadingMore(true)
    setMoreError(null)
    try {
      const page = await listRuns(monitorId, { limit: RUNS_PAGE, before: last.created_at })
      setMore((previous) => ({ after: base, runs: [...(previous.after === base ? previous.runs : []), ...page], done: page.length < RUNS_PAGE }))
    } catch (error) {
      setMoreError(error)
    } finally {
      setLoadingMore(false)
    }
  }, [runs, loadingMore, first.data, monitorId])

  return { ...first, runs, exhausted, loadMore, loadingMore, moreError }
}

/** What one run found; data null when there is no such run. */
export function useMonitorRun(monitorId: string, runId: string) {
  const load = useCallback(() => getRun(monitorId, runId), [monitorId, runId])
  return useResource(useSignedIn() && monitorId && runId ? load : null)
}
