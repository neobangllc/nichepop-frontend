"use client"
/* Hallmark · genre: playful · macrostructure: workbench · design-system: design.md · designed-as-app */

import { Suspense, useCallback, useEffect, useState, type ReactNode } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { AlertCircle, ArrowUpRight, Bell, Bot, Eye, LogIn, Menu, Newspaper, Plus, Rocket, Sparkles, X } from "lucide-react"
import { BrandMark } from "@/components/brand-logo"
import { useLocale, useT } from "@/components/i18n/locale-provider"
import LoginDialog from "@/components/LoginDialog"
import { UserMenu } from "@/components/user-menu"
import { useAccount } from "@/hooks/use-account"
import { usePlan, usePoints } from "@/components/monitors/use-plan"
import { isTopPlan } from "@/lib/account"
import { PricingModal } from "@/components/pricing-modal"
import { buttonStyles } from "@/components/radar/ui"
import { DEMO_MODE } from "@/lib/demo"
import { paymentAttention } from "@/lib/billing-state"
import { localizedHref } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import { USAGE_RETURN_STALE_MS } from "@/lib/page-return"
import { usePageReturn } from "@/components/use-page-return"
import { followChatLink } from "@/lib/data/chat-url"
import { RecentChats } from "./chat-list"
import { useChatStore } from "./chat-store"
import { useGuestChat } from "./guest-chat-provider"


function useNavItems() {
  const t = useT()
  return [
    // 4 primary workspace entries: Growth, Ask AI, Reports, Monitors (Trends remains hidden).
    { label: t.appHeader.growth, shortLabel: t.appHeader.growthShort, href: "/growth", icon: Rocket },
    { label: t.appHeader.ask, shortLabel: t.appHeader.ask, href: "/ask", icon: Bot },
    { label: t.dailyReports.nav, shortLabel: t.dailyReports.nav, href: "/reports", icon: Newspaper },
    { label: t.appHeader.monitors, shortLabel: t.appHeader.monitors, href: "/monitors", icon: Eye },
  ]
}

