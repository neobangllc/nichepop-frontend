import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient } from "@tanstack/react-query";
import { ApiError } from "../lib/api";
import type { ReportRow } from "../lib/api/report-list";
import { newRun, type ChatMessage } from "../lib/data/chat";
import { chatListKey } from "../lib/data/chat-list";
import { askAboutReport, cachedReportRows, liveReportsOf, readLiveReports, refreshChatList } from "../lib/data/ask-about-report";
import { workspaceKeys } from "../lib/data/workspace-cache";
import { getDictionary } from "../lib/i18n";

// Owner's skeleton (2026-12-09): a report stands on its own from "Generate" until it is deleted;
// deleting its conversation never touches it. "Ask AI" on a report (when the backend's `actions` allow
// it) opens its conversation, or a new one holding the report.

const refusal = (status: number, data: unknown) => new ApiError("refused", status, status, data);

test("Ask AI: the conversation the backend returns is opened; a different one from the report's is new", async () => {
  const asked: string[] = [];
  const open = async (id: string) => {
    asked.push(id);
    return { conversation_id: "conv_new" };
  };
  assert.deepEqual(await askAboutReport({ id: "rpt_1", conversation_id: "conv_gone" }, open), { kind: "open", conversationId: "conv_new", created: true });
  assert.deepEqual(await askAboutReport({ id: "rpt_1" }, open), { kind: "open", conversationId: "conv_new", created: true });
  assert.deepEqual(asked, ["rpt_1", "rpt_1"]);
  // Its own conversation is still there: returned as it is, nothing new.
  assert.deepEqual(await askAboutReport({ id: "rpt_2", conversation_id: "conv_2" }, async () => ({ conversation_id: "conv_2" })), { kind: "open", conversationId: "conv_2", created: false });
});

test("Ask AI: 409 REPORT_NOT_READY says the report did not come out (it can be generated again)", async () => {
  const outcome = await askAboutReport({ id: "rpt_failed", conversation_id: "conv_gone" }, async () => {
    throw refusal(409, { code: "REPORT_NOT_READY" });
  });
  assert.deepEqual(outcome, { kind: "notReady" });
  for (const locale of ["zh", "en"] as const) {
    const t = getDictionary(locale).dailyReports.list;
    assert.match(t.openChatNotReady, locale === "zh" ? /没有生成成功，可以重新生成/ : /did not come out.*generate it again/i);
    assert.equal(t.openChat, locale === "zh" ? "问 AI" : "Ask AI");
  }
});

test("Ask AI: 409 REPORT_GENERATING (still being written, its conversation deleted) says to ask once it is done", async () => {
  const outcome = await askAboutReport({ id: "rpt_gen", conversation_id: "conv_gone" }, async () => {
    throw refusal(409, { code: "REPORT_GENERATING" });
  });
  assert.deepEqual(outcome, { kind: "generating" });
  for (const locale of ["zh", "en"] as const) {
    const t = getDictionary(locale).dailyReports.list;
    assert.match(t.openChatGenerating, locale === "zh" ? /报告还在生成，完成后再问 AI/ : /still being generated.*once it is done/i);
  }
});

test("Ask AI on an older backend (a bare 404 from its router, no such address): the report's own conversation opens as before", async () => {
  // lib/api/client.ts writes `http 404` when no JSON envelope came back.
  const notFound = async () => {
    throw new ApiError("http 404", 404, 404, undefined);
  };
  assert.deepEqual(await askAboutReport({ id: "rpt_1", conversation_id: "conv_1" }, notFound), { kind: "open", conversationId: "conv_1", created: false });
  // Nothing to fall back to: an error to show.
  assert.equal((await askAboutReport({ id: "rpt_1" }, notFound)).kind, "error");
});

test("Ask AI: a 404 the new backend wrote (no such report of this reader's, e.g. deleted in another tab) is gone, never the old conversation", async () => {
  for (const error of [new ApiError("not found", 404, 404, null), refusal(404, { code: "NOT_FOUND" })]) {
    const outcome = await askAboutReport({ id: "rpt_1", conversation_id: "conv_1" }, async () => {
      throw error;
    });
    assert.deepEqual(outcome, { kind: "gone" });
  }
});

