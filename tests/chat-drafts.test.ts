import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { CHAT_DRAFTS_KEY, GUEST_OWNER, MAX_DRAFTS, chatDraft, forgetChatDraft, forgetChatDrafts, keepChatDraft, moveBox, putBackChatDraft, type DraftBox } from "../lib/data/chat-drafts";
import { boxOwnerChanged } from "../lib/data/lapsed-draft";
import { problemAfterSend, problemIn } from "../lib/data/composer-problem";

function memory() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
}

const fresh = (chat: string | null = null): DraftBox => ({ owner: "", chat, text: "", loaded: false });

/** The page: the box follows the account and the conversation shown, keeping each one's text as it is typed. */
function page(storage: ReturnType<typeof memory>, owner: string, chat: string | null) {
  let box = moveBox(storage, fresh(chat), { owner, chat });
  const go = (next: { owner?: string; chat?: string | null }, options: { lapsed?: boolean; carry?: boolean } = {}) => {
    const to = { owner: next.owner ?? box.owner, chat: next.chat === undefined ? box.chat : next.chat };
    box = moveBox(storage, box, to, { cleared: boxOwnerChanged(box.owner, to.owner, options.lapsed), carry: options.carry });
    keepChatDraft(storage, box.owner, box.chat, box.text);
  };
  return {
    get text() {
      return box.text;
    },
    type(text: string) {
      box = { ...box, text };
      keepChatDraft(storage, box.owner, box.chat, box.text);
    },
    go,
  };
}

test("each conversation keeps its own unsent text, and the new chat its own", () => {
  const storage = memory();
  const p = page(storage, "user_a", "c1");
  p.type("about notion");
  p.go({ chat: "c2" });
  assert.equal(p.text, "");
  p.type("about linear");
  p.go({ chat: null });
  assert.equal(p.text, "");
  p.type("a new question");
  p.go({ chat: "c1" });
  assert.equal(p.text, "about notion");
  p.go({ chat: "c2" });
  assert.equal(p.text, "about linear");
  p.go({ chat: null });
  assert.equal(p.text, "a new question");
});

test("a reload finds the text again (kept per account in the browser)", () => {
  const storage = memory();
  page(storage, "user_a", "c1").type("about notion");
  assert.equal(page(storage, "user_a", "c1").text, "about notion");
  assert.equal(page(storage, "user_a", "c2").text, "");
  assert.equal(page(storage, "user_b", "c1").text, "");
});

test("sent: the conversation's text is gone; the new chat's first question does not stay for the next new chat", () => {
  const storage = memory();
  const p = page(storage, "user_a", null);
  p.type("first question");
  // Sent: the box empties, then the page moves to the conversation just made (carrying anything typed meanwhile).
  p.type("");
  p.go({ chat: "c9" }, { carry: true });
  assert.equal(p.text, "");
  p.go({ chat: null });
  assert.equal(p.text, "");
  assert.equal(page(storage, "user_a", null).text, "");
});

test("typed while the new chat's conversation was being made: it goes along to that conversation", () => {
  const storage = memory();
  const p = page(storage, "user_a", null);
  p.type("follow-up");
  p.go({ chat: "c9" }, { carry: true });
  assert.equal(p.text, "follow-up");
  assert.equal(chatDraft(storage, "user_a", null), "");
  assert.equal(chatDraft(storage, "user_a", "c9"), "follow-up");
});

test("refused first question: back to a new chat, the question with it", () => {
  const storage = memory();
  const p = page(storage, "user_a", "c9");
  p.type("first question");
  p.go({ chat: null }, { carry: true });
  assert.equal(p.text, "first question");
  assert.equal(chatDraft(storage, "user_a", "c9"), "");
});

