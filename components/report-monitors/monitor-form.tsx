"use client"
/* Hallmark · genre: playful · macrostructure: workbench · design-system: design.md · designed-as-app */

import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react"
import Link from "next/link"
import { ArrowRight, Check, Loader2, RefreshCw, Sparkles } from "lucide-react"
import { ApiErrorNotice } from "@/components/account/ui"
import { EndTrialDialog, useEndTrialAvailability } from "@/components/account/end-trial-dialog"
import { useLocalizedHref, useT } from "@/components/i18n/locale-provider"
import { TagInput } from "@/components/radar/tag-input"
import { TargetsInput } from "@/components/report-monitors/targets-input"
import { buttonStyles, cardStyles, inputStyles } from "@/components/radar/ui"
import { useMonitorChannelStates } from "@/hooks/use-report-monitors"
import { isNetworkError } from "@/lib/api/client"
import { REPORT_PLATFORMS } from "@/lib/api/daily-reports"
import { EVERY_HOURS, intervalHours, limitCode, MONITOR_CHANNELS, MONITOR_LIMITS, planMonitor, type MonitorSettings } from "@/lib/api/report-monitors"
import type { Locale } from "@/lib/i18n"
import { canChoose, withoutMissing } from "@/lib/monitor-channels"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { cn } from "@/lib/utils"
import { browserZone, timeZones } from "@/lib/utils/timezones"
import { describeSchedule } from "@/components/report-monitors/schedule"
import { scheduleAsked } from "@/lib/data/monitor-offer"
import { planAnswer, readPlanReply } from "@/lib/data/monitor-plan"

const pad = (n: number) => String(n).padStart(2, "0")
const HOURS = Array.from({ length: 24 }, (_, h) => h)
const MINUTES = Array.from({ length: 60 }, (_, m) => m)
/** The pickers look like the form's other fields (inputStyles): same height, border and focus ring. */
const TRIGGER = "h-10 w-full rounded-lg border-radar-border-strong bg-radar-surface text-radar-text shadow-none focus-visible:border-radar-primary focus-visible:ring-3 focus-visible:ring-radar-primary/15"
type ErrorKey = "question" | "plan" | "platforms" | "time" | "channels" | "name"
const ERROR_ORDER: ErrorKey[] = ["question", "plan", "platforms", "time", "channels", "name"]

/**
 * A new monitor: every day at 09:00 in the browser's time zone, by email. Every time field has a
 * value, so switching frequency keeps them.
 */
export function newMonitorSettings(locale: Locale, prefill: Partial<MonitorSettings> = {}): MonitorSettings {
  const settings: MonitorSettings = {
    name: "",
    question: "",
    targets: [],
    keywords: [],
    platforms: ["x", "reddit", "linkedin"],
    locale,
    frequency: "daily",
    hour: 9,
    minute: 0,
    weekdays: [1],
    every_hours: 6,
    timezone: browserZone(),
    channels: ["email"],
  }
  for (const [key, value] of Object.entries(prefill)) if (value !== undefined) (settings as unknown as Record<string, unknown>)[key] = value
  // A saved monitor's interval that monitors no longer run at keeps the form's default; the reader sees it before saving.
  if (!(EVERY_HOURS as readonly number[]).includes(settings.every_hours ?? 0)) settings.every_hours = 6
  return settings
}

/** What is saved: trimmed, and only the chosen frequency's fields. */
export function cleaned(s: MonitorSettings): MonitorSettings {
  return {
    ...s,
    name: s.name?.trim() || undefined,
    question: s.question.trim(),
    weekdays: s.frequency === "weekly" ? s.weekdays : undefined,
    every_hours: s.frequency === "hourly" ? s.every_hours : undefined,
    // Every few hours runs on the hour, counted from midnight: no minute is kept from another frequency.
    minute: s.frequency === "hourly" ? 0 : s.minute,
  }
}

function Required() {
  return (
    <span className="ml-0.5 text-destructive" aria-hidden>
      *
    </span>
  )
}

