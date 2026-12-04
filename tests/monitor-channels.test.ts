import assert from "node:assert/strict";
import { test } from "node:test";
import { canChoose, channelStates, missingChosen, withoutMissing } from "../lib/monitor-channels";
import { reportMonitorsEn, reportMonitorsZh } from "../lib/i18n/report-monitors";
import { channelsEn, channelsZh } from "../lib/i18n/channels";

// A monitor only offers the channels that can deliver (#57).

test("Feishu can deliver once a group is connected, email once the account has an address", () => {
  const active = { bound: true, state: "active", chat_id: "oc_1", chat_name: "增长群" };
  assert.deepEqual(channelStates({ binding: active, email: "a@b.co" }), { email: "ready", feishu: "ready" });
  assert.equal(channelStates({ binding: { bound: false }, email: "a@b.co" }).feishu, "missing");
  // An app saved without a group yet cannot deliver either.
  assert.equal(channelStates({ binding: { bound: true, state: "pending" }, email: "a@b.co" }).feishu, "missing");
  assert.equal(channelStates({ binding: null, email: "a@b.co" }).feishu, "missing");
  assert.equal(channelStates({ binding: active, email: "" }).email, "missing");
  assert.equal(channelStates({ binding: active, email: null }).email, "missing");
});

test("while loading a channel is not known; a failed check does not hold the reader back", () => {
  const states = channelStates({ binding: undefined, email: undefined });
  assert.deepEqual(states, { email: "checking", feishu: "checking" });
  assert.equal(canChoose("checking"), false);
  assert.equal(channelStates({ binding: null, bindingError: new Error("offline"), email: "a@b.co" }).feishu, "unknown");
  assert.equal(canChoose("unknown"), true);
  assert.equal(canChoose("ready"), true);
  assert.equal(canChoose("missing"), false);
});

test("a new monitor drops what cannot deliver; a saved one is told which", () => {
  const states = channelStates({ binding: { bound: false }, email: "a@b.co" });
  assert.deepEqual(withoutMissing(["email", "feishu"], states), ["email"]);
  // Only Feishu asked for, and it cannot deliver: email takes its place, so the reader still gets a push.
  assert.deepEqual(withoutMissing(["feishu"], states), ["email"]);
  // Nothing asked for stays nothing; with no email either, nothing is left.
  assert.deepEqual(withoutMissing([], states), []);
  assert.deepEqual(withoutMissing(["feishu"], channelStates({ binding: { bound: false }, email: "" })), []);
  assert.deepEqual(missingChosen(["email", "feishu"], states), ["feishu"]);
  assert.deepEqual(missingChosen(["email"], states), []);
});

test("both languages say why a channel cannot be picked, and where to connect it", () => {
  for (const words of [reportMonitorsEn, reportMonitorsZh]) {
    for (const channel of ["email", "feishu"]) {
      const [before, after] = words.form.channelMissing[channel];
      assert.ok(before.length > 0 && after.length > 0, channel);
    }
    assert.match(words.form.errors.channelMissing("飞书"), /飞书/);
  }
  assert.ok(channelsZh.feishu.groupNote.includes("群名") && channelsEn.feishu.groupNote.length > 0);
});
