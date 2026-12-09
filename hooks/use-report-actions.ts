"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { useLocale } from "@/components/i18n/locale-provider"
import { useAccount } from "@/hooks/use-account"
import { useWorkspaceOwner } from "@/hooks/use-cached-query"
import { ApiError } from "@/lib/api"
import { errorCode } from "@/lib/api/client"
import { retryReport, stopReport, type AnyReport, type OneOffReport } from "@/lib/api/report-list"
import { newReportError, newRequestId, reportGone, retryInPlace, type NewReportError } from "@/lib/data/new-report"
import { showReport } from "@/lib/data/report-retry"
import { workspaceKeys } from "@/lib/data/workspace-cache"
import { DEMO_MODE } from "@/lib/demo"

/** The backend answered with a refusal (a 4xx): nothing changed. Anything else may have gone through. */
const isRefusal = (failure: unknown) => failure instanceof ApiError && failure.status >= 400 && failure.status < 500

/** A report the reader acts on: its id, and its run (to forget it when it turns out to be gone). */
export interface ActedReport {
  id: string
  run_id?: string
}

export type ReportActionError = { id: string; action: "stop"; error: unknown } | { id: string; action: "retry"; error: NewReportError }

/**
 * Stopping a report and generating it again, the same wherever it is done: a row of the Reports page,
 * its page, or its card in Ask AI (owner's skeleton, 2026-12-09). Whatever the backend answers is shown
 * at once wherever this visit holds the report (lib/data/report-retry.ts `showReport`). A report not in
 * the state the page thought (stopped, finished or generated again elsewhere: 409) is read again and
 * nothing is said; one that is gone (404) is handed to `onGone`. One action at a time.
 */
export function useReportActions(onGone: (report: ActedReport) => void) {
  const client = useQueryClient()
  const locale = useLocale()
  const { owner } = useWorkspaceOwner()
  const { refresh } = useAccount()
  const [busy, setBusy] = useState<{ id: string; action: "stop" | "retry" } | null>(null)
  const [error, setError] = useState<ReportActionError | null>(null)
  const busyRef = useRef(false)
  // One request id per report until the backend answers: a retry sent twice is generated once. The request id of a retry that got no answer, with the run the report had then: sent again until
  // an answer comes, unless the report has had a run since (that retry did start; this is a new one).
  const requestIds = useRef(new Map<string, { id: string; run?: string }>())
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const gone = useRef(onGone)
  useEffect(() => {
    gone.current = onGone
  })

  const readAgain = useCallback(
    async (id: string) => {
      if (!owner) return
      await Promise.all([
        client.invalidateQueries({ queryKey: workspaceKeys.reportsAll(owner) }),
        client.invalidateQueries({ queryKey: workspaceKeys.reportAnyLocale(owner, id) }),
      ])
    },
    [client, owner],
  )

  // An action that got no answer is said to have failed, then the report is read again: when that read
  // shows it went through after all (stopped; being generated again), the message goes.
  const readAfterNoAnswer = useCallback(
    async (problem: ReportActionError) => {
      await readAgain(problem.id).catch(() => undefined)
      const status = owner ? readStatus(client.getQueriesData<AnyReport | null>({ queryKey: workspaceKeys.reportAnyLocale(owner, problem.id) })) : undefined
      const done = problem.action === "stop" ? status !== undefined && status !== "generating" : status === "generating" || status === "ready"
      if (done && mounted.current) setError((now) => (now === problem ? null : now))
    },
    [client, owner, readAgain],
  )

  const settle = useCallback(
    (outcome: OneOffReport | null, problem: ReportActionError | null) => {
      busyRef.current = false
      if (outcome && owner) showReport(client, owner, outcome)
      if (!mounted.current) return
      setBusy(null)
      setError(problem)
    },
    [client, owner],
  )

  const stop = useCallback(
    async (report: ActedReport) => {
      if (busyRef.current) return
      busyRef.current = true
      setBusy({ id: report.id, action: "stop" })
      setError(null)
      try {
        const stopped = await stopReport(report.id, locale)
        settle(stopped, null)
        // What it held of the balance is free again.
        if (!DEMO_MODE) void refresh()
      } catch (failure) {
        if (reportGone(failure)) {
          settle(null, null)
          return gone.current(report)
        }
        // Not being written any more (finished, failed, or stopped elsewhere): read it again, nothing to say.
        if (errorCode(failure) === "REPORT_NOT_RUNNING") {
          void readAgain(report.id)
          return settle(null, null)
        }
        const problem: ReportActionError = { id: report.id, action: "stop", error: failure }
        settle(null, problem)
        if (!isRefusal(failure)) void readAfterNoAnswer(problem)
      }
    },
    [locale, readAgain, readAfterNoAnswer, refresh, settle],
  )

  const retry = useCallback(
    async (report: ActedReport) => {
      if (busyRef.current) return
      busyRef.current = true
      setBusy({ id: report.id, action: "retry" })
      setError(null)
      const kept = requestIds.current.get(report.id)
      const requestId = kept && kept.run === report.run_id ? kept.id : newRequestId()
      requestIds.current.set(report.id, { id: requestId, run: report.run_id })
      try {
        const again = await retryInPlace(report.id, requestId, (id, request) => retryReport(id, request, locale))
        requestIds.current.delete(report.id)
        settle(again, null)
      } catch (failure) {
        if (reportGone(failure)) {
          requestIds.current.delete(report.id)
          settle(null, null)
          return gone.current(report)
        }
        const problem = newReportError(failure)
        // Not failed or stopped any more (generated again elsewhere, say): read it again, nothing to say.
        if (problem.code === "REPORT_NOT_FAILED") {
          requestIds.current.delete(report.id)
          void readAgain(report.id)
          return settle(null, null)
        }
        // A refusal the backend answered: the next try is a new request. No answer (a timeout, the network,
        // a 5xx) keeps the id: it may have started, and sending it again must not start a second run.
        const refused = isRefusal(failure)
        if (refused) requestIds.current.delete(report.id)
        const shown: ReportActionError = { id: report.id, action: "retry", error: problem }
        settle(null, shown)
        // Read it again, so the card and the row show what the backend has (and poll it while it is being written).
        if (!refused) void readAfterNoAnswer(shown)
      }
    },
    [locale, readAgain, readAfterNoAnswer, settle],
  )

  return { stop, retry, busy, error, clearError: () => setError(null), setError }
}

/** The status of a report as the cache last read it (any locale). */
function readStatus(entries: [unknown, AnyReport | null | undefined][]): string | undefined {
  for (const [, data] of entries) if (data && data.kind !== "daily") return data.oneOff.status
  return undefined
}
