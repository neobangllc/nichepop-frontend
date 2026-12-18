import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, test } from "node:test";
import { ApiError, type EndTrialPreview, type EndTrialResult, type SubscriptionView } from "../lib/api";
import {
  canEndTrialNow,
  classifyEndTrialResult,
  endTrialErrorReason,
  endTrialNextBillingDate,
  executeEndTrial,
  formatEndTrialAmount,
  isTrialingSubscription,
  isValidEndTrialPreview,
  shouldRefreshOnEndTrialError,
} from "../lib/end-trial";
import { billingEn, billingZh } from "../lib/i18n/billing";

const originalFetch = globalThis.fetch;

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function loadApiModule() {
  process.env.NEXT_PUBLIC_API_BASE_URL = "https://api.example.com/api/v1/";
  for (const mod of ["../lib/api", "../lib/env", "../lib/auth", "../lib/oauth-flow"]) {
    delete require.cache[require.resolve(mod)];
  }
  return require("../lib/api") as typeof import("../lib/api");
}

afterEach(() => {
  globalThis.fetch = originalFetch;
});

const samplePreview: EndTrialPreview = {
  plan: "starter",
  billing_cycle: "monthly",
  amount_due: 4900,
  currency: "usd",
  current_trial_end: "2026-12-21T08:00:00Z",
  next_billing_at: "2027-01-18T15:00:00Z",
  period_end: "2027-01-18T15:00:00Z",
  message: "preview ready",
};

const activeResult: EndTrialResult = {
  status: "active",
  subscription_status: "active",
  payment_status: "paid",
  plan: "starter",
  billing_cycle: "monthly",
  provider_subscription_id: "sub_123",
  invoice_id: "in_123",
  invoice_status: "paid",
  amount_paid: 4900,
  amount_due: 4900,
  currency: "usd",
  current_period_start: "2026-12-18T15:00:00Z",
  current_period_end: "2027-01-18T15:00:00Z",
  next_billing_at: "2027-01-18T15:00:00Z",
  message: "trial ended",
};

test("previewEndTrial and endTrialNow call the published authenticated POST contracts", async () => {
  const api = loadApiModule();
  const calls: Array<{ url: string; method?: string; auth?: string | null; body?: string }> = [];

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    calls.push({
      url,
      method: init?.method,
      auth: headers.get("Authorization"),
      body: init?.body ? String(init.body) : undefined,
    });
    if (url.endsWith("/stripe/subscription/end-trial/preview")) {
      return jsonResponse(200, { code: 200, msg: "ok", data: samplePreview });
    }
    return jsonResponse(200, { code: 200, msg: "ok", data: activeResult });
  }) as typeof fetch;

  const preview = await api.previewEndTrial("jwt-token");
  const result = await api.endTrialNow("jwt-token");

  assert.deepEqual(preview, samplePreview);
  assert.deepEqual(result, activeResult);
  assert.equal(calls[0]?.url, "https://api.example.com/api/v1/stripe/subscription/end-trial/preview");
  assert.equal(calls[0]?.method, "POST");
  assert.equal(calls[0]?.auth, "Bearer jwt-token");
  assert.equal(calls[0]?.body, "{}");
  assert.equal(calls[1]?.url, "https://api.example.com/api/v1/stripe/subscription/end-trial");
  assert.equal(calls[1]?.method, "POST");
  assert.equal(calls[1]?.auth, "Bearer jwt-token");
  assert.equal(calls[1]?.body, "{}");
});

