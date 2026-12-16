import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, test } from "node:test";
import type { Message, RunEvent } from "../lib/api/agent";
import type { ReportMonitor } from "../lib/api/report-monitors";
import { isMade, offerMonitorView, readOfferMonitor } from "../lib/data/ask-intents";
import { applyRunEvent, editedMonitorUnder, generateAgainCard, markReportsDeleted, messagesFromServer, newRun, type ChatMessage } from "../lib/data/chat";
import { readMonitorParts } from "../lib/data/monitor-offer";
import { cardView } from "../lib/data/report-card";

// Task #54: a sentence in Ask AI changes a monitor already made; made cards show the monitor as it is
// now; a deleted report the report mode started comes back as a card to generate it again.

const message = (over: Partial<Message>): Message => ({ id: "m", conversation_id: "c", sequence: 1, role: "user", content: "", status: "completed", type: "text", created_at: "", ...over });
const ev = (type: RunEvent["type"], data: unknown, id = "1") => ({ id, type, data }) as RunEvent;
const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

const apiMonitor = (over: Record<string, unknown> = {}, settings: Record<string, unknown> = {}) => ({
  id: "rcfg_1",
  name: "Linear",
  status: "active",
  actions: ["run_now", "pause", "edit", "delete"],
  settings_version: 3,
  updated_at: "2026-12-16T01:00:00Z",
  settings: { question: "每 6 小时看一次 Linear", description: "Linear 的新动态", targets: [{ name: "Linear", domain: "linear.app" }], keywords: ["pricing"], platforms: ["x", "reddit"], frequency: "hourly", every_hours: 6, minute: 0, hour: 9, timezone: "Asia/Shanghai", channels: ["email", "feishu"], locale: "zh", ...settings },
  ...over,
});

test("a made card's monitor is the whole monitor; an older snapshot is read as partial (name, schedule, state)", () => {
  const whole = readOfferMonitor(apiMonitor());
  assert.ok(isMade(whole) && !whole.partial);
  if (!isMade(whole)) return;
  assert.deepEqual(whole.settings.targets, [{ name: "Linear", domain: "linear.app" }]);
  assert.deepEqual(whole.settings.keywords, ["pricing"]);
  assert.deepEqual(whole.settings.channels, ["email", "feishu"]);
  assert.equal(whole.settings.description, "Linear 的新动态");
  assert.equal(whole.settings_version, 3);
  // Read again from a cached chat: the same.
  assert.deepEqual(readOfferMonitor(JSON.parse(JSON.stringify(whole))), whole);
  const old = readOfferMonitor({ id: "rcfg_1", name: "Linear", schedule: { frequency: "daily", hour: 9, minute: 30 }, status: "paused", paused_reason: "user" });
  assert.ok(isMade(old) && old.partial && old.settings.hour === 9 && old.status === "paused");
  // A cached partial stays partial.
  assert.ok(isMade(readOfferMonitor(JSON.parse(JSON.stringify(old)))) && (readOfferMonitor(JSON.parse(JSON.stringify(old))) as { partial?: true }).partial);
  assert.equal(readOfferMonitor(null), null);
});

test("the card shows the newer reading of the monitor: the chat's or the fresh list's; gone from the list, it is deleted and remembers how it was", () => {
  const changedHere = readOfferMonitor(apiMonitor({ settings_version: 4 }, { frequency: "daily", hour: 9 })) as ReportMonitor;
  const listed = readOfferMonitor(apiMonitor({ status: "paused", paused_reason: "user" })) as ReportMonitor;
  // Changed in Ask AI (version 4) while the list still has version 3: the settings stay the newer, the state is the list's.
  const shown = offerMonitorView(changedHere, { monitors: [listed], fresh: true });
  assert.ok(isMade(shown) && shown.settings.frequency === "daily" && shown.status === "paused");
  // The list newer: the list.
  const newerList = readOfferMonitor(apiMonitor({ settings_version: 5 }, { channels: [] })) as ReportMonitor;
  assert.equal(offerMonitorView(changedHere, { monitors: [newerList], fresh: true }), newerList);
  // Not in a fresh list: deleted, with how it was.
  assert.deepEqual(offerMonitorView(changedHere, { monitors: [], fresh: true }), { id: "rcfg_1", deleted: true, last: changedHere });
  // A cached list decides nothing.
  assert.equal(offerMonitorView(changedHere, { monitors: [], fresh: false }), changedHere);
});

