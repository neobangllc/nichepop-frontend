"use client"

import { ChevronRight } from "lucide-react"
import { ApiErrorNotice, useAccountDate } from "@/components/account/ui"
import { useT } from "@/components/i18n/locale-provider"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  formatCostUsd,
  formatTokensCompact,
  formatTokensExact,
  sumTokens,
} from "@/lib/admin-costs-format"
import type {
  AccountCostItem,
  ConversationCostItem,
  CostPageResult,
  MonitorCostItem,
  ReportCostItem,
} from "@/lib/api/admin-costs"

function TablePager({
  page,
  limit,
  total,
  loading,
  onPage,
}: {
  page: number
  limit: number
  total: number
  loading: boolean
  onPage: (next: number) => void
}) {
  const t = useT().account.pager
  const pages = Math.max(1, Math.ceil(total / Math.max(1, limit)))
  if (pages <= 1) return null

  return (
    <nav className="flex items-center justify-between gap-3 border-t border-border px-4 py-3 text-xs text-muted-foreground">
      <span aria-live="polite">{t.label(page, pages)}</span>
      <div className="flex items-center gap-2">
        <Button type="button" variant="secondary" size="sm" disabled={loading || page <= 1} onClick={() => onPage(page - 1)}>
          {t.previous}
        </Button>
        <Button type="button" variant="secondary" size="sm" disabled={loading || page >= pages} onClick={() => onPage(page + 1)}>
          {t.next}
        </Button>
      </div>
    </nav>
  )
}

function TokensCell({
  input,
  cached,
  output,
}: {
  input: number
  cached: number
  output: number
}) {
  const total = sumTokens(input, cached, output)
  const title = `In ${formatTokensExact(input)} / Cached ${formatTokensExact(cached)} / Out ${formatTokensExact(output)}`
  return (
    <div title={title} className="tabular-nums">
      <div className="font-medium text-foreground">{formatTokensCompact(total)}</div>
      <div className="text-[11px] text-muted-foreground">
        {formatTokensCompact(input)} / {formatTokensCompact(cached)} / {formatTokensCompact(output)}
      </div>
    </div>
  )
}

function UnpricedTag({ count }: { count: number }) {
  const t = useT().adminCosts.common
  if (!count) return null
  return (
    <Badge variant="outline" className="ml-1.5 border-amber-500/50 text-[10px] text-amber-700 dark:text-amber-300">
      {t.unpricedCount(count)}
    </Badge>
  )
}

function LoadingRows({ colSpan }: { colSpan: number }) {
  return (
    <>
      {Array.from({ length: 5 }).map((_, index) => (
        <TableRow key={index}>
          <TableCell colSpan={colSpan}>
            <Skeleton className="h-8 w-full" />
          </TableCell>
        </TableRow>
      ))}
    </>
  )
}

function EmptyRow({ colSpan }: { colSpan: number }) {
  const t = useT().adminCosts.common
  return (
    <TableRow>
      <TableCell colSpan={colSpan} className="py-10 text-center text-sm text-muted-foreground">
        {t.empty}
      </TableCell>
    </TableRow>
  )
}

function shortId(id: string) {
  if (!id) return "—"
  return id.length > 14 ? `${id.slice(0, 10)}…${id.slice(-4)}` : id
}

/* ─── Accounts Table ──────────────────────────────────────────────────────── */