test("previewEndTrial and endTrialNow surface 400 subscription_not_trialing and 409 subscription_change_pending reasons", async () => {
  const api = loadApiModule();

  globalThis.fetch = (async () =>
    jsonResponse(400, {
      code: 400,
      msg: "subscription is not trialing",
      data: { reason: "subscription_not_trialing" },
    })) as typeof fetch;

  await assert.rejects(api.previewEndTrial("jwt-token"), (error: unknown) => {
    assert.ok(error instanceof api.ApiError);
    assert.equal(error.status, 400);
    assert.equal(error.reason, "subscription_not_trialing");
    return true;
  });

  globalThis.fetch = (async () =>
    jsonResponse(409, {
      code: 409,
      msg: "subscription change pending",
      data: { reason: "subscription_change_pending" },
    })) as typeof fetch;

  await assert.rejects(api.endTrialNow("jwt-token"), (error: unknown) => {
    assert.ok(error instanceof api.ApiError);
    assert.equal(error.status, 409);
    assert.equal(error.reason, "subscription_change_pending");
    return true;
  });
});

test("preview validation and formatting convert minor currency units accurately", () => {
  assert.equal(isValidEndTrialPreview(samplePreview), true);
  assert.equal(isValidEndTrialPreview({ ...samplePreview, amount_due: 0 }), true);
  assert.equal(isValidEndTrialPreview({ ...samplePreview, amount_due: -1 }), false);
  assert.equal(isValidEndTrialPreview({ ...samplePreview, amount_due: 49.5 }), false);
  assert.equal(isValidEndTrialPreview({ ...samplePreview, currency: "" }), false);
  assert.equal(isValidEndTrialPreview(null), false);

  assert.equal(formatEndTrialAmount(4900, "usd", "en-US"), "$49.00");
  assert.equal(formatEndTrialAmount(4900, "usd", "zh-CN"), "US$49.00");
  assert.equal(formatEndTrialAmount(0, "usd", "en-US"), "$0.00");
  assert.equal(formatEndTrialAmount(null, "usd", "en-US"), "—");

  assert.equal(endTrialNextBillingDate(samplePreview), "2027-01-18T15:00:00Z");
  assert.equal(endTrialNextBillingDate({ period_end: "2027-02-01T00:00:00Z" }), "2027-02-01T00:00:00Z");
  assert.equal(endTrialNextBillingDate({}), undefined);
});

test("end-trial entry is shown ONLY when authenticated and actively trialing", () => {
  const trialingSub: SubscriptionView = { plan: "starter", status: "trialing", billing_cycle: "monthly" };

  assert.equal(isTrialingSubscription(trialingSub), true);
  assert.equal(canEndTrialNow({ authenticated: true, subscription: trialingSub }), true);
  assert.equal(canEndTrialNow({ authenticated: false, subscription: trialingSub }), false);

  // Non-trialing, canceled, overdue, canceling, pending payment, lifetime, or free subscriptions never show it.
  const disallowed: Array<SubscriptionView | null> = [
    null,
    { plan: "starter", status: "active", billing_cycle: "monthly" },
    { plan: "starter", status: "canceling", billing_cycle: "monthly", cancel_at_period_end: true },
    { plan: "starter", status: "trialing", billing_cycle: "monthly", cancel_at_period_end: true },
    { plan: "starter", status: "trialing", billing_cycle: "monthly", effective_cancel_at: "2026-12-21T08:00:00Z" },
    {
      plan: "starter",
      status: "trialing",
      billing_cycle: "monthly",
      pending_payment: { amount_due: 4900, currency: "usd" },
    },
    { plan: "starter", status: "past_due", billing_cycle: "monthly" },
    { plan: "starter", status: "canceled", billing_cycle: "monthly" },
    { plan: "free", status: "inactive" },
    { plan: "free", status: "trialing" },
    { plan: "lifetime", status: "trialing" },
  ];
  for (const sub of disallowed) {
    assert.equal(isTrialingSubscription(sub), false, JSON.stringify(sub));
    assert.equal(canEndTrialNow({ authenticated: true, trialing: true, subscription: sub }), false, JSON.stringify(sub));
  }

  // Workspace pages without `/stripe/subscription` fall back to `usage.trialing`.
  assert.equal(canEndTrialNow({ authenticated: true, trialing: true }), true);
  assert.equal(canEndTrialNow({ authenticated: true, trialing: false }), false);
  assert.equal(canEndTrialNow({ authenticated: true, trialing: undefined }), false);
  assert.equal(canEndTrialNow({ authenticated: false, trialing: true }), false);
});

