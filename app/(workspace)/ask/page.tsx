"use client"

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { ArrowUp, Bot, CalendarClock, Check, CircleAlert, Copy, ExternalLink, Eye, FileText, Lightbulb, Loader2, Map, Package, RotateCcw, Search, Send, Share2, Square, type LucideIcon } from "lucide-react"
import LoginDialog from "@/components/LoginDialog"
import { useGuestChat } from "@/components/workspace/guest-chat-provider"
import { GUEST_DAILY_LIMIT, GuestAskError, type GuestQuestion } from "@/lib/api/guest-ask"
import { Markdown } from "@/components/chat/markdown"
import { MadeMonitorCard, MonitorOfferCard, type CardDrafts } from "@/components/chat/monitor-offer-card"
import { cleaned } from "@/components/report-monitors/monitor-form"
import { useCardDrafts } from "@/hooks/use-card-drafts"
import { ReportOfferCard } from "@/components/chat/report-offer-card"
import { Button } from "@/components/ui/button"
import { Toggle } from "@/components/ui/toggle"
import { BOX_MODES, isModeCard, modeOfTurn, modeOnLoad, toggleMode, type AskMode } from "@/lib/data/ask-modes"
import { CHAT_LINK_EVENT, pinChat } from "@/lib/data/chat-url"
import { GUEST_DISCONNECTED, GUEST_IMPORTED_EVENT, GUEST_OFFLINE, keepGuestCardEdit, readGuestChat } from "@/lib/data/guest-chat"
import { RunCard, RunNotices, RunSteps, RunWaiting, usePricing } from "@/components/chat/run-steps"
import { CopyDiagnostics, diagnosticsOf } from "@/components/workspace/diagnostics"
import { useLocale, useT } from "@/components/i18n/locale-provider"
import { usePoints } from "@/components/monitors/use-plan"
import { NewMonitorLink } from "@/components/report-monitors/monitor-limit"
import { EndTrialDialog, useEndTrialAvailability } from "@/components/account/end-trial-dialog"
import { PricingModal } from "@/components/pricing-modal"
import { ReportView } from "@/components/radar/report-view"
import { buttonStyles, cardStyles } from "@/components/radar/ui"
import { EmptyState } from "@/components/workspace/resource-states"
import { useAccount } from "@/hooks/use-account"
import { ApiError } from "@/lib/api"
import { readSession } from "@/lib/auth"
import { isSignedOut } from "@/lib/api/client"
import { DEMO_MODE } from "@/lib/demo"
import { useAuthGate } from "@/hooks/use-auth-gate"
import { GUEST_DRAFT, boxOwnerChanged, keepLapsedDraft, tabStorage, takeLapsedDraft } from "@/lib/data/lapsed-draft"
import { problemAfterSend, problemIn, type ComposerProblem } from "@/lib/data/composer-problem"
import { chatDraftStorage, keepChatDraft, moveBox, putBackChatDraft, type DraftBox } from "@/lib/data/chat-drafts"
import { requestedByLabel } from "@/lib/requested-by"
import { useFeishuBinding, useMonitorCacheActions, useReportMonitors } from "@/hooks/use-report-monitors"
import { useChatStore } from "@/components/workspace/chat-store"
import { cancelRun, createConversation, followOpened, getConversation, openMessage, resumeRun, saveCardDraft, streamMessage, type StreamOptions } from "@/lib/api/agent"
import { forgetRequest, refusedOutright, replyRetry, restartReply, retryStream, type ReplyRetry } from "@/lib/data/reply-retry"
import { useQueryClient } from "@tanstack/react-query"
import { useWorkspaceOwner } from "@/hooks/use-cached-query"
import { forgetReportsFromCache } from "@/hooks/use-daily-reports"
import { useReportActions, type ReportActionError } from "@/hooks/use-report-actions"
import { useReportCards } from "@/hooks/use-report-cards"
import { usePageShown } from "@/hooks/use-page-shown"
import { useStickToBottom } from "@/hooks/use-stick-to-bottom"
import { failureCode } from "@/lib/api/report-list"
import { askBlockedBy, currentRunId, followUpUnder, offerOpen, offerReopened, type CardView } from "@/lib/data/report-card"
import { shareReport, streamReport } from "@/lib/api/reports"
import { heldPoints, refusedNewChat, reportStartError, runError } from "@/lib/data/run-error"
import { isMade, offerMonitorView, type OfferMonitor } from "@/lib/data/ask-intents"
import { SCHEDULE_EXAMPLE, applyRunEvent, editedMonitorUnder, generateAgainCard, isHiddenReply, isOffer, isRunMessage, newMessageId, newRun, replySections, sourceLabels, titleFromQuestion, type ChatMessage, type RunError, type RunMessage } from "@/lib/data/chat"
import type { RunKind } from "@/lib/data/run-followers"
import { foundNothing, toApi, type MonitorSettings, type ReportMonitor } from "@/lib/api/report-monitors"
import { PUBLIC_DELAY_HOURS } from "@/lib/data/radar"
import { OFFERED_KINDS } from "@/lib/data/reports"
import { cn } from "@/lib/utils"
import { GUEST_MAX_QUESTION, MAX_QUESTION, charCount, overLimit, sendsOnEnter } from "@/lib/composer-keys"
import { useAutoGrow } from "@/hooks/use-auto-grow"
import type { RadarReport, ReportKind } from "@/lib/types"

const KIND_ICONS: Record<ReportKind, LucideIcon> = { keyword: Search, idea: Lightbulb, product: Package, market: Map }

type OfferMessage = Extract<ChatMessage, { type: "offer" }>
type MonitorOfferMessage = Extract<ChatMessage, { type: "monitor_offer" }>

/**
 * Saving what the reader changes on the cards of the conversation shown (task #52): a monitor card's
 * settings, a report card's subject. Signed in, on the card's message (PATCH, a moment after the last
 * change); as a guest, in the guest conversation kept in the browser (`card_edits`).
 */
