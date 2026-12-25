import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Module from "node:module";
import path from "node:path";
import vm from "node:vm";
import { afterEach, test } from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { MarketReport } from "../lib/types";

// Shared report pages (/r/:id): signed in with any account the reader sees the whole report from
// GET /agent/platform/shared-reports/:id/full; signed out, or when that fails, the trimmed copy.

const resolver = Module as unknown as { _resolveFilename: (request: string, ...rest: unknown[]) => string };
const resolve = resolver._resolveFilename;
resolver._resolveFilename = function (request: string, ...rest: unknown[]) {
  const mapped = request.startsWith("@/") ? path.join(__dirname, "..", request.slice(2)) : request;
  return resolve.call(this, mapped, ...rest);
};

const SESSION_KEY = "go-modules.quickstart-nextjs.session";
const originalFetch = globalThis.fetch;

class MemoryStorage {
  private readonly data = new Map<string, string>();
  getItem(key: string) {
    return this.data.has(key) ? this.data.get(key)! : null;
  }
  setItem(key: string, value: string) {
    this.data.set(key, value);
  }
  removeItem(key: string) {
    this.data.delete(key);
  }
}

function validSession(token = "tok-1") {
  return JSON.stringify({ token, expires_at: new Date(Date.now() + 3600_000).toISOString(), user: { id: "u1", email: "a@b.c" } });
}

function installWindow(session?: string) {
  const localStorage = new MemoryStorage();
  if (session) localStorage.setItem(SESSION_KEY, session);
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { localStorage, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true },
  });
  return localStorage;
}

afterEach(() => {
  globalThis.fetch = originalFetch;
  delete (globalThis as { window?: unknown }).window;
});

function loadReports(): typeof import("../lib/api/reports") {
  process.env.NEXT_PUBLIC_API_BASE_URL = "https://api.example.com/api/v1";
  delete process.env.NEXT_PUBLIC_DEMO_MODE;
  for (const mod of ["../lib/env", "../lib/api", "../lib/auth", "../lib/demo", "../lib/api/client", "../lib/api/reports"]) {
    delete require.cache[require.resolve(mod)];
  }
  return require("../lib/api/reports");
}

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function recordFetch(respond: () => Response | Promise<Response>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    return respond();
  }) as typeof fetch;
  return calls;
}

test("signed out, the full report is not asked for", async () => {
  const reports = loadReports();
  installWindow();
  const calls = recordFetch(() => jsonResponse(200, { code: 200, data: { report: { id: "r" } } }));
  assert.equal(await reports.getFullSharedReport("abc", "en"), null);
  assert.equal(calls.length, 0);
});

test("signed in, the full report comes from the platform endpoint with the reader's token", async () => {
  const reports = loadReports();
  installWindow(validSession("tok-1"));
  const calls = recordFetch(() => jsonResponse(200, { code: 200, data: { kind: "market", report: { id: "rep1", kind: "market" }, hidden: {} } }));
  const shared = await reports.getFullSharedReport("a/b", "en");
  assert.equal(shared?.report.id, "rep1");
  assert.equal(calls[0].url, "https://api.example.com/api/v1/agent/platform/shared-reports/a%2Fb/full");
  assert.equal(new Headers(calls[0].init?.headers).get("Authorization"), "Bearer tok-1");
});

test("a link turned off (404) or a stale session (401) keeps the trimmed copy; other failures throw", async () => {
  const reports = loadReports();
  installWindow(validSession());
  recordFetch(() => jsonResponse(404, { code: 404, msg: "not found", data: null }));
  assert.equal(await reports.getFullSharedReport("abc", "en"), null);

  installWindow(validSession());
  recordFetch(() => jsonResponse(401, { code: 401, msg: "unauthorized", data: null }));
  assert.equal(await reports.getFullSharedReport("abc", "en"), null);

  installWindow(validSession());
  recordFetch(() => jsonResponse(500, { code: 500, msg: "boom", data: null }));
  await assert.rejects(reports.getFullSharedReport("abc", "en"));

  installWindow(validSession());
  recordFetch(() => Promise.reject(new TypeError("fetch failed")));
  await assert.rejects(reports.getFullSharedReport("abc", "en"));
});

// The <head> script, run as a browser would: before anything is painted.
function runHeadScript(pathname: string, session: string | null) {
  const { sharePendingScript, SHARE_PENDING_ATTR, SHARE_PENDING_MS } = require("../lib/share-gate") as typeof import("../lib/share-gate");
  const attrs = new Map<string, string>();
  const timers: { fn: () => void; ms: number }[] = [];
  const storage = new MemoryStorage();
  if (session !== null) storage.setItem(SESSION_KEY, session);
  vm.runInNewContext(sharePendingScript, {
    location: { pathname },
    localStorage: storage,
    document: {
      documentElement: {
        setAttribute: (name: string, value: string) => attrs.set(name, value),
        removeAttribute: (name: string) => attrs.delete(name),
      },
    },
    setTimeout: (fn: () => void, ms: number) => timers.push({ fn, ms }),
    JSON,
    Date,
  });
  return { pending: () => attrs.has(SHARE_PENDING_ATTR), timers, SHARE_PENDING_MS };
}

