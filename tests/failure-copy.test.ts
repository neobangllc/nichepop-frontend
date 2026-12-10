import assert from "node:assert/strict";
import { test } from "node:test";
import { dailyReportsEn, dailyReportsZh } from "../lib/i18n/daily-reports";
import { en } from "../lib/i18n/en";
import { zh } from "../lib/i18n/zh";

// Failure reasons (owner, 2026-12-10), everywhere: what the reader can fix is named; a problem on our
// side (data source, model, timeout, interruption) is one sentence, "出错了，请稍后再试".
const SYSTEM = ["TIMEOUT", "QUEUE_TIMEOUT", "INTERRUPTED", "PROVIDER_ERROR", "MODEL_UNAVAILABLE", "REPORT_INVALID", "generic"];

test("reports: problems on our side are one sentence; credits are named", () => {
  for (const code of SYSTEM) {
    assert.equal(dailyReportsZh.list.failure[code], "出错了，请稍后再试。", code);
    assert.equal(dailyReportsEn.list.failure[code], "Something went wrong. Please try again later.", code);
  }
  assert.ok(dailyReportsZh.list.failure.INSUFFICIENT_CREDITS.includes("点数"));
  for (const code of ["MODEL_UNAVAILABLE", "TIMEOUT", "generic"]) assert.equal((dailyReportsZh.create.errors as Record<string, unknown>)[code], "出错了，请稍后再试。", code);
  assert.equal(dailyReportsZh.list.failedText, "出错了，请稍后再试。没有扣点。");
});

test("Ask AI answers: problems on our side are one sentence; what the reader can fix is named", () => {
  for (const code of ["TIMEOUT", "QUEUE_TIMEOUT", "INTERRUPTED", "PROVIDER_ERROR", "MODEL_UNAVAILABLE", "REPORT_INVALID", "generic"]) {
    assert.equal(zh.ask.errors[code], "出错了，请稍后再试。", code);
    assert.equal(en.ask.errors[code], "Something went wrong. Please try again later.", code);
  }
  for (const code of ["BUSY", "QUOTA_EXCEEDED", "OFFLINE", "TOO_LONG"]) assert.notEqual(zh.ask.errors[code], "出错了，请稍后再试。", code);
});
