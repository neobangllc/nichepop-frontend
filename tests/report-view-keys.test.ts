import assert from "node:assert/strict";
import Module from "node:module";
import path from "node:path";
import { test } from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { MarketReport, ProductReport } from "../lib/types";

// The compiled component imports "@/…"; point that at the compiled tree.
const resolver = Module as unknown as { _resolveFilename: (request: string, ...rest: unknown[]) => string };
const resolve = resolver._resolveFilename;
resolver._resolveFilename = function (request: string, ...rest: unknown[]) {
  const mapped = request.startsWith("@/") ? path.join(__dirname, "..", request.slice(2)) : request;
  return resolve.call(this, mapped, ...rest);
};
const { LocaleProvider } = require("../components/i18n/locale-provider") as typeof import("../components/i18n/locale-provider");
const { ReportView } = require("../components/radar/report-view") as typeof import("../components/radar/report-view");

function renderReport(report: MarketReport | ProductReport) {
  const errors: string[] = [];
  const originalError = console.error;
  console.error = (...args: unknown[]) => {
    errors.push(args.map(String).join(" "));
  };
  try {
    const html = renderToStaticMarkup(
      React.createElement(LocaleProvider, { locale: "zh" } as React.ComponentProps<typeof LocaleProvider>, React.createElement(ReportView, { report })),
    );
    return { html, errors };
  } finally {
    console.error = originalError;
  }
}

test("ReportView renders duplicate '未知' players and duplicate list items without React key warnings", () => {
  const marketReport: MarketReport = {
    id: "rpt_dup_market",
    kind: "market",
    query: "AI 剪辑",
    createdAt: "2026-12-09T00:00:00Z",
    headline: "测试市场报告",
    metrics: [
      { label: "月搜索量", value: "10,000", note: "近 30 天" },
      { label: "月搜索量", value: "12,000", note: "近 90 天" },
    ],
    trend: [10, 20, 30],
    players: [
      { domain: "未知", traffic: "10K/mo", trend: "unknown", pricing: "$19/mo", overlap: "高", note: "玩家 A" },
      { domain: "未知", traffic: "8K/mo", trend: "up", pricing: "$29/mo", overlap: "中", note: "玩家 B" },
    ],
    rising: [
      { keyword: "ai video", growth: "+50%", volume: 5000, kd: 20 },
      { keyword: "ai video", growth: "+30%", volume: 3000, kd: 15 },
    ],
    complaints: [
      { text: "太贵了", source: "Reddit", count: "5 条" },
      { text: "太贵了", source: "X", count: "3 条" },
    ],
    openings: ["切入垂直场景", "切入垂直场景"],
    sources: [
      { tool: "ai", calls: 1 },
      { tool: "dfs_labs", calls: 2 },
    ],
  };

  const { html, errors } = renderReport(marketReport);
  assert.equal(errors.length, 0, `unexpected console.error: ${errors.join("\n")}`);
  assert.match(html, /玩家 A/);
  assert.match(html, /玩家 B/);
  assert.doesNotMatch(html, /AI 分析师/);
});
