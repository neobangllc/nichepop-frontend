import assert from "node:assert/strict";
import { test } from "node:test";
import { INVITE_SIGNUP_KEY, inviteLinkIn, markInviteSignup, takeInviteSignup } from "../lib/referral-rewards";

const memory = () => {
  const data = new Map<string, string>();
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) };
};

test("a sign-up started on the invite page is welcomed once, and only for a while", () => {
  const storage = memory();
  markInviteSignup(storage, 1_000);
  assert.equal(takeInviteSignup(storage, 2_000), true);
  assert.equal(takeInviteSignup(storage, 3_000), false);
  markInviteSignup(storage, 1_000);
  assert.equal(takeInviteSignup(storage, 1_000 + 31 * 60 * 1000), false);
  assert.equal(storage.getItem(INVITE_SIGNUP_KEY), null);
});

test("the invite link carries the inviter's language", () => {
  assert.equal(inviteLinkIn("https://nichepop.app/invite?ref=ABC", "zh"), "https://nichepop.app/invite?ref=ABC&lang=zh");
  assert.equal(inviteLinkIn("https://nichepop.app/invite?ref=ABC&lang=zh", "en"), "https://nichepop.app/invite?ref=ABC");
  assert.equal(inviteLinkIn("", "zh"), "");
});

test("Google sign-in from the invite page comes back to it, so the new account is welcomed there", async () => {
  const { resolveSignInDestination } = await import("../lib/oauth-flow");
  assert.equal(resolveSignInDestination("/invite?ref=ABC&lang=zh"), "/invite?ref=ABC&lang=zh");
});
