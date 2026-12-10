import assert from "node:assert/strict";
import { test } from "node:test";
import { listedAt, type ChatMessage } from "../lib/data/chat";

// The "Recent" list (owner, 2026-12-10): a chat moves up when the reader asks something, never while
// a reply or report is being written, so two chats writing at once keep their places.
const q = (id: string): ChatMessage => ({ id, role: "user", text: id });
const reply = (id: string, text: string): ChatMessage => ({ id, role: "ai", type: "text", text, sources: [], status: "running", steps: [], notices: [], points: 0, refunded: 0 } as ChatMessage);

test("a new question moves a chat up; what streams in while it is written does not", () => {
  const before = [q("q1"), reply("r1", "")];
  // A streamed piece of the reply: same place.
  assert.equal(listedAt(before, [q("q1"), reply("r1", "Obsidian 是")], 100, 999), 100);
  // A new question: to the top.
  assert.equal(listedAt(before, [...before, q("q2"), reply("r2", "")], 100, 999), 999);
  // A new chat's first question.
  assert.equal(listedAt([], [q("q1")], 5, 999), 999);
  // Two chats writing at once: every event leaves both where they were.
  let a = 200, b = 100;
  for (let i = 0; i < 10; i++) {
    a = listedAt([q("a"), reply("ra", "x".repeat(i))], [q("a"), reply("ra", "x".repeat(i + 1))], a, 1000 + i);
    b = listedAt([q("b"), reply("rb", "y".repeat(i))], [q("b"), reply("rb", "y".repeat(i + 1))], b, 1000 + i);
  }
  assert.deepEqual([a, b], [200, 100]);
});
