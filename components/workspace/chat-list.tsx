"use client"

import { useEffect, useRef, useState } from "react"
import { useLocale, useT } from "@/components/i18n/locale-provider"
import Link from "next/link"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { CalendarClock, Hourglass, Lightbulb, Loader2, Map, MessageSquare, MoreHorizontal, Package, Pencil, Search, Trash2 } from "lucide-react"
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { isReplyRunMessage, isRunMessage, type Conversation } from "@/lib/data/chat"
import { refusedWhileGenerating } from "@/lib/api/client"
import { listAllReports } from "@/lib/api/report-list"
import { readLiveReports } from "@/lib/data/ask-about-report"
import { DEMO_MODE } from "@/lib/demo"
import { requestedByLabel } from "@/lib/requested-by"
import { chatPath, followChatLink } from "@/lib/data/chat-url"
import { deleteFailureKind, deleteWaitsForServer } from "@/lib/data/chat-list"
import { cn } from "@/lib/utils"
import { useChatStore } from "./chat-store"
import { useGuestChat } from "./guest-chat-provider"
import { usePricing } from "@/components/chat/run-steps"

/** How long the delete dialog waits for the Reports list to say whether a report is still being written. */
const LIVE_CHECK_MS = 5_000

/** A conversation's name: the one it was given, else its first question (in the reader's language for seeded starters). */
export function conversationTitle(conversation: Conversation, starters: Record<string, string>, fallback: string) {
  if (conversation.title) return conversation.title
  const first = conversation.messages.find((m) => m.role === "user")
  if (!first || first.role !== "user") return fallback
  return "starter" in first ? starters[first.starter] : first.text
}

/** What the conversation led to: the kind of its latest report, a scheduled request, or a plain chat. */
function ChatIcon({ conversation }: { conversation: Conversation }) {
  const className = "h-3.5 w-3.5 shrink-0 opacity-70"
  const report = [...conversation.messages].reverse().find((m) => m.role === "report")
  if (report && report.role === "report") {
    if (report.kind === "product") return <Package className={className} />
    if (report.kind === "market") return <Map className={className} />
    if (report.kind === "idea") return <Lightbulb className={className} />
    return <Search className={className} />
  }
  if (conversation.messages.some((m) => m.role === "ai" && m.type === "monitor_offer")) return <CalendarClock className={className} />
  return <MessageSquare className={className} />
}

/**
 * A conversation still writing something (backend #156: each conversation runs on its own, so several
 * can at once): a spinner while a reply or report is being written, an hourglass while all it has is
 * waiting for a slot. Only conversations this visit has opened or started are known.
 */
