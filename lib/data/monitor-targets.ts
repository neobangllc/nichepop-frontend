import { MONITOR_LIMITS, type MonitorTarget } from '../api/report-monitors'

// What a monitor watches, as a tag (task #46 B, owner 2026-12-15): the name and its website in one tag,
// 「nichepop · nichepop.app」, or the name alone when it has none. No field of its own for the website: to
// change it, the tag is removed and typed again, a name or a website (a website brings itself).

/** Between the name and the website in a tag. */
const JOIN = ' · '

/** A website as typed or given: a host with a dot and letters after it, a scheme and a path allowed. */
const SITE = /^(?:https?:\/\/)?((?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63})(?::\d+)?(?:[/?#]\S*)?$/i

/**
 * Endings that name a file type or a framework rather than a website (「Next.js」, 「Vue.js」, 「Node.js」):
 * read as a website only when written as one (`https://`, `www.` or a path).
 */
const NOT_SITE_ENDINGS = new Set(['js', 'ts', 'jsx', 'tsx', 'mjs', 'py', 'rb', 'rs', 'md', 'json', 'css', 'html', 'txt', 'pdf', 'png', 'jpg', 'exe'])

/**
 * The host of a website (`https://www.Nichepop.app/pricing` → `nichepop.app`), or '' when it is not one.
 * `typed`: what the reader typed in the tag box, where 「Next.js」 is a name; a site the backend gives is taken as one.
 */
export function siteOf(text: string, typed = false): string {
  const value = text.trim()
  const match = SITE.exec(value)
  if (!match) return ''
  const host = match[1].toLowerCase()
  const written = /^https?:\/\//i.test(value) || host.startsWith('www.') || value.length > match[1].length
  if (typed && !written && NOT_SITE_ENDINGS.has(host.slice(host.lastIndexOf('.') + 1))) return ''
  return host.replace(/^www\./, '')
}

/** The tag of a target: `name · domain`, or the name alone. */
export function targetLabel(target: MonitorTarget): string {
  return target.domain ? `${target.name}${JOIN}${target.domain}` : target.name
}

/**
 * A target from what was typed in the tag box, or from a tag: a website becomes its name (the host's
 * first part, `nichepop.app` → `nichepop`) with the website; `name · website` keeps both; anything else is
 * a name alone. The name is cut to the form's limit.
 */
export function targetFromInput(raw: string): MonitorTarget | null {
  const text = raw.trim()
  if (!text) return null
  const at = text.lastIndexOf(JOIN.trim())
  if (at > 0) {
    const name = text.slice(0, at).trim()
    const domain = siteOf(text.slice(at + 1), true)
    if (name && domain) return { name: name.slice(0, MONITOR_LIMITS.target), domain }
  }
  const domain = siteOf(text, true)
  if (domain) return { name: domain.split('.')[0].slice(0, MONITOR_LIMITS.target), domain }
  return { name: text.slice(0, MONITOR_LIMITS.target) }
}

/** The targets after the tag box changed: kept tags keep their target, new ones are read from what was typed. */
export function targetsFromLabels(labels: readonly string[], current: readonly MonitorTarget[]): MonitorTarget[] {
  const out: MonitorTarget[] = []
  for (const label of labels) {
    const target = current.find((t) => targetLabel(t) === label) ?? targetFromInput(label)
    if (target) out.push(target)
  }
  return out
}
