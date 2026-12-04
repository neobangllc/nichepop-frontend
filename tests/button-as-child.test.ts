import assert from "node:assert/strict";
import Module from "node:module";
import path from "node:path";
import { test } from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

// <Button asChild> wraps a link, which has no `disabled`: while disabled or loading the
// link must not open, take focus or look clickable (review of #67, #68).

// The compiled component imports "@/…"; point that at the compiled tree.
const resolver = Module as unknown as { _resolveFilename: (request: string, ...rest: unknown[]) => string };
const resolve = resolver._resolveFilename;
resolver._resolveFilename = function (request: string, ...rest: unknown[]) {
  const mapped = request.startsWith("@/") ? path.join(__dirname, "..", request.slice(2)) : request;
  return resolve.call(this, mapped, ...rest);
};
const { Button } = require("../components/ui/button") as typeof import("../components/ui/button");

type Handler = (e: FakeEvent) => void;
type LinkProps = { onClick?: Handler; onClickCapture?: Handler; tabIndex?: number; "aria-disabled"?: boolean; className?: string; href?: string };
type FakeEvent = { preventDefault(): void; stopPropagation(): void };
type Render = { render: (props: Record<string, unknown>, ref: unknown) => React.ReactElement };

/** The props the <a> really gets: Button → Slot → SlotClone → cloned child. */
function linkProps(buttonProps: Record<string, unknown>, onLinkClick?: () => void): LinkProps {
  const child = React.createElement("a", { href: "/monitors/new", onClick: onLinkClick }, "新建监控");
  let el = Button({ asChild: true, children: child, ...buttonProps }) as React.ReactElement<Record<string, unknown>>;
  while (typeof el.type !== "string") el = (el.type as unknown as Render).render(el.props, null) as React.ReactElement<Record<string, unknown>>;
  return el.props as LinkProps;
}

/** One click on the link, dispatched as React does: capture handlers, then (unless stopped) bubble handlers. */
function click(props: LinkProps) {
  const calls: string[] = [];
  let stopped = false;
  const event: FakeEvent = { preventDefault: () => calls.push("prevent"), stopPropagation: () => { calls.push("stop"); stopped = true } };
  props.onClickCapture?.(event);
  if (!stopped) props.onClick?.(event);
  return calls;
}

for (const state of ["disabled", "loading"] as const) {
  test(`a link button that is ${state} does not open, cannot be focused and is announced as disabled`, () => {
    let buttonClicks = 0;
    let linkClicks = 0;
    const props = linkProps({ [state]: true, onClick: () => buttonClicks++ }, () => linkClicks++);
    assert.equal(props["aria-disabled"], true);
    assert.equal(props.tabIndex, -1);
    assert.ok((props.className ?? "").split(/\s+/).includes("pointer-events-none"));
    // Stopped before the link's own onClick (Enter on a focused link reaches it too).
    assert.deepEqual(click(props), ["prevent", "stop"]);
    assert.equal(linkClicks, 0);
    assert.equal(buttonClicks, 0);

    const html = renderToStaticMarkup(React.createElement(Button, { asChild: true, [state]: true }, React.createElement("a", { href: "/x" }, "x")));
    assert.match(html, /^<a /);
    assert.match(html, /aria-disabled="true"/);
    assert.match(html, /tabindex="-1"/);
    if (state === "loading") assert.match(html, /aria-busy="true"/);
  });
}

test("an ordinary link button keeps its clicks and stays in the Tab order", () => {
  let buttonClicks = 0;
  let linkClicks = 0;
  const props = linkProps({ onClick: () => buttonClicks++ }, () => linkClicks++);
  assert.equal(props["aria-disabled"], undefined);
  assert.equal(props.tabIndex, undefined);
  assert.equal(props.onClickCapture, undefined);
  assert.deepEqual(click(props), []);
  assert.equal(linkClicks, 1);
  assert.equal(buttonClicks, 1);
  assert.ok(!(props.className ?? "").split(/\s+/).includes("pointer-events-none"));
});

test("a real button still uses disabled, and loading shows the spinner", () => {
  const html = renderToStaticMarkup(React.createElement(Button, { loading: true }, "生成报告"));
  assert.match(html, /^<button[^>]* disabled=""/);
  assert.match(html, /aria-busy="true"/);
  assert.match(html, /data-button-spinner/);
});
