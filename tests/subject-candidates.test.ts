import assert from "node:assert/strict";
import Module from "node:module";
import path from "node:path";
import { test } from "node:test";
import * as React from "react";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";

// Reports page "New report" (owner 2026-12-24): when the name matches no site (「ins」, 「notoin」, 「ig」),
// POST /reports answers 400 SUBJECT_UNCLEAR with data.candidates; the dialog shows them under the box.

const resolver = Module as unknown as { _resolveFilename: (request: string, ...rest: unknown[]) => string };
const resolve = resolver._resolveFilename;
resolver._resolveFilename = function (request: string, ...rest: unknown[]) {
  const mapped = request.startsWith("@/") ? path.join(__dirname, "..", request.slice(2)) : request;
  return resolve.call(this, mapped, ...rest);
};

process.env.NEXT_PUBLIC_API_BASE_URL = "https://api.example.com/api/v1";
const { ApiError } = require("../lib/api") as typeof import("../lib/api");
const helpers = require("../lib/data/new-report") as typeof import("../lib/data/new-report");
const { SubjectCandidates } = require("../components/daily-reports/subject-candidates") as typeof import("../components/daily-reports/subject-candidates");

const refused = (data: unknown) => helpers.newReportError(new ApiError("bad request", 400, 400, data));
const message = "你说的是哪个？点一个，或者写网址。";

test("a 400 with candidates keeps them, with the backend's message", () => {
  const failure = refused({
    code: "SUBJECT_UNCLEAR",
    message,
    candidates: [
      { name: "Instagram", domain: "instagram.com" },
      { name: "Instapaper", domain: " instapaper.com " },
    ],
  });
  assert.deepEqual(failure, {
    code: "INVALID",
    message,
    candidates: [
      { name: "Instagram", domain: "instagram.com" },
      { name: "Instapaper", domain: "instapaper.com" },
    ],
  });
});

test("no candidates (absent, empty, unusable): as before, only the message", () => {
  assert.deepEqual(refused({ code: "SUBJECT_UNCLEAR", message }), { code: "INVALID", message });
  assert.deepEqual(refused({ code: "SUBJECT_UNCLEAR", message, candidates: [] }), { code: "INVALID", message });
  assert.deepEqual(refused({ code: "SUBJECT_UNCLEAR", message, candidates: [{ name: "Ins" }, null, "x", { domain: "  " }] }), { code: "INVALID", message });
  assert.deepEqual(refused({ code: "SUBJECT_UNCLEAR", message, candidates: "instagram.com" }), { code: "INVALID", message });
  assert.deepEqual(refused(null), { code: "INVALID" });
});

test("candidates read: a missing name falls back to the domain, each domain once", () => {
  assert.deepEqual(helpers.readCandidates([{ domain: "notion.so" }, { name: "Notion", domain: "Notion.so" }, { name: " Notion ", domain: "notion.com" }]), [
    { name: "notion.so", domain: "notion.so" },
    { name: "Notion", domain: "notion.com" },
  ]);
  assert.equal(helpers.candidateLabel({ name: "Instagram", domain: "instagram.com" }), "Instagram · instagram.com");
  assert.equal(helpers.candidateLabel({ name: "notion.so", domain: "notion.so" }), "notion.so");
});

test("the candidates show as buttons, one per site, that do not submit the form", () => {
  const html = renderToStaticMarkup(
    React.createElement(SubjectCandidates, {
      candidates: [
        { name: "Instagram", domain: "instagram.com" },
        { name: "Instapaper", domain: "instapaper.com" },
      ],
      label: "可选的网站",
      onPick: () => undefined,
    }),
  );
  assert.ok(html.includes('role="group" aria-label="可选的网站"'));
  assert.equal((html.match(/<button type="button"/g) ?? []).length, 2);
  assert.ok(html.includes("Instagram · instagram.com"));
  assert.ok(html.includes("Instapaper · instapaper.com"));
  assert.equal(renderToStaticMarkup(React.createElement(SubjectCandidates, { candidates: [], label: "x", onPick: () => undefined })), "");
});

test("clicking a candidate hands it to the dialog, which puts its domain in the box", () => {
  const picked: string[] = [];
  const tree = SubjectCandidates({
    candidates: [
      { name: "Instagram", domain: "instagram.com" },
      { name: "Instapaper", domain: "instapaper.com" },
    ],
    label: "可选的网站",
    onPick: (candidate) => picked.push(candidate.domain),
  }) as React.ReactElement<{ children: React.ReactElement<{ onClick: () => void }>[] }>;
  tree.props.children[1].props.onClick();
  assert.deepEqual(picked, ["instapaper.com"]);
});

test("changing the description (or picking a candidate) drops the reason and its candidates; other errors stay", () => {
  const withCandidates = refused({ code: "SUBJECT_UNCLEAR", message, candidates: [{ name: "Instagram", domain: "instagram.com" }] });
  assert.equal(helpers.failureAfterEdit(withCandidates), null);
  assert.equal(helpers.failureAfterEdit({ code: "INVALID", message }), null);
  assert.equal(helpers.failureAfterEdit({ code: "ASK_SITE", product: "x" }), null);
  assert.equal(helpers.failureAfterEdit({ code: "CONFIRM_SUBJECT", confirmed: {} }), null);
  assert.deepEqual(helpers.failureAfterEdit({ code: "MODEL_UNAVAILABLE" }), { code: "MODEL_UNAVAILABLE" });
  assert.equal(helpers.failureAfterEdit(null), null);
});

test("the dialog shows the candidates only with a 400 that has them, and picking one fills the box without sending", () => {
  const dialog = readFileSync(path.join(process.cwd(), "components/daily-reports/new-report-dialog.tsx"), "utf8");
  assert.match(dialog, /const offered = failure\?\.code === "INVALID" && failure\.candidates\?\.length \? failure\.candidates : null/);
  assert.match(dialog, /\{offered && <SubjectCandidates [^>]*candidates=\{offered\} onPick=\{pickCandidate\} \/>\}/);
  const pick = dialog.slice(dialog.indexOf("const pickCandidate = "), dialog.indexOf("// Over the limit"));
  assert.match(pick, /setDescription\(candidate\.domain\)/);
  assert.match(pick, /setFailure\(failureAfterEdit\)/);
  assert.doesNotMatch(pick, /submit\(/);
  // Typing in the box drops them too.
  assert.match(dialog, /setDescription\(e\.target\.value\)\s*setProblem\(null\)\s*confirmed\.current = undefined\s*setFailure\(failureAfterEdit\)/);
});
