"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { useLocale } from "@/components/i18n/locale-provider"
import { useAccount } from "@/hooks/use-account"
import { useCachedQuery, useWorkspaceOwner, type PersistAdapter } from "@/hooks/use-cached-query"
import { getEmailSubscription, getFeishuBinding, type EmailSubscription, type FeishuBinding } from "@/lib/api/channels"
import { readSession } from "@/lib/auth"
import { channelStates, missingReason, type ChannelReason, type ChannelState } from "@/lib/monitor-channels"
import type { MonitorChannel } from "@/lib/api/report-monitors"
import {
  countMisses,
  getMonitor,
  getRun,
  isRunning,
  listMonitors,
  listRuns,
  POLL_MISS_LIMIT,
  RUN_POLL_MS,
  type MonitorList,
  type MonitorRun,
  type MonitorRunDetail,
  type PollOutcome,
  type ReportMonitor,
} from "@/lib/api/report-monitors"
import {
  browserStorage,
  CACHE_LIMITS,
  deleteAccountLruEntriesWhere,
  deleteAccountLruEntry,
  readAccountCache,
  readAccountLruCache,
  workspaceKeys,
  writeAccountCache,
  writeAccountLruCache,
} from "@/lib/data/workspace-cache"
import { DEMO_MODE } from "@/lib/demo"
import {
  FEISHU_BINDING_CACHE_KEY,
  MONITOR_DETAILS_CACHE_KEY,
  MONITOR_RUN_DETAILS_CACHE_KEY,
  MONITOR_RUNS_CACHE_KEY,
  MONITORS_LIST_CACHE_KEY,
} from "@/lib/storageKeys"

const RUNS_PAGE = 20

const isMonitorList = (value: unknown): value is MonitorList => {
  const v = value as MonitorList | null | undefined
  return Boolean(v && typeof v === "object" && Array.isArray(v.monitors) && v.limits && typeof v.limits === "object")
}

const isFeishuBinding = (value: unknown): value is FeishuBinding => {
  const v = value as FeishuBinding | null | undefined
  return Boolean(v && typeof v === "object" && typeof v.bound === "boolean")
}

/** The reader's monitors and their plan's limits. Note: use `fresh` before gating on `limits`. */
export function useReportMonitors() {
  const locale = useLocale()
  const { owner, userId, signedIn } = useWorkspaceOwner()

  const queryFn = useCallback(() => listMonitors(locale), [locale])
  const persist = useMemo<PersistAdapter<MonitorList> | undefined>(() => {
    if (!userId) return undefined
    return {
      read: () => readAccountLruCache<MonitorList>(browserStorage(), MONITORS_LIST_CACHE_KEY, userId, locale, isMonitorList),
      write: (data, canWrite) => {
        writeAccountLruCache(browserStorage(), MONITORS_LIST_CACHE_KEY, userId, locale, data, {
          maxEntries: 2,
          maxBytes: CACHE_LIMITS.monitorsListMaxBytes,
          canWrite,
        })
      },
    }
  }, [userId, locale])

  return useCachedQuery<MonitorList>({
    queryKey: workspaceKeys.monitors(owner, locale),
    queryFn,
    enabled: signedIn,
    persist,
  })
}

/** Shared Feishu binding status (used by /channels, /ask hint, and monitor channel picker). */
export function useFeishuBinding() {
  const { owner, userId, signedIn } = useWorkspaceOwner()

  const queryFn = useCallback(() => getFeishuBinding(), [])
  const persist = useMemo<PersistAdapter<FeishuBinding> | undefined>(() => {
    if (!userId) return undefined
    return {
      read: () => readAccountCache<FeishuBinding>(browserStorage(), FEISHU_BINDING_CACHE_KEY, userId, isFeishuBinding),
      write: (data, canWrite) => {
        writeAccountCache(browserStorage(), FEISHU_BINDING_CACHE_KEY, userId, data, {
          maxBytes: CACHE_LIMITS.feishuBindingMaxBytes,
          canWrite,
        })
      },
    }
  }, [userId])

  return useCachedQuery<FeishuBinding>({
    queryKey: workspaceKeys.feishuBinding(owner),
    queryFn,
    enabled: signedIn,
    persist,
  })
}

/** Updates the shared Feishu binding cache immediately after a save/choose/recheck/unbind on /channels. */
export function useUpdateFeishuBindingCache() {
  const { owner, userId } = useWorkspaceOwner()
  const client = useQueryClient()
  return useCallback(
    (binding: FeishuBinding) => {
      if (!owner) return
      client.setQueryData<FeishuBinding>(workspaceKeys.feishuBinding(owner), binding)
      if (userId) {
        writeAccountCache(browserStorage(), FEISHU_BINDING_CACHE_KEY, userId, binding, {
          maxBytes: CACHE_LIMITS.feishuBindingMaxBytes,
          canWrite: () => readSession()?.user.id === userId,
        })
      }
    },
    [client, owner, userId],
  )
}

