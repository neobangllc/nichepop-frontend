import assert from "node:assert/strict";
import { test } from "node:test";

import { linkTarget, parseMarkdown } from "../lib/markdown";

// Replies of the analyst are Markdown (lib/markdown.ts); the page lays out these blocks.

test("headings, lists, tables, code and paragraphs become blocks", () => {
  const text = [
    "## SEO page outline",
    "",
    "- **Primary keyword:** notion habit tracker",
    "  with a progress bar",
    "- Free download",
    "",
    "1. Preview",
    "2. Setup guide",
    "",
    "| Feature | Free |",
    "|---|:---:|",
    "| Daily tracking | ✓ |",
    "",
    "```",
    "const a = 1",
    "```",
    "",
    "> quoted",
    "",
    "---",
    "Plain text",
    "on two lines",
  ].join("\n");
  assert.deepEqual(parseMarkdown(text), [
    { type: "heading", level: 2, text: "SEO page outline" },
    { type: "list", ordered: false, items: ["**Primary keyword:** notion habit tracker with a progress bar", "Free download"] },
    { type: "list", ordered: true, items: ["Preview", "Setup guide"] },
    { type: "table", header: ["Feature", "Free"], rows: [["Daily tracking", "✓"]] },
    { type: "code", text: "const a = 1" },
    { type: "quote", text: "quoted" },
    { type: "rule" },
    { type: "paragraph", text: "Plain text\non two lines" },
  ]);
});

test("text still streaming in parses without an end", () => {
  assert.deepEqual(parseMarkdown("```\npartial"), [{ type: "code", text: "partial" }]);
  assert.deepEqual(parseMarkdown("| a | b |"), [{ type: "paragraph", text: "| a | b |" }]);
  assert.deepEqual(parseMarkdown(""), []);
});

test("links in a reply: http(s) opens a new tab as before; a path of this site (one leading /) is followed inside the app; anything else is only its text", async () => {
  assert.equal(linkTarget("https://example.com/a"), "external");
  assert.equal(linkTarget("HTTP://example.com"), "external");
  for (const href of ["/monitors", "/monitors/rcfg_1?tab=runs#top", "/"]) assert.equal(linkTarget(href), "internal", href);
  for (const href of ["//evil.com", "/\\evil.com", "/\\/evil.com", "javascript:alert(1)", "JavaScript:alert(1)", "mailto:a@b.c", "monitors", "./monitors", "/mon itors", "/a\u0000b", "data:text/html,x"]) {
    assert.equal(linkTarget(href), null, href);
  }
  // The chat lays a page of this site out with the app's own link (same tab, no reload).
  const { readFileSync } = await import("node:fs");
  const path = await import("node:path");
  const view = readFileSync(path.join(process.cwd(), "components/chat/markdown.tsx"), "utf8");
  assert.match(view, /if \(target === "internal"\) \{\s*return \(\s*<Link key=\{i\} href=\{link\[2\]\}/);
  assert.match(view, /target === "external"[\s\S]*?target="_blank" rel="noreferrer noopener"/);
});

test("the confirm choices' English fallback is the backend's own words", async () => {
  const { en } = await import("../lib/i18n/en");
  assert.deepEqual([en.dailyReports.create.confirmYes, en.dailyReports.create.confirmOther], ["Yes, write it", "Something else"]);
});