interface PageDrafts {
  monitor: (message: MonitorOfferMessage) => CardDrafts | undefined
  report: (message: OfferMessage) => { onEdit: (subject: string) => void; flush: () => Promise<void>; failed: boolean; retry: () => void } | undefined
  /** A report card back to 「生成报告」 once its report was deleted (task #54): its subject, saved on its message. */
  reportAgain?: (message: ReportMessage) => { onEdit: (subject: string) => void; flush: () => Promise<void>; failed: boolean; retry: () => void } | undefined
}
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
  const locale = useLocale()
  const ta = t.ask
  const { ready, isAuthenticated, user, lapsed, lapsedUser } = useAccount()
  // Signing in never sends anything by itself (2026-12-14): what the reader typed stays in the box.
  const { requireSignIn, dialog } = useAuthGate()
  const { conversations, updateConversation, openConversation, peekCachedConversation, spent, followRun, isFollowing, forgetReports, reloadConversation } = useChatStore()
  const pricing = usePricing()
  const guest = useGuestChat()
  const guestMode = ready && !isAuthenticated && !DEMO_MODE
  // Why the sign-in dialog is open for a guest ("guest", "guestExhausted", "guestUsed", "ask"); null when it is closed.
  const [guestLogin, setGuestLogin] = useState<string | null>(null)
  const [guestError, setGuestError] = useState<GuestAskError>()

  // The box's mode (2026-12-12): neither button on is Ask AI; a new chat starts there. It goes off by
  // itself once the report starts or the monitor is built.
  const [mode, setMode] = useState<AskMode>("ask")
  // Why the last send failed, and the conversation it failed in (null: the new chat). Shown under the box
  // only in that conversation (task #90): going to another chat hides it, coming back shows it again until
  // the next send there.
  const [composerProblem, setComposerProblem] = useState<ComposerProblem<RunError> | null>(null)
  // Why the last send failed belongs to the account it was sent for: signing out (or the session
  // expiring) and in again starts the box clean, not on a stale "登录已过期" or "出错了".
  const [errorAccount, setErrorAccount] = useState(isAuthenticated)
  if (errorAccount !== isAuthenticated) {
    setErrorAccount(isAuthenticated)
    setComposerProblem(null)
  }
  // The account the box's text belongs to: the signed-in one, or the one whose session expired ("" for a
  // guest). Another account signing in starts with an empty box: an unsent question of the previous one
  // is never sent, or left to send, under it; signing out empties it too, so the account's words never
  // pass as a guest's to whoever signs in next. An expired session is not a sign-out: its words stay
  // (lib/data/lapsed-draft.ts boxOwnerChanged).
  const boxAccount = user?.id || lapsedUser
  const [boxOwner, setBoxOwner] = useState(boxAccount)
  if (boxOwner !== boxAccount) {
    setBoxOwner(boxAccount)
    if (boxOwnerChanged(boxOwner, boxAccount, lapsed)) {
      setComposerProblem(null)
      keepLapsedDraft(tabStorage(), "", "")
    }
  }
  const [showPricing, setShowPricing] = useState(false)
  const [showEndTrial, setShowEndTrial] = useState(false)
  const canEndTrial = useEndTrialAvailability()
  const openPointsAction = () => (canEndTrial ? setShowEndTrial(true) : setShowPricing(true))
  const mainRef = useRef<HTMLElement>(null)
  const composerRef = useRef<HTMLTextAreaElement>(null)
  const handledQuery = useRef<string | null>(null)
  const starting = useRef(false)

  // The open chat lives in the URL (?c=), so the sidebar and links can point at it.
  const activeId = searchParams.get("c")
  // The unsent text in the box belongs to the account and the conversation it was typed in (task #90): each
  // conversation keeps its own (the new chat too), in this browser, so going back to one, or reloading,
  // finds it there. Signing out or another account signing in empties the box and forgets the previous
  // account's texts (boxOwnerChanged); a guest signing in keeps it (lib/data/chat-drafts.ts moveBox).
  const draftOwner = boxAccount || ""
  const [box, setBox] = useState<DraftBox>(() => ({ owner: "", chat: activeId, text: "", loaded: false }))
  // The conversation the page itself is moving the box's text to (the new chat got its conversation, or
  // went back to a new chat when its first question was refused): the text goes along instead of staying.
  const [carry, setCarry] = useState<{ from: string | null; to: string | null } | null>(null)
  if (ready && (!box.loaded || box.owner !== draftOwner || box.chat !== activeId)) {
    const carried = carry !== null && carry.from === box.chat && carry.to === activeId
    if (carry) setCarry(null)
    setBox(moveBox(chatDraftStorage(), box, { owner: draftOwner, chat: activeId }, { cleared: box.loaded && boxOwnerChanged(box.owner, draftOwner, lapsed), carry: carried }))
  }
  useEffect(() => {
    if (box.loaded) keepChatDraft(chatDraftStorage(), box.owner, box.chat, box.text)
  }, [box])
  const draft = box.text
  // Writes the box of the conversation shown now (an answer coming back after the reader moved on lands in
  // the box they are looking at).
  const setDraft = useCallback((next: string | ((current: string) => string)) => {
    setBox((current) => {
      const text = typeof next === "function" ? next(current.text) : next
      return text === current.text ? current : { ...current, text }
    })
  }, [])
  useAutoGrow(composerRef, draft)
  // The longest question the backend takes (a guest's is shorter); counted as it counts.
  // A question that did not go (refused, or the session expired) goes back to the box of the conversation it
  // was sent from (task #90): the reader who went on to another chat meanwhile finds it there on going back,
  // not in the chat they are looking at.
  const boxRef = useRef(box)
  useEffect(() => {
    boxRef.current = box
  }, [box])
  const putBack = useCallback(
    (chat: string | null, text: string) => {
      const shown = boxRef.current
      if (shown.loaded && shown.chat !== chat) putBackChatDraft(chatDraftStorage(), shown.owner, chat, text)
      else setDraft((current) => current || text)
    },
    [setDraft],
  )
  const draftLimit = guestMode && mode === "ask" ? GUEST_MAX_QUESTION : MAX_QUESTION
  const draftLength = charCount(draft)
  const draftTooLong = draftLength > draftLimit
  const activeRef = useRef(activeId)
  useEffect(() => {
    activeRef.current = activeId
  }, [activeId])
  const composerError = problemIn(composerProblem, activeId)
  /** Says why a send failed under the box of `chat` (by default the conversation shown now); null clears it. */
  const setComposerError = useCallback((error: RunError | null, chat?: string | null) => {
    setComposerProblem(error ? { chat: chat === undefined ? activeRef.current : chat, error } : null)
  }, [])
  // Counts the chat links the reader followed (「新对话」, a chat in the sidebar): a send that was waiting
  // for its new conversation when one was followed leaves the page where the reader went.
  const chatLinks = useRef(0)
  useEffect(() => {
    const followed = () => void (chatLinks.current += 1)
    window.addEventListener(CHAT_LINK_EVENT, followed)
    return () => window.removeEventListener(CHAT_LINK_EVENT, followed)
  }, [])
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
  const activeConversationId = liveActive?.id
  const active = liveActive ?? (failed?.gone ? null : cachedActive)
  // While showing browser-cached messages before live backend data arrives, the chat is strictly read-only:
  // prevents acting on stale offers/buttons (which could duplicate charges) and prevents local mutations
  // from masking the incoming live conversation snapshot.
  const showingCached = Boolean(!liveActive && active)
  // The box's mode: a new chat starts on Ask AI; an open chat on the mode its latest message left it in,
  // once its messages are here (so a reload keeps it; lib/data/ask-modes.ts modeOnOpen). After that the
  // reader turns it on and off, and it goes off by itself when the report starts or the monitor card comes.
  // A button the reader clicked in this chat before its messages came wins over them (they may take
  // seconds): `pickedIn` is the chat it was clicked in, forgotten when another chat is opened.
  const [modeFor, setModeFor] = useState<string | null>(null)
  const [pickedIn, setPickedIn] = useState<{ chat: string | null } | null>(null)
  const [seenChat, setSeenChat] = useState<string | null>(activeId)
  if (seenChat !== activeId) {
    setSeenChat(activeId)
    setPickedIn(null)
    // Gone to a new chat (「新对话」): it starts on Ask AI, whatever the chat left was in.
    if (!activeId) setMode("ask")
  }
  if (!activeId && modeFor !== null) {
    setModeFor(null)
    setMode("ask")
  } else if (activeId && modeFor !== activeId && active?.id === activeId) {
    setModeFor(activeId)
    setMode((current) => modeOnLoad(active.messages, current, pickedIn?.chat === activeId))
  }
  // A mode ended in this visit (run.completed `mode_done`): the report started, or the monitor card came
  // (2026-12-14, rule 11), so the box goes back to Ask AI, once per turn (the reader may have turned it
  // on again since). Only the mode that turn was sent in goes off: one the reader switched to meanwhile stays.
  const [ended, setEnded] = useState<ReadonlySet<string>>(() => new Set())
  const modeDoneReply = liveActive?.messages.find((m) => m.role === "ai" && m.type === "text" && m.modeDone && !ended.has(m.id))
  if (modeDoneReply && liveActive) {
    setEnded((previous) => new Set(previous).add(modeDoneReply.id))
    const turnMode = modeOfTurn(liveActive.messages, modeDoneReply.id)
    setMode((current) => (current !== "ask" && current === turnMode ? "ask" : current))
  }
  // A card the stream did not bring (no report.started, no monitor.offer): read with the conversation,
  // once. Not when the turn pointed to a report already shown here (the same subject still being written).
  const cardMissing = DEMO_MODE || !liveActive
    ? undefined
    : liveActive.messages.find(
        (m, i) =>
          m.role === "ai" && m.type === "text" && m.modeDone &&
          !(m.modeReportId && liveActive.messages.some((n) => n.role === "report" && n.reportId === m.modeReportId)) &&
          !isModeCard(liveActive.messages.slice(i + 1).find((n) => n.role !== "ai" || n.type !== "text")),
      )
  const missingId = cardMissing?.id
  const reloadedFor = useRef(new Set<string>())
  useEffect(() => {
    if (!missingId || !activeConversationId || reloadedFor.current.has(missingId)) return
    reloadedFor.current.add(missingId)
    reloadConversation(activeConversationId)
  }, [missingId, activeConversationId, reloadConversation])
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

  // Follow the conversation as it grows (new messages, steps, text, cards), only while the reader is at
  // the bottom: one who scrolled up is left there, and the page never moves up by itself. Sending a
  // question or opening a chat follows again.
  const stickToBottom = useStickToBottom(mainRef)
  useEffect(() => {
    stickToBottom()
  }, [activeId, stickToBottom])

  /** Follows a run into the message it writes: once for the whole workspace (components/workspace/chat-store.tsx). */
  const follow = useCallback(
    (conversationId: string, messageId: string, start: (options: StreamOptions, after?: string) => Promise<void>, onDeleted?: (error: RunError) => void, kind?: RunKind) =>
      followRun(conversationId, messageId, start, kind === "report" ? reportStartError : runError, onDeleted, kind),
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

  /** A `request_id` the backend refused outright (a 4xx) is not sent again: the reply forgets it. */
  const forgetRefused = useCallback(
    (conversationId: string, replyId: string, plan: ReplyRetry) =>
      updateConversation(conversationId, (messages) => messages.map((m) => (m.id === replyId && m.role === "ai" && m.type === "text" ? forgetRequest(m, plan) : m))),
    [updateConversation],
  )

  /**
   * Sends a question. Everything goes to the backend, which decides whether to answer, suggest a
   * report or a monitor under the answer, or (asked for outright) only suggest (backend #46).
   */
  const send = useCallback(
    async (text: string, conversationId: string | null, asked: AskMode) => {
      const value = text.trim()
      if (!value || starting.current) return
      starting.current = true
      // Sent again from the conversation that failed: its reason goes; one said in another conversation stays there.
      setComposerProblem((current) => problemAfterSend(current, conversationId))
      setDraft("")
      // Being sent: the copy kept for a Google sign-in (below) must not come back into the box. A send
      // held behind the sign-in dialog runs from the gate's effect, before the restore effect reads it.
      keepLapsedDraft(tabStorage(), "", "")
      let id = conversationId
      const linksBefore = chatLinks.current
      // Kept on the reply: 「再试一次」 while the backend has not answered sends the same one (task #52, issue 11).
      const sent = requestId()
      // A new chat's first message is sent before the chat shows (#64): refused for want of points, the
      // backend deletes the conversation (#169), and the page stays as it was (no chat in the list, the
      // address unchanged), the question back in the box and the reason under it.
      let opened: { response: Promise<Response>; abort: AbortController } | null = null
      try {
        if (id === null) {
          id = (await createConversation(titleFromQuestion(value))).id
          if (!DEMO_MODE) {
            const abort = new AbortController()
            const response = openMessage(id, value, sent, asked, locale, abort.signal)
            opened = { response, abort }
            await response
          }
        }
      } catch (error) {
        // The chat could not be made, or its first message was refused with it: nothing shows. Any other
        // failure to open is the reply's to say (and to try again), as on any other send.
        if (!opened || refusedNewChat(error)) {
          putBack(conversationId, value)
          setComposerError(runError(error), conversationId)
          starting.current = false
          return
        }
      }
      if (id === null) return
      const question: ChatMessage = { id: newMessageId(), role: "user", text: value, ...(asked !== "ask" ? { mode: asked } : {}) }
      // Sent: the page follows the question and its reply down, wherever the reader had scrolled.
      stickToBottom()
      const replyId = newMessageId()
      updateConversation(id, (messages) => [...messages, question, { id: replyId, role: "ai", type: "text", text: "", sources: [], requestId: sent, ...newRun() }])
      starting.current = false
      // The chat goes into the address bar now, before its message is sent: a reload at once stays on it.
      // Not when the reader went elsewhere while the conversation was being made: the page stays there.
      // Not when the reader left Ask AI meanwhile (the first message is opened before this, #64).
      // Anything typed meanwhile goes along to the conversation (its box); the new chat's box stays empty (task #90).
      if (id !== activeId && chatLinks.current === linksBefore && window.location.pathname === "/ask") {
        setCarry({ from: activeId, to: id })
        pinChat(id)
      }
      const conversation = id
      // Refused for want of points as the first message: the backend deleted the conversation (#169).
      // It has left the sidebar; the page goes back to a new chat, the question back in the box and
      // the reason under it.
      const deleted = (problem: RunError) => {
        // Only while the reader is still on it, or on the new chat it was started from (the address
        // may not show it yet); one who went to another chat is not pulled back.
        if (activeRef.current !== conversation && activeRef.current !== conversationId) return
        setDraft((current) => current || value)
        // Said in the new chat the page goes back to.
        setComposerError(problem, null)
        // The question goes back to the new chat's box, not left in the deleted conversation's (task #90).
        setCarry({ from: activeRef.current, to: null })
        router.replace("/ask", { scroll: false })
      }
      // Refused as signed out (the session expired; the page has gone to its signed-out state and says
      // so): the question was not sent, so it goes back in the box for after signing in again.
      const first = opened
      const start = (options: StreamOptions) =>
        (first
          ? // Opened above: read on; closing this reading closes that stream.
            (options.signal?.addEventListener("abort", () => first.abort.abort(), { once: true }), followOpened(first.response, options))
          : streamMessage(conversation, value, sent, options, asked)
        ).catch((error: unknown) => {
          if (isSignedOut(error)) putBack(conversation, value)
          if (refusedOutright(error)) forgetRefused(conversation, replyId, { kind: "resend", requestId: sent })
          throw error
        })
      await follow(conversation, replyId, start, deleted)
    },
    [activeId, follow, forgetRefused, locale, putBack, router, setComposerError, setDraft, stickToBottom, updateConversation],
  )

  /**
   * 「再试一次」 under a reply (task #52, issue 11): the same question again, in place. No second copy of
   * it: the reply that failed turns into one being written, then the answer (or fails again). Never run
   * twice: a send the backend did not answer goes again with the same `request_id`; a run whose stream was
   * lost is read again; a run that failed or was stopped is run again (POST …/runs/:id/retry). In the
   * question's own mode (Ask AI, report, monitor).
   */
  const retryReply = (conversationId: string, replyId: string, text: string, asked: AskMode) =>
    signedIn(() => {
      if (isFollowing(replyId)) return
      const reply = messagesOf(conversationId).find((m) => m.id === replyId)
      if (!reply || reply.role !== "ai" || reply.type !== "text") return
      const plan = replyRetry(reply, requestId)
      if (!plan) return
      updateConversation(conversationId, (messages) => messages.map((m) => (m.id === replyId && m.role === "ai" && m.type === "text" ? restartReply(m, plan) : m)))
      const start = retryStream(plan, { conversationId, text, mode: asked }, {
        refused: () => forgetRefused(conversationId, replyId, plan),
        // Run again already (another tab, or this retry arrived after all): that run is read instead.
        moved: (runId) => updateConversation(conversationId, (messages) => messages.map((m) => (m.id === replyId && m.role === "ai" && m.type === "text" ? { ...m, runId, retryOf: undefined } : m))),
      })
      // The conversation's first question refused for want of points (#169): as on the first send.
      const deleted = (problem: RunError) => {
        if (activeRef.current !== conversationId) return
        setDraft((current) => current || text)
        setComposerError(problem, null)
        setCarry({ from: conversationId, to: null })
        router.replace("/ask", { scroll: false })
      }
      void follow(conversationId, replyId, start, deleted, "reply")
    })

  // The session expired: the unsent question is kept for a Google sign-in, which leaves this page and
  // comes back to it (lib/data/lapsed-draft.ts); the same account signed in here again, it goes back in the box.
  // A guest's unsent question is kept the same way (2026-12-15, rule 6): signed in with Google, whatever
  // account it is, the question is back in the box, not sent.
  useEffect(() => {
    if (lapsed || guestMode) keepLapsedDraft(tabStorage(), `${window.location.pathname}${window.location.search}`, draft, lapsed ? lapsedUser : GUEST_DRAFT)
  }, [lapsed, guestMode, lapsedUser, draft])
  const signedInAs = user?.id ?? ""
  useEffect(() => {
    if (!ready || !signedInAs) return
    const kept = takeLapsedDraft(tabStorage(), `${window.location.pathname}${window.location.search}`, signedInAs)
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (kept) setDraft((current) => current || kept)
  }, [ready, setDraft, signedInAs])

  /**
   * Asks as a guest, or asks again (`retry`): a question left pending, or one whose answer was cut off
   * (`incomplete`: it stays where it is, and the box is left as it is).
   */
  // Used up with no conversation here (signed in and out after the free question, task #104): the dialog
  // does not speak of a conversation to save.
  const exhaustedReason = guest.chat?.history.length ? "guestExhausted" : "guestUsed"
  const sendGuest = async (question: GuestQuestion, retry = false, incomplete = false) => {
    if (guest.sending) return
    // Counted in characters as the backend counts them (#266), not UTF-8 bytes: 4000 Chinese characters go.
    if (overLimit(question.content, GUEST_MAX_QUESTION)) {
      setGuestError(new GuestAskError("GUEST_INPUT_INVALID"))
      return
    }
    // The fourth question (2026-12-15, rule 6): the sign-in dialog, and the question stays in the box.
    if (!retry && (guest.remaining <= 0 || guest.chat?.expired)) {
      setGuestLogin(guest.chat?.expired ? "guest" : exhaustedReason)
      return
    }
    setGuestError(undefined)
    // A retry leaves anything else typed meanwhile in the box; the question itself goes out of it.
    if (!incomplete) setDraft((current) => (retry && current.trim() !== question.content.trim() ? current : ""))
    stickToBottom()
    try {
      await guest.send(question, retry)
    } catch (error) {
      // Signed in meanwhile: the answer is fetched and taken in with the conversation ("正在保存…"); the
      // question is not handed back to the box and nothing is said to have failed (2026-12-15 joint run).
      if (readSession()) return
      const problem = error instanceof GuestAskError ? error : new GuestAskError("GUEST_FAILED")
      // Cut off midway: what was written stays in the conversation, marked, with Retry; nothing else to say.
      if (problem.code === "GUEST_ANSWER_INCOMPLETE") return
      if (problem.code === "GUEST_EXHAUSTED") setGuestLogin(exhaustedReason)
      else if (problem.code === "GUEST_SIGNUP_REQUIRED") setGuestLogin("guest")
      setGuestError(problem)
      // Kept in the conversation with Retry (the same request ID) when the network failed: not also put
      // back in the box, where it could only be refused as pending (12-25).
      const keptPending = (problem.code === GUEST_OFFLINE || problem.code === GUEST_DISCONNECTED) && readGuestChat()?.pending?.request_id === question.request_id
      if (keptPending) resumed.current.add(question.request_id)
      if (!incomplete && !keptPending) setDraft((current) => current || question.content)
    }
  }

  /** Sends in the box's mode, or in the mode of the question it carries on from. */
  const ask = (text: string, conversationId: string | null, asked: AskMode = mode) => {
    const value = text.trim()
    if (!ready || !value) return
    // A reader whose session expired has an account: they sign in again rather than ask as a guest.
    if (guestMode && asked === "ask" && !lapsed) {
      void sendGuest({ request_id: requestId(), content: value, locale })
      return
    }
    signedIn(() => void send(value, conversationId, asked))
  }

  /**
   * Runs `action` for a signed-in reader. A signed-out one gets the sign-in dialog and nothing runs after
   * it (2026-12-14): the question stays in the box and they press Send again, whichever way they sign in.
   */
  const signedIn = (action: () => void) => {
    if (isAuthenticated || DEMO_MODE) action()
    else requireSignIn("ask")
  }

  // Links from the homepage box, Trends, shared reports and onboarding open a new chat with the question already asked.
  useEffect(() => {
    const q = searchParams.get("q")
    if (!q || !ready || handledQuery.current === q) return
    handledQuery.current = q
    // Kept in the box if the reader closes the sign-in dialog.
    setDraft(q)
    // Consume the homepage question before starting the guest request so a quick
    // reload cannot send it again with a new ID while a router transition is pending.
    if (guestMode) window.history.replaceState(null, "", "/ask")
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!guestMode || !guest.blockingPending) ask(q, null, "ask")
    // Once per link: not again when the box's mode changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, searchParams])

  /**
   * Starts a report from an offer (`offerId`), or starts it again on the same card (`cardId`) when the
   * start was refused before any report was made. The card names its report as soon as the run does.
   */
  const generate = (conversationId: string, kind: ReportKind, subject: string, from: { offerId?: string; cardId?: string; offerMessageId?: string } = {}) =>
    signedIn(() => {
      const cardId = from.cardId ?? newMessageId()
      const offerId = from.offerId
      updateConversation(conversationId, (messages) => {
        const marked = offerId ? messages.map((m) => (m.id === offerId && m.role === "ai" && m.type === "offer" ? { ...m, starting: true, draft: { kind, subject } } : m)) : messages
        const card: ChatMessage = { id: cardId, role: "report", kind, subject, ...(offerId ? { offerId } : {}), ...newRun() }
        // Generated again in place (a refused start, or a card back from a deleted report, task #54): the
        // saved card it comes from goes with every try.
        if (from.cardId) return marked.map((m) => (m.id === cardId && m.role === "report" ? { ...card, offerId: m.offerId, ...(from.offerMessageId ?? m.againFrom ? { againFrom: from.offerMessageId ?? m.againFrom } : {}) } : m))
        // Where the offer was: taken, it shows nothing, and the report stands in its place (as after a reload).
        const at = offerId ? marked.findIndex((m) => m.id === offerId) : -1
        return at < 0 ? [...marked, card] : [...marked.slice(0, at + 1), card, ...marked.slice(at + 1)]
      })
      // The saved offer it came from, so the backend links the report to it even when the card's subject was changed.
      const again = from.cardId ? messagesOf(conversationId).find((m): m is ReportMessage => m.id === from.cardId && m.role === "report")?.againFrom : undefined
      const offerMessageId = from.offerMessageId ?? again ?? (offerId ? messagesOf(conversationId).find((m): m is OfferMessage => m.id === offerId && m.role === "ai" && m.type === "offer")?.offerMessageId : undefined)
      void follow(conversationId, cardId, (options) => streamReport(conversationId, kind, subject, requestId(), options, { offerMessageId }), undefined, "report")
    })
  const messagesOf = (conversationId: string) => conversations.find((c) => c.id === conversationId)?.messages ?? []

  /** A monitor was made from a card (by its message here): the card shows it, as the backend will say when the chat is read again. */
  const monitorMade = (conversationId: string, cardId: string, monitor: OfferMonitor) => {
    // The box is left as it is: the monitor mode ended when the card came (2026-12-14, rule 11).
    updateConversation(conversationId, (messages) => messages.map((m) => (m.id === cardId && m.role === "ai" && m.type === "monitor_offer" ? { ...m, monitor } : m)))
  }

  const stop = async (runId?: string) => {
    if (!runId) return
    try {
      await cancelRun(runId)
    } catch (error) {
      setComposerError(runError(error))
    }
  }

  // The guest conversation: shown to a guest, and while it is being taken into the account just signed in.
  const showGuestChat = guestMode || (guest.importing && !activeId)
  const guestMessages = showGuestChat ? guest.messages : NO_MESSAGES
  // A card clicked as a guest (2026-12-15): what it says is kept for the account, and the sign-in dialog
  // opens; nothing is made. Signed in, the conversation and its cards are in the account, to click again.
  const guestCardSignIn = (cardId: string | undefined, change: { subject: string } | { monitor: Record<string, unknown> }) => {
    if (!guestMode) return
    if (cardId) keepGuestCardEdit(cardId, change)
    setGuestLogin("guestCard")
  }
  const guestCards = useMemo(
    () => (guestMode ? { settings: guest.monitorSettings, signIn: (cardId: string, settings: MonitorSettings) => guestCardSignIn(cardId, { monitor: toApi(settings) }) } : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [guestMode, guest.monitorSettings],
  )
  // The cards' changes, saved (task #52): signed in on the card's message, as a guest in the browser.
  const cardDrafts = useCardDrafts()
  // A monitor changed by a sentence here (task #54): its page and the list read it again, once per change.
  const { onMonitorUpdated } = useMonitorCacheActions()
  const refreshedEdits = useRef(new Set<string>())
  const liveEdits = (active?.messages ?? NO_MESSAGES).flatMap((m) => (m.role === "ai" && m.type === "text" && m.monitorEdit?.live && m.monitorEdit.key ? [{ id: m.monitorEdit.monitorId, key: m.monitorEdit.key }] : []))
  const liveEditsKey = liveEdits.map((e) => e.key).join("\n")
  useEffect(() => {
    for (const edit of liveEdits) {
      if (refreshedEdits.current.has(edit.key)) continue
      refreshedEdits.current.add(edit.key)
      onMonitorUpdated(edit.id)
    }
    // Only when a change comes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveEditsKey, onMonitorUpdated])
  const draftsActiveId = active?.id
  // Another conversation opened: what waits is sent now, so coming back reads it from the backend.
  useEffect(() => {
    if (draftsActiveId) return () => void cardDrafts.flush()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftsActiveId])
  const drafts: PageDrafts | undefined = guestMode
    ? {
        monitor: (message) => ({ save: (settings) => keepGuestCardEdit(message.id, { monitor: toApi(settings) }), flush: () => Promise.resolve(), failed: false, retry: () => undefined }),
        report: (message) => ({ onEdit: (subject) => void (subject.trim() && keepGuestCardEdit(message.id, { subject: subject.trim() })), flush: () => Promise.resolve(), failed: false, retry: () => undefined }),
      }
    : active
      ? {
          monitor: (message) => {
            const conversationId = active.id
            const key = message.offerMessageId
            return {
              save: (settings, offer) => {
                // Shown so at once, here and on coming back; the backend has it a moment later.
                updateConversation(conversationId, (messages) => messages.map((m) => (m.id === message.id && m.role === "ai" && m.type === "monitor_offer" ? { ...m, offer } : m)))
                if (key && !DEMO_MODE) cardDrafts.queue(key, (leaving) => saveCardDraft(conversationId, key, { monitor: toApi(cleaned(settings)) }, leaving))
              },
              flush: () => (key ? cardDrafts.flush(key) : Promise.resolve()),
              failed: Boolean(key && cardDrafts.failed.has(key)),
              retry: () => key && cardDrafts.retry(key),
            }
          },
          report: (message) => {
            const conversationId = active.id
            const key = message.offerMessageId
            return {
              onEdit: (subject) => {
                updateConversation(conversationId, (messages) => messages.map((m) => (m.id === message.id && m.role === "ai" && m.type === "offer" ? { ...m, draft: { kind: m.draft?.kind ?? m.kind, subject } } : m)))
                const trimmed = subject.trim()
                if (key && trimmed && !DEMO_MODE) cardDrafts.queue(key, (leaving) => saveCardDraft(conversationId, key, { subject: trimmed }, leaving))
              },
              flush: () => (key ? cardDrafts.flush(key) : Promise.resolve()),
              failed: Boolean(key && cardDrafts.failed.has(key)),
              retry: () => key && cardDrafts.retry(key),
            }
          },
          reportAgain: (message) => {
            const conversationId = active.id
            const key = message.id
            return {
              onEdit: (subject) => {
                const trimmed = subject.trim()
                if (!trimmed) return
                updateConversation(conversationId, (messages) => messages.map((m) => (m.id === message.id && m.role === "report" ? { ...m, subject: trimmed } : m)))
                if (!DEMO_MODE) cardDrafts.queue(key, (leaving) => saveCardDraft(conversationId, key, { subject: trimmed }, leaving))
              },
              flush: () => cardDrafts.flush(key),
              failed: cardDrafts.failed.has(key),
              retry: () => cardDrafts.retry(key),
            }
          },
        }
      : undefined
  const guestErrorCode = guestError?.code
  // Above the box: how many free questions are left, or that they are used up (2026-12-15, rule 3).
  const guestExpired = Boolean(guest.chat?.expired) || guestErrorCode === "GUEST_INVALID"
  const guestUsedUp = guestExpired || guest.remaining <= 0
  // Guest questions switched off: said above the box from the start, in place of the count (joint run, item 4).
  const guestOff = guest.unavailable || guestErrorCode === "GUEST_UNAVAILABLE"
  // Today's free questions on the site all used (task #46): known when Ask AI opened, or from a question just sent.
  const guestDaily = guest.dailyLimit || guestErrorCode === GUEST_DAILY_LIMIT
  // Under the box: only what went wrong (never the count again), or that an answer is being written.
  // The connection went after the question got through (12-25): not 「回答还在生成」 while it is picked up again.
  const guestNotice = guest.sending ? (guest.reconnecting ? ta.guest.reconnecting : ta.guest.writing)
    : guestErrorCode === "GUEST_BUSY" || guestErrorCode === "GUEST_PENDING" ? ta.guest.busy
    : guestErrorCode === "GUEST_INPUT_INVALID" ? ta.guest.inputInvalid
    : guestErrorCode === "GUEST_REPLAY_UNAVAILABLE" ? ta.guest.replayUnavailable
    : guestDaily ? ta.guest.dailyLimit
    : guestErrorCode === "GUEST_RATE_LIMITED" ? ta.guest.rateLimited(guestError?.retryAfterSeconds)
    : guestErrorCode === "GUEST_SIGNUP_REQUIRED" ? ta.guest.linked
    // No credential could be taken when it was sent (12-25): the network, not the answer.
    : guestErrorCode === GUEST_OFFLINE ? ta.guest.offline
    // Got through, then the network went and did not come back within a minute: a reload fetches the answer (12-25).
    : guestErrorCode === GUEST_DISCONNECTED ? ta.guest.disconnected
    : guestErrorCode === "GUEST_EXHAUSTED" || guestErrorCode === "GUEST_INVALID" || guestErrorCode === "GUEST_UNAVAILABLE" ? null
    : guestError || guest.blockingPending ? ta.guest.failed
    : null
  // The network, not the answer: said where it is seen, in the error colour (12-25, owner).
  const guestNoticeNetwork = !guest.sending && (guestErrorCode === GUEST_OFFLINE || guestErrorCode === GUEST_DISCONNECTED)
  const guestAskBusy = guestMode && mode === "ask" && (guest.sending || Boolean(guest.blockingPending))
  // Reloaded (or come back) while an answer was on its way: fetched again with the same request ID, once
  // per visit (2026-12-15); the server goes on writing it meanwhile. A failure is handled as a send's.
  // Pending questions fetched again by themselves this visit (once each), and ones left pending here because
  // the network failed (12-25): those wait for Retry or a reload, not sent again at once behind the message.
  const resumed = useRef(new Set<string>())
  const waiting = guest.chat?.pending
  useEffect(() => {
    if (!guestMode || !waiting || guest.sending || resumed.current.has(waiting.request_id)) return
    resumed.current.add(waiting.request_id)
    const cut = guest.incomplete.has(`guest-${waiting.request_id}`)
    void sendGuest(waiting, true, cut)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guestMode, waiting])
  // Taken into the account: the conversation opens there, when the reader is still on it (not in another chat).
  useEffect(() => {
    const imported = (event: Event) => {
      const id = (event as CustomEvent<string>).detail
      if (id && !activeRef.current && window.location.pathname === "/ask") {
        // What the reader typed as a guest stays in the box of the conversation it became (task #90).
        setCarry({ from: null, to: id })
        pinChat(id)
      }
    }
    window.addEventListener(GUEST_IMPORTED_EVENT, imported)
    return () => window.removeEventListener(GUEST_IMPORTED_EVENT, imported)
  }, [])

  return (
    <main ref={mainRef} className="mx-auto flex min-h-[calc(100dvh-3.5rem)] max-w-3xl flex-col px-4 pt-6 sm:px-6 lg:min-h-dvh lg:pt-10">
      <div className="flex-1">
        {guest.importing && (
          <div className="mb-4 rounded-xl border border-rule bg-card p-3 text-sm text-body" role={guest.importFailed ? "alert" : "status"}>
            {guest.importFailed ? ta.guest.saveFailed : ta.guest.saving}
            {guest.importFailed && (
              <Button type="button" variant="outline" className="ml-2" onClick={() => void guest.save()}>
                {ta.retry}
              </Button>
            )}
          </div>
        )}
        {guestMessages.length > 0 ? (
          <div className="space-y-5 pb-6">
            {guestMessages.map((message) => {
              const cut = guest.incomplete.get(message.id)
              const view = (
                <MessageView
                  key={message.id}
                  message={message}
                  messages={guestMessages}
                  latestReport={false}
                  views={NO_VIEWS}
                  blocked={guest.sending}
                  acts={acts}
                  onReread={() => undefined}
                  onReloadChat={() => undefined}
                  balance={null}
                  cap={null}
                  flat={Boolean(pricing?.flat)}
                  reportPrice={pricing?.report_analysis}
                  estimates={pricing?.estimates}
                  onGenerate={(_kind, subject, from) => guestCardSignIn(from?.offerId, { subject })}
                  onAsk={(text) => ask(text, null, "ask")}
                  onMonitorMade={() => undefined}
                  monitorList={monitorList}
                  onStop={() => undefined}
                  onUpgrade={() => setGuestLogin("guest")}
                  readOnly={!guestMode}
                  guestCards={guestCards}
                  drafts={drafts}
                />
              )
              // Cut off midway (2026-12-15, rule 2): what was written stays, marked, and is asked again in place (no free question used).
              if (!cut || (guest.sending && guest.asked?.request_id === cut.request_id)) return view
              return (
                <div key={message.id} className="space-y-2">
                  {view}
                  <p className="flex flex-wrap items-center gap-x-2 pl-10 text-xs text-muted-foreground">
                    <CircleAlert className="h-3.5 w-3.5 text-warning" aria-hidden />
                    <span>{ta.guest.incomplete}</span>
                    {guestMode && (
                      <button
                        type="button"
                        disabled={guest.sending}
                        onClick={() => void sendGuest(cut, true, true)}
                        className="inline-flex cursor-pointer items-center gap-1 font-medium text-primary hover:text-primary-hover disabled:cursor-default disabled:opacity-50"
                      >
                        <RotateCcw className="h-3 w-3" />
                        {ta.retry}
                      </button>
                    )}
                  </p>
                </div>
              )
            })}
          </div>
        ) : !active && activeId && failed?.gone ? (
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
          <Welcome guest={guestMode} onSend={(text) => ask(text, null)} />
        ) : (
          <div className="space-y-5 pb-6">
            {active.messages.map((message) => (
              <MessageView
                key={message.id}
                message={message}
                messages={active.messages}
                latestReport={message.id === [...active.messages].reverse().find((m) => m.role === "report")?.id}
                view={cards.views.get(message.id)}
                views={cards.views}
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
                replyPrice={pricing?.reply}
                reportPrice={pricing?.report_analysis}
                estimates={pricing?.estimates}
                onGenerate={(kind, subject, from) => generate(active.id, kind, subject, from)}
                onAsk={(text, asked) => ask(text, active.id, asked)}
                onRetryReply={(replyId, text, asked) => retryReply(active.id, replyId, text, asked)}
                onMonitorMade={(monitor) => monitorMade(active.id, message.id, monitor)}
                monitorList={monitorList}
                onStop={stop}
                onUpgrade={() => setShowPricing(true)}
                onGetPoints={openPointsAction}
                readOnly={showingCached}
                drafts={drafts}
              />
            ))}
          </div>
        )}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (showingCached || blockedBy || guestAskBusy || draftTooLong) return
          ask(draft, active?.id ?? null)
        }}
        className="sticky bottom-14 z-30 -mx-4 bg-gradient-to-t from-radar-bg from-70% to-transparent px-4 pb-3 pt-4 sm:-mx-6 sm:px-6 lg:bottom-0 lg:pb-6"
      >
        {/* Today's free questions on the site all used: the line under the box says so; the reader's own count would mislead. */}
        {guestMode && !lapsed && mode === "ask" && !guest.checking && !guestDaily && (
          <p className="mb-1.5 flex flex-wrap items-center gap-x-2 px-1 text-xs text-muted-foreground" role="status">
            <span>{guestOff ? ta.guest.unavailable : guestExpired ? ta.guest.expired : guestUsedUp ? ta.guest.exhausted : ta.guest.remaining(guest.remaining)}</span>
            {(guestUsedUp || guestOff) && (
              <button type="button" className="font-medium text-primary hover:text-primary-hover" onClick={() => setGuestLogin(guestOff ? "ask" : guestExpired ? "guest" : exhaustedReason)}>
                {ta.guest.signIn}
              </button>
            )}
          </p>
        )}
        <div className={cn(cardStyles, "p-1.5")}>
          {/* Wraps and grows with the text up to about 8 lines (fewer on a short phone screen), then
              scrolls inside; the mode and send buttons stay under it. Enter sends, Shift+Enter breaks
              the line, an input method's Enter picks its word (lib/composer-keys.ts). */}
          <textarea
            ref={composerRef}
            rows={1}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (!sendsOnEnter(e)) return
              e.preventDefault()
              e.currentTarget.form?.requestSubmit()
            }}
            placeholder={ta.placeholders[mode]}
            aria-label={ta.inputLabel}
            disabled={blockedBy !== null || showingCached || guestAskBusy}
            className="block max-h-[min(13.5rem,30dvh)] min-h-10 w-full min-w-0 resize-none overflow-y-auto bg-transparent px-3 py-2 text-[15px] leading-6 text-foreground outline-none placeholder:truncate placeholder:text-faint"
          />
          <div className="flex items-center gap-2 pl-1.5">
          {/* 「报告」「监控」 (2026-12-12): a click turns one on, another turns it off; neither on is Ask AI. */}
          <div role="group" aria-label={ta.modeLabel} className="flex flex-wrap items-center gap-1.5 max-[359px]:gap-1">
            {BOX_MODES.map((m) => {
              const Icon = m === "report" ? FileText : Eye
              return (
                <Toggle
                  key={m}
                  variant="outline"
                  size="sm"
                  pressed={mode === m}
                  onPressedChange={() => {
                    setMode((current) => toggleMode(current, m))
                    setPickedIn({ chat: activeId })
                  }}
                  className="h-7 min-w-0 rounded-full px-3 text-xs text-muted-foreground shadow-none data-[state=on]:border-primary/40 data-[state=on]:bg-primary-soft data-[state=on]:text-primary max-[399px]:gap-0 max-[399px]:px-2.5 max-[359px]:px-2"
                >
                  {/* Under 400px wide the icons go, so 「Create report」「Create monitor」 and Send stay on one row. */}
                  <Icon className="size-3.5 max-[399px]:hidden" />
                  {ta.modeButtons[m]}
                </Toggle>
              )
            })}
          </div>
          <span className="flex-1" />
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
            <button type="submit" disabled={!ready || !draft.trim() || draftTooLong || showingCached || blockedBy !== null || guestAskBusy} className={cn(buttonStyles.primary, "h-10 w-10 shrink-0 px-0")} aria-label={ta.send}>
              <ArrowUp className="h-4 w-4" />
            </button>
          )}
          </div>
        </div>
        {draftTooLong ? (
          // Over the limit: a long paste is kept whole (never cut), said here, and not sent until shortened.
          <p className="mt-1.5 px-1 text-[11px] text-destructive" role="alert">{ta.tooLong(draftLimit, draftLength)}</p>
        ) : guestMode && lapsed ? (
          <p className="mt-1.5 px-1 text-[11px] text-muted-foreground" role="status">{ta.errors.SIGNED_OUT as string}</p>
        ) : guestMode && mode === "ask" ? (
          guestNotice && (
            <div
              className={`mt-1.5 flex flex-wrap items-center gap-x-2 px-1 text-xs ${guestNoticeNetwork ? "font-medium text-destructive" : guest.reconnecting ? "font-medium text-body" : "text-muted-foreground"}`}
              role={guestNoticeNetwork ? "alert" : "status"}
            >
              <span>{guestNotice}</span>
              {guest.blockingPending && !guest.sending && (
                <button type="button" className="font-medium text-primary hover:text-primary-hover" onClick={() => guest.blockingPending && void sendGuest(guest.blockingPending, true)}>{ta.retry}</button>
              )}
              {(guestDaily || guestErrorCode === "GUEST_SIGNUP_REQUIRED") && (
                <button type="button" className="font-medium text-primary hover:text-primary-hover" onClick={() => setGuestLogin(guestErrorCode === "GUEST_SIGNUP_REQUIRED" ? "guest" : "ask")}>{ta.guest.signIn}</button>
              )}
            </div>
          )
        ) : guestMode ? (
          <p className="mt-1.5 px-1 text-xs text-muted-foreground">{ta.guest.signUpOrIn}</p>
        ) : composerError ? (
          <p className="mt-1.5 px-1 text-[11px] text-destructive" role="alert">
            {problemText(ta, composerError, balance)}
            {composerError.code === "INSUFFICIENT_CREDITS" && (
              <button type="button" onClick={openPointsAction} className="ml-2 font-medium text-primary hover:text-primary-hover cursor-pointer">
                {canEndTrial ? t.billing.endTrial.triggerForCredits : ta.getPoints}
              </button>
            )}
          </p>
        ) : blockedBy ? (
          <p className="mt-1.5 px-1 text-[11px] text-muted-foreground" role="status">
            {ta.waitReply}
          </p>
        ) : (
          <p className="mt-1.5 px-1 text-[11px] text-muted-foreground">
            {mode === "report"
              ? ta.costHints.report(pricing?.report_analysis ?? null)
              : mode === "monitor"
                ? ta.costHints.monitor(monitorQuery.data?.limits?.run_credits ?? null)
                : ta.costHint(DEMO_MODE || isAuthenticated ? balance : undefined, pricing?.reply ?? 5)}
          </p>
        )}
      </form>
      {/* Phones: room for the bottom nav, so at the very bottom the box (sticky 3.5rem up) covers no message. */}
      <div aria-hidden className="h-14 shrink-0 lg:hidden" />

      <PricingModal open={showPricing} onOpenChange={setShowPricing} feature={ta.balanceLabel} />
      <EndTrialDialog
        open={showEndTrial}
        onOpenChange={setShowEndTrial}
        onSuccess={() => {
          setComposerProblem((current) => (current?.error.code === "INSUFFICIENT_CREDITS" ? null : current))
        }}
      />
      <LoginDialog open={guestLogin !== null && guestMode} reason={guestLogin ?? undefined} returnTo="/ask" onClose={() => setGuestLogin(null)} />
      {dialog}
    </main>
  )
}