function RunMark({ conversation }: { conversation: Conversation }) {
  const tw = useT().workspace
  const live = conversation.messages.filter((m) => isRunMessage(m) && m.status === "running")
  if (live.length === 0) return null
  const queued = live.every((m) => isRunMessage(m) && Boolean(m.queuePosition))
  const label = queued ? tw.chatQueued : tw.chatRunning
  return (
    <span className="flex shrink-0 items-center text-primary" title={label}>
      {queued ? <Hourglass className="h-3.5 w-3.5" aria-hidden /> : <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
      <span className="sr-only">{label}</span>
    </span>
  )
}

/**
 * Why a rename or a delete did not go through, under the conversation it was about. `deleteBusy`: an
 * older backend refused to delete it while it was still writing (409 BUSY).
 */
type Notice = { id: string; kind: "rename" | "delete" | "deleteBusy" }

/**
 * One conversation, the way chat apps do it: the row is a link, a "more" button appears on hover
 * (always there on the open one and on touch) and opens a menu with Rename and Delete. Renaming
 * edits the name in the row: Enter or clicking away saves, Escape leaves it. Deleting asks in a
 * dialog (stopping any running/queued reply, not charged; its reports being written go on and stay
 * on the Reports page, as the dialog says). When the account
 * refuses (including an older backend's 409 BUSY), the dialog or inline `onFailed` says so.
 */
function ChatRow({
  conversation,
  active,
  failed,
  onNavigate,
  onDeleted,
  onFailed,
}: {
  conversation: Conversation
  active: boolean
  /** The last rename or delete of this one did not go through. */
  failed?: Notice["kind"]
  onNavigate?: () => void
  onDeleted: (id: string) => void
  onFailed: (notice: Notice | null) => void
}) {
  const t = useT()
  const tw = t.workspace
  const locale = useLocale()
  const pathname = usePathname()
  const { removeConversation, renameConversation, liveReports } = useChatStore()
  const pricing = usePricing()
  const [renaming, setRenaming] = useState(false)
  const [name, setName] = useState("")
  const [confirming, setConfirming] = useState(false)
  // Deleting the open chat, or one with an active run: the dialog waits for the server and says when
  // it refused (`running`: an older backend's 409 BUSY, it is still writing).
  const [busy, setBusy] = useState(false)
  const [refused, setRefused] = useState<"running" | "other" | null>(null)
  // Deleting a conversation stops its running/queued replies (backend #156/#190). Its reports still
  // being written or queued go on and are charged once delivered (owner's skeleton, 2026-12-09): the
  // dialog says so, and that they can be stopped on the Reports page.
  const liveReplies = conversation.messages.filter((m) => isReplyRunMessage(m) && m.status === "running")
  const queuedReply = liveReplies.length > 0 && liveReplies.every((m) => isReplyRunMessage(m) && Boolean(m.queuePosition))
  // Whether it has such a report, worked out when the dialog opens. A report card still running in it
  // (followed live) settles it; otherwise what this visit last read of the Reports list is shown at
  // once (it may be old) and the latest page is read again to be sure. Deleting waits for that check.
  const [liveReport, setLiveReport] = useState(false)
  const [checking, setChecking] = useState(false)
  const dialogTurn = useRef(0)
  const openDialog = () => {
    const turn = ++dialogTurn.current
    // A card whose run is read live right now; a card's saved snapshot may be old (stopped since), so it does not count here.
    const streaming = conversation.messages.some((m) => m.role === "report" && !m.deleted && m.status === "running")
    setRefused(null)
    setLiveReport(streaming || liveReports(conversation.id).length > 0)
    setConfirming(true)
    if (streaming || DEMO_MODE) return setChecking(false)
    setChecking(true)
    // A read that does not answer within a few seconds counts as unreadable: Delete is not held up for long.
    void readLiveReports(conversation.id, () => listAllReports({ limit: 30 }, locale), LIVE_CHECK_MS).then((found) => {
      if (dialogTurn.current !== turn) return
      // Unreadable: what this visit knew stands.
      if (found) setLiveReport(found.length > 0)
      setChecking(false)
    })
  }
  const title = conversationTitle(conversation, t.ask.starters, tw.newChat)
  // Started in the Feishu group: who asked (rule 4).
  const from = requestedByLabel(conversation.requestedBy, t.reportMonitors.channelNames)
  const shape = "flex items-center gap-2 rounded-full py-1.5 pl-3 text-sm"

  const saveName = async () => {
    const next = name.trim()
    setRenaming(false)
    // Nothing typed, or nothing changed: the name stays.
    if (!next || next === title) return
    onFailed(null)
    // The new name shows at once; the old one comes back if the account refuses.
    renameConversation(conversation.id, next).catch(() => onFailed({ id: conversation.id, kind: "rename" }))
  }
  const remove = async () => {
    if (busy || checking) return
    const id = conversation.id
    onFailed(null)
    if (deleteWaitsForServer(conversation, active ? id : null)) {
      // The reader stays where they are until the server has deleted it (an older backend may refuse with 409 BUSY).
      setBusy(true)
      setRefused(null)
      try {
        await removeConversation(id, { waitForServer: true })
        setConfirming(false)
        onDeleted(id)
      } catch (error) {
        setRefused(refusedWhileGenerating(error) ? "running" : "other")
      } finally {
        setBusy(false)
      }
      return
    }
    // Any other: the row leaves at once and comes back if the account refuses.
    setConfirming(false)
    removeConversation(id).catch((error: unknown) => onFailed({ id, kind: deleteFailureKind(error) }))
  }


  return (
    <li className="group relative">
      {renaming ? (
        <div className={cn(shape, "bg-raised pr-3 ring-2 ring-sky")}>
          <ChatIcon conversation={conversation} />
          <input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            onFocus={(e) => e.target.select()}
            onBlur={() => void saveName()}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur()
              if (e.key === "Escape") setRenaming(false)
            }}
            maxLength={120}
            aria-label={tw.rename}
            className="min-w-0 flex-1 bg-transparent text-foreground outline-none"
          />
        </div>
      ) : (
        <>
          <Link
            href={chatPath(conversation.id)}
            onClick={(e) => {
              // On Ask AI already: that chat at once (lib/data/chat-url.ts followChatLink).
              followChatLink(e, chatPath(conversation.id), pathname)
              onNavigate?.()
            }}
            className={cn(shape, "pr-9 transition-colors", active ? "bg-raised font-medium text-foreground ring-1 ring-rule" : "text-body hover:bg-paper-3 hover:text-foreground")}
          >
            <ChatIcon conversation={conversation} />
            <span className="min-w-0 flex-1 truncate">{title}</span>
            {from && (
              <span className="max-w-[40%] shrink-0 truncate text-[11px] text-muted-foreground" title={from}>
                {from}
              </span>
            )}
            <RunMark conversation={conversation} />
          </Link>
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={tw.chatOptions(title)}
                className={cn(
                  "absolute right-1.5 top-1/2 flex h-6 w-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-opacity hover:bg-paper-3 hover:text-foreground focus-visible:opacity-100 data-[state=open]:bg-paper-3 data-[state=open]:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100",
                  active ? "opacity-100" : "opacity-0",
                )}
              >
                <MoreHorizontal className="h-4 w-4" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" side="bottom" className="radar-theme min-w-36">
              <DropdownMenuItem
                className="cursor-pointer"
                onSelect={() => {
                  setName(title === tw.newChat ? "" : title)
                  setRenaming(true)
                }}
              >
                <Pencil className="h-4 w-4" />
                {tw.rename}
              </DropdownMenuItem>
              <DropdownMenuItem
                className="cursor-pointer text-destructive focus:text-destructive"
                onSelect={openDialog}
              >
                <Trash2 className="h-4 w-4 text-destructive" />
                {tw.delete}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      )}

      {failed && (
        <p role="alert" className="px-3 pb-1 pt-0.5 text-xs text-destructive">
          {failed === "rename" ? tw.renameFailed : failed === "deleteBusy" ? tw.deleteBusyRestored : tw.deleteRestored}
        </p>
      )}

      <AlertDialog open={confirming} onOpenChange={(open) => !busy && setConfirming(open)}>
        <AlertDialogContent className="radar-theme max-w-md bg-paper">
          <AlertDialogHeader>
            <AlertDialogTitle>{tw.deleteConfirm}</AlertDialogTitle>
            <AlertDialogDescription>
              {refused === "running"
                ? tw.deleteBusy
                : refused
                  ? tw.deleteFailed
                  : queuedReply
                    ? tw.deleteTextQueued(title)
                    : liveReplies.length > 0
                      ? tw.deleteTextRunning(title)
                      : tw.deleteText(title)}
              {!refused && liveReport && <span className="mt-2 block font-medium text-foreground">{tw.deleteKeepsReports(pricing?.report_analysis)}</span>}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <button type="button" onClick={() => setConfirming(false)} disabled={busy} className="btn btn--soft h-9">
              {tw.cancel}
            </button>
            <button type="button" onClick={() => void remove()} disabled={busy || checking} className="btn btn--soft h-9 text-destructive">
              {(busy || checking) && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {tw.delete}
            </button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </li>
  )
}

