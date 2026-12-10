"use client"

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { ArrowUp, Bot, CalendarClock, Check, Copy, ExternalLink, Eye, Lightbulb, Loader2, Map, Package, RotateCcw, Search, Send, Share2, Sparkles, Square, Trash2, type LucideIcon } from "lucide-react"
import { Markdown } from "@/components/chat/markdown"
import { MonitorOfferCard } from "@/components/chat/monitor-offer-card"
import { RunCard, RunNotices, RunSteps, RunWaiting, usePricing } from "@/components/chat/run-steps"
import { CopyDiagnostics, diagnosticsOf } from "@/components/workspace/diagnostics"
import { sourceKey } from "@/lib/data/sources"
import { useLocale, useT } from "@/components/i18n/locale-provider"
import { usePoints } from "@/components/monitors/use-plan"
import { NewMonitorLink } from "@/components/report-monitors/monitor-limit"
import { PricingModal } from "@/components/pricing-modal"
import { ReportView } from "@/components/radar/report-view"
import { buttonStyles, cardStyles } from "@/components/radar/ui"
import { EmptyState } from "@/components/workspace/resource-states"
import { useAccount } from "@/hooks/use-account"
import { ApiError } from "@/lib/api"
import { DEMO_MODE } from "@/lib/demo"
import { useAuthGate } from "@/hooks/use-auth-gate"
import { requestedByLabel } from "@/lib/requested-by"
import { useFeishuBinding, useReportMonitors } from "@/hooks/use-report-monitors"
import { useChatStore } from "@/components/workspace/chat-store"
import { cancelRun, createConversation, getConversation, resumeRun, streamMessage, type StreamOptions } from "@/lib/api/agent"
import { useQueryClient } from "@tanstack/react-query"
import { useWorkspaceOwner } from "@/hooks/use-cached-query"
import { forgetReportsFromCache } from "@/hooks/use-daily-reports"
import { useReportActions, type ReportActionError } from "@/hooks/use-report-actions"
import { useReportCards } from "@/hooks/use-report-cards"
import { usePageShown } from "@/hooks/use-page-shown"
import { failureCode } from "@/lib/api/report-list"
import { askBlockedBy, currentRunId, offerOpen, type CardView } from "@/lib/data/report-card"
import { shareReport, streamReport } from "@/lib/api/reports"
import { heldPoints, runError } from "@/lib/data/run-error"
import { offerMonitorView } from "@/lib/data/ask-intents"
import { SCHEDULE_EXAMPLE, applyRunEvent, isHiddenReply, isOffer, isRunMessage, newMessageId, newRun, titleFromQuestion, type ChatMessage, type RunError, type RunMessage } from "@/lib/data/chat"
import type { RunKind } from "@/lib/data/run-followers"
import { foundNothing, type ReportMonitor } from "@/lib/api/report-monitors"
import { PUBLIC_DELAY_HOURS } from "@/lib/data/radar"
import { OFFERED_KINDS, REPORT_PLANS, switchableKinds } from "@/lib/data/reports"
import { cn } from "@/lib/utils"
import type { RadarReport, ReportKind } from "@/lib/types"

const KIND_ICONS: Record<ReportKind, LucideIcon> = { keyword: Search, idea: Lightbulb, product: Package, market: Map }

type OfferMessage = Extract<ChatMessage, { type: "offer" }>
type TextMessage = Extract<ChatMessage, { type: "text" }>
type ReportMessage = Extract<ChatMessage, { role: "report" }>
type FollowUpMessage = Extract<ChatMessage, { type: "followup" }>

const requestId = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `req-${Date.now()}-${Math.random().toString(36).slice(2)}`)

export default function AskPage() {
  return (
    <Suspense>
      <ChatWorkspace />
    </Suspense>
  )
}