/** Empty chat: what the monitors found lately, and questions to start from. */
function Welcome({ guest, onSend }: { guest: boolean; onSend: (text: string) => void }) {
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
        {!guest && <button
          onClick={() => onSend(SCHEDULE_EXAMPLE[locale])}
          className="flex items-center gap-2.5 rounded-lg border border-border bg-card px-3 py-2.5 text-left text-sm text-body transition-colors hover:border-primary/40 hover:text-primary cursor-pointer sm:col-span-2"
        >
          <CalendarClock className="h-4 w-4 shrink-0 text-muted-foreground" />
          {SCHEDULE_EXAMPLE[locale]}
        </button>}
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
const NO_MESSAGES: ChatMessage[] = []
const NO_VIEWS = new globalThis.Map<string, CardView>()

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
  /** Every report card's view, for an offer to find the start refused from it. */
  views: Map<string, CardView>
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
  /** What an Ask AI reply costs (GET /pricing `reply`). */
  replyPrice?: number
  /** What a report costs (GET /pricing `report_analysis`). */
  reportPrice?: number
  estimates?: Partial<Record<ReportKind, [number, number]>>
  onGenerate: (kind: ReportKind, subject: string, from?: { offerId?: string; cardId?: string; offerMessageId?: string }) => void
  /** Sends a question: in the box's mode, or in `asked` (a retry or a quick reply keeps its question's mode). */
  onAsk: (text: string, asked?: AskMode) => void
  /** 「再试一次」 under a reply: its question again in place, in its mode (task #52). Without it, the question is asked again. */
  onRetryReply?: (replyId: string, text: string, asked: AskMode) => void
  /** A monitor was made from this card. */
  onMonitorMade: (monitor: OfferMonitor) => void
  /** The reader's monitors, and whether the list is fresh from the backend (lib/data/ask-intents.ts offerMonitorView). */
  monitorList: { monitors: ReportMonitor[]; fresh: boolean }
  onStop: (runId?: string) => void
  onUpgrade: () => void
  onGetPoints?: () => void
  /** A guest's cards (2026-12-15): shown as the guest left them; clicking one asks them to sign in first. */
  guestCards?: { settings: (cardId: string) => MonitorSettings | undefined; signIn: (cardId: string, settings: MonitorSettings) => void }
  /** True while displaying a browser-cached snapshot before fresh server messages arrive. */
  readOnly?: boolean
  /** Saving the cards' changes (task #52). */
  drafts?: PageDrafts
}

