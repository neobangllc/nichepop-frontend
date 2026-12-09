"use client"

import { useCallback } from "react"
import { useQuery, type QueryKey } from "@tanstack/react-query"
import { useAccount } from "@/hooks/use-account"
import type { Resource } from "@/hooks/use-resource"
import { readSession } from "@/lib/auth"
import { DEMO_MODE } from "@/lib/demo"

export type CachedResource<T> = Resource<T> & {
  /**
   * True only after a live backend fetch has succeeded since this view mounted (never true while
   * showing only browser-persisted or stale in-memory cache). Gating/limit decisions must require `fresh`.
   */
  fresh: boolean
  /**
   * True once the post-mount backend fetch has settled (either succeeded or failed). Lets gating
   * views like /monitors/new stop waiting immediately on a fetch error even when cached data exists.
   */
  settled: boolean
}

export interface PersistAdapter<T> {
  read: () => { data: T; savedAt: number } | undefined
  write: (data: T, canWrite: () => boolean) => void
}

/**
 * Current workspace cache owner: user id when signed in, "demo" in DEMO_MODE, or "" when signed out.
 * Browser persistence should only be enabled for real signed-in users (`!DEMO_MODE && Boolean(user?.id)`).
 */
export function useWorkspaceOwner(): { ready: boolean; owner: string; userId: string; signedIn: boolean } {
  const { ready, isAuthenticated, user } = useAccount()
  if (DEMO_MODE) return { ready: true, owner: "demo", userId: "", signedIn: true }
  const userId = isAuthenticated ? user?.id || "" : ""
  return { ready, owner: userId, userId, signedIn: Boolean(userId) }
}

/**
 * One TanStack Query-backed workspace resource: shows cached data (memory or browser localStorage)
 * immediately with no loading flash, while revalidating from the backend in the background.
 */
export function useCachedQuery<T>({
  queryKey,
  queryFn,
  enabled,
  persist,
  staleTime = 0,
}: {
  queryKey: QueryKey
  queryFn: () => Promise<T>
  enabled: boolean
  persist?: PersistAdapter<T>
  staleTime?: number
}): CachedResource<T> {
  const { ready, userId } = useWorkspaceOwner()
  const active = enabled && ready

  const canWrite = useCallback(() => {
    if (DEMO_MODE || !userId) return false
    return readSession()?.user.id === userId
  }, [userId])

  const wrappedQueryFn = useCallback(async () => {
    const data = await queryFn()
    if (persist && !DEMO_MODE && userId) {
      persist.write(data, canWrite)
    }
    return data
  }, [queryFn, persist, userId, canWrite])

  const query = useQuery<T>({
    queryKey,
    queryFn: wrappedQueryFn,
    enabled: active,
    staleTime,
    initialData: () => (active && persist && !DEMO_MODE && userId ? persist.read()?.data : undefined),
    initialDataUpdatedAt: () => (active && persist && !DEMO_MODE && userId ? persist.read()?.savedAt : undefined),
  })

  const refetch = query.refetch
  const reload = useCallback(async () => {
    if (!active) return
    await refetch()
  }, [active, refetch])

  const refresh = useCallback(async () => {
    if (!active) return false
    const result = await refetch()
    return !result.isError
  }, [active, refetch])

  if (!enabled) {
    return { data: null, error: null, loading: false, fresh: false, settled: false, reload, refresh }
  }
  if (!ready) {
    return { data: null, error: null, loading: true, fresh: false, settled: false, reload, refresh }
  }

  const hasData = query.data !== undefined
  return {
    data: query.data !== undefined ? query.data : null,
    // Keep shown cached data if a background refetch fails; surface errors when nothing is cached yet.
    error: hasData ? null : (query.error ?? null),
    loading: query.isPending,
    fresh: DEMO_MODE ? hasData : query.isFetchedAfterMount && !query.isError,
    settled: DEMO_MODE ? hasData : query.isFetchedAfterMount,
    reload,
    refresh,
  }
}