/**
 * Whether monitor emails reach the reader (GET /push/settings, E9), shared by the channels page, the
 * monitor form and Ask AI's cards: read again when the window comes back, so an unsubscribe from an
 * email's link shows everywhere without a reload.
 */
export function useEmailSubscription() {
  const { owner, signedIn } = useWorkspaceOwner()
  const queryFn = useCallback(() => getEmailSubscription(), [])
  return useCachedQuery<EmailSubscription>({
    queryKey: workspaceKeys.emailSubscription(owner),
    queryFn,
    enabled: signedIn,
  })
}

/**
 * After subscribing or unsubscribing on /channels: the new state everywhere at once (the forms' email
 * chip), and the monitors read again (their "邮件 · 未订阅" tags).
 */
export function useUpdateEmailSubscriptionCache() {
  const { owner } = useWorkspaceOwner()
  const client = useQueryClient()
  return useCallback(
    (subscription: EmailSubscription) => {
      if (!owner) return
      client.setQueryData<EmailSubscription>(workspaceKeys.emailSubscription(owner), subscription)
      void client.invalidateQueries({ queryKey: workspaceKeys.monitorsAll(owner) })
      void client.invalidateQueries({ queryKey: ["workspace", owner, "monitor"] })
    },
    [client, owner],
  )
}

export type MonitorChannelStates = {
  states: Record<MonitorChannel, ChannelState>
  /** Why each channel that cannot deliver cannot (the backend's `channel_issues` codes). */
  reasons: Record<MonitorChannel, ChannelReason>
}

/**
 * Which push channels can deliver for this account (#57): Feishu with a connected group, email with an
 * address and monitor emails subscribed (E9).
 */
export function useMonitorChannelStates(): MonitorChannelStates {
  const { ready, user } = useAccount()
  const feishu = useFeishuBinding()
  const mail = useEmailSubscription()
  // A demo has no account: its email goes to the example address the channels page shows.
  const email = DEMO_MODE && !user ? "you@example.com" : !ready ? undefined : (user?.email ?? null)
  const subscribed = mail.data ? mail.data.subscribed : undefined
  return useMemo(
    () => ({
      states: channelStates({
        binding: feishu.loading && !feishu.data ? undefined : feishu.data,
        bindingError: feishu.error,
        email,
        subscribed,
        subscriptionError: mail.error,
      }),
      reasons: { email: missingReason("email", email), feishu: missingReason("feishu", email) },
    }),
    [feishu.loading, feishu.data, feishu.error, email, subscribed, mail.error],
  )
}

/** One monitor; data null when there is no such monitor. */
export function useReportMonitor(id: string) {
  const locale = useLocale()
  const { owner, userId, signedIn } = useWorkspaceOwner()
  const itemKey = `${id}:${locale}`

  const queryFn = useCallback(() => getMonitor(id, locale), [id, locale])
  const persist = useMemo<PersistAdapter<ReportMonitor | null> | undefined>(() => {
    if (!userId || !id) return undefined
    return {
      read: () => readAccountLruCache<ReportMonitor | null>(browserStorage(), MONITOR_DETAILS_CACHE_KEY, userId, itemKey),
      write: (data, canWrite) => {
        if (!canWrite()) return
        if (!data) {
          deleteAccountLruEntry(browserStorage(), MONITOR_DETAILS_CACHE_KEY, userId, itemKey)
          return
        }
        writeAccountLruCache(browserStorage(), MONITOR_DETAILS_CACHE_KEY, userId, itemKey, data, {
          maxEntries: CACHE_LIMITS.monitorDetailsMaxEntries,
          maxBytes: CACHE_LIMITS.monitorDetailsMaxBytes,
          canWrite,
        })
      },
    }
  }, [userId, id, itemKey])

  return useCachedQuery<ReportMonitor | null>({
    queryKey: workspaceKeys.monitor(owner, id, locale),
    queryFn,
    enabled: signedIn && Boolean(id),
    persist,
  })
}

