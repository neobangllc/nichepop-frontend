"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ArrowLeft, ChevronRight, Hourglass, ListChecks, Loader2, MessageSquare, MoreHorizontal, Plus, RotateCcw, Search, Trash2, X } from "lucide-react"
import { ApiErrorNotice } from "@/components/account/ui"
import { usePricing } from "@/components/chat/run-steps"
import { useLocale, useT } from "@/components/i18n/locale-provider"
import { usePoints } from "@/components/monitors/use-plan"
import { PricingModal } from "@/components/pricing-modal"
import { ReportView as OneOffReportView } from "@/components/radar/report-view"
import { buttonStyles, cardStyles } from "@/components/radar/ui"
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog"
import { Checkbox } from "@/components/ui/checkbox"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { useChatStore } from "@/components/workspace/chat-store"
import { EmptyState, ErrorState, LoadingState } from "@/components/workspace/resource-states"
import { useQueryClient } from "@tanstack/react-query"
import { useWorkspaceOwner } from "@/hooks/use-cached-query"
import { readSession } from "@/lib/auth"
import { forgetReportsFromCache, useReport, type useReportHistory } from "@/hooks/use-daily-reports"
import { ApiError } from "@/lib/api"
import { refusedWhileGenerating } from "@/lib/api/client"
import { SECTION_KEYS } from "@/lib/api/daily-reports"
import { conversationForReport, createReport, deleteReport, reportFailure, retryReport, type OneOffReport, type ReportFailure, type ReportRow, type ReportRowKind } from "@/lib/api/report-list"
import { askAboutReport, refreshChatList, showsAskAI } from "@/lib/data/ask-about-report"
import { queuePlace } from "@/lib/data/chat"
import { canAfford, canRetryReport, deleteEach, newReportError, newRequestId, reportPrice, retriedReportGone, retryFailedReport, type NewReportError, type NewReportKind } from "@/lib/data/new-report"
import { showRetried } from "@/lib/data/report-retry"
import { heldPoints } from "@/lib/data/run-error"
import { workspaceKeys } from "@/lib/data/workspace-cache"
import { DEMO_MODE } from "@/lib/demo"
import { cn } from "@/lib/utils"
import { formatMoment, formatReportDate } from "./report-frame"
import { Tag } from "./report-item"
import { ReportNotices } from "./report-notices"
import { ReportView as DailyReportView } from "./report-view"

/** Ask AI: the other way to a report, for when the reader is not sure what they need. */
export function AskLink({ className, primary = false }: { className?: string; primary?: boolean }) {
  const t = useT().dailyReports
  return (
    <Link href="/ask" className={cn(primary ? buttonStyles.primary : buttonStyles.secondary, "h-9", className)}>
      <MessageSquare className="h-4 w-4" />
      {t.list.ask}
    </Link>
  )
}

/** "New report": the way to a report when the reader knows what they want. */
export function NewReportButton({ onClick, className }: { onClick: () => void; className?: string }) {
  const t = useT().dailyReports
  return (
    <button type="button" onClick={onClick} className={cn(buttonStyles.primary, "h-9", className)}>
      <Plus className="h-4 w-4" />
      {t.create.button}
    </button>
  )
}

/** Where "Ask AI" on a report goes in demo builds: its conversation when it has a real one, else Ask AI (unchanged). */
const demoChatOf = (report: { conversation_id?: string }) =>
  report.conversation_id && report.conversation_id !== "demo" ? `/ask?c=${encodeURIComponent(report.conversation_id)}` : "/ask"

/**
 * "Ask AI" on a report: asks the backend for its conversation (`POST /reports/:id/conversation`) and
 * opens it. A report made on the Reports page is written in a conversation kept out of the Ask AI list
 * until then (owner, 2026-12-09); asking shows it there, or makes a new one holding the report when its
 * own is gone. So the Ask AI list is read again before going there, every time. One request at a time,
 * so clicking twice makes one conversation. `problem`: why it could not open (the report did not come
 * out, it is gone, or an error). `onGone`: the report no longer exists; it leaves the page.
 */
