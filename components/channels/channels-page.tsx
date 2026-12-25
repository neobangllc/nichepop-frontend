"use client"
/* Hallmark · genre: playful · macrostructure: workbench · design-system: design.md · designed-as-app */

import { Suspense, useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { ArrowUpRight, Check, ChevronRight, CircleCheck, CircleHelp, CircleMinus, CircleX, Copy, Loader2, Mail, RefreshCw, Search, Send, SquareCheck, TriangleAlert } from "lucide-react"
import { AccountGate, AccountPage, ApiErrorNotice } from "@/components/account/ui"
import { useLocale, useT } from "@/components/i18n/locale-provider"
import { cardStyles } from "@/components/radar/ui"
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ErrorState, LoadingState } from "@/components/workspace/resource-states"
import { useAccount } from "@/hooks/use-account"
import { useCachedQuery, useWorkspaceOwner } from "@/hooks/use-cached-query"
import { useEmailSubscription, useFeishuBinding, useUpdateEmailSubscriptionCache, useUpdateFeishuBindingCache } from "@/hooks/use-report-monitors"
import { useResource, type Resource } from "@/hooks/use-resource"
import { workspaceKeys } from "@/lib/data/workspace-cache"
import {
  chooseFeishuChat,
  feishuErrorCode,
  getFeishuBinding,
  getFeishuSetupGuide,
  bindingGuide,
  isBoundChat,
  listFeishuChats,
  recheckFeishu,
  refusedChecks,
  setEmailSubscribed,
  saveFeishuApp,
  testFeishu,
  unbindFeishu,
  type FeishuBinding,
  type FeishuChat,
  type FeishuCheck,
  type FeishuSetupGuide,
  type FeishuSetupResult,
  type FeishuStep,
} from "@/lib/api/channels"
import { DEMO_MODE } from "@/lib/demo"
import { FEISHU_STEP, askState, canTryIt, checkContext, describeCheck, describeHealth, feishuConsoleUrl, feishuDiagnostics, feishuErrorMessage, feishuStatus, needsSecretAgain, prepareReason, presentChecks, reviewSteps, stepNote, type CheckView, type FeishuGuideStep } from "@/lib/feishu-checks"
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
        {text && <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{text}</p>}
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
 * "群里提问" under a connected group until an @ comes from it (batch 12-18 rule 5): always to be
 * confirmed, with the sentence to send, and the way to Feishu's console in case it got no reply.
 */
