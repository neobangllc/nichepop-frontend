"use client"

import Link from "next/link"
import { useT } from "@/components/i18n/locale-provider"
import { cn } from "@/lib/utils"

/**
 * Neither push channel can deliver for the account (batch 12-18, rule 3): one sentence, the channels
 * page a click away, in place of a line for each channel.
 */
export function ChannelsUnset({ className, linkClassName }: { className?: string; linkClassName?: string }) {
  const dict = useT()
  const [before, after] = dict.reportMonitors.channelsUnset
  return (
    <span className={cn("text-muted-foreground", className)}>
      {before}
      <Link href="/channels" className={cn("font-medium text-sky-ink underline decoration-sky/40 underline-offset-4 hover:decoration-sky", linkClassName)}>
        {dict.channels.nav}
      </Link>
      {after}
    </span>
  )
}