test("what a sentence changed on a monitor, by the backend's names", () => {
  assert.deepEqual(readMonitorParts(["schedule"]), ["schedule"]);
  assert.deepEqual(readMonitorParts(["hour", "weekdays", "timezone", "keywords"]), ["schedule", "keywords"]);
  assert.deepEqual(readMonitorParts(["name", "description", "channels"]), ["name", "description", "channels"]);
  assert.deepEqual(readMonitorParts([]), []);
  assert.equal(readMonitorParts(["something_new"]).length, 7);
  assert.deepEqual(readMonitorParts(undefined), []);
});

const card = (over: Partial<Extract<ChatMessage, { type: "monitor_offer" }>> = {}): ChatMessage => ({ id: "mo", role: "ai", type: "monitor_offer", offer: { subject: "Linear", prompt: "Linear 的新动态" }, offerMessageId: "mo", monitor: readOfferMonitor(apiMonitor()), ...over });
const reply = (id: string): ChatMessage => ({ id, role: "ai", type: "text", text: "", sources: [], ...newRun() });

test("monitor.updated with a card made into it: the card shows the monitor as it is now, its changed parts lit once; the reply charged nothing says so", () => {
  const updated = apiMonitor({ settings_version: 4, updated_at: "2026-12-16T02:00:00Z" }, { frequency: "daily", hour: 9, minute: 0 });
  const event = ev("monitor.updated", { monitor: updated, changed: ["schedule"], message_id: "mo" });
  const messages = applyRunEvent([card(), reply("r")], "r", event);
  const [made, answer] = messages;
  assert.ok(made.role === "ai" && made.type === "monitor_offer" && isMade(made.monitor));
  if (made.role !== "ai" || made.type !== "monitor_offer" || !isMade(made.monitor) || answer.role !== "ai" || answer.type !== "text") return;
  assert.equal(made.monitor.settings.frequency, "daily");
  assert.deepEqual(made.lit, { n: 1, changed: ["schedule"] });
  assert.equal(answer.cardEdit, true);
  assert.equal(answer.monitorEdit?.cardMessageId, "mo");
  // Shown on the card: nothing under the reply.
  assert.equal(editedMonitorUnder(messages, answer), null);
  // Replayed: nothing changes.
  assert.equal(applyRunEvent(messages, "r", event), messages);
  // Already so (changed: []): the card takes the monitor, nothing lights.
  const same = applyRunEvent([card(), reply("s")], "s", ev("monitor.updated", { monitor: apiMonitor(), changed: [], message_id: "mo" }));
  assert.ok(same[0].role === "ai" && same[0].type === "monitor_offer" && same[0].lit === undefined);
  // Without message_id, the latest card made into that monitor.
  const found = applyRunEvent([card(), reply("t")], "t", ev("monitor.updated", { monitor: updated, changed: ["keywords"] }));
  assert.ok(found[0].role === "ai" && found[0].type === "monitor_offer" && found[0].lit?.changed[0] === "keywords");
  // A monitor that cannot be read leaves everything alone.
  const unread = [card(), reply("u")];
  assert.equal(applyRunEvent(unread, "u", ev("monitor.updated", { monitor: null, changed: ["schedule"] })), unread);
});

