import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Message, RunEvent } from "../lib/api/agent";
import { applyRunEvent, followUpOf, messagesFromServer, newRun, type ChatMessage } from "../lib/data/chat";
import { cardView, followUpUnder } from "../lib/data/report-card";

// 「下一步建议」 (a report's follow-ups) stand right under the card of the report they name: live and
// after a reload, with two reports in one conversation that finish in any order.

const base = { conversation_id: "conv_1", status: "completed", created_at: "2026-12-01T00:00:00Z" };
const msg = (id: string, sequence: number, rest: Partial<Message>): Message => ({ id, sequence, role: "assistant", content: "", type: "text", ...base, ...rest });
const ids = (messages: ChatMessage[]) => messages.map((m) => m.id);
const report = (id: string, reportId: string, subject: string, status = "ready"): Message =>
  msg(id, 0, { type: "report", content: subject, payload: { kind: "market", subject, report_id: reportId }, report: { id: reportId, status, actions: [] } });
const followUp = (id: string, sequence: number, reportId: string | undefined, questions: string[]): Message =>
  msg(id, sequence, { type: "report_followup", content: questions.join("\n"), payload: { ...(reportId ? { report_id: reportId } : {}), follow_ups: questions } });

test("reload: two reports in one chat, the second done first: each card has its own follow-ups right under it", () => {
  const out = messagesFromServer([
    msg("q1", 1, { role: "user", content: "宠物烘焙", mode: "report" }),
    { ...report("rc1", "r1", "宠物烘焙"), sequence: 2 },
    msg("q2", 3, { role: "user", content: "露营咖啡", mode: "report" }),
    { ...report("rc2", "r2", "露营咖啡"), sequence: 4 },
    // Saved when each report was done: the second one first, both after the second card.
    followUp("fu2", 5, "r2", ["露营咖啡的竞品？"]),
    followUp("fu1", 6, "r1", ["宠物烘焙的竞品？"]),
  ]);
  assert.deepEqual(ids(out), ["q1", "rc1", "fu1", "q2", "rc2", "fu2"]);
  const [fu1, fu2] = [out[2], out[5]];
  assert.ok(fu1.role === "ai" && fu1.type === "followup" && fu2.role === "ai" && fu2.type === "followup");
  assert.deepEqual([fu1.reportId, fu1.followUps], ["r1", ["宠物烘焙的竞品？"]]);
  assert.deepEqual([fu2.reportId, fu2.followUps], ["r2", ["露营咖啡的竞品？"]]);
});

test("reload: follow-ups go by the report they name, not by the card just above them", () => {
  // r1's follow-ups were saved after r2's card: before, they were taken for r2's.
  const out = messagesFromServer([
    { ...report("rc1", "r1", "A"), sequence: 1 },
    { ...report("rc2", "r2", "B", "generating"), sequence: 2 },
    followUp("fu1", 3, "r1", ["a?"]),
  ]);
  assert.deepEqual(ids(out), ["rc1", "fu1", "rc2"]);
  assert.equal(followUpOf(out, "r2"), undefined);
  assert.equal(followUpOf(out, "r1")?.id, "fu1");
});

test("reload: generated again in place, a report keeps one block of follow-ups, the latest, under its card", () => {
  const out = messagesFromServer([
    { ...report("rc1", "r1", "A"), sequence: 1 },
    followUp("fu1-old", 2, "r1", ["old?"]),
    msg("q2", 3, { role: "user", content: "next" }),
    followUp("fu1-new", 4, "r1", ["new?"]),
  ]);
  assert.deepEqual(ids(out), ["rc1", "fu1-new", "q2"]);
});

test("reload: follow-ups naming no report, or a report not in the chat, are left out (never guessed)", () => {
  const out = messagesFromServer([
    { ...report("rc1", "r1", "A"), sequence: 1 },
    followUp("fu-none", 2, undefined, ["?"]),
    followUp("fu-gone", 3, "r9", ["?"]),
  ]);
  assert.deepEqual(ids(out), ["rc1"]);
});

test("reload: follow-ups move with their card to the offer it was started from", () => {
  const out = messagesFromServer([
    msg("q1", 1, { role: "user", content: "notion" }),
    msg("o1", 2, { type: "report_offer", payload: { kind: "product", subject: "notion", estimate_credits: [5, 5], kinds: [] }, report_id: "r1" }),
    msg("q2", 3, { role: "user", content: "露营咖啡", mode: "report" }),
    { ...report("rc2", "r2", "露营咖啡"), sequence: 4 },
    msg("rq", 5, { role: "user", type: "report_request", content: "notion", payload: { kind: "product", subject: "notion", report_id: "r1", offer_message_id: "o1" } }),
    { ...report("rc1", "r1", "notion"), sequence: 6 },
    followUp("fu2", 7, "r2", ["b?"]),
    followUp("fu1", 8, "r1", ["a?"]),
  ]);
  assert.deepEqual(ids(out), ["q1", "o1", "rc1", "fu1", "q2", "rc2", "fu2"]);
});

const card = (id: string, reportId: string): ChatMessage => ({ id, role: "report", kind: "market", subject: id, reportId, ...newRun(), runId: `run-${id}` });
const followUpEvent = (reportId: string, questions: string[], messageId?: string): RunEvent =>
  ({ type: "report.followup", data: { report_id: reportId, follow_ups: questions, ...(messageId ? { message_id: messageId } : {}) } }) as RunEvent;