/** Chat with the analyst. Reports are suggestions inside the conversation; anything can be added to monitors from here. */
function ChatWorkspace() {
  const searchParams = useSearchParams()
  const router = useRouter()
  const t = useT()
  const ta = t.ask
  const { ready, isAuthenticated } = useAccount()
  const { gate, dialog } = useAuthGate()
  const { conversations, updateConversation, openConversation, peekCachedConversation, spent, followRun, isFollowing, forgetReports, reloadConversation } = useChatStore()
  const pricing = usePricing()

  const [draft, setDraft] = useState("")
  const [composerError, setComposerError] = useState<RunError | null>(null)
  const [showPricing, setShowPricing] = useState(false)
  const bottomRef = useRef<HTMLDivElement>(null)
  const handledQuery = useRef<string | null>(null)
  const starting = useRef(false)

  // The open chat lives in the URL (?c=), so the sidebar and links can point at it.
  const activeId = searchParams.get("c")
  const activeRef = useRef(activeId)
  useEffect(() => {
    activeRef.current = activeId
  }, [activeId])
  const found = conversations.find((c) => c.id === activeId) ?? null
  // The conversation the link names that could not be read: `gone` when the backend says there is no
  // such conversation (404); otherwise the network or the service failed, and it is still there.
  const [missing, setMissing] = useState<{ id: string; gone: boolean } | null>(null)
  const [attempt, setAttempt] = useState(0)
  const failed = missing?.id === activeId ? missing : null
  // A saved conversation shows once its messages are here, or immediately from this account's browser cache while refreshing.
  const needsCachedActive = !DEMO_MODE && ready && isAuthenticated && Boolean(activeId) && (!found || Boolean(found.remote)) && !failed?.gone
  const cachedActive = useMemo(
    () => (needsCachedActive && activeId ? peekCachedConversation(activeId) : null),
    [needsCachedActive, activeId, peekCachedConversation],
  )
  const liveActive = found && !found.remote ? found : null
  const active = liveActive ?? (failed?.gone ? null : cachedActive)
  // While showing browser-cached messages before live backend data arrives, the chat is strictly read-only:
  // prevents acting on stale offers/buttons (which could duplicate charges) and prevents local mutations
  // from masking the incoming live conversation snapshot.
  const showingCached = Boolean(!liveActive && active)
  useEffect(() => {
    if (!activeId || DEMO_MODE || !ready || !isAuthenticated) return
    let stale = false
    openConversation(activeId).catch((error: unknown) => {
      if (stale) return
      // 404, or 400 for a link whose id is not one: there is no such conversation for this account.
      const gone = error instanceof ApiError && (error.status === 404 || error.status === 400)
      if (!gone) console.warn("[nichepop] opening a conversation failed", error)
      setMissing({ id: activeId, gone })
    })
    return () => {
      stale = true
    }
  }, [activeId, ready, isAuthenticated, openConversation, attempt])
  // Opening: a saved conversation whose messages are on their way, or one the list has not brought yet.
  const opening = !DEMO_MODE && Boolean(activeId) && !active && !failed && isAuthenticated
  // The ledger balance from the server (GET /usage), the same number /credits shows.
  // Gating (OfferCard) uses `freshBalance` so cached balance never blocks or approves spending.
  const { balance, freshBalance } = usePoints(spent)
  // A monitor card shows the monitor made from it as the backend has it; a fresh list says how it is now.
  const monitorQuery = useReportMonitors()
  const monitorList = useMemo(() => ({ monitors: monitorQuery.data?.monitors ?? NO_MONITORS, fresh: monitorQuery.fresh }), [monitorQuery.data, monitorQuery.fresh])
  // Each report card shows its report as the backend has it (lib/data/report-card.ts).
  const cards = useReportCards(active?.messages)
  // Step two of the skeleton: a report being written runs on its own and takes nothing from the
  // conversation, which can go on. Only one reply at a time: while one is being written the box, Send and
  // the follow-ups wait (the backend answers 409 BUSY to a second one), and the line under the box says so.
  // Reports can be started, stopped and generated again meanwhile.
  const runningReply = active?.messages.find((m): m is RunMessage => m.role === "ai" && m.type === "text" && m.status === "running")
  const blockedBy = active ? askBlockedBy(active.messages) : null
  const client = useQueryClient()
  const { owner, userId } = useWorkspaceOwner()
  // Stopping a report or generating it again, as on the Reports page; one gone meanwhile is forgotten.
  const acts = useReportActions((report) => {
    forgetReports([{ id: report.id, runId: report.run_id }])
    forgetReportsFromCache(client, owner, userId, [report.id], report.run_id ? [report.run_id] : [])
  })
  // With flat prices (backend #94) a reply or a report costs one price: there is no per-task cap to show.
  const cap = pricing && !pricing.flat ? pricing.task_cap : null

  // Follow the conversation as it grows: new messages, steps, text, and how a run ended.
  const tail = active?.messages.at(-1)
  const progress = `${active?.messages.length ?? 0}:${tail && isRunMessage(tail) ? `${tail.status}:${tail.steps.length}` : ""}:${tail?.role === "ai" && tail.type === "text" ? tail.text.length : 0}`
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" })
  }, [progress])

  /** Follows a run into the message it writes: once for the whole workspace (components/workspace/chat-store.tsx). */
  const follow = useCallback(
    (conversationId: string, messageId: string, start: (options: StreamOptions, after?: string) => Promise<void>, onDeleted?: (error: RunError) => void, kind?: RunKind) =>
      followRun(conversationId, messageId, start, runError, onDeleted, kind),
    [followRun],
  )

  // A run still going when the conversation was opened (a reload, another tab): read its events again
  // from the start, so its steps and text come back and the reply or report arrives here when it is done.
  // One already being read (this visit started it, or the page was left and opened again) is not read twice.
  const pending = active?.messages.find((m): m is RunMessage => isRunMessage(m) && m.status === "running" && Boolean(m.runId) && !isFollowing(m.id))
  // A tab in the background, opened there too, holds no streams: these wait until it is shown.
  const shown = usePageShown()
  useEffect(() => {
    if (!shown || !active || !pending?.runId || isFollowing(pending.id)) return
    const runId = pending.runId
    void follow(active.id, pending.id, (options, after) => resumeRun(runId, options, after), undefined, pending.role === "report" ? "report" : "reply")
  }, [shown, active, pending, follow, isFollowing])

  // A card's report being written that this page does not follow yet (opened again, generated again
  // here or elsewhere): its run is read from the start, so its lookups show and the card hears at once
  // when it ends. Each run once; when it ends the report is read again (chat-store), which settles it.
  // Run id → its conversation: reloading a conversation (its readings closed) forgets that conversation's
  // runs, so the cards the backend sends are followed again.
  const followed = useRef(new globalThis.Map<string, string>())
  // Cards whose report is being written, with its run: "message:run" each, in order.
  // Only on the conversation as the backend has it (not this browser's copy shown while it loads), and
  // only the run a fresh read of the report names (the card's own may be an earlier one).
  // "message:run:the run being read on the card now, if any", each, in order.
  const toFollow = (liveActive?.messages ?? [])
    .flatMap((m) => {
      if (m.role !== "report") return []
      const view = cards.views.get(m.id)
      const runId = view && view.kind === "report" && view.status === "generating" ? currentRunId(m, cards.liveOf(m)) : undefined
      return runId ? [`${m.id}\u0000${runId}\u0000${isFollowing(m.id) ? (m.runId ?? "") : "-"}`] : []
    })
    .join("\u0001")
  const activeConversation = liveActive?.id
  useEffect(() => {
    if (!shown || !activeConversation || !toFollow) return
    for (const pair of toFollow.split("\u0001")) {
      const [messageId, runId, reading] = pair.split("\u0000")
      if (followed.current.has(runId)) continue
      // The card is being read already: this very run (started here) is not read twice; an earlier
      // one is let finish, and this run is read once it has (the key changes then).
      if (reading !== "-") {
        if (reading === runId) followed.current.set(runId, activeConversation)
        continue
      }
      followed.current.set(runId, activeConversation)
      updateConversation(activeConversation, (messages) => messages.map((m) => (m.id === messageId && m.role === "report" ? { ...m, ...newRun(), runId } : m)))
      void follow(activeConversation, messageId, (options, after) => resumeRun(runId, options, after), undefined, "report")
    }
  }, [shown, activeConversation, toFollow, follow, updateConversation])

  // Far back in the queue (backend #156): the backend only tells a run its place again once it is
  // among the first 10, so until then the open conversation reads it every 15 seconds. A place only
  // goes down (see applyRunEvent), so a read that lands late changes nothing.
  // A report's place comes with the report (read by id, lib/data/report-card.ts); this is the reply's.
  const farBack = !DEMO_MODE && active && runningReply?.runId && (runningReply.queuePosition ?? 0) > FAR_IN_QUEUE ? { conversationId: active.id, messageId: runningReply.id, runId: runningReply.runId } : null
  const farConversation = farBack?.conversationId
  const farMessage = farBack?.messageId
  const farRun = farBack?.runId
  useEffect(() => {
    if (!farConversation || !farMessage || !farRun) return
    let stale = false
    const timer = setInterval(() => {
      getConversation(farConversation)
        .then((detail) => {
          const place = detail.active_run?.id === farRun && detail.active_run.status === "queued" ? detail.active_run.queue_position : undefined
          if (stale || !place) return
          updateConversation(farConversation, (messages) => applyRunEvent(messages, farMessage, { id: "", type: "run.queued", data: { run_id: farRun, position: place } }))
        })
        .catch(() => {})
    }, QUEUE_READ_MS)
    return () => {
      stale = true
      clearInterval(timer)
    }
  }, [farConversation, farMessage, farRun, updateConversation])

  /**
   * Sends a question. Everything goes to the backend, which decides whether to answer, suggest a
   * report or a monitor under the answer, or (asked for outright) only suggest (backend #46).
   */
  const send = useCallback(
    async (text: string, conversationId: string | null) => {
      const value = text.trim()
      if (!value || starting.current) return
      starting.current = true
      setComposerError(null)
      setDraft("")
      let id = conversationId
      try {
        id ??= (await createConversation(titleFromQuestion(value))).id
      } catch (error) {
        setDraft(value)
        setComposerError(runError(error))
        starting.current = false
        return
      }
      const question: ChatMessage = { id: newMessageId(), role: "user", text: value }
      const replyId = newMessageId()
      updateConversation(id, (messages) => [...messages, question, { id: replyId, role: "ai", type: "text", text: "", sources: [], ...newRun() }])
      starting.current = false
      if (id !== activeId) router.replace(`/ask?c=${id}`, { scroll: false })
      const conversation = id
      // Refused for want of points as the first message: the backend deleted the conversation (#169).
      // It has left the sidebar; the page goes back to a new chat, the question back in the box and
      // the reason under it.
      const deleted = (problem: RunError) => {
        // Only while the reader is still on it, or on the new chat it was started from (the address
        // may not show it yet); one who went to another chat is not pulled back.
        if (activeRef.current !== conversation && activeRef.current !== conversationId) return
        setDraft((current) => current || value)
        setComposerError(problem)
        router.replace("/ask", { scroll: false })
      }
      await follow(conversation, replyId, (options) => streamMessage(conversation, value, requestId(), options), deleted)
    },
    [activeId, follow, router, updateConversation],
  )

  const ask = useCallback((text: string, conversationId: string | null) => gate("ask", () => void send(text, conversationId)), [gate, send])

  // Links from the homepage box, Trends, shared reports and onboarding open a new chat with the question already asked.
  useEffect(() => {
    const q = searchParams.get("q")
    if (!q || !ready || handledQuery.current === q) return
    handledQuery.current = q
    // Kept in the box if the reader closes the sign-in dialog.
    setDraft(q)
    ask(q, null)
  }, [ask, ready, searchParams])

  /**
   * Starts a report from an offer (`offerId`), or starts it again on the same card (`cardId`) when the
   * start was refused before any report was made. The card names its report as soon as the run does.
   */
  const generate = (conversationId: string, kind: ReportKind, subject: string, from: { offerId?: string; cardId?: string } = {}) =>
    gate("ask", () => {
      const cardId = from.cardId ?? newMessageId()
      const offerId = from.offerId
      updateConversation(conversationId, (messages) => {
        const marked = offerId ? messages.map((m) => (m.id === offerId && m.role === "ai" && m.type === "offer" ? { ...m, starting: true } : m)) : messages
        const card: ChatMessage = { id: cardId, role: "report", kind, subject, ...(offerId ? { offerId } : {}), ...newRun() }
        return from.cardId ? marked.map((m) => (m.id === cardId && m.role === "report" ? { ...card, offerId: m.offerId } : m)) : [...marked, card]
      })
      void follow(conversationId, cardId, (options) => streamReport(conversationId, kind, subject, requestId(), options), undefined, "report")
    })

  const switchKind = (conversationId: string, messageId: string, kind: ReportKind) =>
    updateConversation(conversationId, (messages) => messages.map((m) => (m.id === messageId && m.role === "ai" && m.type === "offer" ? { ...m, kind } : m)))

  const stop = async (runId?: string) => {
    if (!runId) return
    try {
      await cancelRun(runId)
    } catch (error) {
      setComposerError(runError(error))
    }
  }

  return (
    <main className="mx-auto flex min-h-[calc(100dvh-3.5rem)] max-w-3xl flex-col px-4 pt-6 sm:px-6 lg:min-h-dvh lg:pt-10">
      <div className="flex-1">
        {!active && activeId && failed?.gone ? (
          <EmptyState title={t.workspace.chatNotFound} action={<Link href="/ask" className={cn(buttonStyles.secondary, "h-9")}>{t.workspace.newChat}</Link>} />
        ) : !active && activeId && failed ? (
          <EmptyState
            title={t.workspace.chatUnavailable}
            action={
              <button
                type="button"
                onClick={() => {
                  setMissing(null)
                  setAttempt((n) => n + 1)
                }}
                className={cn(buttonStyles.secondary, "h-9")}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                {t.ask.retry}
              </button>
            }
          />
        ) : !active && opening ? (
          <p className="flex items-center gap-2 py-10 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            {t.workspace.openingChat}
          </p>
        ) : !active ? (
          <Welcome onSend={(text) => ask(text, null)} />
        ) : (
          <div className="space-y-5 pb-6">
            {active.messages.map((message) => (
              <MessageView
                key={message.id}
                message={message}
                messages={active.messages}
                latestReport={message.id === [...active.messages].reverse().find((m) => m.role === "report")?.id}
                view={cards.views.get(message.id)}
                blocked={blockedBy !== null}
                acts={acts}
                onReread={cards.reread}
                onReloadChat={() => {
                  // Its report readings are closed with the copy: read again under the cards the backend sends.
                  for (const [runId, conversationId] of followed.current) if (conversationId === active.id) followed.current.delete(runId)
                  reloadConversation(active.id)
                }}
                balance={freshBalance}
                cap={cap}
                flat={Boolean(pricing?.flat)}
                reportPrice={pricing?.report_analysis}
                estimates={pricing?.estimates}
                onSwitchKind={(kind) => switchKind(active.id, message.id, kind)}
                onGenerate={(kind, subject, from) => generate(active.id, kind, subject, from)}
                onAsk={(text) => ask(text, active.id)}
                monitorList={monitorList}
                onStop={stop}
                onUpgrade={() => setShowPricing(true)}
                readOnly={showingCached}
              />
            ))}
            <div ref={bottomRef} />
          </div>
        )}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (showingCached || blockedBy) return
          ask(draft, active?.id ?? null)
        }}
        className="sticky bottom-14 z-30 -mx-4 bg-gradient-to-t from-radar-bg from-70% to-transparent px-4 pb-3 pt-4 sm:-mx-6 sm:px-6 lg:bottom-0 lg:pb-6"
      >
        <div className={cn(cardStyles, "flex items-center gap-2 p-1.5")}>
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={ta.placeholder}
            aria-label={ta.inputLabel}
            maxLength={MAX_QUESTION}
            disabled={blockedBy !== null || showingCached}
            className="h-10 min-w-0 flex-1 bg-transparent px-3 text-[15px] text-foreground outline-none placeholder:text-faint"
          />
          {runningReply ? (
            <button
              type="button"
              onClick={() => void stop(runningReply.runId)}
              disabled={!runningReply.runId}
              className={cn(buttonStyles.secondary, "h-10 w-10 shrink-0 px-0")}
              aria-label={ta.stop}
              title={ta.stop}
            >
              <Square className="h-3.5 w-3.5 fill-current" />
            </button>
          ) : (
            <button type="submit" disabled={!draft.trim() || showingCached || blockedBy !== null} className={cn(buttonStyles.primary, "h-10 w-10 shrink-0 px-0")} aria-label={ta.send}>
              <ArrowUp className="h-4 w-4" />
            </button>
          )}
        </div>
        {composerError ? (
          <p className="mt-1.5 px-1 text-[11px] text-destructive" role="alert">
            {problemText(ta, composerError, balance)}
            {composerError.code === "INSUFFICIENT_CREDITS" && (
              <button type="button" onClick={() => setShowPricing(true)} className="ml-2 font-medium text-primary hover:text-primary-hover cursor-pointer">
                {ta.getPoints}
              </button>
            )}
          </p>
        ) : blockedBy ? (
          <p className="mt-1.5 px-1 text-[11px] text-muted-foreground" role="status">
            {ta.waitReply}
          </p>
        ) : (
          <p className="mt-1.5 px-1 text-[11px] text-muted-foreground">{ta.costHint(DEMO_MODE || isAuthenticated ? balance : undefined, pricing?.reply ?? 1)}</p>
        )}
      </form>

      <PricingModal open={showPricing} onOpenChange={setShowPricing} feature={ta.balanceLabel} />
      {dialog}
    </main>
  )
}