/** A monitor's runs, newest first, a page at a time. */
export function useMonitorRuns(monitorId: string) {
  const { owner, userId, signedIn } = useWorkspaceOwner()

  const queryFn = useCallback(() => listRuns(monitorId, { limit: RUNS_PAGE }), [monitorId])
  const persist = useMemo<PersistAdapter<MonitorRun[]> | undefined>(() => {
    if (!userId || !monitorId) return undefined
    return {
      read: () =>
        readAccountLruCache<MonitorRun[]>(
          browserStorage(),
          MONITOR_RUNS_CACHE_KEY,
          userId,
          monitorId,
          (v): v is MonitorRun[] => Array.isArray(v),
        ),
      write: (data, canWrite) => {
        // Persist only settled runs so a reload never shows stale running status.
        const settled = data.filter((r) => !isRunning(r))
        writeAccountLruCache(browserStorage(), MONITOR_RUNS_CACHE_KEY, userId, monitorId, settled, {
          maxEntries: CACHE_LIMITS.monitorRunsMaxEntries,
          maxBytes: CACHE_LIMITS.monitorRunsMaxBytes,
          canWrite,
        })
      },
    }
  }, [userId, monitorId])

  const first = useCachedQuery<MonitorRun[]>({
    queryKey: workspaceKeys.monitorRuns(owner, monitorId),
    queryFn,
    enabled: signedIn && Boolean(monitorId),
    persist,
  })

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
  const { owner, userId, signedIn } = useWorkspaceOwner()
  const itemKey = `${monitorId}:${runId}`

  const queryFn = useCallback(() => getRun(monitorId, runId), [monitorId, runId])
  const persist = useMemo<PersistAdapter<MonitorRunDetail | null> | undefined>(() => {
    if (!userId || !monitorId || !runId) return undefined
    return {
      read: () => readAccountLruCache<MonitorRunDetail | null>(browserStorage(), MONITOR_RUN_DETAILS_CACHE_KEY, userId, itemKey),
      write: (data, canWrite) => {
        if (!canWrite()) return
        // Never persist 404/deleted or in-flight running runs to browser storage.
        if (!data || isRunning(data)) {
          deleteAccountLruEntry(browserStorage(), MONITOR_RUN_DETAILS_CACHE_KEY, userId, itemKey)
          return
        }
        writeAccountLruCache(browserStorage(), MONITOR_RUN_DETAILS_CACHE_KEY, userId, itemKey, data, {
          maxEntries: CACHE_LIMITS.monitorRunDetailsMaxEntries,
          maxBytes: CACHE_LIMITS.monitorRunDetailsMaxBytes,
          canWrite,
        })
      },
    }
  }, [userId, monitorId, runId, itemKey])

  return useCachedQuery<MonitorRunDetail | null>({
    queryKey: workspaceKeys.monitorRun(owner, monitorId, runId),
    queryFn,
    enabled: signedIn && Boolean(monitorId) && Boolean(runId),
    persist,
  })
}