function Group({ id, title, hint, error, required = false, children }: { id: string; title: string; hint?: string; error?: string; required?: boolean; children: ReactNode }) {
  return (
    <fieldset id={id} className="scroll-mt-32 space-y-3 p-5 sm:p-6 lg:scroll-mt-20" aria-invalid={error ? true : undefined}>
      <legend className="sr-only">{title}</legend>
      <div>
        <p className="text-sm font-semibold text-foreground">
          {title}
          {required && <Required />}
        </p>
        {hint && <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{hint}</p>}
      </div>
      {children}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </fieldset>
  )
}

function Chip({ on, disabled = false, onClick, children }: { on: boolean; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3 text-sm ring-1 transition-colors disabled:cursor-default disabled:opacity-40",
        on ? "bg-foreground font-medium text-background ring-foreground" : "bg-raised text-body ring-rule hover:bg-paper-3",
      )}
    >
      {on && <Check className="h-3.5 w-3.5" />}
      {children}
    </button>
  )
}

/** Where the reader is: saying it, or confirming what the AI made of it. The steps are a real order, so they are numbered. */
function Steps({ current }: { current: 0 | 1 }) {
  const steps = useT().reportMonitors.form.steps
  return (
    <ol className="flex flex-wrap items-center gap-x-3 gap-y-2">
      {steps.map((label, i) => (
        <li key={label} className="flex items-center gap-2" aria-current={i === current ? "step" : undefined}>
          <span
            className={cn(
              "flex h-6 w-6 items-center justify-center rounded-full font-mono text-xs font-medium tabular-nums ring-1",
              i < current ? "bg-mint-soft text-success ring-mint" : i === current ? "bg-ink text-paper ring-ink" : "bg-raised text-ink-3 ring-rule",
            )}
          >
            {i < current ? <Check className="h-3.5 w-3.5" /> : i + 1}
          </span>
          <span className={cn("text-sm", i === current ? "font-semibold text-foreground" : "text-muted-foreground")}>{label}</span>
          {i < steps.length - 1 && <span aria-hidden className="ml-1 hidden h-px w-8 bg-rule sm:block" />}
        </li>
      ))}
    </ol>
  )
}

/**
 * A monitor in two steps. First the reader says what to watch in a sentence and the AI reads it;
 * then they confirm what it will watch (the targets, what to look out for, the platforms), when to send
 * and where. An existing monitor opens on the second step. The page decides what a save does.
 */
