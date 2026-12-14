import assert from "node:assert/strict";
import { test } from "node:test";
import { SOURCES, reportSources, sourceKey } from "../lib/data/sources";
import { getReports } from "../lib/data/reports";
import { getDictionary } from "../lib/i18n";

// One table of the sources the page names (#190): backend #189 steps (`<server>.<data type>`), the
// own research tools by their pricing `ask_tool`, provider steps, and a neutral name for the rest.

test("steps and sources are named by their data type, unknown ones neutrally", () => {
  const askTool = (name: string) => ({ serp_top: "dfs_serp", hn_search: "community" })[name];
  assert.equal(sourceKey("dataforseo.dfs_labs"), "dfs_labs");
  assert.equal(sourceKey("aisa.x"), "x");
  assert.equal(sourceKey("hackernews.community"), "community");
  assert.equal(sourceKey("dfs_trends"), "dfs_trends");
  assert.equal(sourceKey("web_search"), "web_search");
  assert.equal(sourceKey("web_fetch"), "web_page");
  // Backend #200's final sources: `<server>.<source>`, free public sources as `<source>.<source>`, reports' source alone.
  assert.equal(sourceKey("hackernews.hackernews"), "hackernews");
  assert.equal(sourceKey("producthunt.producthunt"), "producthunt");
  assert.equal(sourceKey("aisa.reddit"), "reddit");
  assert.equal(sourceKey("apify.reviews"), "reviews");
  assert.equal(sourceKey("dataforseo.dfs_backlinks"), "dfs_backlinks");
  assert.equal(sourceKey("dataforseo.ai_search"), "ai_search");
  assert.equal(sourceKey("apify.web_page"), "web_page");
  assert.equal(sourceKey("app_store"), "app_store");
  assert.equal(sourceKey("nichepop.serp_top", askTool), "dfs_serp");
  // The backend's own tools are named before GET /pricing is read.
  assert.equal(sourceKey("nichepop.keyword_metrics"), "dfs_keywords");
  assert.equal(sourceKey("x_search"), "x");
  // The finer platform wins over backend main's pricing data type, before and after GET /pricing is read.
  const mainPricing = (name: string) => ({ reddit_search: "community", hn_search: "community", domain_backlinks: "dfs_labs" })[name];
  assert.equal(sourceKey("nichepop.reddit_search", mainPricing), "reddit");
  assert.equal(sourceKey("hn_search", mainPricing), "hackernews");
  assert.equal(sourceKey("domain_backlinks", mainPricing), "dfs_backlinks");
  // The reader's own account tool has its own name, not "数据查询".
  assert.equal(sourceKey("nichepop.my_account"), "my_account");
  assert.equal(getDictionary("zh").tools[sourceKey("nichepop.my_account")], "我的账户");
  assert.equal(getDictionary("en").tools[sourceKey("nichepop.my_account")], "My account");
  assert.equal(sourceKey(undefined), "lookup");
  assert.equal(sourceKey(null), "lookup");
  // Not known: never the raw value, never another platform's name.
  assert.equal(sourceKey("apify.reddit-scraper"), "lookup");
  assert.equal(sourceKey("aisa.tiktok_videos"), "lookup");
  assert.equal(sourceKey("command"), "lookup");
  assert.equal(sourceKey(""), "lookup");
  for (const locale of ["en", "zh"] as const) {
    const tools = getDictionary(locale).tools as Record<string, unknown>;
    for (const key of SOURCES) assert.equal(typeof tools[key], "string", `${locale}.${key}`);
    assert.equal(typeof tools.lookup, "string");
  }
  assert.equal(getDictionary("zh").tools.lookup, "数据查询");
});

test("the reader's own point ceiling is said without 上限 / limit / cap (#190, S8)", () => {
  const zh = getDictionary("zh").ask;
  const en = getDictionary("en").ask;
  assert.equal(zh.cap(20), "最多花 20 点");
  assert.equal(zh.notices.CREDIT_CAP(20), "这次已经花到 20 点，先用查到的内容回答。想看得更细，可以缩小问题范围，或者接着追问。");
  assert.equal(en.cap(20), "at most 20 points");
  for (const line of [zh.cap(20), zh.notices.CREDIT_CAP(20), zh.queuedNote]) assert.doesNotMatch(line, /上限/);
  for (const line of [en.cap(20), en.notices.CREDIT_CAP(20), en.queuedNote]) assert.doesNotMatch(line, /\b(limit|cap|capped)\b/i);
});

test("reportSources filters out ai while summing other sources and handles empty / ai-only lists", () => {
  assert.deepEqual(
    reportSources([
      { tool: "dfs_labs", calls: 3 },
      { tool: "ai", calls: 1 },
      { tool: "AI", calls: 1 },
      { tool: "x", calls: 2 },
      { tool: "dataforseo.dfs_labs", calls: 1 },
      { tool: " ai ", calls: 1 },
      { tool: "platform.ai", calls: 2 },
      { tool: "platform.AI", calls: 2 },
      { tool: "unknown_provider", calls: 2 },
      { tool: "reddit", calls: 0 },
      { tool: "github", calls: -1 },
      { tool: "youtube", calls: Number.NaN },
    ]),
    [
      ["dfs_labs", 4],
      ["x", 2],
      ["lookup", 2],
    ],
  );
  // Old report with only ai source yields an empty list (section hidden).
  assert.deepEqual(reportSources([{ tool: "ai", calls: 1 }]), []);
  assert.deepEqual(reportSources([]), []);
  assert.deepEqual(reportSources(null), []);
  assert.deepEqual(reportSources(undefined), []);
  // Demo reports that still carry { tool: "ai", calls: 1 } never show "ai".
  for (const locale of ["en", "zh"] as const) {
    for (const report of getReports(locale)) {
      const shown = reportSources(report.sources);
      assert.equal(shown.some(([key]) => key === "ai"), false, `${locale}:${report.id}`);
    }
  }
});
