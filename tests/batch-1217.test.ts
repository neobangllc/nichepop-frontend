import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, test } from "node:test";

// The 12-17 retest batch (task #54): usage read again without a reload (C7), 明细 to /credits (E4),
// each page once among a reply's sources and a refused first question leaving no chat (#64).

const read = (...parts: string[]) => readFileSync(path.join(process.cwd(), ...parts), "utf8");

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function load() {
  process.env.NEXT_PUBLIC_API_BASE_URL = "https://api.example.com/api/v1";
  delete process.env.NEXT_PUBLIC_DEMO_MODE;
  for (const mod of ["../lib/env", "../lib/api", "../lib/auth", "../lib/demo", "../lib/api/client", "../lib/api/agent", "../lib/data/chat", "../lib/data/run-error"]) {
    delete require.cache[require.resolve(mod)];
  }
  return {
    agent: require("../lib/api/agent") as typeof import("../lib/api/agent"),
    chat: require("../lib/data/chat") as typeof import("../lib/data/chat"),
    runErrors: require("../lib/data/run-error") as typeof import("../lib/data/run-error"),
  };
}

test("C7: /usage, the account menu and every monitor change read the account's usage again", () => {
  const usage = read("app", "(workspace)", "usage", "page.tsx");
  // Opening the page reads it again (what was shown stays until the new one comes).
  assert.match(usage, /useEffect\(\(\) => \{\n\s+void refresh\(\)\n\s+\}, \[refresh\]\)/);
  const menu = read("components", "user-menu.tsx");
  assert.match(menu, /<DropdownMenu onOpenChange=\{\(open\) => \{ if \(open\) void refresh\(\) \}\}>/);
  // Made, changed (paused, resumed, edited), deleted, run, stopped: one place every page goes through.
  const hooks = read("hooks", "use-report-monitors.ts");
  const actions = hooks.slice(hooks.indexOf("export function useMonitorCacheActions"), hooks.indexOf("export const POLL_HOLD_TICKS"));
  for (const name of ["onMonitorCreated", "onMonitorUpdated", "onMonitorDeleted", "onMonitorRan"]) {
    const body = actions.slice(actions.indexOf(`const ${name}`));
    const end = body.indexOf("\n  )\n");
    assert.match(body.slice(0, end), /usageChanged\(\)/, name);
  }
  // A run's end on its pages, a report delivered, an Ask AI reply ending: read already (kept).
  const pages = read("components", "report-monitors", "pages.tsx");
  assert.ok((pages.match(/void refreshAccount\(\)/g) ?? []).length >= 2);
  assert.match(read("hooks", "use-daily-reports.ts"), /if \(!DEMO_MODE\) void refresh\(\)/);
  assert.match(read("components", "workspace", "chat-store.tsx"), /onEnd: \(last\) => \{\n\s+void refresh\(\)/);
});

test("E4: the sidebar's points card 明细 opens /credits; the account menu's 用量 still opens /usage", () => {
  const shell = read("components", "workspace", "workspace-shell.tsx");
  assert.match(shell, /<Link href="\/credits" onClick=\{onNavigate\}[^>]*>\s*\{t\.ask\.usageLink\}/);
  assert.doesNotMatch(shell, /href="\/usage"/);
  const menu = read("components", "user-menu.tsx");
  assert.match(menu, /\{ href: "\/usage", label: t\.usage, icon: Gauge \}/);
});

test("#64: a page is listed once among a reply's sources; other pages of the site are not merged", () => {
  const { chat } = load();
  assert.deepEqual(
    chat.sourceUrls([
      "https://www.example.com/pricing/",
      "http://example.com/pricing",
      "https://Example.com/pricing?utm_source=x#plans",
      "https://example.com/blog",
      "https://example.com/pricing?plan=pro",
      "https://other.dev/",
      "https://other.dev",
    ]),
    ["https://www.example.com/pricing/", "https://example.com/blog", "https://example.com/pricing?plan=pro", "https://other.dev/"],
  );
  // Streamed: the same page again changes nothing; another page of the site is added.
  let messages: import("../lib/data/chat").ChatMessage[] = [{ id: "m1", role: "ai", type: "text", text: "", sources: [], ...chat.newRun() }];
  for (const url of ["https://example.com/a", "https://www.example.com/a/", "https://example.com/a#x", "https://example.com/b"]) {
    messages = chat.applyRunEvent(messages, "m1", { id: "", type: "source.added", data: { url } });
  }
  const reply = messages[0];
  assert.ok(reply.role === "ai" && reply.type === "text");
  assert.deepEqual(reply.sources, ["https://example.com/a", "https://example.com/b"]);
  // A saved reply read again lists them the same way.
  assert.deepEqual(chat.savedReply({ status: "completed", sources: ["https://x.io/p", "https://x.io/p/"] })?.sources, ["https://x.io/p"]);
});

const refusal = (status: number, data: Record<string, unknown>) => new Response(JSON.stringify({ code: status, msg: String(data.code), data }), { status, headers: { "content-type": "application/json" } });

test("#64: a first question refused for want of points is refused before the chat shows; other failures are the reply's", async () => {
  const { agent, runErrors } = load();
  const calls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push(`${init?.method ?? "GET"} ${String(input)}`);
    return refusal(402, { code: "INSUFFICIENT_CREDITS", need: 1, balance: 0, conversation_deleted: true });
  }) as typeof fetch;
  const abort = new AbortController();
  const error = await agent.openMessage("c1", "hi", "r1", "ask", "zh", abort.signal).then(() => null, (e: unknown) => e);
  assert.ok(error);
  assert.equal(runErrors.refusedNewChat(error), true);
  assert.deepEqual(runErrors.runError(error), { code: "INSUFFICIENT_CREDITS", need: 1, balance: 0, conversationDeleted: true });
  assert.deepEqual(calls, ["POST https://api.example.com/api/v1/agent/platform/conversations/c1/messages"]);
  // Busy, or 402 on a later message (the conversation stays): not this case.
  assert.equal(runErrors.refusedNewChat(await agent.openMessage("c1", "hi", "r2", "ask", "zh", abort.signal).catch((e: unknown) => e)), true);
  globalThis.fetch = (async () => refusal(402, { code: "INSUFFICIENT_CREDITS", need: 1, balance: 0 })) as typeof fetch;
  assert.equal(runErrors.refusedNewChat(await agent.openMessage("c1", "hi", "r3", "ask", "zh", abort.signal).catch((e: unknown) => e)), false);
  globalThis.fetch = (async () => refusal(409, { code: "BUSY" })) as typeof fetch;
  assert.equal(runErrors.refusedNewChat(await agent.openMessage("c1", "hi", "r4", "ask", "zh", abort.signal).catch((e: unknown) => e)), false);
  assert.equal(runErrors.refusedNewChat(new Error("offline")), false);
});

