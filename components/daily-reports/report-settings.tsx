"use client"

import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react"
import Link from "next/link"
import { Check, Loader2, Plus, X } from "lucide-react"
import { ApiErrorNotice } from "@/components/account/ui"
import { useLocale, useT } from "@/components/i18n/locale-provider"
import { TagInput } from "@/components/radar/tag-input"
import { buttonStyles, cardStyles, inputStyles } from "@/components/radar/ui"
import {
  EVERY_HOURS,
  FAKE_ONLY_PLATFORMS,
  invalidField,
  REPORT_CHANNELS,
  REPORT_LIMITS,
  REPORT_PLATFORMS,
  type ReportPlatform,
  type ReportSettings,
} from "@/lib/api/daily-reports"
import { limitCode, limitsOf } from "@/lib/api/report-monitors"
import { intervalHours } from "@/lib/data/monitor-schedule"
import type { Locale } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import { cleanDomain } from "@/lib/utils/domain"
import { formatMoment } from "./report-frame"

const LANGUAGES = ["en", "ja", "es", "de", "fr", "pt", "ko", "zh"]
const HOURS = Array.from({ length: 24 }, (_, h) => h)
const FALLBACK_ZONES = ["UTC", "Asia/Shanghai", "Asia/Tokyo", "Asia/Singapore", "Europe/London", "Europe/Berlin", "America/New_York", "America/Los_Angeles"]

type ErrorKey = "name" | "question" | "brand" | "competitors" | "keywords" | "platforms" | "languages" | "schedule" | "channels" | "timezone" | "other"

function browserZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
  } catch {
    return "UTC"
  }
}