function SidebarContent({ onNavigate, onUpgrade, onSignIn }: { onNavigate?: () => void; onUpgrade: () => void; onSignIn: (reason?: string) => void }) {
  const t = useT()
  const locale = useLocale()
  const pathname = usePathname()
  const navItems = useNavItems()
  const { user, isAuthenticated, ready, usage } = useAccount()
  const { name: plan } = usePlan()
  // A payment to make (overdue, or a change not yet paid) replaces "Upgrade": it is settled in Plan & billing.
  const attention = isAuthenticated ? paymentAttention(usage?.subscription) : null
  const { spent } = useChatStore()
  const { balance, monthly, scale, trialing } = usePoints(spent)
  // Signed out, a reader has one conversation (2026-12-15, rule 5): with it started, 「新对话」 asks them to sign in.
  const guest = useGuestChat()
  const isActive = (href: string) => pathname === href || pathname.startsWith(`${href}/`)

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-14 shrink-0 items-center gap-2 px-4">
        {/* The logo leaves the workspace for the homepage. */}
        <Link href={localizedHref("/", locale)} onClick={onNavigate} className="flex items-center gap-2 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <BrandMark className="h-7 w-7" />
          <span className="text-[15px] font-semibold tracking-tight text-foreground">NichePop</span>
        </Link>
        <span className="rounded-full bg-raised px-2 py-0.5 text-[11px] font-medium text-muted-foreground ring-1 ring-rule">{t.workspace.name}</span>
      </div>

      <div className="px-3">
        <Link
          href="/ask"
          onClick={(e) => {
            if (guest.hasChat) {
              e.preventDefault()
              onSignIn("guestNewChat")
              return
            }
            // On Ask AI already: a new chat at once, not after a round trip to the server (lib/data/chat-url.ts).
            followChatLink(e, "/ask", pathname)
            onNavigate?.()
          }}
          className={cn(buttonStyles.secondary, "h-9 w-full justify-start")}
        >
          <Plus className="h-4 w-4" />
          {t.workspace.newChat}
        </Link>
        <nav className="mt-3 space-y-0.5">
          {navItems.map((item) => {
            const active = isActive(item.href)
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={onNavigate}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex items-center gap-2.5 rounded-full py-1.5 pl-1.5 pr-3 text-sm transition-colors",
                  active ? "bg-raised font-semibold text-foreground ring-1 ring-rule" : "text-body hover:bg-paper-3 hover:text-foreground",
                )}
              >
                <span className={cn("flex h-7 w-7 items-center justify-center rounded-full", active && "bg-pear text-ink")}>
                  <item.icon className="h-4 w-4" />
                </span>
                {item.label}
              </Link>
            )
          })}
        </nav>
      </div>

      <div className="mt-5 min-h-0 flex-1 overflow-y-auto px-3">
        <p className="mono-label mb-2 px-3 text-muted-foreground">{t.workspace.recent}</p>
        <Suspense>
          <RecentChats onNavigate={onNavigate} />
        </Suspense>
      </div>

      <div className="shrink-0 space-y-3 border-t border-rule p-3">
        {/* Points belong to an account: signed out, there are none to show, and the sign-in button below says what to do (#57). A demo shows its example points. */}
        {(DEMO_MODE || isAuthenticated) && (
          <div className="rounded-xl bg-raised p-3 ring-1 ring-rule">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-muted-foreground">{t.ask.balanceLabel}</span>
              {/* 明细 is the points' ledger (E4); the account menu's 用量 still opens /usage. */}
              <Link href="/credits" onClick={onNavigate} className="font-medium text-primary hover:text-primary-hover">
                {t.ask.usageLink}
              </Link>
            </div>
            <p className="mt-1 text-sm font-semibold tabular-nums text-foreground">{balance === null ? "…" : t.ask.balance(balance)}</p>
            <div className="mt-1.5 h-1.5 rounded-full bg-paper-3">
              <div className="h-1.5 rounded-full bg-sky" style={{ width: `${balance === null || scale <= 0 ? 0 : Math.min(100, Math.max(0, (balance / scale) * 100))}%` }} />
            </div>
            {/* During a trial users use their sign-up points; the plan's points come with the first payment (backend #201/#210). */}
            {trialing && <p className="mt-1.5 text-[11px] leading-snug text-muted-foreground">{t.ask.trialPoints(monthly)}</p>}
            {attention ? (
              <Link href="/billing" onClick={onNavigate} data-attention={attention} className="mt-2.5 inline-flex items-center gap-1 text-xs font-semibold text-destructive hover:underline">
                <AlertCircle className="h-3.5 w-3.5" />
                {attention === "overdue" ? t.ask.paymentFailed : t.ask.paymentPending} · {t.ask.settlePayment}
              </Link>
            ) : !isTopPlan(plan) && (
              <button onClick={onUpgrade} className="mt-2.5 inline-flex items-center gap-1 text-xs font-semibold text-primary hover:text-primary-hover cursor-pointer">
                <Sparkles className="h-3.5 w-3.5" />
                {t.usage.planNames[plan]} · {t.common.upgrade}
              </button>
            )}
          </div>
        )}
        {/* Signed-in readers reach push channels from the account menu; a demo has no account, so the link sits here. */}
        {DEMO_MODE && !isAuthenticated && (
          <Link href="/channels" onClick={onNavigate} className="flex items-center gap-2.5 rounded-xl px-2 py-1.5 text-sm text-body transition-colors hover:bg-paper-3 hover:text-foreground">
            <Bell className="h-4 w-4 text-muted-foreground" />
            {t.channels.nav}
          </Link>
        )}
        <div className="flex items-center gap-1">
          <div className="min-w-0 flex-1">
            {isAuthenticated && user ? (
              <UserMenu variant="sidebar" />
            ) : !ready ? (
              <div className="flex h-11 items-center px-2" aria-busy>
                <span className="h-2 w-2 animate-pulse rounded-full bg-muted-foreground" />
              </div>
            ) : (
              <button
                type="button"
                onClick={() => onSignIn()}
                className="flex h-11 w-full cursor-pointer items-center gap-2.5 rounded-xl px-2 text-sm font-medium text-foreground transition-colors hover:bg-paper-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
              >
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                  <LogIn className="h-4 w-4" />
                </span>
                {t.common.signIn}
              </button>
            )}
          </div>
          <Link href={localizedHref("/", locale)} className="shrink-0 rounded-full p-1.5 text-muted-foreground hover:bg-paper-3 hover:text-foreground" aria-label={t.workspace.backToSite} title={t.workspace.backToSite}>
            <ArrowUpRight className="h-4 w-4" />
          </Link>
        </div>
      </div>
    </div>
  )
}

