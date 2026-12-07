/**
 * A market report's trend line (backend #189/#200): one point a day, oldest first, `null` for a day
 * Google Trends returned nothing. A missing day is a gap in the line, never a 0 and never bridged.
 */

/** Fewer days with a figure than this: the line would say nothing true, so a sentence stands instead. */
export const MIN_TREND_POINTS = 3

export type TrendView =
  | { kind: 'none' }
  /** Every day missing, or too few days with a figure to draw. */
  | { kind: 'sparse'; known: number; total: number }
  | { kind: 'line'; known: number; total: number; gaps: boolean; segments: string[][] }

/**
 * What the chart shows: nothing for no data at all, a sentence for too few days, or the line split
 * at each missing day into runs of SVG points (x 0–100, y 2–38 in a 100×40 box). A run of one day is
 * drawn as a dot.
 */
export function trendView(data: readonly (number | null | undefined)[] | null | undefined): TrendView {
  const days = Array.isArray(data) ? data.map((v) => (typeof v === 'number' && Number.isFinite(v) ? v : null)) : []
  if (days.length === 0) return { kind: 'none' }
  const known = days.filter((v): v is number => v !== null)
  if (known.length < MIN_TREND_POINTS) return { kind: 'sparse', known: known.length, total: days.length }
  const max = Math.max(...known)
  const min = Math.min(...known)
  const x = (i: number) => (days.length === 1 ? 50 : (i / (days.length - 1)) * 100)
  const y = (v: number) => 38 - ((v - min) / Math.max(1, max - min)) * 34
  const segments: string[][] = []
  let run: string[] = []
  days.forEach((v, i) => {
    if (v === null) {
      if (run.length) segments.push(run)
      run = []
      return
    }
    run.push(`${round(x(i))},${round(y(v))}`)
  })
  if (run.length) segments.push(run)
  return { kind: 'line', known: known.length, total: days.length, gaps: known.length < days.length, segments }
}

const round = (n: number) => Math.round(n * 100) / 100

/** The search word the line is for (`trendKeyword`), trimmed; absent on reports made before it. */
export const trendKeywordOf = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null)