test("a question that did not go goes back to the conversation it was sent from, not the one shown now", () => {
  const storage = memory();
  const p = page(storage, "user_a", "c1");
  p.type("about notion");
  // Sent: the box empties; the reader goes on to c2 while waiting.
  p.type("");
  p.go({ chat: "c2" });
  p.type("about linear");
  // Refused (or the session expired): back in c1's box, c2's box untouched.
  putBackChatDraft(storage, "user_a", "c1", "about notion");
  assert.equal(p.text, "about linear");
  p.go({ chat: "c1" });
  assert.equal(p.text, "about notion");
  // Sent from the new chat and refused while the reader is in c2: back in the new chat's box.
  putBackChatDraft(storage, "user_a", null, "a new question");
  p.go({ chat: null });
  assert.equal(p.text, "a new question");
  // Something typed in that conversation since is not overwritten.
  keepChatDraft(storage, "user_a", "c3", "typed since");
  putBackChatDraft(storage, "user_a", "c3", "old question");
  assert.equal(chatDraft(storage, "user_a", "c3"), "typed since");
});

test("the page puts a question that did not go back in the conversation it was sent from", () => {
  const page = readFileSync(path.join(process.cwd(), "app/(workspace)/ask/page.tsx"), "utf8");
  assert.match(page, /if \(shown\.loaded && shown\.chat !== chat\) putBackChatDraft\(chatDraftStorage\(\), shown\.owner, chat, text\)\n\s+else setDraft\(\(current\) => current \|\| text\)/);
  assert.match(page, /if \(isSignedOut\(error\)\) putBack\(conversation, value\)/);
  assert.match(page, /if \(!opened \|\| refusedNewChat\(error\)\) \{\n\s+putBack\(conversationId, value\)/);
});

test("a deleted conversation's text is forgotten", () => {
  const storage = memory();
  keepChatDraft(storage, "user_a", "c1", "about notion");
  keepChatDraft(storage, "user_a", "c2", "about linear");
  forgetChatDraft(storage, "user_a", "c1");
  assert.equal(chatDraft(storage, "user_a", "c1"), "");
  assert.equal(chatDraft(storage, "user_a", "c2"), "about linear");
});

test("signing out empties the box and forgets the account's texts; the next account never sees them", () => {
  const storage = memory();
  const p = page(storage, "user_a", "c1");
  p.type("about notion");
  p.go({ owner: "" });
  assert.equal(p.text, "");
  assert.equal(chatDraft(storage, "user_a", "c1"), "");
  p.go({ owner: "user_b" });
  assert.equal(p.text, "");
});

test("another account signing in empties the box and forgets the previous account's texts", () => {
  const storage = memory();
  const p = page(storage, "user_a", "c1");
  p.type("about notion");
  p.go({ owner: "user_b" });
  assert.equal(p.text, "");
  assert.equal(chatDraft(storage, "user_a", "c1"), "");
});

test("an expired session keeps the box and the account's texts", () => {
  const storage = memory();
  const p = page(storage, "user_a", "c1");
  p.type("about notion");
  keepChatDraft(storage, "user_a", "c2", "about linear");
  // Expired, its account known: the same owner, nothing changes.
  p.go({ owner: "user_a" }, { lapsed: true });
  assert.equal(p.text, "about notion");
  // Expired, its account not known: the box keeps it, the account's other texts stay.
  p.go({ owner: "" }, { lapsed: true });
  assert.equal(p.text, "about notion");
  assert.equal(chatDraft(storage, "user_a", "c2"), "about linear");
});

test("a guest has its own text in its one chat; signing in keeps it in the box, and the guest copy is gone", () => {
  const storage = memory();
  const p = page(storage, "", null);
  p.type("guest question");
  assert.equal(page(storage, "", null).text, "guest question");
  p.go({ owner: "user_a" });
  assert.equal(p.text, "guest question");
  assert.equal(chatDraft(storage, "", null), "");
  // The guest chat taken into the account opens as a conversation: the text goes along.
  p.go({ chat: "c7" }, { carry: true });
  assert.equal(p.text, "guest question");
});

test("something typed before the account was known is not overwritten by the kept text", () => {
  const storage = memory();
  keepChatDraft(storage, "user_a", "c1", "kept");
  assert.equal(moveBox(storage, { ...fresh("c1"), text: "typed" }, { owner: "user_a", chat: "c1" }).text, "typed");
  assert.equal(moveBox(storage, fresh("c1"), { owner: "user_a", chat: "c1" }).text, "kept");
});

test("no storage, blocked storage or bad data is harmless; at most MAX_DRAFTS texts are kept", () => {
  keepChatDraft(null, "user_a", "c1", "x");
  assert.equal(chatDraft(null, "user_a", "c1"), "");
  forgetChatDrafts(null, "user_a");
  const blocked = {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("blocked");
    },
    removeItem: () => {
      throw new Error("blocked");
    },
  };
  keepChatDraft(blocked, "user_a", "c1", "x");
  assert.equal(chatDraft(blocked, "user_a", "c1"), "");
  assert.equal(moveBox(blocked, fresh("c1"), { owner: "user_a", chat: "c1" }).text, "");
  const storage = memory();
  storage.setItem(`${CHAT_DRAFTS_KEY}:user_a`, "{not json");
  assert.equal(chatDraft(storage, "user_a", "c1"), "");
  for (let i = 0; i < MAX_DRAFTS + 5; i += 1) keepChatDraft(storage, "user_a", `c${i}`, `q${i}`, i);
  assert.equal(chatDraft(storage, "user_a", "c0"), "");
  assert.equal(chatDraft(storage, "user_a", `c${MAX_DRAFTS + 4}`), `q${MAX_DRAFTS + 4}`);
  assert.equal(Object.keys(JSON.parse(storage.getItem(`${CHAT_DRAFTS_KEY}:user_a`) ?? "{}")).length, MAX_DRAFTS);
  // A guest's texts live under their own key.
  keepChatDraft(storage, "", null, "g");
  assert.ok(storage.data.has(`${CHAT_DRAFTS_KEY}:${GUEST_OWNER}`));
});