function UserBubble({ children }: { children: React.ReactNode }) {
  return (
    <p className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-primary px-4 py-2.5 text-sm text-white">
      {children}
    </p>
  )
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
    // Sent in the report or monitor mode: a small tag says so.
    const tag = "mode" in message && message.mode ? <span className="mr-2 inline-block rounded-md border border-white/40 px-1.5 py-px align-[1px] text-[11px] leading-4 text-white/90">{ta.modes[message.mode]}</span> : null
    const bubble = (
      <UserBubble>
        {tag}
        {"starter" in message ? ta.starters[message.starter] : message.text}
      </UserBubble>
    )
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
  if (message.role === "report") {
    // Refused before any report was made, from an offer still here: the offer says why and keeps waiting (rule 8).
    if (props.view?.kind === "refused" && message.offerId && messages.some((m) => m.id === message.offerId)) return null
    // Deleted on the Reports page: gone from here too, its offer as if none was made (task #52, owner
    // 2026-12-16). One the report mode started has no offer: it comes back in its place as a card to
    // generate it again, its subject kept (task #54).
    if (props.view?.kind === "deleted") return generateAgainCard(messages, message) ? <GenerateAgainCard {...props} message={message} /> : null
    const card = <ReportMessageView {...props} message={message} />
    // Its 「下一步建议」 go with it, right under the card, once the report is written (not while it is
    // written or written again, nor once it was deleted).
    const view = props.view
    const followUp = followUpUnder(messages, message, view)
    if (!followUp) return card
    return (
      <div className="space-y-3">
        {card}
        <FollowUpView message={followUp} report={view?.kind === "report" ? view.body ?? message.report : undefined} replyPrice={props.replyPrice} onAsk={props.onAsk} onUpgrade={props.onUpgrade} readOnly={props.readOnly || props.blocked} />
      </div>
    )
  }
  if (message.type === "offer") return <OfferCard {...props} message={message} />
  if (message.type === "monitor_offer") {
    const under = followsReply(messages, message)
    // The card keeps what the reader changed on it when new values come: a sentence in Ask AI changes
    // only its parts (rule 13); the chat read again starts it afresh (lib/data/monitor-offer.ts).
    const card = <MonitorOfferCard key={`${message.id}:${message.offerMessageId ?? ""}`} offer={message.offer} offerMessageId={message.offerMessageId} edit={message.edit} lit={message.lit} monitor={offerMonitorView(message.monitor, props.monitorList)} readOnly={props.readOnly} onCreated={props.onMonitorMade} onUpgrade={props.onUpgrade} onGetPoints={props.onGetPoints} initialSettings={props.guestCards?.settings(message.id)} signInFirst={props.guestCards ? (settings) => props.guestCards?.signIn(message.id, settings) : undefined} drafts={props.readOnly ? undefined : props.drafts?.monitor(message)} />
    // Under a reply: lined up with its text, as the rest of that reply (as a report offer is).
    return under ? <div className="-mt-2 space-y-3 pl-10">{card}</div> : <AiBubble>{card}</AiBubble>
  }
  // Drawn with its report's card (above).
  if (message.type === "followup") return null
  // A reply: retrying asks the question it answered again, in place.
  const index = messages.indexOf(message)
  // Asked for a report or a monitor outright: the offer under it is the answer. An empty reply that
  // ended with nothing (an offer the page could not read) is not shown as an empty bubble either.
  if (isHiddenReply(messages, index)) return null
  const question = messages.slice(0, index).reverse().find((m) => m.role === "user")
  const asked: AskMode = question && "mode" in question && question.mode ? question.mode : "ask"
  const retry =
    !props.readOnly && question && "text" in question
      ? () => (props.onRetryReply ? props.onRetryReply(message.id, question.text, asked) : props.onAsk(question.text, asked))
      : undefined
  // The choices under a follow-up question (2026-12-11): clicking one sends it in the same mode. Only
  // under the latest question's reply; once something else is asked they are gone. Choices that came
  // with the program's question (batch 12-18c rule 2) show while the rest is still written; they can be
  // clicked once it is done, as anything asked waits for the reply being written. A reply stopped or
  // failed after its question keeps them, clickable (backend #288 saves them on it): live as they came
  // with the question, after a reload as saved.
  const latest = !messages.slice(index + 1).some((m) => m.role === "user")
  const quick = latest && message.quickReplies?.length ? message.quickReplies : []
  const choose = (text: string) => !props.readOnly && !props.blocked && props.onAsk(text, asked)
  const reply = <ReplyView message={message} cap={props.cap} flat={props.flat} onRetry={retry} onStop={props.onStop} onUpgrade={props.onUpgrade} onGetPoints={props.onGetPoints} quickReplies={quick} onQuickReply={props.readOnly || props.blocked ? undefined : choose} />
  // It changed a monitor that has no card in this conversation (task #54): the monitor shows under it, as it is now.
  const edited = offerMonitorView(editedMonitorUnder(messages, message), props.monitorList)
  if (!isMade(edited) || !message.monitorEdit) return reply
  const { changed, live } = message.monitorEdit
  return (
    <div className="space-y-3">
      {reply}
      <div className="-mt-2 pl-10">
        <MadeMonitorCard monitor={edited} lit={{ n: live ? 1 : 0, changed, live }} />
      </div>
    </div>
  )
}

