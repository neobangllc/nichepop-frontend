"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useLocale } from "@/components/i18n/locale-provider"
import { useAccount } from "@/hooks/use-account"
import { useResource } from "@/hooks/use-resource"
import { getFeishuBinding } from "@/lib/api/channels"
import { channelStates } from "@/lib/monitor-channels"
import { countMisses, getMonitor, getRun, listMonitors, listRuns, POLL_MISS_LIMIT, RUN_POLL_MS, type MonitorRun, type PollOutcome } from "@/lib/api/report-monitors"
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

/** Which push channels can deliver for this account (#57): Feishu with a connected group, email with an address. */
export function useMonitorChannelStates() {
  const { ready, user } = useAccount()
  const signedIn = useSignedIn()
  const feishu = useResource(signedIn ? getFeishuBinding : null)
  // A demo has no account: its email goes to the example address the channels page shows.
  const email = DEMO_MODE && !user ? "you@example.com" : !ready ? undefined : (user?.email ?? null)
  return useMemo(
    () => channelStates({ binding: feishu.loading ? undefined : feishu.data, bindingError: feishu.error, email }),
    [feishu.loading, feishu.data, feishu.error, email],
  )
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

/**
 * Calls `tick` every RUN_POLL_MS while `active`, e.g. to read a running run again until it is done.
 * Stops when `active` turns false and when the page goes away; skips a tick while the tab is hidden.
 */
export function usePoll(active: boolean, tick: () => unknown, every = RUN_POLL_MS) {
  const latest = useRef(tick)
  useEffect(() => {
    latest.current = tick
  })
  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return
      void latest.current()
    }, every)
    return () => clearInterval(timer)
  }, [active, every])
}

/**
 * Waits for something to finish: calls `tick` every RUN_POLL_MS while `active`, one at a time. A
 * failed read changes nothing shown and the next one tries again; after POLL_MISS_LIMIT failures in
 * a row `stuck` is true, for the page to say so and offer `retry` (which reads at once).
 */
export function useWaitFor(active: boolean, tick: () => Promise<PollOutcome["outcome"]>) {
  const [misses, setMisses] = useState(0)
  const latest = useRef(tick)
  const busy = useRef(false)
  useEffect(() => {
    latest.current = tick
  })
  const step = useCallback(async () => {
    if (busy.current) return
    busy.current = true
    try {
      const outcome = await latest.current()
      setMisses((n) => countMisses(n, outcome))
    } finally {
      busy.current = false
    }
  }, [])
  usePoll(active, step)
  return { stuck: active && misses >= POLL_MISS_LIMIT, retry: step }
}
