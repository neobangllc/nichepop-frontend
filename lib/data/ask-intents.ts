/**
 * Ask AI intents (backend #46). Every message is answered first; when it was about a product or a
 * market, the backend's model then suggests a report under the answer (the `report.offer` event),
 * and a message that asks for a report gets the suggestion alone.
 * A request for something on a schedule ("每天早上 9 点提醒我…", "remind me every Monday…")
 * is recognised here, before anything is sent: the page offers a scheduled monitor and, once
 * the reader agrees, opens the Monitors form prefilled through the URL below.
 *
 * URL contract of /monitors/new (backend #152), every parameter optional:
 *
 *   from      `ask` when the link comes from Ask AI
 *   prompt    what the monitor runs each time: the request without its schedule and channels
 *   schedule  `daily` | `weekly` | `hourly`
 *   hour      0–23, with `minute` 0–59, for daily and weekly
 *   weekdays  for weekly: comma-separated 0–6, 0 = Sunday (as `weekday` in backend docs/daily-reports.md)
 *   every     for hourly: run every N hours, 1–23
 *   channels  comma-separated `feishu`, `email`
 *
 * A parameter left out was not in the request: the form keeps its own default. The time is in
 * the reader's time zone, which the form already knows.
 */

export type ScheduleKind = 'daily' | 'weekly' | 'hourly'
export type MonitorChannel = 'feishu' | 'email'

export interface MonitorPrefill {
  prompt: string
  schedule?: ScheduleKind
  hour?: number
  minute?: number
  /** Weekly only. 0 = Sunday. */
  weekdays?: number[]
  /** Hourly only. */
  every?: number
  channels: MonitorChannel[]
}

const ZH_DIGITS: Record<string, number> = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }

/** 1–24 in digits or Chinese numerals (九, 十, 十二, 二十三). */
function toNumber(text: string): number | undefined {
  if (/^\d+$/.test(text)) return Number(text)
  const m = /^([一二两三四五六七八九])?(十)?([一二三四五六七八九])?$/.exec(text)
  if (!m || !text) return undefined
  if (!m[2]) return m[3] ? undefined : ZH_DIGITS[m[1]]
  return (m[1] ? ZH_DIGITS[m[1]] : 1) * 10 + (m[3] ? ZH_DIGITS[m[3]] : 0)
}

const ZH_WEEKDAY: Record<string, number> = { 日: 0, 天: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6 }
const EN_WEEKDAY: Record<string, number> = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 }
const WORKDAYS = [1, 2, 3, 4, 5]

const NUM = '(\\d{1,2}|[零一二两三四五六七八九十]{1,3})'

// Each recurrence: the pattern and what it sets. Order matters: the first match wins.
interface Rule {
  pattern: RegExp
  read: (m: RegExpExecArray) => Partial<MonitorPrefill> & { suggestedHour?: number }
}

