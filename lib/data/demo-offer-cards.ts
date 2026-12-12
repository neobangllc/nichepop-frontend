/**
 * Demo builds only: the monitor cards built from Ask AI in this visit (by their saved message id), so the
 * demo analyst knows a card is done and a new description in the monitor mode brings a new card
 * instead of changing that one (docs/frontend-api.md "报告 / 监控模式", 2026-12-12).
 */
const built = new Set<string>()

export const markDemoCardBuilt = (offerMessageId: string) => void built.add(offerMessageId)
export const isDemoCardBuilt = (offerMessageId: string) => built.has(offerMessageId)