/**
 * A report the report mode started, deleted on the Reports page (task #54): back in its place as a card
 * to generate it again, on the same subject (which can be changed, and is saved on its message). The new
 * report takes this card's place (the backend links it to the same message).
 */
function GenerateAgainCard({ message, balance, reportPrice, onGenerate, onUpgrade, onGetPoints, readOnly, drafts }: MessageViewProps & { message: ReportMessage }) {
  const kind = message.kind === "product" ? "product" : "market"
  const draft = readOnly ? undefined : drafts?.reportAgain?.(message)
  return (
    <AiBubble>
      <ReportOfferCard
        kind={kind}
        subject={message.subject}
        price={reportPrice ?? null}
        balance={balance}
        refusal={null}
        readOnly={readOnly}
        onUpgrade={onUpgrade}
        onGetPoints={onGetPoints}
        onGenerate={(subject) => (draft?.flush() ?? Promise.resolve()).then(() => onGenerate(kind, subject, { cardId: message.id, offerMessageId: message.id }))}
        onEdit={draft?.onEdit}
        draftFailed={draft?.failed}
        onRetryDraft={draft?.retry}
      />
    </AiBubble>
  )
}

/**
 * The card to confirm a report (report_offer). While it waits its type and subject can be changed on it
 * (2026-12-11), and 「生成报告 · 20 点」 starts it; a start refused before any report was made is said on
 * this card, which keeps waiting. Once taken it shows nothing: the report's own card, a window on the
 * report, stands for it. Under a reply it is lined up with the reply's text; on its own it is the answer.
 */
