import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { QueryClient } from "@tanstack/react-query";
import type { Message, Run, RunEvent } from "../lib/api/agent";
import type { AnyReport, OneOffReport, ReportRow } from "../lib/api/report-list";
import { activeRunMessage, applyRunEvent, failRun, markReportsDeleted, messagesFromServer, newRun, runEventUpdate, type ChatMessage } from "../lib/data/chat";
import { askBlockedBy, cardView, currentRunId, isGenerating, missingBody, offerOpen, offerReopened, type CardView } from "../lib/data/report-card";
import { showReport } from "../lib/data/report-retry";
import { zh } from "../lib/i18n/zh";
import { newReportError } from "../lib/data/new-report";
import { ApiError } from "../lib/api";
import { workspaceKeys } from "../lib/data/workspace-cache";
import { getDictionary } from "../lib/i18n";

// The owner's skeleton (2026-12-09): a report lives from "Generate" until it is deleted; its state is
// the backend's, and the card in a conversation is only a window on it, the same as its row on the
// Reports page, with the same actions.

const base = { conversation_id: "conv_1", status: "completed", created_at: "2026-12-09T00:00:00Z" };
const msg = (sequence: number, rest: Partial<Message>): Message => ({ id: `msg_${sequence}`, sequence, role: "assistant", content: "", type: "text", ...base, ...rest });
const read = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8");

type ReportMessage = Extract<ChatMessage, { role: "report" }>;
const card = (over: Partial<ReportMessage> = {}): ReportMessage => ({ id: "card", role: "report", kind: "product", subject: "raycast.com", reportId: "rpt_1", runId: "run_1", ...newRun(), status: "done", ...over });
const oneOff = (over: Partial<OneOffReport> = {}): AnyReport => ({ kind: "product", oneOff: { id: "rpt_1", kind: "product", subject: "raycast.com", status: "ready", created_at: base.created_at, actions: ["delete", "ask_ai"], ...over } });
const body = { id: "rpt_1", kind: "product", query: "raycast.com" } as never;

/* ---------- Reading a conversation ---------- */

test("a report card carries the report as the backend read it with the conversation; null means deleted; none sent is left to the card's own read", () => {
  const messages = messagesFromServer([
    msg(1, { type: "report", run_id: "run_1", payload: { report_id: "rpt_1", kind: "product", subject: "raycast.com" }, report: { id: "rpt_1", kind: "product", subject: "raycast.com", status: "generating", queue_position: 3, actions: ["stop", "delete", 7 as never] } }),
    msg(2, { type: "report", run_id: "run_2", payload: { report_id: "rpt_2", kind: "market", subject: "AI video" }, report: null }),
    msg(3, { type: "report", run_id: "run_3", payload: { report_id: "rpt_3", kind: "market", subject: "AI video" } }),
    // Leniently read from the payload too; one naming another report is not taken.
    msg(4, { type: "report", run_id: "run_4", payload: { report_id: "rpt_4", kind: "market", subject: "x", report: { id: "rpt_4", status: "failed", failure_code: "TIMEOUT", actions: ["retry", "delete"] } } }),
    msg(5, { type: "report", run_id: "run_5", payload: { report_id: "rpt_5", kind: "market", subject: "x" }, report: { id: "rpt_other", status: "ready", actions: [] } }),
  ]);
  const [a, b, c, d, e] = messages as ReportMessage[];
  assert.deepEqual(a.snapshot, { id: "rpt_1", status: "generating", kind: "product", subject: "raycast.com", queue_position: 3, actions: ["stop", "delete"] });
  assert.equal(a.deleted, undefined);
  assert.equal(b.deleted, true);
  assert.equal(c.snapshot, undefined);
  assert.equal(c.deleted, undefined);
  assert.deepEqual([d.snapshot?.status, d.snapshot?.failure_code], ["failed", "TIMEOUT"]);
  assert.equal(e.snapshot, undefined);
  // The card's own run state never stands for the report: every saved card is a run this page did not follow.
  assert.ok(messages.every((m) => m.role === "report" && m.status === "done"));
});

