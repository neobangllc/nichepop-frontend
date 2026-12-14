"use client"

import { useState, useSyncExternalStore } from "react"
import LoginDialog from "@/components/LoginDialog"
import { LocaleProvider } from "@/components/i18n/locale-provider"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { useAccount } from "@/hooks/use-account"
import { getDictionary, LOCALE_COOKIE, type Locale } from "@/lib/i18n"

const noSubscribe = () => () => {}

/** The reader's language outside a LocaleProvider (this sits in the root layout): the page's `lang`, else the cookie. */
function readLocale(): Locale {
  if (document.documentElement.lang.startsWith("zh")) return "zh"
  return document.cookie.split("; ").includes(`${LOCALE_COOKIE}=zh`) ? "zh" : "en"
}

/**
 * "登录已过期，请重新登录": shown once when the session ends under the reader (an API call answered 401,
 * or its time ran out; hooks/use-account.tsx `expired`), on any page. The page itself has already gone
 * to its signed-out state. "重新登录" opens the sign-in dialog here: an email sign-in keeps the reader on
 * this page, Google brings them back to it. Signing out never shows it.
 */
export function SessionExpiredDialog() {
  const { expired, dismissExpired } = useAccount()
  const [signingIn, setSigningIn] = useState(false)
  const locale = useSyncExternalStore(noSubscribe, readLocale, () => "en" as Locale)
  const t = getDictionary(locale).login.expired

  return (
    <>
      <AlertDialog open={expired} onOpenChange={(open) => !open && dismissExpired()}>
        <AlertDialogContent className="max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle>{t.title}</AlertDialogTitle>
            <AlertDialogDescription>{t.description}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t.later}</AlertDialogCancel>
            <AlertDialogAction onClick={() => setSigningIn(true)}>{t.signIn}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {signingIn && (
        <LocaleProvider locale={locale}>
          <LoginDialog open onClose={() => setSigningIn(false)} />
        </LocaleProvider>
      )}
    </>
  )
}
