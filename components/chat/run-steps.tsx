"use client"

import { useCallback, useEffect, useId, useState } from "react"
import { AlertTriangle, Check, ChevronDown, Hourglass, Loader2, Minus, Square } from "lucide-react"
import { useT } from "@/components/i18n/locale-provider"
import { cardStyles } from "@/components/radar/ui"
import { useCachedQuery, useWorkspaceOwner } from "@/hooks/use-cached-query"
import { getPricing, type Pricing } from "@/lib/api/agent"
import { workspaceKeys } from "@/lib/data/workspace-cache"
import { isWebSearch, runPhase, shownNotices, WRITING_AFTER_MS, type RunMessage, type RunStep } from "@/lib/data/chat"
import { sourceKey } from "@/lib/data/sources"
import { cn } from "@/lib/utils"

/** What replies, reports and lookups cost, kept in memory for the workspace session (GET /agent/platform/pricing). */
export function usePricing(): Pricing | null {
  const { owner, signedIn } = useWorkspaceOwner()
  const queryFn = useCallback(() => getPricing(), [])
  return useCachedQuery<Pricing>({
    queryKey: workspaceKeys.pricing(owner),
    queryFn,
    enabled: signedIn,
    staleTime: 5 * 60_000,
  }).data
}

/**
 * The data source of a tool call in the reader's language (lib/data/sources.ts): `dataforseo.dfs_serp`
 * or `serp_top` (its ask_tool) → "Google 搜索结果"; one the page does not know → "数据查询".
 */
export function useToolName() {
  const t = useT()
  const prices = usePricing()
  return useCallback(
    (tool: string) => t.tools[sourceKey(tool, (name) => prices?.tools.find((entry) => entry.name === name)?.ask_tool)],
    [prices, t],
  )
}

function StepIcon({ status }: { status: RunStep["status"] }) {
  return (
    <span
      className={cn(
        "mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold",
        status === "done" ? "bg-success text-white" : status === "running" ? "bg-primary-soft text-primary" : "bg-paper-3 text-muted-foreground",
      )}
    >
      {status === "done" ? (
        <Check className="h-3 w-3" />
      ) : status === "stopped" ? (
        <Square className="h-2.5 w-2.5 fill-current" />
      ) : status === "running" ? (
        <Loader2 className="h-3 w-3 animate-spin" />
      ) : (
        // Skipped at the research budget, or brought no data: neither is the reader's problem (#190).
        <Minus className="h-3 w-3" />
      )}
    </span>
  )
}

/**
 * Each tool call as the backend reported it: the data source, what it looked up, and its points.
 * With flat prices (GET /pricing `flat`) a call is not charged on its own, so no points are shown.
 * A step that brought nothing is said plainly, never as a failure (backend #190).
 */
export function StepList({ steps, flat = false }: { steps: RunStep[]; flat?: boolean }) {
  const t = useT()
  const toolName = useToolName()
  const calls = new Map<string, number>()
  return (
    <ol className="space-y-2.5">
      {steps.map((step, index) => {
        const label = toolName(step.tool)
        const n = (calls.get(label) ?? 0) + 1
        calls.set(label, n)
        // A web search that did not run says why (task #46): the run's limit, or the search unavailable.
        const failed = isWebSearch(step.tool) ? t.ask.searchRefused[step.refused ?? "other"] : t.ask.stepFailed
        const status = step.status === "error" ? failed : step.status === "skipped" ? t.ask.stepSkipped : step.status === "stopped" ? t.ask.stepStopped : ""
        return (
          <li key={`${step.id}-${index}`} className="flex items-start gap-3 text-sm">
            <StepIcon status={step.status} />
            <span className="min-w-0 flex-1">
              <span className="block text-body">{label}</span>
              <span className="mt-0.5 block truncate text-xs text-faint">{[step.detail, t.ask.callNumber(n)].filter(Boolean).join(" · ")}</span>
              {/* A web search's result pages (task #46 A), when the backend names them. */}
              {step.pages && step.pages.length > 0 && (
                <span className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 text-xs">
                  {step.pages.map((url) => (
                    <a key={url} href={url} target="_blank" rel="noreferrer noopener" className="max-w-[14rem] truncate text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">
                      {pageName(url)}
                    </a>
                  ))}
                </span>
              )}
            </span>
            <span className={cn("shrink-0 text-xs tabular-nums", step.credits > 0 && !status ? "font-medium text-foreground" : "text-muted-foreground")}>
              {status || (flat ? "" : step.credits > 0 ? `+${step.credits}` : step.status === "done" ? t.ask.stepFree : "")}
            </span>
          </li>
        )
      })}
    </ol>
  )
}

