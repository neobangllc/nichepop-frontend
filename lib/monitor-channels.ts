/**
 * Which push channels a monitor can use (#57). A channel that cannot deliver is not offered: Feishu
 * until a group is connected on the channels page, email without an address on the account. Only the
 * chosen channels are ever pushed to (rule 10): one that cannot deliver is not replaced by another,
 * and the monitor says so (`channel_issues`).
 */

import type { FeishuBinding } from './api/channels'
import { feishuBroken } from './feishu-checks'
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

/** A new monitor's channels once it is known which can deliver: those that cannot are dropped; nothing takes their place (rule 10). */
export function withoutMissing(channels: MonitorChannel[], states: Record<MonitorChannel, ChannelState>): MonitorChannel[] {
  return channels.filter((c) => states[c] !== 'missing')
}

/**
 * A monitor that sends to Feishu while the backend's last health check found the connected group
 * broken (rules 1–2): the monitor says "Feishu is not connected", unless it already says Feishu cannot
 * deliver (its own `channel_issues`).
 */
export function feishuDownFor(monitor: { settings: { channels: string[] }; channel_issues: { channel: string }[] }, binding: FeishuBinding | null | undefined): boolean {
  return feishuBroken(binding) && monitor.settings.channels.includes('feishu') && !monitor.channel_issues.some((issue) => issue.channel === 'feishu')
}