function OfferCard({ message, messages, views, balance, reportPrice, onGenerate, onUpgrade, onGetPoints, readOnly, drafts }: MessageViewProps & { message: OfferMessage }) {
  // Taken already (the backend names the report made from it; one on the same subject being written
  // keeps it taken). A reply or another report being written in the conversation does not hold it back.
  if (!offerOpen(message) && !offerReopened(message, messages, views)) return null
  const { offer } = message
  // What was last sent from it (a refused start shows it again), else what the analyst suggested.
  const shown = message.draft ?? { kind: message.kind, subject: offer.subject }
  // The kind stays the backend's own (2026-12-12): the reader never sees or picks it.
  const kind = shown.kind === "product" ? "product" : "market"
  // The last start from this card that the backend refused, on the card it made (reused when it is tried again).
  const refused = [...messages].reverse().find((m): m is ReportMessage => m.role === "report" && m.offerId === message.id && views.get(m.id)?.kind === "refused")
  const refusedView = refused ? views.get(refused.id) : undefined
  const refusal = refusedView?.kind === "refused" ? refusedView.error : null
  const price = reportPrice ?? (kind === offer.kind ? offer.estimate_credits?.[1] : undefined) ?? null
  const draft = readOnly ? undefined : drafts?.report(message)
  const card = (
    <ReportOfferCard
      kind={kind}
      subject={shown.subject}
      price={price}
      balance={balance}
      refusal={refusal}
      readOnly={readOnly}
      onUpgrade={onUpgrade}
      onGetPoints={onGetPoints}
      onGenerate={(subject) => {
        // A change still waiting to be saved is saved first (task #52): the card's draft is what the report was made from.
        return (draft?.flush() ?? Promise.resolve()).then(() => onGenerate(kind, subject, { offerId: message.id, ...(refused ? { cardId: refused.id } : {}) }))
      }}
      onEdit={draft?.onEdit}
      draftFailed={draft?.failed}
      onRetryDraft={draft?.retry}
    />
  )
  // Under a reply: no avatar of its own, lined up with the reply's text and close under it, so it reads as the rest of that reply.
  if (followsReply(messages, message)) return <div className="-mt-2 pl-10">{card}</div>
  return <AiBubble>{card}</AiBubble>
}

