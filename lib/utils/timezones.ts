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

/** A zone's canonical name ("Asia/Calcutta" → "Asia/Kolkata" where the browser knows it); the name itself otherwise. */
function canonicalZone(zone: string): string {
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: zone }).resolvedOptions().timeZone || zone
  } catch {
    return zone
  }
}

/**
 * The monitor's zone when it is not the browser's, else null. A monitor made from a Feishu card uses the
 * account's zone, which can differ from this browser's; its "08:30" then needs to say whose 08:30 it is.
 */
export function foreignZone(zone: string | null | undefined, here: string = browserZone()): string | null {
  if (!zone) return null
  if (zone === here || canonicalZone(zone) === canonicalZone(here)) return null
  return zone
}
