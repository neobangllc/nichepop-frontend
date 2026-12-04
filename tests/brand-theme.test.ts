import assert from "node:assert/strict";
import { test } from "node:test";
import { badgeVariants, buttonVariants, cardClassName, dialogContentClassName, inputClassName } from "../components/ui/variants";
import { cn } from "../lib/utils";

// The shadcn/ui components carry the Hum brand look by default (#64), so a new page
// gets the pear button, the paper dialog and the 20px card without extra classes.

const classes = (s: string) => s.split(/\s+/).filter(Boolean);

test("the default button is the pear push button, sized by .btn alone", () => {
  const primary = classes(buttonVariants());
  assert.ok(primary.includes("btn"));
  // .btn owns height, corners, padding, type and colour; any utility for them would win over it.
  for (const c of primary) assert.doesNotMatch(c, /^(h-|px-|py-|rounded|text-|font-|bg-|transition|disabled:)/, c);
  assert.deepEqual(classes(buttonVariants({ variant: "secondary" })).slice(0, 2), ["btn", "btn--soft"]);
});

test("button sizes map onto the .btn sizes", () => {
  assert.ok(classes(buttonVariants({ size: "sm" })).includes("btn--sm"));
  assert.ok(classes(buttonVariants({ size: "lg" })).includes("btn--lg"));
  assert.ok(classes(buttonVariants({ variant: "secondary", size: "sm" })).includes("btn--sm"));
  assert.ok(!classes(buttonVariants()).some((c) => c.startsWith("btn--")));
  // Icon buttons are square.
  assert.ok(classes(buttonVariants({ size: "icon" })).includes("w-10"));
});

test("a page's own classes still win, as with the hand-written .btn", () => {
  assert.ok(classes(buttonVariants({ className: "h-9 w-full" })).includes("h-9"));
  assert.ok(classes(buttonVariants({ className: "w-full" })).includes("btn"));
});

test("quiet is the hand-written text button (.btn--ghost), sized by .btn like the others", () => {
  const quiet = classes(buttonVariants({ variant: "quiet" }));
  assert.deepEqual(quiet.slice(0, 2), ["btn", "btn--ghost"]);
  for (const c of quiet) assert.doesNotMatch(c, /^(h-|px-|py-|rounded|text-|font-|bg-|transition|disabled:)/, c);
  assert.ok(classes(buttonVariants({ variant: "quiet", size: "sm" })).includes("btn--sm"));
});

test("flat keeps shadcn's old sky-ink button for the pages built on it", () => {
  const flat = classes(buttonVariants({ variant: "flat", size: "lg" }));
  assert.ok(flat.includes("bg-primary") && flat.includes("text-primary-foreground") && flat.includes("h-10"));
  assert.ok(!flat.includes("btn"));
});

test("outline, ghost and link are unchanged shadcn buttons", () => {
  for (const variant of ["outline", "ghost", "link", "destructive"] as const) {
    const c = classes(buttonVariants({ variant }));
    assert.ok(!c.includes("btn"), variant);
    assert.ok(c.includes("h-9") && c.includes("rounded-md"), variant);
  }
});

test("badges are pills; the default one is pear", () => {
  const badge = classes(badgeVariants());
  assert.ok(badge.includes("rounded-full") && badge.includes("bg-pear") && badge.includes("text-ink"));
  assert.ok(classes(cn(badgeVariants(), "rounded-md")).includes("rounded-md"));
  assert.ok(!classes(cn(badgeVariants(), "rounded-md")).includes("rounded-full"));
});

test("cards and inputs look like cardStyles and inputStyles in components/radar/ui.ts", () => {
  const card = classes(cardClassName);
  for (const c of ["rounded-xl", "border", "bg-card", "shadow-card"]) assert.ok(card.includes(c), c);
  const input = classes(inputClassName);
  // radar-* are the same tokens under the workspace's names (app/globals.css .radar-theme).
  for (const c of ["h-10", "w-full", "rounded-lg", "border", "border-rule-strong", "bg-card", "px-3", "text-sm", "text-foreground", "placeholder:text-faint", "focus:border-primary", "focus:outline-none", "focus:ring-3", "focus:ring-primary/15"]) {
    assert.ok(input.includes(c), c);
  }
});

test("dialogs are paper panels that carry the workspace colours", () => {
  const dialog = classes(dialogContentClassName);
  for (const c of ["radar-theme", "bg-background", "rounded-lg", "border"]) assert.ok(dialog.includes(c), c);
});

test("the Hum shadows replace each other like Tailwind's own", () => {
  assert.equal(cn("shadow-card", "shadow-sm"), "shadow-sm");
  assert.equal(cn("shadow-sm", "shadow-card"), "shadow-card");
  assert.equal(cn("shadow-card", "shadow-lift"), "shadow-lift");
  assert.equal(cn("shadow-card", "hover:shadow-xl"), "shadow-card hover:shadow-xl");
});