test("monitor.updated with no card in the conversation: the monitor shows under the reply, only under the latest one that changed it", () => {
  const first = applyRunEvent([reply("r1")], "r1", ev("monitor.updated", { monitor: apiMonitor({ settings_version: 4 }), changed: ["keywords"] }));
  const r1 = first[0];
  assert.ok(r1.role === "ai" && r1.type === "text" && r1.monitorEdit?.live && isMade(r1.monitorEdit.monitor));
  assert.ok(isMade(editedMonitorUnder(first, r1)));
  const both = applyRunEvent([...first, reply("r2")], "r2", ev("monitor.updated", { monitor: apiMonitor({ settings_version: 5 }), changed: ["channels"] }));
  assert.equal(editedMonitorUnder(both, both[0]), null);
  assert.ok(isMade(editedMonitorUnder(both, both[1])));
  // run.completed names the monitor too: no points charged is said even if the event was missed.
  const done = applyRunEvent([reply("r3")], "r3", ev("run.completed", { credits_charged: 0, monitor_edit_id: "rcfg_1" }));
  assert.ok(done[0].role === "ai" && done[0].type === "text" && done[0].cardEdit === true);
});

test("read with the chat: a reply that changed a monitor brings it (under it when no card is made into it); deleted, nothing", () => {
  const withoutCard = messagesFromServer([
    message({ id: "q", content: "把 Linear 改成每天", sequence: 1 }),
    message({ id: "a", role: "assistant", content: "已把「Linear」的监控从每 6 小时改成每天 09:00。", sequence: 2, payload: { monitor_edit: { monitor_id: "rcfg_1", changed: ["schedule"] } }, monitor: apiMonitor() } as Partial<Message>),
  ]);
  const a = withoutCard[1];
  assert.ok(a.role === "ai" && a.type === "text" && a.cardEdit && a.monitorEdit && !a.monitorEdit.live);
  assert.ok(isMade(editedMonitorUnder(withoutCard, a)));
  const deleted = messagesFromServer([message({ id: "a", role: "assistant", content: "x", payload: { monitor_edit: { monitor_id: "rcfg_1", changed: ["schedule"] } }, monitor: null } as Partial<Message>)]);
  assert.equal(editedMonitorUnder(deleted, deleted[0]), null);
  const withCard = messagesFromServer([
    message({ id: "mo", role: "assistant", type: "monitor_offer", sequence: 1, payload: { subject: "Linear", prompt: "p" }, monitor: apiMonitor() } as Partial<Message>),
    message({ id: "a", role: "assistant", content: "x", sequence: 2, payload: { monitor_edit: { monitor_id: "rcfg_1", changed: ["schedule"], card_message_id: "mo" } }, monitor: apiMonitor() } as Partial<Message>),
  ]);
  assert.ok(withCard[0].role === "ai" && withCard[0].type === "monitor_offer" && isMade(withCard[0].monitor) && withCard[0].monitor.settings.keywords[0] === "pricing");
  assert.equal(editedMonitorUnder(withCard, withCard[1]), null);
});