test("Ask AI: any other refusal is an error, never a navigation", async () => {
  for (const error of [refusal(500, null), refusal(403, { code: "FORBIDDEN" }), new Error("offline"), refusal(409, { code: "BUSY" })]) {
    const outcome = await askAboutReport({ id: "rpt_1", conversation_id: "conv_1" }, async () => {
      throw error;
    });
    assert.equal(outcome.kind, "error");
  }
  // An empty answer falls back to the report's conversation when it has one.
  assert.deepEqual(await askAboutReport({ id: "rpt_1", conversation_id: "conv_1" }, async () => ({ conversation_id: "" })), { kind: "open", conversationId: "conv_1", created: false });
});

const row = (over: Partial<ReportRow>): ReportRow => ({ id: "rpt", kind: "product", status: "ready", created_at: "2026-12-09T00:00:00Z", ...over });

test("a conversation's live reports: running report cards and generating Reports rows naming it, deduplicated", () => {
  const messages: ChatMessage[] = [
    { id: "m1", role: "report", kind: "product", subject: "a", runId: "run_a", ...newRun() },
    { id: "m2", role: "report", kind: "market", subject: "b", reportId: "rpt_b", runId: "run_b", ...newRun(), status: "done" },
    { id: "m3", role: "report", kind: "market", subject: "c", reportId: "rpt_c", runId: "run_c", ...newRun(), deleted: true },
    { id: "m4", role: "ai", type: "text", text: "", sources: [], ...newRun() },
  ];
  const rows = [
    row({ id: "rpt_a", status: "generating", conversation_id: "conv_1", run_id: "run_a" }),
    row({ id: "rpt_q", status: "generating", queue_position: 2, conversation_id: "conv_1", run_id: "run_q" }),
    row({ id: "rpt_ready", status: "ready", conversation_id: "conv_1" }),
    row({ id: "rpt_failed", status: "failed", conversation_id: "conv_1" }),
    row({ id: "rpt_other", status: "generating", conversation_id: "conv_2" }),
  ];
  assert.deepEqual(liveReportsOf("conv_1", messages, rows), [
    { id: "rpt_a", runId: "run_a" },
    { id: "rpt_q", runId: "run_q" },
  ]);
  assert.deepEqual(liveReportsOf("conv_3", [], rows), []);
});

test("a card counts as live by the report as last read (its snapshot, or the report read by id), not by a run this page followed", () => {
  const snap = (status: string) => ({ id: "x", status, actions: [] });
  const messages: ChatMessage[] = [
    // Read with the conversation: being written (no run followed here).
    { id: "m1", role: "report", kind: "product", subject: "a", reportId: "rpt_a", runId: "run_a", ...newRun(), status: "done", snapshot: { ...snap("generating"), id: "rpt_a" } },
    // Snapshot says stopped.
    { id: "m2", role: "report", kind: "market", subject: "b", reportId: "rpt_b", runId: "run_b", ...newRun(), status: "done", snapshot: { ...snap("canceled"), id: "rpt_b" } },
    // Snapshot says generating, but the report read by id since says ready.
    { id: "m3", role: "report", kind: "market", subject: "c", reportId: "rpt_c", runId: "run_c", ...newRun(), status: "done", snapshot: { ...snap("generating"), id: "rpt_c" } },
    // A run followed here, its report read by id as stopped (stopped on the Reports page).
    { id: "m4", role: "report", kind: "market", subject: "d", reportId: "rpt_d", runId: "run_d", ...newRun() },
  ];
  const read: Record<string, string> = { rpt_c: "ready", rpt_d: "canceled" };
  assert.deepEqual(liveReportsOf("conv_1", messages, [], (id) => read[id]), [{ id: "rpt_a", runId: "run_a" }]);
});

