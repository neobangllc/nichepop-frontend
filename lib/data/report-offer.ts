import type { Dictionary } from '../i18n/en'
import type { RunError } from './chat'

/** The kinds a report card offers (rule 1 of docs/frontend-api.md): a product or a market. */
export type OfferKind = 'product' | 'market'

/** The longest subject the backend takes (`checkReportRequest`). */
export const OFFER_SUBJECT_MAX = 200

/**
 * What stops 「生成报告」 before anything is sent (2026-12-11 rule 8): nothing typed, too long, or a
 * balance fresh from the backend below the price. Null: send it, and the backend checks again.
 */
export function startProblem(subject: string, price: number | null, balance: number | null): RunError | null {
  const text = subject.trim()
  if (!text) return { code: 'empty' }
  if ([...text].length > OFFER_SUBJECT_MAX) return { code: 'long' }
  if (price !== null && price > 0 && balance !== null && balance < price) return { code: 'INSUFFICIENT_CREDITS', need: price, balance }
  return null
}

/**
 * Why the card did not start its report, in the reader's words (2026-12-11 rule 8). `held`: points of
 * the balance held for other runs (lib/data/run-error.ts heldPoints).
 */
export function offerProblem(dict: Dictionary, error: RunError, kind: OfferKind, held = 0): string {
  const t = dict.ask.reportOffer
  const create = dict.dailyReports.create.errors
  switch (error.code) {
    case 'empty':
      return t.empty[kind]
    case 'long':
      return t.long
    case 'INVALID':
      return create.INVALID[kind]
    case 'INSUFFICIENT_CREDITS':
      // A run that waited its turn and found the points spent elsewhere has no numbers.
      if (error.need === undefined) return dict.ask.creditsRanOut
      return create.INSUFFICIENT_CREDITS(error.need, error.balance ?? 0, held)
    case 'REPORT_SUBJECT_GENERATING':
      return create.REPORT_SUBJECT_GENERATING
    case 'canceled':
      return dict.ask.stopped
    default: {
      const copy = dict.ask.errors[error.code] ?? dict.ask.errors.generic
      return typeof copy === 'string' ? copy : (dict.ask.errors.generic as string)
    }
  }
}
