'use client'

import type * as React from 'react'
import { Toaster as Sonner, type ToasterProps } from 'sonner'

// The site is light-only, so the toasts are too. Colours, corners, shadow and type
// come from the Hum tokens (app/tokens.css). Mounted once in app/layout.tsx; call
// `toast("…")` / `toast.success("…")` from "sonner" anywhere.
const Toaster = ({ style, ...props }: ToasterProps) => (
  <Sonner
    theme="light"
    position="top-center"
    richColors
    className="toaster group"
    style={
      {
        fontFamily: 'var(--font-body)',
        '--normal-bg': 'var(--color-raised)',
        '--normal-text': 'var(--color-ink)',
        '--normal-border': 'var(--color-rule)',
        '--success-bg': 'var(--color-mint-soft)',
        '--success-text': 'var(--color-mint-ink)',
        '--success-border': 'color-mix(in oklch, var(--color-mint-ink) 25%, transparent)',
        '--error-bg': 'var(--color-coral-soft)',
        '--error-text': 'var(--color-coral-ink)',
        '--error-border': 'color-mix(in oklch, var(--color-coral-ink) 25%, transparent)',
        '--warning-bg': 'var(--color-amber-soft)',
        '--warning-text': 'var(--color-amber-ink)',
        '--warning-border': 'color-mix(in oklch, var(--color-amber-ink) 25%, transparent)',
        '--info-bg': 'var(--color-sky-soft)',
        '--info-text': 'var(--color-sky-ink)',
        '--info-border': 'color-mix(in oklch, var(--color-sky-ink) 25%, transparent)',
        '--border-radius': 'var(--radius-input)',
        ...style,
      } as React.CSSProperties
    }
    toastOptions={{ style: { boxShadow: 'var(--shadow-lift)', fontSize: '0.875rem' } }}
    {...props}
  />
)

export { Toaster }
