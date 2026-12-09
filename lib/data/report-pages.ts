import type { ReportRow } from '../api/report-list'

/**
 * The Reports list a page at a time: the first page is read again often (while a report is being
 * written, after a change), and the pages loaded with "load more" after it stay where they are. They
 * are kept in the query cache next to the first page (lib/data/workspace-cache.ts
 * `workspaceKeys.reportsMore`), so what changes rows in place there (a report retried, a conversation
 * deleted with its reports, a report deleted) changes them on every loaded page.
 */

/** Newest first; one row per id, the first one seen winning. */
export function mergePages(...pages: readonly (readonly ReportRow[] | null | undefined)[]): ReportRow[] {
  const seen = new Set<string>()
  const out: ReportRow[] = []
  for (const page of pages) {
    for (const row of page ?? []) {
      if (seen.has(row.id)) continue
      seen.add(row.id)
      out.push(row)
    }
  }
  return out
}

/**
 * The later pages once the first page has been read again (`previousFirst` → `nextFirst`): the rows
 * loaded after the first page stay, and so do rows the new first page has pushed off (new reports came
 * in on top), so nothing loaded goes missing between the pages. A row the new first page holds is
 * shown there (it may have moved up: a retried report is dated by its new run). A row that would sort
 * inside the new first page but is not on it is gone from the server (deleted). Nothing loaded with
 * "load more" yet: nothing to keep.
 */
export function laterPagesAfter(previousFirst: readonly ReportRow[] | null | undefined, later: readonly ReportRow[], nextFirst: readonly ReportRow[] | null | undefined, pageSize: number): ReportRow[] {
  if (later.length === 0 || !nextFirst) return []
  // A short first page is the whole list.
  if (nextFirst.length < pageSize) return []
  const onFirst = new Set(nextFirst.map((r) => r.id))
  const boundary = nextFirst[nextFirst.length - 1]?.created_at ?? ''
  return mergePages(previousFirst, later)
    .filter((r) => !onFirst.has(r.id) && r.created_at <= boundary)
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
}