/** Why a run ended without delivering, what was given back, and what the reader can do about it. */
function RunProblem({ message, onRetry, onStop, onUpgrade, onGetPoints }: { message: RunMessage; onRetry?: () => void; onStop: (runId?: string) => void; onUpgrade: () => void; onGetPoints?: () => void }) {
  const t = useT()
  const ta = t.ask
  const canEndTrial = useEndTrialAvailability()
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
          <button onClick={onGetPoints ?? onUpgrade} className={cn(buttonStyles.primary, "h-8")}>
            {canEndTrial ? t.billing.endTrial.triggerForCredits : ta.getPoints}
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
function ReplyView({
  message,
  cap,
  flat,
  onRetry,
  onStop,
  onUpgrade,
  onGetPoints,
  quickReplies = [],
  onQuickReply,
}: {
  message: TextMessage
  cap: number | null
  flat: boolean
  onRetry?: () => void
  onStop: (runId?: string) => void
  onUpgrade: () => void
  onGetPoints?: () => void
  /** The choices under a follow-up question; `onQuickReply` absent while they cannot be sent (a reply is being written). */
  quickReplies?: string[]
  onQuickReply?: (text: string) => void
}) {
  const t = useT()
  const ta = t.ask
  const canEndTrial = useEndTrialAvailability()
  const running = message.status === "running"
  // Choices go under the program's text when the reply starts with one; under the whole reply otherwise.
  const { lead, rest } = replySections(message.text, quickReplies.length > 0 ? message.leadText : undefined)
  const choices = quickReplies.length > 0 && (
    <div className="flex flex-wrap gap-2">
      {quickReplies.map((text, index) => (
        <Button key={`${text}-${index}`} type="button" variant="secondary" size="sm" disabled={!onQuickReply} onClick={() => onQuickReply?.(text)}>
          {text}
        </Button>
      ))}
    </div>
  )
  return (
    <AiBubble>
      <RunSteps steps={message.steps} status={message.status} flat={flat} writing={message.text.length > 0} className="rounded-lg border border-border bg-subtle/60 px-3 py-2.5" />
      {/* The program's question at the start (batch 12-18 rule 1): its choices right under it, then the rest of the answer. */}
      {lead && <Markdown text={lead} />}
      {lead && choices}
      {rest ? (
        <div>
          <Markdown text={rest} />
          {running && <span className="mt-1 inline-block h-3.5 w-1.5 animate-pulse rounded-sm bg-primary" aria-hidden />}
        </div>
      ) : lead ? (
        // Only the program's question so far (batch 12-18c rule 2): the rest is still being written under its choices.
        running && <span className="inline-block h-3.5 w-1.5 animate-pulse rounded-sm bg-primary" aria-hidden />
      ) : (
        // Waiting for a slot (backend #156) or getting started: where the answer will be written. Once
        // it looks things up, the step line above says what it is doing.
        running && message.steps.length === 0 && <RunWaiting position={message.queuePosition} />
      )}
      {!lead && choices}
      {/* The mode's turn did not start for want of points (2026-12-12): the text says so; points are a click away. */}
      {message.needsPoints && (
        <Button type="button" size="sm" className="w-fit" onClick={onGetPoints ?? onUpgrade}>
          {canEndTrial ? t.billing.endTrial.triggerForCredits : ta.getPoints}
        </Button>
      )}
      <RunNotices codes={message.notices} cap={cap} />
      {message.sources.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          {ta.replySources}
          {/* The site, with the page when two are on the same site (#64); the whole address on hover. */}
          {sourceLabels(message.sources).map((label, index) => (
            <a key={`${message.sources[index]}-${index}`} href={message.sources[index]} title={message.sources[index]} target="_blank" rel="noreferrer noopener" className="inline-flex max-w-[16rem] items-center gap-1 truncate rounded-md border border-border bg-card px-2 py-0.5 text-body hover:text-foreground">
              <ExternalLink className="h-3 w-3 shrink-0" />
              <span className="truncate">{label}</span>
            </a>
          ))}
        </div>
      )}
      {(message.status === "failed" || message.status === "canceled") && <RunProblem message={message} onRetry={onRetry} onStop={onStop} onUpgrade={onUpgrade} onGetPoints={onGetPoints} />}
      {message.status === "done" && message.points > 0 && <p className="text-xs tabular-nums text-muted-foreground">{ta.spent(message.points)}</p>}
      {/* Only changed a monitor draft (rule 13): nothing was charged, and it says so. */}
      {message.status === "done" && message.points === 0 && message.cardEdit && <p className="text-xs text-muted-foreground">{ta.notCharged}</p>}
    </AiBubble>
  )
}

