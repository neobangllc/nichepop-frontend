"use client"

import { useEffect, useState, type ReactNode } from "react"
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query"
import { useAccount } from "@/hooks/use-account"
import { browserStorage, forgetWorkspaceCaches } from "@/lib/data/workspace-cache"
import { DEMO_MODE } from "@/lib/demo"

/**
 * Keeps TanStack Query and browser workspace caches strictly isolated per signed-in account:
 * signing out or switching accounts (including in another tab via storage events) immediately
 * drops all cached data belonging to any other account.
 */
function WorkspaceCacheGuard() {
  const { ready, isAuthenticated, user } = useAccount()
  const client = useQueryClient()
  const owner = !DEMO_MODE && isAuthenticated ? user?.id || "" : ""

  useEffect(() => {
    if (!DEMO_MODE && ready) {
      forgetWorkspaceCaches(client, browserStorage(), owner)
    }
  }, [client, ready, owner])

  return null
}

/**
 * TanStack Query for the workspace (frontend#65): data read from the API is kept and shared, so a
 * page opened again or reloaded shows what it had while it reads the newest in the background.
 */
export function QueryProvider({ children }: { children: ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          // One more try after a failure, not three: a list that cannot be read says so soon.
          queries: { retry: 1 },
        },
      }),
  )
  return (
    <QueryClientProvider client={client}>
      <WorkspaceCacheGuard />
      {children}
    </QueryClientProvider>
  )
}
