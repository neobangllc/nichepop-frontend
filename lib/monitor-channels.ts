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

export function channelStates(input: {
  /** The Feishu binding; undefined while it loads. */
  binding: FeishuBinding | null | undefined
  bindingError?: unknown
  /** The account's address; undefined while the account loads. */
  email: string | null | undefined
  /**
   * Whether monitor emails are subscribed (GET /push/settings, E9); undefined while it loads. Left out
   * (older callers), only the address counts.
   */
  subscribed?: boolean | undefined
  subscriptionError?: unknown
}): Record<MonitorChannel, ChannelState> {
  const { binding, bindingError = null, email, subscribed, subscriptionError = null } = input
  const feishu: ChannelState = bindingError ? 'unknown' : binding === undefined ? 'checking' : binding?.bound && binding.state === 'active' && binding.chat_id ? 'ready' : 'missing'
  return { email: emailState(email, subscribed, subscriptionError, 'subscribed' in input), feishu }
}

function emailState(email: string | null | undefined, subscribed: boolean | undefined, error: unknown, asked: boolean): ChannelState {
  if (email === undefined) return 'checking'
  if (!email || !email.trim()) return 'missing'
  if (!asked || subscribed === true) return 'ready'
  if (subscribed === false) return 'missing'
  // Not read yet; one that could not be read does not hold the reader back.
  return error ? 'unknown' : 'checking'
}

/**
 * Why a channel cannot deliver, as the backend names it on a monitor (`channel_issues`): Feishu is not
 * connected; email has no address, or monitor emails are not subscribed (E9).
 */
export type ChannelReason = 'NOT_CONNECTED' | 'NO_ADDRESS' | 'UNSUBSCRIBED'

export function missingReason(channel: MonitorChannel, email: string | null | undefined): ChannelReason {
  if (channel === 'feishu') return 'NOT_CONNECTED'
  return email && email.trim() ? 'UNSUBSCRIBED' : 'NO_ADDRESS'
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

/**
 * How a monitor's channels read (batch 12-18, rules 2–3): `unset` when neither channel can deliver for
 * the account (email not subscribed or no address, and Feishu not connected): one sentence with the way
 * to the channels page, whatever is chosen; `none` when nothing is chosen (「暂无推送渠道」); otherwise
 * `list`: each chosen channel, one that cannot deliver with its state and the way to fix it. A state
 * still loading or that could not be read is never taken for "cannot deliver".
 */
export type ChannelsLine = 'unset' | 'none' | 'list'

export function channelsLine(channels: readonly string[], states: Record<MonitorChannel, ChannelState>, feishuDown = false): ChannelsLine {
  // A connected group the health check found broken cannot deliver either (feishuBroken).
  if (states.email === 'missing' && (states.feishu === 'missing' || feishuDown)) return 'unset'
  return channels.length === 0 ? 'none' : 'list'
}
