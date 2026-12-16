import assert from "node:assert/strict";
import { test } from "node:test";
import { creditNote, creditSource } from "../lib/account";

// Task #55, item 6: Ask AI and report charges say what they were for, never the step codes.

const row = (source: string, source_id: string, reason: string, kind = "consume") => ({ source, source_id, kind, actor_id: undefined, reason });

test("a question's charge reads 问 AI, in both languages and for older records", () => {
  for (const r of [
    row("agent_run", "run_1:reply", "AI 回答 · answer"),
    row("agent_run", "run_1:reply", "AI reply · answer"),
    row("agent_run", "run_1:tool:call_9", "AI reply · Google results"),
    row("agent_reply", "msg_1", "AI analyst reply"),
    // New records (backend, task #55).
    row("agent_run", "run_1:reply", "问 AI"),
    row("agent_run", "run_1:reply", "Ask AI"),
  ]) {
    assert.deepEqual(creditSource(r), { en: "Ask AI", zh: "问 AI" });
    assert.equal(creditNote(r, "zh"), "");
    assert.equal(creditNote(r, "en"), "");
  }
});

test("a report's charge reads 报告 · its subject, whatever language it was written in", () => {
  for (const r of [
    row("agent_run", "run_2:analysis", "报告：canva.com · analysis"),
    row("agent_run", "run_2:analysis", "Report: canva.com · analysis"),
    row("agent_run", "run_2:tool:a", "Keyword report: canva.com · Google results"),
    // New records (backend, task #55).
    row("agent_run", "run_2:analysis", "报告 · canva.com"),
    row("agent_run", "run_2:analysis", "Report · canva.com"),
    row("agent_run", "run_2:analysis", "关键词报告 · canva.com"),
  ]) {
    assert.deepEqual(creditSource(r), { en: "Report · canva.com", zh: "报告 · canva.com" });
    assert.equal(creditNote(r, "zh"), "");
  }
});

test("a returned charge says what it returned", () => {
  const ask = row("agent_run", "run_1:reply:refund", "refund · AI 回答 · answer", "refund");
  assert.deepEqual(creditSource(ask), { en: "Points returned", zh: "点数退回" });
  assert.equal(creditNote(ask, "zh"), "问 AI");
  assert.equal(creditNote(ask, "en"), "Ask AI");
  const report = row("agent_run", "run_2:analysis:refund", "refund · 报告：canva.com · analysis", "refund");
  assert.equal(creditNote(report, "zh"), "报告 · canva.com");
  assert.equal(creditNote(report, "en"), "Report · canva.com");
});

test("a lookup whose call id has a colon, and a report's reply step, still read right", () => {
  const lookup = row("agent_run", "run_3:tool:functions.web:3:refund", "refund · AI reply · Google results", "refund");
  assert.equal(creditNote(lookup, "zh"), "问 AI");
  assert.deepEqual(creditSource(row("agent_run", "run_4:reply", "报告 · canva.com")), { en: "Report · canva.com", zh: "报告 · canva.com" });
});
