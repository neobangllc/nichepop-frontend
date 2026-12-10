"use client"

import { useState, type ReactNode } from "react"
import { AtSign, Check, CheckCheck, Cloud, Copy, ExternalLink, EyeOff, Globe, Linkedin, MessagesSquare, Newspaper, Rocket, Star, Undo2, type LucideIcon } from "lucide-react"
import { useLocale, useT } from "@/components/i18n/locale-provider"
import { useNow } from "@/hooks/use-now"
import type { ItemState, LeadItem, ReportItemBase } from "@/lib/api/daily-reports"
import { cn } from "@/lib/utils"
import { relativeTime } from "@/lib/utils/relative-time"

const PLATFORM_ICONS: Record<string, LucideIcon> = { x: AtSign, reddit: MessagesSquare, linkedin: Linkedin, hn: Newspaper, bluesky: Cloud, producthunt: Rocket }

export const TAG_STYLES = {
  good: "bg-success-soft text-success",
  bad: "bg-danger-soft text-destructive",
  info: "bg-primary-soft text-primary",
  plain: "bg-muted text-muted-foreground",
}

export function Tag({ tone = "plain", children }: { tone?: keyof typeof TAG_STYLES; children: ReactNode }) {
  return <span className={cn("rounded-md px-1.5 py-0.5 text-[11px] font-semibold", TAG_STYLES[tone])}>{children}</span>
}

export function PlatformTag({ platform }: { platform: string }) {
  const t = useT().dailyReports
  // The API may add platforms before this page knows them: show those with a globe.
  const Icon = PLATFORM_ICONS[platform] ?? Globe
  return (
    <span className="inline-flex items-center gap-1 rounded-md bg-paper-3 px-1.5 py-0.5 text-[11px] font-semibold text-foreground">
      <Icon className="h-3 w-3" aria-hidden />
      {t.platforms[platform] ?? platform}
    </span>
  )
}

function Stars({ rating }: { rating: number }) {
  const t = useT().dailyReports
  const full = Math.max(0, Math.min(5, Math.round(rating)))
  return (
    <span className="inline-flex items-center gap-0.5" role="img" aria-label={t.stars(rating)} title={t.stars(rating)}>
      {Array.from({ length: 5 }, (_, i) => (
        <Star key={i} className={cn("h-3.5 w-3.5", i < full ? "fill-warning text-warning" : "text-border")} aria-hidden />
      ))}
    </span>
  )
}

function CopyButton({ text }: { text: string }) {
  const t = useT().dailyReports.item
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // The clipboard can be blocked; the draft stays on screen to copy by hand.
    }
  }
  return (
    <button
      type="button"
      onClick={copy}
      className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md border border-border bg-card px-2 text-xs font-medium text-foreground hover:bg-subtle"
    >
      {copied ? <Check className="h-3 w-3 text-success" /> : <Copy className="h-3 w-3" />}
      {copied ? t.copied : t.copy}
    </button>
  )
}

type ItemProps = {
  item: ReportItemBase
  /** Labels after the platform, e.g. sentiment or the competitor. */
  tags?: ReactNode
  /** Extra lines under the summary, e.g. how to use a trend. */
  children?: ReactNode
  /** Buttons at the bottom, e.g. ignore and handled. */
  actions?: ReactNode
  state?: ItemState | ""
}

/** One post of a report: where it is from, the summary in the report's language, the original and a link to it. */
export function ReportItem({ item, tags, children, actions, state = "" }: ItemProps) {
  const t = useT().dailyReports
  const locale = useLocale()
  const now = useNow()
  const [open, setOpen] = useState(false)
  const published = item.published_at ? Date.parse(item.published_at) : NaN
  const excerptLong = (item.excerpt ?? "").length > 160

  return (
    <li className={cn("px-4 py-4 transition-opacity sm:px-5", state === "handled" && "opacity-60")}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs text-muted-foreground">
        <PlatformTag platform={item.platform} />
        {tags}
        {typeof item.rating === "number" && <Stars rating={item.rating} />}
        {state === "handled" && (
          <Tag tone="good">
            <CheckCheck className="-mt-px mr-0.5 inline h-3 w-3" aria-hidden />
            {t.item.isHandled}
          </Tag>
        )}
        <span className="ml-auto truncate">
          {item.author && <span className="font-medium text-foreground">{item.author}</span>}
          {item.author && now > 0 && !Number.isNaN(published) && " · "}
          {now > 0 && !Number.isNaN(published) && relativeTime(published, now, locale)}
        </span>
      </div>
      {item.title && <p className="mt-2 text-sm font-semibold text-foreground">{item.title}</p>}
      <p className="mt-2 text-sm leading-relaxed text-foreground">{item.summary || item.excerpt}</p>
      {item.summary && item.excerpt && (
        <p className={cn("mt-1.5 text-sm leading-relaxed text-muted-foreground", !open && excerptLong && "line-clamp-2")}>“{item.excerpt}”</p>
      )}
      {children}
      <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
        {item.url && (
          <a href={item.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-primary hover:text-primary-hover">
            <ExternalLink className="h-3.5 w-3.5" />
            {t.item.open}
          </a>
        )}
        {item.summary && excerptLong && (
          <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="cursor-pointer font-medium text-muted-foreground hover:text-foreground">
            {open ? t.item.showLess : t.item.showMore}
          </button>
        )}
        {actions && <span className="ml-auto flex flex-wrap items-center gap-2">{actions}</span>}
      </div>
    </li>
  )
}

const markButton = "inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-border bg-card px-2 text-xs font-medium text-foreground hover:bg-subtle disabled:cursor-default disabled:opacity-50"

/** A post worth replying to: why, the reply draft to copy, and ignore / handled. Without `onMark` (the example report) the buttons are not shown. */
export function LeadCard({ item, state, onMark }: { item: LeadItem; state: ItemState | ""; onMark?: (state: ItemState | "") => void }) {
  const t = useT().dailyReports.item
  const actions = onMark ? (
    state === "handled" ? (
      <button type="button" onClick={() => onMark("")} className={markButton}>
        <Undo2 className="h-3 w-3" />
        {t.undo}
      </button>
    ) : (
      <>
        <button type="button" onClick={() => onMark("ignored")} className={markButton}>
          <EyeOff className="h-3 w-3" />
          {t.ignore}
        </button>
        <button type="button" onClick={() => onMark("handled")} className={markButton}>
          <CheckCheck className="h-3 w-3" />
          {t.handled}
        </button>
      </>
    )
  ) : null

  return (
    <ReportItem item={item} state={state} actions={actions}>
      {item.reason && (
        <p className="mt-2 text-sm leading-relaxed text-body">
          <span className="mr-1.5 font-semibold text-foreground">{t.why}</span>
          {item.reason}
        </p>
      )}
      {item.reply_draft && (
        <div className="mt-2.5 rounded-lg border border-border bg-subtle p-3">
          <div className="mb-1.5 flex items-center justify-between gap-3">
            <p className="text-xs font-semibold text-foreground">
              {t.replyDraft} <span className="font-normal text-muted-foreground">· {t.replyDraftNote}</span>
            </p>
            <CopyButton text={item.reply_draft} />
          </div>
          <p className="whitespace-pre-wrap text-sm leading-relaxed text-body">{item.reply_draft}</p>
        </div>
      )}
    </ReportItem>
  )
}
