/**
 * Enter in a text box that sends (the Ask AI box, the new report box): Enter sends, Shift+Enter breaks
 * the line, and an Enter that picks a word in an input method (Chinese, Japanese…) never sends.
 * Safari reports that Enter with `isComposing` false but key code 229, so both are checked.
 */
export function sendsOnEnter(event: { key: string; shiftKey: boolean; isComposing?: boolean; keyCode?: number; nativeEvent?: { isComposing?: boolean; keyCode?: number } }): boolean {
  if (event.key !== 'Enter' || event.shiftKey) return false
  if (event.isComposing || event.nativeEvent?.isComposing) return false
  if (event.keyCode === 229 || event.nativeEvent?.keyCode === 229) return false
  return true
}

/**
 * Characters in a text as the backend counts them (Unicode code points, Go's RuneCountInString): an
 * emoji or a rare character is one, not two. The boxes never cut what is pasted (2026-12-15): over
 * their limit they say so and do not send.
 */
export const charCount = (text: string) => [...text.trim()].length
