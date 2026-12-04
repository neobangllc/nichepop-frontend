import assert from "node:assert/strict";
import Module from "node:module";
import path from "node:path";
import { test } from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

// <Button asChild> wraps a link, which has no `disabled`: while disabled or loading the
// link must not open, take focus or look clickable (review of #67).

// The compiled component imports "@/…"; point that at the compiled tree.
const resolver = Module as unknown as { _resolveFilename: (request: string, ...rest: unknown[]) => string };
const resolve = resolver._resolveFilename;
resolver._resolveFilename = function (request: string, ...rest: unknown[]) {
  const mapped = request.startsWith("@/") ? path.join(__dirname, "..", request.slice(2)) : request;
  return resolve.call(this, mapped, ...rest);
};
const { Button } = require("../components/ui/button") as typeof import("../components/ui/button");

type Props = { onClick?: (e: unknown) => void; tabIndex?: number; "aria-disabled"?: boolean; className?: string };
const link = () => React.createElement("a", { href: "/monitors/new" }, "新建监控");
const slotProps = (props: Record<string, unknown>) => (Button({ asChild: true, children: link(), ...props }) as React.ReactElement<Props>).props;

function click(onClick: ((e: unknown) => void) | undefined) {
  const calls: string[] = [];
  onClick?.({ preventDefault: () => calls.push("prevent"), stopPropagation: () => calls.push("stop") });
  return calls;
}

for (const state of ["disabled", "loading"] as const) {
  test(`a link button that is ${state} does not open, cannot be focused and is announced as disabled`, () => {
    let clicked = 0;
    const props = slotProps({ [state]: true, onClick: () => clicked++ });
    assert.equal(props["aria-disabled"], true);
    assert.equal(props.tabIndex, -1);
    assert.deepEqual(click(props.onClick), ["prevent", "stop"]);
    assert.equal(clicked, 0);
    assert.ok((props.className ?? "").split(/\s+/).includes("pointer-events-none"));

    const html = renderToStaticMarkup(React.createElement(Button, { asChild: true, [state]: true }, link()));
    assert.match(html, /^<a /);
    assert.match(html, /aria-disabled="true"/);
    assert.match(html, /tabindex="-1"/);
    if (state === "loading") assert.match(html, /aria-busy="true"/);
  });
}

test("an ordinary link button keeps its own click and stays in the Tab order", () => {
  let clicked = 0;
  const props = slotProps({ onClick: () => clicked++ });
  assert.equal(props["aria-disabled"], undefined);
  assert.equal(props.tabIndex, undefined);
  assert.deepEqual(click(props.onClick), []);
  assert.equal(clicked, 1);
  const html = renderToStaticMarkup(React.createElement(Button, { asChild: true }, link()));
  assert.doesNotMatch(html, /aria-disabled|tabindex/);
  assert.ok(!(props.className ?? "").split(/\s+/).includes("pointer-events-none"));
});

test("a real button still uses disabled, and loading shows the spinner", () => {
  const html = renderToStaticMarkup(React.createElement(Button, { loading: true }, "生成报告"));
  assert.match(html, /^<button[^>]* disabled=""/);
  assert.match(html, /aria-busy="true"/);
  assert.match(html, /data-button-spinner/);
});
