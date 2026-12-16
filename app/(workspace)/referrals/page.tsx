"use client"

// The template's referral center (app/(default)/(private)/(customer)/referrals)
// in NichePop's style: the same requests, request generations and
// background refreshes; only the presentation differs.

import { useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react"
import { QueryClientContext } from "@tanstack/react-query"
import { useLocale, useT } from "@/components/i18n/locale-provider"
import { AccountGate, AccountPage, Card, Metric, Notice, Pager, useAccountDate } from "@/components/account/ui"
import { buttonStyles, cardStyles, inputStyles } from "@/components/radar/ui"
import { usePageReturn } from "@/components/use-page-return"
import { useAccount } from "@/hooks/use-account"
import { workspaceKeys } from "@/lib/data/workspace-cache"
import {
  getCapabilities,
  getReferralCode,
  type CapabilitiesView,
  type ReferralCodeResult,
} from "@/lib/api"
import { getReferrals, type Referrals } from "@/lib/account"
import { formatPoints } from "@/lib/format"
import { REFERRAL_REWARD, inviteLinkIn } from "@/lib/referral-rewards"
import { readSession } from "@/lib/auth"
import {
  beginRequestGeneration,
  invalidateRequestGeneration,
  isCurrentRequestGeneration,
} from "@/lib/request-generation"
import {
  describeRequestFailure,
  idleResource,
  reconcileResourceRefresh,
  settleResource,
  startResourceRefresh,
  type RequestFailure,
  type ResourceState,
} from "@/lib/request-state"
import { cn } from "@/lib/utils"


const STATUS_STYLES: Record<string, string> = {
  pending: "bg-paper-3 text-body",
  activated: "bg-success-soft text-success",
  expired: "bg-paper-2 text-muted-foreground",
}

/** A failed request, in this page's words (the template's displayFailure), with the request ID for support. */
function FailureNotice({ failure, message, onRetry }: { failure: RequestFailure; message: string; onRetry?: () => void }) {
  const t = useT().referrals
  return (
    <Notice tone="error">
      <span>{message}</span>
      {failure.retryable && onRetry && (
        <button type="button" onClick={onRetry} className={cn(buttonStyles.secondary, "mt-2 h-8")}>
          {t.retry}
        </button>
      )}
    </Notice>
  )
}

/** Nothing to show in a cell: no deadline, not paid yet, a deleted account (task #55, item 7). */
const NONE = "-"

function StatusTag({ status, label, help }: { status: string; label: string; help?: string }) {
  return (
    <span title={help} className={cn("whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium", STATUS_STYLES[status] ?? STATUS_STYLES.pending)}>
      {label}
    </span>
  )
}

function Empty({ children }: { children: ReactNode }) {
  return <p role="status" className="text-sm text-muted-foreground">{children}</p>
}

export default function ReferralsPage() {
  const t = useT().referrals
  const locale = useLocale()
  const formatDate = useAccountDate()
  const { session, user } = useAccount()
  const client = useContext(QueryClientContext)
  const ownerId = user?.id || ""
  const readCached = <T,>(key: string, ...params: unknown[]): ResourceState<T> => {
    if (!client || !ownerId) return idleResource()
    const cached = client.getQueryData<T>(workspaceKeys.accountResource(ownerId, key, ...params))
    return cached !== undefined ? { status: "ready", data: cached, failure: null } : idleResource()
  }
  const sessionToken = session?.token || ""
  const [stateOwner, setStateOwner] = useState(sessionToken)
  const [capabilitiesState, setCapabilitiesState] = useState<ResourceState<CapabilitiesView>>(() => readCached<CapabilitiesView>("referral-capabilities"))
  const [codeState, setCodeState] = useState<ResourceState<ReferralCodeResult>>(() => readCached<ReferralCodeResult>("referral-code"))
  // The invitations and their totals come together (GET /referrals, task #55): the totals count the
  // points actually given, the signup reward included.
  const [listState, setListState] = useState<ResourceState<Referrals>>(() => readCached("referrals", 1))
  // Never keep another account's referral state across a direct account switch (even for one render).
  if (stateOwner !== sessionToken) {
    setStateOwner(sessionToken)
    setCodeState(readCached<ReferralCodeResult>("referral-code"))
    setListState(readCached("referrals", 1))
  }
  const [status, setStatus] = useState("")
  const [actionFailure, setActionFailure] = useState<RequestFailure | null>(null)
  const capabilitiesGenerationRef = useRef(0)
  const capabilitiesMountedRef = useRef(false)
  const codeGenerationRef = useRef(0)
  const listGenerationRef = useRef(0)
  const copyGenerationRef = useRef(0)
  const code = codeState.data
  // The link opens the invite page in the inviter's language (task #55, item 12).
  const link = code?.link ? inviteLinkIn(code.link, locale) : ""
  const stats = listState.data?.stats
  const items = listState.data?.items || []
  const page = listState.data?.page || 1
  const referralEnabled = capabilitiesState.status === "ready" && capabilitiesState.data.referral.enabled
  const referralDisabled = capabilitiesState.status === "ready" && !capabilitiesState.data.referral.enabled

  const loadCodeState = useCallback(async (token: string, background = false) => {
    if (readSession()?.token !== token) return
    const generation = beginRequestGeneration(codeGenerationRef)
    setCodeState((current) => startResourceRefresh(current, background || current.data !== null))
    const nextState = await settleResource(getReferralCode(token), "Referral link")
    if (readSession()?.token === token && isCurrentRequestGeneration(codeGenerationRef, generation)) {
      if (nextState.status === "ready" && client && ownerId && readSession()?.user.id === ownerId) {
        client.setQueryData(workspaceKeys.accountResource(ownerId, "referral-code"), nextState.data)
      }
      setCodeState((current) => reconcileResourceRefresh(current, nextState, background || current.data !== null))
    }
  }, [client, ownerId])

  const loadListState = useCallback(async (token: string, requestedPage = 1, background = false) => {
    if (readSession()?.token !== token) return
    const generation = beginRequestGeneration(listGenerationRef)
    setListState((current) => startResourceRefresh(current, background || current.data !== null))
    const nextState = await settleResource(getReferrals(token, requestedPage), "Referral history")
    if (readSession()?.token === token && isCurrentRequestGeneration(listGenerationRef, generation)) {
      if (nextState.status === "ready" && client && ownerId && readSession()?.user.id === ownerId) {
        client.setQueryData(workspaceKeys.accountResource(ownerId, "referrals", requestedPage), nextState.data)
      }
      setListState((current) => reconcileResourceRefresh(current, nextState, background || current.data !== null))
    }
  }, [client, ownerId])

  const load = useCallback(async (token: string, background = false, requestedPage = 1) => {
    await Promise.all([
      loadCodeState(token, background),
      loadListState(token, requestedPage, background),
    ])
  }, [loadCodeState, loadListState])

  const updateOnReturn = useCallback(() => {
    if (sessionToken && referralEnabled) void load(sessionToken, true, page)
  }, [sessionToken, referralEnabled, load, page])
  usePageReturn(updateOnReturn)

  const loadCapabilitiesState = useCallback(async () => {
    if (!capabilitiesMountedRef.current) return
    const generation = beginRequestGeneration(capabilitiesGenerationRef)
    setCapabilitiesState((current) => startResourceRefresh(current, current.data !== null))
    const nextState = await settleResource(getCapabilities(), "API capabilities")
    if (capabilitiesMountedRef.current && isCurrentRequestGeneration(capabilitiesGenerationRef, generation)) {
      if (nextState.status === "ready" && client && ownerId && readSession()?.user.id === ownerId) {
        client.setQueryData(workspaceKeys.accountResource(ownerId, "referral-capabilities"), nextState.data)
      }
      setCapabilitiesState((current) => reconcileResourceRefresh(current, nextState, current.data !== null))
    }
  }, [client, ownerId])

  useEffect(() => {
    capabilitiesMountedRef.current = true
    void loadCapabilitiesState()
    return () => {
      capabilitiesMountedRef.current = false
      invalidateRequestGeneration(capabilitiesGenerationRef)
    }
  }, [loadCapabilitiesState])

  useEffect(() => {
    if (!sessionToken || !referralEnabled) {
      invalidateRequestGeneration(codeGenerationRef)
      invalidateRequestGeneration(listGenerationRef)
      invalidateRequestGeneration(copyGenerationRef)
      setCodeState(idleResource())
      setListState(idleResource())
      setStatus("")
      setActionFailure(null)
      return
    }
    void load(sessionToken)
    return () => {
      invalidateRequestGeneration(codeGenerationRef)
      invalidateRequestGeneration(listGenerationRef)
      invalidateRequestGeneration(copyGenerationRef)
    }
  }, [sessionToken, referralEnabled, load])

  async function copyLink() {
    if (!code?.link) return
    const requestToken = sessionToken
    const generation = beginRequestGeneration(copyGenerationRef)
    setActionFailure(null)
    setStatus("")
    try {
      await navigator.clipboard.writeText(link)
      if (readSession()?.token === requestToken && isCurrentRequestGeneration(copyGenerationRef, generation)) {
        setStatus(t.copied)
      }
    } catch (error) {
      if (readSession()?.token === requestToken && isCurrentRequestGeneration(copyGenerationRef, generation)) {
        setActionFailure({ ...describeRequestFailure(error, "Clipboard access"), message: t.copyFailed, retryable: false })
      }
    }
  }

  const statusLabel = (value: string) =>
    value === "pending" ? t.pending : value === "activated" ? t.activated : value === "expired" ? t.expired : value
  const statusHelp = (value: string) =>
    value === "pending" ? t.pendingHelp : value === "activated" ? t.activatedHelp : value === "expired" ? t.expiredHelp : undefined

  return (
    <div className="radar-theme min-h-screen bg-radar-bg text-radar-text">
      <AccountPage title={t.title} intro={t.intro}>
        {capabilitiesState.status === "error" ? (
          <FailureNotice failure={capabilitiesState.failure} message={t.failed} onRetry={() => void loadCapabilitiesState()} />
        ) : referralDisabled ? (
          <Notice>{t.unavailable}</Notice>
        ) : null}

        <AccountGate page="referrals">
          {capabilitiesState.status !== "error" && !referralDisabled && (
            <>
              <Card title={t.link}>
                {code ? (
                  <div className="space-y-3">
                    <label className="sr-only" htmlFor="referral-link">{t.shareLink}</label>
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <input
                        id="referral-link"
                        type="text"
                        readOnly
                        value={link}
                        onFocus={(event) => event.currentTarget.select()}
                        className={cn(inputStyles, "min-w-0 flex-1 font-mono text-xs")}
                      />
                      <button type="button" disabled={!code.link} onClick={() => void copyLink()} className={cn(buttonStyles.primary, "h-10 shrink-0")}>
                        {t.copy}
                      </button>
                    </div>
                    {!code.link && <Notice tone="error">{t.missingLink}</Notice>}
                  </div>
                ) : codeState.status === "error" ? (
                  <FailureNotice failure={codeState.failure} message={t.failed} onRetry={() => session && void loadCodeState(session.token)} />
                ) : (
                  <Empty>{codeState.status === "loading" ? t.loadingLink : t.emptyLink}</Empty>
                )}

                <table className="mt-5 w-full text-sm">
                  <caption className="mb-2 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t.rewards}</caption>
                  <thead>
                    <tr className="border-b border-border text-left text-xs text-muted-foreground">
                      <th scope="col" className="py-2 font-medium">{t.rewardUnit}</th>
                      <th scope="col" className="py-2 text-right font-medium">{t.you}</th>
                      <th scope="col" className="py-2 text-right font-medium">{t.friend}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border tabular-nums">
                    <tr>
                      <th scope="row" className="py-2 text-left font-normal text-body">{t.signup}</th>
                      <td className="py-2 text-right font-semibold text-foreground">+{REFERRAL_REWARD.signup.you}</td>
                      <td className="py-2 text-right font-semibold text-foreground">+{REFERRAL_REWARD.signup.friend}</td>
                    </tr>
                    <tr>
                      <th scope="row" className="py-2 text-left font-normal text-body">{t.payment}</th>
                      <td className="py-2 text-right font-semibold text-foreground">+{REFERRAL_REWARD.payment.you}</td>
                      <td className="py-2 text-right font-semibold text-foreground">+{REFERRAL_REWARD.payment.friend}</td>
                    </tr>
                  </tbody>
                </table>
                <p className="mt-2 text-xs text-muted-foreground">{t.rewardNote}</p>

                {(status || actionFailure) && (
                  <div className="mt-4">
                    {status && <Notice tone="success">{status}</Notice>}
                    {actionFailure && <Notice tone="error">{actionFailure.message}</Notice>}
                  </div>
                )}
              </Card>

              <section aria-labelledby="referral-stats">
                <h2 id="referral-stats" className="mb-3 text-sm font-semibold text-foreground">{t.stats}</h2>
                {stats ? (
                  <div className="flex flex-col gap-3 sm:flex-row">
                    <Metric label={t.total} value={formatPoints(stats.total_referred)} />
                    <Metric label={t.activated} value={formatPoints(stats.activated)} />
                    <Metric label={t.credits} value={formatPoints(stats.total_reward_credits)} />
                  </div>
                ) : listState.status === "error" ? null : (
                  <Empty>{listState.status === "loading" ? t.loadingStats : t.emptyStats}</Empty>
                )}
              </section>

              <section aria-labelledby="referral-history">
                <h2 id="referral-history" className="mb-3 text-sm font-semibold text-foreground">{t.history}</h2>
                {listState.status === "error" && (
                  <div className="mb-3">
                    <FailureNotice failure={listState.failure} message={t.failed} onRetry={() => session && void loadListState(session.token, page)} />
                  </div>
                )}
                {items.length > 0 ? (
                  <div className={cn(cardStyles, "overflow-hidden")}>
                    {/* Phones: one card per friend (task #55, item 17); wider screens: the table. */}
                    <ul className="divide-y divide-border text-sm sm:hidden" aria-busy={listState.status === "loading"}>
                      {items.map((item) => (
                        <li key={item.id} className="space-y-1.5 px-4 py-3">
                          <div className="flex items-center justify-between gap-3">
                            <span className="min-w-0 truncate text-foreground">{item.invitee_email || NONE}</span>
                            <span className="shrink-0 font-semibold tabular-nums text-foreground">+{formatPoints(item.reward_credits)}</span>
                          </div>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                            <StatusTag status={item.status} label={statusLabel(item.status)} help={statusHelp(item.status)} />
                            <span>{t.joined} {formatDate(item.created_at)}</span>
                            <span>{t.deadline} {item.expires_at ? formatDate(item.expires_at) : NONE}</span>
                            {item.activated_at && <span>{t.activatedAt} {formatDate(item.activated_at)}</span>}
                          </div>
                        </li>
                      ))}
                    </ul>
                    <div className="hidden overflow-x-auto sm:block" aria-busy={listState.status === "loading"}>
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="border-b border-border text-left text-xs text-muted-foreground">
                            <th className="px-4 py-2.5 font-medium">{t.person}</th>
                            <th className="px-2 py-2.5 font-medium">{t.state}</th>
                            <th className="whitespace-nowrap px-2 py-2.5 text-right font-medium">{t.credits}</th>
                            <th className="px-2 py-2.5 font-medium">{t.joined}</th>
                            <th className="px-2 py-2.5 font-medium">{t.deadline}</th>
                            <th className="px-4 py-2.5 font-medium">{t.activatedAt}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {items.map((item) => (
                            <tr key={item.id}>
                              <td className="max-w-[14rem] px-4 py-2.5">
                                <span className="block truncate text-foreground">{item.invitee_email || NONE}</span>
                              </td>
                              <td className="px-2 py-2.5">
                                <StatusTag status={item.status} label={statusLabel(item.status)} help={statusHelp(item.status)} />
                              </td>
                              <td className="px-2 py-2.5 text-right tabular-nums text-foreground">{formatPoints(item.reward_credits)}</td>
                              <td className="px-2 py-2.5 tabular-nums text-muted-foreground">{formatDate(item.created_at)}</td>
                              <td className="px-2 py-2.5 tabular-nums text-muted-foreground">{item.expires_at ? formatDate(item.expires_at) : NONE}</td>
                              <td className="px-4 py-2.5 tabular-nums text-muted-foreground">{item.activated_at ? formatDate(item.activated_at) : NONE}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <Pager
                      page={page}
                      limit={listState.data?.limit || 20}
                      total={listState.data?.total || 0}
                      loading={listState.status === "loading"}
                      onPage={(next) => session && void loadListState(session.token, next)}
                    />
                  </div>
                ) : listState.status !== "error" ? (
                  <Empty>{listState.status === "loading" ? t.loadingList : t.emptyList}</Empty>
                ) : null}
              </section>
            </>
          )}
        </AccountGate>
      </AccountPage>
    </div>
  )
}
