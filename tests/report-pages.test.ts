import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient } from "@tanstack/react-query";
import type { OneOffReport, ReportRow } from "../lib/api/report-list";
import { laterPagesAfter, mergePages, withReads } from "../lib/data/report-pages";
import { readFileSync } from "node:fs";
import path from "node:path";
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

test("a later row generated again keeps its place (the backend keeps created_at); a row on the new first page shows only there; one deleted on the server goes", () => {
  const first = rows(1, 3);
  const later = [row(4), row(5, { status: "generating" }), row(6)];
  // Generated again on page 2: the first page read again does not hold it, and it stays where it was.
  assert.deepEqual(laterPagesAfter(first, later, rows(1, 3), PAGE).map((r) => [r.id, r.status]), [["r4", "ready"], ["r5", "generating"], ["r6", "ready"]]);
  // A row that is on the new first page (a page shift) shows only there.
  const next = [row(0), row(1), row(2)];
  assert.deepEqual(laterPagesAfter(first, later, next, PAGE).map((r) => r.id), ["r3", "r4", "r5", "r6"]);
  // r2 deleted elsewhere: it would sort inside the new first page but is not on it.
  assert.deepEqual(laterPagesAfter(first, later, [row(1), row(3), row(4)], PAGE).map((r) => r.id), ["r5", "r6"]);
});

test("nothing loaded with load more, or a short first page (the whole list): no later rows", () => {
  assert.deepEqual(laterPagesAfter(rows(1, 3), [], [row(0), row(1), row(2)], PAGE), []);
  assert.deepEqual(laterPagesAfter(rows(1, 3), rows(4, 6), [row(1), row(2)], PAGE), []);
  assert.deepEqual(laterPagesAfter(rows(1, 3), rows(4, 6), null, PAGE), []);
});

