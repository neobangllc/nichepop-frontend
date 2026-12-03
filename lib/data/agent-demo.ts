import type { Pricing, RunEvent, RunEventData, RunEventType, StreamOptions } from '../api/agent'
import type { Locale } from '../i18n'
import type { ReportKind } from '../types'
import { TASK_POINT_CAP } from './plans'
import { cleanDomain, isDomain } from '../utils/domain'
import { DEMO_GENERAL, demoAnswer } from './ask-demo-answers'
import { OFFERED_KINDS, REPORT_KINDS, REPORT_PLANS, getFollowUps, isReportSubject, reportFor, reportPoints, subjectOf } from './reports'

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
  charge: (tool: string, credits: number) => void
}

async function play(conversationId: string, options: StreamOptions, body: (run: DemoRun) => Promise<void>): Promise<void> {
  const runId = `demo-run-${++sequence}`
  let stopped = false
  let interrupt = () => {}
  let charged = 0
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
    charge: (tool, credits) => {
      charged += credits
      run.emit('credits.charged', { tool, credits, credits_charged: charged })
    },
  }
  run.emit('run.created', { run_id: runId, conversation_id: conversationId })
  try {
    await run.wait(400)
    await body(run)
  } catch (error) {
    if (!(error instanceof Stopped)) throw error
    run.emit('run.canceled', { code: 'CANCELLED', credits_refunded: charged })
  } finally {
    stops.delete(runId)
  }
}

function followUpAnswer(question: string, locale: Locale): string | undefined {
  for (const kind of REPORT_KINDS) {
    const match = getFollowUps(kind, locale).find((f) => f.question === question)
    if (match) return match.answer
  }
}

/**
 * Answer first, then suggest (backend #46). A question about a product or a market is answered, then
 * offered a report on it, once per conversation; a follow-up or anything else is only answered. A
 * request for a report ("给我出一份 PagePulse 的报告") gets the offer alone and costs nothing.
 */
export function demoSendMessage(conversationId: string, content: string, options: StreamOptions): Promise<void> {
  const locale = options.locale ?? 'en'
  return play(conversationId, options, async (run) => {
    const subject = demoSubject(content)
    const seen = offered.get(conversationId) ?? new Set<string>([...(SEEDED[conversationId] ?? []), ...(storedOffers()[conversationId] ?? [])])
    offered.set(conversationId, seen)
    const offer = (about: Subject) => {
      seen.add(subjectKey(about))
      storeOffers(conversationId, seen)
      run.emit('report.offer', { kind: about.kind, subject: about.subject, estimate_credits: REPORT_PLANS[about.kind].estimate, kinds: OFFERED_KINDS })
    }
    if (subject) lastSubject.set(conversationId, subject)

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
    const characters = Array.from(answer.text)
    for (let i = 0; i < characters.length; i += 12) {
      run.emit('message.delta', { delta: characters.slice(i, i + 12).join('') })
      await run.wait(40)
    }
    for (const url of answer.sources) run.emit('source.added', { url })
    run.emit('message.completed', { content: answer.text })
    if (fresh && !written) {
      await run.wait(500)
      offer(subject)
    }
    run.emit('run.completed', { credits_charged: 1 })
  })
}

/** Walks the kind's planned steps, then answers with the sample report. */
export function demoStartReport(conversationId: string, kind: ReportKind, subject: string, options: StreamOptions): Promise<void> {
  const locale = options.locale ?? 'en'
  return play(conversationId, options, async (run) => {
    for (const [index, step] of REPORT_PLANS[kind].steps.entries()) {
      const id = `step-${index + 1}`
      run.emit('tool.started', { id, tool: step.tool, detail: subject })
      await run.wait(STEP_MS)
      if (step.points > 0) run.charge(step.tool, step.points)
      run.emit('tool.completed', { id, tool: step.tool })
    }
    const report = reportFor(subject, kind, locale)
    run.emit('report.completed', { report_id: report.id, report })
    run.emit('report.followup', { report_id: report.id, follow_ups: getFollowUps(kind, locale).map((f) => f.question) })
    run.emit('run.completed', { report_id: report.id, credits_charged: reportPoints(kind) })
  })
}

export function demoCancel(runId: string) {
  stops.get(runId)?.()
}

/** The prices the demo plans add up to. */
export function demoPricing(): Pricing {
  return {
    billing: 'credits',
    reply: 1,
    report_analysis: 2,
    task_cap: TASK_POINT_CAP,
    estimates: Object.fromEntries(REPORT_KINDS.map((kind) => [kind, REPORT_PLANS[kind].estimate])),
    tools: [],
  }
}
