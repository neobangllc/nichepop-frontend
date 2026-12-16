"use client"
/* Hallmark · genre: playful · macrostructure: workbench · design-system: design.md · designed-as-app */

import { Suspense, useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { useQueryClient } from "@tanstack/react-query"
import { ArrowUpRight, Bell, Check, CircleCheck, CircleHelp, CircleMinus, CircleX, Copy, Loader2, Mail, MessageSquare, MousePointerClick, RefreshCw, Search, Send, SquareCheck, TriangleAlert } from "lucide-react"
import { AccountGate, AccountPage, ApiErrorNotice } from "@/components/account/ui"
import { useLocale, useT } from "@/components/i18n/locale-provider"
import { cardStyles } from "@/components/radar/ui"
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ErrorState, LoadingState } from "@/components/workspace/resource-states"
import { useAccount } from "@/hooks/use-account"
import { useCachedQuery, useWorkspaceOwner } from "@/hooks/use-cached-query"
import { useFeishuBinding, useUpdateFeishuBindingCache } from "@/hooks/use-report-monitors"
import { useResource, type Resource } from "@/hooks/use-resource"
import { workspaceKeys } from "@/lib/data/workspace-cache"
import {
  chooseFeishuChat,
  feishuErrorCode,
  getEmailSubscription,
  getFeishuSetupGuide,
  isBoundChat,
  listFeishuChats,
  recheckFeishu,
  refusedChecks,
  setEmailSubscribed,
  saveFeishuApp,
  testFeishu,
  unbindFeishu,
  type EmailSubscription,
  type FeishuBinding,
  type FeishuChat,
  type FeishuCheck,
  type FeishuSetupGuide,
  type FeishuSetupResult,
} from "@/lib/api/channels"
import { DEMO_MODE } from "@/lib/demo"
import { FEISHU_STEP, describeCheck, describeHealth, checkContext, feishuConsoleUrl, feishuDiagnostics, feishuErrorMessage, feishuStatus, firstProblem, isForReader, needsSecretAgain, presentChecks, stepStates, toDo, type CheckView, type StepState } from "@/lib/feishu-checks"
import { formatMoment } from "@/components/daily-reports/report-frame"
import { cn } from "@/lib/utils"

const FEISHU_OPEN_PLATFORM = "https://open.feishu.cn/app"

type Tone = "on" | "half" | "off" | "bad"
const DOT: Record<Tone, string> = { on: "bg-success", half: "bg-warning", off: "bg-ink-4", bad: "bg-destructive" }

/** A channel's state at a glance: connected, half-way, or not yet. */
function Status({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span className={cn("inline-flex h-6 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-[11px] font-semibold", tone === "on" ? "bg-success-soft text-success" : tone === "half" ? "bg-warning-soft text-warning" : tone === "bad" ? "bg-coral-soft text-destructive" : "bg-paper-2 text-ink-3 ring-1 ring-rule")}>
      <span aria-hidden className={cn("h-1.5 w-1.5 rounded-full", DOT[tone])} />
      {children}
    </span>
  )
}

/** The head of a channel's panel: its name, what it is for, and its state. */
function PanelHead({ title, text, status }: { title: string; text: string; status: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
      <div className="min-w-0">
        <h2 className="text-xl font-semibold tracking-tight text-foreground">{title}</h2>
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{text}</p>
      </div>
      {status}
    </div>
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <dt className="w-12 shrink-0 text-xs text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-sm font-medium text-foreground">{children}</dd>
    </div>
  )
}

/** What connecting Feishu gives: asking in the group first, then the findings and handling them on the card. */
function FeishuAbilities() {
  const t = useT().channels.feishu
  const icons = [MessageSquare, Bell, MousePointerClick]
  return (
    <ul className="grid gap-3 sm:grid-cols-3">
      {t.canDo.map((item, i) => {
        const Icon = icons[i]
        return (
          <li key={item.title} className="rounded-lg bg-paper-2 p-4 ring-1 ring-rule">
            <Icon className="h-4 w-4 text-sky-ink" />
            <p className="mt-2 text-sm font-semibold text-foreground">{item.title}</p>
            <p className="mt-1 text-xs leading-relaxed text-body">{item.text}</p>
          </li>
        )
      })}
    </ul>
  )
}

/** Connected: a sentence to send in the group, so the first thing the reader does is ask. */
function FeishuTry() {
  const t = useT().channels.feishu
  return (
    <div className="rounded-lg bg-sky-soft px-4 py-3.5">
      <p className="text-sm font-semibold text-foreground">{t.tryTitle}</p>
      <p className="mt-1 text-sm text-body">{t.tryText}</p>
      <p className="mt-2 w-fit max-w-full rounded-lg bg-raised px-3 py-2 font-mono text-[13px] text-foreground ring-1 ring-rule">{t.tryExample}</p>
      <p className="mt-2 text-xs leading-relaxed text-body">{t.tryNote}</p>
    </div>
  )
}

/**
 * One step of the guide. The steps are a real order (Feishu only saves step 4 once step 2 connected NichePop), so they
 * are numbered; a finished step turns its numeral into a tick, a step the check found not done is
 * marked, and the rail joins them. The id lets the check's "see step n" jump here.
 */
function Step({ n, last, state, where, title, points, important, children }: { n: number; last: boolean; state: StepState; where: string; title: string; points: string[]; important?: string; children?: ReactNode }) {
  const t = useT().channels.feishu
  return (
    <li id={`feishu-step-${n}`} className="relative flex scroll-mt-24 gap-4 pb-7 last:pb-0">
      {!last && <span aria-hidden className="absolute bottom-0 left-[15px] top-9 w-px bg-rule" />}
      <span
        className={cn(
          "relative z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full font-mono text-sm font-medium tabular-nums ring-1",
          state === "done" ? "bg-mint-soft text-success ring-mint" : state === "problem" ? "bg-coral-soft text-destructive ring-coral" : "bg-raised text-foreground ring-rule",
        )}
      >
        {state === "done" ? <Check className="h-4 w-4" aria-label={t.done} /> : n}
      </span>
      <div className="min-w-0 flex-1 pt-1">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-base font-semibold text-foreground">{title}</h3>
          <span className={cn("rounded-md px-1.5 py-0.5 text-[11px] font-medium", where === "here" ? "bg-sky-soft text-sky-ink" : "bg-paper-2 text-ink-3 ring-1 ring-rule")}>{where === "here" ? t.here : t.inFeishu}</span>
          {state === "problem" && <span className="rounded-md bg-coral-soft px-1.5 py-0.5 text-[11px] font-medium text-destructive">{t.stepProblem}</span>}
        </div>
        <ol className="mt-1.5 space-y-1">
          {points.map((point, i) => (
            <li key={point} className="flex gap-2 text-sm leading-relaxed text-body">
              {points.length > 1 ? <span aria-hidden className="w-4 shrink-0 font-mono text-xs leading-6 text-ink-4">{String.fromCharCode(97 + i)}</span> : null}
              <span className="min-w-0">{point}</span>
            </li>
          ))}
        </ol>
        {important && <p className="mt-2.5 rounded-lg bg-warning-soft px-3 py-2 text-sm font-medium leading-relaxed text-foreground">{important}</p>}
        {children && <div className="mt-3.5 space-y-3.5">{children}</div>}
      </div>
    </li>
  )
}

