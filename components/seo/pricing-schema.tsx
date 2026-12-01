'use client'

import { PLANS } from '@/lib/plans'

export function PricingSchema() {
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: 'NichePop',
    description: 'A daily report on what people overseas say about your product, what your competitors are doing and which trends to ride.',
    brand: {
      '@type': 'Brand',
      name: 'NichePop',
    },
    // Built from lib/plans.ts so the prices here always match the page.
    offers: PLANS.flatMap((plan) => [
      { name: `${plan.name} Monthly`, price: String(plan.monthlyPrice), billingDuration: 'P1M', description: `${plan.monthlyPoints} points and up to ${plan.monitors} monitors a month. 3-day free trial.` },
      { name: `${plan.name} Yearly`, price: String(plan.yearlyMonthlyPrice * 12), billingDuration: 'P1Y', description: `${plan.name} billed yearly - save 20%. 3-day free trial.` },
    ]).map((offer) => ({
      '@type': 'Offer',
      priceCurrency: 'USD',
      availability: 'https://schema.org/InStock',
      ...offer,
    })),
  }

  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(schema) }}
    />
  )
}
