import assert from "node:assert/strict";
import Module from "node:module";
import path from "node:path";
import { test } from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

// A report's lists repeat values (two signals from the same source, the same keyword twice…): what
// renders them must not key by the value alone, or React warns "Encountered two children with the
// same key" (owner, 2026-12-10: an adobe.com product report whose actions had several `keyword` signals).
//
// The server renderer does not check keys, so every element the components create is checked here as
// it is made: React warns for two children with one key in the same list, and so does this.

const resolver = Module as unknown as { _resolveFilename: (request: string, ...rest: unknown[]) => string };
const resolve = resolver._resolveFilename;
resolver._resolveFilename = function (request: string, ...rest: unknown[]) {
  const mapped = request.startsWith("@/") ? path.join(__dirname, "..", request.slice(2)) : request;
  return resolve.call(this, mapped, ...rest);
};

const clashes: string[] = [];
type Runtime = { jsx: (...args: unknown[]) => unknown; jsxs: (...args: unknown[]) => unknown; Fragment: unknown };
const runtimePath = require.resolve("react/jsx-runtime");
const real = require(runtimePath) as Runtime;
/** Each list among the children: no two elements in it share a key. */
function checkKeys(type: unknown, children: unknown) {
  if (!Array.isArray(children)) return;
  const seen = new Set<string>();
  for (const child of children) {
    if (Array.isArray(child)) checkKeys(type, child);
    const key = React.isValidElement(child) ? child.key : null;
    if (key === null) continue;
    if (seen.has(key)) clashes.push(`${typeof type === "string" ? type : (type as { name?: string })?.name ?? "?"}: ${key}`);
    seen.add(key);
  }
}
const checked = (make: Runtime["jsx"]) => (type: unknown, props: { children?: unknown } | null, ...rest: unknown[]) => {
  checkKeys(type, props?.children);
  return make(type, props, ...rest);
};
const cached = require.cache[runtimePath]!;
cached.exports = { ...real, jsx: checked(real.jsx), jsxs: checked(real.jsxs) };

const { LocaleProvider } = require("../components/i18n/locale-provider") as typeof import("../components/i18n/locale-provider");
const { ReportView } = require("../components/radar/report-view") as typeof import("../components/radar/report-view");
const { getReports } = require("../lib/data/reports") as typeof import("../lib/data/reports");
import type { RadarReport } from "../lib/types";

/**
 * Every list in the report twice over: each value then appears twice in its list. An item's own `id`
 * stays unique (the copy gets another): ids name one item, values (sources, keywords, domains) repeat.
 */
function doubled<T>(value: T): T {
  if (Array.isArray(value)) return [...value.map(doubled), ...value.map((item) => doubled(renamed(item)))] as T;
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, doubled(v)])) as T;
  return value;
}
const renamed = (item: unknown) => (item && typeof item === "object" && typeof (item as { id?: unknown }).id === "string" ? { ...item, id: `${(item as { id: string }).id}-again` } : item);

const render = (report: RadarReport, locale: "zh" | "en") =>
  renderToStaticMarkup(React.createElement(LocaleProvider, { locale } as React.ComponentProps<typeof LocaleProvider>, React.createElement(ReportView, { report })));

test("the key check itself catches two children with one key", () => {
  clashes.length = 0;
  checkKeys("ul", ["a", "a"].map((v) => React.createElement("li", { key: v }, v)));
  assert.deepEqual(clashes, ["ul: a"]);
  clashes.length = 0;
});

test("every kind of report renders with each of its lists holding repeated values, and no two children share a key", () => {
  for (const locale of ["zh", "en"] as const) {
    for (const report of getReports(locale)) {
      clashes.length = 0;
      const html = render(doubled(report), locale);
      assert.ok(html.length > 0);
      assert.deepEqual(clashes, [], `${report.kind} (${locale})`);
    }
  }
});

test("the owner's case: a product report whose action has several signals from the same source (keyword) shows each, with no key clash", () => {
  const product = getReports("zh").find((r) => r.kind === "product")!;
  const withSignals = JSON.parse(JSON.stringify(product)) as RadarReport & { actions?: { signals?: { source: string; value: string }[] }[] };
  assert.ok(withSignals.actions && withSignals.actions.length > 0);
  withSignals.actions[0].signals = [
    { source: "keyword", value: "free photoshop alternative 8,100/mo · KD 20" },
    { source: "keyword", value: "photoshop alternative 6,600/mo · KD 27" },
    { source: "community", value: "r/photography thread" },
  ];
  clashes.length = 0;
  const html = render(withSignals, "zh");
  assert.deepEqual(clashes, []);
  // Both keyword signals are shown (none dropped by the key).
  assert.ok(html.includes("free photoshop alternative 8,100/mo · KD 20") && html.includes("photoshop alternative 6,600/mo · KD 27"));
});

test("a run's notices repeat codes without a key clash; its steps (saved by an older backend, ids may repeat) are keyed by place too", () => {
  const { RunNotices } = require("../components/chat/run-steps") as typeof import("../components/chat/run-steps");
  clashes.length = 0;
  const html = renderToStaticMarkup(React.createElement(LocaleProvider, { locale: "zh" } as React.ComponentProps<typeof LocaleProvider>, React.createElement(RunNotices, { codes: ["CREDIT_CAP", "CREDIT_CAP"], cap: 20 })));
  assert.deepEqual(clashes, []);
  assert.ok(html.length > 0);
  // The step list needs the signed-in account (prices): its key is checked in the source.
  const source = require("node:fs").readFileSync(path.join(process.cwd(), "components/chat/run-steps.tsx"), "utf8") as string;
  assert.match(source, /<li key=\{`\$\{step\.id\}-\$\{index\}`\}/);
});

test("two actions of a report with the same id (written by the model) render without a key clash, each with its own place", () => {
  const product = getReports("zh").find((r) => r.kind === "product")!;
  const twice = JSON.parse(JSON.stringify(product)) as RadarReport & { actions?: { id: string; title: string }[] };
  assert.ok(twice.actions && twice.actions.length > 0);
  twice.actions = [twice.actions[0], { ...twice.actions[0], title: "另一条同 id 的行动" }];
  clashes.length = 0;
  const html = render(twice, "zh");
  assert.deepEqual(clashes, []);
  assert.ok(html.includes("另一条同 id 的行动"));
  // Opened, closed and marked by its own place and id, not the id alone.
  const source = require("node:fs").readFileSync(path.join(process.cwd(), "components/radar/action-list.tsx"), "utf8") as string;
  assert.match(source, /const own = actionKey\(action, index\)\s*const status = statuses\[own\] \?\? "open"/);
  assert.match(source, /<AccordionPrimitive\.Item key=\{own\} value=\{own\}>/);
  assert.doesNotMatch(source, /=\{action\.id\}|statuses\[action\.id\]|setStatus\(action\.id/);
});