test("#64: the page sends a new chat's first message before showing it, and a refusal leaves the address and the list alone", () => {
  const page = read("app", "(workspace)", "ask", "page.tsx");
  const send = page.slice(page.indexOf("const send = useCallback("), page.indexOf("const retryReply ="));
  const openAt = send.indexOf("await response");
  const shownAt = send.indexOf("updateConversation(id,");
  const pinnedAt = send.indexOf("pinChat(id)");
  assert.ok(openAt > 0 && openAt < shownAt && shownAt < pinnedAt, "opened before it is shown and put in the address");
  // Refused with the conversation deleted: the question back in the box, the reason under it, nothing else.
  assert.match(send, /if \(!opened \|\| refusedNewChat\(error\)\) \{\n\s+setDraft\(\(current\) => current \|\| value\)\n\s+setComposerError\(runError\(error\)\)\n\s+starting\.current = false\n\s+return/);
  // The stream opened is the one read on: the message is not sent twice.
  assert.match(send, /followOpened\(first\.response, options\)/);
});

test("D7: the program's sentence comes first and stays first, as it streamed and after a reload", () => {
  const { chat } = load();
  const said = "已把「Notion 动态」的时间从每天 9:00 改成每天 17:00。";
  const answer = "Notion 最近在 X 上讨论最多的是 AI 功能。";
  const content = `${said}\n\n${answer}`;
  let messages: import("../lib/data/chat").ChatMessage[] = [{ id: "m1", role: "ai", type: "text", text: "", sources: [], ...chat.newRun() }];
  const events = [
    { type: "run.created", data: { run_id: "r1" } },
    { type: "message.delta", data: { delta: `${said}\n\n` } },
    { type: "message.delta", data: { delta: answer } },
    { type: "message.completed", data: { content } },
    { type: "run.completed", data: { credits_charged: 1 } },
  ];
  const seen: string[] = [];
  for (const [i, event] of events.entries()) {
    messages = chat.applyRunEvent(messages, "m1", { id: String(i + 1), ...event } as never);
    const m = messages[0];
    if (m.role === "ai" && m.type === "text" && m.text) seen.push(m.text);
  }
  // While streaming the sentence is there before any of the answer, and the answer only ever follows it.
  assert.ok(seen.every((text) => text.startsWith(said)));
  const live = messages[0];
  assert.ok(live.role === "ai" && live.type === "text");
  assert.equal(live.text, content);
  // Read again from the conversation: the same text, the same order.
  const saved = chat.messagesFromServer([
    { id: "u1", conversation_id: "c1", sequence: 1, role: "user", content: "改到 17 点，顺便说说 Notion 最近怎么样", status: "completed", type: "text", created_at: "2026-12-17T09:00:00Z" },
    { id: "a1", conversation_id: "c1", run_id: "r1", sequence: 2, role: "assistant", content, status: "completed", type: "text", payload: { status: "completed", credits_charged: 1, sources: [], steps: [], notices: [] }, created_at: "2026-12-17T09:00:05Z" },
  ]);
  const reloaded = saved.find((m) => m.id === "a1");
  assert.ok(reloaded && reloaded.role === "ai" && reloaded.type === "text");
  assert.equal(reloaded.text, live.text);
});