function useAskAboutReport() {
  const router = useRouter()
  const client = useQueryClient()
  const { owner } = useWorkspaceOwner()
  const [asking, setAsking] = useState<string | null>(null)
  const [problem, setProblem] = useState<{ id: string; kind: "notReady" | "generating" | "gone" | "error" } | null>(null)
  const busy = useRef(false)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const ask = async (report: { id: string; conversation_id?: string }, onGone?: (stillHere: boolean) => void) => {
    if (DEMO_MODE) return router.push(demoChatOf(report))
    if (busy.current) return
    busy.current = true
    setAsking(report.id)
    setProblem(null)
    const outcome = await askAboutReport(report, conversationForReport)
    busy.current = false
    // Another account signed in meanwhile (another tab): this one's conversation is not opened for it.
    if (!owner || readSession()?.user.id !== owner) {
      if (mounted.current) setAsking(null)
      return
    }
    if (outcome.kind === "open") {
      // It may have just been shown (or made): the Ask AI list is read before going there, so it is on
      // it (waited for a few seconds at most). The report may point at a new conversation now.
      if (outcome.created) {
        void client.invalidateQueries({ queryKey: workspaceKeys.reportsAll(owner) })
        void client.invalidateQueries({ queryKey: workspaceKeys.reportAnyLocale(owner, report.id) })
      }
      await refreshChatList(client, CHAT_LIST_WAIT_MS)
      if (!mounted.current) return
      // Checked again after the wait: another account may have signed in meanwhile.
      if (readSession()?.user.id !== owner) return setAsking(null)
      setAsking(null)
      router.push(`/ask?c=${encodeURIComponent(outcome.conversationId)}`)
      return
    }
    if (outcome.kind === "gone") onGone?.(mounted.current)
    // What the page shows of it is out of date (it is being written again, say): read it again.
    if (outcome.kind === "generating" || outcome.kind === "notReady") {
      void client.invalidateQueries({ queryKey: workspaceKeys.reportsAll(owner) })
      void client.invalidateQueries({ queryKey: workspaceKeys.reportAnyLocale(owner, report.id) })
    }
    if (!mounted.current) return
    setAsking(null)
    setProblem({ id: report.id, kind: outcome.kind })
  }
  const problemText = (t: { notFound: string; list: { openChatNotReady: string; openChatGenerating: string; openChatFailed: string } }) =>
    !problem
      ? ""
      : problem.kind === "notReady"
        ? t.list.openChatNotReady
        : problem.kind === "generating"
          ? t.list.openChatGenerating
          : problem.kind === "gone"
            ? t.notFound
            : t.list.openChatFailed
  return { ask, asking, problem, problemText, clearProblem: () => setProblem(null) }
}

/** How long "Ask AI" waits for the Ask AI list to be read again before going to the conversation anyway. */
const CHAT_LIST_WAIT_MS = 3_000

/** A `generating` report that is still waiting for a slot (backend #156): its place, else nothing. */
const queuedAt = (report: { status: string; queue_position?: number }) => (report.status === "generating" ? queuePlace(report.queue_position) : undefined)

function StatusTag({ status, queued }: { status: string; queued?: number }) {
  const t = useT().dailyReports
  if (status === "generating") {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-primary-soft px-1.5 py-0.5 text-[11px] font-semibold text-primary">
        {queued ? <Hourglass className="h-3 w-3" /> : <Loader2 className="h-3 w-3 animate-spin" />}
        {queued ? t.list.queued : t.list.generating}
      </span>
    )
  }
  if (status === "failed") return <Tag tone="bad">{t.history.failed}</Tag>
  return null
}

/** Why a failed report failed (read from its run), and that nothing was charged. */
export function useFailureText(report: { status: string; run_id?: string }) {
  const t = useT().dailyReports.list
  const runId = report.status === "failed" ? report.run_id : undefined
  const [failure, setFailure] = useState<{ runId: string; value: ReportFailure | null } | null>(null)
  useEffect(() => {
    if (!runId) return
    let stale = false
    void reportFailure(runId).then((value) => !stale && setFailure({ runId, value }))
    return () => {
      stale = true
    }
  }, [runId])
  const code = failure && failure.runId === runId ? failure.value?.code : undefined
  if (!code) return t.failedText
  return t.failedWith(t.failure[code] ?? t.failure.generic)
}