test("a conversation's live reports are read afresh from the latest Reports page; an unreadable list says so", async () => {
  const found = await readLiveReports("conv_1", async () => [row({ id: "rpt_a", status: "generating", conversation_id: "conv_1" })]);
  assert.deepEqual(found?.map((r) => r.id), ["rpt_a"]);
  // Read afresh: a report finished since the list was cached is not live any more.
  assert.deepEqual(await readLiveReports("conv_1", async () => [row({ id: "rpt_a", status: "ready", conversation_id: "conv_1" })]), []);
  // Unreadable: null, so what the visit knew stands.
  assert.equal(await readLiveReports("conv_1", async () => { throw new Error("offline"); }), null);
  // No answer in time: null too, so Delete is not held up.
  const never = () => new Promise<ReportRow[]>(() => undefined);
  const started = Date.now();
  assert.equal(await readLiveReports("conv_1", never, 20), null);
  assert.ok(Date.now() - started < 1000);
});

test("deleting a conversation leaves its reports: no row is taken out of the Reports list, nothing is stopped, the dialog says they go on", async () => {
  const { readFileSync } = await import("node:fs");
  const path = await import("node:path");
  const read = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8");
  const store = read("components/workspace/chat-store.tsx");
  const removeBlock = store.slice(store.indexOf("const removeConversation"), store.indexOf("const renameConversation"));
  assert.doesNotMatch(removeBlock, /dropConversationReports|reportsAll|forgetReports|markReportsDeleted/);
  assert.doesNotMatch(read("lib/data/ask-about-report.ts"), /dropConversationReports/);
  const chatList = read("components/workspace/chat-list.tsx");
  assert.match(chatList, /tw\.deleteKeepsReports\(pricing\?\.report_analysis\)/);
  assert.doesNotMatch(chatList, /deleteStopsReports/);
  for (const locale of ["zh", "en"] as const) {
    const copy = getDictionary(locale).workspace.deleteKeepsReports;
    assert.match(copy(20), locale === "zh" ? /^里面的报告会继续生成，完成后扣 20 点，可以在报告页停止。$/ : /20 points[\s\S]*Reports page/);
    // Price not known: it still says it is charged, without a number.
    assert.doesNotMatch(copy(undefined), /undefined|\d/);
  }
});

test("Ask AI reads the chat list again before going there, waiting a few seconds at most", async () => {
  const client = new QueryClient();
  client.setQueryData(chatListKey("user_1"), []);
  await refreshChatList(client);
  assert.equal(client.getQueryState(chatListKey("user_1"))?.isInvalidated, true);
  // A list read that does not answer does not hold the reader up past the wait.
  const slow = new QueryClient();
  slow.invalidateQueries = (() => new Promise<void>(() => undefined)) as typeof slow.invalidateQueries;
  const started = Date.now();
  await refreshChatList(slow, 20);
  assert.ok(Date.now() - started < 1000);
});

test("Ask AI, Stop, Generate again and Delete show only from the backend's actions, on rows and on the detail page", async () => {
  const { readFileSync } = await import("node:fs");
  const path = await import("node:path");
  const history = readFileSync(path.join(process.cwd(), "components/daily-reports/report-history.tsx"), "utf8");
  for (const action of ["stop", "retry", "ask_ai", "delete"]) assert.equal(history.match(new RegExp(`allows\\(report, "${action}"\\)`, "g"))?.length, 2, action);
  assert.doesNotMatch(history, /showsAskAI|canRetryReport|report\.status === "failed" &&/);
  // Choosing rows to delete offers only what may be deleted.
  assert.match(history, /r\.kind !== "daily" && allows\(r, "delete"\)/);
});

test("the new report box asks for a description and never names a kind of report (2026-12-12)", () => {
  for (const locale of ["zh", "en"] as const) {
    const t = getDictionary(locale).dailyReports.create;
    assert.doesNotMatch(t.errors.INVALID, locale === "zh" ? /首字母大写/ : /capital/i);
    assert.doesNotMatch(JSON.stringify({ ...t, resendReasons: undefined }), locale === "zh" ? /产品报告|赛道报告/ : /product report|market report/i);
  }
});

