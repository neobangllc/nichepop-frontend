'use client'

import { getCanonicalOrigin, getSiteUrl } from "@/lib/seo/site-url"

function resolveSiteOrigin() {
  if (typeof window !== "undefined") {
    return getCanonicalOrigin(window.location.origin)
  }

  return getSiteUrl()
}

function resolvePageUrl() {
  if (typeof window === "undefined") {
    return getSiteUrl()
  }

  try {
    const currentUrl = new URL(window.location.href)
    const canonicalOrigin = getCanonicalOrigin(currentUrl.origin)
    return `${canonicalOrigin}${currentUrl.pathname}${currentUrl.search}${currentUrl.hash}`
  } catch {
    return getSiteUrl()
  }
}

export function OrganizationSchema() {
  const siteOrigin = resolveSiteOrigin()

  const schema = {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: 'NichePop',
    description: 'A daily report on overseas mentions, competitors and trends for teams selling abroad, delivered to Feishu and email.',
    url: siteOrigin,
    logo: `${siteOrigin}/icon.svg`,
    sameAs: [
      // Add your social media URLs here
      // 'https://twitter.com/nichepop',
      // 'https://linkedin.com/company/nichepop',
    ],
  }

  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(schema) }}
    />
  )
}

export function WebApplicationSchema() {
  const siteOrigin = resolveSiteOrigin()

  const schema = {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: 'NichePop',
    description: 'A daily report on what people say about your product, what competitors are doing and which trends to ride, from X, Reddit, LinkedIn, Hacker News and the app stores.',
    applicationCategory: 'BusinessApplication',
    operatingSystem: 'Any',
    url: siteOrigin,
    featureList: [
      'Daily report delivered to Feishu and email',
      'Mentions of your product, with summaries',
      'Competitor launches, pricing changes and app store reviews',
      'New products in your category',
      'Trending topics worth riding',
      'High-intent posts with suggested replies',
    ],
  }

  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(schema) }}
    />
  )
}

export function BreadcrumbSchema({ items }: { items: Array<{ name: string; url: string }> }) {
  const siteOrigin = resolveSiteOrigin()

  const schema = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      item: `${siteOrigin}${item.url}`,
    })),
  }

  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(schema) }}
    />
  )
}

export function FAQSchema({ faqs }: { faqs: Array<{ question: string; answer: string }> }) {
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faqs.map((faq) => ({
      '@type': 'Question',
      name: faq.question,
      acceptedAnswer: {
        '@type': 'Answer',
        text: faq.answer,
      },
    })),
  }

  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(schema) }}
    />
  )
}

export function ProductSchema({
  name,
  description,
  price,
  priceCurrency,
}: {
  name: string
  description: string
  price: string
  priceCurrency: string
}) {
  const pageUrl = resolvePageUrl()

  const schema = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name,
    description,
    offers: {
      '@type': 'Offer',
      price,
      priceCurrency,
      availability: 'https://schema.org/InStock',
      url: pageUrl,
    },
    aggregateRating: {
      '@type': 'AggregateRating',
      ratingValue: '4.8',
      reviewCount: '127',
    },
  }

  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(schema) }}
    />
  )
}
