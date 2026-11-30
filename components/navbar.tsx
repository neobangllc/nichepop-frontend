"use client"
/* Hallmark · genre: playful · nav: floating pill bar · design-system: design.md */

import { useState } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { Menu, X } from "lucide-react"
import { cn } from "@/lib/utils"
import { useAccount } from "@/hooks/use-account"
import LoginDialog from "@/components/LoginDialog"
import { UserMenu } from "@/components/user-menu"
import { BrandLogo } from "@/components/brand-logo"
import { LanguageSwitcher } from "@/components/i18n/language-switcher"
import { useLocale, useT } from "@/components/i18n/locale-provider"
import { localizedHref } from "@/lib/i18n"

export function Navbar() {
  const pathname = usePathname()
  const { user, isAuthenticated } = useAccount()
  const [loginDialogOpen, setLoginDialogOpen] = useState(false)
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const locale = useLocale()
  const t = useT()

  const home = localizedHref("/", locale)
  // Trends (/new-keywords) is hidden for launch: the page stays, the menu no longer links to it.
  const navItems = [
    { label: t.nav.howItWorks, href: `${home}#features` },
    { label: t.nav.pricing, href: localizedHref("/pricing", locale) },
    { label: t.nav.blog, href: "/blog" },
  ]

  const isActive = (href: string) => !href.includes("#") && pathname.startsWith(href)

  return (
    <>
      <header className="fixed inset-x-0 top-0 z-50">
        <div className="px-3 pt-2 sm:px-4">
          <nav className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-3 rounded-full bg-raised/95 pl-4 pr-4 shadow-card ring-1 ring-rule backdrop-blur sm:pl-5 lg:pr-5">
            <div className="flex min-w-0 items-center gap-8">
              <Link href={home} className="shrink-0 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <BrandLogo size="sm" />
              </Link>

              <div className="hidden items-center gap-0.5 lg:flex">
                {navItems.map((item) => (
                  <Link
                    key={item.label}
                    href={item.href}
                    className={cn(
                      "whitespace-nowrap rounded-full px-3 py-1.5 text-sm transition-colors hover:bg-paper-2 hover:text-foreground",
                      isActive(item.href) ? "bg-paper-2 font-semibold text-foreground" : "text-body",
                    )}
                  >
                    {item.label}
                  </Link>
                ))}
              </div>
            </div>

            <div className="hidden shrink-0 items-center gap-3 lg:flex">
              <LanguageSwitcher />
              {isAuthenticated && user ? (
                <>
                  <Link href="/ask" className="btn btn--sm">
                    {t.common.openRadar}
                  </Link>
                  <UserMenu />
                </>
              ) : (
                <>
                  <button onClick={() => setLoginDialogOpen(true)} className="btn btn--ghost btn--sm">
                    {t.common.signIn}
                  </button>
                  <Link href="/start" className="btn btn--sm">
                    {t.common.startTrial}
                  </Link>
                </>
              )}
            </div>

            <div className="flex items-center gap-1.5 lg:hidden">
              {!(isAuthenticated && user) && (
                <Link href="/start" className="btn btn--sm">
                  {t.common.startTrial}
                </Link>
              )}
              <button
                className="rounded-full p-2 text-muted-foreground hover:bg-paper-2 hover:text-foreground cursor-pointer"
                onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
                aria-label={mobileMenuOpen ? t.common.closeMenu : t.common.openMenu}
                aria-expanded={mobileMenuOpen}
              >
                {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
              </button>
            </div>
          </nav>

          {mobileMenuOpen && (
            <div className="mx-auto mt-2 max-w-6xl rounded-2xl bg-raised p-3 shadow-lift ring-1 ring-rule lg:hidden">
              {navItems.map((item) => (
                <Link
                  key={item.label}
                  href={item.href}
                  className="block rounded-full px-3 py-2.5 text-sm text-body hover:bg-paper-2 hover:text-foreground"
                  onClick={() => setMobileMenuOpen(false)}
                >
                  {item.label}
                </Link>
              ))}
              <div className="px-3 py-2">
                <LanguageSwitcher />
              </div>
              <div className="mt-2 flex gap-2 border-t border-rule pt-3">
                {isAuthenticated && user ? (
                  <Link href="/ask" className="btn flex-1" onClick={() => setMobileMenuOpen(false)}>
                    {t.common.openRadar}
                  </Link>
                ) : (
                  <button
                    onClick={() => {
                      setLoginDialogOpen(true)
                      setMobileMenuOpen(false)
                    }}
                    className="btn btn--soft flex-1"
                  >
                    {t.common.signIn}
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </header>

      <LoginDialog open={loginDialogOpen} onClose={() => setLoginDialogOpen(false)} />
    </>
  )
}