function HistoryRow({
  report,
  selecting,
  selected,
  retrying,
  retryDisabled,
  asking,
  askDisabled,
  onSelect,
  onRetry,
  onAsk,
  onDelete,
}: {
  report: ReportRow
  selecting: boolean
  selected: boolean
  retrying?: boolean
  retryDisabled?: boolean
  /** "Ask AI" is opening this report's conversation. */
  asking?: boolean
  /** Another report's "Ask AI" is on its way: one at a time. */
  askDisabled?: boolean
  onSelect: (on: boolean) => void
  onRetry?: () => void
  onAsk: () => void
  onDelete: () => void
}) {
  const dict = useT()
  const t = dict.dailyReports
  const locale = useLocale()
  const daily = report.kind === "daily"
  const counts = daily ? SECTION_KEYS.filter((key) => key !== "actions" && (report.counts?.[key] ?? 0) > 0) : []
  const title = daily ? (report.date ? formatReportDate(report.date, locale) : formatMoment(report.created_at, locale)) : report.subject ?? ""
  const failed = useFailureText(report)
  const generating = report.status === "generating"
  const queued = queuedAt(report)
  const detail = daily
    ? counts.map((key) => `${t.sections[key]} ${t.history.items(report.counts?.[key] ?? 0)}`).join(" · ")
    : generating
      ? queued ? t.list.queuedText(queued) : t.list.generatingText
      : report.status === "failed"
        ? failed
        : report.headline

  return (
    <li className={cn("flex items-center transition-colors hover:bg-paper-3", selected && "bg-primary-soft/40")}>
      {selecting && (
        <span className="flex shrink-0 items-center pl-4 sm:pl-5">
          <Checkbox checked={selected} onCheckedChange={(on) => onSelect(on === true)} aria-label={t.list.selectRow(title)} />
        </span>
      )}
      <Link
        href={`/reports/${encodeURIComponent(report.id)}`}
        onClick={(e) => {
          // While choosing, a click on the row picks it instead of opening it.
          if (!selecting) return
          e.preventDefault()
          onSelect(!selected)
        }}
        className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3.5 sm:px-5"
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Tag>{daily ? t.list.daily : dict.reports.kinds[report.kind as Exclude<ReportRow["kind"], "daily">]?.title ?? report.kind}</Tag>
            <span className="min-w-0 truncate text-sm font-semibold text-foreground">{title}</span>
            <StatusTag status={report.status} queued={queued} />
            {report.demo && <Tag>{t.history.demo}</Tag>}
          </div>
          {detail && <p className={cn("mt-1 truncate text-xs", report.status === "failed" ? "text-destructive" : "text-muted-foreground")}>{detail}</p>}
        </div>
        <span className="hidden shrink-0 text-xs text-muted-foreground tabular-nums sm:block">{formatMoment(report.created_at, locale)}</span>
        {!selecting && <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />}
      </Link>
      {!selecting && !daily && (
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              disabled={retrying}
              aria-label={t.list.rowOptions(title)}
              className="mr-2 flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-paper-3 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-60 data-[state=open]:bg-paper-3 sm:mr-3"
            >
              {retrying ? <Loader2 className="h-4 w-4 animate-spin" /> : <MoreHorizontal className="h-4 w-4" />}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" side="bottom" className="radar-theme min-w-44">
            {onRetry && (
              <DropdownMenuItem disabled={retryDisabled} className="cursor-pointer" onSelect={onRetry}>
                {retrying ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
                {t.list.retry}
              </DropdownMenuItem>
            )}
            {showsAskAI(report) && (
              <DropdownMenuItem disabled={asking || askDisabled} className="cursor-pointer" onSelect={onAsk}>
                {asking ? <Loader2 className="h-4 w-4 animate-spin" /> : <MessageSquare className="h-4 w-4" />}
                {t.list.openChat}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem disabled={retrying} className="cursor-pointer text-destructive focus:text-destructive" onSelect={onDelete}>
              <Trash2 className="h-4 w-4 text-destructive" />
              {t.list.delete}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </li>
  )
}

/**
 * Asks before deleting one report or several; the list says afterwards which ones could not be deleted.
 * `generating`: how many of them are still being written or waiting for a slot. Deleting stops them and
 * nothing is charged for them (backend #156/#190), which the dialog says.
 */
function DeleteDialog({ ids, titles, generating, busy, onCancel, onConfirm }: { ids: string[] | null; titles: string[]; generating: number; busy: boolean; onCancel: () => void; onConfirm: () => void }) {
  const t = useT().dailyReports.list
  const n = ids?.length ?? 0
  return (
    <AlertDialog open={ids !== null} onOpenChange={(open) => !open && !busy && onCancel()}>
      <AlertDialogContent className="radar-theme max-w-md bg-paper">
        <AlertDialogHeader>
          <AlertDialogTitle>{t.deleteTitle(n)}</AlertDialogTitle>
          <AlertDialogDescription>
            {n === 1 && titles[0] && <span className="mb-1 block font-medium text-foreground">{titles[0]}</span>}
            {n === 1 ? (generating ? t.deleteGenerating : t.deleteText) : t.deleteTextMany}
            {n > 1 && generating > 0 && <span className="mt-2 block font-medium text-foreground">{t.deleteGeneratingMany(generating)}</span>}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <button type="button" onClick={onCancel} disabled={busy} className="btn btn--soft h-9">
            {t.cancel}
          </button>
          <button type="button" onClick={onConfirm} disabled={busy} className="btn btn--soft h-9 text-destructive">
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {t.delete}
          </button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/** The filter's order. Product and market are always there; the kinds no longer offered and the scheduled ones only when the list has some. */
const FILTER_KINDS: ReportRowKind[] = ["product", "market", "keyword", "idea"]
const ALWAYS: ReportRowKind[] = ["product", "market"]

type History = ReturnType<typeof useReportHistory>

/** /reports: every report, newest first, with a filter by kind; each can be deleted, or several at once. */
export function ReportHistory({ history, onNew }: { history: History; onNew?: () => void }) {
  const dict = useT()
  const locale = useLocale()
  const t = dict.dailyReports
  const router = useRouter()
  const pricing = usePricing()
  const { balance, freshBalance } = usePoints()
  const [kind, setKind] = useState<ReportRowKind | "all">("all")
  const [query, setQuery] = useState("")
  const [selecting, setSelecting] = useState(false)
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [confirm, setConfirm] = useState<string[] | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [notice, setNotice] = useState<{ tone: "good" | "bad"; text: string } | null>(null)
  const [retryingId, setRetryingId] = useState<string | null>(null)
  const [retryError, setRetryError] = useState<{ error: NewReportError; kind: NewReportKind } | null>(null)
  const [pricingOpen, setPricingOpen] = useState(false)
  const retryingRef = useRef(false)
  const requestIdsRef = useRef<Map<string, string>>(new Map())
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])
  const { forgetReports, reloadConversation } = useChatStore()
  const client = useQueryClient()
  const { owner } = useWorkspaceOwner()
  const asker = useAskAboutReport()

  const retryRow = async (report: ReportRow) => {
    if (report.status !== "failed" || !canRetryReport(report) || retryingRef.current || deleting) return
    setNotice(null)
    setRetryError(null)
    const price = reportPrice(pricing, report.kind)
    // Never gate retry on browser-cached balance; wait for live /usage (backend checks on submit either way).
    if (!canAfford(freshBalance, price)) {
      setRetryError({ error: { code: "INSUFFICIENT_CREDITS", need: price ?? undefined, balance: freshBalance ?? undefined }, kind: report.kind })
      return
    }
    retryingRef.current = true
    setRetryingId(report.id)
    let requestId = requestIdsRef.current.get(report.id)
    if (!requestId) {
      requestId = newRequestId()
      requestIdsRef.current.set(report.id, requestId)
    }
    try {
      const created = await retryFailedReport(
        report.id,
        { kind: report.kind, subject: report.subject.trim(), request_id: requestId, locale },
        { retry: DEMO_MODE ? undefined : retryReport, create: createReport, remove: deleteReport },
      )
      requestIdsRef.current.delete(report.id)
      if (created.id === report.id) {
        // Retried in place: its row turns to being written right here (and is polled); its card in
        // Ask AI follows when that conversation is next opened.
        showRetried(client, owner, created)
        if (report.conversation_id) reloadConversation(report.conversation_id)
        retryingRef.current = false
        if (mountedRef.current) setRetryingId(null)
        return
      }
      // An older backend made a new report: the failed one goes, and the new one opens.
      forgetReports([{ id: report.id, runId: report.run_id }])
      history.forget([report.id])
      if (!mountedRef.current) return
      router.push(`/reports/${encodeURIComponent(created.id)}`)
    } catch (error) {
      retryingRef.current = false
      // Deleted meanwhile (another tab): it leaves the list.
      if (retriedReportGone(error)) {
        requestIdsRef.current.delete(report.id)
        forgetReports([{ id: report.id, runId: report.run_id }])
        history.forget([report.id])
        if (!mountedRef.current) return
        setRetryingId(null)
        setNotice({ tone: "bad", text: t.notFound })
        return
      }
      const problem = newReportError(error)
      // Not failed any more (retried in another tab, say): read again, nothing to say.
      if (problem.code === "REPORT_NOT_FAILED") {
        requestIdsRef.current.delete(report.id)
        void history.refresh()
      }
      if (!mountedRef.current) return
      if (problem.code !== "REPORT_NOT_FAILED") setRetryError({ error: problem, kind: report.kind })
      setRetryingId(null)
    }
  }

  const titleOf = (id: string) => history.reports.find((r) => r.id === id)?.subject ?? id
  const isGenerating = (id: string) => history.reports.some((r) => r.id === id && r.status === "generating")
  const remove = async () => {
    if (!confirm || retryingRef.current) return
    setDeleting(true)
    const outcome = await deleteEach(confirm, deleteReport)
    setDeleting(false)
    setConfirm(null)
    // Gone here, from its chat's card, and from what the list asks again about (no more polling for it).
    forgetReports(outcome.deleted.map((id) => ({ id, runId: history.reports.find((r) => r.id === id)?.run_id })))
    history.forget(outcome.deleted)
    // What failed stays chosen, to try again.
    setSelected(new Set(outcome.failed.map((f) => f.id)))
    if (outcome.failed.length === 0) {
      setSelecting(false)
      setNotice({ tone: "good", text: t.list.deleted(outcome.deleted.length) })
      return
    }
    const generating = outcome.failed.filter((f) => f.code === "REPORT_GENERATING").map((f) => titleOf(f.id))
    const other = outcome.failed.filter((f) => f.code !== "REPORT_GENERATING").map((f) => titleOf(f.id))
    const lines = [outcome.deleted.length > 0 ? t.list.deleted(outcome.deleted.length) : "", other.length ? t.list.notDeleted(other.join("、")) : "", generating.length ? t.list.notDeletedGenerating(generating.join("、")) : ""]
    setNotice({ tone: "bad", text: lines.filter(Boolean).join(locale === "zh" ? "" : " ") })
    // A row that turned out to be generating is shown as such again.
    if (generating.length) void history.refresh()
  }

  if (history.error) return <ErrorState error={history.error} onRetry={() => void history.reload()} />
  if (history.loading && history.reports.length === 0) return <LoadingState />
  if (history.reports.length === 0) {
    return (
      <div className="space-y-4">
        {notice && <Notice notice={notice} onClose={() => setNotice(null)} />}
        <EmptyState
          title={t.list.emptyTitle}
          text={t.list.emptyText}
          action={
            <div className="flex flex-wrap gap-2">
              {onNew && <NewReportButton onClick={onNew} />}
              <AskLink primary={!onNew} />
            </div>
          }
        />
      </div>
    )
  }

  // The filter works on the rows loaded so far: the API lists every kind together.
  const q = query.trim().toLowerCase()
  const shown = history.reports.filter((report) => (kind === "all" || report.kind === kind) && (!q || `${report.subject ?? ""} ${report.headline ?? ""}`.toLowerCase().includes(q)))
  const present = new Set(history.reports.map((report) => report.kind))
  const filters: { id: ReportRowKind | "all"; label: string }[] = [
    { id: "all", label: t.list.all },
    ...FILTER_KINDS.filter((k) => ALWAYS.includes(k) || present.has(k)).map((k) => ({ id: k, label: dict.reports.kinds[k as Exclude<ReportRowKind, "daily">].short })),
  ]
  // Only what is shown can be chosen; one still being written too (deleting stops it).
  const choosable = shown.filter((r) => r.kind !== "daily").map((r) => r.id)
  const chosen = [...selected].filter((id) => history.reports.some((r) => r.id === id))
  const allChosen = choosable.length > 0 && choosable.every((id) => selected.has(id))

  return (
    <div className="space-y-4">
      <label className="relative block">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t.list.search}
          aria-label={t.list.search}
          className="h-10 w-full rounded-lg bg-raised pl-9 pr-3 text-sm text-foreground outline-none ring-1 ring-rule placeholder:text-faint focus:ring-2 focus:ring-sky"
        />
      </label>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="group" aria-label={t.list.filter} className="flex flex-wrap gap-1.5">
          {filters.map((filter) => (
            <button
              key={filter.id}
              type="button"
              aria-pressed={kind === filter.id}
              onClick={() => setKind(filter.id)}
              className={cn(
                "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3 text-sm ring-1 transition-colors",
                kind === filter.id ? "bg-foreground font-medium text-background ring-foreground" : "bg-card text-body ring-rule hover:bg-paper-3",
              )}
            >
              {filter.label}
              <span className={cn("text-xs tabular-nums", kind === filter.id ? "opacity-70" : "text-muted-foreground")}>
                {filter.id === "all" ? history.reports.length : history.reports.filter((report) => report.kind === filter.id).length}
              </span>
            </button>
          ))}
        </div>
        {!selecting && (
          <button
            type="button"
            disabled={retryingId !== null || deleting}
            onClick={() => {
              setSelecting(true)
              setSelected(new Set())
              setNotice(null)
            }}
            className={cn(buttonStyles.ghost, "h-8")}
          >
            <ListChecks className="h-4 w-4" />
            {t.list.select}
          </button>
        )}
      </div>
      {selecting && (
        <div className={cn(cardStyles, "sticky top-2 z-10 flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5")}>
          <label className="flex cursor-pointer items-center gap-2 text-sm text-body">
            <Checkbox
              checked={allChosen}
              disabled={choosable.length === 0}
              onCheckedChange={(on) => setSelected(on === true ? new Set(choosable) : new Set())}
              aria-label={t.list.selectAll}
            />
            {t.list.selectAll}
          </label>
          <span className="text-sm font-medium text-foreground tabular-nums">{t.list.selected(chosen.length)}</span>
          <span className="ml-auto flex items-center gap-2">
            <button type="button" disabled={chosen.length === 0} onClick={() => setConfirm(chosen)} className={cn(buttonStyles.secondary, "h-8 text-destructive")}>
              <Trash2 className="h-3.5 w-3.5" />
              {t.list.deleteSelected}
            </button>
            <button
              type="button"
              onClick={() => {
                setSelecting(false)
                setSelected(new Set())
              }}
              className={cn(buttonStyles.ghost, "h-8")}
            >
              {t.list.doneSelecting}
            </button>
          </span>
        </div>
      )}
      {notice && <Notice notice={notice} onClose={() => setNotice(null)} />}
      {asker.problem && <Notice notice={{ tone: "bad", text: asker.problemText(t) }} onClose={asker.clearProblem} />}
      {retryError && (
        <RetryErrorNotice
          error={retryError.error}
          kind={retryError.kind}
          price={reportPrice(pricing, retryError.kind)}
          balance={balance}
          onGetPoints={() => setPricingOpen(true)}
          onClose={() => setRetryError(null)}
        />
      )}
      {shown.length === 0 ? (
        <p className={cn(cardStyles, "px-5 py-8 text-center text-sm text-muted-foreground")}>{q ? (history.exhausted ? t.list.noneFound : t.list.noneFoundYet) : history.exhausted ? t.list.noneOfKind : t.list.noneOfKindYet}</p>
      ) : (
        <ul className={cn(cardStyles, "divide-y divide-border overflow-hidden")}>
          {shown.map((report) => (
            <HistoryRow
              key={report.id}
              report={report}
              selecting={selecting}
              selected={selected.has(report.id)}
              retrying={retryingId === report.id}
              retryDisabled={retryingId !== null || deleting}
              onSelect={(on) =>
                setSelected((previous) => {
                  const next = new Set(previous)
                  if (on) next.add(report.id)
                  else next.delete(report.id)
                  return next
                })
              }
              onRetry={report.status === "failed" && canRetryReport(report) ? () => void retryRow(report) : undefined}
              asking={asker.asking === report.id}
              askDisabled={asker.asking !== null}
              onAsk={() => {
                setNotice(null)
                // Deleted meanwhile (another tab): it leaves the list.
                void asker.ask(report, () => {
                  forgetReports([{ id: report.id, runId: report.run_id }])
                  history.forget([report.id])
                })
              }}
              onDelete={() => {
                setNotice(null)
                asker.clearProblem()
                setRetryError(null)
                setConfirm([report.id])
              }}
            />
          ))}
        </ul>
      )}
      {history.moreError != null && <ErrorState error={history.moreError} onRetry={() => void history.loadMore()} />}
      {!history.exhausted && (
        <button type="button" onClick={() => void history.loadMore()} disabled={history.loadingMore} className={cn(buttonStyles.secondary, "h-9 w-full")}>
          {history.loadingMore && <Loader2 className="h-4 w-4 animate-spin" />}
          {t.history.loadMore}
        </button>
      )}
      <DeleteDialog ids={confirm} titles={(confirm ?? []).map(titleOf)} generating={(confirm ?? []).filter(isGenerating).length} busy={deleting} onCancel={() => setConfirm(null)} onConfirm={() => void remove()} />
      <PricingModal open={pricingOpen} onOpenChange={setPricingOpen} feature={t.create.title} />
    </div>
  )
}

function RetryErrorNotice({
  error,
  kind,
  price,
  balance,
  onGetPoints,
  onClose,
}: {
  error: NewReportError
  kind: NewReportKind
  price: number | null
  balance: number | null
  onGetPoints: () => void
  onClose?: () => void
}) {
  const t = useT().dailyReports
  const text =
    error.code === "INVALID"
      ? t.create.errors.INVALID[kind]
      : error.code === "INSUFFICIENT_CREDITS"
        ? t.create.errors.INSUFFICIENT_CREDITS(error.need ?? price ?? 0, error.balance ?? balance ?? 0, heldPoints(error.balance, balance))
        : t.create.errors[error.code]
  return (
    <div role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-danger-soft px-3 py-2.5 text-sm text-destructive">
      <span className="min-w-0 flex-1">{text}</span>
      {error.code === "INSUFFICIENT_CREDITS" && (
        <button type="button" onClick={onGetPoints} className={cn(buttonStyles.primary, "h-8")}>
          {t.create.getPoints}
        </button>
      )}
      {error.code === "BUSY" && error.conversationId && (
        <Link href={`/ask?c=${encodeURIComponent(error.conversationId)}`} className="text-xs font-medium text-primary hover:text-primary-hover">
          {t.create.openBusy}
        </Link>
      )}
      {onClose && (
        <button type="button" onClick={onClose} aria-label={t.list.cancel} className="cursor-pointer opacity-70 hover:opacity-100">
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
  )
}

function Notice({ notice, onClose }: { notice: { tone: "good" | "bad"; text: string }; onClose: () => void }) {
  const t = useT().dailyReports.list
  return (
    <div role="status" className={cn("flex items-start gap-3 rounded-lg px-3 py-2.5 text-sm", notice.tone === "good" ? "bg-success-soft text-success" : "bg-danger-soft text-destructive")}>
      <span className="min-w-0 flex-1">{notice.text}</span>
      <button type="button" onClick={onClose} aria-label={t.cancel} className="cursor-pointer opacity-70 hover:opacity-100">
        <X className="h-4 w-4" />
      </button>
    </div>
  )
}

/** A one-off report of the four kinds: being written, failed, or the report itself. */
function OneOff({ report }: { report: OneOffReport }) {
  const dict = useT()
  const t = dict.dailyReports
  const locale = useLocale()
  const router = useRouter()
  const asker = useAskAboutReport()
  const client = useQueryClient()
  const { owner, userId } = useWorkspaceOwner()
  const pricing = usePricing()
  const { balance, freshBalance } = usePoints()
  const failed = useFailureText(report)
  const queued = queuedAt(report)
  // A failed product or market report can be retried directly in place; older kinds degrade to Ask AI.
  const retryable = report.status === "failed" && canRetryReport(report)
  const price = retryable ? reportPrice(pricing, report.kind) : null
  const [confirming, setConfirming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [failure, setFailure] = useState<unknown>(null)
  const { forgetReports, reloadConversation } = useChatStore()
  const generating = report.status === "generating"
  const [retrying, setRetrying] = useState(false)
  const [retryError, setRetryError] = useState<NewReportError | null>(null)
  const [pricingOpen, setPricingOpen] = useState(false)
  const retryingRef = useRef(false)
  const requestIdRef = useRef<string | null>(null)
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])
  const remove = async () => {
    if (retryingRef.current) return
    setDeleting(true)
    setFailure(null)
    setRetryError(null)
    try {
      try {
        await deleteReport(report.id)
      } catch (error) {
        // Already gone (another tab deleted it): as good as deleted here.
        if (!(error instanceof ApiError && error.status === 404)) throw error
      }
      forgetReports([{ id: report.id, runId: report.run_id }])
      forgetReportsFromCache(client, owner, userId, [report.id], report.run_id ? [report.run_id] : [])
      router.push("/reports")
    } catch (error) {
      setFailure(error)
      setDeleting(false)
      // An older backend refused it while it is still written: the way to its chat (to stop it) comes back.
      if (refusedWhileGenerating(error)) setConfirming(false)
    }
  }
  // "Ask AI" found it deleted meanwhile (another tab): forgotten here, and back to the list.
  const forgetGone = (stillHere: boolean) => {
    forgetReports([{ id: report.id, runId: report.run_id }])
    forgetReportsFromCache(client, owner, userId, [report.id], report.run_id ? [report.run_id] : [])
    // Only from this page: a reader who has gone elsewhere meanwhile stays there.
    if (stillHere) router.push("/reports")
  }
  const retry = async () => {
    if (!retryable || retryingRef.current || deleting) return
    setConfirming(false)
    setFailure(null)
    setRetryError(null)
    // Never gate retry on browser-cached balance; wait for live /usage (backend checks on submit either way).
    if (!canAfford(freshBalance, price)) {
      setRetryError({ code: "INSUFFICIENT_CREDITS", need: price ?? undefined, balance: freshBalance ?? undefined })
      return
    }
    retryingRef.current = true
    setRetrying(true)
    if (!requestIdRef.current) requestIdRef.current = newRequestId()
    try {
      const created = await retryFailedReport(
        report.id,
        { kind: report.kind, subject: report.subject.trim(), request_id: requestIdRef.current, locale },
        { retry: DEMO_MODE ? undefined : retryReport, create: createReport, remove: deleteReport },
      )
      requestIdRef.current = null
      if (created.id === report.id) {
        // Retried in place: this page turns to being written (and polls it); so does its row in the list,
        // and its card in Ask AI when that conversation is next opened.
        showRetried(client, owner, created)
        if (report.conversation_id) reloadConversation(report.conversation_id)
        retryingRef.current = false
        if (mountedRef.current) setRetrying(false)
        return
      }
      // An older backend made a new report: the failed one goes, and the new one opens.
      forgetReports([{ id: report.id, runId: report.run_id }])
      forgetReportsFromCache(client, owner, userId, [report.id], report.run_id ? [report.run_id] : [])
      if (!mountedRef.current) return
      router.replace(`/reports/${encodeURIComponent(created.id)}`)
    } catch (error) {
      retryingRef.current = false
      // Deleted meanwhile (another tab): forgotten here, and back to the list.
      if (retriedReportGone(error)) {
        requestIdRef.current = null
        forgetGone(mountedRef.current)
        return
      }
      const problem = newReportError(error)
      // Not failed any more (retried in another tab, say): read again, nothing to say.
      if (problem.code === "REPORT_NOT_FAILED") {
        requestIdRef.current = null
        void client.invalidateQueries({ queryKey: workspaceKeys.reportAnyLocale(owner, report.id) })
        void client.invalidateQueries({ queryKey: workspaceKeys.reportsAll(owner) })
      }
      if (!mountedRef.current) return
      if (problem.code !== "REPORT_NOT_FAILED") setRetryError(problem)
      setRetrying(false)
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground">
            {dict.reports.kinds[report.kind]?.title ?? report.kind} · {formatMoment(report.created_at, locale)}
          </p>
          <h2 className="mt-1 truncate text-lg font-semibold text-foreground">{report.subject}</h2>
        </div>
        {confirming ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm text-body">{generating ? t.list.deleteConfirmGenerating : t.list.deleteConfirm}</span>
            <button type="button" onClick={() => void remove()} disabled={deleting || retrying} className={cn(buttonStyles.secondary, "h-9 text-destructive")}>
              {deleting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {t.list.delete}
            </button>
            <button type="button" onClick={() => setConfirming(false)} disabled={deleting} className={cn(buttonStyles.ghost, "h-9")}>
              {t.list.cancel}
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            {/* Demo builds as before: always there, to the report's conversation or to Ask AI. */}
            {DEMO_MODE ? (
              <Link href={demoChatOf(report)} className={cn(buttonStyles.secondary, "h-9")}>
                <MessageSquare className="h-4 w-4" />
                {t.list.openChat}
              </Link>
            ) : !showsAskAI(report) ? null : (
              <button type="button" onClick={() => void asker.ask(report, forgetGone)} disabled={asker.asking !== null || deleting || retrying} className={cn(buttonStyles.secondary, "h-9")}>
                {asker.asking ? <Loader2 className="h-4 w-4 animate-spin" /> : <MessageSquare className="h-4 w-4" />}
                {t.list.openChat}
              </button>
            )}
            <button type="button" onClick={() => setConfirming(true)} disabled={retrying} aria-label={t.list.delete} title={t.list.delete} className={cn(buttonStyles.ghost, "h-9 px-2.5")}>
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>
      {asker.problem && <Notice notice={{ tone: "bad", text: asker.problemText(t) }} onClose={asker.clearProblem} />}
      {failure != null &&
        (refusedWhileGenerating(failure) ? (
          <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2.5 text-sm text-destructive">
            {t.list.deleteBusy}
          </p>
        ) : (
          <ApiErrorNotice error={failure} />
        ))}
      {retryError && retryable && (
        <RetryErrorNotice
          error={retryError}
          kind={report.kind}
          price={price}
          balance={balance}
          onGetPoints={() => setPricingOpen(true)}
          onClose={() => setRetryError(null)}
        />
      )}
      {report.status === "ready" && report.report ? (
        <div className={cn(cardStyles, "p-5 sm:p-6")}>
          <OneOffReportView report={report.report} />
        </div>
      ) : report.status === "generating" ? (
        <p className={cn(cardStyles, "flex items-center gap-2 px-5 py-8 text-sm text-muted-foreground")}>
          {queued ? <Hourglass className="h-4 w-4 shrink-0 text-primary" /> : <Loader2 className="h-4 w-4 shrink-0 animate-spin" />}
          {queued ? t.list.queuedText(queued) : t.list.generatingText}
        </p>
      ) : (
        <EmptyState
          title={t.history.failed}
          text={failed}
          action={
            retryable ? (
              <button type="button" onClick={() => void retry()} disabled={retrying || deleting} className={cn(buttonStyles.primary, "h-9")}>
                {retrying ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
                {t.list.retry}
              </button>
            ) : (
              <AskLink primary />
            )
          }
        />
      )}
      <PricingModal open={pricingOpen} onOpenChange={setPricingOpen} feature={t.create.title} />
    </div>
  )
}

/** /reports/:id: one report from the list. */
export function SingleReport({ id }: { id: string }) {
  const t = useT().dailyReports
  const locale = useLocale()
  const report = useReport(id)

  const back = (
    <Link href="/reports" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
      <ArrowLeft className="h-4 w-4" />
      {t.backToHistory}
    </Link>
  )

  if (report.error) return <ErrorState error={report.error} onRetry={() => void report.reload()} />
  if (report.loading && !report.data) return <LoadingState />
  if (!report.data) {
    return (
      <div className="space-y-4">
        {back}
        <p className={cn(cardStyles, "px-5 py-8 text-center text-sm text-muted-foreground")}>{t.notFound}</p>
      </div>
    )
  }
  if (report.data.kind !== "daily") {
    return (
      <div className="space-y-5">
        {back}
        <OneOff key={report.data.oneOff.id} report={report.data.oneOff} />
      </div>
    )
  }
  const daily = report.data.daily
  return (
    <div className="space-y-5">
      {back}
      <h2 className="text-lg font-semibold text-foreground">{t.reportOf(formatReportDate(daily.date, locale))}</h2>
      <ReportNotices report={daily} />
      {daily.status !== "failed" && <DailyReportView report={daily} />}
    </div>
  )
}