test("the head script holds the page only for a signed-in reader on a shared report, and lets go after the fallback", () => {
  const signedIn = runHeadScript("/r/abc", validSession());
  assert.equal(signedIn.pending(), true);
  assert.equal(signedIn.timers.length, 1);
  assert.equal(signedIn.timers[0].ms, signedIn.SHARE_PENDING_MS);
  signedIn.timers[0].fn();
  assert.equal(signedIn.pending(), false);

  assert.equal(runHeadScript("/r/abc", null).pending(), false, "signed-out visitors and crawlers see the page at once");
  const expired = JSON.stringify({ token: "t", expires_at: new Date(Date.now() - 1000).toISOString(), user: { id: "u1" } });
  assert.equal(runHeadScript("/r/abc", expired).pending(), false);
  assert.equal(runHeadScript("/r/abc", "{not json").pending(), false);
  assert.equal(runHeadScript("/r/abc", JSON.stringify({ token: "t", expires_at: "2999-01-01T00:00:00Z" })).pending(), false, "no user id is not a session");
  assert.equal(runHeadScript("/reports/abc", validSession()).pending(), false, "other pages are untouched");
  assert.equal(runHeadScript("/r/abc/extra", validSession()).pending(), false);
});

const market: MarketReport = {
  id: "rpt_share",
  kind: "market",
  query: "AI 剪辑",
  createdAt: "2026-12-09T00:00:00Z",
  headline: "测试市场报告",
  metrics: [{ label: "月搜索量", value: "10,000", note: "近 30 天" }],
  trend: [10, 20, 30],
  players: [
    { domain: "a.com", traffic: "10K/mo", trend: "up", pricing: "$19/mo", overlap: "高", note: "玩家 A" },
    { domain: "b.com", traffic: "8K/mo", trend: "up", pricing: "$29/mo", overlap: "中", note: "玩家 B" },
    { domain: "c.com", traffic: "6K/mo", trend: "up", pricing: "$9/mo", overlap: "低", note: "玩家 C" },
  ],
  rising: [{ keyword: "ai video", growth: "+50%", volume: 5000, kd: 20 }],
  complaints: [{ text: "太贵了", source: "Reddit", count: "5 条" }],
  openings: ["切入垂直场景"],
  sources: [],
};

function render(element: React.ReactElement, locale: "zh" | "en" = "zh") {
  const { LocaleProvider } = require("../components/i18n/locale-provider") as typeof import("../components/i18n/locale-provider");
  return renderToStaticMarkup(React.createElement(LocaleProvider, { locale } as React.ComponentProps<typeof LocaleProvider>, element));
}

test("the trimmed copy keeps the sign-up note and the free-trial call", () => {
  const { SharedReportBody } = require("../components/share/shared-report-content") as typeof import("../components/share/shared-report-content");
  const html = render(React.createElement(SharedReportBody, { report: market, full: false }));
  assert.match(html, /报告的其余部分注册后可见/);
  assert.match(html, /免费开始/);
  assert.doesNotMatch(html, /玩家 C/);
  assert.doesNotMatch(html, /切入垂直场景/);
});

test("the full report shows everything, without the sign-up note or the free-trial call", () => {
  const { SharedReportBody } = require("../components/share/shared-report-content") as typeof import("../components/share/shared-report-content");
  for (const locale of ["zh", "en"] as const) {
    const html = render(React.createElement(SharedReportBody, { report: market, full: true }), locale);
    assert.match(html, /玩家 C/);
    assert.match(html, /切入垂直场景/);
    assert.doesNotMatch(html, /注册后可见|after sign-up/);
    assert.doesNotMatch(html, /免费开始|Try it free/);
  }
});

test("the server render is the trimmed copy, with a loading line that only shows while the page is held", () => {
  const { SharedReportContent } = require("../components/share/shared-report-content") as typeof import("../components/share/shared-report-content");
  const html = render(React.createElement(SharedReportContent, { shareId: "abc", report: market }));
  assert.match(html, /data-share-loading/);
  assert.match(html, /正在读取完整报告/);
  assert.match(html, /data-share-content/);
  assert.match(html, /报告的其余部分注册后可见/);
  const css = readFileSync(path.join(process.cwd(), "app", "globals.css"), "utf8");
  assert.match(css, /html:not\(\[data-share-pending\]\) \[data-share-loading\]\s*\{\s*display: none;/);
  assert.match(css, /html\[data-share-pending\] \[data-share-content\]\s*\{\s*display: none;/);
});

test("the shared page no longer has the 'shared report · generated by NichePop' line", () => {
  const { getDictionary } = require("../lib/i18n") as typeof import("../lib/i18n");
  for (const locale of ["zh", "en"] as const) {
    const share = getDictionary(locale).share as Record<string, unknown>;
    assert.equal("badge" in share, false);
    assert.doesNotMatch(JSON.stringify(share), /AI 分析师生成|generated by NichePop/);
  }
  const page = readFileSync(path.join(process.cwd(), "app", "r", "[id]", "page.tsx"), "utf8");
  assert.doesNotMatch(page, /badge/);
});
