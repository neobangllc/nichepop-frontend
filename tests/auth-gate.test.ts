import assert from "node:assert/strict";
import { test } from "node:test";
import { GatedAction } from "../lib/auth-gate";

test("an action held behind the sign-in dialog runs after an in-page sign-in, though the dialog closes first", () => {
  const gated = new GatedAction();
  let ran = 0;
  gated.hold(() => ran++);
  // components/LoginDialog.tsx: onSignedIn, then onClose, before the page re-renders signed in.
  gated.signIn();
  gated.close();
  assert.equal(gated.waiting, true);
  // The page sees the account.
  gated.take()?.();
  assert.equal(ran, 1);
  // Once.
  assert.equal(gated.take(), null);
  assert.equal(gated.waiting, false);
});

test("closing the dialog without signing in drops the action", () => {
  const gated = new GatedAction();
  let ran = 0;
  gated.hold(() => ran++);
  gated.close();
  assert.equal(gated.waiting, false);
  assert.equal(gated.take(), null);
  assert.equal(ran, 0);
});

test("a sign-in for an earlier action does not carry over to the next one", () => {
  const gated = new GatedAction();
  gated.hold(() => undefined);
  gated.signIn();
  gated.take();
  let ran = 0;
  gated.hold(() => ran++);
  gated.close();
  assert.equal(gated.take(), null);
  assert.equal(ran, 0);
});

test("a later action replaces the one waiting", () => {
  const gated = new GatedAction();
  const runs: string[] = [];
  gated.hold(() => runs.push("first"));
  gated.hold(() => runs.push("second"));
  gated.signIn();
  gated.close();
  gated.take()?.();
  assert.deepEqual(runs, ["second"]);
});

test("an action held for the account whose session expired is dropped when another account signs in", () => {
  const gated = new GatedAction();
  let ran = 0;
  gated.hold(() => ran++, "user_a");
  gated.signIn();
  gated.close();
  assert.equal(gated.take("user_b"), null);
  assert.equal(ran, 0);
  // Nothing left for a later sign-in either.
  assert.equal(gated.take("user_a"), null);

  // The same account gets it.
  gated.hold(() => ran++, "user_a");
  gated.signIn();
  gated.take("user_a")?.();
  assert.equal(ran, 1);

  // A guest's action (no expired account) runs for whoever signs up or in.
  gated.hold(() => ran++);
  gated.take("user_new")?.();
  assert.equal(ran, 2);
});