test("a report the report mode started, deleted: back as a card to generate it again; one started from an offer brings the offer back instead", () => {
  const loaded = messagesFromServer([
    message({ id: "q", content: "Linear", mode: "report", sequence: 1 }),
    message({ id: "rep", role: "assistant", type: "report", sequence: 2, payload: { kind: "product", subject: "Linear (linear.app)", report_id: "rpt_1" }, report: null } as Partial<Message>),
    message({ id: "off", role: "assistant", type: "report_offer", sequence: 3, payload: { kind: "market", subject: "AI 笔记", estimate_credits: [20, 20] }, report_id: "" } as Partial<Message>),
    message({ id: "req", role: "user", type: "report_request", sequence: 4, payload: { report_id: "rpt_2", offer_message_id: "off" } }),
    message({ id: "rep2", role: "assistant", type: "report", sequence: 5, payload: { kind: "market", subject: "AI 笔记", report_id: "rpt_2" }, report: null } as Partial<Message>),
  ]);
  const mode = loaded.find((m) => m.id === "rep");
  const offered = loaded.find((m) => m.id === "rep2");
  assert.ok(mode?.role === "report" && offered?.role === "report");
  if (mode?.role !== "report" || offered?.role !== "report") return;
  assert.deepEqual(cardView(mode), { kind: "deleted" });
  assert.equal(mode.subject, "Linear (linear.app)");
  assert.equal(generateAgainCard(loaded, mode), true);
  assert.equal(offered.fromOffer, true);
  assert.equal(generateAgainCard(loaded, offered), false);

  // Deleted while the page is open: the offer that made it lets go of it, and it still knows it came from the offer.
  const live: ChatMessage[] = [
    { id: "o", role: "ai", type: "offer", offer: { kind: "product", subject: "x", estimate_credits: [20, 20], kinds: [] }, kind: "product", reportId: "rpt_9" },
    { id: "c", role: "report", kind: "product", subject: "x", reportId: "rpt_9", ...newRun(), status: "done" },
    { id: "d", role: "report", kind: "product", subject: "y", reportId: "rpt_8", ...newRun(), status: "done" },
  ];
  const after = markReportsDeleted(live, [{ id: "rpt_9" }, { id: "rpt_8" }]);
  assert.equal(generateAgainCard(after, after[1] as Extract<ChatMessage, { role: "report" }>), false);
  assert.equal(generateAgainCard(after, after[2] as Extract<ChatMessage, { role: "report" }>), true);
});

test("the page: the made card reads the monitor; a deleted mode report comes back to generate again on the same message", () => {
  const page = read("app/(workspace)/ask/page.tsx");
  const cardSource = read("components/chat/monitor-offer-card.tsx");
  assert.match(cardSource, /if \(isMade\(monitor\)\) return <MadeMonitorCard monitor=\{monitor\} fallbackName=\{offer\.subject\} lit=\{lit\} \/>/);
  // Deleted: the draft starts from how the monitor was.
  assert.match(cardSource, /initialSettings=\{initialSettings \?\? last\?\.settings\}/);
  assert.match(page, /onGenerate\(kind, subject, \{ cardId: message\.id, offerMessageId: message\.id \}\)/);
  assert.match(page, /saveCardDraft\(conversationId, key, \{ subject: trimmed \}, leaving\)/);
  assert.match(page, /<MadeMonitorCard monitor=\{edited\} lit=\{\{ n: live \? 1 : 0, changed, live \}\} \/>/);
});

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function loadLayer(): typeof import("../lib/api/report-monitors") {
  process.env.NEXT_PUBLIC_API_BASE_URL = "https://api.example.com/api/v1";
  delete process.env.NEXT_PUBLIC_DEMO_MODE;
  for (const mod of ["../lib/env", "../lib/api", "../lib/auth", "../lib/demo", "../lib/api/client", "../lib/data/daily-reports", "../lib/api/report-monitors"]) {
    delete require.cache[require.resolve(mod)];
  }
  return require("../lib/api/report-monitors");
}

