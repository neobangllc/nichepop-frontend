"use client"

// YOURS. One account API resource for the signed-in session; the same rules as
// the template's useConsoleResource (components/console-kit.tsx): results of
// an older session or an older request are dropped, and a background refresh
// keeps the shown data when it fails for a passing reason.
// When `cacheKey` is given, keeps an in-memory TanStack Query copy scoped to the
// signed-in account so switching between workspace pages shows the last data at
// once while revalidating in the background (never persisted to localStorage).

import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react"
import { QueryClientContext } from "@tanstack/react-query"
import { useAccount } from "@/hooks/use-account"
import { readSession } from "@/lib/auth"
import { workspaceKeys } from "@/lib/data/workspace-cache"
import { describeRequestFailure } from "@/lib/request-state"
import { retainEqualData } from "@/lib/resource-data"

type Result<T> = { scope: string; data: T | null; loading: boolean; fresh: boolean; error: unknown }

export function useAccountResource<T>(
  token: string,
  loader: (token: string) => Promise<T>,
  initialData?: (token: string) => T | null,
  cacheKey?: readonly unknown[],
) {
  const client = useContext(QueryClientContext)
  const { user } = useAccount()
  const ownerId = user?.id || ""
  const cacheKeyId = cacheKey ? JSON.stringify(cacheKey) : ""
  const scope = token ? `${token}:${cacheKeyId}` : ""
  const queryKey = useMemo(
    () => (cacheKey && ownerId ? workspaceKeys.accountResource(ownerId, String(cacheKey[0] ?? ""), ...cacheKey.slice(1)) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ownerId, cacheKeyId],
  )

  const readCached = useCallback(
    (forToken: string): T | null => {
      if (!forToken) return null
      if (client && queryKey) {
        const cached = client.getQueryData<T>(queryKey)
        if (cached !== undefined) return cached
      }
      return initialData?.(forToken) ?? null
    },
    [client, queryKey, initialData],
  )

  const [result, setResult] = useState<Result<T>>(() => {
    const cached = readCached(token)
    return { scope, data: cached, loading: Boolean(token) && cached === null, fresh: false, error: null }
  })
  const generation = useRef(0)

  const refresh = useCallback(async (background = false) => {
    if (!token || readSession()?.token !== token) return
    const current = ++generation.current
    const cached = readCached(token)
    const effectiveBackground = background || cached !== null
    setResult((previous) => {
      if (background && previous.scope === scope && previous.data !== null) return previous
      const data = previous.scope === scope && previous.data !== null ? previous.data : cached
      return { scope, data, loading: data === null, fresh: previous.scope === scope ? previous.fresh : false, error: null }
    })
    try {
      const data = await loader(token)
      if (generation.current !== current || readSession()?.token !== token) return
      let stableData: T = data
      setResult((previous) => {
        const stable = retainEqualData(previous.scope === scope ? previous.data : null, data)
        stableData = stable
        return previous.scope === scope && previous.data === stable && !previous.loading && previous.fresh && previous.error === null
          ? previous
          : { scope, data: stable, loading: false, fresh: true, error: null }
      })
      if (client && queryKey && readSession()?.user.id === ownerId) {
        client.setQueryData<T>(queryKey, stableData)
      }
    } catch (error) {
      if (generation.current !== current || readSession()?.token !== token) return
      setResult((previous) =>
        effectiveBackground && previous.scope === scope && previous.data !== null && describeRequestFailure(error, "Account").retryable
          ? { ...previous, loading: false }
          : { scope, data: null, loading: false, fresh: false, error },
      )
    }
  }, [loader, token, scope, readCached, client, queryKey, ownerId])

  const revalidate = useCallback(() => refresh(true), [refresh])

  useEffect(() => {
    const counter = generation
    void refresh()
    return () => {
      counter.current++
    }
  }, [refresh])

  const fallback = readCached(token)
  const view = result.scope === scope ? result : { data: fallback, error: null, loading: Boolean(token) && fallback === null, fresh: false }
  return { data: view.data, error: view.error, loading: view.loading, fresh: view.fresh, refresh, revalidate }
}