test("executeEndTrial refreshes subscription and points on active conversion and respects stale guards", async () => {
  const events: string[] = [];
  const outcome = await executeEndTrial({
    submit: async () => {
      events.push("submit");
      return activeResult;
    },
    refresh: async () => {
      events.push("refresh");
    },
    current: () => true,
  });

  assert.deepEqual(events, ["submit", "refresh"]);
  assert.equal(outcome?.kind, "active");

  // Stale session after submit returns null without refreshing.
  let staleRefreshed = false;
  const stale = await executeEndTrial({
    submit: async () => activeResult,
    refresh: async () => {
      staleRefreshed = true;
    },
    current: () => false,
  });
  assert.equal(stale, null);
  assert.equal(staleRefreshed, false);
});

test("requires_action and payment_failed expose only validated Stripe hosted_invoice_url and refresh state", async () => {
  const invoice = "https://invoice.stripe.com/i/acct_123/test_456";
  const requiresAction: EndTrialResult = {
    ...activeResult,
    status: "requires_action",
    subscription_status: "incomplete",
    payment_status: "requires_action",
    hosted_invoice_url: invoice,
    amount_paid: 0,
  };
  const paymentFailed: EndTrialResult = {
    ...activeResult,
    status: "payment_failed",
    subscription_status: "past_due",
    payment_status: "payment_failed",
    hosted_invoice_url: invoice,
    amount_paid: 0,
  };

  let refreshCount = 0;
  const actionOutcome = await executeEndTrial({
    submit: async () => requiresAction,
    refresh: () => {
      refreshCount += 1;
    },
    current: () => true,
  });
  assert.equal(actionOutcome?.kind, "requires_action");
  if (actionOutcome?.kind === "requires_action") {
    assert.equal(actionOutcome.invoiceUrl, invoice);
  }

  const failedOutcome = await executeEndTrial({
    submit: async () => paymentFailed,
    refresh: () => {
      refreshCount += 1;
    },
    current: () => true,
  });
  assert.equal(failedOutcome?.kind, "payment_failed");
  if (failedOutcome?.kind === "payment_failed") {
    assert.equal(failedOutcome.invoiceUrl, invoice);
  }
  assert.equal(refreshCount, 2);

  // Reject unsafe or non-Stripe URLs.
  const unsafe = classifyEndTrialResult({
    ...paymentFailed,
    hosted_invoice_url: "https://evil.example.com/invoice",
  });
  assert.equal(unsafe.kind, "payment_failed");
  if (unsafe.kind === "payment_failed") {
    assert.equal(unsafe.invoiceUrl, null);
  }
});

test("400 subscription_not_trialing and 409 subscription_change_pending map to friendly errors and refresh state", async () => {
  const notTrialing = new ApiError("not trialing", 400, 400, { reason: "subscription_not_trialing" });
  const pending = new ApiError("change pending", 409, 409, { reason: "subscription_change_pending" });
  const unauth = new ApiError("unauthorized", 401, 401, null);

  assert.equal(endTrialErrorReason(notTrialing), "subscription_not_trialing");
  assert.equal(endTrialErrorReason(pending), "subscription_change_pending");
  assert.equal(endTrialErrorReason(unauth), "auth");
  assert.equal(endTrialErrorReason(new TypeError("Failed to fetch")), "network");
  assert.equal(endTrialErrorReason(new Error("boom")), "unavailable");

  assert.equal(shouldRefreshOnEndTrialError("subscription_not_trialing"), true);
  assert.equal(shouldRefreshOnEndTrialError("subscription_change_pending"), true);
  assert.equal(shouldRefreshOnEndTrialError("network"), false);

  let refreshes = 0;
  const err400 = await executeEndTrial({
    submit: async () => {
      throw notTrialing;
    },
    refresh: () => {
      refreshes += 1;
    },
    current: () => true,
  });
  assert.equal(err400?.kind, "error");
  if (err400?.kind === "error") assert.equal(err400.reason, "subscription_not_trialing");

  const err409 = await executeEndTrial({
    submit: async () => {
      throw pending;
    },
    refresh: () => {
      refreshes += 1;
    },
    current: () => true,
  });
  assert.equal(err409?.kind, "error");
  if (err409?.kind === "error") assert.equal(err409.reason, "subscription_change_pending");
  assert.equal(refreshes, 2);

  // Network error should not unnecessarily trigger refresh.
  const errNet = await executeEndTrial({
    submit: async () => {
      throw new TypeError("offline");
    },
    refresh: () => {
      refreshes += 1;
    },
    current: () => true,
  });
  assert.equal(errNet?.kind, "error");
  if (errNet?.kind === "error") assert.equal(errNet.reason, "network");
  assert.equal(refreshes, 2);
});

