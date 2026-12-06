import { MetadataRoute } from 'next'
import { getSiteUrl } from '@/lib/seo/site-url'
import { LOCALES, localizedHref } from '@/lib/i18n'

export default function sitemap(): MetadataRoute.Sitemap {
  const baseUrl = getSiteUrl()
  const currentDate = new Date()

  // Pages that exist in English and Chinese, each listed once per language with hreflang alternates.
  // The keyword-era pages (/new-keywords, /blog, /use-cases, /dashboard) redirect home or to the workspace (next.config.mjs).
  const localizedPages = [
    { path: '/', changeFrequency: 'daily', priority: 1 },
    { path: '/pricing', changeFrequency: 'weekly', priority: 0.9 },
  ] as const
  const localized: MetadataRoute.Sitemap = localizedPages.flatMap((page) =>
    LOCALES.map((locale) => ({
      url: `${baseUrl}${localizedHref(page.path, locale) === '/' ? '' : localizedHref(page.path, locale)}`,
      lastModified: currentDate,
      changeFrequency: page.changeFrequency,
      priority: locale === 'en' ? page.priority : page.priority - 0.1,
      alternates: {
        languages: {
          en: `${baseUrl}${page.path === '/' ? '' : page.path}`,
          'zh-CN': `${baseUrl}${localizedHref(page.path, 'zh')}`,
        },
      },
    })),
  )

  return [
    ...localized,
    // Legal pages
    {
      url: `${baseUrl}/privacy`,
      lastModified: currentDate,
      changeFrequency: 'monthly',
      priority: 0.3,
    },
    {
      url: `${baseUrl}/terms`,
      lastModified: currentDate,
      changeFrequency: 'monthly',
      priority: 0.3,
    },
  ]
}