/** Empty chat: what the monitors found lately, and questions to start from. */
function Welcome({ onSend }: { onSend: (text: string) => void }) {
  const locale = useLocale()
  const t = useT().ask
  const monitors = useReportMonitors().data?.monitors ?? []
  // Monitors whose latest run found something new.
  const alerts = monitors.filter((m) => m.last_run && m.last_run.status === "ready" && !foundNothing(m.last_run)).slice(0, 3)

  return (
    <div className="py-6 sm:py-10">
      <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary-soft text-primary">
        <Bot className="h-5 w-5" />
      </span>
      <h1 className="mt-4 text-3xl font-semibold tracking-tight text-foreground">{t.welcomeTitle}</h1>
      <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">{t.welcomeText}</p>
      <FeishuHint />

      {alerts.length > 0 && <h2 className="mb-3 mt-8 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t.todayTitle}</h2>}
      <div className="grid gap-3 sm:grid-cols-2">
        {alerts.map((monitor) => (
          <MonitorAlert key={monitor.id} monitor={monitor} />
        ))}
      </div>

      <h2 className="mb-3 mt-8 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t.startersTitle}</h2>
      <div className="grid gap-2 sm:grid-cols-2">
        {OFFERED_KINDS.map((kind) => {
          const Icon = KIND_ICONS[kind]
          return (
            <button
              key={kind}
              onClick={() => onSend(t.starters[kind])}
              className="flex items-center gap-2.5 rounded-lg border border-border bg-card px-3 py-2.5 text-left text-sm text-body transition-colors hover:border-primary/40 hover:text-primary cursor-pointer"
            >
              <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
              {t.starters[kind]}
            </button>
          )
        })}
        {/* A request on a schedule: the backend answers it with the offer to make it a monitor. */}
        <button
          onClick={() => onSend(SCHEDULE_EXAMPLE[locale])}
          className="flex items-center gap-2.5 rounded-lg border border-border bg-card px-3 py-2.5 text-left text-sm text-body transition-colors hover:border-primary/40 hover:text-primary cursor-pointer sm:col-span-2"
        >
          <CalendarClock className="h-4 w-4 shrink-0 text-muted-foreground" />
          {SCHEDULE_EXAMPLE[locale]}
        </button>
      </div>
    </div>
  )
}

/** The same analyst answers in the team's Feishu group: where that is, or how to connect it. */
function FeishuHint() {
  const t = useT().channels.feishu
  const binding = useFeishuBinding().data
  if (!binding) return null
  const connected = binding.bound && binding.state === "active"
  return (
    <p className="mt-3 flex max-w-2xl flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
      <Send className="h-3.5 w-3.5 shrink-0" />
      {connected ? (
        t.askHintConnected(binding.chat_name || binding.chat_id || "")
      ) : (
        <>
          {t.askHint}
          <Link href="/channels" className="font-medium text-primary hover:text-primary-hover">
            {t.askConnect}
          </Link>
        </>
      )}
    </p>
  )
}

/** What a monitor's latest run found, in a line; it opens the monitor. */
function MonitorAlert({ monitor }: { monitor: ReportMonitor }) {
  const first = monitor.last_run?.highlights?.[0]
  return (
    <Link href={`/monitors/${encodeURIComponent(monitor.id)}`} className={cn(cardStyles, "flex items-start gap-3 p-4 transition-colors hover:border-primary/40")}>
      <Eye className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
      <span className="min-w-0 text-sm text-foreground">
        <span className="font-medium">{monitor.name}</span>
        {first && <span className="mt-0.5 block text-body">{first}</span>}
      </span>
    </Link>
  )
}

type AskCopy = ReturnType<typeof useT>["ask"]

const NO_MONITORS: ReportMonitor[] = []

/** Past this place the backend does not tell a queued run when it moves up (backend #156, `queueToldNear`). */
const FAR_IN_QUEUE = 10
const QUEUE_READ_MS = 15_000

/** Whether an offer carries on from a reply with text (answer first, then suggest), past any other offer of the same run. */
function followsReply(messages: ChatMessage[], offer: ChatMessage) {
  const before = messages
    .slice(0, messages.indexOf(offer))
    .reverse()
    .find((m) => !isOffer(m))
  return before?.role === "ai" && before.type === "text" && Boolean(before.text)
}

/**
 * What went wrong, in the reader's words. `balance`: the whole balance the sidebar shows (GET /usage);
 * a 402 says how much of it other runs hold, so its smaller number reads right beside it.
 */
/** The longest question the backend takes (it refuses more with a 400). */
const MAX_QUESTION = 20_000

function problemText(ta: AskCopy, error: RunError, balance: number | null) {
  // A run that waited its turn and found the points spent elsewhere (backend #156) ends with
  // INSUFFICIENT_CREDITS but without the numbers a refusal brings.
  if (error.code === "INSUFFICIENT_CREDITS" && error.need === undefined) return ta.creditsRanOut
  const copy = ta.errors[error.code] ?? ta.errors.generic
  if (typeof copy === "function") return copy(error.need ?? 0, error.balance ?? 0, heldPoints(error.balance, balance))
  return copy
}

interface MessageViewProps {
  message: ChatMessage
  /** The whole conversation, for the report a follow-up belongs to. */
  messages: ChatMessage[]
  latestReport: boolean
  /** A report card: its report as the backend has it. */
  view?: CardView
  /** A reply is being written in the conversation: the follow-ups wait (one reply at a time). Reports do not. */
  blocked: boolean
  acts: ReturnType<typeof useReportActions>
  /** Reads a card's report again (its body could not be read). */
  onReread: (reportId: string) => void
  /** Reads the whole conversation again from the backend (a report start whose answer was lost). */
  onReloadChat: () => void
  balance: number | null
  cap: number | null
  /** Prices are flat (GET /pricing `flat`): one price per reply and per report, lookups not charged on their own. */
  flat: boolean
  /** What a report costs (GET /pricing `report_analysis`). */
  reportPrice?: number
  estimates?: Partial<Record<ReportKind, [number, number]>>
  onSwitchKind: (kind: ReportKind) => void
  onGenerate: (kind: ReportKind, subject: string, from?: { offerId?: string; cardId?: string }) => void
  onAsk: (text: string) => void
  /** The reader's monitors, and whether the list is fresh from the backend (lib/data/ask-intents.ts offerMonitorView). */
  monitorList: { monitors: ReportMonitor[]; fresh: boolean }
  onStop: (runId?: string) => void
  onUpgrade: () => void
  /** True while displaying a browser-cached snapshot before fresh server messages arrive. */
  readOnly?: boolean
}

function AiBubble({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex gap-3">
      <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary">
        <Bot className="h-4 w-4" />
      </span>
      <div className="min-w-0 flex-1 space-y-3">{children}</div>
    </div>
  )
}

function MessageView(props: MessageViewProps) {
  const { message, messages } = props
  const t = useT()
  const ta = t.ask

  if (message.role === "user") {
    const bubble = <p className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-primary px-4 py-2.5 text-sm text-white">{"starter" in message ? ta.starters[message.starter] : message.text}</p>
    // Asked in the Feishu group: who asked (rule 4).
    const from = "requestedBy" in message ? requestedByLabel(message.requestedBy, t.reportMonitors.channelNames) : null
    if (!from) return bubble
    return (
      <div className="space-y-1">
        <p className="text-right text-xs text-muted-foreground">{from}</p>
        {bubble}
      </div>
    )
  }
  if (message.role === "report") return <ReportMessageView {...props} message={message} />
  if (message.type === "offer") return <OfferCard {...props} message={message} />
  if (message.type === "monitor_offer") {
    const under = followsReply(messages, message)
    const card = <MonitorOfferCard offer={message.offer} followsReply={under} offerMessageId={message.offerMessageId} monitor={offerMonitorView(message.monitor, props.monitorList)} />
    // Under a reply: lined up with its text, as the rest of that reply (as a report offer is).
    return under ? <div className="-mt-2 space-y-3 pl-10">{card}</div> : <AiBubble>{card}</AiBubble>
  }
  if (message.type === "followup") {
    const report = messages.find((m): m is ReportMessage => m.role === "report" && m.reportId === message.reportId)?.report
    return <FollowUpView message={message} report={report} onAsk={props.onAsk} onUpgrade={props.onUpgrade} readOnly={props.readOnly || props.blocked} />
  }
  // A reply: retrying sends the question it answered again.
  const index = messages.indexOf(message)
  // Asked for a report or a monitor outright: the offer under it is the answer. An empty reply that
  // ended with nothing (an offer the page could not read) is not shown as an empty bubble either.
  if (isHiddenReply(messages, index)) return null
  const question = messages.slice(0, index).reverse().find((m) => m.role === "user")
  const retry = !props.readOnly && question && "text" in question ? () => props.onAsk(question.text) : undefined
  return <ReplyView message={message} cap={props.cap} flat={props.flat} onRetry={retry} onStop={props.onStop} onUpgrade={props.onUpgrade} />
}

/**
 * The analyst suggests a report: what it runs, what it costs, and the other kind it could be. The
 * card is the same wherever it shows; only the line above it differs. Under a reply (answer first,
 * then suggest) it carries on from the answer, lined up with its text as part of the same reply; on
 * its own (the reader asked for the report) it is the answer.
 */
function OfferCard({ message, messages, balance, cap, estimates, onSwitchKind, onGenerate, onUpgrade, readOnly }: MessageViewProps & { message: OfferMessage }) {
  const t = useT()
  const ta = t.ask
  const { offer, kind } = message
  const kindCopy = t.reports.kinds[kind]
  const under = followsReply(messages, message)
  // The offer prices the kind it suggested; the others come from GET /pricing.
  const estimate = kind === offer.kind ? offer.estimate_credits : estimates?.[kind]
  // Starting needs the top of the estimate in the balance; the server checks it again.
  const enough = balance === null || !estimate || balance >= estimate[1]
  // The backend's kinds, always including the one it suggested so the card can switch back.
  const others = switchableKinds(offer, kind)
  const intro = (under ? ta.intro : ta.introAsked)[kind]?.(offer.subject)
  const costs = [estimate && ta.estimate(estimate[0], estimate[1]), cap !== null && ta.cap(cap), ta.noChargeOnFail].filter(Boolean).join(" · ")
  // Taken already (the backend names the report made from it; one on the same subject being written
  // keeps it taken). A reply or another report being written in the conversation does not hold it back.
  const answered = !offerOpen(message)
  const body = (
    <>
      <p className="text-sm leading-relaxed text-foreground">{intro}</p>
      {!answered && (
        <div className={cn(cardStyles, "p-4")}>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-semibold text-foreground">{kindCopy.title}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">{costs}</p>
            </div>
            {enough ? (
              <button disabled={readOnly} onClick={() => !readOnly && onGenerate(kind, offer.subject, { offerId: message.id })} className={cn(buttonStyles.primary, "h-9 shrink-0")}>
                <Sparkles className="h-3.5 w-3.5" />
                {ta.generate(kindCopy.label)}
              </button>
            ) : (
              <div className="flex shrink-0 flex-wrap items-center gap-3">
                <span className="text-xs text-warning">
                  {ta.notEnough} {ta.balance(balance ?? 0)}
                </span>
                <button disabled={readOnly} onClick={() => !readOnly && onUpgrade()} className={cn(buttonStyles.primary, "h-9 shrink-0")}>
                  {ta.getPoints}
                </button>
              </div>
            )}
          </div>
          <ol className="mt-3 space-y-1 border-t border-border pt-3">
            {REPORT_PLANS[kind].steps.map((step, i) => (
              <li key={i} className="flex items-baseline justify-between gap-3 text-xs">
                <span className="text-body">{kindCopy.steps[i]}</span>
                <span className="shrink-0 text-faint">{t.tools[sourceKey(step.tool)]}</span>
              </li>
            ))}
          </ol>
          {others.length > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
              {ta.switchTo}
              {others.map((other, index) => (
                <button key={`${other}-${index}`} disabled={readOnly} onClick={() => !readOnly && onSwitchKind(other)} className="rounded-full border border-border bg-card px-2 py-0.5 text-body hover:border-primary/40 hover:text-primary disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer">
                  {t.reports.kinds[other].title}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </>
  )
  // Under a reply: no avatar of its own, lined up with the reply's text and close under it, so it reads as the rest of that reply.
  if (under) return <div className="-mt-2 space-y-3 pl-10">{body}</div>
  return <AiBubble>{body}</AiBubble>
}

/** Why a run ended without delivering, what was given back, and what the reader can do about it. */
function RunProblem({ message, onRetry, onStop, onUpgrade }: { message: RunMessage; onRetry?: () => void; onStop: (runId?: string) => void; onUpgrade: () => void }) {
  const ta = useT().ask
  const { conversations, spent } = useChatStore()
  const { balance } = usePoints(spent)
  const searchParams = useSearchParams()
  const error = message.error ?? { code: "generic" }
  // Refusals and problems the reader can act on themselves: no diagnostics to copy.
  const refused = ["INSUFFICIENT_CREDITS", "BUSY", "QUOTA_EXCEEDED", "OFFLINE", "RATE_LIMITED", "TOO_LONG"].includes(error.code)
  const canceled = message.status === "canceled"
  // BUSY is about this very conversation since backend #156 (another tab is writing in it). A link to
  // "that chat" only makes sense if the backend ever names another one this visit has.
  const busyChat = error.code === "BUSY" && error.conversationId !== searchParams.get("c") && conversations.some((c) => c.id === error.conversationId)
  // An older backend still answers BUSY while a report is written here, naming the report's run: the
  // reply's stop never stops a report (the card's stop does).
  const reportRun = error.code === "BUSY" && Boolean(error.runId) && Boolean(conversations.find((c) => c.id === searchParams.get("c"))?.messages.some((m) => m.role === "report" && m.runId === error.runId))
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border bg-subtle px-3 py-2.5 text-sm sm:flex-row sm:items-center sm:gap-3">
      <p className="min-w-0 flex-1 text-body">
        {canceled ? ta.stopped : problemText(ta, error, balance)}
        {!refused && <span className="ml-1 text-muted-foreground">{ta.refunded(message.refunded)}</span>}
      </p>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {error.code === "INSUFFICIENT_CREDITS" && (
          <button onClick={onUpgrade} className={cn(buttonStyles.primary, "h-8")}>
            {ta.getPoints}
          </button>
        )}
        {busyChat && (
          <Link href={`/ask?c=${error.conversationId}`} className="inline-flex items-center gap-1 px-1 text-xs font-medium text-primary hover:text-primary-hover">
            {ta.openBusy}
          </Link>
        )}
        {error.code === "BUSY" && error.runId && !reportRun && (
          <button onClick={() => onStop(error.runId)} className={cn(buttonStyles.secondary, "h-8")}>
            <Square className="h-3 w-3 fill-current" />
            {ta.stopBusy}
          </button>
        )}
        {onRetry && !["INSUFFICIENT_CREDITS", "QUOTA_EXCEEDED", "TOO_LONG"].includes(error.code) && (
          <button onClick={onRetry} className={cn(buttonStyles.secondary, "h-8")}>
            <RotateCcw className="h-3.5 w-3.5" />
            {ta.retry}
          </button>
        )}
        {/* What support needs, copied rather than shown (#190): never for the reader's own stop or a refusal they can act on. */}
        {!canceled && !refused && <CopyDiagnostics text={diagnosticsOf(null, { conversation: searchParams.get("c") ?? undefined, run_id: message.runId, code: error.code })} />}
      </div>
    </div>
  )
}

/** A reply: its text as it streams in, the lookups behind it and their sources. */
function ReplyView({ message, cap, flat, onRetry, onStop, onUpgrade }: { message: TextMessage; cap: number | null; flat: boolean; onRetry?: () => void; onStop: (runId?: string) => void; onUpgrade: () => void }) {
  const ta = useT().ask
  const running = message.status === "running"
  return (
    <AiBubble>
      <RunSteps steps={message.steps} status={message.status} flat={flat} writing={message.text.length > 0} className="rounded-lg border border-border bg-subtle/60 px-3 py-2.5" />
      {message.text ? (
        <div>
          <Markdown text={message.text} />
          {running && <span className="mt-1 inline-block h-3.5 w-1.5 animate-pulse rounded-sm bg-primary" aria-hidden />}
        </div>
      ) : (
        // Waiting for a slot (backend #156) or getting started: where the answer will be written. Once
        // it looks things up, the step line above says what it is doing.
        running && message.steps.length === 0 && <RunWaiting position={message.queuePosition} />
      )}
      <RunNotices codes={message.notices} cap={cap} />
      {message.sources.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          {ta.replySources}
          {message.sources.map((url, index) => (
            <a key={`${url}-${index}`} href={url} target="_blank" rel="noreferrer noopener" className="inline-flex max-w-[16rem] items-center gap-1 truncate rounded-md border border-border bg-card px-2 py-0.5 text-body hover:text-foreground">
              <ExternalLink className="h-3 w-3 shrink-0" />
              <span className="truncate">{hostOf(url)}</span>
            </a>
          ))}
        </div>
      )}
      {(message.status === "failed" || message.status === "canceled") && <RunProblem message={message} onRetry={onRetry} onStop={onStop} onUpgrade={onUpgrade} />}
      {message.status === "done" && message.points > 0 && <p className="text-xs tabular-nums text-muted-foreground">{ta.spent(message.points)}</p>}
    </AiBubble>
  )
}

function hostOf(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "")
  } catch {
    return url
  }
}

/**
 * A report card: a window on one report (owner's skeleton, 2026-12-09). It shows the report as the
 * backend has it (`view`), the same as its row on the Reports page, with the same actions: Stop while it
 * is written or queued, Generate again once it failed or was stopped, View report once it is ready.
 */
function ReportMessageView({ message, messages, view = { kind: "starting" }, latestReport, cap, flat, reportPrice, onGenerate, onStop, onUpgrade, readOnly, blocked, acts, onReread, onReloadChat }: MessageViewProps & { message: ReportMessage }) {
  const t = useT()
  // The offer this card came from was used again since (another card made its report): this one is not started again.
  const offer = message.offerId ? messages.find((m) => m.id === message.offerId) : undefined
  const offerUsed = Boolean(offer && offer.role === "ai" && offer.type === "offer" && (offer.reportId || offer.starting))
  const ta = t.ask
  const title = t.reports.kinds[message.kind].title
  const heading = (
    <p className="text-sm font-semibold text-foreground">
      {title} · <span className="text-primary">{message.subject}</span>
    </p>
  )
  const reportId = message.reportId
  const acted = reportId ? { id: reportId, run_id: (view.kind === "report" && view.runId) || message.runId } : null
  const busy = acts.busy !== null
  const error = acts.error && acts.error.id === reportId ? acts.error : null
  // The report's own page, from any state the report has a body or might (as on the Reports page).
  const viewLink = reportId ? (
    <Link href={`/reports/${encodeURIComponent(reportId)}`} className={cn(buttonStyles.secondary, "h-8")}>
      <ExternalLink className="h-3.5 w-3.5" />
      {ta.viewReport}
    </Link>
  ) : null
  const line = (icon: React.ReactNode, text: string, action?: React.ReactNode) => (
    <div className="space-y-2">
      {heading}
      <div className="flex flex-col gap-2 rounded-lg border border-border bg-subtle px-3 py-2.5 text-sm sm:flex-row sm:items-center sm:gap-3">
        <p className="flex min-w-0 flex-1 items-center gap-2 text-body">
          {icon}
          {text}
        </p>
        {action && <div className="flex shrink-0 flex-wrap items-center gap-2">{action}</div>}
      </div>
      {error && <CardActionError error={error} onUpgrade={onUpgrade} />}
    </div>
  )

  // Deleted on the Reports page (while it was being written too): there is nothing left to show or stop.
  if (view.kind === "deleted") return line(<Trash2 className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />, ta.reportDeleted)
  if (view.kind === "unreadable" || (view.kind === "report" && view.bodyError)) {
    // Reading it failed, not the report: it is read again, never generated again (nothing is charged).
    return line(
      null,
      ta.reportUnreadable,
      reportId && (
        <>
          <button type="button" onClick={() => onReread(reportId)} className={cn(buttonStyles.secondary, "h-8")}>
            <RotateCcw className="h-3.5 w-3.5" />
            {ta.readAgain}
          </button>
          {view.kind === "report" && viewLink}
        </>
      ),
    )
  }
  if (view.kind === "unknown") return line(null, ta.reportUnknownState, viewLink)
  if (view.kind === "loading") return line(<Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-muted-foreground" />, ta.loadingReport, viewLink)
  if (view.kind === "lost") {
    // The answer to "Generate" was lost before the backend named the report: it may have been made.
    // The conversation is read again (its offer then says whether), never started a second time from here.
    return line(
      null,
      ta.reportStartLost,
      !readOnly && (
        // Not while a reply is being written (its words would be read over), nor while another report's
        // start has no answer yet (reading again would cut it off); reports being written do not matter.
        <button type="button" onClick={onReloadChat} disabled={blocked || messages.some((m) => m.id !== message.id && m.role === "report" && m.status === "running" && !m.runId)} className={cn(buttonStyles.secondary, "h-8")}>
          <RotateCcw className="h-3.5 w-3.5" />
          {ta.readChatAgain}
        </button>
      ),
    )
  }
  if (view.kind === "refused") {
    // Refused before any report was made (no points, busy…): starting again here costs nothing extra.
    return (
      <div className="space-y-2">
        {heading}
        <RunProblem
          message={{ ...message, status: view.error.code === "canceled" ? "canceled" : "failed", error: view.error }}
          onRetry={readOnly || offerUsed ? undefined : () => onGenerate(message.kind, message.subject, { cardId: message.id, offerId: message.offerId })}
          onStop={onStop}
          onUpgrade={onUpgrade}
        />
      </div>
    )
  }
  if (view.kind === "starting" || (view.kind === "report" && view.status === "generating")) {
    const following = message.status === "running"
    const shown: ReportMessage = following ? { ...message, queuePosition: view.queuePosition ?? message.queuePosition } : { ...message, ...newRun(), ...(view.queuePosition ? { queuePosition: view.queuePosition } : {}) }
    const canStop = view.kind === "report" && view.actions.includes("stop") && acted && !readOnly
    // Demo builds have no report to stop until it is delivered: their card stops its run, as before.
    const demoStop = DEMO_MODE && !canStop && following && message.runId && !readOnly ? () => onStop(message.runId) : undefined
    return (
      <div className="space-y-2">
        <RunCard message={shown} title={title} cap={cap} price={flat ? reportPrice : undefined} onStop={canStop ? () => void acts.stop(acted) : demoStop} stopping={busy} />
        {error && <CardActionError error={error} onUpgrade={onUpgrade} />}
      </div>
    )
  }
  if (view.kind !== "report") return null
  // Generated again in place whenever the backend allows it: a reply or another report being written in
  // the conversation does not hold it back (step two).
  const regenerate =
    view.actions.includes("retry") && acted && !readOnly ? (
      <button type="button" onClick={() => void acts.retry(acted)} disabled={busy} className={cn(buttonStyles.secondary, "h-8")}>
        {acts.busy?.id === reportId && acts.busy?.action === "retry" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />}
        {ta.regenerate}
      </button>
    ) : null
  if (view.status === "canceled") return line(<Square className="h-3 w-3 shrink-0 fill-current text-muted-foreground" />, ta.reportStopped, regenerate)
  if (view.status === "failed") {
    const list = t.dailyReports.list
    const code = failureCode({ status: "failed", failure_code: view.failureCode })
    return line(null, code !== "generic" && list.failure[code] ? list.failedWith(list.failure[code]) : list.failedText, regenerate)
  }
  if (!view.body) {
    return (
      <div className="space-y-2">
        {heading}
        <div className="flex flex-wrap items-center gap-3">
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            {ta.loadingReport}
          </p>
          {viewLink}
        </div>
      </div>
    )
  }
  return (
    <div className="space-y-2">
      <div className={cn(cardStyles, "p-5 sm:p-6")}>
        <ReportView report={view.body} collapsible defaultExpanded={latestReport} />
      </div>
      <ReportActions report={view.body} reportId={reportId ?? view.body.id} points={message.points} />
    </div>
  )
}

/** Why stopping a report or generating it again did not work, on its card. */
function CardActionError({ error, onUpgrade }: { error: ReportActionError; onUpgrade: () => void }) {
  const t = useT()
  const ta = t.ask
  const { spent } = useChatStore()
  const { balance } = usePoints(spent)
  if (error.action === "stop") return <p className="px-1 text-xs text-destructive" role="alert">{t.dailyReports.list.stopFailed}</p>
  const problem = error.error
  // A request that got no answer, or a refusal the chat has no words for, reads as a general problem.
  const text =
    problem.code === "INSUFFICIENT_CREDITS"
      ? problemText(ta, { code: problem.code, need: problem.need ?? 0, balance: problem.balance ?? 0 }, balance)
      : problem.code === "BUSY" || problem.code === "REPORT_SUBJECT_GENERATING"
        ? t.dailyReports.create.errors[problem.code] // BUSY: an older backend's; about generating again, not sending
        : problem.code === "MODEL_UNAVAILABLE" || problem.code === "QUOTA_EXCEEDED"
        ? problemText(ta, { code: problem.code }, balance)
        : (ta.errors.generic as string)
  return (
    <p className="flex flex-wrap items-center gap-2 px-1 text-xs text-destructive" role="alert">
      {text}
      {problem.code === "INSUFFICIENT_CREDITS" && (
        <button type="button" onClick={onUpgrade} className="font-medium text-primary hover:text-primary-hover cursor-pointer">
          {ta.getPoints}
        </button>
      )}
    </p>
  )
}

/** After a report: offer to keep watching its subject (a new monitor with the sentence filled in), and the follow-ups the analyst suggests. */
function FollowUpView({ message, report, onAsk, readOnly }: { message: FollowUpMessage; report?: RadarReport; onAsk: (text: string) => void; onUpgrade: () => void; readOnly?: boolean }) {
  const ta = useT().ask
  const watch = report ? (report.kind === "product" ? ta.watchPrompt.product(report.query) : ta.watchPrompt.market(report.query)) : ""
  return (
    <AiBubble>
      <p className="text-sm leading-relaxed text-foreground">{ta.after[message.kind]}</p>
      {report && (
        <NewMonitorLink href={`/monitors/new?${new URLSearchParams({ prompt: watch }).toString()}`} className={cn(buttonStyles.secondary, "h-9 w-fit")}>
          <Eye className="h-3.5 w-3.5 text-primary" />
          {ta.addMonitor}
        </NewMonitorLink>
      )}
      {message.followUps.length > 0 && (
        <div>
          <p className="mb-1.5 text-xs text-muted-foreground">
            {ta.followUps} · {ta.followUpCost}
          </p>
          <div className="flex flex-wrap gap-2">
            {message.followUps.map((question, index) => (
              <button
                key={`${question}-${index}`}
                disabled={readOnly}
                onClick={() => !readOnly && onAsk(question)}
                className="rounded-full border border-border bg-card px-3 py-1 text-left text-xs text-body transition-colors hover:border-primary/40 hover:text-primary disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                {question}
              </button>
            ))}
          </div>
        </div>
      )}
    </AiBubble>
  )
}

function ReportActions({ report, reportId, points }: { report: RadarReport; reportId: string; points: number }) {
  const t = useT().ask
  const locale = useLocale()
  const [sharing, setSharing] = useState(false)
  const [path, setPath] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const [copied, setCopied] = useState(false)
  const shareUrl = path && typeof window !== "undefined" ? `${window.location.origin}${path}${locale === "zh" ? "?lang=zh" : ""}` : ""
  const fresh = report.kind === "keyword" && report.wordAgeHours !== null && report.wordAgeHours < PUBLIC_DELAY_HOURS

  // The link exists once the report is shared (POST .../reports/:id/share); sharing again returns the same one.
  const toggle = async () => {
    setSharing((open) => !open)
    if (path) return
    setFailed(false)
    try {
      setPath((await shareReport(reportId)).path)
    } catch {
      setFailed(true)
    }
  }

  const copy = async () => {
    await navigator.clipboard.writeText(shareUrl)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-3 px-1 text-xs text-muted-foreground">
        {points > 0 && <span className="tabular-nums">{t.spent(points)}</span>}
        <Link href={`/reports/${encodeURIComponent(reportId)}`} className="inline-flex items-center gap-1 font-medium text-body hover:text-foreground">
          <ExternalLink className="h-3.5 w-3.5" />
          {t.viewReport}
        </Link>
        <button onClick={() => void toggle()} aria-expanded={sharing} className="inline-flex items-center gap-1 font-medium text-body hover:text-foreground cursor-pointer">
          <Share2 className="h-3.5 w-3.5" />
          {t.share}
        </button>
      </div>
      {sharing && (
        <div className={cn(cardStyles, "space-y-2 p-3")}>
          {failed ? (
            <p className="text-xs text-destructive">{t.errors.generic as string}</p>
          ) : (
            <div className="flex gap-2">
              <input readOnly value={shareUrl} placeholder="…" aria-label={t.shareLink} className="h-9 min-w-0 flex-1 rounded-lg border border-border bg-subtle px-3 text-sm text-body" />
              <button onClick={copy} disabled={!shareUrl} className={cn(buttonStyles.primary, "h-9 shrink-0")}>
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? t.copied : t.copy}
              </button>
            </div>
          )}
          <p className="text-xs leading-relaxed text-muted-foreground">
            {t.shareNote}
            {fresh && report.kind === "keyword" && report.wordAgeHours !== null && t.freshNote(PUBLIC_DELAY_HOURS, PUBLIC_DELAY_HOURS - report.wordAgeHours)}
          </p>
        </div>
      )}
    </div>
  )
}
