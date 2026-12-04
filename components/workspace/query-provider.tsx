"use client"

import { useState, type ReactNode } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"

/**
 * TanStack Query for the workspace (frontend#65): data read from the API is kept and shared, so a
 * page opened again shows what it had while it reads the newest. So far only the sidebar's
 * conversation list uses it (components/workspace/chat-store.tsx); the other pages move one by one.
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
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}