/** A result page as a reader would say it: the site and the path, without the scheme and `www.`. */
function pageName(url: string): string {
  try {
    const page = new URL(url)
    const path = page.pathname === "/" ? "" : page.pathname.replace(/\/+$/, "")
    return `${page.hostname.replace(/^www\./, "")}${path}`
  } catch {
    return url
  }
}

/** The step a running run is on: the latest one still going, if any. */
export const currentStep = (steps: RunStep[]) => [...steps].reverse().find((step) => step.status === "running")

/**
 * A run's lookups, folded to one line by default (#190): while it runs, the step it is on; once it
 * ended, how many lookups brought data. Opening it shows every step. A reloaded conversation shows
 * its saved steps the same way. Between lookups the line follows `runPhase` (lib/data/chat.ts): it
 * does not jump to "writing it up" and back between two lookups.
 */
export function RunSteps({ steps, status, flat = false, writing, className }: { steps: RunStep[]; status: RunMessage["status"]; flat?: boolean; writing?: boolean; className?: string }) {
  const t = useT()
  const toolName = useToolName()
  const [open, setOpen] = useState(false)
  const panel = useId()
  const running = status === "running"
  const now = running ? currentStep(steps) : undefined
  // The lull since the last step changed: once it lasts, it is writing up what it found. Codex often
  // sends a reply's text only at the end, so a reply that shows no text yet goes by it too.
  const lull = running && !now && steps.length > 0 && !writing ? `${steps.length}:${steps[steps.length - 1].status}` : null
  const [settled, setSettled] = useState<string | null>(null)
  useEffect(() => {
    if (!lull) return
    const timer = setTimeout(() => setSettled(lull), WRITING_AFTER_MS)
    return () => clearTimeout(timer)
  }, [lull])
  if (steps.length === 0) return null
  const phase = runPhase({ running, looking: Boolean(now), writing: Boolean(writing), lull: lull !== null && settled === lull })
  const between = phase === "answering" ? t.ask.stepsAnswering : phase === "writing" ? t.ask.stepsWriting : t.ask.stepsBetween
  const found = steps.filter((step) => step.status === "done").length
  return (
    <div className={className}>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-controls={panel}
        className="flex w-full cursor-pointer items-center gap-2.5 text-left text-sm text-body hover:text-foreground"
      >
        {running ? (
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" />
        ) : status === "done" ? (
          <Check className="h-4 w-4 shrink-0 text-muted-foreground" />
        ) : (
          // Stopped or not finished: the problem under it says why; no tick here.
          <Minus className="h-4 w-4 shrink-0 text-muted-foreground" />
        )}
        <span className="min-w-0 flex-1 truncate">
          {now ? (
            <>
              {t.ask.stepsNow(toolName(now.tool))}
              {now.detail && <span className="text-faint"> · {now.detail}</span>}
            </>
          ) : running ? (
            between
          ) : found > 0 ? (
            t.ask.stepsSummary(found)
          ) : (
            t.ask.stepsNone
          )}
        </span>
        <span className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
          {open ? t.ask.stepsHide : t.ask.stepsShow(steps.length)}
          <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", open && "rotate-180")} />
        </span>
      </button>
      {/* Announced apart from the button, whose name changes with every step. */}
      {running && (
        <span className="sr-only" aria-live="polite">
          {now ? t.ask.stepsNow(toolName(now.tool)) : between}
        </span>
      )}
      {open && (
        <div id={panel} className="mt-3 border-t border-border pt-3">
          <StepList steps={steps} flat={flat} />
        </div>
      )}
    </div>
  )
}

