"use client"

import { createContext, useContext, useEffect, type ReactNode } from "react"
import { DEFAULT_LOCALE, LOCALE_COOKIE, getDictionary, isLocale, localizedHref, type Dictionary, type Locale } from "@/lib/i18n"

const LocaleContext = createContext<Locale>(DEFAULT_LOCALE)

/** Saves the reader's language. Only the language menus call this: opening a page never changes a choice. */
export function setLocaleCookie(locale: Locale) {
  document.cookie = `${LOCALE_COOKIE}=${locale}; path=/; max-age=31536000; samesite=lax`
}

function savedLocale(): Locale | null {
  const match = document.cookie.match(new RegExp(`(?:^|; )${LOCALE_COOKIE}=([^;]*)`))
  return match && isLocale(match[1]) ? match[1] : null
}

/**
 * Provides the reading language to client components.
 * `remember`: a first-time reader who has not picked a language yet keeps the language of the
 * marketing page they came in on. A saved choice is never overwritten here (only the menus change it).
 */
export function LocaleProvider({ locale, remember = false, children }: { locale: Locale; remember?: boolean; children: ReactNode }) {
  useEffect(() => {
    document.documentElement.lang = locale === "zh" ? "zh-CN" : "en"
    if (remember && !savedLocale()) setLocaleCookie(locale)
  }, [locale, remember])

  return <LocaleContext.Provider value={locale}>{children}</LocaleContext.Provider>
}

export const useLocale = () => useContext(LocaleContext)

/** Links to the pricing page and the home page in the reader's language. */
export function useLocalizedHref() {
  const locale = useContext(LocaleContext)
  return (path: "/" | "/pricing") => localizedHref(path, locale)
}

export const useT = (): Dictionary => getDictionary(useContext(LocaleContext))

/** Picks the reader's language from an { en, zh } pair (the template's lib/ files return these). */
export function usePick() {
  const locale = useContext(LocaleContext)
  return (text: { en: string; zh: string }) => text[locale]
}
