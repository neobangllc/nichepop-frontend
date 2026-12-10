import assert from "node:assert/strict";
import { test } from "node:test";
import { homeAfterSignOut } from "../lib/sign-out";

// Signing out leaves the private page for the home page in the reader's language (owner, 2026-12-10).
test("after signing out the reader lands on the home page, never the private page", () => {
  assert.equal(homeAfterSignOut(""), "/");
  assert.equal(homeAfterSignOut("np_locale=zh"), "/zh");
  assert.equal(homeAfterSignOut("a=1; np_locale=zh; b=2"), "/zh");
  assert.equal(homeAfterSignOut("np_locale=en"), "/");
  assert.equal(homeAfterSignOut("x_np_locale=zh"), "/");
});
