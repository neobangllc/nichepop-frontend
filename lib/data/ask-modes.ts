/**
 * The three modes of the Ask AI box (owner, 2026-12-11; docs/frontend-api.md "问 AI 三个模式"). Every
 * mode answers questions as Ask AI does and costs the same; the report and monitor modes also put a
 * card to confirm under every answer (a report on the subject, a monitor prefilled from the sentence).
 * The box never switches mode by itself: it stays on the one the reader picked, and a new chat starts on
 * `ask`. The mode is sent with each question (`mode` of POST …/messages) and kept on it: a question
 * asked in the report or monitor mode carries a small tag in the history.
 */

export type AskMode = 'ask' | 'report' | 'monitor'

export const ASK_MODES: readonly AskMode[] = ['ask', 'report', 'monitor']

/** A question's mode as the backend sends it (`mode` on the message, or in its payload); anything else is `ask`. */
export function readMode(value: unknown): AskMode {
  return value === 'report' || value === 'monitor' ? value : 'ask'
}

/**
 * The choices the analyst offers under a follow-up question ("整个赛道 / Notion AI / Mem"): each a short
 * text sent as is. Blank and repeated ones are dropped; none at all is an empty list.
 */
export function readQuickReplies(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    const text = item.trim()
    if (!text || seen.has(text)) continue
    seen.add(text)
    out.push(text)
  }
  return out.slice(0, 8)
}