test("live: two reports written side by side, finished in either order, each get theirs under their own card", () => {
  let messages: ChatMessage[] = [{ id: "q1", role: "user", text: "A" }, card("rc1", "r1"), { id: "q2", role: "user", text: "B" }, card("rc2", "r2")];
  messages = applyRunEvent(messages, "rc2", followUpEvent("r2", ["b?"], "fu2"));
  messages = applyRunEvent(messages, "rc1", followUpEvent("r1", ["a?"], "fu1"));
  assert.deepEqual(ids(messages), ["q1", "rc1", "fu1", "q2", "rc2", "fu2"]);
  // A replayed event (the stream read again) adds nothing.
  assert.equal(applyRunEvent(messages, "rc1", followUpEvent("r1", ["a?"], "fu1")), messages);
});

test("live and after a reload: the same order", () => {
  let live: ChatMessage[] = [{ id: "q1", role: "user", text: "A", mode: "report" }, card("rc1", "r1"), { id: "q2", role: "user", text: "B", mode: "report" }, card("rc2", "r2")];
  live = applyRunEvent(live, "rc2", followUpEvent("r2", ["b?"], "fu2"));
  live = applyRunEvent(live, "rc1", followUpEvent("r1", ["a?"], "fu1"));
  const reloaded = messagesFromServer([
    msg("q1", 1, { role: "user", content: "A", mode: "report" }),
    { ...report("rc1", "r1", "A"), sequence: 2 },
    msg("q2", 3, { role: "user", content: "B", mode: "report" }),
    { ...report("rc2", "r2", "B"), sequence: 4 },
    followUp("fu2", 5, "r2", ["b?"]),
    followUp("fu1", 6, "r1", ["a?"]),
  ]);
  assert.deepEqual(ids(live), ids(reloaded));
});

test("live: generated again in place, the new follow-ups take the old ones' place under the same card", () => {
  let messages: ChatMessage[] = [card("rc1", "r1"), { id: "fu1", role: "ai", type: "followup", kind: "market", reportId: "r1", followUps: ["old?"] }, { id: "q2", role: "user", text: "next" }];
  messages = applyRunEvent(messages, "rc1", followUpEvent("r1", ["new?"], "fu1b"));
  assert.deepEqual(ids(messages), ["rc1", "fu1b", "q2"]);
  assert.deepEqual(followUpOf(messages, "r1")?.followUps, ["new?"]);
  // Without a message id the card's own id names them: still one block.
  messages = applyRunEvent(messages, "rc1", followUpEvent("r1", ["newer?"]));
  assert.deepEqual(ids(messages), ["rc1", "rc1-followup", "q2"]);
});

test("live: follow-ups arriving on another stream still go under the card of the report they name", () => {
  const reply: ChatMessage = { id: "a1", role: "ai", type: "text", text: "", sources: [], ...newRun() };
  let messages: ChatMessage[] = [card("rc1", "r1"), { id: "q2", role: "user", text: "next" }, reply];
  messages = applyRunEvent(messages, "a1", followUpEvent("r1", ["a?"], "fu1"));
  assert.deepEqual(ids(messages), ["rc1", "fu1", "q2", "a1"]);
  // A report not in the chat: nothing.
  assert.equal(applyRunEvent(messages, "a1", followUpEvent("r9", ["?"], "fu9")), messages);
});

test("a card shows its follow-ups only once its report is written: not while written or written again, failed, stopped or deleted", () => {
  const rc = card("rc1", "r1");
  assert.ok(rc.role === "report");
  const messages: ChatMessage[] = [rc, { id: "fu1", role: "ai", type: "followup", kind: "market", reportId: "r1", followUps: ["a?"] }];
  const read = (status: string, actions: string[] = []) => ({ data: { kind: "market" as const, oneOff: { id: "r1", kind: "market" as const, subject: "A", status, created_at: "", actions } as never } });
  const done = { ...rc, status: "done" as const };
  // Being written (its run followed, or read as generating; written again in place reads as generating too).
  assert.equal(followUpUnder(messages, rc, cardView(rc)), undefined);
  assert.equal(followUpUnder(messages, done, cardView(done, read("generating", ["stop"]))), undefined);
  // Written: under its card.
  assert.equal(followUpUnder(messages, done, cardView(done, read("ready", ["delete"])))?.id, "fu1");
  assert.equal(followUpUnder(messages, done, cardView({ ...done, snapshot: { id: "r1", status: "ready", actions: [] } }))?.id, "fu1");
  // Failed or stopped (before being generated again): none.
  assert.equal(followUpUnder(messages, done, cardView(done, read("failed", ["retry"]))), undefined);
  assert.equal(followUpUnder(messages, done, cardView(done, read("canceled", ["retry"]))), undefined);
  // Deleted, read with the conversation or on its own: none.
  assert.equal(followUpUnder(messages, done, cardView({ ...done, deleted: true })), undefined);
  assert.equal(followUpUnder(messages, done, cardView(done, { data: null })), undefined);
  // Another report's card never shows them.
  const other = { ...card("rc2", "r2"), status: "done" as const };
  assert.ok(other.role === "report");
  assert.equal(followUpUnder(messages, other, cardView(other, read("ready"))), undefined);
});

test("page: follow-ups are drawn only with their card, as followUpUnder says", () => {
  const page = readFileSync(path.join(process.cwd(), "app/(workspace)/ask/page.tsx"), "utf8");
  // Not on their own, wherever they are in the list…
  assert.match(page, /if \(message\.type === "followup"\) return null/);
  // …but under the report card.
  assert.match(page, /const followUp = followUpUnder\(messages, message, view\)/);
});
