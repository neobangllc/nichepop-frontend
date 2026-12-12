import type { ChatMessage } from './chat'

/**
 * The modes of the Ask AI box (owner, 2026-12-12, second version; docs/frontend-api.md "报告 / 监控模式").
 * Under the box there are two buttons, 「报告」 and 「监控」: one click turns one on, another click turns it
 * off, and with neither on the box is plain Ask AI. A mode is a hard one: what is sent in it is a
 * description, never a question to answer.
 * - Report: the backend starts the report at once (the report's card shows in the chat and the button
 *   goes off by itself: `mode_done` on run.completed), or asks once who to analyse (the button stays on).
 * - Monitor: a monitor card prefilled from the description; while it is not built, what is said next
 *   changes that same card. 「建监控」 builds it and the button goes off.
 * The mode is sent with each message (`mode` of POST …/messages) and kept on it: a message sent in the
 * report or monitor mode carries a small tag in the history.
 */

export type AskMode = 'ask' | 'report' | 'monitor'

/** The buttons under the box, in order. Neither on is `ask`. */
export const BOX_MODES = ['report', 'monitor'] as const satisfies readonly AskMode[]

/** A message's mode as the backend sends it (`mode` on the message, or in its payload); anything else is `ask`. */
export function readMode(value: unknown): AskMode {
  return value === 'report' || value === 'monitor' ? value : 'ask'
}

/** One click on a mode button: on when it was off, off (back to Ask AI) when it was on. */
export const toggleMode = (current: AskMode, clicked: Exclude<AskMode, 'ask'>): AskMode => (current === clicked ? 'ask' : clicked)

/**
 * The box's mode when a conversation is opened (a reload keeps it): the mode of its latest message,
 * unless that mode is over already. A report is over once a report card came after that message (it
 * started); a monitor once the latest monitor card after it was built. Otherwise the reader was in the
 * middle of it (the analyst asked who to analyse, or the card is waiting) and the button stays on.
 */
export function modeOnOpen(messages: readonly ChatMessage[]): AskMode {
  let at = -1
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'user') {
      at = i
      break
    }
  }
  if (at < 0) return 'ask'
  const latest = messages[at]
  const mode = latest.role === 'user' && 'mode' in latest && latest.mode ? latest.mode : 'ask'
  const after = messages.slice(at + 1)
  if (mode === 'report' && after.some((m) => m.role === 'report')) return 'ask'
  // A turn that ended the mode with words only (`mode_done` saved on its reply: the same report is
  // still being written above): over too, as it was live.
  if (mode === 'report' && after.some((m) => m.role === 'ai' && m.type === 'text' && m.modeDone)) return 'ask'
  if (mode === 'monitor') {
    // The analyst asked what to watch: no card came of the message, only words; still in the mode.
    const asked = after.some((m) => m.role === 'ai' && m.type === 'text' && m.text.trim() !== '')
    if (asked && !after.some((m) => m.role === 'ai' && m.type === 'monitor_offer')) return mode
    // Otherwise the card it made or changed (changed in place, it may sit above the message): built, the mode is over.
    const card = [...messages].reverse().find((m) => m.role === 'ai' && m.type === 'monitor_offer')
    if (card && card.role === 'ai' && card.type === 'monitor_offer' && card.monitor && !card.monitor.deleted) return 'ask'
  }
  return mode
}

/**
 * The box's mode once an opened conversation's messages are here. A button the reader clicked in that
 * conversation while they were on their way (`pickedHere`) stands: the messages never overwrite it, or
 * what the reader sends next would go in a mode they did not pick (an Ask AI reply, charged). Otherwise
 * the mode the messages left it in (modeOnOpen).
 */
export function modeOnLoad(messages: readonly ChatMessage[], current: AskMode, pickedHere: boolean): AskMode {
  return pickedHere ? current : modeOnOpen(messages)
}

/**
 * The choices the analyst offers under a follow-up question: each a short text sent as is. Blank and
 * repeated ones are dropped; none at all is an empty list.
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
