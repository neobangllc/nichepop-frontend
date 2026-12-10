/**
 * Who asked for a conversation, a question or a report when it did not come from the web (backend
 * docs/feishu.md, rule 4): `requested_by = { channel: 'feishu', name }`. Everyone in the bound group can
 * ask, on the owner's points; the page says who: 「飞书 · 张三」, or just 「飞书」 when Feishu gave no name.
 * Asked on the web: absent or null, and nothing is shown.
 */

export interface RequestedBy {
  channel: string
  name?: string
}

/** `requested_by` as the backend sent it, or undefined (web, or something the page cannot read). */
export function readRequestedBy(value: unknown): RequestedBy | undefined {
  if (!value || typeof value !== 'object') return undefined
  const raw = value as Record<string, unknown>
  if (typeof raw.channel !== 'string' || !raw.channel || raw.channel === 'web') return undefined
  const name = typeof raw.name === 'string' ? raw.name.trim() : ''
  return name ? { channel: raw.channel, name } : { channel: raw.channel }
}

/** 「飞书 · 张三」 / 「Feishu · Zhang San」; the channel alone without a name; null when asked on the web. */
export function requestedByLabel(requestedBy: RequestedBy | null | undefined, channelNames: Record<string, string>): string | null {
  if (!requestedBy) return null
  const channel = channelNames[requestedBy.channel] ?? requestedBy.channel
  return requestedBy.name ? `${channel} · ${requestedBy.name}` : channel
}
