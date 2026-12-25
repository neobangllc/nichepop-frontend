import type React from "react"
import type { Metadata } from "next"
import { JetBrains_Mono, Plus_Jakarta_Sans } from "next/font/google"
import { Analytics } from "@vercel/analytics/next"
import { SpeedInsights } from "@vercel/speed-insights/next"
import { GuestChatProvider } from "@/components/workspace/guest-chat-provider"
import { QueryProvider } from "@/components/workspace/query-provider"
import { AccountProvider } from "@/hooks/use-account"
import { SessionExpiredDialog } from "@/components/auth/session-expired-dialog"
import { Toaster } from "@/components/ui/sonner"
import { getSiteUrl } from "@/lib/seo/site-url"
import { sharePendingScript } from "@/lib/share-gate"
import "./globals.css"

// Hum type: Plus Jakarta Sans for display + body, JetBrains Mono for labels.
// Chinese falls back to the system CJK faces listed in app/tokens.css.
const jakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-jakarta",
  display: "swap",
  preload: true,
})
const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-jetbrains",
  display: "swap",
  preload: false,
})

const ICON_VERSION = 2

export const metadata: Metadata = {
  metadataBase: new URL(getSiteUrl()),
  alternates: {
    canonical: '/',
  },
  title: {
    default: "NichePop - AI Marketing Agent: Find Customers, Track Mentions, Research Competitors",
    template: "%s | NichePop",
  },
  description: "An AI marketing agent that finds people looking for a product like yours, tracks what people say about you, researches competitors and tells you what to do next, from X, Reddit, LinkedIn, Hacker News and search data. Ask it anything, or set a monitor that delivers to email and Feishu.",
  keywords: [
    "AI marketing agent",
    "social listening",
    "competitor research",
    "brand mentions",
    "lead finding",
    "growth advice",
    "Feishu"
  ],
  authors: [{ name: "NichePop" }],
  creator: "NichePop",
  publisher: "NichePop",
  formatDetection: {
    email: false,
    address: false,
    telephone: false,
  },
  robots: {
    index: true,
    follow: true,
    nocache: false,
    googleBot: {
      index: true,
      follow: true,
      noimageindex: false,
      'max-video-preview': -1,
      'max-image-preview': 'large',
      'max-snippet': -1,
    },
  },
  openGraph: {
    type: 'website',
    locale: 'en_US',
    url: '/',
    title: 'NichePop - AI Marketing Agent: Find Customers, Track Mentions, Research Competitors',
    description: 'An AI marketing agent that finds people looking for a product like yours, tracks what people say about you, researches competitors and tells you what to do next, from X, Reddit, LinkedIn, Hacker News and search data. Ask it anything, or set a monitor that delivers to email and Feishu.',
    siteName: 'NichePop',
    images: [{
      url: '/og-image.png',
      width: 1200,
      height: 630,
      alt: 'NichePop - AI Marketing Agent: Find Customers, Track Mentions, Research Competitors',
    }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'NichePop - AI Marketing Agent: Find Customers, Track Mentions, Research Competitors',
    description: 'An AI marketing agent that finds people looking for a product like yours, tracks what people say about you, researches competitors and tells you what to do next, from X, Reddit, LinkedIn, Hacker News and search data. Ask it anything, or set a monitor that delivers to email and Feishu.',
    images: ['/twitter-image.png'],
    creator: '@nichepop',
  },
  // Bump ICON_VERSION whenever the logo changes: browsers cache favicons by URL and
  // otherwise keep showing the old one.
  icons: {
    icon: [
      { url: `/favicon.ico?v=${ICON_VERSION}`, sizes: "32x32" },
      { url: `/icon.svg?v=${ICON_VERSION}`, type: "image/svg+xml" },
    ],
    apple: `/apple-icon.png?v=${ICON_VERSION}`,
  },
  manifest: '/manifest.json',
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    // suppressHydrationWarning: the shared-report script below may mark <html> before React hydrates it.
    <html lang="en" className={`${jakarta.variable} ${jetbrainsMono.variable}`} suppressHydrationWarning>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=5, viewport-fit=cover" />
        {/* Signed-in readers of /r/:id wait for the full report instead of seeing the trimmed one first (lib/share-gate.ts). */}
        <script dangerouslySetInnerHTML={{ __html: sharePendingScript }} />
      </head>
      <body className="font-sans antialiased">
        <AccountProvider>
          <QueryProvider>
            <GuestChatProvider>{children}</GuestChatProvider>
          </QueryProvider>
          <SessionExpiredDialog />
          <Toaster />
          <Analytics />
          <SpeedInsights />
        </AccountProvider>
      </body>
    </html>
  )
}
