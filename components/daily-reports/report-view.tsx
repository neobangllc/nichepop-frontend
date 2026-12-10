"use client"

import { Fragment, useState, type ReactNode } from "react"
import { ChevronDown, ExternalLink, Undo2 } from "lucide-react"
import { useT } from "@/components/i18n/locale-provider"
import { cardStyles } from "@/components/radar/ui"
import { useItemStates } from "@/hooks/use-daily-reports"
import { SECTION_KEYS, type DailyReport, type ItemState, type ReportItemBase, type SectionKey } from "@/lib/api/daily-reports"
import { cn } from "@/lib/utils"
import { LeadCard, ReportItem, Tag } from "./report-item"

const SENTIMENT_TONES = { positive: "good", negative: "bad", question: "info" } as const

function sectionCount(report: DailyReport, key: SectionKey) {
  return report.counts?.[key] ?? report.content[key]?.items?.length ?? 0
}

function SectionCard({ id, title, summary, children }: { id: string; title: string; summary?: string; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-28 lg:scroll-mt-16">
      <h2 className="mb-2 text-base font-semibold text-foreground">{title}</h2>
      {summary && <p className="mb-3 text-sm leading-relaxed text-body">{summary}</p>}
      {children}
    </section>
  )
}

/**
 * The items of a section: marked-ignored ones fold away at the bottom (they stay in this
 * report and never come back in later ones), the others in the order of the report.
 */
