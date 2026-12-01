const FALLBACK_ZONES = ['UTC', 'Asia/Shanghai', 'Asia/Tokyo', 'Asia/Singapore', 'Europe/London', 'Europe/Berlin', 'America/New_York', 'America/Los_Angeles']

/** The browser's IANA time zone; UTC when it will not say. */
export function browserZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
}

/** Every time zone the browser knows (a short list on older ones), with `current` always among them. */
export function timeZones(current: string): string[] {
  let zones: string[] = FALLBACK_ZONES
  try {
    const all = (Intl as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.('timeZone')
    if (all && all.length > 0) zones = all
  } catch {
    // Older browsers: the short list.
  }
  return zones.includes(current) ? zones : [current, ...zones]
}
