import type { RunEvent } from '../api/agent'

/** What a reading needs: where to start (the last event already shown) and how to stop. */
export interface FollowStart {
  signal: AbortSignal
  onEvent: (event: RunEvent) => void
  /** The last event of this run already shown: a reading picked up again starts after it. */
  after?: string
}

export interface FollowHandlers {
  onEvent: (event: RunEvent) => void
  /** The reading failed (a refusal, a lost stream). Not called when it was closed on purpose. */
  onError: (error: unknown) => void
  /** The reading reached its end (not closed on purpose); `last` is the type of the last event. */
  onEnd: (last: string) => void
}

/** Whether a followed run is a chat reply (stopped when its chat is deleted) or a report (continues on its own). */
export type RunKind = 'reply' | 'report'

interface Reading {
  conversationId: string
  kind: RunKind
  controller: AbortController
}

/**
 * The runs being read, for the whole workspace (components/workspace/chat-store.tsx), not one page:
 * each message's run is read by one stream at most, however often the reader leaves the
 * conversation and comes back. Leaving closes the streams of that conversation; coming back picks
 * each run up after the last event already shown, so nothing is applied twice.
 */
/** How long a tab stays in the background before it gives its run streams back (chat-store). */
export const HIDDEN_RELEASE_MS = 15_000

export class RunFollowers {
  private readings = new Map<string, Reading>()
  private lastEvent = new Map<string, string>()

  isFollowing(messageId: string): boolean {
    return this.readings.has(messageId)
  }

  /** The last event shown for a message whose reading was closed, if any. */
  lastEventId(messageId: string): string | undefined {
    return this.lastEvent.get(messageId)
  }

  /** Reads a message's run unless it is already being read. Resolves when the reading ends or is closed. */
  async follow(conversationId: string, messageId: string, start: (options: FollowStart) => Promise<void>, handlers: FollowHandlers, kind: RunKind = 'reply'): Promise<void> {
    if (this.readings.has(messageId)) return
    const controller = new AbortController()
    this.readings.set(messageId, { conversationId, kind, controller })
    let last = ''
    try {
      await start({
        signal: controller.signal,
        after: this.lastEvent.get(messageId),
        onEvent: (event) => {
          // A late event of a closed reading would be shown again when the run is picked up.
          if (controller.signal.aborted) return
          if (event.id) this.lastEvent.set(messageId, event.id)
          last = event.type
          handlers.onEvent(event)
        },
      })
    } catch (error) {
      if (!controller.signal.aborted) handlers.onError(error)
    } finally {
      if (this.readings.get(messageId)?.controller === controller) this.readings.delete(messageId)
      if (!controller.signal.aborted) {
        this.lastEvent.delete(messageId)
        handlers.onEnd(last)
      }
    }
  }

  /**
   * Closes the readings of a conversation the reader left. One with no event yet is left open:
   * without the run's id it could not be picked up again.
   */
  close(conversationId: string): void {
    for (const [messageId, reading] of this.readings) {
      if (reading.conversationId !== conversationId || !this.lastEvent.has(messageId)) continue
      reading.controller.abort()
      this.readings.delete(messageId)
    }
  }

  /**
   * Closes readings of a deleted conversation, the ones with no event yet too, and forgets where
   * they were: nothing of it is picked up again, and no late error or end of those runs is reported.
   * Deleting a conversation closes every kind (its replies are stopped; its reports go on, read on the
   * Reports page). `kind` closes only readings of that kind (reloading a conversation: its reports). True when at least one reading was closed.
   */
  drop(conversationId: string, kind?: RunKind): boolean {
    let dropped = false
    for (const [messageId, reading] of this.readings) {
      if (reading.conversationId !== conversationId) continue
      if (kind && reading.kind !== kind) continue
      reading.controller.abort()
      this.readings.delete(messageId)
      this.lastEvent.delete(messageId)
      dropped = true
    }
    return dropped
  }

  /**
   * Closes every reading that has shown an event (a tab left in the background), keeping where each
   * was so it continues from there. One with no event yet is left open, as in close().
   */
  closeShown(): void {
    for (const [messageId, reading] of this.readings) {
      if (!this.lastEvent.has(messageId)) continue
      reading.controller.abort()
      this.readings.delete(messageId)
    }
  }

  /** Closes one message's reading and forgets where it was (its card is gone); nothing more of it is reported. */
  stop(messageId: string): void {
    this.readings.get(messageId)?.controller.abort()
    this.readings.delete(messageId)
    this.lastEvent.delete(messageId)
  }

  /** Closes every reading and forgets where they were (signing out, another account). */
  closeAll(): void {
    for (const reading of this.readings.values()) reading.controller.abort()
    this.readings.clear()
    this.lastEvent.clear()
  }
}