/** Copies `text`, with the old way for browsers that refuse the clipboard API (http, older Safari). */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const area = document.createElement("textarea")
    area.value = text
    area.setAttribute("readonly", "")
    area.style.position = "fixed"
    area.style.opacity = "0"
    document.body.appendChild(area)
    area.select()
    let ok = false
    try {
      ok = document.execCommand("copy")
    } catch {
      ok = false
    }
    area.remove()
    return ok
  }
}

/** The guide's content did not load: say so where it is missing, with a retry. */
function GuideFailed({ guide }: { guide: Resource<FeishuSetupGuide> }) {
  const t = useT().channels.feishu
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg bg-coral-soft px-4 py-3 text-sm text-destructive">
      {t.guideFailed}
      <Button variant="secondary" size="sm" onClick={() => void guide.reload()} loading={guide.loading}>
        {t.retry}
      </Button>
    </div>
  )
}

/** Step 3: the permissions as Feishu's batch import takes them, a copy button, and what each one is for. */
function ImportPermissions({ guide }: { guide: Resource<FeishuSetupGuide> }) {
  const t = useT().channels.feishu
  const [copied, setCopied] = useState<"" | "ok" | "failed">("")
  useEffect(() => {
    if (copied !== "ok") return
    const timer = setTimeout(() => setCopied(""), 2500)
    return () => clearTimeout(timer)
  }, [copied])
  if (guide.error && !guide.data) return <GuideFailed guide={guide} />
  if (!guide.data) return <LoadingState />
  const { scopes_import: text, permissions } = guide.data
  return (
    <>
      <div className="overflow-hidden rounded-lg ring-1 ring-rule">
        <div className="flex items-center justify-between gap-3 bg-paper-2 px-3 py-1.5">
          <span className="text-xs font-medium text-muted-foreground">{t.importTitle}</span>
          <Button variant="secondary" size="sm" onClick={async () => setCopied((await copyText(text)) ? "ok" : "failed")} disabled={!text}>
            {copied === "ok" ? <Check /> : <Copy />}
            {copied === "ok" ? t.copied : t.copy}
          </Button>
        </div>
        <pre className="max-h-64 overflow-auto bg-raised px-3 py-2.5 font-mono text-[12px] leading-relaxed text-foreground">{text}</pre>
      </div>
      <p role="status" className="text-xs text-destructive empty:hidden">
        {copied === "failed" ? t.copyFailed : ""}
      </p>
      {permissions.length > 0 && (
        <div className="overflow-x-auto rounded-lg ring-1 ring-rule">
          <table className="w-full min-w-[520px] text-left text-xs">
            <thead className="bg-paper-2 text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">{t.permissionHead.name}</th>
                <th className="px-3 py-2 font-medium">{t.permissionHead.scope}</th>
                <th className="px-3 py-2 font-medium">{t.permissionHead.need}</th>
                <th className="px-3 py-2 font-medium">{t.permissionHead.why}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {permissions.map((p) => (
                <tr key={p.scope} className="align-top">
                  <td className="px-3 py-2 text-foreground">{p.name}</td>
                  <td className="px-3 py-2 font-mono text-[11px] text-foreground">{p.scope}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-body">{p.optional ? t.optional : t.required}</td>
                  <td className="px-3 py-2 text-body">{t.permissionWhy[p.scope] ?? p.why}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}

/** Step 4: the event and callback to add, by the names the Feishu console shows. */
function EventsTable({ guide }: { guide: Resource<FeishuSetupGuide> }) {
  const t = useT().channels.feishu
  if (!guide.data) return guide.error ? <GuideFailed guide={guide} /> : <LoadingState />
  const rows = [...guide.data.events.map((e) => ({ ...e, where: t.eventWhere })), ...guide.data.callbacks.map((c) => ({ ...c, where: t.callbackWhere }))]
  if (rows.length === 0) return null
  return (
    <div className="overflow-x-auto rounded-lg ring-1 ring-rule">
      <table className="w-full min-w-[440px] text-left text-xs">
        <thead className="bg-paper-2 text-muted-foreground">
          <tr>
            <th className="px-3 py-2 font-medium">{t.eventHead.where}</th>
            <th className="px-3 py-2 font-medium">{t.eventHead.add}</th>
            <th className="px-3 py-2 font-medium">{t.eventHead.key}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((row) => (
            <tr key={row.key}>
              <td className="px-3 py-2 text-body">{row.where}</td>
              <td className="px-3 py-2 font-semibold text-foreground">{row.name}</td>
              <td className="px-3 py-2 font-mono text-[11px] text-foreground">{row.key}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

const CHECK_ICON: Record<string, { icon: typeof Check; tone: string }> = {
  ok: { icon: CircleCheck, tone: "text-success" },
  fail: { icon: CircleX, tone: "text-destructive" },
  warn: { icon: TriangleAlert, tone: "text-warning" },
  unknown: { icon: CircleHelp, tone: "text-warning" },
  skipped: { icon: CircleMinus, tone: "text-ink-4" },
  manual: { icon: SquareCheck, tone: "text-sky-ink" },
}
const LABEL_TONE: Record<string, string> = {
  ok: "bg-success-soft text-success",
  fail: "bg-coral-soft text-destructive",
  warn: "bg-warning-soft text-warning",
  unknown: "bg-warning-soft text-warning",
  skipped: "bg-paper-2 text-ink-3 ring-1 ring-rule",
  manual: "bg-sky-soft text-sky-ink",
}

/** Scrolls the guide to a step, for the check's "see step n". */
function goToStep(n: number) {
  document.getElementById(`feishu-step-${n}`)?.scrollIntoView({ behavior: "smooth", block: "start" })
}

/** One check: what it is about, its state in words (a manual one says "please confirm", never "passed"), and what to do. */
function CheckRow({ view }: { view: CheckView }) {
  const t = useT().channels.feishu.check
  const { icon: Icon, tone } = CHECK_ICON[view.status] ?? CHECK_ICON.unknown
  const muted = view.status === "skipped"
  return (
    <li className="flex gap-3 px-4 py-3">
      <Icon aria-hidden className={cn("mt-0.5 h-[18px] w-[18px] shrink-0", tone)} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className={cn("text-sm font-semibold", muted ? "text-muted-foreground" : "text-foreground")}>{view.title}</span>
          <span className={cn("rounded-md px-1.5 py-0.5 text-[11px] font-medium", LABEL_TONE[view.status] ?? LABEL_TONE.unknown)}>{view.label}</span>
        </div>
        <p className={cn("mt-0.5 text-sm leading-relaxed", muted ? "text-muted-foreground" : "text-body")}>{view.text}</p>
        {(view.step || view.console) && (
          <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
            {view.step && (
              <button type="button" onClick={() => goToStep(view.step!)} className="cursor-pointer font-medium text-sky-ink hover:underline">
                {t.seeStep(view.step)}
              </button>
            )}
            {view.console && (
              <a href={FEISHU_OPEN_PLATFORM} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 font-medium text-sky-ink hover:underline">
                {t.goConsole}
                <ArrowUpRight className="h-3.5 w-3.5" />
              </a>
            )}
          </div>
        )}
      </div>
    </li>
  )
}

/** The checks as a list, in the backend's order (the order of the steps). */
function CheckList({ checks, chatCount, ready = false }: { checks: FeishuCheck[]; chatCount: number; ready?: boolean }) {
  const words = useT().channels.feishu.check.words
  return (
    <ul className="divide-y divide-border rounded-lg bg-raised ring-1 ring-rule">
      {checks.map((check) => (
        <CheckRow key={check.id} view={describeCheck(check, words, checkContext(checks, ready, chatCount))} />
      ))}
    </ul>
  )
}

/** The line above the list: connected, or the one thing to do first. */
function CheckSummary({ checks, ready }: { checks: FeishuCheck[]; ready: boolean }) {
  const t = useT().channels.feishu.check
  if (ready) {
    return (
      <p role="status" className="flex items-start gap-2 rounded-lg bg-success-soft px-4 py-3 text-sm font-semibold text-success">
        <CircleCheck className="mt-0.5 h-4 w-4 shrink-0" />
        {t.ready}
      </p>
    )
  }
  const first = firstProblem(checks)
  const todo = toDo(checks).length
  if (!first) return null
  // Only checks that could not be told right now: nothing for the reader to do but check again.
  if (first.status !== "fail" && !isForReader(first)) return <p className="rounded-lg bg-warning-soft px-4 py-3 text-sm leading-relaxed text-foreground">{t.unknownOnly}</p>
  const view = describeCheck(first, t.words, checkContext(checks, ready, 0))
  const confirm = first.status !== "fail"
  return (
    <div role="status" className={cn("rounded-lg px-4 py-3 text-sm leading-relaxed text-foreground", confirm ? "bg-sky-soft" : "bg-coral-soft")}>
      <p className={cn("font-semibold", confirm ? "text-sky-ink" : "text-destructive")}>{todo > 1 ? t.notReady(todo) : t.notReadyOne}</p>
      <p className="mt-0.5">
        <span className="font-semibold">{view.title}</span>
        {t.colon}
        {view.text}
      </p>
    </div>
  )
}

/**
 * Feishu's own codes and connection error are not shown on the page (backend #190); for support, the
 * reader can copy them with the checks, without seeing them.
 */
function CopyDiagnostics({ binding, checks }: { binding: FeishuBinding; checks: FeishuCheck[] }) {
  const t = useT().channels.feishu.check
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 3000)
    return () => clearTimeout(timer)
  }, [copied])
  const copy = async () => {
    const ok = await copyText(feishuDiagnostics({ appId: binding.app_id, status: binding.status, health: binding.health, connected: binding.connected, connectionError: binding.connection_error, checks }))
    setCopied(ok)
  }
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      <button type="button" onClick={() => void copy()} className="inline-flex cursor-pointer items-center gap-1 hover:text-foreground hover:underline">
        <Copy className="h-3.5 w-3.5" />
        {t.copyDiagnostics}
      </button>
      <span role="status">{copied ? t.diagnosticsCopied : ""}</span>
    </div>
  )
}

/** A link to the app's page in the Feishu console, once the App ID is saved (only pages whose address is confirmed). */
function ConsoleLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex w-fit items-center gap-1 text-sm font-semibold text-sky-ink underline decoration-sky/40 decoration-2 underline-offset-4 hover:decoration-sky">
      {children}
      <ArrowUpRight className="h-4 w-4" />
    </a>
  )
}

/**
 * A connected app's health as the backend keeps it (rules 1–2): working, or what is wrong and where to
 * fix it, with "check again" at any time. Feishu's own code stays in the diagnostics.
 */
function HealthBox({ binding, checking, onRecheck, disabled, onStep, children }: { binding: FeishuBinding; checking: boolean; onRecheck: () => void; disabled: boolean; onStep: (n: number) => void; children?: ReactNode }) {
  const t = useT().channels.feishu
  const locale = useLocale()
  const health = binding.health
  const problem = binding.status === "problem"
  const view = describeHealth(health, t.health.reasons)
  const checkedAt = health?.checked_at ? t.health.checkedAt(formatMoment(health.checked_at, locale)) : ""
  return (
    <section id="feishu-health" aria-busy={checking} className={cn("scroll-mt-24 space-y-3 rounded-lg px-4 py-3.5", problem ? "bg-coral-soft" : "bg-paper-2 ring-1 ring-rule")}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div role="status" className="min-w-0 flex-1 text-sm leading-relaxed">
          {problem ? (
            <>
              <p className="flex items-center gap-1.5 font-semibold text-destructive">
                <TriangleAlert className="h-4 w-4 shrink-0" />
                {t.health.problemTitle}
              </p>
              <p className="mt-1 text-foreground">{view.text}</p>
              <p className="mt-1 text-xs text-body">{t.health.problemNote}</p>
            </>
          ) : (
            <p className="flex items-center gap-1.5 font-medium text-foreground">
              <CircleCheck className="h-4 w-4 shrink-0 text-success" />
              {binding.status === "unknown" && !checkedAt ? t.health.unknown : t.health.ok}
            </p>
          )}
          {checkedAt && <p className="mt-1 text-xs text-muted-foreground">{checkedAt}</p>}
        </div>
        <Button variant="secondary" size="sm" onClick={onRecheck} loading={checking} disabled={disabled}>
          <RefreshCw />
          {t.check.recheck}
        </Button>
      </div>
      {checking && (
        <p className="flex items-center gap-2 text-sm text-body">
          <Loader2 className="h-4 w-4 animate-spin" />
          {t.check.checking}
        </p>
      )}
      {problem && (view.step || view.console) && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
          {view.step && (
            <button type="button" onClick={() => onStep(view.step!)} className="cursor-pointer font-medium text-sky-ink hover:underline">
              {t.health.seeStep(view.step)}
            </button>
          )}
          {view.console && (
            <a href={view.reason === "missing_scopes" ? feishuConsoleUrl(binding.app_id, "auth") : FEISHU_OPEN_PLATFORM} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 font-medium text-sky-ink hover:underline">
              {t.check.goConsole}
              <ArrowUpRight className="h-3.5 w-3.5" />
            </a>
          )}
        </div>
      )}
      {problem && view.reenter && <p className="text-sm font-medium text-foreground">{t.health.fixHere}</p>}
      {children}
    </section>
  )
}

/** The groups the bot is in, to pick one; a long list can be searched and scrolls on its own. */
function ChatPicker({ chats, binding, busy, chosen, onChoose }: { chats: FeishuChat[]; binding: FeishuBinding; busy: boolean; chosen: string; onChoose: (chatId: string) => void }) {
  const t = useT().channels.feishu
  const [filter, setFilter] = useState("")
  const active = binding.state === "active"
  const query = filter.trim().toLowerCase()
  const shown = query ? chats.filter((chat) => (chat.name || "").toLowerCase().includes(query) || chat.chat_id.toLowerCase().includes(query)) : chats
  return (
    <div className="space-y-2.5">
      {chats.length > 8 && (
        <div className="relative">
          <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={t.filterChats} aria-label={t.filterChats} className="pl-9" />
        </div>
      )}
      {shown.length === 0 ? (
        <p className="rounded-lg bg-paper-2 px-4 py-3 text-sm text-muted-foreground ring-1 ring-rule">{t.noMatch}</p>
      ) : (
        <ul className="max-h-80 divide-y divide-border overflow-y-auto rounded-lg bg-raised ring-1 ring-rule">
          {shown.map((chat) => (
            <li key={chat.chat_id} className="flex items-center justify-between gap-3 px-4 py-2.5">
              <span className="min-w-0 truncate text-sm text-foreground">{chat.name || <span className="text-muted-foreground">{t.unnamed} · {chat.chat_id}</span>}</span>
              {/* The bound group is ticked, unless Feishu now names it differently: choosing it again saves the new name (#60). */}
              {active && isBoundChat(binding, chat) ? (
                <Check className="h-4 w-4 shrink-0 text-success" />
              ) : (
                <Button variant="secondary" size="sm" className="shrink-0" onClick={() => onChoose(chat.chat_id)} disabled={busy} loading={busy && chosen === chat.chat_id}>
                  {t.choose}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** The last check of the app on this page, and the app it was for. */
type SetupState = { appId: string; checks: FeishuCheck[]; chats: FeishuChat[]; ready: boolean }

/**
 * Feishu, with the reader's own app (backend docs/feishu.md): a guide of seven steps; the two done on
 * this page hold their own controls. Once the app is saved, the setup check sits above the guide: each
 * step passed or not, what to do about it, "check again", and, when all passed, the groups to pick from
 * the same answer (#193). Connected, it shows the group, a sentence to try, and the steps folded away.
 */
function FeishuPanel({ binding, lastSetup, onChange }: { binding: FeishuBinding; lastSetup: FeishuSetupResult | null; onChange: (binding: FeishuBinding, setup?: FeishuSetupResult) => void }) {
  const tc = useT().channels
  const t = tc.feishu
  const b = binding
  const active = Boolean(b.bound && b.state === "active")
  const loadGuide = useCallback(() => getFeishuSetupGuide(), [])
  const { owner, signedIn } = useWorkspaceOwner()
  const guide = useCachedQuery<FeishuSetupGuide>({
    queryKey: workspaceKeys.feishuGuide(owner),
    queryFn: loadGuide,
    enabled: signedIn,
    staleTime: 5 * 60_000,
  })
  const [picking, setPicking] = useState(false)
  const [showSteps, setShowSteps] = useState(false)
  // Changing the group of a connected app asks for the groups the bot is in now.
  const wantsChats = active && picking
  const loadChatList = useCallback(() => listFeishuChats(), [])
  const chatsResource = useResource<FeishuChat[]>(wantsChats ? loadChatList : null)
  const [setup, setSetup] = useState<SetupState | null>(() => (lastSetup ? { appId: lastSetup.binding.app_id ?? "", checks: lastSetup.checks, chats: lastSetup.chats, ready: lastSetup.ready } : null))
  // The credentials check of a refused save (BAD_CREDENTIALS): nothing was saved, the form stays.
  const [refused, setRefused] = useState<FeishuCheck[]>([])
  // The app whose saved secret "check again" found unreadable (SECRET_UNREADABLE): its form comes back.
  const [secretLost, setSecretLost] = useState("")
  const [appId, setAppId] = useState(() => (lastSetup?.checks.some((c) => c.id === "credentials" && c.status === "fail") ? (lastSetup.binding.app_id ?? "") : ""))
  const [secret, setSecret] = useState("")
  const [busy, setBusy] = useState<"" | "save" | "check" | "choose" | "test" | "unbind">("")
  const [chosen, setChosen] = useState("")
  const [message, setMessage] = useState("")
  const [failure, setFailure] = useState<unknown>(null)
  const [tested, setTested] = useState(false)
  const [confirming, setConfirming] = useState(false)
  // Bumped on a failed save, so the form scrolls to the problem and puts the cursor there.
  const [failed, setFailed] = useState(0)
  // Bumped when a save or check answers, so the page shows the check.
  const [checked, setChecked] = useState(0)
  // An answer that arrives after the panel is gone (another page, another account) changes nothing.
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  const busyRef = useRef(false)

  // Only the check of the app saved now counts (another app was saved in between, or the app was disconnected).
  const shown = setup && b.bound && setup.appId === b.app_id ? setup : null

  const fail = (error: unknown, when: "save" | "check" | "other", scroll: boolean) => {
    const text = feishuErrorMessage(error, t, when)
    if (text) setMessage(text)
    else setFailure(error)
    if (scroll) setFailed((n) => n + 1)
  }
  const act = async (what: Exclude<typeof busy, "">, action: () => Promise<void>, when: "save" | "check" | "other" = "other", scroll = true) => {
    // One action at a time, also against a second click before the button turns busy.
    if (busyRef.current) return
    busyRef.current = true
    setBusy(what)
    setMessage("")
    setFailure(null)
    setTested(false)
    try {
      await action()
    } catch (error) {
      if (alive.current) fail(error, when, scroll)
    } finally {
      busyRef.current = false
      if (alive.current) setBusy("")
    }
  }

  // The page (Channels) keeps the answer even when this panel is gone meanwhile (the 邮件 tab), so it is
  // shown on coming back; only this panel's own state waits for it to be there.
  const applySetup = (result: FeishuSetupResult, scroll: boolean) => {
    onChange(result.binding, result)
    if (!alive.current) return
    setSetup({ appId: result.binding.app_id ?? "", checks: result.checks, chats: result.chats, ready: result.ready })
    // The saved secret stopped working: the form comes back with the App ID filled in.
    if (result.checks.some((c) => c.id === "credentials" && c.status === "fail")) setAppId(result.binding.app_id ?? "")
    if (scroll) setChecked((n) => n + 1)
  }

  // `byReader`: the reader clicked it, so the page moves to the answer; the check made on opening the page does not move it.
  const recheck = (byReader = true) =>
    void act(
      "check",
      async () => {
        try {
          applySetup(await recheckFeishu(), byReader)
        } catch (error) {
          // Disconnected meanwhile (another tab): back to the form.
          if (feishuErrorCode(error) === "NOT_BOUND") {
            onChange({ bound: false })
            if (alive.current) setSetup(null)
          }
          // The saved secret can no longer be read: the form comes back for it, whatever the last binding said.
          if (needsSecretAgain(error) && alive.current) setSecretLost(b.app_id ?? "")
          throw error
        }
      },
      "check",
      byReader,
    )

  // A saved app without a group, opened again: check it at once, so the page tells what is left.
  const autoChecked = useRef("")
  useEffect(() => {
    if (!b.bound || active || shown || !b.app_id || autoChecked.current === b.app_id) return
    autoChecked.current = b.app_id
    recheck(false)
    // Once per app; recheck reads the latest state itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [b.bound, b.app_id, active, shown])

  useEffect(() => {
    if (failed === 0) return
    document.getElementById("feishu-problem")?.scrollIntoView({ behavior: "smooth", block: "center" })
    if (!b.bound) document.getElementById(appId.trim() ? "feishu-app-secret" : "feishu-app-id")?.focus({ preventScroll: true })
    // Only a new failure moves the page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [failed])

  useEffect(() => {
    if (checked === 0) return
    document.getElementById(active ? "feishu-health" : "feishu-check")?.scrollIntoView({ behavior: "smooth", block: "start" })
    // Only a new answer moves the page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checked])

  const save = (event: FormEvent) => {
    event.preventDefault()
    if (busyRef.current) return
    setRefused([])
    if (!appId.trim() || !secret.trim()) {
      setMessage(t.errors.required)
      setFailure(null)
      setFailed((n) => n + 1)
      return
    }
    void act(
      "save",
      async () => {
        try {
          const result = await saveFeishuApp(appId.trim(), secret.trim())
          applySetup(result, true)
          if (!alive.current) return
          setSecret("")
          setSecretLost("")
          // This app was just checked: opening it again later checks it then.
          autoChecked.current = result.binding.app_id ?? ""
        } catch (error) {
          const checks = refusedChecks(error)
          // Wrong credentials: the check says it, in the same words as the others.
          if (checks.length > 0 && alive.current) {
            setRefused(checks)
            setFailed((n) => n + 1)
            return
          }
          throw error
        }
      },
      "save",
    )
  }
  const choose = (chatId: string) => {
    setChosen(chatId)
    void act("choose", async () => {
      const next = await chooseFeishuChat(chatId)
      onChange(next)
      if (!alive.current) return
      setPicking(false)
    })
  }
  const unbind = () =>
    void act("unbind", async () => {
      await unbindFeishu()
      onChange({ bound: false })
      if (!alive.current) return
      setSetup(null)
      setRefused([])
      setSecretLost("")
      autoChecked.current = ""
      setPicking(false)
      setConfirming(false)
      setAppId("")
    })

  const problem = (
    <div id="feishu-problem" className="space-y-3 empty:hidden">
      {message && (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      )}
      {failure != null && <ApiErrorNotice error={failure} />}
    </div>
  )

  // The saved secret stopped working (reset in Feishu): the form comes back, with the App ID filled in.
  // Connected, the backend's health says the same (rule 1): the secret no longer works or can no longer be read.
  const health = describeHealth(b.health, t.health.reasons)
  // "Check again" answered SECRET_UNREADABLE for this app.
  const lost = Boolean(b.app_id) && secretLost === b.app_id
  const reenter = active && ((b.status === "problem" && health.reenter) || lost)
  const credentialsFailed = Boolean(shown?.checks.some((c) => c.id === "credentials" && c.status === "fail")) || reenter || lost
  // The form comes back with the App ID of the saved app filled in.
  const [filledFor, setFilledFor] = useState("")
  if (credentialsFailed && b.app_id && filledFor !== b.app_id) {
    setFilledFor(b.app_id)
    if (!appId) setAppId(b.app_id)
  }
  const credentials = b.bound && !credentialsFailed ? (
    <div className="space-y-2">
      <p className="font-mono text-[13px] text-foreground">{b.app_id}</p>
      <ConsoleLink href={feishuConsoleUrl(b.app_id, "baseinfo")}>{t.consoleLinks.baseinfo}</ConsoleLink>
    </div>
  ) : (
    <form onSubmit={save} noValidate className="space-y-3.5">
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block space-y-1.5">
          <span className="block text-xs text-muted-foreground">
            {t.appId}
            <span className="ml-0.5 text-destructive" aria-hidden>
              *
            </span>
          </span>
          <Input id="feishu-app-id" className="font-mono" value={appId} onChange={(e) => setAppId(e.target.value)} placeholder="cli_a1b2c3d4e5f6" autoComplete="off" spellCheck={false} aria-required />
        </label>
        <label className="block space-y-1.5">
          <span className="block text-xs text-muted-foreground">
            {t.appSecret}
            <span className="ml-0.5 text-destructive" aria-hidden>
              *
            </span>
          </span>
          <Input id="feishu-app-secret" type="password" className="font-mono" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="off" spellCheck={false} aria-required />
        </label>
      </div>
      <p className="text-xs text-muted-foreground">{t.secretNote}</p>
      {refused.length > 0 && busy !== "save" && <CheckList checks={refused} chatCount={0} />}
      {problem}
      <Button type="submit" loading={busy === "save"}>
        {busy === "save" ? t.saving : t.save}
      </Button>
      {busy === "save" && (
        <p role="status" className="text-xs text-muted-foreground">
          {t.check.checking}
        </p>
      )}
    </form>
  )

  // The setup check of a saved app without a group: above the guide, since it says which step is left.
  const checkPanel = b.bound && !active && (
    <section id="feishu-check" aria-labelledby="feishu-check-title" aria-busy={busy === "check"} className="scroll-mt-24 space-y-3.5 rounded-xl bg-paper-2 p-4 ring-1 ring-rule sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h3 id="feishu-check-title" className="text-base font-semibold text-foreground">
            {t.check.title}
          </h3>
          <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
            {t.app} <span className="font-mono">{b.app_id}</span>
            {shown ? null : ` · ${t.check.notChecked}`}
          </p>
        </div>
        <Button variant="secondary" size="sm" onClick={() => recheck()} loading={busy === "check"} disabled={busy !== "" && busy !== "check"}>
          <RefreshCw />
          {t.check.recheck}
        </Button>
      </div>
      {busy === "check" && (
        <p role="status" className="flex items-center gap-2 text-sm text-body">
          <Loader2 className="h-4 w-4 animate-spin" />
          {t.check.checking}
        </p>
      )}
      {shown && (
        <>
          <CheckSummary checks={presentChecks(shown.checks)} ready={shown.ready} />
          {shown.ready && (
            <div className="space-y-2">
              <p className="text-sm font-semibold text-foreground">{t.pickTitle}</p>
              {shown.chats.length > 0 ? (
                <ChatPicker chats={shown.chats} binding={b} busy={busy !== ""} chosen={chosen} onChoose={choose} />
              ) : (
                <p className="rounded-lg bg-raised px-4 py-3 text-sm leading-relaxed text-body ring-1 ring-rule">{t.check.words.texts["chats:fail:no_chats"]}</p>
              )}
            </div>
          )}
          {shown.checks.length > 0 && <CheckList checks={presentChecks(shown.checks)} chatCount={shown.chats.length} ready={shown.ready} />}
          {shown.checks.length > 0 && <CopyDiagnostics binding={b} checks={shown.checks} />}
        </>
      )}
      {!lost && problem}
    </section>
  )

  const states: Record<number, StepState> = shown ? stepStates(presentChecks(shown.checks)) : {}
  const stepState = (n: number): StepState => {
    if (active) return "done"
    if (n === FEISHU_STEP.credentials) return credentialsFailed || refused.some((c) => c.status === "fail") ? "problem" : b.bound ? "done" : "open"
    return states[n] ?? "open"
  }

  const steps = (
    <section aria-labelledby="feishu-steps-title">
      <h3 id="feishu-steps-title" className="text-base font-semibold text-foreground">
        {t.howTitle}
      </h3>
      <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{t.howNote}</p>
      <p className="mt-1 text-sm font-medium leading-relaxed text-foreground">{t.oncePublish}</p>
      <a href={FEISHU_OPEN_PLATFORM} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex items-center gap-1 text-sm font-semibold text-sky-ink underline decoration-sky/40 decoration-2 underline-offset-[6px] hover:decoration-sky">
        {t.openPlatform}
        <ArrowUpRight className="h-4 w-4" />
      </a>
      <ol className="mt-6">
        {t.steps.map((step, i) => {
          const n = i + 1
          return (
            <Step key={step.title} n={n} last={n === t.steps.length} state={stepState(n)} where={step.where} title={step.title} points={step.points} important={"important" in step ? step.important : undefined}>
              {/* Once the App ID is saved, each step in Feishu links to the app's page there (only addresses that are confirmed; the others open the app list). */}
              {b.app_id && n === FEISHU_STEP.scopes && <ConsoleLink href={feishuConsoleUrl(b.app_id, "auth")}>{t.consoleLinks.auth}</ConsoleLink>}
              {b.app_id && (n === FEISHU_STEP.events || n === FEISHU_STEP.publish) && <ConsoleLink href={feishuConsoleUrl(b.app_id)}>{t.consoleLinks.console}</ConsoleLink>}
              {n === FEISHU_STEP.scopes && <ImportPermissions guide={guide} />}
              {n === FEISHU_STEP.credentials && !reenter && credentials}
              {n === FEISHU_STEP.events && <EventsTable guide={guide} />}
              {n === FEISHU_STEP.pick && !active && !b.bound && <p className="rounded-lg bg-paper-2 px-4 py-3 text-sm leading-relaxed text-muted-foreground ring-1 ring-rule">{t.waitingApp}</p>}
            </Step>
          )
        })}
      </ol>
    </section>
  )

  const state = feishuStatus(b, Boolean(shown?.ready))
  const status = <Status tone={state.tone}>{{ connected: tc.connected, pickGroup: tc.connectedPickGroup, unfinished: tc.setupUnfinished, notConnected: tc.notConnected, problem: tc.problem }[state.label]}</Status>
  // A step the health points at: open the folded steps, then go there.
  const openStep = (n: number) => {
    setShowSteps(true)
    setTimeout(() => goToStep(n), 50)
  }
  // After "check again" on a connected app: what the check still finds wrong (events and callbacks are the reader's to confirm, not shown here).
  const stillWrong = active && shown ? presentChecks(shown.checks).filter((c) => c.status === "fail") : []

  return (
    <div className="space-y-6">
      <PanelHead title={t.title} text={t.text} status={status} />

      {active ? (
        <>
          <dl className="space-y-2 rounded-lg bg-paper-2 px-4 py-3.5 ring-1 ring-rule">
            {/* chat_name is the group's own name from Feishu's group list (backend internal/feishu); there is no organisation name to show (#57). */}
            <Row label={t.group}>
              {/* The group's ID only stands in for a group with no name (task #55, item 8). */}
              <span>{b.chat_name || b.chat_id}</span>
            </Row>
            <Row label={t.app}>
              <span className="font-mono text-[13px]">{b.app_id}</span>
            </Row>
          </dl>
          <p className="-mt-3 text-xs leading-relaxed text-muted-foreground">{t.groupNote}</p>
          <HealthBox binding={b} checking={busy === "check"} onRecheck={() => recheck()} disabled={busy !== "" && busy !== "check"} onStep={openStep}>
            {reenter && credentials}
            {stillWrong.length > 0 && <CheckList checks={stillWrong} chatCount={shown?.chats.length ?? 0} ready={shown?.ready} />}
            {(b.status === "problem" || stillWrong.length > 0) && <CopyDiagnostics binding={b} checks={shown?.checks ?? []} />}
          </HealthBox>
          {picking && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <p className="text-sm font-semibold text-foreground">{t.pickTitle}</p>
                <Button variant="quiet" size="sm" onClick={() => void chatsResource.reload()} disabled={busy !== "" || chatsResource.loading}>
                  <RefreshCw />
                  {t.refresh}
                </Button>
              </div>
              <p className="text-xs leading-relaxed text-muted-foreground">{t.pickText}</p>
              <p className="text-xs leading-relaxed text-body">{t.changeGroupNote}</p>
              {chatsResource.error ? (
                <p role="alert" className="text-sm text-destructive">
                  {feishuErrorMessage(chatsResource.error, t, "other") ?? <ApiErrorNotice error={chatsResource.error} onRetry={() => void chatsResource.reload()} />}
                </p>
              ) : !chatsResource.data ? (
                <LoadingState />
              ) : chatsResource.data.length === 0 ? (
                <p className="rounded-lg bg-paper-2 px-4 py-3 text-sm leading-relaxed text-body ring-1 ring-rule">{t.noChats}</p>
              ) : (
                <ChatPicker chats={chatsResource.data} binding={b} busy={busy !== ""} chosen={chosen} onChoose={choose} />
              )}
            </div>
          )}
          {!reenter && problem}
          {confirming ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm text-body">{t.unbindConfirm}</span>
              <Button variant="secondary" size="sm" className="text-destructive" onClick={unbind} loading={busy === "unbind"} disabled={busy !== ""}>
                {t.unbind}
              </Button>
              <Button variant="quiet" size="sm" onClick={() => setConfirming(false)} disabled={busy !== ""}>
                {t.cancel}
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                onClick={() =>
                  void act("test", async () => {
                    await testFeishu()
                    if (alive.current) setTested(true)
                  })
                }
                loading={busy === "test"}
                disabled={busy !== ""}
              >
                <Send />
                {t.test}
              </Button>
              {!picking && (
                <Button variant="secondary" onClick={() => setPicking(true)} disabled={busy !== ""}>
                  {t.changeGroup}
                </Button>
              )}
              <Button variant="quiet" onClick={() => setConfirming(true)} disabled={busy !== ""}>
                {t.unbind}
              </Button>
              {tested && (
                <p role="status" className="inline-flex items-center gap-1 text-sm text-success">
                  <Check className="h-4 w-4" />
                  {t.testSent}
                </p>
              )}
            </div>
          )}
          <FeishuTry />
          <FeishuAbilities />
          <div className="border-t border-border pt-5">
            <button type="button" onClick={() => setShowSteps((v) => !v)} aria-expanded={showSteps} className="cursor-pointer text-sm font-medium text-sky-ink hover:underline">
              {showSteps ? t.hideSteps : t.showSteps}
            </button>
            {showSteps && <div className="mt-5">{steps}</div>}
          </div>
        </>
      ) : (
        <>
          {checkPanel}
          {!b.bound && <FeishuAbilities />}
          <div className="border-t border-border pt-6">{steps}</div>
          {b.bound && (
            <div className="border-t border-border pt-5">
              {confirming ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm text-body">{t.unbindConfirm}</span>
                  <Button variant="secondary" size="sm" className="text-destructive" onClick={unbind} loading={busy === "unbind"} disabled={busy !== ""}>
                    {t.unbind}
                  </Button>
                  <Button variant="quiet" size="sm" onClick={() => setConfirming(false)} disabled={busy !== ""}>
                    {t.cancel}
                  </Button>
                </div>
              ) : (
                <Button variant="quiet" className="-ml-3" onClick={() => setConfirming(true)} disabled={busy !== ""}>
                  {t.unbind}
                </Button>
              )}
            </div>
          )}
        </>
      )}
    </div>
  )
}

/** Monitor emails as the backend has them: subscribed or not (rule 12), read once per visit to the page. */
function useEmailSubscription() {
  const [state, setState] = useState<{ data?: EmailSubscription; error?: unknown; loading: boolean }>({ loading: true })
  const fetchIt = useCallback(() => {
    getEmailSubscription().then(
      (data) => setState({ data, loading: false }),
      (error: unknown) => setState({ error, loading: false }),
    )
  }, [])
  useEffect(fetchIt, [fetchIt])
  const load = useCallback(() => {
    setState((prev) => ({ ...prev, error: undefined, loading: true }))
    fetchIt()
  }, [fetchIt])
  return { ...state, reload: load, set: (data: EmailSubscription) => setState({ data, loading: false }) }
}

type MailState = ReturnType<typeof useEmailSubscription>

function EmailPanel({ mail }: { mail: MailState }) {
  const tc = useT().channels
  const t = tc.email
  const { user } = useAccount()
  const client = useQueryClient()
  const { owner } = useWorkspaceOwner()
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<unknown>(null)
  const [confirming, setConfirming] = useState(false)
  const unsubscribed = mail.data?.subscribed === false
  // Subscribing again or unsubscribing (task #55, item 11): monitors say "邮件已退订" or not, so they are read again.
  const change = async (on: boolean) => {
    setBusy(true)
    setFailure(null)
    try {
      mail.set(await setEmailSubscribed(on))
      setConfirming(false)
      if (owner) {
        void client.invalidateQueries({ queryKey: workspaceKeys.monitorsAll(owner) })
        void client.invalidateQueries({ queryKey: ["workspace", owner, "monitor"] })
      }
    } catch (error) {
      setFailure(error)
    } finally {
      setBusy(false)
    }
  }
  const status = mail.data ? <Status tone={unsubscribed ? "off" : "on"}>{unsubscribed ? t.unsubscribed : t.subscribed}</Status> : null
  return (
    <div className="space-y-6">
      <PanelHead title={t.title} text={t.text} status={status} />
      <dl className="space-y-2 rounded-lg bg-paper-2 px-4 py-3.5 ring-1 ring-rule">
        <Row label={t.address}>{mail.data?.email || user?.email || (DEMO_MODE ? "you@example.com" : t.signedOut)}</Row>
      </dl>
      {mail.error != null && !mail.data ? (
        <div className="space-y-2">
          <p className="text-sm text-body">{t.readFailed}</p>
          <Button variant="secondary" onClick={mail.reload}>
            <RefreshCw className="h-4 w-4" />
            {t.retry}
          </Button>
        </div>
      ) : !mail.data ? (
        <LoadingState />
      ) : unsubscribed ? (
        <div className="space-y-3 rounded-lg bg-warning-soft px-4 py-3.5">
          <p className="text-sm leading-relaxed text-body">{t.unsubscribedText}</p>
          <Button disabled={busy} onClick={() => void change(true)}>
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            {t.resubscribe}
          </Button>
          {failure != null && <ApiErrorNotice error={failure} />}
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">{t.subscribedText}</p>
          <Button variant="secondary" disabled={busy} onClick={() => setConfirming(true)}>
            {t.unsubscribe}
          </Button>
          {failure != null && !confirming && <ApiErrorNotice error={failure} />}
        </div>
      )}
      <AlertDialog open={confirming} onOpenChange={(open) => !busy && setConfirming(open)}>
        <AlertDialogContent className="radar-theme max-w-md bg-paper">
          <AlertDialogHeader>
            <AlertDialogTitle>{t.unsubscribeTitle}</AlertDialogTitle>
            <AlertDialogDescription>{t.unsubscribeText}</AlertDialogDescription>
          </AlertDialogHeader>
          {failure != null && <ApiErrorNotice error={failure} />}
          <AlertDialogFooter className="gap-2">
            <Button variant="secondary" disabled={busy} onClick={() => setConfirming(false)}>
              {t.keep}
            </Button>
            <Button disabled={busy} onClick={() => void change(false)}>
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              {t.unsubscribe}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

type ChannelId = "feishu" | "email"

/** One tab per channel, each with a dot for its state; a new channel is one more entry here and one more panel. */
function Channels() {
  const t = useT().channels
  const loaded = useFeishuBinding()
  const updateBindingCache = useUpdateFeishuBindingCache()
  // A change made on this page belongs to the account that made it: another account starts from its own binding.
  const { session } = useAccount()
  const owner = session?.token ?? ""
  const [changed, setChanged] = useState<{ owner: string; binding: FeishuBinding; setup: FeishuSetupResult | null } | null>(null)
  const mine = changed?.owner === owner ? changed : null
  const feishu = mine?.binding ?? loaded.data
  // The last check's answer stays with the binding it came with, so leaving the tab and coming back keeps it.
  const setFeishu = useCallback(
    (binding: FeishuBinding, setup?: FeishuSetupResult) => {
      setChanged({ owner, binding, setup: setup ?? null })
      updateBindingCache(binding)
    },
    [owner, updateBindingCache],
  )
  // `?tab=email` opens the email tab: monitors link here to subscribe again or to connect (rules 10, 12).
  const params = useSearchParams()
  const [tab, setTab] = useState<ChannelId>(() => (params.get("tab") === "email" ? "email" : "feishu"))
  const mail = useEmailSubscription()
  // The same state as the panel's label (lib/feishu-checks.ts); a group not chosen yet is one step short.
  const feishuTone: Tone = feishuStatus(feishu, false).tone
  const tabs: { id: ChannelId; label: string; icon: typeof Mail; tone: Tone }[] = [
    { id: "feishu", label: t.tabNames.feishu, icon: Send, tone: feishuTone },
    { id: "email", label: t.tabNames.email, icon: Mail, tone: mail.data?.subscribed === false ? "off" : "on" },
  ]

  return (
    <>
      <div role="tablist" aria-label={t.tabs} className="flex flex-wrap gap-1.5">
        {tabs.map((item) => {
          const selected = tab === item.id
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              id={`channel-tab-${item.id}`}
              aria-selected={selected}
              aria-controls={`channel-panel-${item.id}`}
              onClick={() => setTab(item.id)}
              className={cn(
                "inline-flex h-9 cursor-pointer items-center gap-2 rounded-full pl-3 pr-3.5 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky",
                selected ? "bg-raised font-semibold text-foreground ring-1 ring-rule shadow-card" : "text-body hover:bg-paper-3 hover:text-foreground",
              )}
            >
              <item.icon className="h-4 w-4" />
              {item.label}
              <span aria-hidden className={cn("h-1.5 w-1.5 rounded-full", DOT[item.tone])} />
            </button>
          )
        })}
      </div>

      <section role="tabpanel" id={`channel-panel-${tab}`} aria-labelledby={`channel-tab-${tab}`} className={cn(cardStyles, "p-5 sm:p-7")}>
        {tab === "email" ? (
          <EmailPanel mail={mail} />
        ) : loaded.error && !feishu ? (
          <ErrorState error={loaded.error} onRetry={() => void loaded.reload()} />
        ) : !feishu ? (
          <LoadingState />
        ) : (
          <FeishuPanel key={owner} binding={feishu} lastSetup={mine?.setup ?? null} onChange={setFeishu} />
        )}
      </section>

      <p className="text-sm text-muted-foreground">
        {t.usedBy}{" "}
        <Link href="/monitors" className="font-medium text-sky-ink underline decoration-sky/40 decoration-2 underline-offset-4 hover:decoration-sky">
          {t.toMonitors}
        </Link>
      </p>
    </>
  )
}

/** /channels: where the AI joins the team's group and where what monitors find is sent. */
export function ChannelsPage() {
  const t = useT().channels
  return (
    <AccountPage title={t.title} intro={t.intro}>
      <Suspense>
        {DEMO_MODE ? (
          <Channels />
        ) : (
          <AccountGate page="channels">
            <Channels />
          </AccountGate>
        )}
      </Suspense>
    </AccountPage>
  )
}
