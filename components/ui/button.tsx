"use client"

import * as React from 'react'
import { Slot } from '@radix-ui/react-slot'
import { Loader2 } from 'lucide-react'

import { buttonVariants, type ButtonVariantProps } from '@/components/ui/variants'

// <Button> is the pear push button; variant="secondary" is the soft white one.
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
    return (
      <Slot
        data-slot="button"
        data-loading={loading || undefined}
        aria-busy={loading || undefined}
        aria-disabled={disabled || loading || undefined}
        className={classes}
        {...props}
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
