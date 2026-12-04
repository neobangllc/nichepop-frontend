import { clsx, type ClassValue } from 'clsx'
import { extendTailwindMerge } from 'tailwind-merge'

// The Hum shadows (shadow-card, shadow-lift in app/globals.css) are not Tailwind
// built-ins; without this, `cn("shadow-card", "shadow-sm")` keeps both and the
// stylesheet order decides which one shows.
const twMerge = extendTailwindMerge({
  extend: { theme: { shadow: ['card', 'lift'] } },
})

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