/** The guest conversation's row: its first question; it opens Ask AI, where it is. No rename or delete. */
function GuestChatRow({ title, active, onNavigate }: { title: string; active: boolean; onNavigate?: () => void }) {
  const pathname = usePathname()
  const current = active && pathname === "/ask"
  return (
    <li>
      <Link
        href="/ask"
        onClick={(e) => {
          followChatLink(e, "/ask", pathname)
          onNavigate?.()
        }}
        aria-current={current ? "page" : undefined}
        className={cn("flex items-center gap-2 rounded-full py-1.5 pl-3 pr-3 text-sm transition-colors", current ? "bg-raised font-medium text-foreground ring-1 ring-rule" : "text-body hover:bg-paper-3 hover:text-foreground")}
      >
        <MessageSquare className="h-3.5 w-3.5 shrink-0 opacity-70" />
        <span className="min-w-0 flex-1 truncate">{title}</span>
      </Link>
    </li>
  )
}

/** The conversation open in Ask AI, and where to go when it is the one deleted. */
function useActiveChat() {
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const router = useRouter()
  const activeId = pathname === "/ask" ? searchParams.get("c") : null
  return { activeId, onDeleted: (id: string) => id === activeId && router.replace("/ask") }
}

/** The sidebar's list: every conversation, newest first. The sidebar scrolls; there is no separate list or search. */
export function RecentChats({ onNavigate }: { onNavigate?: () => void }) {
  const t = useT().workspace
  const { conversations, loadingHistory } = useChatStore()
  const { activeId, onDeleted } = useActiveChat()
  const guest = useGuestChat()
  const [notice, setNotice] = useState<Notice | null>(null)
  // The notice goes after a while, or with the next rename or delete.
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(null), 8000)
    return () => clearTimeout(timer)
  }, [notice])

  // Signed out (2026-12-15, rule 4): the one guest conversation, from its first question on; also while
  // it is being taken into the account just signed in, until the account's own copy is listed.
  const guestRow = guest.visible ? <GuestChatRow title={guest.title} active={!activeId} onNavigate={onNavigate} /> : null
  if (conversations.length === 0 && !guestRow) return <p className="px-3 py-1 text-xs text-muted-foreground">{loadingHistory ? t.loadingChats : t.noChats}</p>
  return (
    <ul className="space-y-0.5 pb-3">
      {guestRow}
      {conversations.map((c) => (
        <ChatRow key={c.id} conversation={c} active={c.id === activeId} failed={notice?.id === c.id ? notice.kind : undefined} onNavigate={onNavigate} onDeleted={onDeleted} onFailed={setNotice} />
      ))}
    </ul>
  )
}