test("a failed row on a later page retried in place turns to being written there; a conversation deleted leaves its rows", () => {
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

  // Deleting conv_6 changes nothing here: its report goes on (owner's skeleton, 2026-12-09).
  assert.equal(writing.status, "generating");
  assert.deepEqual(client.getQueryData<ReportRow[]>(workspaceKeys.reportsMore(owner, "zh"))!.map((r) => r.id), ["r4", "r5", "r6"]);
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

test("a later page's row being written is read by id and changed where it is: being written, then done; the read's state wins, its place does not", () => {
  const later = [row(4), row(5, { status: "failed", failure_code: "TIMEOUT", actions: ["retry", "delete"] }), row(6)];
  const generating = withReads(later, new Map<string, OneOffReport>([["r5", { ...row(5), subject: "s5", kind: "product", status: "generating", run_id: "run_2", queue_position: 2, actions: ["stop", "delete"], created_at: at(-60) }]]));
  assert.deepEqual(generating.map((r) => [r.id, r.status, r.created_at]), [["r4", "ready", at(4)], ["r5", "generating", at(5)], ["r6", "ready", at(6)]]);
  assert.deepEqual([generating[1].failure_code, generating[1].queue_position, generating[1].actions], [undefined, 2, ["stop", "delete"]]);
  const done = withReads(generating, new Map<string, OneOffReport>([["r5", { ...row(5), subject: "s5", kind: "product", status: "ready", headline: "done", actions: ["delete", "ask_ai"], report: { id: "body" } as never }]]));
  assert.deepEqual([done[1].status, done[1].headline, done[1].queue_position, (done[1] as { report?: unknown }).report], ["ready", "done", undefined, undefined]);
  // Nothing read (the read failed): unchanged.
  assert.equal(withReads(later, new Map()), later);
});

test("a later page's read that lands after the row changed (stopped or generated again meanwhile) does not put the older state back", () => {
  const sent = [row(4), row(5, { status: "generating", run_id: "run_1", actions: ["stop", "delete"] }), row(6)];
  const readFrom = new Map(sent.map((r) => [r.id, r]));
  // Stopped while the read was on its way: the row is a new one.
  const stopped = sent.map((r) => (r.id === "r5" ? { ...r, status: "failed" as const, failure_code: "STOPPED", actions: ["retry", "delete"] } : r));
  const late = new Map<string, OneOffReport>([["r5", { ...row(5), subject: "s5", kind: "product", status: "generating", run_id: "run_1", actions: ["stop", "delete"] }]]);
  const after = withReads(stopped, late, readFrom);
  assert.deepEqual([after[1].status, after[1].failure_code], ["failed", "STOPPED"]);
  // Unchanged since the read was sent: the read is taken.
  const ready = new Map<string, OneOffReport>([["r5", { ...row(5), subject: "s5", kind: "product", status: "ready", actions: ["delete", "ask_ai"] }]]);
  assert.equal(withReads(sent, ready, readFrom)[1].status, "ready");
});

test("polls do not overlap: a tick still going makes the next one skip (a hung one only for a few intervals); the later-page read keeps each row as it was sent", () => {
  const monitors = readFileSync(path.join(process.cwd(), "hooks/use-report-monitors.ts"), "utf8");
  assert.match(monitors, /if \(busySince && Date\.now\(\) - busySince < every \* POLL_HOLD_TICKS\) return/);
  assert.match(monitors, /\.finally\(\(\) => \{\s*if \(tickNo === mine\) busySince = 0/);
  // A tick that never settles (a hung request) does not stop the poll for good.
  assert.match(monitors, /export const POLL_HOLD_TICKS = 3/);
  const hook = readFileSync(path.join(process.cwd(), "hooks/use-daily-reports.ts"), "utf8");
  assert.ok(hook.indexOf("const readFrom = new Map(") < hook.indexOf("await Promise.all(ids.map((id) => getAnyReport(id, locale)"));
});

test("generated again on a later page, the answer dated by any time: the row keeps its created_at and its place", () => {
  const client = new QueryClient();
  const owner = "user_1";
  client.setQueryData(workspaceKeys.reports(owner, "zh"), rows(1, 3));
  client.setQueryData(workspaceKeys.reportsMore(owner, "zh"), [row(4), row(5, { status: "failed" }), row(6)]);
  showRetried(client, owner, { ...row(5), subject: "s5", kind: "product", status: "generating", run_id: "run_new", created_at: at(-60) }, undefined);
  const later = client.getQueryData<ReportRow[]>(workspaceKeys.reportsMore(owner, "zh"))!;
  assert.deepEqual(later.map((r) => [r.id, r.status, r.created_at]), [["r4", "ready", at(4)], ["r5", "generating", at(5)], ["r6", "ready", at(6)]]);
  assert.deepEqual(client.getQueryData<ReportRow[]>(workspaceKeys.reports(owner, "zh"))!.map((r) => r.id), ["r1", "r2", "r3"]);
});

test("the list polls the first page only while one of its rows is being written, and reads a later page's rows being written by id; both stop once none is", () => {
  const hook = readFileSync(path.join(process.cwd(), "hooks/use-daily-reports.ts"), "utf8");
  assert.match(hook, /const firstGenerating = generatingIds\.some\(\(id\) => onFirst\.has\(id\)\)/);
  assert.match(hook, /const laterGenerating = generatingIds\.filter\(\(id\) => !onFirst\.has\(id\)\)\.join\(","\)/);
  assert.match(hook, /usePoll\(firstGenerating, first\.refresh, GENERATING_POLL_MS\)/);
  assert.match(hook, /usePoll\(laterGenerating\.length > 0, readLater, GENERATING_POLL_MS\)/);
  assert.match(hook, /getAnyReport\(id, locale\)/);
  assert.match(hook, /client\.setQueryData<ReportRow\[\]>\(key, \(rows\) => withReads\(rows \?\? NO_ROWS, reads, readFrom\)\)/);
  assert.match(hook, /if \(gone\.length > 0\) forget\(gone\)/);
  assert.doesNotMatch(hook, /usePoll\(generatingIds\.length > 0, first\.refresh/);
  const docs = readFileSync(path.join(process.cwd(), "docs/frontend-api.md"), "utf8");
  assert.match(docs, /\*\*重跑后 `created_at` 不变\*\*/);
  assert.doesNotMatch(docs, /`created_at` 是新运行的时间/);
});
