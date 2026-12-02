"use client"

import { useState } from "react"
import Link from "next/link"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { CalendarClock, Lightbulb, Loader2, Map, MessageSquare, MoreHorizontal, Package, Pencil, Search, Trash2 } from "lucide-react"
import { useT } from "@/components/i18n/locale-provider"
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import type { Conversation } from "@/lib/data/chat"
import { cn } from "@/lib/utils"
import { useChatStore } from "./chat-store"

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
 * One conversation, the way chat apps do it: the row is a link, a "more" button appears on hover
 * (always there on the open one and on touch) and opens a menu with Rename and Delete. Renaming
 * edits the name in the row: Enter or clicking away saves, Escape leaves it. Deleting asks in a dialog.
 */
function ChatRow({ conversation, active, onNavigate, onDeleted }: { conversation: Conversation; active: boolean; onNavigate?: () => void; onDeleted: (id: string) => void }) {
  const t = useT()
  const tw = t.workspace
  const { removeConversation, renameConversation } = useChatStore()
  const [renaming, setRenaming] = useState(false)
  const [name, setName] = useState("")
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const title = conversationTitle(conversation, t.ask.starters, tw.newChat)
  const shape = "flex items-center gap-2 rounded-full py-1.5 pl-3 text-sm"

  const saveName = async () => {
    const next = name.trim()
    setRenaming(false)
    // Nothing typed, or nothing changed: the name stays.
    if (!next || next === title) return
    try {
      await renameConversation(conversation.id, next)
    } catch {
      // The old name is still shown; the reader can try again from the menu.
    }
  }
  const remove = async () => {
    setBusy(true)
    setFailed(false)
    try {
      await removeConversation(conversation.id)
      setConfirming(false)
      onDeleted(conversation.id)
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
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
            href={`/ask?c=${conversation.id}`}
            onClick={onNavigate}
            className={cn(shape, "pr-9 transition-colors", active ? "bg-raised font-medium text-foreground ring-1 ring-rule" : "text-body hover:bg-paper-3 hover:text-foreground")}
          >
            <ChatIcon conversation={conversation} />
            <span className="min-w-0 flex-1 truncate">{title}</span>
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
                onSelect={() => {
                  setFailed(false)
                  setConfirming(true)
                }}
              >
                <Trash2 className="h-4 w-4 text-destructive" />
                {tw.delete}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      )}

      <AlertDialog open={confirming} onOpenChange={(open) => !busy && setConfirming(open)}>
        <AlertDialogContent className="radar-theme max-w-md bg-paper">
          <AlertDialogHeader>
            <AlertDialogTitle>{tw.deleteConfirm}</AlertDialogTitle>
            <AlertDialogDescription>{failed ? tw.deleteFailed : tw.deleteText(title)}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <button type="button" onClick={() => setConfirming(false)} disabled={busy} className="btn btn--soft h-9">
              {tw.cancel}
            </button>
            <button type="button" onClick={() => void remove()} disabled={busy} className="btn btn--soft h-9 text-destructive">
              {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {tw.delete}
            </button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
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

  if (conversations.length === 0) return <p className="px-3 py-1 text-xs text-muted-foreground">{loadingHistory ? t.loadingChats : t.noChats}</p>
  return (
    <ul className="space-y-0.5 pb-3">
      {conversations.map((c) => (
        <ChatRow key={c.id} conversation={c} active={c.id === activeId} onNavigate={onNavigate} onDeleted={onDeleted} />
      ))}
    </ul>
  )
}
