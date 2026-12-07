'use client';

// The reader's side of an error that reached the root (#190): plain words in their language, no error text.

import { useEffect, useSyncExternalStore } from 'react';
import { CopyDiagnostics } from '@/components/workspace/diagnostics';
import { LOCALE_COOKIE, getDictionary, type Locale } from '@/lib/i18n';

const COPY = {
  en: {
    title: 'This page could not be shown',
    text: 'Something on our side went wrong. Try again, or go back to the homepage.',
    retry: 'Try again',
    home: 'Go to homepage',
    support: 'If it keeps happening, email',
  },
  zh: {
    title: '这个页面没能打开',
    text: '我们这边出了点问题。可以再试一次，或者回到首页。',
    retry: '再试一次',
    home: '回到首页',
    support: '一直这样的话，请发邮件到',
  },
} as const;

const noSubscribe = () => () => {};

/** The reader's language outside the workspace's LocaleProvider: the page's `lang`, else the cookie. */
function readLocale(): Locale {
  if (document.documentElement.lang.startsWith('zh')) return 'zh';
  return document.cookie.split('; ').includes(`${LOCALE_COOKIE}=zh`) ? 'zh' : 'en';
}

/**
 * The page app/error.tsx and app/global-error.tsx show (Next.js 错误处理页面).
 * The error itself only goes to the console and the copied diagnostics (#190): never on the page.
 */
export function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  // Read from the page once in the browser; English while rendered on the server.
  const locale = useSyncExternalStore(noSubscribe, readLocale, () => 'en' as Locale);

  useEffect(() => {
    console.error('Global error caught:', error);
  }, [error]);

  const t = COPY[locale];
  const diagnostics = [error.digest && `digest: ${error.digest}`, `error: ${error.name}: ${error.message}`].filter(Boolean).join('\n');

  return (
      <div className="flex min-h-screen items-center justify-center bg-background px-4">
        <div className="w-full max-w-md space-y-6 text-center">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-paper-3 text-muted-foreground">
            <svg xmlns="http://www.w3.org/2000/svg" className="h-8 w-8" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden>
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
              />
            </svg>
          </div>

          <div className="space-y-2">
            <h1 className="text-2xl font-bold text-foreground">{t.title}</h1>
            <p className="text-sm text-muted-foreground">{t.text}</p>
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:justify-center">
            <button
              onClick={reset}
              className="rounded-full bg-primary px-6 py-3 text-sm font-semibold text-primary-foreground shadow-lg transition hover:-translate-y-0.5"
            >
              {t.retry}
            </button>
            <button
              onClick={() => (window.location.href = '/')}
              className="rounded-full border border-border bg-background px-6 py-3 text-sm font-semibold text-foreground transition hover:bg-muted"
            >
              {t.home}
            </button>
          </div>

          <div className="space-y-2 text-xs text-muted-foreground">
            <p>
              {t.support}{' '}
              <a href="mailto:support@nichepop.app" className="text-primary underline hover:no-underline">
                support@nichepop.app
              </a>
            </p>
            <CopyDiagnostics text={diagnostics} className="mx-auto" words={getDictionary(locale).common} />
          </div>
        </div>
      </div>
  );
}
