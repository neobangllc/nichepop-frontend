"use client"

import { useState } from "react"
import Link from "next/link"
import {
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  FileText,
  Globe,
  Link2,
  Loader2,
  MessageSquare,
  SkipForward,
  Sparkles,
  X,
} from "lucide-react"
import { toast } from "sonner"
import { useLocale, useT } from "@/components/i18n/locale-provider"
import { buttonStyles, cardStyles, inputStyles } from "@/components/radar/ui"
import { buildAskAiPromptForTask, type GrowthProfile, type GrowthTask } from "@/lib/api/growth"
import { cn } from "@/lib/utils"

const PLATFORM_LABELS: Record<string, string> = {
  reddit: "Reddit",
  x: "X",
  twitter: "X",
  hn: "Hacker News",
  linkedin: "LinkedIn",
  bluesky: "Bluesky",
  producthunt: "Product Hunt",
  indiehackers: "Indie Hackers",
}

interface GrowthTaskCardProps {
  task: GrowthTask
  profile: GrowthProfile | null
  expanded: boolean
  onToggleExpand: () => void
  /** Whether the user opened the outbound link and just returned to this tab. */
  showReturnCheckIn?: boolean
  onDismissReturnCheckIn?: () => void
  onOutboundOpen?: (taskId: string) => void
  onComplete: (taskId: string, resultUrl?: string) => Promise<void>
  onSkip: (taskId: string) => Promise<void>
  busyAction?: "complete" | "skip" | null
}

