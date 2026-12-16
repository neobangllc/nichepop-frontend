import { PHASE_PRODUCTION_BUILD } from 'next/constants.js'

// A production build must know the API and its own address: sign-in, payments
// and Stripe's return links use them (lib/env.ts). Demo builds run without the API.
function checkProductionEnv() {
  if (process.env.NEXT_PUBLIC_DEMO_MODE === 'true') return
  const missing = ['NEXT_PUBLIC_API_BASE_URL', 'NEXT_PUBLIC_APP_URL'].filter((name) => !process.env[name]?.trim())
  if (missing.length > 0) {
    throw new Error(`Set ${missing.join(' and ')} for a production build (e.g. https://api.nichepop.app/api/v1 and https://nichepop.app), or NEXT_PUBLIC_DEMO_MODE=true for a demo without the API.`)
  }
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Enable React Strict Mode for better development practices
  reactStrictMode: true,

  images: {
    // Enable Next.js image optimization for better performance
    unoptimized: false,
    // Add image formats for better compression
    formats: ['image/avif', 'image/webp'],
  },

  // Enable compression
  compress: true,

  // Optimize production builds
  compiler: {
    // Remove console logs in production
    removeConsole: process.env.NODE_ENV === 'production' ? {
      exclude: ['error', 'warn'],
    } : false,
  },

  // Experimental features for better performance
  experimental: {
    // Enable optimistic client cache
    optimisticClientCache: true,
    // Optimize CSS
    optimizeCss: true,
  },

  async redirects() {
    // The old Google sign-in landing; the API now sends readers to /login (auth.frontend_redirect). The query is kept.
    const redirects = [
      { source: '/auth/callback', destination: '/login', permanent: false },
      // The old keyword dashboard is hidden on the daily-report positioning (frontend#23); its code stays.
      { source: '/dashboard', destination: '/reports', permanent: false },
      { source: '/dashboard/:path*', destination: '/reports', permanent: false },
      // Trends is hidden too: the workspace is Ask AI, Reports and Monitors. The pages under app/(workspace)/trends stay.
      // There is no first-run page any more: the workspace starts from a question, so old links to /start open Ask AI.
      { source: '/start', destination: '/ask', permanent: false },
      // Reports have no settings: anything on a schedule is a monitor.
      { source: '/reports/settings', destination: '/monitors', permanent: false },
      { source: '/trends', destination: '/ask', permanent: false },
      { source: '/trends/:path*', destination: '/ask', permanent: false },
      // The keyword-era pages (new keywords, the keyword blog, use cases for bloggers and affiliates) are off the
      // AI-marketing-agent positioning: they go to the homepage. Their code stays.
      // A reader who chose Chinese lands on the Chinese home page (the cookie is np_locale, lib/i18n/index.ts).
      ...['/new-keywords', '/blog', '/blog/:path*', '/use-cases', '/use-cases/:path*'].map((source) => ({
        source,
        has: [{ type: 'cookie', key: 'np_locale', value: 'zh' }],
        destination: '/zh',
        permanent: false,
      })),
      { source: '/new-keywords', destination: '/', permanent: false },
      { source: '/zh/new-keywords', destination: '/zh', permanent: false },
      { source: '/blog', destination: '/', permanent: false },
      { source: '/blog/:path*', destination: '/', permanent: false },
      { source: '/use-cases', destination: '/', permanent: false },
      { source: '/use-cases/:path*', destination: '/', permanent: false },
    ]
    // The admin dashboard is the go-modules template deployed on its own in admin-only mode, so its pages
    // are at the root of that domain (/admin/users there is /users; docs/template.md).
    const admin = process.env.NEXT_PUBLIC_ADMIN_URL?.trim().replace(/\/+$/, '')
    if (admin) redirects.push({ source: '/admin/:path*', destination: `${admin}/:path*`, permanent: false })
    return redirects
  },

  // Headers for better caching
  async headers() {
    return [
      {
        source: '/:all*(svg|jpg|png|webp|avif)',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=31536000, immutable',
          },
        ],
      },
      {
        source: '/fonts/:path*',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=31536000, immutable',
          },
        ],
      },
    ]
  },
}

export default function config(phase) {
  if (phase === PHASE_PRODUCTION_BUILD) checkProductionEnv()
  return nextConfig
}