function ItemList<T extends ReportItemBase>({ items, stateOf, render, onUndo }: {
  items: T[]
  stateOf: (item: T) => ItemState | ""
  render: (item: T, state: ItemState | "") => ReactNode
  onUndo?: (item: T) => void
}) {
  const t = useT().dailyReports.item
  const [showIgnored, setShowIgnored] = useState(false)
  const shown = items.filter((item) => stateOf(item) !== "ignored")
  const ignored = items.filter((item) => stateOf(item) === "ignored")

  return (
    <div className={cardStyles}>
      {shown.length > 0 && <ul className="divide-y divide-border">{shown.map((item) => <Fragment key={item.id}>{render(item, stateOf(item))}</Fragment>)}</ul>}
      {ignored.length > 0 && (
        <div className={cn(shown.length > 0 && "border-t border-border")}>
          <button
            type="button"
            onClick={() => setShowIgnored((v) => !v)}
            aria-expanded={showIgnored}
            className="flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-2.5 text-left text-xs font-medium text-muted-foreground hover:text-foreground sm:px-5"
          >
            <span>
              {t.ignoredCount(ignored.length)} <span className="font-normal">· {t.ignoredHint}</span>
            </span>
            <ChevronDown className={cn("h-4 w-4 shrink-0 transition-transform", showIgnored && "rotate-180")} />
          </button>
          {showIgnored && (
            <ul className="divide-y divide-border border-t border-border opacity-60">
              {ignored.map((item) => (
                  <ReportItem
                    key={item.id}
                    item={item}
                    actions={
                      onUndo && (
                        <button type="button" onClick={() => onUndo(item)} className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-border bg-card px-2 text-xs font-medium text-foreground hover:bg-subtle">
                          <Undo2 className="h-3 w-3" />
                          {t.undo}
                        </button>
                      )
                    }
                  />
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

/**
 * A report's sections in order, with a table of contents: only those with something in them. `interactive` is false for the
 * example report: no marks are saved for it.
 */
export function ReportView({ report, interactive = true }: { report: DailyReport; interactive?: boolean }) {
  const t = useT().dailyReports
  const marks = useItemStates(interactive ? report : null)
  const c = report.content
  const stateOf = (item: { id: string; state?: ItemState }) => (interactive ? marks.stateOf(item) : item.state ?? "")
  const undo = interactive ? (item: { id: string; state?: ItemState }) => void marks.mark(item, "") : undefined

  // A section with nothing in it is left out, as on the Feishu card and in the email (backend #191);
  // a run with nothing at all says so in one line.
  // A run may leave an empty section out of its content altogether.
  const shown = SECTION_KEYS.filter((key) => (c?.[key]?.items?.length ?? 0) > 0)
  if (shown.length === 0) {
    return <p className={cn(cardStyles, "px-5 py-8 text-center text-sm leading-relaxed text-muted-foreground")}>{t.runEmpty}</p>
  }

  return (
    <div className="space-y-8">
      <nav aria-label={t.contents} className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
        {shown.map((key) => {
          const count = sectionCount(report, key)
          return (
            <a
              key={key}
              href={`#section-${key}`}
              className={cn(
                "inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium ring-1 ring-rule transition-colors hover:bg-paper-3",
                count === 0 ? "text-muted-foreground" : "bg-raised text-foreground",
              )}
            >
              {t.sections[key]}
              <span className="tabular-nums text-muted-foreground">{count}</span>
            </a>
          )
        })}
      </nav>

      {marks.error != null && (
        <p role="alert" className="rounded-lg bg-danger-soft px-4 py-2.5 text-sm text-destructive">
          {t.item.markFailed}
        </p>
      )}

      {shown.includes("sentiment") && (
        <SectionCard id="section-sentiment" title={t.sections.sentiment} summary={c.sentiment.summary}>
          <ItemList
            items={c.sentiment.items}
            stateOf={stateOf}
            onUndo={undo}
            render={(item, state) => (
              <ReportItem item={item} state={state} tags={t.sentiment[item.sentiment] && <Tag tone={SENTIMENT_TONES[item.sentiment] ?? "plain"}>{t.sentiment[item.sentiment]}</Tag>} />
            )}
          />
        </SectionCard>
      )}

      {shown.includes("competitors") && (
        <SectionCard id="section-competitors" title={t.sections.competitors} summary={c.competitors.summary}>
          <ItemList
            items={c.competitors.items}
            stateOf={stateOf}
            onUndo={undo}
            render={(item, state) => (
              <ReportItem
                item={item}
                state={state}
                tags={
                  <>
                    {item.competitor && <Tag tone="info">{item.competitor}</Tag>}
                    {t.competitorKinds[item.kind] && <Tag>{t.competitorKinds[item.kind]}</Tag>}
                  </>
                }
              />
            )}
          />
        </SectionCard>
      )}

      {shown.includes("launches") && (
        <SectionCard id="section-launches" title={t.sections.launches} summary={c.launches.summary}>
          <ItemList
            items={c.launches.items}
            stateOf={stateOf}
            onUndo={undo}
            render={(item, state) => (
              <ReportItem
                item={item}
                state={state}
                tags={
                  <>
                    {item.name && <Tag tone="info">{item.name}</Tag>}
                    {t.launchKinds[item.kind] && <Tag>{t.launchKinds[item.kind]}</Tag>}
                  </>
                }
              />
            )}
          />
        </SectionCard>
      )}

      {shown.includes("trends") && (
        <SectionCard id="section-trends" title={t.sections.trends} summary={c.trends.summary}>
          <ItemList
            items={c.trends.items}
            stateOf={stateOf}
            onUndo={undo}
            render={(item, state) => (
              <ReportItem item={item} state={state} tags={item.topic && <Tag tone="info">{item.topic}</Tag>}>
                {item.angle && (
                  <p className="mt-2 rounded-lg bg-primary-soft px-3 py-2 text-sm leading-relaxed text-body">
                    <span className="mr-1.5 font-semibold text-primary">{t.item.angle}</span>
                    {item.angle}
                  </p>
                )}
              </ReportItem>
            )}
          />
        </SectionCard>
      )}

      {shown.includes("leads") && (
        <SectionCard id="section-leads" title={t.sections.leads} summary={c.leads.summary}>
          <ItemList
            items={c.leads.items}
            stateOf={stateOf}
            onUndo={undo}
            render={(item, state) => <LeadCard item={item} state={state} onMark={interactive ? (next) => void marks.mark(item, next) : undefined} />}
          />
        </SectionCard>
      )}

      {shown.includes("actions") && (
        <SectionCard id="section-actions" title={t.sections.actions} summary={c.actions.summary}>
          <ol className={cn(cardStyles, "divide-y divide-border")}>
            {c.actions.items.map((action, index) => (
              <li key={index} className="flex gap-3 px-4 py-4 sm:px-5">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-pear text-xs font-semibold text-ink">{index + 1}</span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-foreground">{action.title}</p>
                  {action.detail && <p className="mt-1 text-sm leading-relaxed text-body">{action.detail}</p>}
                  {action.urls && action.urls.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
                      {action.urls.map((url, i) => (
                        <a key={`${url}-${i}`} href={url} target="_blank" rel="noopener noreferrer" className="inline-flex min-w-0 items-center gap-1 font-medium text-primary hover:text-primary-hover">
                          <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">{hostOf(url)}</span>
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </SectionCard>
      )}
    </div>
  )
}

function hostOf(url: string): string {
  try {
    const u = new URL(url)
    return `${u.hostname.replace(/^www\./, "")}${u.pathname.length > 1 ? u.pathname.slice(0, 32) : ""}`
  } catch {
    return url
  }
}