/**
 * What the reader's points did to the answer: the task's point cap, or an empty balance. The
 * research limit (RESEARCH_STOPPED, formerly ROUND_LIMIT) is not shown (backend #190).
 */
export function RunNotices({ codes, cap }: { codes: string[]; cap: number | null }) {
  const t = useT().ask
  const text = (code: string) => (code === "CREDIT_CAP" ? t.notices.CREDIT_CAP(cap ?? 0) : code === "INSUFFICIENT_CREDITS" ? t.notices.INSUFFICIENT_CREDITS : null)
  const shown = shownNotices(codes).map((code) => [code, text(code)] as const).filter(([, line]) => line)
  if (shown.length === 0) return null
  return (
    <ul className="space-y-1.5">
      {shown.map(([code, line], index) => (
        <li key={`${code}-${index}`} className="flex gap-2 rounded-lg bg-warning-soft px-3 py-2 text-xs leading-relaxed text-foreground">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" />
          {line}
        </li>
      ))}
    </ul>
  )
}

/**
 * A reply or a report waiting for a slot (backend #156), where its progress will show once it starts:
 * roughly how many are ahead (the place is a guess), and that waiting costs nothing and can be stopped.
 * Without a place it is just getting started.
 */
export function RunWaiting({ position }: { position?: number }) {
  const t = useT().ask
  // Nothing comes for a while when the AI analyst is slow to answer: say it is still waiting, not stuck.
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    if (position) return
    const timer = setTimeout(() => setSlow(true), 30_000)
    return () => clearTimeout(timer)
  }, [position])
  if (!position) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin text-primary" />
        {slow ? t.preparingSlow : t.preparing}
      </p>
    )
  }
  return (
    <div role="status" className="space-y-1">
      <p className="flex items-center gap-2 text-sm font-medium text-foreground">
        <Hourglass className="h-4 w-4 shrink-0 text-primary" />
        {t.queued(position)}
      </p>
      <p className="pl-6 text-xs leading-relaxed text-muted-foreground">{t.queuedNote}</p>
    </div>
  )
}

export function StopButton({ onStop, disabled }: { onStop: () => void; disabled?: boolean }) {
  const t = useT().ask
  return (
    <button
      type="button"
      onClick={onStop}
      disabled={disabled}
      className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-subtle hover:text-foreground disabled:opacity-50 cursor-pointer"
    >
      <Square className="h-3 w-3 fill-current" />
      {t.stop}
    </button>
  )
}

/**
 * A report while it runs: the calls the backend made so far and the points they spent. With a flat
 * `price` nothing is spent until it is delivered: the card says so instead of counting up to a cap.
 */
/**
 * A report being written: its lookups as they happen (while this page follows its run) or where it
 * waits. `onStop`: the backend lets it be stopped now (`stop` of its actions); without it no Stop.
 */
export function RunCard({ message, title, cap, price, onStop, stopping = false }: { message: Extract<RunMessage, { role: "report" }>; title: string; cap: number | null; price?: number; onStop?: () => void; stopping?: boolean }) {
  const t = useT().ask
  const flat = price !== undefined
  return (
    <div className={cn(cardStyles, "p-5")}>
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 text-sm font-semibold text-foreground">
          {title} · <span className="break-words text-primary">{message.subject}</span>
        </p>
        {onStop && <StopButton onStop={onStop} disabled={stopping} />}
      </div>
      <div className="mt-4 space-y-3">
        {message.steps.length > 0 ? <RunSteps steps={message.steps} status={message.status} flat={flat} /> : <RunWaiting position={message.queuePosition} />}
        <RunNotices codes={message.notices} cap={cap} />
      </div>
      <p className="mt-4 border-t border-border pt-3 text-right text-xs font-medium tabular-nums text-foreground">
        {flat ? (
          t.chargedOnDelivery(price)
        ) : (
          <>
            {t.spentSoFar(message.points)}
            {cap !== null && <span className="font-normal text-muted-foreground"> · {t.cap(cap)}</span>}
          </>
        )}
      </p>
    </div>
  )
}