/**
 * The workspace: Ask AI, Reports and Monitors behind one persistent sidebar (desktop),
 * or a top bar, a drawer and bottom tabs (phones).
 */
export function WorkspaceShell({ children }: { children: ReactNode }) {
  const t = useT()
  const locale = useLocale()
  const pathname = usePathname()
  const navItems = useNavItems()
  const { user, isAuthenticated, refresh: refreshUsage } = useAccount()
  // Back on the tab, however briefly away: the points card and /usage read GET /usage again (it is cheap,
  // and points change in other tabs and in Feishu; batch-1217 integration, issue 5).
  usePageReturn(useCallback(() => void refreshUsage(), [refreshUsage]), USAGE_RETURN_STALE_MS)
  const [drawer, setDrawer] = useState(false)
  const [showPricing, setShowPricing] = useState(false)
  const [showLogin, setShowLogin] = useState(false)
  const [loginReason, setLoginReason] = useState<string>()
  const signIn = (reason?: string) => {
    setLoginReason(reason)
    setShowLogin(true)
  }
  const isActive = (href: string) => pathname === href || pathname.startsWith(`${href}/`)

  useEffect(() => setDrawer(false), [pathname])

  return (
    <div className="radar-theme min-h-dvh bg-radar-bg text-radar-text">
      {/* Fixed, not sticky: the sidebar stays put however far the page scrolls. (Popup scroll locks used to unstick sticky elements; app/globals.css now keeps <body> as it is while one is open.) */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 border-r border-rule bg-paper-2 lg:block">
        <SidebarContent onUpgrade={() => setShowPricing(true)} onSignIn={signIn} />
      </aside>

      <header className="sticky top-0 z-40 flex h-14 items-center gap-3 border-b border-rule bg-paper/90 px-4 backdrop-blur lg:hidden">
        <button onClick={() => setDrawer(true)} className="-ml-1 rounded-md p-1.5 text-muted-foreground hover:text-foreground cursor-pointer" aria-label={t.workspace.menu}>
          <Menu className="h-5 w-5" />
        </button>
        <Link href={localizedHref("/", locale)} className="flex items-center gap-2">
          <BrandMark className="h-7 w-7" />
          <span className="text-[15px] font-semibold tracking-tight text-foreground">NichePop</span>
        </Link>
        <div className="ml-auto flex items-center gap-2">
          <button onClick={() => setShowPricing(true)} className={cn(buttonStyles.secondary, "h-8 px-2.5")} aria-label={t.common.upgrade}>
            <Sparkles className="h-3.5 w-3.5 text-sky-ink" />
          </button>
          {isAuthenticated && user ? (
            <UserMenu className="h-9 w-9" />
          ) : (
            <button onClick={() => signIn()} className={cn(buttonStyles.secondary, "h-8 px-2.5")} aria-label={t.common.signIn}>
              <LogIn className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </header>

      {drawer && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button className="absolute inset-0 bg-ink/30" onClick={() => setDrawer(false)} aria-label={t.workspace.close} />
          <aside className="relative h-full w-72 max-w-[85%] bg-paper-2 shadow-lift">
            <button onClick={() => setDrawer(false)} className="absolute right-3 top-3.5 rounded-md p-1 text-muted-foreground hover:text-foreground cursor-pointer" aria-label={t.workspace.close}>
              <X className="h-5 w-5" />
            </button>
            <SidebarContent onNavigate={() => setDrawer(false)} onUpgrade={() => setShowPricing(true)} onSignIn={(reason) => { setDrawer(false); signIn(reason) }} />
          </aside>
        </div>
      )}

      <div className="min-w-0 lg:pl-64">{children}</div>

      <nav className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-4 border-t border-rule bg-paper/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden" aria-label="NichePop">
        {navItems.map((item) => {
          const active = isActive(item.href)
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={cn("flex flex-col items-center gap-0.5 py-1.5 text-[11px] transition-colors", active ? "font-semibold text-foreground" : "text-radar-text-3")}
            >
              <span className={cn("flex h-7 w-12 items-center justify-center rounded-full transition-colors", active && "bg-pear text-ink")}>
                <item.icon className="h-5 w-5" />
              </span>
              {item.shortLabel}
            </Link>
          )
        })}
      </nav>

      <PricingModal open={showPricing} onOpenChange={setShowPricing} />
      <LoginDialog open={showLogin} reason={loginReason} onClose={() => setShowLogin(false)} />
    </div>
  )
}
