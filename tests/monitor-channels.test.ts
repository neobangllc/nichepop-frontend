import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { canChoose, channelStates, missingChosen, channelsLine, missingReason, withoutMissing, type ChannelState } from "../lib/monitor-channels";
import { en } from "../lib/i18n/en";
import { zh } from "../lib/i18n/zh";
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
  // Only Feishu asked for, and it cannot deliver: nothing takes its place (rule 10), not even email.
  assert.deepEqual(withoutMissing(["feishu"], states), []);
  // Nothing asked for stays nothing; with no email either, nothing is left.
  assert.deepEqual(withoutMissing([], states), []);
  assert.deepEqual(withoutMissing(["feishu"], channelStates({ binding: { bound: false }, email: "" })), []);
  assert.deepEqual(missingChosen(["email", "feishu"], states), ["feishu"]);
  assert.deepEqual(missingChosen(["email"], states), []);
});

test("both languages say why a channel cannot be picked, and where to connect it", () => {
  for (const words of [reportMonitorsEn, reportMonitorsZh]) {
    for (const reason of ["NOT_CONNECTED", "NO_ADDRESS", "UNSUBSCRIBED"]) {
      for (const table of [words.form.channelMissing, words.form.channelKept]) {
        const [before, after] = table[reason];
        assert.ok(before.length > 0 && after.length > 0, reason);
      }
    }
    assert.match(words.form.errors.channelMissing("飞书"), /飞书/);
  }
  // E9, report 5.3: the same words as Feishu's.
  assert.deepEqual(reportMonitorsZh.form.channelMissing.UNSUBSCRIBED, ["邮件未订阅，暂时不能选。先去", "订阅监控邮件。"]);
  assert.deepEqual(reportMonitorsZh.form.channelKept.UNSUBSCRIBED, ["邮件未订阅：结果不会发到邮箱，也不会改发飞书。先去", "订阅。"]);
  assert.match(reportMonitorsZh.form.channelMissing.NOT_CONNECTED[0], /^飞书未连接/);
});

test("email is not offered while monitor emails are not subscribed, and says why (E9)", () => {
  const active = { bound: true, state: "active", chat_id: "oc_1" };
  assert.equal(channelStates({ binding: active, email: "a@b.co", subscribed: true }).email, "ready");
  assert.equal(channelStates({ binding: active, email: "a@b.co", subscribed: false }).email, "missing");
  // Not read yet: not known; one that could not be read does not hold the reader back.
  assert.equal(channelStates({ binding: active, email: "a@b.co", subscribed: undefined }).email, "checking");
  assert.equal(channelStates({ binding: active, email: "a@b.co", subscribed: undefined, subscriptionError: new Error("offline") }).email, "unknown");
  // No address beats the subscription.
  assert.equal(channelStates({ binding: active, email: "", subscribed: true }).email, "missing");
  assert.equal(missingReason("email", ""), "NO_ADDRESS");
  assert.equal(missingReason("email", "a@b.co"), "UNSUBSCRIBED");
  assert.equal(missingReason("feishu", "a@b.co"), "NOT_CONNECTED");
  // A new monitor does not keep email ticked.
  const states = channelStates({ binding: active, email: "a@b.co", subscribed: false });
  assert.deepEqual(withoutMissing(["email", "feishu"], states), ["feishu"]);
  assert.equal(canChoose(states.email), false);
  // Ask AI's card: the same short words as Feishu's, and where to fix it.
  assert.equal(zh.ask.monitorOffer.channelMissing.UNSUBSCRIBED, "邮件未订阅");
  assert.equal(zh.ask.monitorOffer.channelFix.UNSUBSCRIBED, "去订阅");
  assert.equal(zh.ask.monitorOffer.channelMissing.NOT_CONNECTED, "飞书未连接");
  assert.equal(en.ask.monitorOffer.channelMissing.UNSUBSCRIBED, "Email not subscribed");
  // The channels page: 已订阅 / 未订阅, buttons 退订 / 订阅.
  assert.deepEqual([channelsZh.email.subscribed, channelsZh.email.unsubscribed, channelsZh.email.unsubscribe, channelsZh.email.resubscribe], ["已订阅", "未订阅", "退订", "订阅"]);
  assert.deepEqual([channelsEn.email.subscribed, channelsEn.email.unsubscribed, channelsEn.email.unsubscribe, channelsEn.email.resubscribe], ["Subscribed", "Not subscribed", "Unsubscribe", "Subscribe"]);
});