const RECURRENCE: Rule[] = [
  { pattern: new RegExp(`每隔?\\s*${NUM}\\s*个?\\s*(?:小时|钟头)`), read: (m) => ({ schedule: 'hourly', every: toNumber(m[1]) }) },
  { pattern: /每(?:个)?小时|每个钟头/, read: () => ({ schedule: 'hourly', every: 1 }) },
  { pattern: /每(?:个)?工作日|工作日(?:每天)?/, read: () => ({ schedule: 'weekly', weekdays: WORKDAYS }) },
  { pattern: /(?:每|每个)(?:周|星期|礼拜)([一二三四五六日天])/, read: (m) => ({ schedule: 'weekly', weekdays: [ZH_WEEKDAY[m[1]]] }) },
  { pattern: /每(?:个)?(?:周|星期|礼拜)|每周/, read: () => ({ schedule: 'weekly' }) },
  { pattern: /每天早上|每天早晨|每早|每天上午/, read: () => ({ schedule: 'daily', suggestedHour: 9 }) },
  { pattern: /每天晚上|每晚/, read: () => ({ schedule: 'daily', suggestedHour: 20 }) },
  { pattern: /每天|每日|天天/, read: () => ({ schedule: 'daily' }) },
  { pattern: /\bevery\s+(\d{1,2})\s+hours?\b/i, read: (m) => ({ schedule: 'hourly', every: Number(m[1]) }) },
  { pattern: /\b(?:every\s+hour|hourly)\b/i, read: () => ({ schedule: 'hourly', every: 1 }) },
  { pattern: /\b(?:every\s+)?(?:weekday|workday)s?\b/i, read: () => ({ schedule: 'weekly', weekdays: WORKDAYS }) },
  { pattern: /\b(?:every|each|on)\s+(sun|mon|tue|wed|thu|fri|sat)[a-z]*\b/i, read: (m) => ({ schedule: 'weekly', weekdays: [EN_WEEKDAY[m[1].toLowerCase()]] }) },
  { pattern: /\b(?:every|each)\s+week\b|\bweekly\b/i, read: () => ({ schedule: 'weekly' }) },
  { pattern: /\b(?:every|each)\s+morning\b/i, read: () => ({ schedule: 'daily', suggestedHour: 9 }) },
  { pattern: /\b(?:every|each)\s+(?:evening|night)\b|\bnightly\b/i, read: () => ({ schedule: 'daily', suggestedHour: 20 }) },
  { pattern: /\b(?:every|each)\s+day\b|\bdaily\b/i, read: () => ({ schedule: 'daily' }) },
]

// Words that make a recurrence a request to be told, rather than a question about frequency
// ("每天有多少人搜…" is a question, "每天告诉我…" is a schedule). The weak ones ("check",
// "看看", "report") only count when the message is not itself a question ("What's in the daily report?").
const ZH_TELL = /提醒|告诉我|通知我?|推送|推给|推到|发给?我|发到|发一份|给我(?:发|推)|盯着|盯一下|监控|跟踪|追踪/
const EN_TELL = /\b(?:remind|notify|alert me|send me|email me|e-mail me|let me know|keep me posted|ping me|tell me)\b/i
const ZH_WEAK = /帮我|给我|汇报|报告|日报|周报|简报|看看|看一下|查一下|整理|总结/
const EN_WEAK = /\b(?:send|email|report|update|digest|summar\w*|check|monitor|watch|track)\b/i
const QUESTION = /[?？]\s*$|[吗呢么]\s*[?？]?\s*$|^(?:what|how|why|when|where|which|who|is|are|does|do|can)\b|^(?:怎么|如何|为什么|什么|哪|是不是|有没有)/i
// "定时" alone is a schedule without a time.
const ZH_TIMED = /定时/

const PERIOD = '(早上|早晨|上午|中午|下午|傍晚|晚上|凌晨)?'
const ZH_TIME = new RegExp(`${PERIOD}\\s*${NUM}\\s*(?:点|:|：|時)\\s*(半|(\\d{1,2})\\s*分?)?`)
const ZH_PERIOD_ONLY = /(早上|早晨|上午|中午|下午|傍晚|晚上)/
const EN_TIME_AMPM = /\b(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)(?![a-z])/i
const EN_TIME_24 = /\bat\s+(\d{1,2}):(\d{2})\b|\b(\d{1,2}):(\d{2})\b/i
const EN_TIME_AT = /\bat\s+(\d{1,2})\b(?!\s*(?:hours?|days?|%|:))/i
const EN_PERIOD_ONLY = /\b(?:in the\s+)?(morning|noon|afternoon|evening|night)\b/i
const PERIOD_HOUR: Record<string, number> = { 早上: 9, 早晨: 9, 上午: 9, 中午: 12, 下午: 15, 傍晚: 18, 晚上: 20, morning: 9, noon: 12, afternoon: 15, evening: 20, night: 20 }

function pmHour(hour: number, period?: string): number {
  if (!period) return hour
  if (/下午|傍晚|晚上|pm|p\.m/i.test(period) && hour < 12) return hour + 12
  if (/中午/.test(period) && hour < 6) return hour + 12
  if (/凌晨|am|a\.m/i.test(period) && hour === 12) return 0
  return hour
}

