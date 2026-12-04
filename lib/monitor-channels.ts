/**
 * Which push channels a monitor can use (#57). A channel that cannot deliver is not offered: Feishu
 * until a group is connected on the channels page, email without an address on the account. The
 * backend saves any channel and, for Feishu without a group, sends by email instead, so this is
 * where the reader learns it.
 */

import type { FeishuBinding } from './api/channels'
import type { MonitorChannel } from './api/report-monitors'

/** `ready`: it can deliver. `missing`: it cannot yet. `checking`: not known yet. `unknown`: could not be checked, so it is not held back. */
export type ChannelState = 'ready' | 'missing' | 'checking' | 'unknown'

export function channelStates({
  binding,
  bindingError = null,
  email,
}: {
  /** The Feishu binding; undefined while it loads. */
  binding: FeishuBinding | null | undefined
  bindingError?: unknown
  /** The account's address; undefined while the account loads. */
  email: string | null | undefined
}): Record<MonitorChannel, ChannelState> {
  const feishu: ChannelState = bindingError ? 'unknown' : binding === undefined ? 'checking' : binding?.bound && binding.state === 'active' && binding.chat_id ? 'ready' : 'missing'
  const mail: ChannelState = email === undefined ? 'checking' : email && email.trim() ? 'ready' : 'missing'
  return { email: mail, feishu }
}

/** Whether the reader may turn the channel on. One already on can always be turned off. */
export function canChoose(state: ChannelState): boolean {
  return state === 'ready' || state === 'unknown'
}

/** The chosen channels that cannot deliver. */
export function missingChosen(channels: MonitorChannel[], states: Record<MonitorChannel, ChannelState>): MonitorChannel[] {
  return channels.filter((c) => states[c] === 'missing')
}

/** A new monitor's channels once it is known which can deliver: those that cannot are dropped, and email stands in when none is left. */
export function withoutMissing(channels: MonitorChannel[], states: Record<MonitorChannel, ChannelState>): MonitorChannel[] {
  const usable = channels.filter((c) => states[c] !== 'missing')
  // The reader asked for a push (Feishu only, say): with nothing left, email takes its place when it can deliver.
  if (channels.length > 0 && usable.length === 0 && states.email === 'ready') return ['email']
  return usable
}
