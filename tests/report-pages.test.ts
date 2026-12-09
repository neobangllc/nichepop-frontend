import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient } from "@tanstack/react-query";
import type { ReportRow } from "../lib/api/report-list";
import { dropConversationReports } from "../lib/data/ask-about-report";
import { laterPagesAfter, mergePages } from "../lib/data/report-pages";
import { showRetried } from "../lib/data/report-retry";
import { workspaceKeys } from "../lib/data/workspace-cache";

// Pages loaded with "load more" stay loaded when the first page is read again, and change in place with it.

const at = (n: number) => new Date(Date.UTC(2026, 11, 9, 0, 0, 0) - n * 60_000).toISOString();
const row = (n: number, over: Partial<ReportRow> = {}): ReportRow => ({ id: `r${n}`, kind: "product", status: "ready", subject: `s${n}`, created_at: at(n), ...over });
const rows = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => row(from + i));
const PAGE = 3;

test("one row per id, the first page winning", () => {
  assert.deepEqual(mergePages([row(1, { status: "generating" })], [row(1), row(2)]).map((r) => [r.id, r.status]), [["r1", "generating"], ["r2", "ready"]]);
});

test("the first page read again keeps the later pages, and the rows new reports pushed off it", () => {
  const first = rows(1, 3);
  const later = rows(4, 6);
  // Two new reports on top: r2 and r3 fall off the first page but stay between it and the later rows.
  const next = [row(-1), row(0), row(1)];
  assert.deepEqual(laterPagesAfter(first, later, next, PAGE).map((r) => r.id), ["r2", "r3", "r4", "r5", "r6"]);
  // Nothing changed: the same later rows.
  assert.deepEqual(laterPagesAfter(first, later, rows(1, 3), PAGE).map((r) => r.id), ["r4", "r5", "r6"]);
});

test("a later row that moved onto the first page (retried: dated by its new run) shows only there; one deleted on the server goes", () => {
  const first = rows(1, 3);
  const later = [row(4), row(5, { status: "generating" }), row(6)];
  const next = [{ ...row(5), created_at: at(-10), status: "generating" }, row(1), row(2)];
  assert.deepEqual(laterPagesAfter(first, later, next, PAGE).map((r) => r.id), ["r3", "r4", "r6"]);
  // r2 deleted elsewhere: it would sort inside the new first page but is not on it.
  assert.deepEqual(laterPagesAfter(first, later, [row(1), row(3), row(4)], PAGE).map((r) => r.id), ["r5", "r6"]);
});

test("nothing loaded with load more, or a short first page (the whole list): no later rows", () => {
  assert.deepEqual(laterPagesAfter(rows(1, 3), [], [row(0), row(1), row(2)], PAGE), []);
  assert.deepEqual(laterPagesAfter(rows(1, 3), rows(4, 6), [row(1), row(2)], PAGE), []);
  assert.deepEqual(laterPagesAfter(rows(1, 3), rows(4, 6), null, PAGE), []);
});

test("a failed row on a later page retried in place turns to being written there; a conversation deleted drops its rows there too", () => {
  const client = new QueryClient();
  const owner = "user_1";
  client.setQueryData(workspaceKeys.reports(owner, "zh"), rows(1, 3));
  const failed = row(5, { status: "failed", run_id: "run_old", conversation_id: "conv_5" });
  const writing = row(6, { status: "generating", conversation_id: "conv_6" });
  client.setQueryData(workspaceKeys.reportsMore(owner, "zh"), [row(4), failed, writing]);

  showRetried(client, owner, { ...failed, kind: "product", subject: "s5", status: "generating", run_id: "run_new" }, undefined);
  const later = client.getQueryData<ReportRow[]>(workspaceKeys.reportsMore(owner, "zh"))!;
  assert.deepEqual(later.map((r) => [r.id, r.status, r.run_id ?? ""]), [["r4", "ready", ""], ["r5", "generating", "run_new"], ["r6", "generating", ""]]);
  // The first page is untouched (same rows), so nothing loaded collapses.
  assert.deepEqual(client.getQueryData<ReportRow[]>(workspaceKeys.reports(owner, "zh"))!.map((r) => r.id), ["r1", "r2", "r3"]);

  assert.deepEqual(dropConversationReports(client, owner, "conv_6").map((r) => r.id), ["r6"]);
  assert.deepEqual(client.getQueryData<ReportRow[]>(workspaceKeys.reportsMore(owner, "zh"))!.map((r) => r.id), ["r4", "r5"]);
});

test("the Reports list keeps later pages in the query cache and reconciles them when the first page changes", async () => {
  const { readFileSync } = await import("node:fs");
  const path = await import("node:path");
  const hook = readFileSync(path.join(process.cwd(), "hooks/use-daily-reports.ts"), "utf8");
  assert.match(hook, /workspaceKeys\.reportsMore\(owner, locale\)/);
  assert.match(hook, /laterPagesAfter\(previous\.data, rows \?\? NO_ROWS, first\.data, HISTORY_PAGE\)/);
  assert.match(hook, /mergePages\(first\.data, later\)/);
  assert.doesNotMatch(hook, /more\.after === first\.data/);
});