test("a save sends the settings version it opened with; changed elsewhere meanwhile, it comes back with the monitor as it is now; the description is never sent", async () => {
  const layer = loadLayer();
  const bodies: Record<string, unknown>[] = [];
  globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({ code: 409, msg: "changed", data: { code: "MONITOR_CHANGED", monitor: apiMonitor({ settings_version: 7 }) } }), { status: 409, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  const opened = layer.readMonitor(apiMonitor() as Parameters<typeof layer.readMonitor>[0]);
  await assert.rejects(layer.updateMonitor("rcfg_1", opened.settings, opened.settings_version), (error) => error instanceof layer.MonitorChanged && error.latest?.settings_version === 7);
  assert.equal(bodies[0].base_settings_version, 3);
  assert.equal("description" in bodies[0], false);
  // Without a version (an older page), none is sent.
  globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({ code: 200, msg: "ok", data: apiMonitor() }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  await layer.updateMonitor("rcfg_1", opened.settings);
  assert.equal("base_settings_version" in bodies[1], false);
  // The page says it where it is seen, and opens on the monitor as it is now.
  const pages = read("components/report-monitors/pages.tsx");
  assert.match(pages, /await updateMonitor\(id, settings, opened\.monitor\.settings_version\)/);
  assert.match(pages, /setOpened\(\{ monitor: latest, n: opened\.n \+ 1, changed: true \}\)/);
  // The line under a monitor's name: its description, without how often; none, no line.
  assert.match(pages, /\{s\.description && <p className="mt-0\.5 [^"]*text-sm leading-relaxed text-muted-foreground">\{s\.description\}<\/p>\}/);
  assert.doesNotMatch(pages, /settings\.question\}/);
});

test("review fixes: a missed monitor.updated still has the monitor read again; a draft turned made lights; a report-mode report found deleted while open comes back to generate", () => {
  // run.completed names the monitor while monitor.updated never came: the page reads it again (live, once by its key).
  const done = applyRunEvent([reply("r")], "r", ev("run.completed", { credits_charged: 0, monitor_edit_id: "rcfg_1" }));
  assert.ok(done[0].role === "ai" && done[0].type === "text" && done[0].monitorEdit?.live && done[0].monitorEdit.monitorId === "rcfg_1" && done[0].monitorEdit.monitor === undefined);
  assert.equal(editedMonitorUnder(done, done[0]), null);
  // Missed again in a later turn: another key, so the monitor is read again then too.
  const later = applyRunEvent([...done, reply("r2")], "r2", ev("run.completed", { credits_charged: 0, monitor_edit_id: "rcfg_1" }, "3"));
  const keys = later.flatMap((m) => (m.role === "ai" && m.type === "text" && m.monitorEdit?.key ? [m.monitorEdit.key] : []));
  assert.equal(new Set(keys).size, 2);
  // After monitor.updated, run.completed keeps what it brought.
  const both = applyRunEvent(applyRunEvent([reply("r")], "r", ev("monitor.updated", { monitor: apiMonitor(), changed: ["keywords"] })), "r", ev("run.completed", { credits_charged: 0, monitor_edit_id: "rcfg_1" }, "2"));
  assert.ok(both[0].role === "ai" && both[0].type === "text" && isMade(both[0].monitorEdit?.monitor));
  // The page still showed the card as a draft: it becomes the made card, and its change lights there.
  const draft = applyRunEvent([card({ monitor: null }), reply("s")], "s", ev("monitor.updated", { monitor: apiMonitor(), changed: ["schedule"], message_id: "mo" }));
  assert.ok(draft[0].role === "ai" && draft[0].type === "monitor_offer" && draft[0].lit?.live === true);
  // Found deleted while the page is open (its report read by id: 404): no offer here, so it comes back to generate.
  const mode: ChatMessage = { id: "rep", role: "report", kind: "product", subject: "Linear", reportId: "rpt_1", ...newRun(), status: "done" };
  assert.deepEqual(cardView(mode as Extract<ChatMessage, { role: "report" }>, { data: null }), { kind: "deleted" });
  assert.equal(generateAgainCard([mode], mode as Extract<ChatMessage, { role: "report" }>), true);
  // The made card shows what it looks out for, lit when changed.
  assert.match(read("components/chat/monitor-offer-card.tsx"), /<Row label=\{t\.focus\} lit=\{glows\("description"\)\} still>/);
  assert.match(read("app/(workspace)/ask/page.tsx"), /onMonitorUpdated\(edit\.id\)/);
});

test("joint run: a long word or website in the description wraps on the made card and on the monitor pages", () => {
  const wraps = /min-w-0 break-words \[overflow-wrap:anywhere\]/;
  assert.match(read("components/chat/monitor-offer-card.tsx"), new RegExp(`<span className="block ${wraps.source} text-foreground">\\{s\\.description\\}</span>`));
  const pages = read("components/report-monitors/pages.tsx");
  for (const line of [/\{s\.description && <p className="mt-0\.5 MW/, /<span className="MW">\{m\.settings\.description\}<\/span>/, /settings\.description && <p className="MW text-sm/]) {
    assert.match(pages, new RegExp(line.source.replace("MW", wraps.source)));
  }
});

test("backend #279: a monitor changed with no card here gets a real card under the reply (monitor.offer with the monitor, then monitor.updated), one card only, kept after a reload; deleted, it is a draft of its last settings", () => {
  const changed = apiMonitor({ settings_version: 4 }, { frequency: "weekly", weekdays: [5], hour: 17 });
  const offer = { subject: "Linear", prompt: "Linear 的新动态", message_id: "mo2", monitor: changed };
  let live = applyRunEvent([reply("r")], "r", ev("message.completed", { content: "已把「Linear」改成每周五 17:00。" }));
  live = applyRunEvent(live, "r", ev("monitor.offer", offer, "2"));
  live = applyRunEvent(live, "r", ev("monitor.updated", { monitor: changed, changed: ["schedule"], message_id: "mo2" }, "3"));
  live = applyRunEvent(live, "r", ev("run.completed", { credits_charged: 0, monitor_edit_id: "rcfg_1" }, "4"));
  assert.equal(live.length, 2);
  const [answer, made] = live;
  assert.ok(made.role === "ai" && made.type === "monitor_offer" && made.offerMessageId === "mo2" && isMade(made.monitor) && made.monitor.settings.frequency === "weekly");
  // Its change lights on it, though it came made: a card new in this visit.
  assert.ok(made.role === "ai" && made.type === "monitor_offer" && made.lit?.n === 1 && made.lit.live === true && made.lit.changed[0] === "schedule");
  assert.ok(answer.role === "ai" && answer.type === "text" && answer.monitorEdit?.cardMessageId === "mo2" && answer.cardEdit);
  assert.equal(editedMonitorUnder(live, answer), null);
  // A replayed stream adds nothing.
  assert.deepEqual(applyRunEvent(live, "r", ev("monitor.offer", offer, "2")), live);
  assert.deepEqual(applyRunEvent(live, "r", ev("monitor.updated", { monitor: changed, changed: ["schedule"], message_id: "mo2" }, "3")), live);

  // Read again: the card is a plain monitor_offer saved after the reply; nothing is drawn under the reply.
  const saved = (monitor: unknown) => messagesFromServer([
    message({ id: "q", content: "把 Linear 那个监控改成每周五下午 5 点", sequence: 1 }),
    message({ id: "a", role: "assistant", content: "已改。", sequence: 2, payload: { monitor_edit: { monitor_id: "rcfg_1", changed: ["schedule"], card_message_id: "mo2" } }, monitor } as Partial<Message>),
    message({ id: "mo2", role: "assistant", type: "monitor_offer", sequence: 3, payload: { subject: "Linear", prompt: "Linear 的新动态", frequency: "weekly", weekdays: [5], hour: 17 }, monitor } as Partial<Message>),
  ]);
  const loaded = saved(changed);
  assert.deepEqual(loaded.map((m) => m.id), ["q", "a", "mo2"]);
  assert.equal(editedMonitorUnder(loaded, loaded[1]), null);
  assert.equal(loaded.filter((m) => m.role === "ai" && m.type === "monitor_offer").length, 1);
  // Replayed onto the read conversation: still one card.
  assert.equal(applyRunEvent(loaded, "a", ev("monitor.offer", offer, "2")).length, 3);
  // The monitor deleted: the card is a draft again, of the settings it had (its payload).
  const gone = saved(null);
  const draft = gone[2];
  assert.ok(draft.role === "ai" && draft.type === "monitor_offer" && draft.monitor === null && draft.offer.subject === "Linear");
  assert.equal(editedMonitorUnder(gone, gone[1]), null);
});
