import assert from "node:assert/strict";
import { test } from "node:test";
import { sourceKey } from "../lib/data/sources";
import { getDictionary } from "../lib/i18n";

// One table of the sources the page names (#190): backend #189 steps (`<server>.<data type>`), the
// own research tools by their pricing `ask_tool`, provider steps, and a neutral name for the rest.

test("steps and sources are named by their data type, unknown ones neutrally", () => {
  const askTool = (name: string) => ({ serp_top: "dfs_serp", hn_search: "community" })[name];
  assert.equal(sourceKey("dataforseo.dfs_labs"), "dfs_labs");
  assert.equal(sourceKey("aisa.x"), "x");
  assert.equal(sourceKey("hackernews.community"), "community");
  assert.equal(sourceKey("dfs_trends"), "dfs_trends");
  assert.equal(sourceKey("web_search"), "web");
  assert.equal(sourceKey("nichepop.serp_top", askTool), "dfs_serp");
  // The backend's own tools are named before GET /pricing is read.
  assert.equal(sourceKey("nichepop.keyword_metrics"), "dfs_keywords");
  assert.equal(sourceKey("x_search"), "x");
  assert.equal(sourceKey(undefined), "lookup");
  assert.equal(sourceKey(null), "lookup");
  // Not known: never the raw value, never another platform's name.
  assert.equal(sourceKey("apify.reddit-scraper"), "lookup");
  assert.equal(sourceKey("aisa.tiktok_videos"), "lookup");
  assert.equal(sourceKey("command"), "lookup");
  assert.equal(sourceKey(""), "lookup");
  for (const locale of ["en", "zh"] as const) {
    const tools = getDictionary(locale).tools as Record<string, unknown>;
    for (const key of ["lookup", "dfs_labs", "dfs_serp", "dfs_keywords", "dfs_trends", "dfs_content", "x", "community", "web", "ai"]) assert.equal(typeof tools[key], "string", `${locale}.${key}`);
  }
  assert.equal(getDictionary("zh").tools.lookup, "数据查询");
});
