import type { OneOffReport, ReportRow } from '../api/report-list'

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
 * shown there (new reports came in above it, or it was on both). A report generated again keeps its
 * `created_at` (in place, same id: the backend dates the report, not the run), so it does not move up
 * onto the first page; its row stays where it was and is read by id while it is being written
 * (`withReads`). A row that would sort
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

/**
 * Rows of later pages as just read by id (`GET /reports/:id`), for the ones being written there: the
 * first page is all the list's poll reads, and a report generated again keeps its place (its
 * `created_at`), so these never come back to it. Each read row takes the report's state as read, with
 * no body, and stays where it is. Rows not read (the read failed) are unchanged, and so are rows changed
 * since the read was sent (`readFrom`: each row as it was then): a read that lands late never puts an
 * older state back.
 */
export function withReads(rows: readonly ReportRow[], reads: ReadonlyMap<string, OneOffReport>, readFrom?: ReadonlyMap<string, ReportRow>): ReportRow[] {
  if (reads.size === 0) return rows as ReportRow[]
  return rows.map((row) => {
    const read = reads.get(row.id)
    if (!read) return row
    // Changed while the read was on its way (stopped or generated again here, read again with the
    // first page): the read is older than what is shown, and the next one brings it.
    if (readFrom && readFrom.get(row.id) !== row) return row
    const { report: _body, ...state } = read
    void _body
    // What the read leaves out is gone, not unchanged: no place in the queue, no failure, no actions.
    return { ...row, ...state, created_at: row.created_at, queue_position: read.queue_position, failure_code: read.failure_code, actions: read.actions ?? [] }
  })
}
