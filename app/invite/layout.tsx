import type { ReactNode } from "react"

/**
 * The invite page sets its own language (?lang= from the inviter's link, then the saved one) and its
 * title in app/invite/page.tsx, so this layout adds no LocaleProvider of its own.
 */
export default function InviteLayout({ children }: { children: ReactNode }) {
  return children
}
