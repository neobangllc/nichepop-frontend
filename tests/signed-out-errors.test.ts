import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError } from "../lib/api";
import { isSignedOut } from "../lib/api/client";
import { reportStartError, runError } from "../lib/data/run-error";
import { en } from "../lib/i18n/en";
import { zh } from "../lib/i18n/zh";

const unauthorized = () => new ApiError("invalid token", 401, 401, null);

test("a 401 is the session expiring, not \"出错了\"", () => {
  assert.equal(isSignedOut(unauthorized()), true);
  // An envelope saying 401 under another HTTP status.
  assert.equal(isSignedOut(new ApiError("unauthorized", 200, 401, null)), true);
  assert.equal(isSignedOut(new ApiError("forbidden", 403, 403, null)), false);
  assert.equal(isSignedOut(new TypeError("offline")), false);

  assert.deepEqual(runError(unauthorized()), { code: "SIGNED_OUT" });
  assert.deepEqual(reportStartError(unauthorized()), { code: "SIGNED_OUT" });
  assert.notEqual(zh.ask.errors.SIGNED_OUT, zh.ask.errors.generic);
  assert.match(String(zh.ask.errors.SIGNED_OUT), /登录已过期/);
  assert.match(String(en.ask.errors.SIGNED_OUT), /expired/);
});

test("the expired notice reads 登录已过期，请重新登录 in Chinese and has an English twin", () => {
  assert.equal(zh.login.expired.title, "登录已过期，请重新登录");
  assert.equal(zh.login.expired.signIn, "重新登录");
  assert.ok(en.login.expired.title.length > 0 && en.login.expired.signIn.length > 0);
  // The sign-in dialog no longer promises to run the analysis by itself after a sign-in Google takes off the page.
  assert.equal(zh.login.reasons.ask.startsWith("登录后即可运行这次分析"), true);
});