interface Found {
  hour?: number
  minute?: number
  /** The text the time was read from, taken out of the prompt. */
  match?: string
}

function readTime(text: string): Found {
  let m = EN_TIME_AMPM.exec(text)
  if (m) return { hour: pmHour(Number(m[1]), m[3]) % 24, minute: m[2] ? Number(m[2]) : 0, match: m[0] }
  m = ZH_TIME.exec(text)
  if (m) {
    const hour = toNumber(m[2])
    if (hour !== undefined && hour <= 24) {
      const minute = m[3] === '半' ? 30 : m[4] ? Number(m[4]) : 0
      return { hour: pmHour(hour, m[1]) % 24, minute: minute < 60 ? minute : 0, match: m[0] }
    }
  }
  m = EN_TIME_24.exec(text)
  if (m) {
    const hour = Number(m[1] ?? m[3])
    const minute = Number(m[2] ?? m[4])
    if (hour < 24 && minute < 60) return { hour, minute, match: m[0] }
  }
  m = EN_TIME_AT.exec(text)
  if (m && Number(m[1]) < 24) return { hour: Number(m[1]), minute: 0, match: m[0] }
  m = ZH_PERIOD_ONLY.exec(text) ?? EN_PERIOD_ONLY.exec(text)
  if (m) return { hour: PERIOD_HOUR[m[1].toLowerCase()], minute: 0, match: m[0] }
  return {}
}

const CHANNELS: { channel: MonitorChannel; pattern: RegExp }[] = [
  { channel: 'feishu', pattern: /飞书|\bfeishu\b|\blark\b/i },
  { channel: 'email', pattern: /邮件|邮箱|\be-?mail\b|\bmail\b|\binbox\b/i },
]
// The channel with how it was asked for ("发到飞书", "通过邮件", "via email", "to my inbox").
const CHANNEL_PHRASE =
  /(?:[,，、]?\s*(?:并|然后|再)?\s*(?:用|通过|走)?\s*(?:发送?到|推送?到|推给|发给|发|推|同步到|通过|用)?\s*(?:我的)?\s*(?:飞书|邮件|邮箱)(?:和|或|、|\s*\/\s*)?(?:飞书|邮件|邮箱)?(?:上|里|通知)?)|(?:\b(?:and\s+)?(?:send\s+(?:it\s+)?|post\s+(?:it\s+)?)?(?:via|by|on|to|in|through)\s+(?:my\s+)?(?:feishu|lark|e-?mail|mail|inbox)(?:\s+(?:and|or)\s+(?:feishu|lark|e-?mail|mail))?\b)/gi

const LEAD_ZH = /^(?:请|麻烦)?\s*(?:定时)?\s*(?:帮我|给我|替我)?\s*(?:提醒我|告诉我|通知我|提醒|通知)?\s*(?:一下|下)?\s*(?:去|要|帮我|给我)?/
const LEAD_EN = /^(?:please\s+)?(?:can you\s+|could you\s+)?(?:remind me(?:\s+to)?|notify me(?:\s+(?:about|of))?|let me know(?:\s+about)?|tell me(?:\s+about)?|send me|email me|alert me(?:\s+(?:to|about))?|keep me posted(?:\s+on)?)?\s*(?:to\s+)?/i
const EDGES = /^[\s,，、。.;；:：!！?？]+|[\s,，、。.;；:：!！]+$/g

/** The request without its schedule, time and channels: what the monitor runs each time. */
function promptOf(text: string, parts: (string | undefined)[]): string {
  let rest = text
  for (const part of parts) if (part) rest = rest.replace(part, ' ')
  rest = rest.replace(CHANNEL_PHRASE, ' ').replace(ZH_TIMED, ' ')
  rest = rest.replace(/\s{2,}/g, ' ').replace(EDGES, '')
  // Lead words may be uncovered again once the time is gone ("提醒我 早上9点 看看…").
  for (let i = 0; i < 2; i++) rest = rest.replace(LEAD_ZH, '').replace(LEAD_EN, '').replace(EDGES, '')
  rest = rest.replace(/^(?:的|在|at|on)\s*/i, '').replace(EDGES, '')
  return rest || text.trim()
}

