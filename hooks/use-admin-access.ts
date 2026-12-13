"use client"

import { useQuery } from "@tanstack/react-query"
import { useAccount } from "@/hooks/use-account"
import { ApiError } from "@/lib/api"
import { getOperatorAuthorization } from "@/lib/operations-api"

export type AdminAccessStatus =
  | "checking"
  | "unauthenticated"
  | "forbidden"
  | "error"
  | "authorized"

export function useAdminAccess() {
  const { ready, isAuthenticated, session, user } = useAccount()
  const token = session?.token || ""

  const query = useQuery({
    queryKey: ["admin-access", user?.id || "", token],
    queryFn: ({ signal }) => getOperatorAuthorization(token, signal),
    enabled: ready && isAuthenticated && Boolean(token),
    staleTime: 60_000,
    retry: (failureCount, error) => {
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) return false
      return failureCount < 1
    },
  })

  let status: AdminAccessStatus = "checking"
  if (!ready) {
    status = "checking"
  } else if (!isAuthenticated || !token) {
    status = "unauthenticated"
  } else if (query.isPending) {
    status = "checking"
  } else if (query.isError) {
    status = query.error instanceof ApiError && query.error.status === 403 ? "forbidden" : "error"
  } else if (query.data?.authorized) {
    status = "authorized"
  } else {
    status = "forbidden"
  }

  return {
    status,
    token,
    user,
    error: query.error ?? null,
    refetch: query.refetch,
  }
}
