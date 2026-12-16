import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { createDraftSaver } from "../lib/data/card-drafts";
import { monitorPrefillHref, offerSettings, parseMonitorPrefill, readMonitorOffer, settingsPrefill } from "../lib/data/ask-intents";
import { offerFromSettings, savedQuestion, scheduleAsked } from "../lib/data/monitor-offer";
import { readPlanReply } from "../lib/data/monitor-plan";
import type { MonitorSettings, PlanSuggestion } from "../lib/api/report-monitors";

// Task #52 (owner 2026-12-16): a card in the chat shows what was changed on it, after switching chats,
// a reload or on another device; a monitor's title says the frequency it runs at.

const tick = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("changes in a row are saved once, a moment after the last; leaving sends what waits at once", async () => {
  const sent: string[] = [];
  const saved: string[] = [];
  const saver = createDraftSaver({ wait: 30, onSaved: (key) => saved.push(key), onFailed: () => assert.fail("no failure") });
  saver.queue("a", async () => sent.push("a1"));
  saver.queue("a", async () => sent.push("a2"));
  saver.queue("b", async () => sent.push("b1"));
  await tick(10);
  assert.equal(sent.length, 0);
  await tick(40);
  assert.deepEqual([...sent].sort(), ["a2", "b1"]);
  assert.deepEqual(saved.sort(), ["a", "b"]);
  saver.queue("a", async () => sent.push("a3"));
  await saver.flush();
  assert.equal(sent[sent.length - 1], "a3");
  await tick(40);
  assert.equal(sent.filter((s) => s === "a3").length, 1);
});

test("a failed save is said (onFailed) and sent again on retry; only the latest save's answer counts", async () => {
  const failed: string[] = [];
  const saved: string[] = [];
  let fail = true;
  let sends = 0;
  const saver = createDraftSaver({ wait: 5, onSaved: (key) => saved.push(key), onFailed: (key) => failed.push(key) });
  saver.queue("a", async () => {
    sends++;
    if (fail) throw new Error("offline");
  });
  await saver.flush("a");
  assert.deepEqual(failed, ["a"]);
  fail = false;
  saver.retry("a");
  await tick(5);
  assert.equal(sends, 2);
  assert.deepEqual(saved, ["a"]);
  // An older save answering after a newer one was sent: its answer is not taken.
  let release!: () => void;
  saver.queue("b", () => new Promise<void>((_, reject) => { release = () => reject(new Error("late")); }));
  const first = saver.flush("b");
  saver.queue("b", async () => undefined);
  await saver.flush("b");
  release();
  await first;
  assert.deepEqual(failed, ["a"]);
  assert.ok(saved.includes("b"));
});

const offer = readMonitorOffer({
  subject: "Vercel", prompt: "每 5 小时查一次 Vercel", schedule: "hourly", every: 6,
  schedule_asked: "每 5 小时", suggested_question: "每 6 小时查一次 Vercel",
  targets: [{ name: "Vercel", domain: "vercel.com" }], keywords: ["pricing"], platforms: ["x"], channels: ["email"],
})!;
const offered = offerSettings(offer, "zh", "Asia/Shanghai");

test("the backend's sentence with the frequency it runs at is read, only with what was asked for", () => {
  assert.equal(offer.suggested_question, "每 6 小时查一次 Vercel");
  assert.equal(readMonitorOffer({ subject: "x", prompt: "y", suggested_question: "z" })?.suggested_question, undefined);
  const plan = readPlanReply({ targets: [{ name: "Vercel" }], keywords: [], platforms: ["x"], summary: "", schedule: "hourly", every: 6, schedule_asked: "每 5 小时", suggested_question: "每 6 小时查一次 Vercel" } as PlanSuggestion, offered);
  assert.ok("patch" in plan && plan.suggestedQuestion === "每 6 小时查一次 Vercel");
  const without = readPlanReply({ targets: [{ name: "Vercel" }], keywords: [], platforms: ["x"], summary: "", schedule: "hourly", every: 6, suggested_question: "z" } as PlanSuggestion, offered);
  assert.ok("patch" in without && without.suggestedQuestion === undefined);
});

test("a monitor's title: the sentence with the frequency it runs at while it runs at it, else what was said", () => {
  const asked = scheduleAsked(offer.schedule_asked, offered, offered);
  assert.equal(savedQuestion(offered.question, offer.suggested_question, asked), "每 6 小时查一次 Vercel");
  const byHand = { ...offered, every_hours: 8 };
  assert.equal(savedQuestion(byHand.question, offer.suggested_question, scheduleAsked(offer.schedule_asked, byHand, offered)), "每 5 小时查一次 Vercel");
  assert.equal(savedQuestion("每 5 小时查一次 Vercel", undefined, asked), "每 5 小时查一次 Vercel");
});

test("the card as saved: its values in the card's shape; what was asked for goes once how often is changed by hand", () => {
  const changed: MonitorSettings = { ...offered, targets: [{ name: "Copilot", domain: "github.com" }], keywords: [], platforms: ["reddit", "x"], channels: [] };
  const kept = offerFromSettings(offer, changed, offered);
  assert.equal(kept.subject, "Vercel");
  assert.equal(kept.prompt, "每 5 小时查一次 Vercel");
  assert.deepEqual(kept.targets, [{ name: "Copilot", domain: "github.com" }]);
  assert.deepEqual(kept.keywords, []);
  assert.deepEqual(kept.channels, []);
  assert.equal(kept.schedule_asked, "每 5 小时");
  assert.equal(kept.suggested_question, "每 6 小时查一次 Vercel");
  assert.equal("hour" in kept, false);
  // Read back as the card is after a reload, it is the same card, keywords and channels left empty included
  // (joint run of task #52: no channel stays no channel, not the default ones).
  const back = offerSettings(readMonitorOffer(JSON.parse(JSON.stringify(kept)))!, "zh", "Asia/Shanghai");
  assert.deepEqual([back.targets, back.keywords, back.platforms, back.channels, back.every_hours], [changed.targets, [], ["reddit", "x"], [], 6]);
  const daily = offerFromSettings(offer, { ...offered, frequency: "daily", hour: 8, minute: 30 }, offered);
  assert.deepEqual([daily.schedule, daily.hour, daily.minute, daily.every], ["daily", 8, 30, undefined]);
  assert.equal(daily.schedule_asked, undefined);
  assert.equal(daily.suggested_question, undefined);
});

