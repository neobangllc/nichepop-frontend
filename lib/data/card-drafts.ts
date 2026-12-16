/**
 * Saving what the reader changes on a card in the chat (task #52, owner 2026-12-16: a card shows what
 * was changed on it, after switching chats, a reload, or on another device). Changes in a row are
 * saved once, a moment after the last (`wait`); one waiting is sent at once when the reader leaves
 * (`flush`). Each card (`key`, its message) has its own; a newer change replaces one still waiting.
 */
export interface DraftSaver {
  /** Saves with `send` a moment from now, in place of one still waiting for the same card. */
  queue(key: string, send: (leaving: boolean) => Promise<unknown>): void
  /**
   * Sends what is waiting now, for one card or for all; settles once those are saved or failed.
   * `leaving`: the page is going, the sends are told so (to be kept alive).
   */
  flush(key?: string, leaving?: boolean): Promise<void>
  /** Sends the last save of a card again (after it failed). */
  retry(key: string): void
}

export function createDraftSaver({ wait, onSaved, onFailed }: { wait: number; onSaved: (key: string) => void; onFailed: (key: string, error: unknown) => void }): DraftSaver {
  const waiting = new Map<string, { timer: ReturnType<typeof setTimeout>; send: (leaving: boolean) => Promise<unknown> }>()
  const last = new Map<string, (leaving: boolean) => Promise<unknown>>()
  // A save sent while an older one for the same card is on its way: only the latest one's answer counts.
  const sent = new Map<string, number>()
  const run = (key: string, send: (leaving: boolean) => Promise<unknown>, leaving = false): Promise<void> => {
    const n = (sent.get(key) ?? 0) + 1
    sent.set(key, n)
    last.set(key, send)
    return send(leaving).then(
      () => void (sent.get(key) === n && onSaved(key)),
      (error) => void (sent.get(key) === n && onFailed(key, error)),
    )
  }
  const flush = (key?: string, leaving = false): Promise<void> => {
    const runs: Promise<void>[] = []
    for (const [k, item] of [...waiting]) {
      if (key !== undefined && k !== key) continue
      clearTimeout(item.timer)
      waiting.delete(k)
      runs.push(run(k, item.send, leaving))
    }
    return Promise.all(runs).then(() => undefined)
  }
  return {
    queue(key, send) {
      const before = waiting.get(key)
      if (before) clearTimeout(before.timer)
      waiting.set(key, { send, timer: setTimeout(() => void flush(key), wait) })
    },
    flush,
    retry(key) {
      if (waiting.has(key)) return void flush(key)
      const send = last.get(key)
      if (send) void run(key, send)
    },
  }
}
