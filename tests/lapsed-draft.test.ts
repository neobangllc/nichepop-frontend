import assert from "node:assert/strict";
import { test } from "node:test";
import { GUEST_DRAFT, LAPSED_DRAFT_KEY, boxOwnerChanged, keepLapsedDraft, takeLapsedDraft } from "../lib/data/lapsed-draft";

function memory() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
}

test("the unsent question survives a Google sign-in that comes back to the same page, once", () => {
  const storage = memory();
  keepLapsedDraft(storage, "/ask?c=c1", "notion.so", "user_a");
  assert.equal(takeLapsedDraft(storage, "/ask?c=c1", "user_a"), "notion.so");
  assert.equal(takeLapsedDraft(storage, "/ask?c=c1", "user_a"), "");
});

test("a question typed on another page is not put in this page's box, and is dropped", () => {
  const storage = memory();
  keepLapsedDraft(storage, "/ask?c=c1", "notion.so", "user_a");
  assert.equal(takeLapsedDraft(storage, "/ask?c=c2", "user_a"), "");
  assert.equal(storage.data.has(LAPSED_DRAFT_KEY), false);
});

test("an emptied box forgets the kept question; no storage or bad data is harmless", () => {
  const storage = memory();
  keepLapsedDraft(storage, "/ask", "notion.so", "user_a");
  keepLapsedDraft(storage, "/ask", "   ", "user_a");
  assert.equal(takeLapsedDraft(storage, "/ask", "user_a"), "");
  keepLapsedDraft(null, "/ask", "x", "user_a");
  assert.equal(takeLapsedDraft(null, "/ask", "user_a"), "");
  storage.setItem(LAPSED_DRAFT_KEY, "{not json");
  assert.equal(takeLapsedDraft(storage, "/ask", "user_a"), "");
});

test("another account signing in never gets the previous account's unsent question", () => {
  const storage = memory();
  keepLapsedDraft(storage, "/ask", "A's private question", "user_a");
  assert.equal(takeLapsedDraft(storage, "/ask", "user_b"), "");
  // Dropped, not left for later.
  assert.equal(takeLapsedDraft(storage, "/ask", "user_a"), "");
  // The expired account not known: kept for nobody.
  keepLapsedDraft(storage, "/ask", "x", "");
  assert.equal(takeLapsedDraft(storage, "/ask", "user_a"), "");
});

test("the box is cleared when another account takes it over or the account signs out", () => {
  assert.equal(boxOwnerChanged("user_a", "user_b"), true);
  // The same account again, after its session expired.
  assert.equal(boxOwnerChanged("user_a", "user_a"), false);
  // A guest signing up or in keeps what they typed.
  assert.equal(boxOwnerChanged("", "user_b"), false);
  // Signing out (task #55, item 4): the account's words never pass as a guest's to the next account.
  assert.equal(boxOwnerChanged("user_a", ""), true);
  // The session expired and the account is not known: not a sign-out, the words stay.
  assert.equal(boxOwnerChanged("user_a", "", true), false);
});

test("a guest's unsent question comes back after signing in with Google, whichever account it is", () => {
  const storage = memory();
  keepLapsedDraft(storage, "/ask", "4th question", GUEST_DRAFT);
  assert.equal(takeLapsedDraft(storage, "/ask", "user_b"), "4th question");
  assert.equal(takeLapsedDraft(storage, "/ask", "user_b"), "");
  // Still only on the page it was typed on, and only once someone has signed in.
  keepLapsedDraft(storage, "/ask", "4th question", GUEST_DRAFT);
  assert.equal(takeLapsedDraft(storage, "/ask", ""), "");
  keepLapsedDraft(storage, "/ask", "4th question", GUEST_DRAFT);
  assert.equal(takeLapsedDraft(storage, "/ask?c=c1", "user_b"), "");
});
