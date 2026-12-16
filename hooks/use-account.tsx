"use client"

// YOURS. The signed-in account for every NichePop page, on the template's
// session (lib/auth.ts): who is signed in, their plan and points (GET
// /usage). A 401 from any call clears the session, and pages fall back to
// the signed-out state; when the reader did not sign out themselves, `expired`
// turns on and components/auth/session-expired-dialog.tsx says so, once.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { logout } from "@/lib/api"
import { keepLapsedDraft, tabStorage } from "@/lib/data/lapsed-draft"
import { homeAfterSignOut } from "@/lib/sign-out"
import { expiredBetween, readExpiredUser, readSession, readSessionExpired, SESSION_EVENT, SESSION_KEY, writeSession, type AuthSession, type SessionUser } from "@/lib/auth"
import { getUsage, planTier, type PlanId, type Usage } from "@/lib/account"
import { browserStorage, readUsageCache, writeUsageCache } from "@/lib/data/workspace-cache"
import { DEMO_MODE } from "@/lib/demo"
import { LEGACY_TOKEN_KEY, LEGACY_USER_KEY } from "@/lib/storageKeys"

type AccountContextValue = {
  /** False until the browser session has been read (first client render). */
  ready: boolean
  session: AuthSession | null
  user: SessionUser | null
  isAuthenticated: boolean
  /** The plan and this billing period's use (backend #210); may be hydrated from browser cache for display while refreshing. */
  usage: Usage | null
  /** True only after a live GET /usage response has succeeded for the current session (never true for browser-cached usage). */
  usageFresh: boolean
  /** Why usage could not be loaded, until the next successful load. */
  usageError: unknown
  plan: PlanId
  /** Reloads usage, e.g. after a payment or an AI task. */
  refresh: () => Promise<void>
  signOut: () => Promise<void>
  /** The session expired under the reader (a 401, or its time ran out) and they have not dismissed the notice or signed in again. */
  expired: boolean
  /** The reader closed the "登录已过期" notice: it is not shown again for this expiry. */
  dismissExpired: () => void
  /**
   * Signed out because the session expired, not signed in or out since (lib/auth.ts SESSION_EXPIRED_KEY,
   * kept across reloads): the reader has an account, so the page asks them to sign in, not to try as a guest.
   */
  lapsed: boolean
  /** While `lapsed`: the account whose session expired ("" when not known). Another account signing in gets nothing of it. */
  lapsedUser: string
}

const AccountContext = createContext<AccountContextValue | undefined>(undefined)

type Loaded = { owner: string; usage: Usage | null; error: unknown }

export function AccountProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false)
  const [session, setSession] = useState<AuthSession | null>(null)
  const [loaded, setLoaded] = useState<Loaded>({ owner: "", usage: null, error: null })
  const generation = useRef(0)
  const [expired, setExpired] = useState(false)
  const [lapsed, setLapsed] = useState(false)
  const [lapsedUser, setLapsedUser] = useState("")
  // The session the page last had, and whether the reader is signing out (no "expired" notice then).
  const current = useRef<AuthSession | null>(null)
  const signingOut = useRef(false)

  useEffect(() => {
    // The old sign-in's token no longer works with the API; don't keep it around.
    try {
      window.localStorage.removeItem(LEGACY_TOKEN_KEY)
      window.localStorage.removeItem(LEGACY_USER_KEY)
    } catch {
      // Storage blocked or unavailable.
    }
    const sync = () => {
      const next = readSession()
      const previous = current.current
      current.current = next
      // Signed in (again): the notice of an earlier expiry has done its job.
      if (next) setExpired(false)
      else if (expiredBetween(previous, next, signingOut.current)) setExpired(true)
      setLapsed(!next && readSessionExpired())
      setLapsedUser(next ? "" : readExpiredUser())
      setSession((prev) => {
        if (prev === next) return prev
        if (prev && next && prev.token === next.token && prev.user.id === next.user.id && prev.expires_at === next.expires_at) return prev
        return next
      })
    }
    const onStorage = (event: StorageEvent) => {
      // Ignore unrelated workspace cache writes from other tabs so they don't re-render AccountProvider.
      if (event.key !== null && event.key !== SESSION_KEY) return
      sync()
    }
    sync()
    setReady(true)
    window.addEventListener("storage", onStorage)
    window.addEventListener(SESSION_EVENT, sync)
    return () => {
      window.removeEventListener("storage", onStorage)
      window.removeEventListener(SESSION_EVENT, sync)
    }
  }, [])

  const token = session?.token || ""
  const userId = session?.user.id || ""
  const refresh = useCallback(async () => {
    if (!token) return
    const current = ++generation.current
    try {
      const usage = await getUsage(token)
      if (generation.current === current) {
        setLoaded({ owner: token, usage, error: null })
        if (!DEMO_MODE && userId) {
          writeUsageCache(browserStorage(), userId, usage, () => readSession()?.user.id === userId)
        }
      }
    } catch (error) {
      // A 401 has already cleared the session. Otherwise keep what was shown.
      if (generation.current === current) setLoaded((previous) => ({ owner: token, usage: previous.owner === token ? previous.usage : null, error }))
    }
  }, [token, userId])

  useEffect(() => {
    void refresh()
    return () => {
      generation.current++
    }
  }, [refresh])

  const signOut = useCallback(async () => {
    signingOut.current = true
    const current = readSession()
    // Revokes the token on the API; this browser is signed out either way.
    if (current) await logout(current.token).catch(() => undefined)
    writeSession(null)
    // The unsent question kept in this tab belongs to the account that left (lib/data/lapsed-draft.ts).
    keepLapsedDraft(tabStorage(), "", "")
    // Off the page the previous account was on: to the home page, replacing it in the history (lib/sign-out.ts).
    if (typeof window !== "undefined") window.location.replace(homeAfterSignOut(document.cookie))
  }, [])

  const dismissExpired = useCallback(() => setExpired(false), [])

  // Another account's usage is never shown, even for a moment after switching.
  // Before the first live GET /usage returns, hydrate display-only usage from this account's browser cache.
  const freshUsage = token && loaded.owner === token ? loaded.usage : null
  const cachedUsage = useMemo(() => {
    if (DEMO_MODE || !ready || !userId || freshUsage) return null
    return readUsageCache(browserStorage(), userId)?.data ?? null
  }, [ready, userId, freshUsage])
  const usage = freshUsage ?? cachedUsage
  const usageFresh = Boolean(freshUsage)
  const usageError = token && loaded.owner === token ? loaded.error : null
  const value = useMemo<AccountContextValue>(() => ({
    ready,
    session,
    user: session?.user ?? null,
    isAuthenticated: !!session,
    usage,
    usageFresh,
    usageError,
    plan: planTier(usage?.plan),
    refresh,
    signOut,
    expired,
    dismissExpired,
    lapsed,
    lapsedUser,
  }), [ready, session, usage, usageFresh, usageError, refresh, signOut, expired, dismissExpired, lapsed, lapsedUser])

  return <AccountContext.Provider value={value}>{children}</AccountContext.Provider>
}

export function useAccount(): AccountContextValue {
  const value = useContext(AccountContext)
  if (!value) throw new Error("useAccount must be used inside AccountProvider")
  return value
}