test("a report offer is taken only when the backend names the report made from it (top-level report_id, or in its payload); none or deleted: it can be taken", () => {
  const offer = { kind: "product", subject: "raycast.com", estimate_credits: [20, 20], kinds: ["product", "market"] };
  const [taken, fromPayload, open, emptied] = messagesFromServer([
    msg(1, { type: "report_offer", payload: offer, report_id: "rpt_1" }),
    msg(2, { type: "report_offer", payload: { ...offer, report_id: "rpt_2" } }),
    msg(3, { type: "report_offer", payload: offer }),
    msg(4, { type: "report_offer", payload: offer, report_id: "" }),
  ]) as Extract<ChatMessage, { type: "offer" }>[];
  assert.equal(taken.reportId, "rpt_1");
  assert.equal(fromPayload.reportId, "rpt_2");
  assert.equal(offerOpen(taken), false);
  assert.equal(offerOpen(fromPayload), false);
  assert.equal(offerOpen(open), true);
  assert.equal(offerOpen(emptied), true);
  // The page no longer scans later messages for a report on the same subject.
  assert.doesNotMatch(read("app/(workspace)/ask/page.tsx"), /function offerTaken|answered=\{offerTaken/);
});

test("a report generated again (a new run) keeps its one card: the conversation's running report run adds no second card", () => {
  const saved = [msg(1, { type: "report", run_id: "run_1", payload: { report_id: "rpt_1", kind: "product", subject: "x" }, report: { id: "rpt_1", status: "generating", actions: ["stop"] } })];
  const run = { id: "run_2", status: "running", purpose: "report", report_kind: "product", subject: "x", report_id: "rpt_1" } as Run;
  assert.equal(activeRunMessage(run, saved), null);
  // No report id on the run: a card whose report is being written stands for it.
  assert.equal(activeRunMessage({ ...run, report_id: undefined }, saved), null);
  // A report run of another report, with no card yet (started a moment ago, before its message was read): shown.
  assert.ok(activeRunMessage({ ...run, report_id: "rpt_9" }, saved));
  // A reply run is unaffected.
  assert.ok(activeRunMessage({ ...run, purpose: "reply" }, saved));
});

/* ---------- Starting a report in the conversation ---------- */

test("the card names its report from the run's first event; the offer it came from is taken with it", () => {
  const start: ChatMessage[] = [
    { id: "offer", role: "ai", type: "offer", offer: { kind: "product", subject: "x", estimate_credits: [20, 20], kinds: [] }, kind: "product", starting: true },
    { id: "card", role: "report", kind: "product", subject: "x", offerId: "offer", ...newRun() },
  ];
  const created = { id: "1", type: "run.created", data: { run_id: "run_1", report_id: "rpt_1" } } as RunEvent;
  const after = applyRunEvent(start, "card", created);
  const [offer, report] = after as [Extract<ChatMessage, { type: "offer" }>, ReportMessage];
  assert.deepEqual([report.reportId, report.runId], ["rpt_1", "run_1"]);
  assert.deepEqual([offer.reportId, offer.starting], ["rpt_1", false]);
  assert.equal(offerOpen(offer), false);
  // A later event naming the report does not rename it.
  const later = applyRunEvent(after, "card", { id: "2", type: "run.completed", data: { report_id: "rpt_other" } } as RunEvent);
  assert.equal((later[1] as ReportMessage).reportId, "rpt_1");
  // A report id on any event works too (a backend that names it a little later).
  const late = applyRunEvent(start, "card", { id: "3", type: "run.queued", data: { run_id: "run_1", position: 2, report_id: "rpt_2" } as never } as RunEvent);
  assert.equal((late[1] as ReportMessage).reportId, "rpt_2");
});

test("a start refused before any report was made (no points, busy) opens the offer again and the card says why; nothing exists to stop", () => {
  const start: ChatMessage[] = [
    { id: "offer", role: "ai", type: "offer", offer: { kind: "product", subject: "x", estimate_credits: [20, 20], kinds: [] }, kind: "product", starting: true },
    { id: "card", role: "report", kind: "product", subject: "x", offerId: "offer", ...newRun() },
  ];
  const refused = failRun(start, "card", { code: "INSUFFICIENT_CREDITS", need: 20, balance: 3 });
  const [offer, report] = refused as [Extract<ChatMessage, { type: "offer" }>, ReportMessage];
  assert.equal(offerOpen(offer), true);
  assert.deepEqual(cardView(report), { kind: "refused", error: { code: "INSUFFICIENT_CREDITS", need: 20, balance: 3 } });
  // Starting again reuses the same card (no second card), takes the offer with it, and waits while the conversation is busy.
  assert.match(read("app/(workspace)/ask/page.tsx"), /onRetry=\{readOnly \|\| offerUsed \? undefined : \(\) => onGenerate\(message\.kind, message\.subject, \{ cardId: message\.id, offerId: message\.offerId \}\)\}/);
});

test("a start whose answer was lost (stream lost, offline, an unreadable failure) may have made a report: the card never starts again on its own, the offer waits, and the conversation is read again", () => {
  const start: ChatMessage[] = [
    { id: "offer", role: "ai", type: "offer", offer: { kind: "product", subject: "x", estimate_credits: [20, 20], kinds: [] }, kind: "product", starting: true },
    { id: "card", role: "report", kind: "product", subject: "x", offerId: "offer", ...newRun() },
  ];
  for (const code of ["STREAM_LOST", "OFFLINE", "generic"]) {
    const lost = failRun(start, "card", { code });
    const [offer, report] = lost as [Extract<ChatMessage, { type: "offer" }>, ReportMessage];
    assert.equal(offerOpen(offer), false, code);
    assert.deepEqual(cardView(report), { kind: "lost" }, code);
    assert.equal(askBlockedBy(lost), null, code);
  }
  for (const code of ["BUSY", "RATE_LIMITED", "MODEL_UNAVAILABLE"]) {
    const [offer, report] = failRun(start, "card", { code }) as [Extract<ChatMessage, { type: "offer" }>, ReportMessage];
    assert.equal(offerOpen(offer), true, code);
    assert.equal(cardView(report).kind, "refused", code);
  }
  const page = read("app/(workspace)/ask/page.tsx");
  assert.match(page, /view\.kind === "lost"[\s\S]*?onClick=\{onReloadChat\}[\s\S]*?ta\.readChatAgain/);
  assert.match(page, /onReloadChat=\{\(\) => \{[\s\S]{0,300}?reloadConversation\(active\.id\)\s*\}\}/);
  const zh = getDictionary("zh").ask;
  assert.equal(zh.reportStartLost, "没收到这份报告的结果，它可能已经开始生成。重新读取对话，看看它现在的情况。");
  assert.ok(getDictionary("en").ask.readChatAgain);
});

test("a start whose run was made (run.created came) but no event named the report is never 'refused': it may exist, so no second report from the card or the offer", () => {
  const start: ChatMessage[] = [
    { id: "offer", role: "ai", type: "offer", offer: { kind: "product", subject: "x", estimate_credits: [20, 20], kinds: [] }, kind: "product", starting: true },
    { id: "card", role: "report", kind: "product", subject: "x", offerId: "offer", ...newRun(), runId: "run_1" },
  ];
  const failed = failRun(start, "card", { code: "QUEUE_TIMEOUT" });
  const [offer, report] = failed as [Extract<ChatMessage, { type: "offer" }>, ReportMessage];
  assert.equal(offerOpen(offer), false);
  assert.deepEqual(cardView(report), { kind: "lost" });
});

test("a saved card sent without the report's state is being read: it blocks nothing and offers View report", () => {
  const m = card({ status: "done", snapshot: undefined, report: undefined });
  assert.deepEqual(cardView(m), { kind: "loading" });
  assert.equal(askBlockedBy([m]), null);
  assert.match(read("app/(workspace)/ask/page.tsx"), /view\.kind === "loading"\) return line\([^\n]*ta\.loadingReport, viewLink\)/);
});