export function GrowthTaskCard({
  task,
  profile,
  expanded,
  onToggleExpand,
  showReturnCheckIn = false,
  onDismissReturnCheckIn,
  onOutboundOpen,
  onComplete,
  onSkip,
  busyAction = null,
}: GrowthTaskCardProps) {
  const locale = useLocale()
  const dict = useT()
  const t = dict.growth
  const tt = t.task
  const [showUrlForm, setShowUrlForm] = useState(false)
  const [resultUrl, setResultUrl] = useState("")

  const isSocial = task.type === "social_reply" || task.type === "brand_mention"
  const isSeo = task.type === "seo_page"
  const isBacklink = task.type === "backlink_promo"

  const platformKey = task.payload.platform.toLowerCase()
  const platformLabel = PLATFORM_LABELS[platformKey] || task.payload.platform
  const intentLabel = task.payload.intent_tag
    ? (t.intentTags[task.payload.intent_tag] ?? task.payload.intent_tag)
    : ""
  const askHref = `/ask?${new URLSearchParams({ q: buildAskAiPromptForTask(task, profile, locale) }).toString()}`
  const socialUrl = task.payload.source_url
  const submissionUrl = task.payload.submission_url || task.payload.source_url

  const handleCopyAndOpen = async (textToCopy: string, urlToOpen: string, successToast: string) => {
    if (textToCopy) {
      try {
        await navigator.clipboard.writeText(textToCopy)
        toast.success(successToast)
      } catch {
        toast.error(tt.copyFailedToast)
      }
    }
    onOutboundOpen?.(task.id)
    if (urlToOpen) {
      window.open(urlToOpen, "_blank", "noopener,noreferrer")
    }
  }

  const submitComplete = async (withUrl?: string) => {
    await onComplete(task.id, withUrl?.trim() || undefined)
    setShowUrlForm(false)
    setResultUrl("")
  }

  const TypeIcon = isSocial ? MessageSquare : isSeo ? FileText : Link2

  return (
    <article
      className={cn(
        cardStyles,
        "overflow-hidden transition-all",
        expanded ? "border-rule-strong ring-1 ring-rule/60" : "hover:border-primary/40",
      )}
    >
      {/* Collapsed / Header row */}
      <button
        type="button"
        onClick={onToggleExpand}
        aria-expanded={expanded}
        className="flex w-full cursor-pointer items-start gap-3 px-4 py-4 text-left sm:px-5"
      >
        <span
          className={cn(
            "mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full",
            isSocial
              ? "bg-pear-soft text-ink ring-1 ring-pear-deep/40"
              : isSeo
                ? "bg-sky-soft text-sky-ink"
                : "bg-lavender-soft text-lavender-ink",
          )}
        >
          <TypeIcon className="h-4 w-4" />
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="rounded-full bg-paper-2 px-2 py-0.5 text-[11px] font-semibold text-body ring-1 ring-rule">
              {t.taskTypes[task.type] ?? task.type}
            </span>
            {isSocial && platformLabel && (
              <span className="rounded-full bg-raised px-2 py-0.5 text-[11px] font-medium text-foreground ring-1 ring-rule">
                {platformLabel}
              </span>
            )}
            {isSocial && intentLabel && (
              <span className="rounded-full bg-coral-soft px-2 py-0.5 text-[11px] font-semibold text-coral-ink">
                {intentLabel}
              </span>
            )}
            {isSeo && task.payload.search_volume > 0 && (
              <span className="rounded-full bg-sky-soft px-2 py-0.5 font-mono text-[11px] font-medium text-sky-ink tabular-nums">
                {tt.volume(task.payload.search_volume)}
              </span>
            )}
            {isSeo && task.payload.difficulty > 0 && (
              <span className="rounded-full bg-mint-soft px-2 py-0.5 font-mono text-[11px] font-semibold text-success tabular-nums">
                {tt.kd(task.payload.difficulty)}
              </span>
            )}
            {isBacklink && task.payload.channel_name && (
              <span className="rounded-full bg-lavender-soft px-2 py-0.5 text-[11px] font-medium text-lavender-ink">
                {task.payload.channel_name}
              </span>
            )}
          </div>
          <h3 className="mt-1.5 text-sm font-semibold leading-snug text-foreground sm:text-base">
            {task.title}
          </h3>
        </div>

        <span
          aria-label={expanded ? tt.collapse : tt.expand}
          className="mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-paper-2 hover:text-foreground"
        >
          {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
        </span>
      </button>

      {/* Soft tab-return check-in prompt */}
      {showReturnCheckIn && (
        <div
          role="status"
          className="mx-4 mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-mint/70 bg-mint-soft px-3.5 py-2.5 text-sm text-foreground sm:mx-5"
        >
          <span className="flex items-center gap-2 font-medium text-success">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            {isBacklink ? tt.returnCheckInPromoPrompt : tt.returnCheckInPrompt}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void submitComplete()}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-success px-3 text-xs font-semibold text-raised transition-opacity hover:opacity-90 disabled:opacity-60"
            >
              {busyAction === "complete" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
              {tt.returnCheckInConfirm}
            </button>
            {onDismissReturnCheckIn && (
              <button
                type="button"
                onClick={onDismissReturnCheckIn}
                aria-label={tt.dismiss}
                className="cursor-pointer rounded-full p-1 text-muted-foreground hover:bg-raised hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Expanded body */}
      {expanded && (
        <div className="space-y-4 border-t border-rule px-4 pb-5 pt-4 sm:px-5">
          {/* Social Acquisition Card */}
          {isSocial && (
            <>
              {(task.payload.source_summary || task.why) && (
                <div className="rounded-xl bg-paper-2 p-3.5 text-sm">
                  {task.payload.source_summary && (
                    <>
                      <p className="text-xs font-medium text-muted-foreground">{tt.originalPost}</p>
                      <p className="mt-1.5 leading-relaxed text-body">{task.payload.source_summary}</p>
                    </>
                  )}
                  {task.why && (
                    <p className={cn("flex items-start gap-1.5 text-xs text-sky-ink", task.payload.source_summary && "mt-2")}>
                      <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>
                        <strong className="font-semibold">{tt.whyReply}:</strong> {task.why}
                      </span>
                    </p>
                  )}
                </div>
              )}

              {task.payload.pain_quotes.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-xs font-semibold text-muted-foreground">{tt.painQuotes}</p>
                  <ul className="space-y-1.5">
                    {task.payload.pain_quotes.map((quote, idx) => (
                      <li key={`sq-${idx}`} className="rounded-lg border border-rule bg-raised px-3 py-2 text-xs leading-relaxed text-body">
                        {quote}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {task.payload.reply_draft && (
                <div className="rounded-xl border border-rule bg-raised p-3.5">
                  <p className="text-xs font-semibold text-muted-foreground">{tt.replyDraft}</p>
                  <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-foreground">
                    {task.payload.reply_draft}
                  </p>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() =>
                    void handleCopyAndOpen(task.payload.reply_draft, socialUrl, tt.copiedToast)
                  }
                  className={cn(buttonStyles.primary, "h-10 px-4")}
                >
                  <Copy className="h-4 w-4" />
                  {tt.copyAndOpen}
                  {socialUrl && <ExternalLink className="h-3.5 w-3.5" />}
                </button>

                <Link href={askHref} className={cn(buttonStyles.secondary, "h-10")}>
                  <Bot className="h-4 w-4 text-sky-ink" />
                  {tt.rewriteWithAi}
                </Link>

                <div className="ml-auto flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void submitComplete()}
                    className={cn(buttonStyles.secondary, "h-9 text-success")}
                  >
                    {busyAction === "complete" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                    {tt.markDone}
                  </button>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void onSkip(task.id)}
                    className={cn(buttonStyles.ghost, "h-9 text-muted-foreground")}
                  >
                    {busyAction === "skip" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <SkipForward className="h-3.5 w-3.5" />}
                    {busyAction === "skip" ? tt.skipping : tt.skip}
                  </button>
                </div>
              </div>
            </>
          )}

          {/* SEO Long-Tail Page Card */}
          {isSeo && (
            <>
              <div className="grid gap-3 rounded-xl bg-paper-2 p-3.5 text-sm sm:grid-cols-2">
                {task.payload.keyword && (
                  <div>
                    <p className="text-xs font-medium text-muted-foreground">{tt.targetKeyword}</p>
                    <p className="mt-1 font-mono text-sm font-semibold text-foreground">{task.payload.keyword}</p>
                  </div>
                )}
                {task.payload.page_type && (
                  <div>
                    <p className="text-xs font-medium text-muted-foreground">{tt.pageType}</p>
                    <p className="mt-1 font-medium text-foreground">{task.payload.page_type}</p>
                  </div>
                )}
                {task.payload.suggested_title && (
                  <div className="sm:col-span-2">
                    <p className="text-xs font-medium text-muted-foreground">{tt.suggestedTitle}</p>
                    <p className="mt-0.5 font-medium text-foreground">{task.payload.suggested_title}</p>
                  </div>
                )}
                {task.why && (
                  <div className="sm:col-span-2">
                    <p className="flex items-start gap-1.5 text-xs text-sky-ink">
                      <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>{task.why}</span>
                    </p>
                  </div>
                )}
              </div>

              {task.payload.pain_quotes.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-semibold text-muted-foreground">{tt.painQuotes}</p>
                  <ul className="space-y-1.5">
                    {task.payload.pain_quotes.map((quote, idx) => (
                      <li key={`quote-${idx}`} className="rounded-lg border border-rule bg-raised px-3 py-2 text-xs leading-relaxed text-body">
                        {quote}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {showUrlForm && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    void submitComplete(resultUrl)
                  }}
                  className="flex flex-col gap-2 rounded-xl border border-rule bg-paper-2 p-3 sm:flex-row sm:items-center"
                >
                  <div className="relative flex-1">
                    <Globe className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                    <input
                      type="text"
                      value={resultUrl}
                      onChange={(e) => setResultUrl(e.target.value)}
                      placeholder={tt.resultUrlPlaceholder}
                      aria-label={tt.resultUrlLabel}
                      className={cn(inputStyles, "h-9 pl-8 text-xs")}
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <button type="submit" disabled={busyAction !== null} className={cn(buttonStyles.primary, "h-9 px-3.5 text-xs")}>
                      {busyAction === "complete" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                      {tt.confirmDone}
                    </button>
                    <button type="button" onClick={() => setShowUrlForm(false)} className={cn(buttonStyles.ghost, "h-9 px-2.5 text-xs")}>
                      {tt.cancel}
                    </button>
                  </div>
                </form>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Link href={askHref} className={cn(buttonStyles.primary, "h-10 px-4")}>
                  <Bot className="h-4 w-4" />
                  {tt.aiOutline}
                </Link>
                <div className="ml-auto flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => setShowUrlForm((open) => !open)}
                    className={cn(buttonStyles.secondary, "h-9 text-success")}
                  >
                    <Check className="h-3.5 w-3.5" />
                    {tt.markDone}
                  </button>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void onSkip(task.id)}
                    className={cn(buttonStyles.ghost, "h-9 text-muted-foreground")}
                  >
                    {busyAction === "skip" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <SkipForward className="h-3.5 w-3.5" />}
                    {busyAction === "skip" ? tt.skipping : tt.skip}
                  </button>
                </div>
              </div>
            </>
          )}

          {/* Backlink / Promo Card */}
          {isBacklink && (
            <>
              <div className="grid gap-3 rounded-xl bg-paper-2 p-3.5 text-sm sm:grid-cols-2">
                {task.payload.channel_name && (
                  <div>
                    <p className="text-xs font-medium text-muted-foreground">{tt.channel}</p>
                    <p className="mt-1 font-semibold text-foreground">{task.payload.channel_name}</p>
                  </div>
                )}
                {task.payload.expected_benefit && (
                  <div>
                    <p className="text-xs font-medium text-muted-foreground">{tt.expectedBenefit}</p>
                    <p className="mt-1 text-body">{task.payload.expected_benefit}</p>
                  </div>
                )}
                {task.why && (
                  <div className="sm:col-span-2">
                    <p className="flex items-start gap-1.5 text-xs text-sky-ink">
                      <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>{task.why}</span>
                    </p>
                  </div>
                )}
              </div>

              {task.payload.promo_copy && (
                <div className="rounded-xl border border-rule bg-raised p-3.5">
                  <p className="text-xs font-semibold text-muted-foreground">{tt.pitchCopy}</p>
                  <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-foreground">
                    {task.payload.promo_copy}
                  </p>
                </div>
              )}

              {showUrlForm && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    void submitComplete(resultUrl)
                  }}
                  className="flex flex-col gap-2 rounded-xl border border-rule bg-paper-2 p-3 sm:flex-row sm:items-center"
                >
                  <div className="relative flex-1">
                    <Globe className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                    <input
                      type="text"
                      value={resultUrl}
                      onChange={(e) => setResultUrl(e.target.value)}
                      placeholder={tt.resultUrlPlaceholder}
                      aria-label={tt.resultUrlLabel}
                      className={cn(inputStyles, "h-9 pl-8 text-xs")}
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <button type="submit" disabled={busyAction !== null} className={cn(buttonStyles.primary, "h-9 px-3.5 text-xs")}>
                      {busyAction === "complete" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                      {tt.confirmDone}
                    </button>
                    <button type="button" onClick={() => setShowUrlForm(false)} className={cn(buttonStyles.ghost, "h-9 px-2.5 text-xs")}>
                      {tt.cancel}
                    </button>
                  </div>
                </form>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() =>
                    void handleCopyAndOpen(task.payload.promo_copy, submissionUrl, tt.pitchCopiedToast)
                  }
                  className={cn(buttonStyles.primary, "h-10 px-4")}
                >
                  <Copy className="h-4 w-4" />
                  {tt.copyPitchAndSubmit}
                  {submissionUrl && <ExternalLink className="h-3.5 w-3.5" />}
                </button>
                <div className="ml-auto flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => setShowUrlForm((open) => !open)}
                    className={cn(buttonStyles.secondary, "h-9 text-success")}
                  >
                    <Check className="h-3.5 w-3.5" />
                    {tt.markDone}
                  </button>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void onSkip(task.id)}
                    className={cn(buttonStyles.ghost, "h-9 text-muted-foreground")}
                  >
                    {busyAction === "skip" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <SkipForward className="h-3.5 w-3.5" />}
                    {busyAction === "skip" ? tt.skipping : tt.skip}
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </article>
  )
}
