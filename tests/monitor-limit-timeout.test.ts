import assert from "node:assert/strict";
import { test } from "node:test";
import { LIMIT_CHECK_MS, limitsInTime, limitsJustTimedOut } from "../lib/monitor-limit";
import { isBoundChat } from "../lib/api/channels";

// #60 follow-up: limits that do not come do not keep the reader out; an unnamed bound group is still ticked.

test("limits that answer in time are used", async () => {
  assert.deepEqual(await limitsInTime(async () => ({ monitors: 1, used: 1 }), 50), { monitors: 1, used: 1 });
});

test("limits that never answer, or fail, let the reader through", async () => {
  const started = Date.now();
  assert.equal(await limitsInTime(() => new Promise(() => {}), 30), null);
  assert.ok(Date.now() - started < 1000);
  // The page the click opens does not wait a second time; a while later it does again.
  assert.equal(limitsJustTimedOut(), true);
  assert.equal(limitsJustTimedOut(Date.now() + 60_000), false);
  assert.equal(await limitsInTime(() => Promise.reject(new Error("500")), 30), null);
  assert.equal(LIMIT_CHECK_MS, 8000);
});

test("the bound group is matched by its ID; an empty name the backend left out counts as empty", () => {
  assert.equal(isBoundChat({ chat_id: "oc_1" }, { chat_id: "oc_1", name: "" }), true);
  assert.equal(isBoundChat({ chat_id: "oc_1", chat_name: "增长群" }, { chat_id: "oc_1", name: "增长群" }), true);
  // Renamed in Feishu since it was picked: offered again, to save the new name.
  assert.equal(isBoundChat({ chat_id: "oc_1", chat_name: "用户256252" }, { chat_id: "oc_1", name: "Nichepop测试" }), false);
  // Another group with the same name is not the bound one.
  assert.equal(isBoundChat({ chat_id: "oc_1", chat_name: "增长群" }, { chat_id: "oc_2", name: "增长群" }), false);
  assert.equal(isBoundChat({}, { chat_id: "", name: "" }), false);
});
