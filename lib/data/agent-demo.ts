import type { MonitorOffer, Pricing, RunEvent, RunEventData, RunEventType, StreamOptions } from '../api/agent'
import type { AskMode } from './ask-modes'
import type { Locale } from '../i18n'
import type { ReportKind } from '../types'
import { TASK_POINT_CAP } from './plans'
import { cleanDomain, isDomain } from '../utils/domain'
import { DEMO_GENERAL, demoAnswer, demoRecentAnswer, demoReplySteps } from './ask-demo-answers'
import { demoNamed, demoScheduleOffer, demoWatchSubject, detectSchedule } from './ask-demo-schedule'
import { OFFERED_KINDS, REPORT_KINDS, REPORT_PLANS, REPORT_PRICE, getFollowUps, isReportSubject, reportFor, subjectOf } from './reports'

// Demo builds only (lib/demo.ts): the AI analyst played from the sample reports, as the same
// events the backend streams, so /ask runs one code path. Regexes stand in for the model deciding
// what a message is about, answers come from lib/data/ask-demo-answers.ts, and every report is a
// sample labeled with the subject.

const STEP_MS = 650

/** Products the demo knows by name, so "PagePulse 这个产品怎么样" is about pagepulse.dev. */
const KNOWN_PRODUCTS: Record<string, string> = {
  pagepulse: 'pagepulse.dev',
  pingward: 'pingward.com',
  statuscake: 'statuscake.com',
  uptimerobot: 'uptimerobot.com',
  uptimely: 'uptimely.io',
  statuskit: 'statuskit.dev',
  clipforge: 'clipforge.ai',
}
const PRODUCT_WORDS = /产品|\bproduct\b|\btool\b|\bapp\b/i
const NOT_NAMES = new Set(['how', 'what', 'is', 'are', 'tell', 'give', 'me', 'the', 'a', 'an', 'about', 'should', 'i', 'can', 'ai', 'make', 'write', 'report', 'product', 'app', 'tool'])
/** "给我出一份 X 的报告", "make me a report on X": a report, without an answer first. A question about a report is answered. */
const WANTS_REPORT = /(出|做|生成|写|来)(一份|一个|个|份)?.{0,24}报告|\b(make|write|generate|give|run|create)\b.{0,30}\breport\b/i
/** "最近有人在讨论 Raycast 吗", "anything new on Linear lately?": a question about what is new, so a monitor is suggested. */
const ASKS_RECENT = /最近|近期|这几天|这周|本周|新动态|新讨论|新消息|有什么新|有人在(讨论|聊|说|问|吐槽)|\b(lately|recently|latest|this week|any news|what'?s new|anything new|anyone (talking|discussing))\b/i
/** Markets the demo knows by name, so "AI 视频生成工具怎么样" is about a market without saying so. */
const KNOWN_MARKETS = /ai\s*视频(生成)?|ai video( generation)?/i
const MARKET_TAIL = /(这个|这块)?(赛道|市场|领域|行业|方向)?(现在)?(怎么样|如何|好不好|前景如何|还能进吗|值得做吗|值不值得做)?$/u

/** What the demo thinks a message is about: a product, a market, or nothing in particular. */
interface Subject {
  kind: 'product' | 'market'
  /** As the answer names it: "PagePulse", "AI 视频生成". */
  name: string
  /** What a report on it is about: the domain of a product. */
  subject: string
}

/** Demo stand-in for the model deciding what a message is about (backend #46 leaves it to the model). */
export function demoSubject(text: string): Subject | undefined {
  const domain = text.match(/(https?:\/\/)?[\w-]+(\.[\w-]+)*\.[a-z]{2,}\b/i)
  if (domain && isDomain(domain[0])) return { kind: 'product', name: cleanDomain(domain[0]), subject: cleanDomain(domain[0]) }
  const words = text.match(/[A-Za-z][\w-]*/g) ?? []
  const known = words.find((word) => KNOWN_PRODUCTS[word.toLowerCase()])
  if (known) return { kind: 'product', name: known, subject: KNOWN_PRODUCTS[known.toLowerCase()] }
  const named = PRODUCT_WORDS.test(text) && words.find((word) => /^[A-Z]/.test(word) && !NOT_NAMES.has(word.toLowerCase()))
  if (named) return { kind: 'product', name: named, subject: named }
  const known_ = text.match(KNOWN_MARKETS)
  if (!known_ && !isReportSubject(text) && !/领域|行业|方向/.test(text)) return undefined
  const cleaned = text
    .trim()
    .replace(/[?？。.!！]+$/u, '')
    .replace(/^(请|帮我|给我)?(出|做|生成|写|来)?(一份|一个|个|份)?/u, '')
    .replace(/(的)?(分析)?报告$/u, '')
    .replace(MARKET_TAIL, '')
    .replace(/(的)$/u, '')
    .replace(/^(make|write|give|generate|run|create)( me)? an? (\w+ )?report (on|about|for) /iu, '')
    .replace(/^the /iu, '')
    .replace(/ (market|niche|space|industry)$/iu, '')
  const name = known_ && !/[赛道市场]/.test(cleaned) && cleaned.length > known_[0].length + 8 ? known_[0] : subjectOf(cleaned, 'market')
  return name ? { kind: 'market', name, subject: name } : undefined
}

/** One monitor offer per subject per conversation. */
const monitorKey = (subject: string) => `monitor:${subject.toLowerCase().replace(/\s+/g, '')}`

/** One offer per subject per conversation: "AI 视频生成" and "AI 视频生成工具" are the same market. */
const subjectKey = ({ kind, subject }: Pick<Subject, 'kind' | 'subject'>) =>
  `${kind}:${(kind === 'product' ? subject.split('.')[0] : subject)
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/(工具|赛道|市场|tools?|market)$/u, '')}`

/** Per conversation: the subjects a report was already suggested for, and the last one talked about. */
const offered = new Map<string, Set<string>>()
/** The seeded chats already suggested their report. */
const SEEDED: Record<string, string[]> = {
  'c-product': [subjectKey({ kind: 'product', subject: 'pagepulse.dev' })],
  'c-market': [subjectKey({ kind: 'market', subject: 'AI 视频生成工具' }), subjectKey({ kind: 'market', subject: 'AI video generation tools' })],
}
/** Demo chats live in localStorage (components/workspace/chat-store.tsx): so do their offers, so a reload does not suggest the same report again. */
const OFFERS_KEY = 'np_demo_offers'
function storedOffers(): Record<string, string[]> {
  try {
    return JSON.parse(globalThis.localStorage?.getItem(OFFERS_KEY) ?? '{}') as Record<string, string[]>
  } catch {
    return {}
  }
}
function storeOffers(conversationId: string, keys: Set<string>) {
  try {
    globalThis.localStorage?.setItem(OFFERS_KEY, JSON.stringify({ ...storedOffers(), [conversationId]: [...keys] }))
  } catch {
    // Private mode or storage off: offers are remembered for this visit only.
  }
}
const lastSubject = new Map<string, Subject>([
  ['c-product', { kind: 'product', name: 'pagepulse.dev', subject: 'pagepulse.dev' }],
  ['c-market', { kind: 'market', name: 'AI video generation', subject: 'AI video generation' }],
])
const stops = new Map<string, () => void>()
let sequence = 0
class Stopped extends Error {}

interface DemoRun {
  emit: <K extends RunEventType>(type: K, data: RunEventData[K]) => void
  wait: (ms: number) => Promise<void>
}

/**
 * Plays a run. A reply (`reply`) stopped part way is saved with what it had written, and its
 * run.canceled names that message, as the backend does (#169).
 */
async function play(conversationId: string, options: StreamOptions, body: (run: DemoRun) => Promise<void>, reply = false): Promise<void> {
  const runId = `demo-run-${++sequence}`
  let stopped = false
  let interrupt = () => {}
  stops.set(runId, () => {
    stopped = true
    interrupt()
  })
  const run: DemoRun = {
    emit: (type, data) => options.onEvent({ id: String(++sequence), type, data } as RunEvent),
    wait: (ms) =>
      new Promise<void>((resolve, reject) => {
        if (stopped) return reject(new Stopped())
        const timer = setTimeout(resolve, ms)
        interrupt = () => {
          clearTimeout(timer)
          reject(new Stopped())
        }
      }),
  }
  run.emit('run.created', { run_id: runId, conversation_id: conversationId })
  try {
    await run.wait(400)
    // Demo runs never wait for a slot (backend #156): they start at once.
    run.emit('run.started', { run_id: runId })
    await body(run)
  } catch (error) {
    if (!(error instanceof Stopped)) throw error
    // Prices are flat and charged on delivery: a stopped run was never charged.
    run.emit('run.canceled', { code: 'CANCELLED', credits_refunded: 0, ...(reply ? { message_id: `demo-msg-${runId}` } : {}) })
  } finally {
    stops.delete(runId)
  }
}

/** The lookups behind an answer about a product or a market, one after the other. */
async function lookUp(run: DemoRun, name: string) {
  for (const step of demoReplySteps(name)) {
    run.emit('tool.started', step)
    await run.wait(STEP_MS)
    run.emit('tool.completed', { id: step.id, tool: step.tool })
  }
}

/** Writes the answer out a few characters at a time, as the model streams it. */
async function stream(run: DemoRun, text: string) {
  const characters = Array.from(text)
  for (let i = 0; i < characters.length; i += 12) {
    run.emit('message.delta', { delta: characters.slice(i, i + 12).join('') })
    await run.wait(40)
  }
}

function followUpAnswer(question: string, locale: Locale): string | undefined {
  for (const kind of REPORT_KINDS) {
    const match = getFollowUps(kind, locale).find((f) => f.question === question)
    if (match) return match.answer
  }
}

/** What the demo watches for "最近有人在讨论 X 吗": what it names, or the product or market it is about. */
function recentSubject(text: string): string | undefined {
  const about = demoSubject(text)
  // A market only when the demo knows it: "最近有什么好做的方向" is a general question.
  return demoNamed(text) ?? (about && (about.kind === 'product' || KNOWN_MARKETS.test(text)) ? about.name : undefined)
}

/**
 * Answer first, then suggest (backend #46). A question about a product or a market is answered, then
 * offered a report on it; a question about what is new on something is answered, then offered a
 * monitor on it; each once per subject per conversation, and never both in one reply. A follow-up or
 * anything else is only answered. A request for a report ("给我出一份 PagePulse 的报告") or for
 * something on a schedule ("每天早上 9 点提醒我…") gets the offer alone and costs nothing.
 */
export function demoSendMessage(conversationId: string, content: string, options: StreamOptions, mode: AskMode = 'ask'): Promise<void> {
  const locale = options.locale ?? 'en'
  return play(conversationId, options, async (run) => {
    const subject = demoSubject(content)
    const seen = offered.get(conversationId) ?? new Set<string>([...(SEEDED[conversationId] ?? []), ...(storedOffers()[conversationId] ?? [])])
    offered.set(conversationId, seen)
    if (mode === 'report') return demoReportMode(run, conversationId, content, locale, seen)
    if (mode === 'monitor') return demoMonitorMode(run, conversationId, content, locale, seen)
    const offer = (about: Subject) => {
      seen.add(subjectKey(about))
      storeOffers(conversationId, seen)
      run.emit('report.offer', { kind: about.kind, subject: about.subject, estimate_credits: REPORT_PLANS[about.kind].estimate, kinds: OFFERED_KINDS })
    }
    if (subject) lastSubject.set(conversationId, subject)

    const schedule = demoScheduleOffer(content)
    if (schedule) {
      seen.add(monitorKey(schedule.subject))
      storeOffers(conversationId, seen)
      run.emit('monitor.offer', schedule)
      run.emit('run.completed', { credits_charged: 0 })
      return
    }

    // Asked for a report outright ("给我出一份 X 最近动态的报告"): a report, not a monitor.
    const watching = ASKS_RECENT.test(content) && !WANTS_REPORT.test(content) ? recentSubject(content) : undefined
    if (watching) {
      const answer = demoRecentAnswer(locale, watching)
      await lookUp(run, watching)
      await stream(run, answer.text)
      for (const url of answer.sources) run.emit('source.added', { url })
      run.emit('message.completed', { content: answer.text })
      if (!seen.has(monitorKey(watching))) {
        await run.wait(500)
        seen.add(monitorKey(watching))
        storeOffers(conversationId, seen)
        run.emit('monitor.offer', { subject: watching, prompt: locale === 'zh' ? `${watching} 有什么新讨论和新动态` : `New discussions and updates about ${watching}` })
      }
      run.emit('run.completed', { credits_charged: 1 })
      return
    }

    if (subject && WANTS_REPORT.test(content)) {
      offer(subject)
      run.emit('run.completed', { credits_charged: 0 })
      return
    }

    const fresh = subject && !seen.has(subjectKey(subject))
    // A follow-up ("展开说说，分析一下") goes deeper into what the conversation is about.
    const about = subject ?? lastSubject.get(conversationId)
    const written = followUpAnswer(content, locale)
    const answer = written ? { text: written, sources: [] } : about ? demoAnswer(locale, about.kind, about.name, !fresh, content) : { text: DEMO_GENERAL[locale], sources: [] }
    // A first question about a product or a market is looked up; a follow-up goes on from what was found.
    if (fresh && !written) await lookUp(run, subject.name)
    await stream(run, answer.text)
    for (const url of answer.sources) run.emit('source.added', { url })
    run.emit('message.completed', { content: answer.text })
    if (fresh && !written) {
      await run.wait(500)
      offer(subject)
    }
    run.emit('run.completed', { credits_charged: 1 })
  }, true)
}

/* ---------- The report and monitor modes (2026-12-11) ---------- */

/** Per conversation: a subject the reader was asked to make clearer (report mode), or a monitor waiting for how often (monitor mode). */
const clarifying = new Map<string, Subject>()
const awaitingSchedule = new Map<string, { subject: string; prompt: string; platforms: string[] }>()

/** Only a subject, not a question: "notion.com", "Raycast", "AI 视频生成". */
const isBareSubject = (text: string) => !/[?？吗呢么]|怎么|如何|为什么|什么|哪|\b(how|what|why|which|who|is|are|does|do|can|should)\b/i.test(text) && Array.from(text.trim()).length <= 30
const WHOLE_MARKET = /^(整个赛道|the whole market)$/i
const MARKET_CHOICES: { pattern: RegExp; products: string[] }[] = [
  { pattern: /笔记|note/i, products: ['Notion AI', 'Mem', 'Reflect'] },
  { pattern: /监控|uptime|monitor/i, products: ['PagePulse', 'Pingward', 'StatusCake'] },
]

function storeSeen(conversationId: string, seen: Set<string>, key: string) {
  seen.add(key)
  storeOffers(conversationId, seen)
}

/**
 * Report mode: answers as Ask AI does, then puts the report card on the subject under the answer.
 * Only a subject: the card alone, nothing charged. A subject the demo cannot place: it asks which,
 * with choices to click, nothing charged. A subject that already has a card here: no second one, the
 * answer says it is above.
 */
async function demoReportMode(run: DemoRun, conversationId: string, content: string, locale: Locale, seen: Set<string>) {
  const zh = locale === 'zh'
  const text = content.trim()
  const pending = clarifying.get(conversationId)
  clarifying.delete(conversationId)
  let subject = demoSubject(text)
  if (pending && WHOLE_MARKET.test(text)) subject = { kind: 'market', name: pending.name, subject: pending.subject }
  // A choice of product clicked under "which one?".
  else if (pending && !subject && isBareSubject(text)) subject = { kind: 'product', name: text, subject: text }
  // A question about what the conversation is already about ("它的定价贵吗？").
  if (!subject && !isBareSubject(text)) subject = lastSubject.get(conversationId)
  const offer = (about: Subject) => {
    storeSeen(conversationId, seen, subjectKey(about))
    run.emit('report.offer', { kind: about.kind, subject: about.subject, estimate_credits: REPORT_PLANS[about.kind].estimate, kinds: OFFERED_KINDS })
  }
  if (!subject || (subject.kind === 'market' && isBareSubject(text) && !pending && MARKET_CHOICES.some((c) => c.pattern.test(text)))) {
    if (isBareSubject(text)) {
      // Not clear which: ask once, with choices to click. Nothing is charged.
      const name = subject?.name ?? text
      clarifying.set(conversationId, { kind: 'market', name, subject: subject?.subject ?? name })
      const products = MARKET_CHOICES.find((c) => c.pattern.test(text))?.products ?? []
      const question = zh ? `你想看整个「${name}」赛道，还是某一个产品？` : `Do you want the whole ${name} market, or one product in it?`
      await stream(run, question)
      run.emit('message.completed', { content: question, quick_replies: [zh ? '整个赛道' : 'The whole market', ...products] })
      run.emit('run.completed', { credits_charged: 0 })
      return
    }
    const answer = DEMO_GENERAL[locale]
    await stream(run, answer)
    run.emit('message.completed', { content: answer })
    run.emit('run.completed', { credits_charged: 1 })
    return
  }
  lastSubject.set(conversationId, subject)
  const has = seen.has(subjectKey(subject))
  if (isBareSubject(text) || pending) {
    // Only a subject (or the answer to "which one?"): the card, no answer, nothing charged.
    if (has) {
      const note = zh ? `上面已有「${subject.subject}」的报告卡片。` : `There’s already a report card on ${subject.subject} above.`
      run.emit('message.completed', { content: note })
    } else offer(subject)
    run.emit('run.completed', { credits_charged: 0 })
    return
  }
  const answer = demoAnswer(locale, subject.kind, subject.name, has, content)
  await lookUp(run, subject.name)
  const note = has ? (zh ? `\n\n上面已有「${subject.subject}」的报告卡片，完整的内容会在报告里。` : `\n\nThere’s already a report card on ${subject.subject} above; the full picture will be in the report.`) : ''
  await stream(run, answer.text + note)
  for (const url of answer.sources) run.emit('source.added', { url })
  run.emit('message.completed', { content: answer.text + note })
  if (!has) {
    await run.wait(400)
    offer(subject)
  }
  run.emit('run.completed', { credits_charged: 1 })
}

const PLATFORM_WORDS: [string, RegExp][] = [
  ['reddit', /reddit/i],
  ['x', /\bx\b|twitter|推特/i],
  ['linkedin', /linkedin|领英/i],
  ['hn', /hacker ?news|\bhn\b/i],
  ['bluesky', /bluesky/i],
  ['producthunt', /product ?hunt/i],
]

/** The monitor card the backend prefills from a sentence: what it watches and where, at the time it said. */
function demoMonitorOffer(subject: string, prompt: string, platforms: string[], schedule: Partial<MonitorOffer> = {}): MonitorOffer {
  const targets = subject.split(' / ').map((name) => ({ name }))
  return { subject, prompt, ...schedule, targets, keywords: [], platforms, channels: ['email'] }
}

/**
 * Monitor mode: answers a question as Ask AI does, then puts a monitor card prefilled from the
 * sentence under it. A request to watch something without saying how often: it asks, with choices
 * to click; the answer ("每天") brings the card. Nothing is charged but an answered question.
 */
async function demoMonitorMode(run: DemoRun, conversationId: string, content: string, locale: Locale, seen: Set<string>) {
  const zh = locale === 'zh'
  const text = content.trim()
  const platformsOf = (t: string) => PLATFORM_WORDS.filter(([, re]) => re.test(t)).map(([p]) => p)
  const emit = (offer: MonitorOffer) => {
    if (seen.has(monitorKey(offer.subject))) {
      const note = zh ? `上面已有「${offer.subject}」的监控卡片。` : `There’s already a monitor card on ${offer.subject} above.`
      run.emit('message.completed', { content: note })
      return
    }
    storeSeen(conversationId, seen, monitorKey(offer.subject))
    run.emit('monitor.offer', offer)
  }
  const waiting = awaitingSchedule.get(conversationId)
  const when = detectSchedule(zh ? `${text}提醒我` : `remind me ${text}`)
  if (waiting && when?.schedule) {
    awaitingSchedule.delete(conversationId)
    const schedule: Partial<MonitorOffer> = { schedule: when.schedule }
    if (when.hour !== undefined) Object.assign(schedule, { hour: when.hour, minute: when.minute ?? 0 })
    if (when.weekdays) schedule.weekdays = when.weekdays
    if (when.every && [1, 2, 3, 4, 6, 8, 12].includes(when.every)) schedule.every = when.every
    emit(demoMonitorOffer(waiting.subject, waiting.prompt, waiting.platforms, schedule))
    run.emit('run.completed', { credits_charged: 0 })
    return
  }
  const scheduled = demoScheduleOffer(text)
  if (scheduled) {
    emit(demoMonitorOffer(scheduled.subject, scheduled.prompt, platformsOf(text), scheduled))
    run.emit('run.completed', { credits_charged: 0 })
    return
  }
  const watching = recentSubject(text) ?? demoWatchSubject(text)
  if (!isBareSubject(text) || /[?？]/.test(text)) {
    // A question: answered as Ask AI does, then the card at the usual time (every day at 09:00).
    const answer = demoRecentAnswer(locale, watching)
    await lookUp(run, watching)
    await stream(run, answer.text)
    for (const url of answer.sources) run.emit('source.added', { url })
    run.emit('message.completed', { content: answer.text })
    await run.wait(400)
    emit(demoMonitorOffer(watching, zh ? `${watching} 有什么新讨论和新动态` : `New discussions and updates about ${watching}`, platformsOf(text)))
    run.emit('run.completed', { credits_charged: 1 })
    return
  }
  // What to watch, but not how often: asked once, nothing charged.
  awaitingSchedule.set(conversationId, { subject: watching, prompt: text, platforms: platformsOf(text) })
  const question = zh ? '好的。多久看一次？' : 'Sure. How often should I check?'
  await stream(run, question)
  run.emit('message.completed', { content: question, quick_replies: zh ? ['每天', '每周一', '每 6 小时'] : ['Every day', 'Every Monday', 'Every 6 hours'] })
  run.emit('run.completed', { credits_charged: 0 })
}

/** Walks the kind's planned steps, then answers with the sample report; the flat price is charged once it is delivered. */
export function demoStartReport(conversationId: string, kind: ReportKind, subject: string, options: StreamOptions): Promise<void> {
  const locale = options.locale ?? 'en'
  return play(conversationId, options, async (run) => {
    for (const [index, step] of REPORT_PLANS[kind].steps.entries()) {
      const id = `step-${index + 1}`
      run.emit('tool.started', { id, tool: step.tool, detail: subject })
      await run.wait(STEP_MS)
      run.emit('tool.completed', { id, tool: step.tool })
    }
    const report = reportFor(subject, kind, locale)
    run.emit('report.completed', { report_id: report.id, report })
    run.emit('report.followup', { report_id: report.id, follow_ups: getFollowUps(kind, locale).map((f) => f.question) })
    run.emit('run.completed', { report_id: report.id, credits_charged: REPORT_PRICE })
  })
}

export function demoCancel(runId: string) {
  stops.get(runId)?.()
}

/** The demo's prices: the backend's flat ones (docs/agent-credits.md). */
export function demoPricing(): Pricing {
  return {
    billing: 'credits',
    flat: true,
    reply: 1,
    report_analysis: REPORT_PRICE,
    task_cap: TASK_POINT_CAP,
    estimates: Object.fromEntries(REPORT_KINDS.map((kind) => [kind, REPORT_PLANS[kind].estimate])),
    tools: [],
  }
}