/**
 * A report card: a window on one report (owner's skeleton, 2026-12-09). It shows the report as the
 * backend has it (`view`), the same as its row on the Reports page, with the same actions: Stop while it
 * is written or queued, Generate again once it failed or was stopped, View report once it is ready.
 */
function ReportMessageView({ message, messages, view = { kind: "starting" }, latestReport, cap, flat, reportPrice, onGenerate, onStop, onUpgrade, onGetPoints, readOnly, blocked, acts, onReread, onReloadChat }: MessageViewProps & { message: ReportMessage }) {
  const t = useT()
  // The offer this card came from was used again since (another card made its report): this one is not started again.
  const offer = message.offerId ? messages.find((m) => m.id === message.offerId) : undefined
  const offerUsed = Boolean(offer && offer.role === "ai" && offer.type === "offer" && (offer.reportId || offer.starting))
  const ta = t.ask
  // 「报告」 for product and market reports alike (2026-12-12); an older kind keeps its name.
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
      {error && <CardActionError error={error} onUpgrade={onUpgrade} onGetPoints={onGetPoints} />}
    </div>
  )

  // Deleted on the Reports page: not drawn (MessageView), its offer back as if none was made (task #52).
  if (view.kind === "deleted") return null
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
          onGetPoints={onGetPoints}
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
        {error && <CardActionError error={error} onUpgrade={onUpgrade} onGetPoints={onGetPoints} />}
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
function CardActionError({ error, onUpgrade, onGetPoints }: { error: ReportActionError; onUpgrade: () => void; onGetPoints?: () => void }) {
  const t = useT()
  const ta = t.ask
  const canEndTrial = useEndTrialAvailability()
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
        <button type="button" onClick={onGetPoints ?? onUpgrade} className="font-medium text-primary hover:text-primary-hover cursor-pointer">
          {canEndTrial ? t.billing.endTrial.triggerForCredits : ta.getPoints}
        </button>
      )}
    </p>
  )
}

/** After a report: offer to keep watching its subject (a new monitor with the sentence filled in), and the follow-ups the analyst suggests. */
function FollowUpView({ message, report, replyPrice, onAsk, readOnly }: { message: FollowUpMessage; report?: RadarReport; replyPrice?: number; onAsk: (text: string) => void; onUpgrade: () => void; readOnly?: boolean }) {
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
            {ta.followUps} · {ta.followUpCost(replyPrice ?? 5)}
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
