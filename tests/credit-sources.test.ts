import assert from "node:assert/strict";
import { test } from "node:test";
import { creditNote, creditSource } from "../lib/account";

// The usage page names where points went (#57): the charges backend internal/plans makes have words, not codes.

test("the charges of backend internal/plans are named in both languages", () => {
  const named = (source: string) => creditSource({ source, kind: "consume", actor_id: undefined });
  assert.deepEqual(named("monitor_run"), { en: "Monitor run", zh: "监控运行" });
  assert.deepEqual(named("report"), { en: "Report", zh: "报告" });
  assert.deepEqual(named("ask"), { en: "Ask AI", zh: "问 AI" });
  assert.deepEqual(creditSource({ source: "monthly_credits", kind: "grant", actor_id: undefined }), { en: "Monthly plan points", zh: "每月套餐点数" });
  for (const source of ["monitor_run", "report", "ask", "agent_reply", "agent_run", "mcp_tool"]) {
    assert.notEqual(named(source).zh, source, source);
  }
});

test("a returned charge reads as a return, whatever it was for", () => {
  assert.equal(creditSource({ source: "monitor_run", kind: "refund", actor_id: undefined }).zh, "点数退回");
});

test("a report or monitor run charge is noted by what it was for, without the API's English label", () => {
  const row = (source: string, reason: string, kind = "consume") => ({ source, kind, actor_id: undefined, reason });
  assert.equal(creditNote(row("monitor_run", "Monitor run · PagePulse")), "PagePulse");
  assert.equal(creditNote(row("monitor_run", "Scheduled report · PagePulse · 竞品")), "PagePulse · 竞品");
  assert.equal(creditNote(row("report", "Report · Notion")), "Notion");
  assert.equal(creditNote(row("report", "custom note")), "custom note");
  assert.equal(creditNote(row("agent_reply", "AI analyst reply")), "");
});

test("a return is noted in the page's language: what was charged, and for what", () => {
  const refund = (reason: string) => ({ source: "monitor_run", kind: "refund", actor_id: undefined, reason });
  assert.equal(creditNote(refund("refund · Monitor run · PagePulse"), "zh"), "监控运行 · PagePulse");
  assert.equal(creditNote(refund("refund · Monitor run · PagePulse"), "en"), "Monitor run · PagePulse");
  assert.equal(creditNote(refund("refund · Scheduled report · PagePulse"), "zh"), "监控定时运行 · PagePulse");
  assert.equal(creditNote(refund("refund · Report · Notion"), "zh"), "报告 · Notion");
  assert.equal(creditNote(refund("refund · AI analyst reply"), "zh"), "AI 分析师回答");
  // Something the page does not know is shown as it came, without the "refund ·".
  assert.equal(creditNote(refund("refund · Export note 3"), "zh"), "Export note 3");
});

test("the expiry row says points and explains itself in the page's language (batch 12-23 D)", () => {
  // As backend user/credits_repository.go writes it.
  const row = { source: "expiry", kind: "expire", actor_id: undefined, source_id: "42", reason: "Unused credits expired" };
  assert.deepEqual(creditSource(row), { en: "Points expired", zh: "点数到期" });
  assert.equal(creditNote(row, "zh"), "未用完的点数已到期清零");
  assert.equal(creditNote(row, "en"), "Unused points reached their expiry date");
  assert.doesNotMatch(creditNote(row, "zh"), /Unused credits expired/);
  assert.deepEqual(creditSource({ ...row, kind: "expiry" }), { en: "Points expired", zh: "点数到期" });
});

test("no ledger row reads 积分 on NichePop's pages", () => {
  const rows = [
    { source: "expiry", kind: "expire" }, { source: "expiry", kind: "expiry" }, { source: "monitor_run", kind: "refund" },
    { source: "admin_grant", kind: "grant", actor_id: "admin" }, { source: "signup", kind: "grant" }, { source: "stripe", kind: "grant" },
    { source: "plan_credits", kind: "grant" }, { source: "trial_credits", kind: "grant" }, { source: "opening", kind: "opening" },
  ].map((row) => ({ actor_id: undefined, source_id: "", reason: "", ...row }));
  for (const row of rows) {
    assert.doesNotMatch(creditSource(row).zh, /积分/, JSON.stringify(row));
    assert.doesNotMatch(creditNote(row, "zh"), /积分/, JSON.stringify(row));
  }
});

test("the backend's generated English reasons never show on the Chinese page (batch 12-23 D)", () => {
  const row = (source: string, kind: string, reason: string) => ({ source, kind, reason, source_id: "", actor_id: undefined });
  const opening = row("opening", "opening", "Initial account balance");
  assert.equal(creditSource(opening).zh, "期初余额");
  assert.equal(creditNote(opening, "zh"), "开始记录点数明细时的余额");
  assert.equal(creditNote(opening, "en"), "Balance when the points history began");
  const adjustment = row("adjustment", "consume", "Credit adjustment");
  assert.deepEqual(creditSource(adjustment), { en: "Points adjustment", zh: "点数调整" });
  assert.equal(creditNote(adjustment, "zh"), "");
  const archived = row("signup", "grant", "Archived grant included in migrated balance");
  assert.equal(creditNote(archived, "zh"), "已计入迁移时结转的余额");
  // An administrator's own words still show as written.
  assert.equal(creditNote({ ...row("admin_grant", "grant", "补偿 12 月故障"), actor_id: "admin" }, "zh"), "补偿 12 月故障");
});
