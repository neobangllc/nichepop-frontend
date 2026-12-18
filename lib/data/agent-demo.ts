import type { MonitorOffer, Pricing, RunEvent, RunEventData, RunEventType, StreamOptions } from '../api/agent'
import type { AskMode } from './ask-modes'
import type { Locale } from '../i18n'
import type { ReportKind } from '../types'
import { TASK_POINT_CAP } from './plans'
import { demoDraftCard, rememberDemoCard } from './demo-offer-cards'
import { cleanDomain, isDomain } from '../utils/domain'
import { DEMO_GENERAL, demoAnswer, demoRecentAnswer, demoReplySteps } from './ask-demo-answers'
import { demoNamed, demoScheduleOffer, demoWatchSubject, detectSchedule } from './ask-demo-schedule'
import { OFFERED_KINDS, REPORT_KINDS, REPORT_PLANS, REPORT_PRICE, getFollowUps, isReportSubject, reportFor, subjectOf } from './reports'

// Demo builds only (lib/demo.ts): the AI analyst played from the sample reports, as the same
// events the backend streams, so /ask runs one code path. Regexes stand in for the model deciding
// what a message is about, answers come from lib/data/ask-demo-answers.ts, and every report is a
// sample labeled with the subject.

const STEP_MS = 650
const REPLY_PRICE = 5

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
/**
 * Demo builds, rule 15 (2026-12-15): products whose site the "model" only remembers, with no search to
 * back it: still asked about first («是要分析 Statusly（statusly.io）吗？»). The ones above count as found
 * by a search, and start at once.
 */
const GUESSED_PRODUCTS: Record<string, string> = {
  statusly: 'statusly.io',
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
  /** Rule 15: its site was only guessed (no search found it), so it is confirmed first. */
  guessed?: true
}

/** Demo stand-in for the model deciding what a message is about (backend #46 leaves it to the model). */
export function demoSubject(text: string): Subject | undefined {
  const domain = text.match(/(https?:\/\/)?[\w-]+(\.[\w-]+)*\.[a-z]{2,}\b/i)
  if (domain && isDomain(domain[0])) return { kind: 'product', name: cleanDomain(domain[0]), subject: cleanDomain(domain[0]) }
  const words = text.match(/[A-Za-z][\w-]*/g) ?? []
  // The first product named is the main one ("Statusly 和 Pingward 比一下" is about Statusly).
  const first = words.find((word) => KNOWN_PRODUCTS[word.toLowerCase()] || GUESSED_PRODUCTS[word.toLowerCase()])
  if (first && KNOWN_PRODUCTS[first.toLowerCase()]) return { kind: 'product', name: first, subject: KNOWN_PRODUCTS[first.toLowerCase()] }
  if (first) return { kind: 'product', name: first, subject: GUESSED_PRODUCTS[first.toLowerCase()], guessed: true }
  // Rule 17 (task #46 C): two products side by side, none the main one, start at once, titled with their names.
  const pair = text.match(/([A-Z][\w.-]*)\s*(?:和|与|跟|还是|vs\.?|or|and)\s*([A-Z][\w.-]*)/u)
  if (pair && !NOT_NAMES.has(pair[1].toLowerCase()) && !NOT_NAMES.has(pair[2].toLowerCase())) {
    const both = /[\u4e00-\u9fff]/u.test(text) ? `${pair[1]} 和 ${pair[2]}` : `${pair[1]} and ${pair[2]}`
    return { kind: 'market', name: both, subject: both }
  }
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
    const web = step.tool === 'web_search'
    // A web search says what it searched, and the pages it found, once it is done (task #46 A).
    run.emit('tool.started', web ? { ...step, detail: '' } : step)
    await run.wait(STEP_MS)
    run.emit('tool.completed', { id: step.id, tool: step.tool, ...(web ? { detail: step.detail, urls: demoSearchPages(name) } : {}) })
  }
}

/** Demo builds: the pages a web search for a name found (task #46 A): its site when known, and a listing. */
function demoSearchPages(name: string): string[] {
  const site = KNOWN_PRODUCTS[name.toLowerCase()] ?? GUESSED_PRODUCTS[name.toLowerCase()] ?? (isDomain(name) ? cleanDomain(name) : '')
  return [...(site ? [`https://${site}/`] : []), `https://www.producthunt.com/search?q=${encodeURIComponent(name)}`]
}

