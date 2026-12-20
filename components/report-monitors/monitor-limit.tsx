"use client"
/* Hallmark · genre: playful · macrostructure: workbench · design-system: design.md · designed-as-app */

import { useState, type MouseEvent, type ReactNode } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Loader2, Sparkles } from "lucide-react"
import { useLocale, useT } from "@/components/i18n/locale-provider"
import { usePlan } from "@/components/monitors/use-plan"
import { PricingModal } from "@/components/pricing-modal"
import { buttonStyles, cardStyles } from "@/components/radar/ui"
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog"
import { useAccount } from "@/hooks/use-account"
import { listMonitors, type MonitorLimits } from "@/lib/api/report-monitors"
import { DEMO_MODE } from "@/lib/demo"
import { subscribedPlan } from "@/lib/billing-state"
import { limitPlanName, limitsInTime, monitorRoom } from "@/lib/monitor-limit"
import { cn } from "@/lib/utils"

/** What the prompt says: the plan, how many monitors it includes and how many are used, from the backend's numbers. */
function useLimitWords(limits: MonitorLimits) {
  const dict = useT()
  const t = dict.reportMonitors.limit
  const { name } = usePlan()
  const { usage } = useAccount()
  const plan = limitPlanName(limits, name, dict.usage.planNames)
  // Overdue (#94): on Free only until the payment goes through, so the way out is paying, not upgrading.
  const subscription = usage?.subscription
  if (subscription?.state === "past_due") {
    const subscribed = limitPlanName({ plan: subscribedPlan(subscription) }, name, dict.usage.planNames)
    return { t, overdue: true, title: t.title, text: t.overdueText(subscribed, Math.max(0, limits.monitors), limits.used) }
  }
  return monitorRoom(limits) === "none" ? { t, overdue: false, title: t.noneTitle, text: t.noneText(plan) } : { t, overdue: false, title: t.title, text: t.text(plan, limits.monitors, limits.used) }
}

/** No room for another monitor, said in place of the form on /monitors/new: upgrade, or manage the ones there are. */
export function MonitorLimitPanel({ limits }: { limits: MonitorLimits }) {
  const { t, overdue, title, text } = useLimitWords(limits)
  const [pricing, setPricing] = useState(false)
  return (
    <div role="alert" className={cn(cardStyles, "space-y-4 p-6")}>
      <div>
        <h2 className="text-lg font-semibold tracking-tight text-foreground">{title}</h2>
        <p className="mt-1.5 text-sm leading-relaxed text-body">{text}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {overdue ? (
          <Link href="/billing" className={cn(buttonStyles.primary, "h-10")}>{t.payNow}</Link>
        ) : (
          <button type="button" onClick={() => setPricing(true)} className={cn(buttonStyles.primary, "h-10")}>
            <Sparkles className="h-4 w-4" />
            {t.upgrade}
          </button>
        )}
        <Link href="/monitors" className={cn(buttonStyles.secondary, "h-10")}>
          {t.manage}
        </Link>
      </div>
      <PricingModal open={pricing} onOpenChange={setPricing} />
    </div>
  )
}

/** The same, as a dialog over the page the reader is on. "Upgrade plan" opens the plans, as the sidebar's upgrade does. */
export function MonitorLimitDialog({ limits, onClose }: { limits: MonitorLimits | null; onClose: () => void }) {
  const [pricing, setPricing] = useState(false)
  return (
    <>
      {limits && <LimitDialogBody limits={limits} onClose={onClose} onUpgrade={() => { onClose(); setPricing(true) }} />}
      <PricingModal open={pricing} onOpenChange={setPricing} />
    </>
  )
}

function LimitDialogBody({ limits, onClose, onUpgrade }: { limits: MonitorLimits; onClose: () => void; onUpgrade: () => void }) {
  const { t, overdue, title, text } = useLimitWords(limits)
  return (
    <AlertDialog open onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent className="radar-theme max-w-md bg-paper">
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{text}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="gap-2 sm:items-center">
          <button type="button" onClick={onClose} className={cn(buttonStyles.ghost, "h-9 sm:mr-auto")}>
            {t.close}
          </button>
          <Link href="/monitors" onClick={onClose} className={cn(buttonStyles.secondary, "h-9")}>
            {t.manage}
          </Link>
          {overdue ? (
            <Link href="/billing" onClick={onClose} className={cn(buttonStyles.primary, "h-9")}>{t.payNow}</Link>
          ) : (
            <button type="button" onClick={onUpgrade} className={cn(buttonStyles.primary, "h-9")}>
              <Sparkles className="h-4 w-4" />
              {t.upgrade}
            </button>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/**
 * A way to a new monitor (#60). With the plan's monitors all in use it says so at once, in a dialog,
 * instead of opening a form that can only be refused. The page's limits are used when it has them;
 * otherwise they are asked for on the click. A failed check opens the page, which checks again.
 */
export function NewMonitorLink({ href = "/monitors/new", limits, className, children }: { href?: string; limits?: MonitorLimits | null; className?: string; children: ReactNode }) {
  const router = useRouter()
  const locale = useLocale()
  const { isAuthenticated } = useAccount()
  const [checking, setChecking] = useState(false)
  const [full, setFull] = useState<MonitorLimits | null>(null)

  const click = async (event: MouseEvent<HTMLAnchorElement>) => {
    // Signed out (outside a demo) the page asks the reader to sign in; a new tab goes as it would.
    if ((!DEMO_MODE && !isAuthenticated) || event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return
    event.preventDefault()
    if (checking) return
    let known = limits ?? null
    if (!known) {
      setChecking(true)
      // Unanswered or failed in time: the page opens, and the save is checked anyway.
      known = (await limitsInTime(() => listMonitors(locale)))?.limits ?? null
      setChecking(false)
    }
    if (known && monitorRoom(known) !== "room") setFull(known)
    else router.push(href)
  }

  return (
    <>
      <Link href={href} onClick={(event) => void click(event)} aria-busy={checking || undefined} className={className}>
        {checking && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
        {children}
      </Link>
      <MonitorLimitDialog limits={full} onClose={() => setFull(null)} />
    </>
  )
}