function AskLine({ appId }: { appId?: string }) {
  const t = useT().channels.feishu
  return (
    <p role="status" className="flex flex-wrap items-baseline gap-x-2 gap-y-1 rounded-lg bg-sky-soft px-4 py-3 text-sm text-body">
      <span className="font-semibold text-foreground">{t.askLabel}</span>
      <span>
        {t.askPending}
        <span className="ml-1 rounded bg-raised px-1.5 py-0.5 font-mono text-[13px] text-foreground ring-1 ring-rule">{t.awaitExample}</span>
      </span>
      <span className="text-muted-foreground">{t.askNoReply}</span>
      <ConsoleLink small href={feishuConsoleUrl(appId)}>{t.check.goConsole}</ConsoleLink>
    </p>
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

/**
 * `text` with its event or callback identifier as a chip and a copy button beside it, to paste into the
 * search of Feishu's "Add Events" / "Add Callback" (owner 12-25). Only the identifier is copied: it is
 * the same in Chinese and English consoles, unlike the display name.
 */
function WithCopyName({ text, name }: { text: string; name: string }) {
  const at = text.indexOf(name)
  if (at < 0) return <>{text}</>
  // The bracket or quote on each side stays on the chip's line.
  const end = at + name.length
  return (
    <>
      {text.slice(0, Math.max(0, at - 1))}
      <span className="whitespace-nowrap">
        {text.slice(Math.max(0, at - 1), at)}
        <CopyName name={name} />
        {text.slice(end, end + 1)}
      </span>
      {text.slice(end + 1)}
    </>
  )
}

/** An identifier in a mono chip, with a small copy button and a short "Copied". */
function CopyName({ name }: { name: string }) {
  const t = useT().channels.feishu
  const [copied, setCopied] = useState<"" | "ok" | "failed">("")
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(""), copied === "ok" ? 2000 : 4000)
    return () => clearTimeout(timer)
  }, [copied])
  return (
    <span className="inline-flex items-center gap-0.5 align-baseline">
      <code className="rounded bg-paper-2 px-1 py-px font-mono text-[12px] text-foreground">{name}</code>
      <button
        type="button"
        onClick={async () => setCopied((await copyText(name)) ? "ok" : "failed")}
        aria-label={t.copyName(name)}
        title={t.copyName(name)}
        data-copy-name={name}
        className={cn(
          "inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-1 align-middle transition-colors hover:bg-paper-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          copied === "ok" ? "text-success" : "text-ink-3 hover:text-foreground",
        )}
      >
        {copied === "ok" ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
        {copied === "ok" && <span className="text-xs font-medium">{t.copied}</span>}
      </button>
      <span role="status" className="text-xs text-destructive empty:hidden">
        {copied === "failed" ? t.copyFailed : ""}
      </span>
    </span>
  )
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

/** The permissions as Feishu's batch import takes them, a copy button, and (folded) what each one is for. */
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
        <pre className="max-h-40 overflow-auto bg-raised px-3 py-2.5 font-mono text-[12px] leading-relaxed text-foreground">{text}</pre>
      </div>
      <p role="status" className="text-xs text-destructive empty:hidden">
        {copied === "failed" ? t.copyFailed : ""}
      </p>
      {permissions.length > 0 && (
        <Fold summary={t.prepare.permissionsFold}>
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
                    <td className="px-3 py-2 text-foreground">{t.permissionName[p.scope] ?? p.name}</td>
                    <td className="px-3 py-2 font-mono text-[11px] text-foreground">{p.scope}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-body">{p.optional ? t.optional : t.required}</td>
                    <td className="px-3 py-2 text-body">{t.permissionWhy[p.scope] ?? p.why}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Fold>
      )}
    </>
  )
}

