import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient } from "@tanstack/react-query";
import { ApiError } from "../lib/api";
import type { ReportRow } from "../lib/api/report-list";
import { newRun, type ChatMessage } from "../lib/data/chat";
import { chatListKey } from "../lib/data/chat-list";
import { askAboutReport, cachedReportRows, dropConversationReports, liveReportsOf, readLiveReports, refreshChatList, showsAskAI } from "../lib/data/ask-about-report";
import { workspaceKeys } from "../lib/data/workspace-cache";
import { getDictionary } from "../lib/i18n";

// Owner's rule (2026-12-09): a report not done yet belongs to its conversation (they stop and are
// deleted together); a done one stands alone. "Ask AI" on a report opens its conversation, or a new one.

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

test("deleting a conversation takes its generating reports out of every cached Reports list at once (no more polling), keeps ready and failed ones, and reads the list again", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const owner = "user_1";
  const rows = [
    row({ id: "rpt_gen", status: "generating", conversation_id: "conv_1", run_id: "run_gen" }),
    row({ id: "rpt_ready", status: "ready", conversation_id: "conv_1" }),
    row({ id: "rpt_failed", status: "failed", conversation_id: "conv_1" }),
    row({ id: "rpt_else", status: "generating", conversation_id: "conv_2" }),
  ];
  client.setQueryData(workspaceKeys.reports(owner, "zh"), rows);
  client.setQueryData(workspaceKeys.reports(owner, "en"), rows);
  client.setQueryData(workspaceKeys.report(owner, "rpt_gen", "zh"), { kind: "product" });
  client.setQueryData(workspaceKeys.report(owner, "rpt_ready", "zh"), { kind: "product" });
  // Another account's list is never touched.
  client.setQueryData(workspaceKeys.reports("user_2", "zh"), rows);
  const invalidated: unknown[] = [];
  const original = client.invalidateQueries.bind(client);
  client.invalidateQueries = ((filters?: Parameters<typeof original>[0]) => {
    invalidated.push(filters?.queryKey);
    return original(filters);
  }) as typeof client.invalidateQueries;

  // A card in the open conversation that the list does not have yet (started a moment ago) counts too.
  const messages: ChatMessage[] = [{ id: "m1", role: "report", kind: "market", subject: "x", reportId: "rpt_card", runId: "run_card", ...newRun() }];
  const dropped = dropConversationReports(client, owner, "conv_1", messages);
  assert.deepEqual(dropped.map((r) => r.id).sort(), ["rpt_card", "rpt_gen"]);
  for (const locale of ["zh", "en"]) {
    assert.deepEqual(client.getQueryData<ReportRow[]>(workspaceKeys.reports(owner, locale))?.map((r) => r.id), ["rpt_ready", "rpt_failed", "rpt_else"]);
  }
  assert.equal(client.getQueryData(workspaceKeys.report(owner, "rpt_gen", "zh")), undefined);
  assert.notEqual(client.getQueryData(workspaceKeys.report(owner, "rpt_ready", "zh")), undefined);
  assert.equal(client.getQueryData<ReportRow[]>(workspaceKeys.reports("user_2", "zh"))?.length, 4);
  assert.deepEqual(invalidated, [workspaceKeys.reportsAll(owner)]);
  // Nothing more to take out the second time.
  assert.deepEqual(dropConversationReports(client, owner, "conv_1"), []);
  // Signed out: nothing happens.
  assert.deepEqual(dropConversationReports(client, "", "conv_2"), []);
  assert.equal(cachedReportRows(client, owner).length, 3);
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

test("Ask AI shows on a report once it is done (ready or failed), not while it is being written; demo builds unchanged", () => {
  assert.equal(showsAskAI({ status: "ready" }, false), true);
  assert.equal(showsAskAI({ status: "ready", conversation_id: "conv_1" }, false), true);
  assert.equal(showsAskAI({ status: "failed" }, false), true);
  assert.equal(showsAskAI({ status: "generating", conversation_id: "conv_1" }, false), false);
  // Demo: only a row with a conversation of its own, as before.
  assert.equal(showsAskAI({ status: "ready", conversation_id: "demo" }, true), false);
  assert.equal(showsAskAI({ status: "ready", conversation_id: "conv_1" }, true), true);
});

test("product names are not asked to start with a capital letter any more", () => {
  for (const locale of ["zh", "en"] as const) {
    const t = getDictionary(locale).dailyReports.create;
    assert.doesNotMatch(t.errors.INVALID.product, locale === "zh" ? /首字母大写/ : /capital/i);
    assert.match(t.placeholder.product, /obsidian/);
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
  assert.equal(history.match(/showsAskAI\(report\)/g)?.length, 2);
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
  assert.match(history, /disabled=\{asker\.asking !== null \|\| deleting \|\| retrying\}/);
  assert.match(history, /askDisabled=\{asker\.asking !== null\}/);
});

test("retrying a failed report: written in its conversation while it has one (visible or hidden alike), never the demo one", async () => {
  const { retryRequest, retryFailedReport } = await import("../lib/data/new-report");
  assert.deepEqual(retryRequest({ kind: "product", subject: " obsidian ", conversation_id: "conv_1" }, "req_1", "zh"), { kind: "product", subject: "obsidian", request_id: "req_1", locale: "zh", conversation_id: "conv_1" });
  // Its conversation is not known (gone, or never had one): sent without, the backend makes a new hidden one.
  assert.deepEqual(retryRequest({ kind: "market", subject: "AI video" }, "req_2"), { kind: "market", subject: "AI video", request_id: "req_2", locale: undefined });
  assert.equal("conversation_id" in retryRequest({ kind: "market", subject: "x", conversation_id: "demo" }, "req_3"), false);

  // Clicked twice: the same request id both times, so the backend makes one report; the old one is deleted, never the conversation.
  const made = new Map<string, { id: string; conversation_id?: string }>();
  const sent: unknown[] = [];
  const removed: string[] = [];
  const deps = {
    create: async (request: { request_id: string; conversation_id?: string }) => {
      sent.push(request);
      if (!made.has(request.request_id)) made.set(request.request_id, { id: `rpt_${made.size + 1}`, conversation_id: request.conversation_id ?? "conv_hidden_new" });
      return made.get(request.request_id)!;
    },
    remove: async (id: string) => {
      removed.push(id);
    },
  };
  const request = retryRequest({ kind: "product", subject: "obsidian", conversation_id: "conv_1" }, "req_same");
  const [a, b] = await Promise.all([retryFailedReport("rpt_old", request, deps), retryFailedReport("rpt_old", request, deps)]);
  assert.equal(a.id, b.id);
  assert.equal(made.size, 1);
  assert.equal(a.conversation_id, "conv_1");
  assert.ok(removed.every((id) => id === "rpt_old"));
  // Its conversation is gone: the backend writes it in a new (hidden) one instead of refusing.
  const elsewhere = await retryFailedReport("rpt_old2", retryRequest({ kind: "product", subject: "notion" }, "req_other"), deps);
  assert.equal(elsewhere.conversation_id, "conv_hidden_new");
});

test("a failed or deleted report card generated again further down the same conversation is not shown; the new card is", async () => {
  const { supersededReport } = await import("../lib/data/ask-about-report");
  const failed: ChatMessage = { id: "m1", role: "report", kind: "product", subject: "Obsidian", reportId: "rpt_old", ...newRun(), status: "failed" };
  const deleted: ChatMessage = { ...failed, id: "m1d", status: "done", deleted: true };
  const fresh: ChatMessage = { id: "m2", role: "report", kind: "product", subject: "obsidian ", reportId: "rpt_new", ...newRun() };
  const other: ChatMessage = { id: "m3", role: "report", kind: "market", subject: "obsidian", ...newRun() };
  assert.equal(supersededReport([failed, fresh], failed), true);
  assert.equal(supersededReport([deleted, fresh], deleted), true);
  assert.equal(supersededReport([failed, fresh], fresh), false);
  // Nothing newer of the same kind and subject: the failed card stays (it can still be retried).
  assert.equal(supersededReport([failed], failed), false);
  assert.equal(supersededReport([failed, other], failed), false);
  // A ready card is never hidden, even with a newer one.
  const ready: ChatMessage = { ...failed, id: "m0", status: "done" };
  assert.equal(supersededReport([ready, fresh], ready), false);
});

test("after a retry the conversation it was written in is read again when opened, and the Ask AI page hides superseded cards", async () => {
  const { readFileSync } = await import("node:fs");
  const path = await import("node:path");
  const read = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8");
  const history = read("components/daily-reports/report-history.tsx");
  assert.equal(history.match(/retryRequest\(report, /g)?.length, 2);
  assert.equal(history.match(/if \(created\.conversation_id\) reloadConversation\(created\.conversation_id\)/g)?.length, 2);
  const store = read("components/workspace/chat-store.tsx");
  assert.match(store, /\{ \.\.\.c, remote: true \}/);
  assert.match(read("app/(workspace)/ask/page.tsx"), /if \(supersededReport\(messages, message\)\) return null/);
});