/** The scheduled monitor a message asks for, or null when it is an ordinary question. */
export function detectSchedule(input: string): MonitorPrefill | null {
  const text = input.trim()
  if (!text || text.length > 500) return null
  const rule = RECURRENCE.map((r) => ({ r, m: r.pattern.exec(text) })).find((x) => x.m)
  const timed = ZH_TIMED.test(text)
  if (!rule && !timed) return null
  const asks = ZH_TELL.test(text) || EN_TELL.test(text) || (!QUESTION.test(text) && (ZH_WEAK.test(text) || EN_WEAK.test(text)))
  if (!timed && !asks) return null

  const found = rule ? rule.r.read(rule.m as RegExpExecArray) : {}
  const { suggestedHour, ...set } = found
  const time = set.schedule === 'hourly' ? {} : readTime(rule ? text.replace((rule.m as RegExpExecArray)[0], ' ') : text)
  const prefill: MonitorPrefill = { prompt: '', channels: CHANNELS.filter((c) => c.pattern.test(text)).map((c) => c.channel), ...set }
  if (set.schedule === 'hourly' && (!prefill.every || prefill.every < 1 || prefill.every > 23)) delete prefill.every
  const hour = time.hour ?? suggestedHour
  if (hour !== undefined && set.schedule !== 'hourly') {
    prefill.hour = hour
    prefill.minute = time.minute ?? 0
  }
  prefill.prompt = promptOf(text, [rule?.m?.[0], time.match])
  return prefill
}

/** The link to /monitors/new carrying the prefill (contract above). */
export function monitorPrefillHref(prefill: MonitorPrefill): string {
  const params = new URLSearchParams({ from: 'ask' })
  if (prefill.prompt) params.set('prompt', prefill.prompt)
  if (prefill.schedule) params.set('schedule', prefill.schedule)
  if (prefill.hour !== undefined) {
    params.set('hour', String(prefill.hour))
    params.set('minute', String(prefill.minute ?? 0))
  }
  if (prefill.weekdays?.length) params.set('weekdays', prefill.weekdays.join(','))
  if (prefill.every) params.set('every', String(prefill.every))
  if (prefill.channels.length) params.set('channels', prefill.channels.join(','))
  return `/monitors/new?${params.toString()}`
}

const intIn = (value: string | null, min: number, max: number) => {
  if (value === null || !/^\d+$/.test(value)) return undefined
  const n = Number(value)
  return n >= min && n <= max ? n : undefined
}

/** Reads the prefill back on /monitors/new; null when the link did not carry one. Unknown values are dropped. */
export function parseMonitorPrefill(params: URLSearchParams): MonitorPrefill | null {
  if (!['prompt', 'schedule', 'channels'].some((key) => params.has(key))) return null
  const prefill: MonitorPrefill = {
    prompt: (params.get('prompt') ?? '').trim(),
    channels: (params.get('channels') ?? '').split(',').filter((c): c is MonitorChannel => c === 'feishu' || c === 'email'),
  }
  const schedule = params.get('schedule')
  if (schedule === 'daily' || schedule === 'weekly' || schedule === 'hourly') prefill.schedule = schedule
  const hour = intIn(params.get('hour'), 0, 23)
  if (hour !== undefined) {
    prefill.hour = hour
    prefill.minute = intIn(params.get('minute'), 0, 59) ?? 0
  }
  const weekdays = (params.get('weekdays') ?? '').split(',').map((d) => intIn(d, 0, 6)).filter((d): d is number => d !== undefined)
  if (weekdays.length) prefill.weekdays = [...new Set(weekdays)]
  const every = intIn(params.get('every'), 1, 23)
  if (every !== undefined) prefill.every = every
  return prefill
}
