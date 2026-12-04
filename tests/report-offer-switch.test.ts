import assert from "node:assert/strict";
import { test } from "node:test";

// Frontend #53: the report card switches between the kinds the backend lists, and back to the one it suggested.

import { demoSendMessage } from "../lib/data/agent-demo";
import { OFFERED_KINDS, switchableKinds } from "../lib/data/reports";
import type { ReportOffer } from "../lib/api/agent";

const offer = (kind: ReportOffer["kind"], subject: string, kinds: ReportOffer["kinds"] = OFFERED_KINDS): ReportOffer => ({ kind, subject, estimate_credits: [20, 20], kinds });

test("a product report on a product name switches to market and back", () => {
  const notion = offer("product", "Notion");
  assert.deepEqual(switchableKinds(notion, "product"), ["market"]);
  assert.deepEqual(switchableKinds(notion, "market"), ["product"]);
  // Back and forth, many times.
  let kind: ReportOffer["kind"] = "product";
  for (let i = 0; i < 5; i++) {
    const [next] = switchableKinds(notion, kind);
    assert.ok(next);
    kind = next;
  }
  assert.equal(kind, "market");
});

test("a market report offers a product report only on a domain", () => {
  assert.deepEqual(switchableKinds(offer("market", "AI 视频生成"), "market"), []);
  assert.deepEqual(switchableKinds(offer("market", "pagepulse.dev"), "market"), ["product"]);
  assert.deepEqual(switchableKinds(offer("market", "pagepulse.dev"), "product"), ["market"]);
});

test("the backend's kinds decide, but the suggested kind is always there to switch back to", () => {
  assert.deepEqual(switchableKinds(offer("product", "Notion", ["product"]), "product"), []);
  assert.deepEqual(switchableKinds(offer("product", "Notion", ["market"]), "market"), ["product"]);
  assert.deepEqual(switchableKinds(offer("product", "Notion", ["market", "keyword"]), "product"), ["market"]);
  // Older saved offers carry no kinds: both.
  assert.deepEqual(switchableKinds(offer("product", "Notion", []), "product"), ["market"]);
});

test("a keyword or idea offer shows as market and keeps the old guard on product", () => {
  assert.deepEqual(switchableKinds(offer("keyword", "driftbound codes"), "market"), []);
  assert.deepEqual(switchableKinds(offer("idea", "notes.app"), "market"), ["product"]);
});

test("demo: the card asked for outright switches to market and back", async () => {
  const offers: ReportOffer[] = [];
  await demoSendMessage("c-53", "给我出一份 PagePulse 的报告", {
    locale: "zh",
    onEvent: (event) => {
      if (event.type === "report.offer") offers.push(event.data);
    },
  });
  assert.equal(offers.length, 1);
  const [card] = offers;
  assert.equal(card.kind, "product");
  assert.deepEqual(switchableKinds(card, "product"), ["market"]);
  assert.deepEqual(switchableKinds(card, "market"), ["product"]);
});
