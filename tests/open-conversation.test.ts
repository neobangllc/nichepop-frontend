import assert from "node:assert/strict";
import { test } from "node:test";
import type { ConversationDetail, Message } from "../lib/api/agent";
import { loadSavedConversation, sameAccountAs } from "../lib/data/open-conversation";

// Opening a saved conversation is slow; another account may sign in meanwhile (another tab).

const detail = { conversation: { id: "a1", title: "A 的对话", status: "active", created_at: "2026-12-04T00:00:00Z", updated_at: "2026-12-04T00:00:00Z" }, active_run: null } as unknown as ConversationDetail;
const base = { conversation_id: "a1", status: "completed", created_at: "2026-12-04T00:00:00Z" };
const messages = [
  { id: "m1", sequence: 1, role: "user", content: "A 的问题", type: "text", ...base },
  { id: "m2", sequence: 2, role: "assistant", content: "headline", type: "report", run_id: "r1", payload: { report_id: "rpt_1", kind: "product", subject: "x" }, ...base },
] as unknown as Message[];

function api(onRead?: () => void) {
  return {
    calls: {
      getConversation: async () => detail,
      listMessages: async () => {
        onRead?.();
        return messages;
      },
    },
  };
}

test("an opened conversation comes back with its messages; report bodies are not read with it (each card reads its report by id)", async () => {
  const { calls } = api();
  const loaded = await loadSavedConversation("a1", calls, () => true);
  assert.equal(loaded?.detail.conversation.title, "A 的对话");
  assert.deepEqual(loaded?.messages.map((m) => m.role), ["user", "report"]);
  const card = loaded?.messages[1];
  assert.ok(card && card.role === "report");
  // Nothing read failed, so nothing is shown as failed or deleted.
  assert.equal(card.status, "done");
  assert.equal(card.deleted, undefined);
  assert.equal(card.reportId, "rpt_1");
});

test("another account signed in while it was being read: it is dropped", async () => {
  let account = "a";
  const { calls } = api(() => (account = "b"));
  const loaded = await loadSavedConversation("a1", calls, () => account === "a");
  assert.equal(loaded, null);
});

test("the account is checked against the session in storage, so another tab's sign-in counts before this page re-renders", async () => {
  // The page still thinks it is A (its own check passes); storage already holds B's session.
  let stored: string | undefined = "tok-a";
  const pageStillA = () => true;
  const check = sameAccountAs("tok-a", () => stored, pageStillA);
  assert.equal(check(), true);
  const { calls } = api(() => (stored = "tok-b"));
  assert.equal(await loadSavedConversation("a1", calls, check), null);
  // Signed out in another tab.
  stored = undefined;
  assert.equal(check(), false);
  // Opened while signed out: never the same account.
  assert.equal(sameAccountAs("", () => "", pageStillA)(), false);
  // The page's own check still counts.
  stored = "tok-a";
  assert.equal(sameAccountAs("tok-a", () => stored, () => false)(), false);
});