test("end-trial copy is complete in both English and Chinese", () => {
  assert.equal(billingEn.endTrial.trigger, "Start paid plan now");
  assert.equal(billingZh.endTrial.trigger, "立即开始付费");
  assert.equal(billingEn.endTrial.triggerForCredits, "Start paid plan now for full credits");
  assert.equal(billingZh.endTrial.triggerForCredits, "立即开始付费获取满额点数");
  assert.equal(billingEn.endTrial.completePayment, "Complete payment");
  assert.equal(billingZh.endTrial.completePayment, "去完成付款");
  assert.match(billingZh.endTrial.creditsNote(500), /500/);
  assert.match(billingEn.endTrial.creditsNote(500), /500/);
  assert.ok(billingZh.endTrial.errors.subscription_not_trialing.length > 0);
  assert.ok(billingEn.endTrial.errors.subscription_not_trialing.length > 0);
  assert.ok(billingZh.endTrial.errors.subscription_change_pending.length > 0);
  assert.ok(billingEn.endTrial.errors.subscription_change_pending.length > 0);
});

test("both core entry points wire EndTrialDialog gated by trialing eligibility", () => {
  const root = process.cwd();
  const read = (rel: string) => readFileSync(path.join(root, rel), "utf8");

  // Shared modal uses preview + confirm + safe new-tab invoice link + success toast
  const dialog = read("components/account/end-trial-dialog.tsx");
  assert.match(dialog, /previewEndTrial/);
  assert.match(dialog, /endTrialNow/);
  assert.match(dialog, /toast\.success/);
  assert.match(dialog, /target="_blank"/);
  assert.match(dialog, /rel="noopener noreferrer"/);

  // Entry 1: Billing page
  const billing = read("app/(workspace)/billing/page.tsx");
  assert.match(billing, /canEndTrialNow/);
  assert.match(billing, /<EndTrialDialog/);
  assert.match(billing, /t\.endTrial\.trigger/);

  // Entry 2: Usage page + Ask AI + Reports + Monitors insufficient-credits prompts
  for (const file of [
    "app/(workspace)/usage/page.tsx",
    "app/(workspace)/ask/page.tsx",
    "components/daily-reports/new-report-dialog.tsx",
    "components/daily-reports/report-history.tsx",
    "components/report-monitors/pages.tsx",
    "components/report-monitors/monitor-form.tsx",
  ]) {
    const src = read(file);
    assert.match(src, /<EndTrialDialog/, `${file} should mount EndTrialDialog`);
    assert.match(src, /triggerForCredits/, `${file} should show the trialing full-credits CTA`);
  }

  for (const card of [
    "components/chat/report-offer-card.tsx",
    "components/chat/monitor-offer-card.tsx",
  ]) {
    const src = read(card);
    assert.match(src, /useEndTrialAvailability/, `${card} should check trialing availability`);
    assert.match(src, /triggerForCredits/, `${card} should show trialing CTA on insufficient credits`);
  }
});