test("the Reports page wires it up: Ask AI asks the backend and reads the chat list before going; a new report does not touch the chat list (its conversation stays hidden)", async () => {
  const { readFileSync } = await import("node:fs");
  const path = await import("node:path");
  const read = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8");
  const history = read("components/daily-reports/report-history.tsx");
  // Row menu and detail page both go through the same asker.
  assert.match(history, /askAboutReport\(report, conversationForReport\)/);
  assert.match(history, /onAsk=\{\(\) => \{/);
  assert.match(history, /onClick=\{\(\) => void asker\.ask\(report, forgetGone\)\}/);
  // The detail page in demo builds keeps its link (to /ask when it has no real conversation) when Ask AI is allowed.
  assert.match(history, /\{canAsk &&\s*\(DEMO_MODE \? \(\s*<Link href=\{demoChatOf\(report\)\}/);
  assert.match(history, /t\.list\.openChatNotReady/);
  // The list is read (and waited for) before going, every time, not only for a new conversation.
  const ask = history.slice(history.indexOf("function useAskAboutReport"), history.indexOf("const CHAT_LIST_WAIT_MS"));
  assert.ok(ask.indexOf("await refreshChatList(client, CHAT_LIST_WAIT_MS)") < ask.indexOf("router.push(`/ask?c="));
  assert.equal(history.match(/refreshChatList\(/g)?.length, 1);
  // Reports made on the Reports page (new, resent, retried) do not read the chat list: their conversation is hidden.
  assert.doesNotMatch(read("components/daily-reports/pages.tsx"), /refreshChatList|CHAT_LIST_ROOT/);
});

test("the delete dialog waits for its fresh check, and deleting always reads the balance again", async () => {
  const { readFileSync } = await import("node:fs");
  const path = await import("node:path");
  const read = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8");
  const chatList = read("components/workspace/chat-list.tsx");
  assert.match(chatList, /disabled=\{busy \|\| checking\}/);
  assert.match(chatList, /if \(busy \|\| checking\) return/);
  assert.match(chatList, /if \(found\) setLiveReport\(found\.length > 0\)/);
  const store = read("components/workspace/chat-store.tsx");
  const removeBlock = store.slice(store.indexOf("const removeConversation"), store.indexOf("const renameConversation"));
  assert.match(removeBlock, /if \(!DEMO_MODE\) void refresh\(\)/);
  // Ask AI: nothing is opened for an account that signed in meanwhile; not while retrying either.
  const history = read("components/daily-reports/report-history.tsx");
  assert.match(history, /readSession\(\)\?\.user\.id !== owner/);
  assert.match(history, /disabled=\{asker\.asking !== null \|\| deleting \|\| acting\}/);
  assert.match(history, /askDisabled=\{asker\.asking !== null\}/);
});

test("retried in place: its row and detail turn to being written at once (polled from then on), the failed copy kept in this browser goes; deleting its conversation then stops it like any report being written", async () => {
  const { showRetried } = await import("../lib/data/report-retry");
  const { REPORT_DETAILS_CACHE_KEY } = await import("../lib/storageKeys");
  const client = new QueryClient();
  const owner = "user_1";
  const failedRow = row({ id: "rpt_f", status: "failed", run_id: "run_old", conversation_id: "conv_1", headline: "old" });
  client.setQueryData(workspaceKeys.reports(owner, "zh"), [failedRow, row({ id: "rpt_other" })]);
  client.setQueryData(workspaceKeys.report(owner, "rpt_f", "zh"), { kind: "product", oneOff: { ...failedRow, kind: "product", subject: "obsidian", report: { id: "old body" } } });
  const store = new Map<string, string>();
  const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
  store.set(REPORT_DETAILS_CACHE_KEY, JSON.stringify({ owner, entries: { "rpt_f:zh": { savedAt: 1, data: {} }, "rpt_other:zh": { savedAt: 1, data: {} } } }));

  showRetried(client, owner, { ...failedRow, kind: "product", subject: "obsidian", status: "generating", run_id: "run_new", queue_position: 2, created_at: "2026-12-09T12:00:00Z" }, storage);

  const rows = client.getQueryData<ReportRow[]>(workspaceKeys.reports(owner, "zh"))!;
  assert.deepEqual([rows[0].id, rows[0].status, rows[0].run_id, rows[0].queue_position, rows[0].headline], ["rpt_f", "generating", "run_new", 2, undefined]);
  // It keeps its place until the list is read again, even when the backend dates the new run.
  assert.equal(rows[0].created_at, failedRow.created_at);
  assert.equal(rows.length, 2);
  const detail = client.getQueryData<{ oneOff: { status: string; report?: unknown } }>(workspaceKeys.report(owner, "rpt_f", "zh"))!;
  assert.equal(detail.oneOff.status, "generating");
  assert.equal(detail.oneOff.report, undefined);
  assert.deepEqual(Object.keys(JSON.parse(store.get(REPORT_DETAILS_CACHE_KEY)!).entries), ["rpt_other:zh"]);

  // Being written again in conv_1: the delete dialog of conv_1 says it goes on.
  assert.deepEqual(liveReportsOf("conv_1", [], cachedReportRows(client, owner)), [{ id: "rpt_f", runId: "run_new" }]);
});

test("stop and generate again go through the same hook on rows, the detail page and the chat card; what the backend answers shows everywhere at once", async () => {
  const { readFileSync } = await import("node:fs");
  const path = await import("node:path");
  const read = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8");
  const history = read("components/daily-reports/report-history.tsx");
  const page = read("app/(workspace)/ask/page.tsx");
  const hook = read("hooks/use-report-actions.ts");
  assert.equal(history.match(/useReportActions\(/g)?.length, 2);
  assert.equal(page.match(/useReportActions\(/g)?.length, 1);
  assert.match(hook, /showReport\(client, owner, outcome\)/);
  assert.match(hook, /errorCode\(failure\) === "REPORT_NOT_RUNNING"/);
  assert.match(hook, /problem\.code === "REPORT_NOT_FAILED"/);
  assert.match(hook, /retryInPlace\(/);
  // Nothing creates a new report and deletes the old one any more.
  for (const file of [history, page, hook]) assert.doesNotMatch(file, /retryFailedReport|createReport\(/);
  // Gone meanwhile: the row is forgotten, the detail page leaves (only while it is still open).
  assert.match(history, /forgetGone\(mountedRef\.current\)/);
  assert.match(history, /setNotice\(\{ tone: "bad", text: t\.notFound \}\)/);
});

test("a retried report that fails again shows the new failure, still one row, and can be generated again when the backend says so", async () => {
  const { showRetried } = await import("../lib/data/report-retry");
  const { allows } = await import("../lib/api/report-list");
  const client = new QueryClient();
  const owner = "user_1";
  const failed = row({ id: "rpt_f", status: "failed", run_id: "run_1", conversation_id: "conv_1", subject: "obsidian" });
  client.setQueryData(workspaceKeys.reports(owner, "zh"), [failed]);
  showRetried(client, owner, { ...failed, kind: "product", subject: "obsidian", status: "generating", run_id: "run_2" }, undefined);
  // The next poll says it failed again: the row is failed with the new run, still one row, retryable again.
  client.setQueryData(workspaceKeys.reports(owner, "zh"), [{ ...failed, status: "failed", run_id: "run_2", failure_code: "TIMEOUT", actions: ["retry", "delete"] }]);
  const rows = client.getQueryData<ReportRow[]>(workspaceKeys.reports(owner, "zh"))!;
  assert.deepEqual(rows.map((r) => [r.id, r.status, r.run_id, r.failure_code]), [["rpt_f", "failed", "run_2", "TIMEOUT"]]);
  assert.equal(allows(rows[0], "retry"), true);
});