export function MonitorForm({
  initial,
  isNew,
  readAtOnce = false,
  planned = false,
  initialAsked,
  minIntervalHours = 1,
  noMonitors = false,
  onSubmit,
  cancelHref,
}: {
  initial: MonitorSettings
  isNew: boolean
  /** The sentence came from Ask AI: the AI reads it right away, and the page opens on what it made of it. */
  readAtOnce?: boolean
  /** The plan comes settled (an Ask AI card's 「更多设置」): the page opens on confirming it. */
  planned?: boolean
  /** A card that runs at another frequency than the one asked for (task #52): said here too. */
  initialAsked?: { text: string }
  /** The plan's fastest schedule. */
  minIntervalHours?: number
  /** The plan includes no monitors at all (no plan yet): a refused save says so, not "all in use". */
  noMonitors?: boolean
  onSubmit: (settings: MonitorSettings) => Promise<void>
  cancelHref: string
}) {
  const dict = useT()
  const hrefOf = useLocalizedHref()
  const t = dict.reportMonitors
  const tf = t.form
  const [s, setS] = useState<MonitorSettings>(initial)
  const [stage, setStage] = useState<"describe" | "confirm">(isNew && !planned ? "describe" : "confirm")
  const [reading, setReading] = useState(false)
  // The AI's reading in a sentence, or that it could not read the sentence.
  const [reply, setReply] = useState<{ summary?: string; failed?: boolean; offline?: boolean } | null>(null)
  // How often the sentence asked for, when monitors cannot run at it (task #46), and the schedule put in its place.
  const [asked, setAsked] = useState<{ text: string; as: MonitorSettings } | null>(initialAsked ? { ...initialAsked, as: initial } : null)
  const [errors, setErrors] = useState<Partial<Record<ErrorKey, string>>>({})
  const [failure, setFailure] = useState<unknown>(null)
  const [limitMessage, setLimitMessage] = useState("")
  const [limitIsCredits, setLimitIsCredits] = useState(false)
  const [endTrialOpen, setEndTrialOpen] = useState(false)
  const canEndTrial = useEndTrialAvailability()
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  // Bumped on every failed save, so the page scrolls to the problem even when it is the same one again.
  const [failedSaves, setFailedSaves] = useState(0)
  const zones = useMemo(() => timeZones(s.timezone), [s.timezone])
  // A channel that cannot deliver is not offered (#57): Feishu without a connected group, email without an address or not subscribed (E9).
  const { states: channelStates, reasons: channelReasons } = useMonitorChannelStates()
  const missingChannels = MONITOR_CHANNELS.filter((channel) => channelStates[channel] === "missing")
  // A new monitor (or one prefilled by Ask AI) drops the channels that cannot deliver, once that is known;
  // nothing takes their place (rule 10). An existing one keeps what it has and says what will not be pushed.
  const [settled, setSettled] = useState(!isNew)
  if (!settled && !Object.values(channelStates).includes("checking")) {
    setSettled(true)
    setS((previous) => ({ ...previous, channels: withoutMissing(previous.channels, channelStates) }))
  }

  const update = (patch: Partial<MonitorSettings>) => {
    setS((previous) => ({ ...previous, ...patch }))
    setSaved(false)
  }
  const toggle = <T,>(list: T[], value: T) => (list.includes(value) ? list.filter((v) => v !== value) : [...list, value])

  /** Asks the AI what the sentence comes down to and moves on to confirming it; a failure still moves on, to fill it in by hand. */
  const read = async () => {
    const question = s.question.trim()
    if (!question) {
      setErrors({ question: tf.errors.question })
      setFailedSaves((n) => n + 1)
      return
    }
    setErrors({})
    setReading(true)
    try {
      const read = readPlanReply(await planMonitor(question, s.locale), s)
      if ("ask" in read) {
        // Nothing to watch yet (task #46): asked in red under the sentence, as the new report dialog does; the form stays as it was.
        setErrors({ question: read.ask })
        setFailedSaves((n) => n + 1)
        return
      }
      update(read.patch)
      setReply({ summary: read.summary })
      setAsked(read.scheduleAsked ? { text: read.scheduleAsked, as: { ...s, ...read.patch } } : null)
    } catch (error) {
      setReply({ failed: true, offline: isNetworkError(error) })
    } finally {
      setReading(false)
    }
    setStage("confirm")
  }

  const check = (): Partial<Record<ErrorKey, string>> => {
    const found: Partial<Record<ErrorKey, string>> = {}
    const question = s.question.trim()
    if (!question) found.question = tf.errors.question
    else if (question.length > MONITOR_LIMITS.question) found.question = tf.errors.questionLong(MONITOR_LIMITS.question)
    if (s.targets.length === 0) found.plan = tf.errors.plan
    if (s.platforms.length === 0) found.platforms = tf.errors.platforms
    if (s.frequency === "weekly" && !s.weekdays?.length) found.time = tf.errors.weekdays
    else if (intervalHours(s) < minIntervalHours) found.time = tf.errors.tooFrequent(minIntervalHours)
    if ((s.name ?? "").trim().length > MONITOR_LIMITS.name) found.name = tf.errors.name(MONITOR_LIMITS.name)
    return found
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (stage === "describe") return void read()
    const found = check()
    setErrors(found)
    setFailure(null)
    setLimitMessage("")
    setLimitIsCredits(false)
    if (Object.keys(found).length > 0) {
      setFailedSaves((n) => n + 1)
      return
    }
    setSaving(true)
    try {
      // What was said is kept as said (task #54): the line under its name is the backend's description, without how often.
      await onSubmit(cleaned(s))
      setSaved(true)
    } catch (error) {
      const limit = limitCode(error)
      if (limit === "TOO_FREQUENT") setErrors({ time: tf.errors.tooFrequent(minIntervalHours) })
      else if (limit === "MONITOR_LIMIT") setLimitMessage(noMonitors ? tf.errors.noMonitors : tf.errors.monitorLimit)
      else if (limit === "INSUFFICIENT_CREDITS") {
        setLimitMessage(tf.errors.noCredits)
        setLimitIsCredits(true)
      }
      else setFailure(error)
      setFailedSaves((n) => n + 1)
    } finally {
      setSaving(false)
    }
  }

  // A sentence handed over by Ask AI is read without another click.
  useEffect(() => {
    if (!readAtOnce || !isNew || !initial.question.trim()) return
    const timer = setTimeout(() => void read(), 0)
    return () => clearTimeout(timer)
    // Once, when the page opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // After a failed save, bring the first problem into view and put the cursor there.
  useEffect(() => {
    if (failedSaves === 0) return
    const first = ERROR_ORDER.find((key) => errors[key])
    const target = document.getElementById(first ? `monitor-field-${first}` : "monitor-save-error")
    if (!target) return
    target.scrollIntoView({ behavior: "smooth", block: "center" })
    target.querySelector<HTMLElement>("textarea, input:not([disabled]), select, button[aria-pressed]")?.focus({ preventScroll: true })
    // Only a new failed save moves the page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [failedSaves])

  const sentence = (
    <textarea
      className={cn(inputStyles, "min-h-28 py-2.5 text-base leading-relaxed")}
      value={s.question}
      maxLength={MONITOR_LIMITS.question}
      aria-required
      aria-label={tf.question}
      onChange={(e) => update({ question: e.target.value })}
      placeholder={tf.questionPlaceholder}
    />
  )

  if (stage === "describe") {
    return (
      <form onSubmit={submit} noValidate className="space-y-5">
        <Steps current={0} />
        <div id="monitor-field-question" className={cn(cardStyles, "scroll-mt-32 space-y-4 p-5 sm:p-6 lg:scroll-mt-20")}>
          <div>
            <p className="text-lg font-semibold tracking-tight text-foreground">
              {tf.question}
              <Required />
            </p>
            <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{tf.questionHint}</p>
          </div>
          {sentence}
          {errors.question && (
            <p role="alert" className="text-sm text-destructive">
              {errors.question}
            </p>
          )}
          <div className="space-y-2">
            <p className="mono-label text-ink-3">{tf.examplesLabel}</p>
            <ul className="space-y-1.5">
              {tf.examples.map((example) => (
                <li key={example}>
                  <button
                    type="button"
                    onClick={() => update({ question: example })}
                    className="w-full cursor-pointer rounded-lg bg-paper-2 px-3 py-2 text-left text-sm text-body ring-1 ring-rule transition-colors hover:bg-sky-soft hover:text-sky-ink hover:ring-sky"
                  >
                    {example}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" disabled={reading} className={cn(buttonStyles.primary, "h-10")}>
            {reading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            {reading ? tf.analyzing : tf.analyze}
            {!reading && <ArrowRight className="btn__arrow h-4 w-4" />}
          </button>
          <Link href={cancelHref} className={cn(buttonStyles.ghost, "h-10")}>
            {t.cancel}
          </Link>
        </div>
      </form>
    )
  }

  const stillAsked = asked && scheduleAsked(asked.text, s, asked.as)
  const scheduleNote = stillAsked ? dict.ask.monitorOffer.scheduleChanged(stillAsked, describeSchedule(s, t.schedule)) : null
  return (
    <form onSubmit={submit} noValidate className="space-y-5">
      {isNew && <Steps current={1} />}

      {/* The sentence, and the AI's reading of it. */}
      <div id="monitor-field-question" className={cn(cardStyles, "scroll-mt-32 space-y-3 p-5 sm:p-6 lg:scroll-mt-20")}>
        <p className="mono-label text-ink-3">{tf.yourSentence}</p>
        {sentence}
        {errors.question && (
          <p role="alert" className="text-sm text-destructive">
            {errors.question}
          </p>
        )}
        <button type="button" onClick={() => void read()} disabled={reading} className={cn(buttonStyles.secondary, "h-9")}>
          {reading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
          {reading ? tf.analyzing : tf.reanalyze}
        </button>
        {/* The AI's answer: its reading, then, when asked for a frequency monitors cannot run at, what it runs at
            instead (task #52: where it is seen at once, not under the time), until the time is changed by hand. */}
        {(reply?.summary || scheduleNote) && (
          <p className="flex items-start gap-2.5 rounded-lg bg-sky-soft px-4 py-3 text-sm leading-relaxed text-foreground">
            <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-sky-ink" />
            {planAnswer(reply?.summary, scheduleNote)}
          </p>
        )}
        {reply?.failed && <p className="rounded-lg bg-warning-soft px-4 py-3 text-sm leading-relaxed text-body">{reply.offline ? tf.planOffline : tf.planFailed}</p>}
      </div>

      {/* What it will watch: the plan to confirm. */}
      <section aria-labelledby="monitor-plan-title">
        <div className="mb-2 px-1">
          <h2 id="monitor-plan-title" className="text-base font-semibold text-foreground">
            {tf.planTitle}
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground">{tf.planHint}</p>
        </div>
        <div className={cn(cardStyles, "divide-y divide-border")}>
          <Group id="monitor-field-plan" required title={tf.targets} hint={tf.targetsHint(MONITOR_LIMITS.targets)} error={errors.plan}>
            <TargetsInput targets={s.targets} placeholder={tf.targetsPlaceholder} onChange={(targets) => update({ targets })} />
          </Group>
          <Group id="monitor-field-keywords" title={tf.keywords} hint={tf.keywordsHint(MONITOR_LIMITS.keywords)}>
            <TagInput values={s.keywords} max={MONITOR_LIMITS.keywords} placeholder={tf.keywordsPlaceholder} normalize={(v) => v.trim().slice(0, MONITOR_LIMITS.keyword)} onChange={(keywords) => update({ keywords })} />
          </Group>
          <Group id="monitor-field-platforms" required title={tf.platforms} error={errors.platforms}>
            <div className="flex flex-wrap gap-2">
              {REPORT_PLATFORMS.map((platform) => (
                <Chip key={platform} on={s.platforms.includes(platform)} onClick={() => update({ platforms: toggle(s.platforms, platform) })}>
                  {dict.dailyReports.platforms[platform]}
                </Chip>
              ))}
            </div>
          </Group>
        </div>
      </section>

      {/* When and where. */}
      <div className={cn(cardStyles, "divide-y divide-border")}>
        <Group id="monitor-field-time" required title={tf.time} hint={[tf.timeHint, minIntervalHours > 1 ? t.fastest(minIntervalHours) : ""].filter(Boolean).join(" ")} error={errors.time}>
          <div className="flex flex-wrap gap-2">
            {(["daily", "weekly", "hourly"] as const).map((frequency) => (
              <Chip key={frequency} on={s.frequency === frequency} onClick={() => update({ frequency })}>
                {tf[frequency]}
              </Chip>
            ))}
          </div>
          {s.frequency === "weekly" && (
            <div className="space-y-1.5">
              <span className="block text-xs text-muted-foreground">{tf.days}</span>
              <div className="flex flex-wrap gap-1.5">
                {t.schedule.weekdaysShort.map((name, day) => (
                  <Chip key={day} on={Boolean(s.weekdays?.includes(day))} onClick={() => update({ weekdays: toggle(s.weekdays ?? [], day).sort((a, b) => a - b) })}>
                    {name}
                  </Chip>
                ))}
              </div>
            </div>
          )}
          <div className="grid gap-4 sm:grid-cols-[minmax(0,13rem)_minmax(0,1fr)]">
            {s.frequency === "hourly" ? (
              <div className="space-y-1.5">
                <span id="monitor-every-label" className="block text-xs text-muted-foreground">{tf.every}</span>
                <Select value={String(s.every_hours ?? 6)} onValueChange={(v) => update({ every_hours: Number(v) })}>
                  <SelectTrigger aria-labelledby="monitor-every-label" className={TRIGGER}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {EVERY_HOURS.map((n) => (
                      <SelectItem key={n} value={String(n)} disabled={n < minIntervalHours}>
                        {tf.everyHours(n)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : (
              <div className="space-y-1.5">
                <span id="monitor-at-label" className="block text-xs text-muted-foreground">{tf.at}</span>
                {/* Hour and minute as two pickers in the form's own style (rule 3: to the minute). */}
                <div className="flex items-center gap-1.5">
                  <Select value={String(s.hour)} onValueChange={(v) => update({ hour: Number(v) })}>
                    <SelectTrigger aria-labelledby="monitor-at-label" aria-label={tf.hourLabel} className={cn(TRIGGER, "tabular-nums")}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="max-h-72">
                      {HOURS.map((h) => (
                        <SelectItem key={h} value={String(h)} className="tabular-nums">
                          {pad(h)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <span aria-hidden className="text-sm font-semibold text-muted-foreground">
                    :
                  </span>
                  <Select value={String(s.minute)} onValueChange={(v) => update({ minute: Number(v) })}>
                    <SelectTrigger aria-label={tf.minuteLabel} className={cn(TRIGGER, "tabular-nums")}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="max-h-72">
                      {MINUTES.map((m) => (
                        <SelectItem key={m} value={String(m)} className="tabular-nums">
                          {pad(m)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            )}
            <div className="space-y-1.5">
              <span id="monitor-zone-label" className="block text-xs text-muted-foreground">{tf.timezone}</span>
              <Select value={s.timezone} onValueChange={(v) => update({ timezone: v })}>
                <SelectTrigger aria-labelledby="monitor-zone-label" className={TRIGGER}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="max-h-72">
                  {zones.map((zone) => (
                    <SelectItem key={zone} value={zone}>
                      {zone}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </Group>

        <Group id="monitor-field-channels" title={tf.channels} hint={tf.channelsHint} error={errors.channels}>
          <div className="flex flex-wrap gap-2">
            {MONITOR_CHANNELS.map((channel) => {
              const on = s.channels.includes(channel)
              return (
                <Chip key={channel} on={on} disabled={!on && !canChoose(channelStates[channel])} onClick={() => update({ channels: toggle(s.channels, channel) })}>
                  {t.channelNames[channel]}
                </Chip>
              )
            })}
          </div>
          {s.channels.length === 0 && <p className="text-xs text-muted-foreground">{t.channelsNone}</p>}
          {missingChannels.map((channel) => {
            const [before, after] = (s.channels.includes(channel) ? tf.channelKept : tf.channelMissing)[channelReasons[channel]]
            return (
              <p key={channel} className="text-xs leading-relaxed text-muted-foreground">
                {before}
                <Link href={`/channels?tab=${channel}`} className="mx-0.5 font-medium text-sky-ink underline decoration-sky/40 underline-offset-4 hover:decoration-sky">
                  {dict.channels.nav}
                </Link>
                {after}
              </p>
            )
          })}
        </Group>

        <Group id="monitor-field-name" title={tf.name} hint={tf.nameHint} error={errors.name}>
          <input className={inputStyles} value={s.name ?? ""} maxLength={MONITOR_LIMITS.name} onChange={(e) => update({ name: e.target.value })} />
        </Group>

        <Group id="monitor-field-language" title={tf.language}>
          <div className="flex flex-wrap gap-2">
            <Chip on={s.locale === "zh"} onClick={() => update({ locale: "zh" })}>
              中文
            </Chip>
            <Chip on={s.locale === "en"} onClick={() => update({ locale: "en" })}>
              English
            </Chip>
          </div>
        </Group>
      </div>

      <div id="monitor-save-error" className="scroll-mt-32 space-y-3 empty:hidden lg:scroll-mt-20">
        {limitMessage && (
          <p role="alert" className="text-sm text-destructive">
            {limitMessage}{" "}
            {limitIsCredits && canEndTrial ? (
              <button type="button" onClick={() => setEndTrialOpen(true)} className="cursor-pointer font-medium text-primary underline hover:text-primary-hover">
                {dict.billing.endTrial.triggerForCredits}
              </button>
            ) : (
              <Link href={hrefOf("/pricing")} className="font-medium underline">
                {t.upgrade}
              </Link>
            )}
          </p>
        )}
        {failure != null && <ApiErrorNotice error={failure} />}
      </div>
      <EndTrialDialog
        open={endTrialOpen}
        onOpenChange={setEndTrialOpen}
        onSuccess={() => {
          setLimitMessage("")
          setLimitIsCredits(false)
        }}
      />

      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={saving || reading} className={cn(buttonStyles.primary, "h-10")}>
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          {saving ? tf.saving : isNew ? tf.create : tf.save}
        </button>
        <Link href={cancelHref} className={cn(buttonStyles.ghost, "h-10")}>
          {t.cancel}
        </Link>
        {saved && !isNew && (
          <p role="status" className="inline-flex items-center gap-1 text-sm text-success">
            <Check className="h-4 w-4" />
            {tf.saved}
          </p>
        )}
      </div>
    </form>
  )
}