test("channels read: none chosen, neither can deliver, or each with its state (batch 12-18 rules 2-3)", () => {
  const st = (email: ChannelState, feishu: ChannelState) => ({ email, feishu });
  // Nothing chosen: 「暂无推送渠道」.
  assert.equal(channelsLine([], st("ready", "ready")), "none");
  assert.equal(channelsLine([], st("ready", "missing")), "none");
  // Neither channel can deliver: one sentence, whatever is chosen.
  assert.equal(channelsLine([], st("missing", "missing")), "unset");
  assert.equal(channelsLine(["email", "feishu"], st("missing", "missing")), "unset");
  // One chosen that cannot deliver while the other can: its own state stays.
  assert.equal(channelsLine(["feishu"], st("ready", "missing")), "list");
  // Still loading or not readable is never "not set up".
  assert.equal(channelsLine([], st("checking", "missing")), "none");
  assert.equal(channelsLine(["email"], st("unknown", "missing")), "list");
  assert.equal(channelsLine([], st("missing", "checking")), "none");
  assert.equal(channelsLine([], st("missing", "unknown")), "none");
  // A connected group the health check found broken cannot deliver either.
  assert.equal(channelsLine(["email", "feishu"], st("missing", "ready"), true), "unset");
  assert.equal(channelsLine(["feishu"], st("ready", "ready"), true), "list");
});

test("every place that lists a monitor's channels reads them the same way (batch 12-18 rules 2-3)", () => {
  const src = (...parts: string[]) => readFileSync(path.join(process.cwd(), ...parts), "utf8");
  const places = {
    form: src("components", "report-monitors", "monitor-form.tsx"),
    list: src("components", "report-monitors", "pages.tsx"),
    cards: src("components", "chat", "monitor-offer-card.tsx"),
  };
  for (const [name, code] of Object.entries(places)) {
    assert.match(code, /channelsLine\(s\.channels, .*feishuBroken\(/, name);
    assert.match(code, /line === "unset"/, name);
  }
  // The draft card and the made card both (two calls), each a fix link for a chosen channel that cannot deliver.
  assert.equal(places.cards.match(/channelsLine\(/g)?.length, 2);
  assert.match(places.cards, /<Link href=\{`\/channels\?tab=\$\{c\}`\}/);
  // The form and the draft card: no line per channel under the one sentence.
  assert.match(places.form, /line !== "unset" && missingChannels\.map/);
  assert.match(places.cards, /line !== "unset" && missing\.map/);
  // The list's card is a link itself: the sentence without a link inside; the monitor's page with it.
  assert.match(places.list, /chip \? <span className="text-xs text-muted-foreground">\{t\.channelsUnset\.join\(dict\.channels\.nav\)\}<\/span> : <ChannelsUnset \/>/);
  // The sentence's link goes to the channels page.
  assert.match(src("components", "report-monitors", "channels-unset.tsx"), /href="\/channels"/);
});

test("the words: 暂无推送渠道 replaces the web-only wording (batch 12-18 rule 2)", () => {
  assert.equal(reportMonitorsZh.channelsNone, "暂无推送渠道");
  assert.equal(zh.ask.monitorOffer.noChannels, "暂无推送渠道");
  assert.equal(reportMonitorsZh.channelsUnset.join(channelsZh.nav), "未设置任何推送渠道，去连接与推送页设置");
  assert.equal(reportMonitorsEn.channelsNone, "No push channel");
  assert.equal(reportMonitorsEn.channelsUnset.join(channelsEn.nav), "No push channel is set up. Set one up on the Connections & push page.");
  for (const words of [JSON.stringify(reportMonitorsZh), JSON.stringify(zh.ask.monitorOffer)]) assert.ok(!/只在网页|不推送，/.test(words));
});

test("subscribing or unsubscribing changes the forms at once, and the page reads it again on return (E9)", () => {
  const hooks = readFileSync(path.join(process.cwd(), "hooks", "use-report-monitors.ts"), "utf8");
  assert.match(hooks, /queryKey: workspaceKeys\.emailSubscription\(owner\)/);
  assert.match(hooks, /client\.setQueryData<EmailSubscription>\(workspaceKeys\.emailSubscription\(owner\), subscription\)/);
  const page = readFileSync(path.join(process.cwd(), "components", "channels", "channels-page.tsx"), "utf8");
  assert.match(page, /updateSubscription\(await setEmailSubscribed\(on\)\)/);
  // One shared read, not the page's own (which only read once per visit).
  assert.doesNotMatch(page, /function useEmailSubscription/);
  const card = readFileSync(path.join(process.cwd(), "components", "chat", "monitor-offer-card.tsx"), "utf8");
  assert.match(card, /tm\.issueState\[channelReasons\[c\]\]/);
});
