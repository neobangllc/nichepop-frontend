"use client"

import { useCallback, useMemo } from "react"
import { useQueries, useQueryClient } from "@tanstack/react-query"
import { useLocale } from "@/components/i18n/locale-provider"
import { useWorkspaceOwner } from "@/hooks/use-cached-query"
import { getAnyReport, type AnyReport } from "@/lib/api/report-list"
import type { ChatMessage } from "@/lib/data/chat"
import { cardView, missingBody, ReportBodyMissing, type CardView, type LiveReport } from "@/lib/data/report-card"
import { isReportDeleted, workspaceKeys } from "@/lib/data/workspace-cache"
import { DEMO_MODE } from "@/lib/demo"

/** While a card's report is being written and this page does not follow its run, it is read this often. */
export const CARD_POLL_MS = 5_000

type ReportMessage = Extract<ChatMessage, { role: "report" }>


const NO_MESSAGES: ChatMessage[] = []

/**
 * The report of each report card of a conversation, read by id (GET /reports/:id) under the same cache
 * entry as its page on the Reports page: stopping, generating again or deleting it there shows on the
 * card at once, and the other way round. Read when the conversation is shown, again on focus, and
 * every CARD_POLL_MS while it is being written (another tab, the Reports page or a Feishu group may
 * change it). Demo builds read nothing: their cards show what the demo run wrote.
 *
 * Returns each card's view (lib/data/report-card.ts), what was read for it, and a way to read one again.
 */
export function useReportCards(messages: ChatMessage[] | undefined) {
  const locale = useLocale()
  const { owner, signedIn } = useWorkspaceOwner()
  const client = useQueryClient()
  const list = messages ?? NO_MESSAGES
  const cards = useMemo(() => list.filter((m): m is ReportMessage & { reportId: string } => m.role === "report" && Boolean(m.reportId) && !m.deleted), [list])
  const ids = useMemo(() => [...new Set(cards.map((m) => m.reportId))], [cards])
  // A card whose snapshot says it is being written is read again even when the last read failed.
  const snapshotGenerating = useMemo(() => new Set(cards.filter((m) => m.snapshot?.status === "generating").map((m) => m.reportId)), [cards])
  const enabled = !DEMO_MODE && signedIn && Boolean(owner)

  const results = useQueries({
    queries: ids.map((id) => ({
      queryKey: workspaceKeys.report(owner, id, locale),
      queryFn: async (): Promise<AnyReport | null> => {
        if (isReportDeleted(owner, id)) return null
        const read = await getAnyReport(id, locale)
        if (isReportDeleted(owner, id)) return null
        // Ready but without its body: a failed read (retried as any read is, then "Could not load" with
        // "Load again"), not a spinner that never ends.
        if (missingBody(read)) throw new ReportBodyMissing(id)
        return read
      },
      enabled,
      refetchInterval: (query: { state: { data: AnyReport | null | undefined } }) => {
        const data = query.state.data
        const generating = data === undefined ? snapshotGenerating.has(id) : Boolean(data && data.kind !== "daily" && data.oneOff.status === "generating")
        return generating ? CARD_POLL_MS : false
      },
    })),
  })

  const lives = useMemo(() => {
    const byId = new Map<string, LiveReport>()
    ids.forEach((id, i) => {
      const result = results[i]
      byId.set(id, { data: result?.data, error: Boolean(result?.isError) })
    })
    return byId
  }, [ids, results])

  const views = useMemo(() => {
    const byMessage = new Map<string, CardView>()
    for (const m of list) {
      if (m.role !== "report") continue
      byMessage.set(m.id, cardView(m, m.reportId ? lives.get(m.reportId) : undefined))
    }
    return byMessage
  }, [list, lives])

  const liveOf = useCallback((m: ReportMessage): LiveReport => (m.reportId ? lives.get(m.reportId) : undefined) ?? { data: undefined }, [lives])

  const reread = useCallback(
    (id: string) => {
      if (owner) void client.refetchQueries({ queryKey: workspaceKeys.reportAnyLocale(owner, id) })
    },
    [client, owner],
  )

  return { views, liveOf, reread }
}