test("a refused card is not started again once its offer was used since; reloading the conversation waits while something is being written", () => {
  const page = read("app/(workspace)/ask/page.tsx");
  assert.match(page, /const offerUsed = Boolean\(offer && offer\.role === "ai" && offer\.type === "offer" && \(offer\.reportId \|\| offer\.starting\)\)/);
  assert.match(page, /onRetry=\{readOnly \|\| offerUsed \? undefined/);
  assert.match(page, /onClick=\{onReloadChat\} disabled=\{blocked \|\| /);
});

test("a status this page does not know (old data) shows as is with its link and blocks nothing", () => {
  const m = card({ snapshot: { id: "rpt_1", kind: "product", subject: "x", status: "archived" as never, actions: ["delete"] } });
  assert.deepEqual(cardView(m), { kind: "unknown" });
  assert.deepEqual(cardView(card(), { data: oneOff({ status: "paused" as never }) }), { kind: "unknown" });
  assert.equal(askBlockedBy([m]), null);
  assert.match(read("app/(workspace)/ask/page.tsx"), /view\.kind === "unknown"\) return line\(null, ta\.reportUnknownState, viewLink\)/);
});

test("a report deleted on the Reports page: its card says so and its offer can be taken again", () => {
  const messages: ChatMessage[] = [
    { id: "offer", role: "ai", type: "offer", offer: { kind: "product", subject: "x", estimate_credits: [20, 20], kinds: [] }, kind: "product", reportId: "rpt_1" },
    card(),
  ];
  const after = markReportsDeleted(messages, [{ id: "rpt_1" }]);
  assert.equal(offerOpen(after[0] as Extract<ChatMessage, { type: "offer" }>), true);
  assert.deepEqual(cardView(after[1] as ReportMessage), { kind: "deleted" });
});

test("a report deleted elsewhere (written, stopped or being written): no 「已删除」, its offer back as if none was made (task #52)", () => {
  const offer = { id: "offer", role: "ai", type: "offer", offer: { kind: "product", subject: "Vercel", estimate_credits: [20, 20], kinds: [] }, kind: "product", reportId: "rpt_1" } as Extract<ChatMessage, { type: "offer" }>;
  const report = card();
  const messages: ChatMessage[] = [offer, report];
  for (const status of ["ready", "canceled", "generating"] as const) {
    const shown = card({ snapshot: { id: "rpt_1", status, actions: ["delete"] } });
    const all: ChatMessage[] = [offer, shown];
    assert.equal(offerReopened(offer, all, new Map([[shown.id, cardView(shown)]])), false, status);
    // Deleted whatever it was: the report read by id is gone (404), or the conversation says so (report: null).
    assert.equal(offerReopened(offer, all, new Map([[shown.id, cardView(shown, { data: null })]])), true, status);
    assert.equal(offerReopened(offer, all, new Map([[shown.id, cardView({ ...shown, deleted: true })]])), true, status);
  }
  // Read by id: no such report any more (404).
  const gone = new Map<string, CardView>([[report.id, cardView(report, { data: null })]]);
  assert.equal(offerReopened(offer, messages, gone), true);
  assert.equal(offerReopened({ ...offer, starting: true }, messages, gone), false);
  assert.equal(offerReopened({ ...offer, reportId: undefined }, messages, gone), false);
  const page = read("app/(workspace)/ask/page.tsx");
  assert.match(page, /if \(props\.view\?\.kind === "deleted"\) return generateAgainCard\(messages, message\) \? <GenerateAgainCard \{\.\.\.props\} message=\{message\} \/> : null/);
  assert.match(page, /if \(!offerOpen\(message\) && !offerReopened\(message, messages, views\)\) return null/);
  assert.ok(!page.includes("reportDeleted"));
  assert.equal("reportDeleted" in zh.ask, false);
});

/* ---------- The card: one cell of the owner's table each ---------- */

test("queued and generating: Stop only when the backend allows it; the place in the queue is the report's", () => {
  const queued = cardView(card({ snapshot: { id: "rpt_1", status: "generating", queue_position: 4, actions: ["stop", "delete"] } }));
  assert.deepEqual(queued, { kind: "report", status: "generating", queuePosition: 4, actions: ["stop", "delete"] });
  assert.equal(isGenerating(queued), true);
  // Read by id since: started (no place), still allowed to stop.
  const writing = cardView(card({ snapshot: { id: "rpt_1", status: "generating", queue_position: 4, actions: ["stop"] } }), { data: oneOff({ status: "generating", actions: ["stop", "delete"] }) });
  assert.deepEqual(writing, { kind: "report", status: "generating", actions: ["stop", "delete"] });
});

test("ready: the report (its body read by id); a body that cannot be read is read again, never generated again", () => {
  const ready = cardView(card({ snapshot: { id: "rpt_1", status: "ready", actions: ["delete", "ask_ai"] } }), { data: oneOff({ report: body }) });
  assert.deepEqual(ready, { kind: "report", status: "ready", actions: ["delete", "ask_ai"], body });
  // Reading it failed (a 500, offline): not "failed", no "try again" that would generate it again.
  const unread = cardView(card({ snapshot: { id: "rpt_1", status: "ready", actions: ["delete"] } }), { data: undefined, error: true });
  assert.deepEqual(unread, { kind: "report", status: "ready", actions: ["delete"], bodyError: true });
  // Nothing known at all and the read failed: read it again.
  assert.deepEqual(cardView(card(), { data: undefined, error: true }), { kind: "unreadable" });
  // The page offers "Load again" (a read) for both, never onGenerate.
  const page = read("app/(workspace)/ask/page.tsx");
  const view = page.slice(page.indexOf("function ReportMessageView"), page.indexOf("function CardActionError"));
  const unreadable = view.slice(view.indexOf('view.kind === "unreadable"'), view.indexOf('view.kind === "refused"'));
  assert.match(unreadable, /onReread\(reportId\)/);
  assert.doesNotMatch(unreadable, /onGenerate|acts\.retry/);
  // Opening a conversation no longer reads report bodies (and turns a failed read into "failed").
  assert.doesNotMatch(read("lib/data/open-conversation.ts"), /getReport|status: 'failed'/);
});

test("stopped and failed: Generate again when the backend allows it; why it failed is the backend's failure_code", () => {
  const stopped = cardView(card({ snapshot: { id: "rpt_1", status: "canceled", actions: ["retry", "delete"] } }));
  assert.deepEqual(stopped, { kind: "report", status: "canceled", actions: ["retry", "delete"] });
  const failed = cardView(card(), { data: oneOff({ status: "failed", failure_code: "QUEUE_TIMEOUT", actions: ["retry", "delete"] }) });
  assert.deepEqual(failed, { kind: "report", status: "failed", actions: ["retry", "delete"], failureCode: "QUEUE_TIMEOUT" });
  // Old data without a code.
  assert.equal((cardView(card({ snapshot: { id: "rpt_1", status: "failed", actions: [] } })) as Extract<CardView, { kind: "report" }>).failureCode, "generic");
});

test("the report read by id wins over the snapshot read with the conversation (stopped or generated again elsewhere)", () => {
  const snapshot = { id: "rpt_1", status: "failed", actions: ["retry", "delete"] };
  const again = cardView(card({ snapshot }), { data: oneOff({ status: "generating", actions: ["stop", "delete"] }) });
  assert.equal(again.kind === "report" && again.status, "generating");
  // 404 when read: deleted, whatever the snapshot said.
  assert.deepEqual(cardView(card({ snapshot }), { data: null }), { kind: "deleted" });
  // A daily report never stands for a card's report.
  assert.deepEqual(cardView(card({ snapshot }), { data: { kind: "daily", daily: {} as never } }), { kind: "report", status: "failed", actions: ["retry", "delete"], failureCode: "generic" });
});

test("a run this page follows only shows progress until the report is read; when it ends, the report read again settles it", () => {
  // Following, nothing read yet: being written, no actions yet (Stop waits for the report).
  assert.deepEqual(cardView(card({ ...newRun(), queuePosition: 2 })), { kind: "report", status: "generating", actions: [], queuePosition: 2 });
  // The run said failed, the report (not read again yet) still says generating: the report wins.
  const failedRun = card({ status: "failed", error: { code: "PROVIDER_ERROR" }, snapshot: { id: "rpt_1", status: "generating", actions: ["stop"] } });
  assert.equal((cardView(failedRun) as Extract<CardView, { kind: "report" }>).status, "generating");
  // An unknown status from the backend is not shown as anything it is not (and does not hold the input).
  assert.deepEqual(cardView(card({ snapshot: { id: "rpt_1", status: "archived", actions: [] } })), { kind: "unknown" });
  // When the run ends, the cards read their reports again.
  assert.match(read("components/workspace/chat-store.tsx"), /if \(kind === "report"\) void client\.invalidateQueries\(\{ queryKey: \["workspace", owner, "report"\] \}\)/);
});

test("the run a card follows is the one a fresh read of the report names (generated again elsewhere: a new run); before that read, none", () => {
  const m = card({ runId: "run_1" });
  assert.equal(currentRunId(m, { data: oneOff({ status: "generating", run_id: "run_2" }) }), "run_2");
  // The card's own run may be the first one, long over: it is not replayed as if it were current.
  assert.equal(currentRunId(m, { data: undefined }), undefined);
  assert.equal((cardView(m, { data: oneOff({ status: "generating", run_id: "run_2" }) }) as Extract<CardView, { kind: "report" }>).runId, "run_2");
});

test("following a card's run: only on the conversation as the backend has it, never this browser's copy shown while it loads; a run is skipped only once it is really read", () => {
  const page = read("app/(workspace)/ask/page.tsx");
  // Writing into the browser's copy made an empty conversation that the backend's messages never replaced.
  assert.match(page, /const toFollow = \(liveActive\?\.messages \?\? \[\]\)/);
  assert.match(page, /const activeConversation = liveActive\?\.id/);
  // A card still reading an earlier run is let finish; the new run is read after (not marked read and lost).
  assert.match(page, /isFollowing\(m\.id\) \? \(m\.runId \?\? ""\) : "-"/);
  assert.match(page, /if \(reading !== "-"\) \{\s*if \(reading === runId\) followed\.current\.set\(runId, activeConversation\)\s*continue/);
});

/* ---------- The conversation's input ---------- */

test("step two: a report being written takes nothing from its conversation; only a reply being written holds the box, Send and the follow-ups", () => {
  const reply: ChatMessage = { id: "r", role: "ai", type: "text", text: "", sources: [], ...newRun() };
  const generating = card({ snapshot: { id: "rpt_1", status: "generating", actions: ["stop"] } });
  const following = card({ id: "c3", reportId: "rpt_3", ...newRun() });
  const starting = card({ id: "c4", reportId: undefined, ...newRun() });
  const ready = card({ id: "c2", reportId: "rpt_2", snapshot: { id: "rpt_2", status: "ready", actions: [] } });
  assert.equal(askBlockedBy([reply, ready]), "reply");
  // Reports queued, being written, followed live or just clicked: the conversation goes on.
  assert.equal(askBlockedBy([generating, following, starting, ready]), null);
  // A reply and a report at once: only the reply holds it.
  assert.equal(askBlockedBy([generating, reply]), "reply");

  const page = read("app/(workspace)/ask/page.tsx");
  assert.match(page, /const blockedBy = active \? askBlockedBy\(active\.messages\) : null/);
  assert.match(page, /disabled=\{blockedBy !== null \|\| showingCached \|\| guestAskBusy\}/);
  assert.match(page, /disabled=\{!ready \|\| !draft\.trim\(\) \|\| draftTooLong \|\| showingCached \|\| blockedBy !== null \|\| guestAskBusy\}/);
  assert.match(page, /readOnly=\{props\.readOnly \|\| props\.blocked\}/);
  assert.match(page, /\{ta\.waitReply\}/);
  // "Generate report" is not held back by a reply or a report being written; only by the browser's copy shown while loading.
  const offer = page.slice(page.indexOf("function OfferCard"), page.indexOf("function OfferCard") + 3000);
  assert.doesNotMatch(offer, /blocked/);
  // The card's own buttons neither: generate again, try again, stop.
  const view = page.slice(page.indexOf("function ReportMessageView"), page.indexOf("function CardActionError"));
  assert.match(view, /view\.actions\.includes\("retry"\) && acted && !readOnly \? \(/);
  assert.match(view, /disabled=\{busy\} className/);
  assert.match(view, /onRetry=\{readOnly \|\| offerUsed \? undefined/);
  assert.doesNotMatch(page, /waitReport|regenerateWait/);
  // The two Stops each stop their own: the one by the box the reply's run, the card's the report.
  assert.match(page, /onClick=\{\(\) => void stop\(runningReply\.runId\)\}/);
  assert.match(view, /acts\.stop\(acted\)/);
  for (const locale of ["zh", "en"] as const) {
    const ask = getDictionary(locale).ask as Record<string, unknown>;
    assert.match(String(ask.waitReply), locale === "zh" ? /回答/ : /reply/);
    assert.equal(ask.waitReport, undefined);
    assert.equal(ask.regenerateWaitReport, undefined);
  }
  assert.equal((getDictionary("zh").dailyReports.list as Record<string, unknown>).retryBusy, undefined);
});

test("step two: reloading a conversation waits only for a reply being written; report cards being written are read again with it", () => {
  const store = read("components/workspace/chat-store.tsx");
  assert.match(store, /const replying = \(messages: ChatMessage\[\]\) => messages\.some\(\(m\) => isReplyRunMessage\(m\) && m\.status === "running"\)/);
  assert.match(store, /runs\.current\.drop\(id, "report"\)/);
  // The queue line polled for a run far back is the reply's (a report's place comes with the report).
  assert.match(read("app/(workspace)/ask/page.tsx"), /runningReply\?\.runId && \(runningReply\.queuePosition \?\? 0\) > FAR_IN_QUEUE/);
});

/* ---------- One report, shown the same everywhere ---------- */

test("stopped or generated again: the answer shows at once on its row, on every loaded page, and on its detail (the entry its card reads)", () => {
  const client = new QueryClient();
  const owner = "user_1";
  const generating: ReportRow = { id: "rpt_1", kind: "product", subject: "x", status: "generating", queue_position: 2, actions: ["stop", "delete"], created_at: "2026-12-01T00:00:00Z" };
  client.setQueryData(workspaceKeys.reports(owner, "zh"), [generating]);
  client.setQueryData(workspaceKeys.reportsMore(owner, "zh"), [{ ...generating, id: "rpt_2" }]);
  client.setQueryData(workspaceKeys.report(owner, "rpt_1", "zh"), oneOff({ status: "generating", queue_position: 2, actions: ["stop", "delete"] }));
  showReport(client, owner, { id: "rpt_1", kind: "product", subject: "x", status: "canceled", actions: ["retry", "delete"], created_at: "2026-12-09T00:00:00Z" }, undefined);
  const row = client.getQueryData<ReportRow[]>(workspaceKeys.reports(owner, "zh"))![0];
  assert.deepEqual([row.status, row.queue_position, row.actions, row.created_at], ["canceled", undefined, ["retry", "delete"], "2026-12-01T00:00:00Z"]);
  const detail = client.getQueryData<AnyReport>(workspaceKeys.report(owner, "rpt_1", "zh"))!;
  assert.ok(detail.kind !== "daily");
  assert.deepEqual([detail.oneOff.status, detail.oneOff.queue_position, detail.oneOff.actions], ["canceled", undefined, ["retry", "delete"]]);
  // Another report on a later page is untouched.
  assert.equal(client.getQueryData<ReportRow[]>(workspaceKeys.reportsMore(owner, "zh"))![0].status, "generating");
  // The card reads that same entry.
  assert.match(read("hooks/use-report-cards.ts"), /queryKey: workspaceKeys\.report\(owner, id, locale\)/);
});

test("the Reports page and its detail show Stop and the stopped state; nothing is read from run events any more", () => {
  const history = read("components/daily-reports/report-history.tsx");
  assert.match(history, /if \(status === "canceled"\) return <Tag>\{t\.list\.stopped\}<\/Tag>/);
  assert.match(history, /report\.status === "canceled"\s*\? t\.list\.stoppedText/);
  assert.match(history, /report\.status === "canceled" \? \(\s*<EmptyState title=\{t\.list\.stopped\} text=\{t\.list\.stoppedText\}/);
  assert.equal(history.match(/onSelect=\{onStop\}/g)?.length, 1);
  assert.match(history, /onClick=\{\(\) => act\("stop"\)\}/);
  assert.doesNotMatch(history, /reportFailure|useFailureText|resumeRun/);
  assert.doesNotMatch(read("lib/api/report-list.ts"), /resumeRun|isQueueTimeout/);
});

test("why a report failed, in both languages: the backend's code; a queue turn with no points left says so honestly; an unknown or retired code reads as a general failure", () => {
  for (const locale of ["zh", "en"] as const) {
    const list = getDictionary(locale).dailyReports.list;
    assert.equal(typeof list.failure.QUEUE_TIMEOUT, "string");
    assert.match(list.failure.INSUFFICIENT_CREDITS, locale === "zh" ? /排队轮到.*点数.*没有开始/ : /turn in the queue.*not enough points.*did not start/);
    // A report written is always delivered now: no words for failing at delivery, so it reads as a general failure.
    assert.equal(list.failure.INSUFFICIENT_CREDITS_AT_DELIVERY, undefined);
    assert.equal(typeof list.stopped, "string");
    assert.equal(typeof list.stoppedText, "string");
    assert.equal(typeof list.stop, "string");
    assert.equal(typeof list.stopFailed, "string");
    const ask = getDictionary(locale).ask;
    for (const key of ["reportStopped", "viewReport", "regenerate", "reportUnreadable", "readAgain", "loadingReport"] as const) assert.equal(typeof ask[key], "string", key);
  }
  // The card and the rows use the same words for why it failed.
  const page = read("app/(workspace)/ask/page.tsx");
  assert.match(page, /list\.failedWith\(list\.failure\[code\]\)/);
});

test("the chat card's buttons follow the backend's actions: Stop, Generate again, View report", () => {
  const page = read("app/(workspace)/ask/page.tsx");
  const view = page.slice(page.indexOf("function ReportMessageView"), page.indexOf("function CardActionError"));
  assert.match(view, /view\.actions\.includes\("stop"\)/);
  assert.match(view, /view\.actions\.includes\("retry"\)/);
  assert.match(view, /acts\.stop\(acted\)/);
  assert.match(view, /acts\.retry\(acted\)/);
  // Never the old way of starting a new report from a failed card, nor stopping a run instead of the report.
  assert.doesNotMatch(view, /onRetry=\{readOnly \? undefined : \(\) => onGenerate\(message\.kind, message\.subject\)\}/);
  assert.doesNotMatch(view, /cancelRun/);
  // Generate again in place whenever the backend allows it (step two: nothing in the conversation holds it).
  assert.match(view, /view\.actions\.includes\("retry"\) && acted && !readOnly \? \(/);
  assert.doesNotMatch(view, /regenerateNote|blockedBy/);
  // A demo build has no report to stop until it is delivered: only there does the card stop its run.
  assert.match(view, /const demoStop = DEMO_MODE && !canStop && following && message\.runId && !readOnly \? \(\) => onStop\(message\.runId\) : undefined/);
  assert.equal(view.match(/onStop\(message\.runId\)/g)?.length, 1);
  assert.match(page, /href=\{`\/reports\/\$\{encodeURIComponent\(reportId\)\}`\}/);
  // View report also while the body loads, or when it could not be read.
  assert.match(view, /\{ta\.loadingReport\}\s*<\/p>\s*\{viewLink\}/);
  assert.match(view, /\{view\.kind === "report" && viewLink\}/);
});

test("stopping or generating again that gets no answer (timeout, network, 5xx) reads the report again, so the card and row show what the backend did", () => {
  const hook = read("hooks/use-report-actions.ts");
  assert.match(hook, /const isRefusal = \(failure: unknown\) => failure instanceof ApiError && failure\.status >= 400 && failure\.status < 500/);
  assert.match(hook, /if \(!isRefusal\(failure\)\) void readAfterNoAnswer\(problem\)/);
  assert.match(hook, /if \(!refused\) void readAfterNoAnswer\(shown\)/);
  // Every unanswered retry keeps its request id (a timeout, the network, a 5xx); only a refusal drops it.
  assert.match(hook, /const refused = isRefusal\(failure\)\s*if \(refused\) requestIds\.current\.delete\(report\.id\)/);
  // The "did not work" message goes once the read shows it went through after all.
  assert.match(hook, /const done = problem\.action === "stop" \? status !== undefined && status !== "generating" : status === "generating" \|\| status === "ready"/);
  assert.match(hook, /setError\(\(now\) => \(now === problem \? null : now\)\)/);
  // Only what was read again just now counts (an old visit's entry says nothing), and the Reports list's row counts too.
  assert.match(hook, /const status = owner \? freshStatus\(client, owner, problem\.id, since\) : undefined/);
  assert.match(hook, /query\.state\.dataUpdatedAt >= since && data && data\.kind !== "daily"/);
  assert.match(hook, /workspaceKeys\.reportsAll\(owner\)[\s\S]*?const row = \(query\.state\.data as ReportRow\[\]\)\.find\(\(r\) => r\.id === id\)/);
  // A retry with no answer is sent again with the same request id, unless the report has had a run since (that retry started).
  assert.match(hook, /const requestId = kept && kept\.run === report\.run_id \? kept\.id : newRequestId\(\)/);
  assert.match(read("app/(workspace)/ask/page.tsx"), /run_id: \(view\.kind === "report" && view\.runId\) \|\| message\.runId/);
});

test("the delete dialog does not trust a card's saved snapshot (it may have been stopped since): only a card read live settles it, else the latest reads", () => {
  const list = read("components/workspace/chat-list.tsx");
  assert.match(list, /const streaming = conversation\.messages\.some\(\(m\) => m\.role === "report" && !m\.deleted && m\.status === "running"\)/);
  assert.doesNotMatch(list, /liveReportsOf\(conversation\.id, conversation\.messages, \[\]\)/);
});

test("step two: the Reports page's Generate again is not held back by the report's conversation; an older backend's BUSY reads plainly and opens the conversation only through the backend", () => {
  const history = read("components/daily-reports/report-history.tsx");
  assert.doesNotMatch(history, /retryBusy/);
  assert.match(history, /: t\.create\.errors\[error\.code\]\s*\/\/ Generating again is not held back by its conversation any more \(step two\)/);
  // Any way to its conversation goes through POST /reports/:id/conversation (a hidden one is shown
  // that way), never by the row's or the error's conversation id.
  assert.doesNotMatch(history, /busyChat/);
  const notice = history.slice(history.indexOf("function RetryErrorNotice("), history.indexOf("function RetryErrorNotice(") + 2500);
  assert.doesNotMatch(notice, /\/ask\?c=|<Link|conversationId/);
  assert.match(history, /\{error\.code === "BUSY" && onOpenChat && \(\s*<button type="button" onClick=\{onOpenChat\}/);
  // The list asks with the row as listed (its conversation_id only for a backend without the POST).
  assert.match(history, /const row = failedAct && history\.reports\.find\(\(r\) => r\.id === failedAct\.id\)\s*if \(row\) void asker\.ask\(row, \(\) => forgetGone\(row\)\)/);
  // New report: an older backend's BUSY names no report, so no way to a conversation by its id.
  const dialog = read("components/daily-reports/new-report-dialog.tsx");
  assert.doesNotMatch(dialog, /\/ask\?c=|failure\.conversationId/);
  assert.match(history, /onOpenChat=\{\(\) => void asker\.ask\(report, forgetGone\)\}/);
  // BUSY copy names only an answer (a report never holds its conversation now).
  const copy = read("lib/i18n/daily-reports.ts");
  assert.doesNotMatch(copy, /报告或|another report or answer/);
  assert.match(copy, /BUSY: '它所在的对话里还有回答在生成。等回答完成后再试。'/);
});

test("a card whose report is ready but read without its body does not spin forever: a failed read, then Could not load and Load again", () => {
  assert.equal(missingBody(oneOff({ status: "ready" })), true);
  assert.equal(missingBody(oneOff({ status: "ready", report: body })), false);
  assert.equal(missingBody(oneOff({ status: "generating" })), false);
  assert.equal(missingBody(null), false);
  // The read fails (retried as any read), so the card shows the read problem, never a spinner, never generates.
  const m = card({ snapshot: { id: "rpt_1", kind: "product", subject: "x", status: "ready", actions: ["delete"] } });
  assert.deepEqual(cardView(m, { data: undefined, error: true }), { kind: "report", status: "ready", actions: ["delete"], bodyError: true });
  assert.match(read("hooks/use-report-cards.ts"), /if \(missingBody\(read\)\) throw new ReportBodyMissing\(id\)/);
});

test("the contract the docs pin down: snapshot only top-level on report messages, offer report_id only top-level (empty string when none), active_run is a reply only (an older backend's report run there names its report)", () => {
  const docs = read("docs/frontend-api.md");
  assert.match(docs, /\*\*只在\*\* `…\/messages` 每条 `report` 消息的\*\*顶层\*\* `report` 字段/);
  assert.match(docs, /`report_id` \*\*只放消息顶层\*\*（不放进 `payload`）[^\n]*空字符串 `""`/);
  // Step two: active_run is a reply only; an older backend's report run there still names its report.
  assert.match(docs, /`active_run` \*\*只表示回答\*\*（第二步）/);
  assert.match(docs, /旧后端仍可能把报告运行放进 `active_run`：带 `report_id` 时/);
  assert.doesNotMatch(docs, /也认 `payload\.report/);
  // The frontend still reads the payload leniently (older data).
  const offer = messagesFromServer([msg(1, { type: "report_offer", payload: { kind: "product", subject: "x", report_id: "" }, report_id: "" } as never)])[0];
  assert.equal((offer as Extract<ChatMessage, { type: "offer" }>).reportId || undefined, undefined);
});

test("step two: reloading a conversation reads its report cards being written again (their runs are forgotten as followed)", () => {
  const page = read("app/(workspace)/ask/page.tsx");
  assert.match(page, /const followed = useRef\(new globalThis\.Map<string, string>\(\)\)/);
  assert.match(page, /onReloadChat=\{\(\) => \{\s*\/\/[^\n]*\n\s*for \(const \[runId, conversationId\] of followed\.current\) if \(conversationId === active\.id\) followed\.current\.delete\(runId\)\s*reloadConversation\(active\.id\)/);
  assert.match(page, /followed\.current\.set\(runId, activeConversation\)/);
  assert.doesNotMatch(page, /followed\.current\.add\(/);
});

test("step two: an older backend's BUSY naming a report's run offers no reply stop; a card's refused Generate again does not say send", () => {
  const page = read("app/(workspace)/ask/page.tsx");
  assert.match(page, /const reportRun = error\.code === "BUSY" && Boolean\(error\.runId\) && Boolean\(conversations\.find\(\(c\) => c\.id === searchParams\.get\("c"\)\)\?\.messages\.some\(\(m\) => m\.role === "report" && m\.runId === error\.runId\)\)/);
  assert.match(page, /\{error\.code === "BUSY" && error\.runId && !reportRun && \(/);
  assert.match(page, /problem\.code === "BUSY" \|\| problem\.code === "REPORT_SUBJECT_GENERATING"\s*\? t\.dailyReports\.create\.errors\[problem\.code\]/);
});

test("step two: generating a subject already being written here hands back that report: no second card, the offer names it", () => {
  const before: ChatMessage[] = [
    { id: "card_1", role: "report", kind: "product", subject: "linear.app", reportId: "rpt_1", ...newRun(), runId: "run_1" },
    { id: "offer_2", role: "ai", type: "offer", offer: { kind: "product", subject: "linear.app", kinds: [] } as never, kind: "product", starting: true },
    { id: "card_2", role: "report", kind: "product", subject: "linear.app", offerId: "offer_2", ...newRun() },
  ];
  const after = applyRunEvent(before, "card_2", { id: "1", type: "run.created", data: { run_id: "run_1", conversation_id: "conv_1", report_id: "rpt_1" } } as RunEvent);
  assert.deepEqual(after.map((m) => m.id), ["card_1", "offer_2"]);
  const offer = after[1] as Extract<ChatMessage, { type: "offer" }>;
  assert.equal(offer.reportId, "rpt_1");
  assert.equal(offer.starting, false);
  // Later events of that stream land nowhere.
  assert.equal(applyRunEvent(after, "card_2", { id: "2", type: "run.started", data: { run_id: "run_1" } } as RunEvent), after);
  // A new report (another id) keeps its card.
  const fresh = applyRunEvent(before, "card_2", { id: "1", type: "run.created", data: { run_id: "run_2", conversation_id: "conv_1", report_id: "rpt_2" } } as RunEvent);
  assert.deepEqual(fresh.map((m) => [m.id, m.role === "report" ? m.reportId : undefined]), [["card_1", "rpt_1"], ["offer_2", undefined], ["card_2", "rpt_2"]]);
});

test("step two: a handed-back report's dropped card stops reading its run, decided on the latest messages (two starts answered in one go)", () => {
  const store = read("components/workspace/chat-store.tsx");
  assert.match(store, /updateConversation\(conversationId, runEventUpdate\(messageId, event, \(\) => queueMicrotask\(\(\) => runs\.current\.stop\(messageId\)\)\)\)/);
  assert.doesNotMatch(store, /handedBack|customRef\.current\.find\(\(c\) => c\.id === conversationId\)\?\.messages/);
  // Two offers of one subject generated at once: both run.created land before any render. The updates
  // run one after the other on the latest messages (as React applies queued updaters).
  const offer = (id: string): ChatMessage => ({ id, role: "ai", type: "offer", offer: { kind: "product", subject: "linear.app", kinds: [] } as never, kind: "product", starting: true });
  const card = (id: string, offerId: string): ChatMessage => ({ id, role: "report", kind: "product", subject: "linear.app", offerId, ...newRun() });
  const shown: ChatMessage[] = [offer("o1"), card("c1", "o1"), offer("o2"), card("c2", "o2")];
  const created = { id: "1", type: "run.created", data: { run_id: "run_1", conversation_id: "conv_1", report_id: "rpt_1" } } as RunEvent;
  const gone: string[] = [];
  const queued = [runEventUpdate("c1", created, () => gone.push("c1")), runEventUpdate("c2", created, () => gone.push("c2"))];
  const latest = queued.reduce((messages, update) => update(messages), shown);
  assert.deepEqual(gone, ["c2"]);
  assert.deepEqual(latest.map((m) => m.id), ["o1", "c1", "o2"]);
  assert.equal((latest[2] as Extract<ChatMessage, { type: "offer" }>).reportId, "rpt_1");
  // An event that keeps its card (or lands on no card) closes nothing.
  assert.equal(runEventUpdate("c1", { id: "2", type: "run.started", data: { run_id: "run_1" } } as RunEvent, () => gone.push("again"))(latest).length, 3);
  runEventUpdate("c2", { id: "2", type: "run.started", data: { run_id: "run_1" } } as RunEvent, () => gone.push("again"))(latest);
  assert.deepEqual(gone, ["c2"]);
});

test("a tab left in the background gives its run streams back after a while and reads them again from the last event once shown; a hidden tab opens none", () => {
  const store = read("components/workspace/chat-store.tsx");
  assert.match(store, /if \(document\.hidden\) runs\.current\.closeShown\(\)\s*\}, HIDDEN_RELEASE_MS\)/);
  assert.match(store, /if \(!isRunMessage\(m\) \|\| m\.status !== "running" \|\| !m\.runId \|\| runs\.current\.isFollowing\(m\.id\)\) continue/);
  assert.match(store, /void followRun\(conversation\.id, m\.id, \(options, after\) => resumeRun\(runId, options, after\), runError, undefined, m\.role === "report" \? "report" : "reply"\)/);
  assert.match(store, /document\.addEventListener\("visibilitychange", onChange\)/);
  assert.match(store, /if \(DEMO_MODE \|\| typeof document === "undefined"\) return/);
  const page = read("app/(workspace)/ask/page.tsx");
  assert.match(page, /if \(!shown \|\| !active \|\| !pending\?\.runId \|\| isFollowing\(pending\.id\)\) return/);
});

test("a tab opened in the background opens no report stream either; once shown, both follows run (their effects wait on the tab being shown)", () => {
  const page = read("app/(workspace)/ask/page.tsx");
  assert.match(page, /const shown = usePageShown\(\)/);
  // The card follow (toFollow) skips while hidden and runs again when shown (it depends on it).
  assert.match(page, /if \(!shown \|\| !activeConversation \|\| !toFollow\) return/);
  assert.match(page, /\}, \[shown, activeConversation, toFollow, follow, updateConversation\]\)/);
  assert.match(page, /\}, \[shown, active, pending, follow, isFollowing\]\)/);
  assert.doesNotMatch(page, /document\.hidden/);
  // Hidden from the start counts: read at mount and on every change; the server renders as shown.
  const hook = read("hooks/use-page-shown.ts");
  assert.match(hook, /useSyncExternalStore\(subscribe, \(\) => !document\.hidden, \(\) => true\)/);
  assert.match(hook, /document\.addEventListener\("visibilitychange", onChange\)/);
  assert.match(hook, /document\.removeEventListener\("visibilitychange", onChange\)/);
});

test("step two: a retry refused because a report on the same subject is being written (409 REPORT_SUBJECT_GENERATING) says so on the card and the Reports page; the report is left as it was", () => {
  const refused = newReportError(new ApiError("subject generating", 409, 409, { code: "REPORT_SUBJECT_GENERATING", report_id: "rpt_live" }));
  assert.deepEqual(refused, { code: "REPORT_SUBJECT_GENERATING", reportId: "rpt_live" });
  assert.equal(getDictionary("zh").dailyReports.create.errors.REPORT_SUBJECT_GENERATING, "这个主题的报告正在生成，等它完成后再重新生成。");
  assert.match(getDictionary("en").dailyReports.create.errors.REPORT_SUBJECT_GENERATING, /being generated/);
  // The card shows it (not the general problem); the Reports page shows the code's copy.
  const page = read("app/(workspace)/ask/page.tsx");
  assert.match(page, /problem\.code === "BUSY" \|\| problem\.code === "REPORT_SUBJECT_GENERATING"\s*\? t\.dailyReports\.create\.errors\[problem\.code\]/);
  assert.match(read("components/daily-reports/report-history.tsx"), /: t\.create\.errors\[error\.code\]/);
  // A refusal (4xx): the request id is dropped and the report is not read as if it may have started.
  const actions = read("hooks/use-report-actions.ts");
  assert.match(actions, /const isRefusal = \(failure: unknown\) => failure instanceof ApiError && failure\.status >= 400 && failure\.status < 500/);
});

test("step two: Read the chat again waits for a reply being written and for another report's start not answered yet", () => {
  const page = read("app/(workspace)/ask/page.tsx");
  assert.match(page, /onClick=\{onReloadChat\} disabled=\{blocked \|\| messages\.some\(\(m\) => m\.id !== message\.id && m\.role === "report" && m\.status === "running" && !m\.runId\)\}/);
});
