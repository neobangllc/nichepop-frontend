import assert from "node:assert/strict";
import { test } from "node:test";
import { LAPSED_DRAFT_KEY, keepLapsedDraft, takeLapsedDraft } from "../lib/data/lapsed-draft";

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
  keepLapsedDraft(storage, "/ask?c=c1", "notion.so");
  assert.equal(takeLapsedDraft(storage, "/ask?c=c1"), "notion.so");
  assert.equal(takeLapsedDraft(storage, "/ask?c=c1"), "");
});

test("a question typed on another page is not put in this page's box, and is dropped", () => {
  const storage = memory();
  keepLapsedDraft(storage, "/ask?c=c1", "notion.so");
  assert.equal(takeLapsedDraft(storage, "/ask?c=c2"), "");
  assert.equal(storage.data.has(LAPSED_DRAFT_KEY), false);
});

test("an emptied box forgets the kept question; no storage or bad data is harmless", () => {
  const storage = memory();
  keepLapsedDraft(storage, "/ask", "notion.so");
  keepLapsedDraft(storage, "/ask", "   ");
  assert.equal(takeLapsedDraft(storage, "/ask"), "");
  keepLapsedDraft(null, "/ask", "x");
  assert.equal(takeLapsedDraft(null, "/ask"), "");
  storage.setItem(LAPSED_DRAFT_KEY, "{not json");
  assert.equal(takeLapsedDraft(storage, "/ask"), "");
});
