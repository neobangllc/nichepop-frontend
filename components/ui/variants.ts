// Class names for the shadcn/ui components that carry the NichePop (Hum) brand look.
// Kept free of React and of "@/" imports so tests can check them directly.
// How to use the components on a page: docs/ui-components.md.
import { cva } from "class-variance-authority"

import { cn } from "../../lib/utils"

/* ─── Button ──────────────────────────────────────────────────────────────── */

export type ButtonVariant = "default" | "secondary" | "quiet" | "flat" | "destructive" | "outline" | "ghost" | "link"
export type ButtonSize = "default" | "sm" | "lg" | "icon" | "icon-sm" | "icon-lg"
export type ButtonVariantProps = { variant?: ButtonVariant | null; size?: ButtonSize | null }

// The brand buttons are the Hum push buttons in app/globals.css (`.btn`): the primary
// is pear with a colour edge that lifts on hover and presses down on click; the
// secondary is the soft white one; `quiet` is the text-weight one (`.btn--ghost`:
// no ground until hovered). Their height, radius, padding and type come from
// `.btn`, so nothing here may set them, or Tailwind utilities would win over it.
const BRAND_VARIANTS: Partial<Record<ButtonVariant, string>> = {
  default: "btn",
  secondary: "btn btn--soft",
  quiet: "btn btn--ghost",
}
const BRAND_SIZES: Record<ButtonSize, string> = {
  default: "",
  sm: "btn--sm",
  lg: "btn--lg",
  icon: "w-10 px-0",
  "icon-sm": "btn--sm w-8 px-0",
  "icon-lg": "btn--lg w-12 px-0",
}
const BRAND_ICONS = "[&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"

// Every other variant is shadcn's own. `flat` is shadcn's old default (a flat sky-ink
// button), kept for the marketing pages that were built on it.
const shadcnButton = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-all disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4 shrink-0 [&_svg]:shrink-0 outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive",
  {
    variants: {
      variant: {
        default: "",
        secondary: "",
        quiet: "",
        flat: "bg-primary text-primary-foreground hover:bg-primary/90",
        destructive:
          "bg-destructive text-white hover:bg-destructive/90 focus-visible:ring-destructive/20 dark:focus-visible:ring-destructive/40 dark:bg-destructive/60",
        outline:
          "border bg-background shadow-xs hover:bg-accent hover:text-accent-foreground dark:bg-input/30 dark:border-input dark:hover:bg-input/50",
        ghost: "hover:bg-accent hover:text-accent-foreground dark:hover:bg-accent/50",
        link: "text-primary underline-offset-4 hover:underline",
      },
      size: {
        default: "h-9 px-4 py-2 has-[>svg]:px-3",
        sm: "h-8 rounded-md gap-1.5 px-3 has-[>svg]:px-2.5",
        lg: "h-10 rounded-md px-6 has-[>svg]:px-4",
        icon: "size-9",
        "icon-sm": "size-8",
        "icon-lg": "size-10",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
)

export function buttonVariants({ variant, size, className }: ButtonVariantProps & { className?: string } = {}) {
  const v = variant ?? "default"
  const s = size ?? "default"
  const brand = BRAND_VARIANTS[v]
  return cn(brand ? cn(brand, BRAND_SIZES[s], BRAND_ICONS) : shadcnButton({ variant: v, size: s }), className)
}

// A <Button asChild> renders its child (usually a link) instead of a <button>, and a
// link has no `disabled`. While disabled or loading it gets these props instead: it is
// announced as disabled, leaves the Tab order and swallows clicks, so the link does
// not open. The click is stopped in the capture phase, before the link's own onClick
// (and Next's <Link> navigation) runs; a bubble-phase handler would run after them,
// e.g. on Enter while the link still has focus.
export function inertChildProps<E extends { preventDefault(): void; stopPropagation(): void }>(inert: boolean) {
  if (!inert) return {}
  return {
    "aria-disabled": true as const,
    tabIndex: -1,
    onClickCapture: (event: E) => {
      event.preventDefault()
      event.stopPropagation()
    },
  }
}

/* ─── Badge ───────────────────────────────────────────────────────────────── */

// A small pill, as the workspace writes them by hand. The default is pear like the
// "most popular" tag on the plans; `secondary` is the neutral paper pill.
export const badgeVariants = cva(
  "inline-flex items-center justify-center rounded-full border px-2 py-0.5 text-xs font-medium w-fit whitespace-nowrap shrink-0 [&>svg]:size-3 gap-1 [&>svg]:pointer-events-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive transition-[color,box-shadow] overflow-hidden",
  {
    variants: {
      variant: {
        default: "border-transparent bg-pear text-ink [a&]:hover:bg-pear-deep",
        secondary: "border-transparent bg-secondary text-secondary-foreground [a&]:hover:bg-secondary/90",
        destructive:
          "border-transparent bg-destructive text-white [a&]:hover:bg-destructive/90 focus-visible:ring-destructive/20 dark:focus-visible:ring-destructive/40 dark:bg-destructive/60",
        outline: "text-foreground [a&]:hover:bg-accent [a&]:hover:text-accent-foreground",
      },
    },
    defaultVariants: { variant: "default" },
  },
)

/* ─── Card, input, dialog ─────────────────────────────────────────────────── */

// The look of `cardStyles` in components/radar/ui.ts (raised surface, hairline, 20px
// corners, the Hum card shadow), plus shadcn's own layout for header/content/footer.
export const cardClassName = "bg-card text-card-foreground flex flex-col gap-6 rounded-xl border border-border py-6 shadow-card"

// The look of `inputStyles` in components/radar/ui.ts, written with the global tokens
// so it is the same inside and outside `.radar-theme` (radar-border-strong is
// rule-strong, radar-surface is card, radar-text-4 is faint, radar-primary is primary).
export const inputClassName = cn(
  "h-10 w-full min-w-0 rounded-lg border border-rule-strong bg-card px-3 text-sm text-foreground transition-colors placeholder:text-faint",
  "focus:border-primary focus:outline-none focus:ring-3 focus:ring-primary/15",
  "file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground",
  "disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50",
  "aria-invalid:border-destructive aria-invalid:focus:border-destructive aria-invalid:focus:ring-destructive/15",
)

// Same as inputClassName, for several lines.
export const textareaClassName = cn(
  inputClassName,
  "flex field-sizing-content h-auto min-h-16 py-2.5",
)

// Dialog and alert dialog panels: paper ground, hairline, 12px corners, as the
// workspace's dialogs already are. `radar-theme` lets radar-* colours work inside,
// since the panel is rendered outside the page.
export const dialogContentClassName =
  "radar-theme bg-background fixed top-[50%] left-[50%] z-50 grid w-full max-w-[calc(100%-2rem)] translate-x-[-50%] translate-y-[-50%] gap-4 rounded-lg border p-6 shadow-lg duration-200 sm:max-w-lg"
