import assert from "node:assert/strict";
import { test } from "node:test";
import { diagnosticsPage, scrubDiagnostics } from "../lib/diagnostics";

// "Copy diagnostics" goes to support: no sign-in codes, tokens or addresses with it (#190 round 2).

test("the copied page is its path only", () => {
  assert.equal(diagnosticsPage("/login"), "/login");
  assert.equal(diagnosticsPage(""), "/");
});

test("secrets in the copied text are masked; what support needs stays", () => {
  const text = [
    "request_id: req_7f3a9c21e",
    "status: 500",
    "code: generic",
    "conversation: conversation_35e75ef4-1111-2222-3333-444455556666",
    "message: GET https://api.nichepop.app/api/v1/auth/oauth/google/callback?code=4/0AbCdEf&state=xyz failed",
    "error: redirect /login?code=onetime123&flow=google",
    "error: Authorization: Bearer eyJhbGciOi.payload.sig",
    "message: no account for jane.doe@example.com",
  ].join("\n");
  const out = scrubDiagnostics(text);
  assert.match(out, /request_id: req_7f3a9c21e/);
  assert.match(out, /status: 500/);
  assert.match(out, /code: generic/);
  assert.match(out, /conversation: conversation_35e75ef4/);
  assert.match(out, /https:\/\/api\.nichepop\.app\/api\/v1\/auth\/oauth\/google\/callback failed/);
  assert.doesNotMatch(out, /0AbCdEf|onetime123|eyJhbGciOi|jane\.doe/);
  assert.match(out, /code=…/);
  assert.match(out, /Bearer …/);
  assert.match(out, /…@example\.com/);
});