test("the reason a send failed shows only under the box of the conversation it failed in", () => {
  const failedInC1 = { chat: "c1", error: "INSUFFICIENT_CREDITS" };
  assert.equal(problemIn(failedInC1, "c1"), "INSUFFICIENT_CREDITS");
  assert.equal(problemIn(failedInC1, "c2"), null);
  assert.equal(problemIn(failedInC1, null), null);
  // Coming back to c1: still there.
  assert.equal(problemIn(failedInC1, "c1"), "INSUFFICIENT_CREDITS");
  // The new chat's own reason, not shown in a conversation.
  assert.equal(problemIn({ chat: null, error: "FAILED" }, null), "FAILED");
  assert.equal(problemIn({ chat: null, error: "FAILED" }, "c1"), null);
  assert.equal(problemIn(null, "c1"), null);
  // A send from c2 leaves c1's reason in c1; a send from c1 clears it.
  assert.deepEqual(problemAfterSend(failedInC1, "c2"), failedInC1);
  assert.equal(problemAfterSend(failedInC1, "c1"), null);
  assert.equal(problemAfterSend(null, "c1"), null);
});

test("the page says each reason in the conversation it belongs to", () => {
  const page = readFileSync(path.join(process.cwd(), "app/(workspace)/ask/page.tsx"), "utf8");
  assert.match(page, /const composerError = problemIn\(composerProblem, activeId\)/);
  assert.match(page, /setComposerProblem\(\(current\) => problemAfterSend\(current, conversationId\)\)/);
  assert.match(page, /setComposerError\(runError\(error\), conversationId\)/);
  // Refused as the conversation's first question: said in the new chat the page goes back to.
  assert.equal((page.match(/setComposerError\(problem, null\)/g) ?? []).length, 2);
});
