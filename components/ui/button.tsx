"use client"

import * as React from 'react'
import { Slot } from '@radix-ui/react-slot'
import { Loader2 } from 'lucide-react'

import { cn } from '@/lib/utils'
import { buttonVariants, inertChildProps, type ButtonVariantProps } from '@/components/ui/variants'

// <Button> is the pear push button; variant="secondary" is the soft white one and
// variant="quiet" the text-weight one.
// `loading` disables the button and shows a spinner in place of its icons.
// See docs/ui-components.md.
function Button({
  className,
  variant,
  size,
  asChild = false,
  loading = false,
  disabled,
  children,
  ...props
}: React.ComponentProps<'button'> &
  ButtonVariantProps & {
    asChild?: boolean
    loading?: boolean
  }) {
  const classes = buttonVariants({ variant, size, className })

  if (asChild) {
    // A link has no `disabled`: while disabled or loading it is made inert instead
    // (announced as disabled, out of the Tab order, clicks swallowed). The spinner
    // needs a real <button>, so here loading only looks and acts disabled.
    const inert = disabled || loading
    return (
      <Slot
        data-slot="button"
        data-loading={loading || undefined}
        aria-busy={loading || undefined}
        className={inert ? cn(classes, 'pointer-events-none opacity-50') : classes}
        {...props}
        {...inertChildProps<React.MouseEvent<HTMLElement>>(inert)}
      >
        {children}
      </Slot>
    )
  }

  return (
    <button
      data-slot="button"
      data-loading={loading || undefined}
      aria-busy={loading || undefined}
      disabled={disabled || loading}
      className={classes}
      {...props}
    >
      {loading && (
        <Loader2
          data-button-spinner=""
          aria-hidden="true"
          className={size === 'sm' || size === 'icon-sm' ? 'size-3.5 animate-spin' : 'size-4 animate-spin'}
        />
      )}
      {children}
    </button>
  )
}

export { Button, buttonVariants }
export type { ButtonVariantProps }