/** Something folded away by default: the permission table, the check details. */
function Fold({ summary, children, className }: { summary: string; children: ReactNode; className?: string }) {
  return (
    <details className={cn("group", className)}>
      <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden className="h-3.5 w-3.5 transition-transform group-open:rotate-90" />
        {summary}
      </summary>
      <div className="mt-2.5 space-y-2.5">{children}</div>
    </details>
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

/** Scrolls the guide to a step, for "see the step …". */
function goToStep(step: FeishuGuideStep) {
  document.getElementById(`feishu-step-${step}`)?.scrollIntoView({ behavior: "smooth", block: "start" })
}

/** One check: what it is about, its state in words (a manual one says "please confirm", never "passed"), and what to do. */
function CheckRow({ view, onStep }: { view: CheckView; onStep?: (step: FeishuGuideStep) => void }) {
  const t = useT().channels.feishu
  const { icon: Icon, tone } = CHECK_ICON[view.status] ?? CHECK_ICON.unknown
  const muted = view.status === "skipped"
  const step = onStep ? view.step : null
  return (
    <li className="flex gap-3 px-4 py-3">
      <Icon aria-hidden className={cn("mt-0.5 h-[18px] w-[18px] shrink-0", tone)} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className={cn("text-sm font-semibold", muted ? "text-muted-foreground" : "text-foreground")}>{view.title}</span>
          <span className={cn("rounded-md px-1.5 py-0.5 text-[11px] font-medium", LABEL_TONE[view.status] ?? LABEL_TONE.unknown)}>{view.label}</span>
        </div>
        <p className={cn("mt-0.5 text-sm leading-relaxed", muted ? "text-muted-foreground" : "text-body")}>{view.text}</p>
        {(step || view.console) && (
          <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
            {step && (
              <button type="button" onClick={() => onStep?.(step)} className="cursor-pointer font-medium text-sky-ink hover:underline">
                {t.check.seeStep(t.stepNames[step])}
              </button>
            )}
            {view.console && (
              <a href={FEISHU_OPEN_PLATFORM} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 font-medium text-sky-ink hover:underline">
                {t.check.goConsole}
                <ArrowUpRight className="h-3.5 w-3.5" />
              </a>
            )}
          </div>
        )}
      </div>
    </li>
  )
}

/** The checks as a list, in the backend's order. */
function CheckList({ checks, chatCount, ready = false, onStep }: { checks: FeishuCheck[]; chatCount: number; ready?: boolean; onStep?: (step: FeishuGuideStep) => void }) {
  const words = useT().channels.feishu.check.words
  return (
    <ul className="divide-y divide-border rounded-lg bg-raised ring-1 ring-rule">
      {checks.map((check) => (
        <CheckRow key={check.id} view={describeCheck(check, words, checkContext(checks, ready, chatCount))} onStep={onStep} />
      ))}
    </ul>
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

/** A link to the app's page in the Feishu console (only pages whose address is confirmed; the others open the app list). */
function ConsoleLink({ href, children, small = false }: { href: string; children: ReactNode; small?: boolean }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={cn("inline-flex w-fit shrink-0 items-center gap-0.5 font-semibold text-sky-ink hover:underline", small ? "text-xs" : "text-sm")}>
      {children}
      <ArrowUpRight className={small ? "h-3.5 w-3.5" : "h-4 w-4"} />
    </a>
  )
}

/**
 * A connected app's health as the backend keeps it (rules 1–2): working, or what is wrong and where to
 * fix it, with "check again" at any time. Feishu's own code stays in the diagnostics.
 */
function HealthBox({ binding, checking, onRecheck, disabled, onStep, children }: { binding: FeishuBinding; checking: boolean; onRecheck: () => void; disabled: boolean; onStep: (step: FeishuGuideStep) => void; children?: ReactNode }) {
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
              {t.health.seeStep(t.stepNames[view.step])}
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

/** Screen 1's list: what is done in Feishu before saving, each with what it needs (the permissions to copy, the form). */
function PrepareList({ guide, credentials, start = 0 }: { guide: Resource<FeishuSetupGuide>; credentials: ReactNode; start?: number }) {
  const t = useT().channels.feishu
  const items: { key: FeishuGuideStep; text: string; body?: ReactNode }[] = [
    { key: FEISHU_STEP.app, text: t.prepare.app },
    { key: FEISHU_STEP.scopes, text: t.prepare.scopes, body: <ImportPermissions guide={guide} /> },
    { key: FEISHU_STEP.credentials, text: t.prepare.credentials, body: credentials },
  ]
  return (
    <ol className="space-y-4">
      {items.map((item, i) => (
        <li key={item.key} id={`feishu-step-${item.key}`} className="flex scroll-mt-24 gap-3">
          <span aria-hidden className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-paper-2 font-mono text-xs font-medium tabular-nums text-foreground ring-1 ring-rule">
            {start + i + 1}
          </span>
          <div className="min-w-0 flex-1 space-y-2.5 pt-0.5">
            <p className="text-sm leading-relaxed text-body">{item.text}</p>
            {item.body}
          </div>
        </li>
      ))}
    </ol>
  )
}

const CIRCLED = ["①", "②", "③"]

/**
 * One of screen 2's steps: ticked only when NichePop saw it done, one red sentence when something is
 * wrong, otherwise just what to do. The events are only ticked once an @ came from the chosen group.
 */
function StepCard({ step, index, appId, plain = false, alone = false, review = false }: { step: FeishuStep; index: number; appId?: string; plain?: boolean; alone?: boolean; review?: boolean }) {
  const t = useT().channels.feishu
  const id = (["events", "publish", "group"] as const).find((k) => k === step.id) ?? "events"
  const words = t.steps[id]
  const note = plain ? { tone: "none" as const, text: "", permissions: false } : stepNote(step, { problems: t.stepProblems, notes: t.stepNotes, problemOther: t.stepProblemOther })
  const done = !plain && step.status === "done"
  const problem = note.tone === "problem"
  return (
    <li id={`feishu-step-${id}`} className={cn("scroll-mt-24 rounded-lg px-3.5 py-3 ring-1", done ? "bg-success-soft/60 ring-mint" : problem ? "bg-raised ring-coral" : "bg-raised ring-rule")}>
      <div className="flex items-start justify-between gap-3">
        <p className="flex min-w-0 items-center gap-2 text-sm font-semibold text-foreground">
          {done ? (
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-success text-white">
              <Check className="h-3.5 w-3.5" aria-label={t.done} />
            </span>
          ) : alone ? null : (
            <span aria-hidden className="flex h-5 w-5 shrink-0 items-center justify-center text-base leading-none text-ink-3">
              {CIRCLED[index]}
            </span>
          )}
          {words.title}
        </p>
        {id !== "group" && <ConsoleLink small href={feishuConsoleUrl(appId)}>{t.open}</ConsoleLink>}
      </div>
      {(!done || review) && <p className={cn("mt-1 text-[13px] leading-relaxed text-body", !alone && "pl-7")}>{words.text}</p>}
      {/* The events step, as Feishu's console has it (batch 12-18 rule 4): its two pages, each what to choose and add. */}
      {(!done || review) && id === "events" && (
        <ul className={cn("mt-1.5 space-y-1.5 text-[13px] leading-relaxed text-body", !alone && "pl-7")}>
          {t.eventsParts.map((part) => (
            <li key={part.where}>
              <span className="font-semibold text-foreground">{part.where}</span>
              <WithCopyName text={part.text} name={part.copy} />
            </li>
          ))}
        </ul>
      )}
      {!done && !alone && !review && id === "events" && <p className="mt-1 pl-7 text-[13px] leading-relaxed text-muted-foreground">{t.eventsConfirm}</p>}
      {note.tone !== "none" && (
        <p role={problem ? "alert" : undefined} className={cn("mt-1.5 text-[13px] leading-relaxed", !alone && "pl-7", problem ? "font-medium text-destructive" : "text-muted-foreground")}>
          {note.text}
          {note.permissions && (
            <>
              {" "}
              <ConsoleLink small href={feishuConsoleUrl(appId, "auth")}>{t.permissionsLink}</ConsoleLink>
            </>
          )}
        </p>
      )}
    </li>
  )
}

/** A row of what is already done, above screens 3 and 4's one thing to do. */
function DoneRow({ items }: { items: string[] }) {
  return (
    <p className="flex flex-wrap gap-x-4 gap-y-1 text-[13px] font-medium text-success">
      {items.map((item) => (
        <span key={item} className="inline-flex items-center gap-1">
          <Check className="h-3.5 w-3.5" />
          {item}
        </span>
      ))}
    </p>
  )
}

/** The last check of the app on this page, and the app it was for. */
type SetupState = Omit<FeishuSetupResult, "binding"> & { appId: string }
const toSetupState = (result: FeishuSetupResult): SetupState => {
  const { binding, ...rest } = result
  return { ...rest, appId: binding.app_id ?? "" }
}

/** How often the page asks whether the @ from the chosen group arrived (backend: every 5 seconds is fine). */
const AWAIT_POLL_MS = 5000

/**
 * Feishu, with the reader's own app (backend docs/feishu.md, task #62), one screen at a time:
 * 1. prepare the app in Feishu and save its App ID and Secret;
 * 2. "N steps left": the events and callback, publishing, the bot in a group, each ticked only when NichePop saw it;
 * 3. pick the group, then @ the bot there: that @ is what proves the events work;
 * 4. connected.
 */
function FeishuPanel({ binding, lastSetup, onChange }: { binding: FeishuBinding; lastSetup: FeishuSetupResult | null; onChange: (binding: FeishuBinding, setup?: FeishuSetupResult) => void }) {
  const tc = useT().channels
  const t = tc.feishu
  const b = binding
  // A group is chosen: connected (owner 12-17). Whether an @ came from it yet is the "群里提问" line only.
  const chosenGroup = Boolean(b.bound && b.state === "active")
  const ask = askState(b)
  const awaiting = ask !== null
  const eventsStatus = b.events?.status
  const active = chosenGroup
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
  const [setup, setSetup] = useState<SetupState | null>(() => (lastSetup ? toSetupState(lastSetup) : null))
  // Changing the group, or picking one before checking again on this page, asks for the groups the bot is in now.
  const pickFromBinding = !chosenGroup && !(setup && setup.appId === b.app_id) && b.stage === "choose_chat"
  const wantsChats = (chosenGroup && picking) || pickFromBinding
  const loadChatList = useCallback(() => listFeishuChats(), [])
  const chatsResource = useResource<FeishuChat[]>(wantsChats ? loadChatList : null)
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
  // Bumped when the screen changes by the reader's doing, so the page shows the new screen from its top.
  const [moved, setMoved] = useState(0)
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
  // Before checking again on this page: the screen and steps as of the binding's last check (task #62).
  const guideState = shown ?? bindingGuide(b)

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
  const applySetup = (result: FeishuSetupResult) => {
    onChange(result.binding, result)
    if (!alive.current) return
    setSetup(toSetupState(result))
    // The saved secret stopped working: the form comes back with the App ID filled in.
    if (result.stage === "prepare" || result.checks.some((c) => c.id === "credentials" && c.status === "fail")) setAppId(result.binding.app_id ?? "")
  }

  // `byReader`: the reader clicked it, so a failure moves the page to it; the check made on opening the page does not.
  const recheck = (byReader = true) =>
    void act(
      "check",
      async () => {
        try {
          applySetup(await recheckFeishu())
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

  // A saved app without a group, opened again, from a backend whose binding does not tell the screen
  // (before task #62): check it at once. A newer one answers the last check with the binding, and
  // checking is limited (5 a minute), so it is only checked when the reader clicks.
  const autoChecked = useRef("")
  useEffect(() => {
    if (!b.bound || chosenGroup || shown || !b.app_id || b.stage || autoChecked.current === b.app_id) return
    autoChecked.current = b.app_id
    recheck(false)
    // Once per app; recheck reads the latest state itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [b.bound, b.app_id, b.stage, chosenGroup, shown])

  // Waiting for the @ from the chosen group: ask the binding again every few seconds while the page is in view,
  // so the "群里提问" line goes once it comes.
  useEffect(() => {
    if (!awaiting) return
    // A reply that lands after the reader changed the group or disconnected is about the old state: dropped.
    let cancelled = false
    const chatId = b.chat_id
    const status = b.status
    const stage = b.stage
    const timer = setInterval(() => {
      if (document.visibilityState !== "visible") return
      getFeishuBinding().then(
        (next) => {
          if (cancelled || !alive.current || busyRef.current || next.chat_id !== chatId) return
          if (next.status !== status || next.stage !== stage || next.events?.status !== eventsStatus) onChange(next)
        },
        // A failed ask is asked again at the next tick.
        () => undefined,
      )
    }, AWAIT_POLL_MS)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [awaiting, b.chat_id, b.status, b.stage, eventsStatus, onChange])

  useEffect(() => {
    if (failed === 0) return
    document.getElementById("feishu-problem")?.scrollIntoView({ behavior: "smooth", block: "center" })
    if (!b.bound) document.getElementById(appId.trim() ? "feishu-app-secret" : "feishu-app-id")?.focus({ preventScroll: true })
    // Only a new failure moves the page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [failed])

  useEffect(() => {
    if (moved === 0) return
    document.getElementById("feishu-screen")?.scrollIntoView({ behavior: "smooth", block: "start" })
  }, [moved])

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
          applySetup(result)
          if (!alive.current) return
          setSecret("")
          setSecretLost("")
          setMoved((n) => n + 1)
          // This app was just checked: opening it again later checks it then.
          autoChecked.current = result.binding.app_id ?? ""
        } catch (error) {
          const checks = refusedChecks(error)
          // Wrong credentials: one sentence under the form, nothing else.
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
      setMoved((n) => n + 1)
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
      setMoved((n) => n + 1)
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

  // Connected, the backend's health can say the secret no longer works or can no longer be read (rule 1).
  const health = describeHealth(b.health, t.health.reasons)
  // "Check again" answered SECRET_UNREADABLE for this app.
  const lost = Boolean(b.app_id) && secretLost === b.app_id
  // A chosen group keeps its group: the secret is entered again in place, never back to screen 1, even when an
  // older backend answers `stage: prepare` for it (task #62).
  const reenter = chosenGroup && ((b.status === "problem" && health.reenter) || lost || guideState?.stage === "prepare")
  const credentialsFailed = guideState?.stage === "prepare" || Boolean(shown?.checks.some((c) => c.id === "credentials" && c.status === "fail")) || reenter || lost
  // The form comes back with the App ID of the saved app filled in.
  const [filledFor, setFilledFor] = useState("")
  if (credentialsFailed && b.app_id && filledFor !== b.app_id) {
    setFilledFor(b.app_id)
    if (!appId) setAppId(b.app_id)
  }
  // Back on screen 1 because the saved secret stopped working (before a group is picked): said in the same words as a refused save.
  const backReason = b.bound && !chosenGroup && credentialsFailed && !lost ? prepareReason(b, shown?.checks) : ""
  const refusedText =
    refused.length > 0
      ? describeCheck(refused[0], t.check.words, { chatCount: 0 }).text
      : backReason === "secret_unreadable"
        ? t.health.reasons.secret_unreadable
        : backReason
          ? describeCheck({ id: "credentials", status: "fail", reason: "bad_credentials" }, t.check.words, { chatCount: 0 }).text
          : ""
  const form = (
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
      {refusedText && busy !== "save" && (
        <p role="alert" className="text-sm text-destructive">
          {refusedText}
        </p>
      )}
      {problem}
      {/* Said before the click: saving is not the end, three things are left in Feishu (task #62). */}
      {!reenter && (
        <p className="rounded-lg bg-sky-soft px-3.5 py-2.5 text-sm leading-relaxed text-foreground">
          <span className="font-semibold">{t.prepare.afterTitle}</span>
          {t.prepare.afterText}
        </p>
      )}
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
  // In the folded steps of a connected app: the saved app instead of the form.
  const savedApp = (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span className="font-mono text-[13px] text-foreground">{b.app_id}</span>
      <ConsoleLink small href={feishuConsoleUrl(b.app_id, "baseinfo")}>{t.consoleLinks.baseinfo}</ConsoleLink>
    </div>
  )

  const screen: "prepare" | "steps" | "pick" | "connected" = !b.bound || (!chosenGroup && credentialsFailed) ? "prepare" : active ? "connected" : guideState?.stage === "choose_chat" ? "pick" : "steps"

  const state = feishuStatus(b, guideState)
  const labels = { connected: tc.connected, unfinished: state.left ? tc.setupLeft(state.left) : tc.setupUnfinished, notConnected: tc.notConnected, problem: tc.problem }
  const status = <Status tone={state.tone}>{labels[state.label]}</Status>
  // A step the health points at: open the folded steps, then go there.
  const openStep = (step: FeishuGuideStep) => {
    setShowSteps(true)
    setTimeout(() => goToStep(step), 50)
  }
  // After "check again" on a connected app: what the check still finds wrong (events and callbacks are not checks here).
  const stillWrong = active && shown ? presentChecks(shown.checks).filter((c) => c.status === "fail") : []

  const unbindControls = (label: string, confirmText: string) =>
    confirming ? (
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-body">{confirmText}</span>
        <Button variant="secondary" size="sm" className="text-destructive" onClick={unbind} loading={busy === "unbind"} disabled={busy !== ""}>
          {label}
        </Button>
        <Button variant="quiet" size="sm" onClick={() => setConfirming(false)} disabled={busy !== ""}>
          {t.cancel}
        </Button>
      </div>
    ) : null

  // Changing the group, once one is chosen: the groups the bot is in now.
  const changeGroup = picking && (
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
  )

  // The saved app, at the top of screens 2 and 3: its ID, its credentials page, and "use another app".
  const savedRow = (
    <div className="space-y-2">
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
        <span className="inline-flex items-center gap-1 font-medium text-success">
          <Check className="h-3.5 w-3.5" />
          {t.saved}
        </span>
        <span className="font-mono text-foreground">{b.app_id}</span>
        <ConsoleLink small href={feishuConsoleUrl(b.app_id, "baseinfo")}>{t.credentialsLink}</ConsoleLink>
        {!confirming && (
          <button type="button" onClick={() => setConfirming(true)} disabled={busy !== ""} className="cursor-pointer text-xs font-medium text-body underline decoration-rule underline-offset-4 hover:text-foreground">
            {t.changeApp}
          </button>
        )}
      </p>
      {unbindControls(t.changeApp, t.changeAppConfirm)}
    </div>
  )

  const details = shown && shown.checks.length > 0 && (
    <Fold summary={t.checkDetails} className="border-t border-border pt-4">
      <CheckList checks={presentChecks(shown.checks)} chatCount={shown.chats.length} ready={shown.ready} />
      <CopyDiagnostics binding={b} checks={shown.checks} />
    </Fold>
  )

  const checking = busy === "check" && (
    <p role="status" className="flex items-center gap-2 text-sm text-body">
      <Loader2 className="h-4 w-4 animate-spin" />
      {t.check.checking}
    </p>
  )

  // Screen 2's three steps; before the first check of this visit they are only what to do.
  const stepList = (steps: FeishuStep[], plain: boolean, review = false) => (
    <ol className="space-y-2.5">
      {steps.map((step, i) => (
        <StepCard key={step.id} step={step} index={i} appId={b.app_id} plain={plain} review={review} />
      ))}
    </ol>
  )
  const UNCHECKED: FeishuStep[] = [
    { id: "events", status: "todo" },
    { id: "publish", status: "todo" },
    { id: "group", status: "todo" },
  ]

  let body: ReactNode
  if (screen === "prepare") {
    body = (
      <section className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h3 className="text-base font-semibold text-foreground">{t.prepare.title}</h3>
          <ConsoleLink small href={FEISHU_OPEN_PLATFORM}>{t.openPlatform}</ConsoleLink>
        </div>
        <PrepareList guide={guide} credentials={form} />
      </section>
    )
  } else if (screen === "steps") {
    const left = guideState && guideState.stage === "steps" && guideState.remaining > 0 ? guideState.remaining : 0
    body = (
      <section aria-busy={busy === "check"} className="space-y-4">
        {savedRow}
        <h3 className="text-base font-semibold text-foreground">{left ? t.left(left) : t.stepsTitle}</h3>
        {stepList(guideState?.steps ?? UNCHECKED, !guideState)}
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={() => recheck()} loading={busy === "check"} disabled={busy !== "" && busy !== "check"}>
            {t.checkNow}
          </Button>
        </div>
        {checking}
        {problem}
        {details}
      </section>
    )
  } else if (screen === "pick") {
    const chats = shown?.chats ?? chatsResource.data ?? []
    body = (
      <section aria-busy={busy === "check"} className="space-y-4">
        {savedRow}
        <DoneRow items={[t.donePublished, t.doneInGroup]} />
        <div>
          <h3 className="text-base font-semibold text-foreground">{t.pickLast}</h3>
          <p className="mt-0.5 text-sm text-muted-foreground">{t.pickLastText}</p>
        </div>
        {chats.length > 0 ? (
          <ChatPicker chats={chats} binding={b} busy={busy !== ""} chosen={chosen} onChoose={choose} />
        ) : !shown && chatsResource.error ? (
          <div role="alert" className="text-sm text-destructive">
            {feishuErrorMessage(chatsResource.error, t, "other") ?? <ApiErrorNotice error={chatsResource.error} onRetry={() => void chatsResource.reload()} />}
          </div>
        ) : !shown && !chatsResource.data ? (
          <LoadingState />
        ) : (
          <p className="rounded-lg bg-paper-2 px-4 py-3 text-sm leading-relaxed text-body ring-1 ring-rule">{t.noChatsYet}</p>
        )}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Button variant="quiet" size="sm" className="-ml-2" onClick={() => recheck()} loading={busy === "check"} disabled={busy !== "" && busy !== "check"}>
            <RefreshCw />
            {t.refresh}
          </Button>
          <span className="text-xs text-muted-foreground">{t.pickMissing}</span>
        </div>
        {checking}
        {problem}
      </section>
    )
  } else {
    body = (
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
        {/* No @ from the group yet (feishu-batch62 §4): one line, gone once it comes. It never changes "已连接". */}
        {ask && <AskLine appId={b.app_id} />}
        <HealthBox binding={b} checking={busy === "check"} onRecheck={() => recheck()} disabled={busy !== "" && busy !== "check"} onStep={openStep}>
          {reenter && form}
          {stillWrong.length > 0 && <CheckList checks={stillWrong} chatCount={shown?.chats.length ?? 0} ready={shown?.ready} onStep={openStep} />}
          {(b.status === "problem" || stillWrong.length > 0) && <CopyDiagnostics binding={b} checks={shown?.checks ?? []} />}
        </HealthBox>
        {changeGroup}
        {!reenter && problem}
        {unbindControls(t.unbind, t.unbindConfirm) ?? (
          <div className="flex flex-wrap items-center gap-2">
            {canTryIt(b) && (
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
            )}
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
        {/* The line above already asks for the first @: "try it now" once one came. */}
        {canTryIt(b) && !ask && <FeishuTry />}
        <div className="border-t border-border pt-5">
          <button type="button" onClick={() => setShowSteps((v) => !v)} aria-expanded={showSteps} className="cursor-pointer text-sm font-medium text-sky-ink hover:underline">
            {showSteps ? t.hideSteps : t.showSteps}
          </button>
          {showSteps && (
            <div className="mt-5 space-y-5">
              <div className="space-y-3">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <h3 className="text-sm font-semibold text-foreground">{t.prepare.title}</h3>
                  <ConsoleLink small href={FEISHU_OPEN_PLATFORM}>{t.openPlatform}</ConsoleLink>
                </div>
                <PrepareList guide={guide} credentials={savedApp} />
              </div>
              <div className="space-y-3">
                <h3 className="text-sm font-semibold text-foreground">{t.stepsTitle}</h3>
                {stepList(reviewSteps(b, guideState?.steps), false, true)}
              </div>
            </div>
          )}
        </div>
      </>
    )
  }

  return (
    <div id="feishu-screen" className="scroll-mt-24 space-y-6">
      <PanelHead title={t.title} text={screen === "prepare" ? t.text : ""} status={status} />
      {body}
    </div>
  )
}

type MailState = ReturnType<typeof useEmailSubscription>

function EmailPanel({ mail }: { mail: MailState }) {
  const tc = useT().channels
  const t = tc.email
  const { user } = useAccount()
  const updateSubscription = useUpdateEmailSubscriptionCache()
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<unknown>(null)
  const [confirming, setConfirming] = useState(false)
  const unsubscribed = mail.data?.subscribed === false
  // Subscribing or unsubscribing (task #55 item 11, E9): the monitor forms and Ask AI's cards change at once,
  // and the monitors (their "邮件 · 未订阅" tags) are read again.
  const change = async (on: boolean) => {
    setBusy(true)
    setFailure(null)
    try {
      updateSubscription(await setEmailSubscribed(on))
      setConfirming(false)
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
          <Button variant="secondary" onClick={() => void mail.reload()}>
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
  const feishuTone: Tone = feishuStatus(feishu).tone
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