function timeZones(current: string): string[] {
  let zones: string[] = FALLBACK_ZONES
  try {
    const all = (Intl as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.("timeZone")
    if (all && all.length > 0) zones = all
  } catch {
    // Older browsers: the short list.
  }
  return zones.includes(current) ? zones : [current, ...zones]
}

/** A new monitor's settings. Every schedule field has a value, so switching frequency keeps them; `cleaned` sends only the chosen one's. */
export function defaults(locale: Locale): ReportSettings {
  return {
    name: "",
    question: "",
    brand: { name: "", domain: "", description: "" },
    competitors: [{ name: "", domain: "" }, { name: "", domain: "" }],
    keywords: [],
    platforms: ["x", "reddit", "linkedin"],
    post_languages: ["en"],
    locale,
    frequency: "daily",
    hour: 9,
    weekdays: [1],
    every_hours: 6,
    hours: [9, 18],
    timezone: browserZone(),
    channels: ["email"],
  }
}

/** Which group a 400's `data.field` points at, e.g. `competitors[1].name` → competitors. */
function errorKeyOf(field: string): ErrorKey {
  if (field === "name") return "name"
  if (field === "question") return "question"
  if (["frequency", "hour", "weekday", "weekdays", "every_hours", "hours"].includes(field)) return "schedule"
  if (field.startsWith("channels")) return "channels"
  if (field.startsWith("brand")) return "brand"
  if (field.startsWith("competitors")) return "competitors"
  if (field.startsWith("keywords")) return "keywords"
  if (field.startsWith("platforms")) return "platforms"
  if (field.startsWith("post_languages")) return "languages"
  if (field.startsWith("timezone")) return "timezone"
  return "other"
}

/** The same rules as the API (backend docs/daily-reports.md, docs/report-monitors.md), so most mistakes show before saving. */
function check(s: ReportSettings, minIntervalHours: number): ErrorKey | null {
  if ((s.name ?? "").trim().length > REPORT_LIMITS.brandName) return "name"
  const question = (s.question ?? "").trim()
  if (question.length > REPORT_LIMITS.question) return "question"
  const brand = s.brand.name.trim()
  if (!brand || brand.length > REPORT_LIMITS.brandName) return "brand"
  const names = s.competitors.map((c) => c.name.trim().toLowerCase())
  // A question says what to watch: competitors and keywords may be left out.
  const [minC, maxC] = question ? [0, REPORT_LIMITS.competitors[1]] : REPORT_LIMITS.competitors
  if (names.length < minC || names.length > maxC || names.some((n) => !n) || new Set(names).size !== names.length || names.includes(brand.toLowerCase())) return "competitors"
  const [minK, maxK] = question ? [0, REPORT_LIMITS.keywords[1]] : REPORT_LIMITS.keywords
  if (s.keywords.length < minK || s.keywords.length > maxK || s.keywords.some((k) => k.length > REPORT_LIMITS.keyword)) return "keywords"
  if (s.platforms.length === 0) return "platforms"
  const [minL, maxL] = REPORT_LIMITS.languages
  if (s.post_languages.length < minL || s.post_languages.length > maxL) return "languages"
  if (s.frequency === "weekly" && !s.weekdays?.length) return "schedule"
  if (s.frequency === "custom" && !s.hours?.length) return "schedule"
  if (intervalHours(s) < minIntervalHours) return "schedule"
  if (!s.timezone) return "timezone"
  return null
}

/** What the API is sent: trimmed, empty optional fields and other frequencies' fields left out. */
function cleaned(s: ReportSettings): ReportSettings {
  const optional = (value?: string) => (value && value.trim() ? value.trim() : undefined)
  const schedule: Partial<ReportSettings> = { weekday: undefined, weekdays: undefined, every_hours: undefined, hours: undefined }
  if (s.frequency === "weekly") schedule.weekdays = s.weekdays
  if (s.frequency === "hourly") schedule.every_hours = s.every_hours
  if (s.frequency === "custom") Object.assign(schedule, { weekdays: s.weekdays, hours: s.hours })
  return {
    ...s,
    ...schedule,
    name: optional(s.name),
    question: optional(s.question),
    brand: { name: s.brand.name.trim(), domain: optional(s.brand.domain && cleanDomain(s.brand.domain)), description: optional(s.brand.description) },
    competitors: s.competitors.map((c) => ({ name: c.name.trim(), domain: optional(c.domain && cleanDomain(c.domain)) })),
    // Paused has its own calls (pause / resume).
    paused: undefined,
  }
}

/** A saved monitor's settings in the form: weekly ones from before #152 carry one weekday. */
export function formSettings(saved: ReportSettings, locale: Locale): ReportSettings {
  const base = defaults(locale)
  const settings = { ...base, ...saved, name: saved.name ?? "", question: saved.question ?? "", channels: saved.channels ?? ["email"] }
  if (!saved.weekdays?.length) settings.weekdays = saved.frequency === "weekly" ? [saved.weekday ?? 1] : base.weekdays
  if (!saved.every_hours) settings.every_hours = base.every_hours
  if (!saved.hours?.length) settings.hours = base.hours
  return settings
}

/** Marks a field the form cannot be saved without. */
function Required() {
  return (
    <span className="ml-0.5 text-destructive" aria-hidden>
      *
    </span>
  )
}

function Group({ id, title, hint, error, required = false, children }: { id?: string; title: string; hint?: string; error?: string; required?: boolean; children: ReactNode }) {
  return (
    <fieldset id={id} className="scroll-mt-32 space-y-3 p-5 lg:scroll-mt-20" aria-invalid={error ? true : undefined}>
      <legend className="sr-only">{title}</legend>
      <div className="flex items-baseline justify-between gap-4">
        <p className="text-sm font-semibold text-foreground">
          {title}
          {required && <Required />}
        </p>
        {hint && <p className="text-right text-xs text-muted-foreground">{hint}</p>}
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

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3 text-sm ring-1 transition-colors",
        on ? "bg-foreground font-medium text-background ring-foreground" : "bg-card text-body ring-rule hover:bg-paper-3",
      )}
    >
      {on && <Check className="h-3.5 w-3.5" />}
      {children}
    </button>
  )
}


const sorted = (list: number[]) => [...list].sort((a, b) => a - b)

/** What a save answers: when the monitor runs next. */
export interface SavedMonitor {
  next_run_at?: string
  paused?: boolean
}

/**
 * A monitor's settings (backend #152): what it watches, when it runs and where its reports go.
 * The page decides what a save does (create, update, or the first report config).
 */
