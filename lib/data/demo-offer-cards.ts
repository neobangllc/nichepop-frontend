import type { MonitorOffer } from '../api/agent'

/**
 * Demo builds only: per conversation, the latest monitor card the monitor mode made (its saved message
 * id and values), and the cards built in this visit. A sentence in Ask AI changes that card while it
 * is a draft (2026-12-14 rule 13, docs/frontend-api.md "报告 / 监控模式").
 */
const latest = new Map<string, { messageId: string; offer: MonitorOffer }>()
const built = new Set<string>()

export const rememberDemoCard = (conversationId: string, messageId: string, offer: MonitorOffer) => void latest.set(conversationId, { messageId, offer })
export const markDemoCardBuilt = (offerMessageId: string) => void built.add(offerMessageId)
/** The conversation's latest card, while it is still a draft. */
export function demoDraftCard(conversationId: string): { messageId: string; offer: MonitorOffer } | undefined {
  const card = latest.get(conversationId)
  return card && !built.has(card.messageId) ? card : undefined
}