/** Intervals monitors run at, and the one a sentence's interval is changed to (demo stand-in for the backend's table, task #46 B). */
const RUN_EVERY = [1, 2, 3, 4, 6, 8, 12]
const nearestEvery = (hours: number) => (hours >= 18 ? 24 : RUN_EVERY.reduce((best, n) => (Math.abs(n - hours) < Math.abs(best - hours) || (Math.abs(n - hours) === Math.abs(best - hours) && n > best) ? n : best), 1))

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
    if (mode === 'report') return demoReportMode(run, conversationId, content, locale)
    if (mode === 'monitor') return demoMonitorMode(run, conversationId, content, locale)
    // Rule 13: a sentence that changes the latest draft card (a time, days, platforms) changes it.
    const draft = demoDraftCard(conversationId)
    const change = draft ? demoCardChange(draft.offer, content, locale) : undefined
    if (draft && change) {
      rememberDemoCard(conversationId, draft.messageId, change.offer)
      await run.wait(300)
      run.emit('monitor.offer', { ...change.offer, message_id: draft.messageId, changed: change.changed })
      await stream(run, change.reply)
      run.emit('message.completed', { content: change.reply })
      run.emit('run.completed', { credits_charged: 0, card_edit_message_id: draft.messageId })
      return
    }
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
      run.emit('run.completed', { credits_charged: REPLY_PRICE })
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
    run.emit('run.completed', { credits_charged: REPLY_PRICE })
  }, true)
}

/* ---------- The report and monitor modes (2026-12-12, second version) ---------- */

/** Per conversation: what the report mode asked to confirm last turn (rule 12), until the next sentence. */
const awaitingConfirm = new Map<string, Subject>()
/** Per conversation: the report mode asked for a product's site last turn (rule 14), until the next sentence. */
const awaitingSite = new Set<string>()

/** The two choices under a question asking to confirm who to analyse (rule 12, 2026-12-14). */
export const confirmChoices = (locale: Locale): [string, string] => (locale === 'zh' ? ['是，生成', '换一个'] : ['Yes, write it', 'Something else'])

/**
 * Demo builds, rules 12 and 15: what the reader wrote is used as it is, and so is a site a search found
 * (a known product's name starts at once, with anyone it is compared with). Only a site the model
 * guessed without a search is asked about first («是要分析 Statusly（statusly.io）吗？»).
 */
export function demoConfirmQuestion(subject: Subject, locale: Locale, compareWith: string[] = []): string | undefined {
  // Rule 15 (2026-12-15): a site a search found starts at once (a comparison with a main subject too);
  // only one the model guessed without a search is asked about.
  if (subject.kind !== 'product' || !subject.guessed) return undefined
  // Rule 14: the question says who it is compared with.
  if (compareWith.length) {
    return locale === 'zh'
      ? `是要分析 ${subject.name}（${subject.subject}），和 ${compareWith.join('、')} 比吗？`
      : `Did you mean ${subject.name} (${subject.subject}), compared with ${compareWith.join(', ')}?`
  }
  return locale === 'zh' ? `是要分析 ${subject.name}（${subject.subject}）吗？` : `Did you mean ${subject.name} (${subject.subject})?`
}

/** Demo builds, rule 14: the other known products a description names besides its subject ("PagePulse 和 Pingward 比一下"). */
export function demoCompareWith(text: string, subject: Subject): string[] {
  const words = text.match(/[A-Za-z][\w-]*/g) ?? []
  const names = words.filter((w) => KNOWN_PRODUCTS[w.toLowerCase()] && KNOWN_PRODUCTS[w.toLowerCase()] !== subject.subject)
  return [...new Set(names)]
}

/**
 * Demo builds, rule 14 (2026-12-15): a product the demo does not know and whose site it cannot find
 * (a name written without a website) is not guessed at: the reader is asked for its site or what it does.
 */
export function demoAskSite(subject: Subject, locale: Locale, text = ''): string | undefined {
  if (subject.kind !== 'product' || subject.name !== subject.subject || isDomain(subject.subject)) return undefined
  // Task #46 D: a description that also says what it is (「分析 vexorlumi，一个 AI 记账工具」) starts at once.
  if (demoSaysWhatItIs(text, subject.name)) return undefined
  return locale === 'zh' ? `没找到 ${subject.name} 的网站，发一下网址，或者说一句它是做什么的。` : `Couldn't find ${subject.name}'s website. Send its address, or say in a sentence what it does.`
}