export function AccountsCostTable({
  data,
  loading,
  error,
  page,
  onPage,
  onRetry,
  onDrillDown,
}: {
  data?: CostPageResult<AccountCostItem>
  loading: boolean
  error: unknown
  page: number
  onPage: (page: number) => void
  onRetry: () => void
  onDrillDown: (account: AccountCostItem, targetTab: "conversations" | "reports" | "monitors") => void
}) {
  const t = useT().adminCosts
  const formatDate = useAccountDate()
  const items = data?.items ?? []

  if (error) return <ApiErrorNotice error={error} onRetry={onRetry} />

  return (
    <Card className="gap-0 overflow-hidden py-0">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="pl-4">{t.columns.account}</TableHead>
            <TableHead>{t.columns.plan}</TableHead>
            <TableHead>{t.columns.runs}</TableHead>
            <TableHead>{t.columns.tokens}</TableHead>
            <TableHead className="text-right">{t.columns.modelUsd}</TableHead>
            <TableHead className="text-right">{t.columns.dataforseoUsd}</TableHead>
            <TableHead className="text-right">{t.columns.aisaUsd}</TableHead>
            <TableHead className="text-right">{t.columns.apifyUsd}</TableHead>
            <TableHead className="text-right">{t.columns.totalUsd}</TableHead>
            <TableHead>{t.columns.lastActive}</TableHead>
            <TableHead className="pr-4 text-right">{t.columns.actions}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {loading && items.length === 0 ? (
            <LoadingRows colSpan={11} />
          ) : items.length === 0 ? (
            <EmptyRow colSpan={11} />
          ) : (
            items.map((item) => (
              <TableRow key={item.user_id || item.email}>
                <TableCell className="max-w-[220px] pl-4 whitespace-normal">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate font-medium text-foreground">
                      {item.email || item.username || (item.is_guest ? t.common.guest : item.user_id)}
                    </span>
                    {item.is_guest && <Badge variant="secondary">{t.common.guest}</Badge>}
                  </div>
                  <div className="font-mono text-[11px] text-muted-foreground" title={item.user_id}>
                    {shortId(item.user_id)}
                  </div>
                </TableCell>
                <TableCell>
                  <Badge variant="secondary" className="capitalize">
                    {item.plan || (item.is_guest ? t.common.guest : "free")}
                  </Badge>
                </TableCell>
                <TableCell className="tabular-nums">
                  <div className="font-medium text-foreground">
                    {item.runs}
                    <UnpricedTag count={item.unpriced_runs} />
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    {t.accounts.chat} {item.chat_runs} · {t.accounts.report} {item.report_runs} · {t.accounts.monitor} {item.monitor_runs}
                  </div>
                </TableCell>
                <TableCell>
                  <TokensCell
                    input={item.input_tokens}
                    cached={item.cached_input_tokens}
                    output={item.output_tokens}
                  />
                </TableCell>
                <TableCell className="text-right tabular-nums">{formatCostUsd(item.model_usd)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatCostUsd(item.dataforseo_usd)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatCostUsd(item.aisa_usd)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatCostUsd(item.apify_usd)}</TableCell>
                <TableCell className="text-right font-semibold tabular-nums text-foreground">
                  {formatCostUsd(item.total_usd)}
                </TableCell>
                <TableCell className="text-xs tabular-nums text-muted-foreground">
                  {formatDate(item.last_finished_at)}
                </TableCell>
                <TableCell className="pr-4 text-right">
                  <div className="inline-flex items-center gap-1">
                    <Button type="button" variant="ghost" size="sm" onClick={() => onDrillDown(item, "conversations")}>
                      {t.accounts.drillConversations}
                    </Button>
                    <Button type="button" variant="ghost" size="sm" onClick={() => onDrillDown(item, "reports")}>
                      {t.accounts.drillReports}
                    </Button>
                    <Button type="button" variant="ghost" size="sm" onClick={() => onDrillDown(item, "monitors")}>
                      {t.accounts.drillMonitors}
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
      {data && (
        <TablePager page={page} limit={data.limit || 20} total={data.total || 0} loading={loading} onPage={onPage} />
      )}
    </Card>
  )
}

/* ─── Conversations Table ─────────────────────────────────────────────────── */

export function ConversationsCostTable({
  data,
  loading,
  error,
  page,
  onPage,
  onRetry,
  onSelect,
}: {
  data?: CostPageResult<ConversationCostItem>
  loading: boolean
  error: unknown
  page: number
  onPage: (page: number) => void
  onRetry: () => void
  onSelect: (item: ConversationCostItem) => void
}) {
  const t = useT().adminCosts
  const formatDate = useAccountDate()
  const items = data?.items ?? []

  if (error) return <ApiErrorNotice error={error} onRetry={onRetry} />

  return (
    <Card className="gap-0 overflow-hidden py-0">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="pl-4">{t.columns.conversation}</TableHead>
            <TableHead>{t.columns.account}</TableHead>
            <TableHead>{t.columns.source}</TableHead>
            <TableHead className="text-right">{t.columns.runs}</TableHead>
            <TableHead>{t.columns.tokens}</TableHead>
            <TableHead className="text-right">{t.columns.modelUsd}</TableHead>
            <TableHead className="text-right">{t.columns.dataforseoUsd}</TableHead>
            <TableHead className="text-right">{t.columns.aisaUsd}</TableHead>
            <TableHead className="text-right">{t.columns.apifyUsd}</TableHead>
            <TableHead className="text-right">{t.columns.totalUsd}</TableHead>
            <TableHead className="pr-4">{t.columns.lastActive}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {loading && items.length === 0 ? (
            <LoadingRows colSpan={11} />
          ) : items.length === 0 ? (
            <EmptyRow colSpan={11} />
          ) : (
            items.map((item) => (
              <TableRow
                key={item.conversation_id}
                onClick={() => onSelect(item)}
                className="cursor-pointer"
              >
                <TableCell className="max-w-[240px] pl-4 whitespace-normal">
                  <div className="flex items-center gap-1.5">
                    <span className="line-clamp-1 font-medium text-foreground">
                      {item.title || t.common.noTitle}
                    </span>
                    {item.deleted && <Badge variant="secondary">{t.common.deleted}</Badge>}
                  </div>
                  <div className="font-mono text-[11px] text-muted-foreground" title={item.conversation_id}>
                    {shortId(item.conversation_id)}
                  </div>
                </TableCell>
                <TableCell className="max-w-[180px] whitespace-normal">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-foreground">
                      {item.email || (item.is_guest ? t.common.guest : shortId(item.user_id))}
                    </span>
                    {item.is_guest && <Badge variant="secondary">{t.common.guest}</Badge>}
                  </div>
                </TableCell>
                <TableCell>
                  <Badge variant="outline">
                    {item.requested_via === "feishu" ? t.common.feishu : item.requested_via || t.common.web}
                  </Badge>
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {item.runs}
                  <UnpricedTag count={item.unpriced_runs} />
                </TableCell>
                <TableCell>
                  <TokensCell
                    input={item.input_tokens}
                    cached={item.cached_input_tokens}
                    output={item.output_tokens}
                  />
                </TableCell>
                <TableCell className="text-right tabular-nums">{formatCostUsd(item.model_usd)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatCostUsd(item.dataforseo_usd)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatCostUsd(item.aisa_usd)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatCostUsd(item.apify_usd)}</TableCell>
                <TableCell className="text-right font-semibold tabular-nums text-foreground">
                  {formatCostUsd(item.total_usd)}
                </TableCell>
                <TableCell className="pr-4 text-xs tabular-nums text-muted-foreground">
                  <div className="flex items-center justify-between gap-2">
                    <span>{formatDate(item.last_finished_at)}</span>
                    <ChevronRight className="size-4 text-muted-foreground" />
                  </div>
                </TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
      {data && (
        <TablePager page={page} limit={data.limit || 20} total={data.total || 0} loading={loading} onPage={onPage} />
      )}
    </Card>
  )
}

/* ─── Reports Table ───────────────────────────────────────────────────────── */

export function ReportsCostTable({
  data,
  loading,
  error,
  page,
  onPage,
  onRetry,
  onSelect,
}: {
  data?: CostPageResult<ReportCostItem>
  loading: boolean
  error: unknown
  page: number
  onPage: (page: number) => void
  onRetry: () => void
  onSelect: (item: ReportCostItem) => void
}) {
  const t = useT().adminCosts
  const formatDate = useAccountDate()
  const items = data?.items ?? []

  if (error) return <ApiErrorNotice error={error} onRetry={onRetry} />

  return (
    <Card className="gap-0 overflow-hidden py-0">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="pl-4">{t.columns.report}</TableHead>
            <TableHead>{t.columns.account}</TableHead>
            <TableHead>{t.columns.attemptsStatus}</TableHead>
            <TableHead>{t.columns.tokens}</TableHead>
            <TableHead className="text-right">{t.columns.modelUsd}</TableHead>
            <TableHead className="text-right">{t.columns.dataforseoUsd}</TableHead>
            <TableHead className="text-right">{t.columns.aisaUsd}</TableHead>
            <TableHead className="text-right">{t.columns.apifyUsd}</TableHead>
            <TableHead className="text-right">{t.columns.totalUsd}</TableHead>
            <TableHead className="pr-4">{t.columns.lastActive}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {loading && items.length === 0 ? (
            <LoadingRows colSpan={10} />
          ) : items.length === 0 ? (
            <EmptyRow colSpan={10} />
          ) : (
            items.map((item) => (
              <TableRow
                key={item.report_id}
                onClick={() => onSelect(item)}
                className="cursor-pointer"
              >
                <TableCell className="max-w-[260px] pl-4 whitespace-normal">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="line-clamp-1 font-medium text-foreground">
                      {item.subject || t.common.noTitle}
                    </span>
                    {item.report_kind && <Badge variant="outline">{item.report_kind}</Badge>}
                    {item.deleted && <Badge variant="secondary">{t.common.deleted}</Badge>}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-muted-foreground">
                    <span title={item.report_id}>{shortId(item.report_id)}</span>
                    {item.conversation_id && (
                      <span title={item.conversation_id}>
                        · {t.columns.linkedConversation}: {shortId(item.conversation_id)}
                      </span>
                    )}
                  </div>
                </TableCell>
                <TableCell className="max-w-[180px] whitespace-normal">
                  <span className="truncate text-foreground">{item.email || shortId(item.user_id)}</span>
                </TableCell>
                <TableCell className="tabular-nums">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-medium text-foreground">{item.attempts}×</span>
                    <Badge variant={item.status === "failed" ? "destructive" : "secondary"}>
                      {item.status || "—"}
                    </Badge>
                    <UnpricedTag count={item.unpriced_runs} />
                  </div>
                </TableCell>
                <TableCell>
                  <TokensCell
                    input={item.input_tokens}
                    cached={item.cached_input_tokens}
                    output={item.output_tokens}
                  />
                </TableCell>
                <TableCell className="text-right tabular-nums">{formatCostUsd(item.model_usd)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatCostUsd(item.dataforseo_usd)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatCostUsd(item.aisa_usd)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatCostUsd(item.apify_usd)}</TableCell>
                <TableCell className="text-right font-semibold tabular-nums text-foreground">
                  {formatCostUsd(item.total_usd)}
                </TableCell>
                <TableCell className="pr-4 text-xs tabular-nums text-muted-foreground">
                  <div className="flex items-center justify-between gap-2">
                    <span>{formatDate(item.last_finished_at)}</span>
                    <ChevronRight className="size-4 text-muted-foreground" />
                  </div>
                </TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
      {data && (
        <TablePager page={page} limit={data.limit || 20} total={data.total || 0} loading={loading} onPage={onPage} />
      )}
    </Card>
  )
}

/* ─── Monitors Table ──────────────────────────────────────────────────────── */

export function MonitorsCostTable({
  data,
  loading,
  error,
  page,
  onPage,
  onRetry,
  onSelect,
}: {
  data?: CostPageResult<MonitorCostItem>
  loading: boolean
  error: unknown
  page: number
  onPage: (page: number) => void
  onRetry: () => void
  onSelect: (item: MonitorCostItem) => void
}) {
  const t = useT().adminCosts
  const formatDate = useAccountDate()
  const items = data?.items ?? []

  if (error) return <ApiErrorNotice error={error} onRetry={onRetry} />

  return (
    <Card className="gap-0 overflow-hidden py-0">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="pl-4">{t.columns.monitor}</TableHead>
            <TableHead>{t.columns.account}</TableHead>
            <TableHead>{t.columns.runStats}</TableHead>
            <TableHead>{t.columns.tokens}</TableHead>
            <TableHead className="text-right">{t.columns.modelUsd}</TableHead>
            <TableHead className="text-right">{t.columns.dataforseoUsd}</TableHead>
            <TableHead className="text-right">{t.columns.aisaUsd}</TableHead>
            <TableHead className="text-right">{t.columns.apifyUsd}</TableHead>
            <TableHead className="text-right">{t.columns.totalUsd}</TableHead>
            <TableHead className="pr-4">{t.columns.lastActive}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {loading && items.length === 0 ? (
            <LoadingRows colSpan={10} />
          ) : items.length === 0 ? (
            <EmptyRow colSpan={10} />
          ) : (
            items.map((item) => (
              <TableRow
                key={item.monitor_id}
                onClick={() => onSelect(item)}
                className="cursor-pointer"
              >
                <TableCell className="max-w-[240px] pl-4 whitespace-normal">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="line-clamp-1 font-medium text-foreground">
                      {item.name || t.common.noTitle}
                    </span>
                    {item.deleted && <Badge variant="secondary">{t.common.deleted}</Badge>}
                  </div>
                  <div className="font-mono text-[11px] text-muted-foreground" title={item.monitor_id}>
                    {shortId(item.monitor_id)}
                  </div>
                </TableCell>
                <TableCell className="max-w-[180px] whitespace-normal">
                  <span className="truncate text-foreground">{item.email || shortId(item.user_id)}</span>
                </TableCell>
                <TableCell className="tabular-nums">
                  <div className="font-medium text-foreground">
                    {item.runs} / <span className="text-emerald-700 dark:text-emerald-400">{item.completed_runs}</span> /{" "}
                    <span className={item.failed_runs > 0 ? "text-destructive" : "text-muted-foreground"}>
                      {item.failed_runs}
                    </span>
                    <UnpricedTag count={item.unpriced_runs} />
                  </div>
                </TableCell>
                <TableCell>
                  <TokensCell
                    input={item.input_tokens}
                    cached={item.cached_input_tokens}
                    output={item.output_tokens}
                  />
                </TableCell>
                <TableCell className="text-right tabular-nums">{formatCostUsd(item.model_usd)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatCostUsd(item.dataforseo_usd)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatCostUsd(item.aisa_usd)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatCostUsd(item.apify_usd)}</TableCell>
                <TableCell className="text-right font-semibold tabular-nums text-foreground">
                  {formatCostUsd(item.total_usd)}
                </TableCell>
                <TableCell className="pr-4 text-xs tabular-nums text-muted-foreground">
                  <div className="flex items-center justify-between gap-2">
                    <span>{formatDate(item.last_finished_at)}</span>
                    <ChevronRight className="size-4 text-muted-foreground" />
                  </div>
                </TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
      {data && (
        <TablePager page={page} limit={data.limit || 20} total={data.total || 0} loading={loading} onPage={onPage} />
      )}
    </Card>
  )
}