export function MonitorSettingsForm({
  initial,
  isNew,
  submitLabel,
  minIntervalHours = 1,
  onSubmit,
  onSaved,
}: {
  initial: ReportSettings
  isNew: boolean
  submitLabel: string
  /** The plan's fastest frequency. */
  minIntervalHours?: number
  onSubmit: (settings: ReportSettings) => Promise<SavedMonitor>
  onSaved?: (saved: SavedMonitor) => void
}) {
  const dict = useT()
  const t = dict.dailyReports
  const ts = t.settings
  const tm = dict.reportMonitors
  const tf = tm.form
  const locale = useLocale()
  const [s, setS] = useState<ReportSettings>(initial)
  const [errorKey, setErrorKey] = useState<ErrorKey | null>(null)
  const [failure, setFailure] = useState<unknown>(null)
  const [limitMessage, setLimitMessage] = useState<string>("")
  const [saving, setSaving] = useState(false)
  const [savedAt, setSavedAt] = useState<SavedMonitor | null>(null)
  // Bumped on every failed save, so the page scrolls to the problem even when it is the same one again.
  const [failedSaves, setFailedSaves] = useState(0)
  const zones = useMemo(() => timeZones(s.timezone), [s.timezone])
  const question = (s.question ?? "").trim()

  const update = (patch: Partial<ReportSettings>) => {
    setS((previous) => ({ ...previous, ...patch }))
    setSavedAt(null)
  }
  const scheduleError = intervalHours(s) < minIntervalHours ? tf.planFastest(minIntervalHours) : tf.errors.schedule
  const errorOf = (key: ErrorKey) => {
    if (errorKey !== key) return undefined
    if (key === "schedule") return scheduleError
    if (key === "name" || key === "question" || key === "channels") return tf.errors[key]
    return ts.errors[key as keyof typeof ts.errors]
  }
  const toggle = <T,>(list: T[], value: T) => (list.includes(value) ? list.filter((v) => v !== value) : [...list, value])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const problem = check(s, minIntervalHours)
    setErrorKey(problem)
    setFailure(null)
    setLimitMessage("")
    if (problem) {
      setFailedSaves((n) => n + 1)
      return
    }
    setSaving(true)
    try {
      const saved = await onSubmit(cleaned(s))
      setSavedAt(saved)
      onSaved?.(saved)
    } catch (error) {
      const field = invalidField(error)
      const limit = limitCode(error)
      if (field) setErrorKey(errorKeyOf(field))
      else if (limit === "TOO_FREQUENT") setErrorKey("schedule")
      else if (limit === "MONITOR_LIMIT") setLimitMessage(tf.errors.monitorLimit(limitsOf(error)?.monitors ?? 0))
      else if (limit === "INSUFFICIENT_CREDITS") setLimitMessage(tf.errors.noCredits)
      else setFailure(error)
      setFailedSaves((n) => n + 1)
    } finally {
      setSaving(false)
    }
  }

  // After a failed save, bring the first problem into view and put the cursor there.
  useEffect(() => {
    if (failedSaves === 0) return
    const target = document.getElementById(errorKey && errorKey !== "other" ? `report-field-${errorKey}` : "report-save-error")
    if (!target) return
    target.scrollIntoView({ behavior: "smooth", block: "center" })
    const input = target.querySelector<HTMLElement>("input:not([disabled]), textarea, select, button[aria-pressed]")
    input?.focus({ preventScroll: true })
    // Only a new failed save moves the page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [failedSaves])

  const [minC, maxC] = question ? [0, REPORT_LIMITS.competitors[1]] : REPORT_LIMITS.competitors

  return (
    <form onSubmit={submit} noValidate className="space-y-5">
      <div className={cn(cardStyles, "divide-y divide-border")}>
        <Group id="report-field-name" title={tf.name} hint={tf.nameHint} error={errorOf("name")}>
          <input className={inputStyles} value={s.name ?? ""} maxLength={REPORT_LIMITS.brandName} onChange={(e) => update({ name: e.target.value })} placeholder={s.brand.name || "PagePulse"} />
        </Group>

        <Group id="report-field-question" title={tf.question} hint={tf.questionHint} error={errorOf("question")}>
          <textarea
            className={cn(inputStyles, "min-h-20 py-2")}
            value={s.question ?? ""}
            maxLength={REPORT_LIMITS.question}
            onChange={(e) => update({ question: e.target.value })}
            placeholder={tf.questionPlaceholder}
          />
        </Group>

        <Group id="report-field-brand" required title={ts.brand} error={errorOf("brand")}>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1.5">
              <span className="text-xs text-muted-foreground">
                {ts.brandName}
                <Required />
              </span>
              <input className={inputStyles} value={s.brand.name} maxLength={REPORT_LIMITS.brandName} onChange={(e) => update({ brand: { ...s.brand, name: e.target.value } })} placeholder="PagePulse" />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs text-muted-foreground">{ts.brandDomain}</span>
              <input className={inputStyles} value={s.brand.domain ?? ""} onChange={(e) => update({ brand: { ...s.brand, domain: e.target.value } })} placeholder="pagepulse.dev" inputMode="url" />
            </label>
          </div>
          <label className="block space-y-1.5">
            <span className="text-xs text-muted-foreground">{ts.brandDescription}</span>
            <input className={inputStyles} value={s.brand.description ?? ""} onChange={(e) => update({ brand: { ...s.brand, description: e.target.value } })} />
          </label>
        </Group>

        <Group id="report-field-competitors" required={!question} title={ts.competitors} hint={question ? `0–${maxC}` : ts.competitorsHint} error={errorOf("competitors")}>
          <ul className="space-y-2">
            {s.competitors.map((c, i) => (
              <li key={i} className="flex items-center gap-2">
                <input
                  className={cn(inputStyles, "min-w-0 flex-1")}
                  aria-label={`${ts.competitorName} ${i + 1}`}
                  aria-required
                  placeholder={`${ts.competitorName} *`}
                  value={c.name}
                  onChange={(e) => update({ competitors: s.competitors.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })}
                />
                <input
                  className={cn(inputStyles, "min-w-0 flex-1")}
                  aria-label={`${ts.competitorDomain} ${i + 1}`}
                  placeholder={ts.competitorDomain}
                  inputMode="url"
                  value={c.domain ?? ""}
                  onChange={(e) => update({ competitors: s.competitors.map((x, j) => (j === i ? { ...x, domain: e.target.value } : x)) })}
                />
                <button
                  type="button"
                  aria-label={ts.remove}
                  disabled={s.competitors.length <= minC}
                  onClick={() => update({ competitors: s.competitors.filter((_, j) => j !== i) })}
                  className="shrink-0 cursor-pointer rounded-md p-2 text-muted-foreground hover:bg-paper-3 hover:text-foreground disabled:cursor-default disabled:opacity-30"
                >
                  <X className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
          {s.competitors.length < maxC && (
            <button type="button" onClick={() => update({ competitors: [...s.competitors, { name: "", domain: "" }] })} className={cn(buttonStyles.ghost, "h-8 px-2")}>
              <Plus className="h-4 w-4" />
              {ts.addCompetitor}
            </button>
          )}
        </Group>

        <Group id="report-field-keywords" required={!question} title={ts.keywords} hint={ts.keywordsHint} error={errorOf("keywords")}>
          <TagInput values={s.keywords} onChange={(keywords) => update({ keywords })} max={REPORT_LIMITS.keywords[1]} placeholder={ts.keywordsPlaceholder} normalize={(v) => v.trim().slice(0, REPORT_LIMITS.keyword)} />
        </Group>

        <Group id="report-field-platforms" required title={ts.platforms} error={errorOf("platforms")}>
          <div className="flex flex-wrap gap-2">
            {REPORT_PLATFORMS.map((p: ReportPlatform) => (
              <Chip key={p} on={s.platforms.includes(p)} onClick={() => update({ platforms: toggle(s.platforms, p) })}>
                {t.platforms[p]}
                {FAKE_ONLY_PLATFORMS.includes(p) && <span className="text-xs opacity-70">· {ts.testOnly}</span>}
              </Chip>
            ))}
          </div>
        </Group>

        <Group id="report-field-languages" required title={ts.languages} hint={ts.languagesHint} error={errorOf("languages")}>
          <div className="flex flex-wrap gap-2">
            {LANGUAGES.map((code) => {
              const on = s.post_languages.includes(code)
              const full = !on && s.post_languages.length >= REPORT_LIMITS.languages[1]
              return (
                <Chip key={code} on={on} onClick={() => !full && update({ post_languages: toggle(s.post_languages, code) })}>
                  {t.languageNames[code] ?? code}
                </Chip>
              )
            })}
          </div>
        </Group>

        <Group title={ts.reportLanguage} hint={ts.reportLanguageHint}>
          <div className="flex flex-wrap gap-2">
            <Chip on={s.locale === "zh"} onClick={() => update({ locale: "zh" })}>
              中文
            </Chip>
            <Chip on={s.locale === "en"} onClick={() => update({ locale: "en" })}>
              English
            </Chip>
          </div>
        </Group>

        <Group id="report-field-schedule" title={ts.schedule} hint={minIntervalHours > 1 ? tm.fastest(minIntervalHours) : undefined} error={errorOf("schedule")}>
          <div className="flex flex-wrap gap-2">
            {(["daily", "weekly", "hourly", "custom"] as const).map((frequency) => (
              <Chip key={frequency} on={s.frequency === frequency} onClick={() => update({ frequency })}>
                {frequency === "daily" ? ts.daily : frequency === "weekly" ? ts.weekly : tf[frequency]}
              </Chip>
            ))}
          </div>
          {(s.frequency === "weekly" || s.frequency === "custom") && (
            <div className="space-y-1.5">
              <span className="block text-xs text-muted-foreground">
                {tf.days}
                {s.frequency === "custom" && ` · ${tf.daysAll}`}
              </span>
              <div className="flex flex-wrap gap-1.5">
                {tm.scheduleWords.weekdaysShort.map((name, day) => (
                  <Chip key={day} on={Boolean(s.weekdays?.includes(day))} onClick={() => update({ weekdays: sorted(toggle(s.weekdays ?? [], day)) })}>
                    {name}
                  </Chip>
                ))}
              </div>
            </div>
          )}
          {s.frequency === "custom" && (
            <div className="space-y-1.5">
              <span className="block text-xs text-muted-foreground">{tf.times}</span>
              <div className="grid grid-cols-6 gap-1.5 sm:grid-cols-8">
                {HOURS.map((h) => (
                  <Chip key={h} on={Boolean(s.hours?.includes(h))} onClick={() => update({ hours: sorted(toggle(s.hours ?? [], h)) })}>
                    {tf.hour(h)}
                  </Chip>
                ))}
              </div>
            </div>
          )}
          <div className="grid gap-4 sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)]">
            {(s.frequency === "daily" || s.frequency === "weekly") && (
              <label className="block space-y-1.5">
                <span className="block text-xs text-muted-foreground">{ts.at}</span>
                <select className={cn(inputStyles, "pr-8")} value={s.hour} onChange={(e) => update({ hour: Number(e.target.value) })}>
                  {HOURS.map((h) => (
                    <option key={h} value={h}>
                      {tf.hour(h)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {s.frequency === "hourly" && (
              <label className="block space-y-1.5">
                <span className="block text-xs text-muted-foreground">{tf.every}</span>
                <select className={cn(inputStyles, "pr-8")} value={s.every_hours ?? 6} onChange={(e) => update({ every_hours: Number(e.target.value) })}>
                  {EVERY_HOURS.map((n) => (
                    <option key={n} value={n} disabled={n < minIntervalHours}>
                      {tf.everyHours(n)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label id="report-field-timezone" className={cn("block space-y-1.5", s.frequency === "custom" && "sm:col-span-2")}>
              <span className="block text-xs text-muted-foreground">{ts.timezone}</span>
              <select className={cn(inputStyles, "pr-8")} value={s.timezone} onChange={(e) => update({ timezone: e.target.value })}>
                {zones.map((zone) => (
                  <option key={zone} value={zone}>
                    {zone}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {errorKey === "timezone" && (
            <p role="alert" className="text-sm text-destructive">
              {ts.errors.timezone}
            </p>
          )}
        </Group>

        <Group id="report-field-channels" title={tf.channels} hint={tf.channelsHint} error={errorOf("channels")}>
          <div className="flex flex-wrap gap-2">
            {REPORT_CHANNELS.map((channel) => (
              <Chip key={channel} on={Boolean(s.channels?.includes(channel))} onClick={() => update({ channels: toggle(s.channels ?? [], channel) })}>
                {tf.channelNames[channel]}
              </Chip>
            ))}
          </div>
          {s.channels?.length === 0 && <p className="text-xs text-muted-foreground">{tm.channelsNone}</p>}
          {s.channels?.includes("feishu") && <p className="text-xs text-muted-foreground">{tf.feishuHint}</p>}
        </Group>
      </div>

      <div id="report-save-error" className="scroll-mt-32 space-y-3 empty:hidden lg:scroll-mt-20">
        {errorKey === "other" && (
          <p role="alert" className="text-sm text-destructive">
            {ts.errors.other}
          </p>
        )}
        {limitMessage && (
          <p role="alert" className="text-sm text-destructive">
            {limitMessage}{" "}
            <Link href="/pricing" className="font-medium underline">
              {tm.upgrade}
            </Link>
          </p>
        )}
        {failure != null && <ApiErrorNotice error={failure} />}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={saving} className={cn(buttonStyles.primary, "h-10")}>
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          {saving ? ts.saving : submitLabel}
        </button>
        {savedAt && !isNew && (
          <p role="status" className="inline-flex items-center gap-1 text-sm text-success">
            <Check className="h-4 w-4" />
            {ts.saved}
            {savedAt.next_run_at && !savedAt.paused && <span className="text-muted-foreground"> {tm.nextRun(formatMoment(savedAt.next_run_at, locale))}</span>}
          </p>
        )}
      </div>
    </form>
  )
}