/** Cache invalidation and synchronization helpers for monitor mutations. */
export function useMonitorCacheActions() {
  const locale = useLocale()
  const { owner, userId } = useWorkspaceOwner()
  const client = useQueryClient()
  // Monitors and points on /usage change with these too (C7): the account's usage is read again.
  const { refresh: refreshUsage } = useAccount()
  const usageChanged = useCallback(() => {
    if (!DEMO_MODE) void refreshUsage()
  }, [refreshUsage])

  const onMonitorCreated = useCallback(
    (created: ReportMonitor) => {
      if (!owner) return
      client.setQueryData<ReportMonitor | null>(workspaceKeys.monitor(owner, created.id, locale), created)
      if (userId) {
        writeAccountLruCache(browserStorage(), MONITOR_DETAILS_CACHE_KEY, userId, `${created.id}:${locale}`, created, {
          maxEntries: CACHE_LIMITS.monitorDetailsMaxEntries,
          maxBytes: CACHE_LIMITS.monitorDetailsMaxBytes,
          canWrite: () => readSession()?.user.id === userId,
        })
      }
      // In the list at once: a card that made it (Ask AI) reads the list, and must not take it for deleted
      // while the list is read again.
      client.setQueriesData<MonitorList>({ queryKey: workspaceKeys.monitorsAll(owner) }, (prev) =>
        prev && Array.isArray(prev.monitors) && !prev.monitors.some((m) => m.id === created.id)
          ? { ...prev, monitors: [...prev.monitors, created], limits: created.status === "active" ? { ...prev.limits, used: prev.limits.used + 1 } : prev.limits }
          : prev,
      )
      void client.invalidateQueries({ queryKey: workspaceKeys.monitorsAll(owner) })
      usageChanged()
    },
    [client, owner, userId, locale, usageChanged],
  )

  const onMonitorUpdated = useCallback(
    (id: string) => {
      if (!owner) return
      if (userId && readSession()?.user.id === userId) {
        deleteAccountLruEntriesWhere(browserStorage(), MONITOR_DETAILS_CACHE_KEY, userId, (key) => key.startsWith(`${id}:`))
      }
      void client.invalidateQueries({ queryKey: workspaceKeys.monitorAnyLocale(owner, id) })
      void client.invalidateQueries({ queryKey: workspaceKeys.monitorsAll(owner) })
      usageChanged()
    },
    [client, owner, userId, usageChanged],
  )

  const onMonitorDeleted = useCallback(
    (id: string) => {
      if (!owner) return
      void client.cancelQueries({ queryKey: workspaceKeys.monitorsAll(owner) })
      client.setQueriesData<MonitorList>(
        { queryKey: workspaceKeys.monitorsAll(owner) },
        (prev) =>
          prev
            ? {
                ...prev,
                monitors: prev.monitors.filter((m) => m.id !== id),
                limits: { ...prev.limits, used: Math.max(0, prev.limits.used - 1) },
              }
            : prev,
      )
      client.removeQueries({ queryKey: workspaceKeys.monitorAnyLocale(owner, id) })
      client.removeQueries({ queryKey: workspaceKeys.monitorRuns(owner, id) })
      client.removeQueries({ queryKey: workspaceKeys.monitorRunAll(owner, id) })
      if (userId && readSession()?.user.id === userId) {
        const store = browserStorage()
        const canWrite = () => readSession()?.user.id === userId
        for (const loc of ["zh", "en"]) {
          if (!canWrite()) break
          const cached = readAccountLruCache<MonitorList>(store, MONITORS_LIST_CACHE_KEY, userId, loc, isMonitorList)
          if (cached) {
            writeAccountLruCache(
              store,
              MONITORS_LIST_CACHE_KEY,
              userId,
              loc,
              {
                ...cached.data,
                monitors: cached.data.monitors.filter((m) => m.id !== id),
                limits: { ...cached.data.limits, used: Math.max(0, cached.data.limits.used - 1) },
              },
              { maxEntries: 2, maxBytes: CACHE_LIMITS.monitorsListMaxBytes, canWrite },
            )
          }
        }
        if (canWrite()) {
          deleteAccountLruEntriesWhere(store, MONITOR_DETAILS_CACHE_KEY, userId, (key) => key.startsWith(`${id}:`))
          deleteAccountLruEntry(store, MONITOR_RUNS_CACHE_KEY, userId, id)
          deleteAccountLruEntriesWhere(store, MONITOR_RUN_DETAILS_CACHE_KEY, userId, (key) => key.startsWith(`${id}:`))
        }
      }
      void client.invalidateQueries({ queryKey: workspaceKeys.monitorsAll(owner) })
      usageChanged()
    },
    [client, owner, userId, usageChanged],
  )

  const onMonitorRan = useCallback(
    (id: string) => {
      if (!owner) return
      void client.invalidateQueries({ queryKey: workspaceKeys.monitorRuns(owner, id) })
      void client.invalidateQueries({ queryKey: workspaceKeys.monitorAnyLocale(owner, id) })
      void client.invalidateQueries({ queryKey: workspaceKeys.monitorsAll(owner) })
      usageChanged()
    },
    [client, owner, usageChanged],
  )

  return { onMonitorCreated, onMonitorUpdated, onMonitorDeleted, onMonitorRan }
}

/** How many intervals a tick that has not settled holds the next one back (usePoll). */
export const POLL_HOLD_TICKS = 3

/**
 * Calls `tick` every RUN_POLL_MS while `active`, e.g. to read a running run again until it is done.
 * Stops when `active` turns false and when the page goes away; skips a tick while the tab is hidden
 * and while the last one is still going (ticks do not overlap; one that never settles holds the next
 * back for POLL_HOLD_TICKS intervals only).
 */
export function usePoll(active: boolean, tick: () => unknown, every = RUN_POLL_MS) {
  const latest = useRef(tick)
  useEffect(() => {
    latest.current = tick
  })
  useEffect(() => {
    if (!active) return
    // One tick at a time: a slow one is not overlapped by the next (that one is skipped). One that
    // never settles (a request hung on a dropped connection) holds the poll for POLL_HOLD_TICKS ticks
    // at most; the next one is sent then.
    let busySince = 0
    let tickNo = 0
    const timer = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return
      if (busySince && Date.now() - busySince < every * POLL_HOLD_TICKS) return
      const mine = ++tickNo
      busySince = Date.now()
      void Promise.resolve()
        .then(() => latest.current())
        .catch(() => undefined)
        .finally(() => {
          if (tickNo === mine) busySince = 0
        })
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