test("「更多设置」 carries what was asked for and the sentence to save, so the form says and saves the same", () => {
  const href = monitorPrefillHref(settingsPrefill(offered, "msg_1", { scheduleAsked: "每 5 小时", suggestedQuestion: "每 6 小时查一次 Vercel" }));
  const back = parseMonitorPrefill(new URLSearchParams(href.split("?")[1]));
  assert.equal(back?.scheduleAsked, "每 5 小时");
  assert.equal(back?.suggestedQuestion, "每 6 小时查一次 Vercel");
  assert.equal(back?.prompt, "每 5 小时查一次 Vercel");
  const plain = parseMonitorPrefill(new URLSearchParams(monitorPrefillHref(settingsPrefill(offered, "msg_1")).split("?")[1]));
  assert.equal(plain?.scheduleAsked, undefined);
});

test("the pages: the card saves its changes, a monitor deleted leaves the card as if none was made", () => {
  const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");
  const card = read("components/chat/monitor-offer-card.tsx");
  const page = read("app/(workspace)/ask/page.tsx");
  const form = read("components/report-monitors/monitor-form.tsx");
  // Saved once the card could be made as it is, and before it is made.
  assert.match(card, /if \(drafts && !monitorCardProblem\(next, minInterval\)\)/);
  assert.match(card, /await drafts\?\.flush\(\)\s*\/\/[^\n]*\n\s*const created = await createMonitor\(cleaned\(\{ \.\.\.s, question: savedQuestion\(/);
  assert.match(card, /\{drafts\?\.failed && <DraftNotSaved onRetry=\{drafts\.retry\} \/>\}/);
  // Deleted: no 「已删除」 any more, the draft shows.
  assert.doesNotMatch(card, /t\.deleted/);
  // Signed in: PATCH on the card's message; as a guest: card_edits in the browser on every change.
  assert.match(page, /saveCardDraft\(conversationId, key, \{ monitor: toApi\(cleaned\(settings\)\) \}, leaving\)/);
  assert.match(page, /saveCardDraft\(conversationId, key, \{ subject: trimmed \}, leaving\)/);
  assert.match(page, /save: \(settings\) => keepGuestCardEdit\(message\.id, \{ monitor: toApi\(settings\) \}\)/);
  assert.match(page, /keepGuestCardEdit\(message\.id, \{ subject: subject\.trim\(\) \}\)/);
  // The form saves the sentence with the frequency it runs at.
  assert.match(form, /onSubmit\(cleaned\(\{ \.\.\.s, question: savedQuestion\(s\.question, asked\?\.suggested, asked && scheduleAsked\(asked\.text, s, asked\.as\)\) \}\)\)/);
});

test("leaving the page: what waits is sent told so (kept alive), a save sent later is not", async () => {
  const told: boolean[] = [];
  const saver = createDraftSaver({ wait: 5, onSaved: () => undefined, onFailed: () => undefined });
  saver.queue("a", async (leaving) => told.push(leaving));
  await saver.flush(undefined, true);
  saver.queue("a", async (leaving) => told.push(leaving));
  await tick(20);
  assert.deepEqual(told, [true, false]);
});

test("review fixes: the save on leaving is kept alive; 「生成报告」 waits for the save; a typed 「名字 · 网址」 keeps its name", () => {
  const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");
  assert.match(read("lib/api/agent.ts"), /\.\.\.\(leaving \? \{ keepalive: true \} : \{\}\)/);
  assert.match(read("hooks/use-card-drafts.ts"), /saver\.current\.flush\(undefined, true\)/);
  assert.match(read("app/(workspace)/ask/page.tsx"), /return \(draft\?\.flush\(\) \?\? Promise\.resolve\(\)\)\.then\(\(\) => onGenerate\(/);
  // Waiting for that save, the card takes no second click (no report started twice).
  const reportCard = read("components/chat/report-offer-card.tsx");
  assert.match(reportCard, /if \(readOnly \|\| sending\) return/);
  assert.match(reportCard, /setSending\(true\)\s*void Promise\.resolve\(onGenerate\(subject\.trim\(\)\)\)\.finally\(\(\) => setSending\(false\)\)/);
  assert.match(reportCard, /disabled=\{readOnly \|\| sending\}/);
  assert.match(read("components/report-monitors/targets-input.tsx"), /targetsFromLabels\(labels, \[\.\.\.targets, \.\.\.\[\.\.\.typed\.current\]\.reverse\(\)\]\)/);
});

test("joint run: a report card takes the subject read again after a reload; the reader's typing is not reset", () => {
  const card = readFileSync(join(process.cwd(), "components/chat/report-offer-card.tsx"), "utf8");
  assert.match(card, /if \(suggestedSubject !== given\) \{\s*setGiven\(suggestedSubject\)\s*if \(suggestedSubject !== subject\) setSubject\(suggestedSubject\)/);
});