/** Demo builds: the description says what the product is besides naming it («…，一个 AI 记账工具»). */
function demoSaysWhatItIs(text: string, name: string): boolean {
  const rest = text.replace(name, '').replace(/分析|看看|看一下|帮我|报告|这个|这款|产品|怎么样|analy[sz]e|look at|report|product|this|the|[,，。.、?？\s]/giu, '')
  return [...rest].length >= 4
}

/**
 * Demo builds, rule 14: the answer to that question. A website starts the report on it; a sentence of
 * what it does becomes a category, asked about first («按「…」这一类来写，可以吗？»). Nothing usable: none.
 */
export function demoSiteAnswer(answer: string, locale: Locale): { start: Subject } | { confirm: Subject; question: string } | undefined {
  const text = answer.trim()
  const domain = text.match(/(https?:\/\/)?[\w-]+(\.[\w-]+)*\.[a-z]{2,}\b/i)
  if (domain && isDomain(domain[0])) {
    const site = cleanDomain(domain[0])
    return { start: { kind: 'product', name: site, subject: site } }
  }
  const category = text.replace(/^(它|这个|这是|是)?(是|做|一个|一款)*/u, '').replace(/^(it'?s|it is|a|an)\s+/iu, '').replace(/[。.!！]+$/u, '').trim()
  if ([...category].length < 2) return undefined
  const question = locale === 'zh' ? `按「${category}」这一类来写，可以吗？` : `Write it about the category "${category}"?`
  return { confirm: { kind: 'market', name: category, subject: category }, question }
}

/** Demo builds: the kind and subject sent back with 「是，生成」 from the new report dialog. */
export function readDemoConfirm(value: unknown): Subject | undefined {
  const v = value as { kind?: unknown; subject?: unknown } | null | undefined
  if (!v || (v.kind !== 'product' && v.kind !== 'market') || typeof v.subject !== 'string' || !v.subject) return undefined
  return { kind: v.kind, name: v.subject, subject: v.subject }
}

/** Reports the report mode started, by the run id the card follows (read by demoResumeReport). */
const startedReports = new Map<string, { conversationId: string; kind: ReportKind; subject: string }>()

/**
 * Report mode: every sentence is a description, never a question to answer. When the demo can tell who
 * to analyse, the report starts at once (report.started, then run.completed `mode_done`); otherwise it
 * asks once who, with an example, and the answer starts it. Nothing is charged for either turn (the
 * report is charged when it is written).
 */
async function demoReportMode(run: DemoRun, conversationId: string, content: string, locale: Locale) {
  const zh = locale === 'zh'
  const text = content.trim()
  // Rule 12 (2026-12-14): the answer to the question asked last turn. 「是，生成」 starts what it named,
  // without reading anything again; 「换一个」 asks who; anything else is a new description.
  const asked = awaitingConfirm.get(conversationId)
  awaitingConfirm.delete(conversationId)
  const [yes, other] = confirmChoices(locale)
  const askWho = async () => {
    const question = zh ? '想看哪个产品，或者哪一类产品？比如 notion.com 或 AI 笔记工具。' : 'Which product, or which kind of product, should I look at? For example notion.com or AI note-taking apps.'
    await stream(run, question)
    run.emit('message.completed', { content: question })
    run.emit('run.completed', { credits_charged: 0 })
  }
  if (asked && text === other) return askWho()
  // Rule 14: the answer to 「没找到…的网站」: a website starts it; what it does is asked about as a category.
  const siteAsked = awaitingSite.delete(conversationId)
  const answered = siteAsked && !(asked && text === yes) ? demoSiteAnswer(text, locale) : undefined
  if (answered && 'confirm' in answered) {
    awaitingConfirm.set(conversationId, answered.confirm)
    await stream(run, answered.question)
    run.emit('message.completed', { content: answered.question, quick_replies: [yes, other] })
    run.emit('run.completed', { credits_charged: 0, mode_done: false })
    return
  }
  if (siteAsked && !answered && !(asked && text === yes)) return askWho()
  const subject = asked && text === yes ? asked : answered ? answered.start : demoSubject(text)
  if (!subject) return askWho()
  const siteQuestion = subject === asked || answered ? undefined : demoAskSite(subject, locale)
  if (siteQuestion) {
    // A plain question in the chat (clarify mode:report-site on the backend): the button stays on.
    awaitingSite.add(conversationId)
    await stream(run, siteQuestion)
    run.emit('message.completed', { content: siteQuestion })
    run.emit('run.completed', { credits_charged: 0, mode_done: false })
    return
  }
  const question = subject === asked || answered ? undefined : demoConfirmQuestion(subject, locale, demoCompareWith(text, subject))
  if (question) {
    awaitingConfirm.set(conversationId, subject)
    await stream(run, question)
    run.emit('message.completed', { content: question, quick_replies: [yes, other] })
    run.emit('run.completed', { credits_charged: 0, mode_done: false })
    return
  }
  lastSubject.set(conversationId, subject)
  const n = ++sequence
  const runId = `demo-report-run-${n}`
  startedReports.set(runId, { conversationId, kind: subject.kind, subject: subject.subject })
  run.emit('report.started', { message_id: `demo-report-msg-${n}`, report_id: `demo-report-${n}`, run_id: runId, kind: subject.kind, subject: subject.subject })
  run.emit('run.completed', { credits_charged: 0, report_id: `demo-report-${n}`, mode_done: true })
}

/** Demo builds: the run of a report the report mode started, played as a report card's run. */
export function demoResumeReport(runId: string, options: StreamOptions): Promise<void> {
  const started = startedReports.get(runId)
  if (!started) {
    // Not one of this visit's (the page was reloaded): it cannot be played again.
    options.onEvent({ id: String(++sequence), type: 'run.failed', data: { code: 'INTERRUPTED' } })
    return Promise.resolve()
  }
  startedReports.delete(runId)
  return demoStartReport(started.conversationId, started.kind, started.subject, options)
}

const PLATFORM_WORDS: [string, RegExp][] = [
  ['reddit', /reddit/i],
  ['x', /\bx\b|twitter|推特/i],
  ['linkedin', /linkedin|领英/i],
  ['hn', /hacker ?news|\bhn\b/i],
  ['bluesky', /bluesky/i],
  ['producthunt', /product ?hunt/i],
]
const platformsOf = (text: string) => PLATFORM_WORDS.filter(([, re]) => re.test(text)).map(([p]) => p)

/** The times a sentence names ("每天 8 点", "每周一"), as a monitor offer's. */
function scheduleOf(text: string, zh: boolean): Partial<MonitorOffer> {
  const when = detectSchedule(zh ? `${text}提醒我` : `remind me ${text}`)
  if (!when?.schedule) return {}
  const schedule: Partial<MonitorOffer> = { schedule: when.schedule }
  if (when.hour !== undefined) Object.assign(schedule, { hour: when.hour, minute: when.minute ?? 0 })
  if (when.weekdays) schedule.weekdays = when.weekdays
  if (when.every && RUN_EVERY.includes(when.every)) schedule.every = when.every
  else if (when.schedule === 'hourly' && when.every) {
    // Not an interval monitors run at (task #46 B): the nearest one, and the card says what was asked.
    const every = nearestEvery(when.every)
    if (every === 24) Object.assign(schedule, { schedule: 'daily', hour: 9, minute: 0 })
    else schedule.every = every
    schedule.schedule_asked = zh ? `每 ${when.every} 小时` : `every ${when.every} hours`
  }
  return schedule
}

const PLATFORM_NAMES: Record<string, string> = { x: 'X', reddit: 'Reddit', linkedin: 'LinkedIn', hn: 'Hacker News', bluesky: 'Bluesky', producthunt: 'Product Hunt' }
const pad2 = (n: number) => String(n).padStart(2, '0')

/**
 * Demo builds, rule 13 (2026-12-14): a sentence in Ask AI that names a time, days or platforms changes
 * the latest draft card: the new values, the parts changed, and the reply the program writes from the
 * difference («已把卡片改成每周一 09:00。»; the same as now: «卡片已经是…，没有变化。»). Anything else is
 * not a change of the card.
 */
export function demoCardChange(offer: MonitorOffer, text: string, locale: Locale): { offer: MonitorOffer; changed: string[]; reply: string } | undefined {
  const zh = locale === 'zh'
  if (!/改|换成|加上|去掉|change|make it|switch|add /i.test(text)) return undefined
  const when = scheduleOf(text, zh)
  const platforms = platformsOf(text)
  if (!when.schedule && !platforms.length) return undefined
  const next: MonitorOffer = { ...offer }
  const changed: string[] = []
  const said: string[] = []
  if (when.schedule) {
    delete next.hour
    delete next.minute
    delete next.weekdays
    delete next.every
    Object.assign(next, when)
    const time = `${pad2(next.hour ?? 9)}:${pad2(next.minute ?? 0)}`
    const days = (zh ? ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'])
    const label =
      next.schedule === 'weekly' ? (zh ? `每${(next.weekdays ?? [1]).map((d) => days[d]).join('、')} ${time}` : `every ${(next.weekdays ?? [1]).map((d) => days[d]).join(', ')} at ${time}`)
        : next.schedule === 'hourly' ? (zh ? `每 ${next.every ?? 6} 小时` : `every ${next.every ?? 6} hours`)
          : zh ? `每天 ${time}` : `every day at ${time}`
    if (JSON.stringify([offer.schedule ?? 'daily', offer.hour ?? 9, offer.minute ?? 0, offer.weekdays, offer.every]) !== JSON.stringify([next.schedule, next.hour ?? 9, next.minute ?? 0, next.weekdays, next.every])) changed.push('schedule')
    said.push(label)
  }
  if (platforms.length) {
    next.platforms = [...new Set([...(offer.platforms ?? []), ...platforms])]
    if (next.platforms.length !== (offer.platforms ?? []).length) changed.push('platforms')
    said.push((zh ? '在哪看：' : 'on ') + next.platforms.map((p) => PLATFORM_NAMES[p] ?? p).join(zh ? '、' : ', '))
  }
  const list = said.join(zh ? '；' : '; ')
  if (!changed.length) return { offer, changed, reply: zh ? `卡片已经是${list}，没有变化。` : `The card is already ${list}; nothing changed.` }
  return { offer: next, changed, reply: zh ? `已把卡片改成${list}。` : `Changed the card to ${list}.` }
}

/**
 * Monitor mode: a card prefilled from the description (every day at 09:00 unless it names a time, the
 * connected channels), and the mode is over (run.completed `mode_done`, 2026-12-14 rule 11). Each
 * description brings a new card; an earlier card is never changed by what is said. Nothing to watch
 * named: it asks once what, and the mode goes on. Nothing is charged.
 */
async function demoMonitorMode(run: DemoRun, conversationId: string, content: string, locale: Locale) {
  const zh = locale === 'zh'
  const text = content.trim()
  const watching = recentSubject(text) ?? demoNamed(text) ?? (Array.from(text).length >= 4 ? demoWatchSubject(text) : undefined)
  if (!watching) {
    const question = zh ? '想盯什么？告诉我产品名、网址或者一类产品，比如 notion.com 或 AI 笔记工具。' : 'What should I watch? Tell me a product name, a website or a kind of product, for example notion.com or AI note-taking apps.'
    await stream(run, question)
    run.emit('message.completed', { content: question })
    run.emit('run.completed', { credits_charged: 0 })
    return
  }
  // Task #46 B: each product named is looked up on the web; a site found (or written) goes into its tag.
  const targets = watching.split(' / ').map((name) => {
    const site = KNOWN_PRODUCTS[name.toLowerCase()] ?? GUESSED_PRODUCTS[name.toLowerCase()] ?? (isDomain(name) ? cleanDomain(name) : '')
    return site ? { name: isDomain(name) ? site.split('.')[0] : name, domain: site } : { name }
  })
  for (const [i, target] of targets.entries()) {
    if (!target.domain && !/^[A-Za-z]/.test(target.name)) continue
    const id = `ws_m${i + 1}`
    run.emit('tool.started', { id, tool: 'web_search', detail: '' })
    await run.wait(STEP_MS)
    run.emit('tool.completed', { id, tool: 'web_search', detail: zh ? `${target.name} 官网` : `${target.name} official site`, urls: demoSearchPages(target.name) })
  }
  const offer: MonitorOffer = {
    subject: watching,
    prompt: text,
    ...scheduleOf(text, zh),
    targets,
    keywords: [],
    platforms: platformsOf(text),
    channels: ['email'],
  }
  const messageId = `demo-monitor-offer-${++sequence}`
  rememberDemoCard(conversationId, messageId, offer)
  await run.wait(300)
  run.emit('monitor.offer', { ...offer, message_id: messageId })
  run.emit('run.completed', { credits_charged: 0, message_id: messageId, mode_done: true })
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
    reply: REPLY_PRICE,
    report_analysis: REPORT_PRICE,
    task_cap: TASK_POINT_CAP,
    estimates: Object.fromEntries(REPORT_KINDS.map((kind) => [kind, REPORT_PLANS[kind].estimate])),
    tools: [],
  }
}
