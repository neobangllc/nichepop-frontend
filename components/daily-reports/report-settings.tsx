"use client"

import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react"
import { useRouter } from "next/navigation"
import { Check, Loader2, Plus, X } from "lucide-react"
import { ApiErrorNotice } from "@/components/account/ui"
import { useLocale, useT } from "@/components/i18n/locale-provider"
import { Toggle } from "@/components/radar/form"
import { TagInput } from "@/components/radar/tag-input"
import { buttonStyles, cardStyles, inputStyles } from "@/components/radar/ui"
import { ErrorState, LoadingState } from "@/components/workspace/resource-states"
import { useReportConfig } from "@/hooks/use-daily-reports"
import {
  FAKE_ONLY_PLATFORMS,
  invalidField,
  REPORT_LIMITS,
  REPORT_PLATFORMS,
  saveReportConfig,
  type ReportConfig,
  type ReportPlatform,
  type ReportSettings,
  type SuggestedSettings,
} from "@/lib/api/daily-reports"
import type { Locale } from "@/lib/i18n"
import { cn } from "@/lib/utils"
import { cleanDomain } from "@/lib/utils/domain"
import { DomainSuggest } from "./domain-suggest"
import { formatMoment } from "./report-frame"

const LANGUAGES = ["en", "ja", "es", "de", "fr", "pt", "ko", "zh"]
const HOURS = Array.from({ length: 24 }, (_, h) => h)
const FALLBACK_ZONES = ["UTC", "Asia/Shanghai", "Asia/Tokyo", "Asia/Singapore", "Europe/London", "Europe/Berlin", "America/New_York", "America/Los_Angeles"]

type ErrorKey = "brand" | "competitors" | "keywords" | "platforms" | "languages" | "timezone" | "other"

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

function defaults(locale: Locale): ReportSettings {
  return {
    brand: { name: "", domain: "", description: "" },
    competitors: [{ name: "", domain: "" }, { name: "", domain: "" }],
    keywords: [],
    platforms: ["x", "reddit", "linkedin"],
    post_languages: ["en"],
    locale,
    frequency: "daily",
    hour: 9,
    weekday: 1,
    timezone: browserZone(),
    paused: false,
  }
}

/** Which group a 400's `data.field` points at, e.g. `competitors[1].name` → competitors. */
function errorKeyOf(field: string): ErrorKey {
  if (field.startsWith("brand")) return "brand"
  if (field.startsWith("competitors")) return "competitors"
  if (field.startsWith("keywords")) return "keywords"
  if (field.startsWith("platforms")) return "platforms"
  if (field.startsWith("post_languages")) return "languages"
  if (field.startsWith("timezone")) return "timezone"
  return "other"
}

/** The same rules as the API (backend docs/daily-reports.md), so most mistakes show before saving. */
function check(s: ReportSettings): ErrorKey | null {
  const brand = s.brand.name.trim()
  if (!brand || brand.length > REPORT_LIMITS.brandName) return "brand"
  const names = s.competitors.map((c) => c.name.trim().toLowerCase())
  const [minC, maxC] = REPORT_LIMITS.competitors
  if (names.length < minC || names.length > maxC || names.some((n) => !n) || new Set(names).size !== names.length || names.includes(brand.toLowerCase())) return "competitors"
  const [minK, maxK] = REPORT_LIMITS.keywords
  if (s.keywords.length < minK || s.keywords.length > maxK || s.keywords.some((k) => k.length > REPORT_LIMITS.keyword)) return "keywords"
  if (s.platforms.length === 0) return "platforms"
  const [minL, maxL] = REPORT_LIMITS.languages
  if (s.post_languages.length < minL || s.post_languages.length > maxL) return "languages"
  if (!s.timezone) return "timezone"
  return null
}

/** What the API is sent: trimmed, empty optional fields left out. */
function cleaned(s: ReportSettings): ReportSettings {
  const optional = (value?: string) => (value && value.trim() ? value.trim() : undefined)
  return {
    ...s,
    brand: { name: s.brand.name.trim(), domain: optional(s.brand.domain && cleanDomain(s.brand.domain)), description: optional(s.brand.description) },
    competitors: s.competitors.map((c) => ({ name: c.name.trim(), domain: optional(c.domain && cleanDomain(c.domain)) })),
    weekday: s.frequency === "weekly" ? s.weekday ?? 1 : undefined,
  }
}

/**
 * The form with a suggestion filled in (backend #93): the site's brand, competitors, keywords,
 * platforms and languages; the schedule, report language and pause stay as they were. Competitors
 * get empty rows up to the minimum, so a site with one known competitor asks for another.
 */
export function withSuggestion(s: ReportSettings, suggested: SuggestedSettings): ReportSettings {
  const competitors = suggested.competitors.slice(0, REPORT_LIMITS.competitors[1]).map((c) => ({ name: c.name, domain: c.domain ?? "" }))
  while (competitors.length < REPORT_LIMITS.competitors[0]) competitors.push({ name: "", domain: "" })
  const platforms = suggested.platforms.filter((p) => REPORT_PLATFORMS.includes(p))
  const languages = suggested.post_languages.slice(0, REPORT_LIMITS.languages[1])
  return {
    ...s,
    brand: { name: suggested.brand.name, domain: suggested.brand.domain ?? s.brand.domain ?? "", description: suggested.brand.description ?? "" },
    competitors,
    keywords: suggested.keywords.slice(0, REPORT_LIMITS.keywords[1]),
    platforms: platforms.length > 0 ? platforms : s.platforms,
    post_languages: languages.length > 0 ? languages : s.post_languages,
  }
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

function SettingsForm({ saved, onSaved }: { saved: ReportConfig | null; onSaved: (config: ReportConfig, first: boolean) => void }) {
  const t = useT().dailyReports
  const ts = t.settings
  const locale = useLocale()
  const first = saved === null
  const [s, setS] = useState<ReportSettings>(() => {
    if (!saved) return defaults(locale)
    const settings = { ...defaults(locale), ...saved.settings }
    // The API answers weekday 0 for daily reports: switching to weekly then starts on Monday, not Sunday.
    return saved.settings.frequency === "weekly" ? settings : { ...settings, weekday: 1 }
  })
  const [errorKey, setErrorKey] = useState<ErrorKey | null>(null)
  const [failure, setFailure] = useState<unknown>(null)
  const [saving, setSaving] = useState(false)
  const [savedAt, setSavedAt] = useState<ReportConfig | null>(null)
  // Bumped on every failed save, so the page scrolls to the problem even when it is the same one again.
  const [failedSaves, setFailedSaves] = useState(0)
  const zones = useMemo(() => timeZones(s.timezone), [s.timezone])
  // Why each suggested competitor (by name) and platform, shown until the reader changes them.
  const [reasons, setReasons] = useState<{ competitors: Record<string, string>; platforms: Partial<Record<ReportPlatform, string>> }>({ competitors: {}, platforms: {} })

  const applySuggestion = (suggested: SuggestedSettings) => {
    setS((previous) => withSuggestion(previous, suggested))
    setReasons({
      competitors: Object.fromEntries(suggested.competitors.filter((c) => c.reason).map((c) => [c.name.toLowerCase(), c.reason as string])),
      platforms: suggested.platform_reasons ?? {},
    })
    setErrorKey(null)
    setFailure(null)
    setSavedAt(null)
  }

  const update = (patch: Partial<ReportSettings>) => {
    setS((previous) => ({ ...previous, ...patch }))
    setSavedAt(null)
  }
  const errorOf = (key: ErrorKey) => (errorKey === key ? ts.errors[key] : undefined)
  const toggle = <T,>(list: T[], value: T) => (list.includes(value) ? list.filter((v) => v !== value) : [...list, value])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const problem = check(s)
    setErrorKey(problem)
    setFailure(null)
    if (problem) {
      setFailedSaves((n) => n + 1)
      return
    }
    setSaving(true)
    try {
      const config = await saveReportConfig(cleaned(s))
      setSavedAt(config)
      onSaved(config, first)
    } catch (error) {
      const field = invalidField(error)
      if (field) setErrorKey(errorKeyOf(field))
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
    const input = target.querySelector<HTMLElement>("input:not([disabled]), select, button[aria-pressed]")
    input?.focus({ preventScroll: true })
    // Only a new failed save moves the page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [failedSaves])

  const [minC, maxC] = REPORT_LIMITS.competitors

  return (
    <div className="space-y-5">
      {first && <DomainSuggest locale={s.locale} initialDomain={s.brand.domain} onSuggested={applySuggestion} />}
      <form onSubmit={submit} noValidate className="space-y-5">
        <div className={cn(cardStyles, "divide-y divide-border")}>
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

          <Group id="report-field-competitors" required title={ts.competitors} hint={ts.competitorsHint} error={errorOf("competitors")}>
            <ul className="space-y-2">
              {s.competitors.map((c, i) => (
                <li key={i} className="space-y-1">
                  <div className="flex items-center gap-2">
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
                  </div>
                  {reasons.competitors[c.name.trim().toLowerCase()] && <p className="px-1 text-xs text-muted-foreground">{reasons.competitors[c.name.trim().toLowerCase()]}</p>}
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

          <Group id="report-field-keywords" required title={ts.keywords} hint={ts.keywordsHint} error={errorOf("keywords")}>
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
            {s.platforms.some((p) => reasons.platforms[p]) && (
              <ul className="space-y-0.5 text-xs text-muted-foreground">
                {s.platforms
                  .filter((p) => reasons.platforms[p])
                  .map((p) => (
                    <li key={p}>
                      {t.platforms[p]} · {reasons.platforms[p]}
                    </li>
                  ))}
              </ul>
            )}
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

          <Group id="report-field-timezone" title={ts.schedule} error={errorOf("timezone")}>
            <div className="flex flex-wrap gap-2">
              <Chip on={s.frequency === "daily"} onClick={() => update({ frequency: "daily" })}>
                {ts.daily}
              </Chip>
              <Chip on={s.frequency === "weekly"} onClick={() => update({ frequency: "weekly", weekday: s.weekday ?? 1 })}>
                {ts.weekly}
              </Chip>
            </div>
            <div className="grid gap-4 sm:grid-cols-[minmax(0,10rem)_minmax(0,10rem)_minmax(0,1fr)]">
              {s.frequency === "weekly" && (
                <label className="block space-y-1.5">
                  <span className="block text-xs text-muted-foreground">{ts.on}</span>
                  <select className={cn(inputStyles, "pr-8")} value={s.weekday ?? 1} onChange={(e) => update({ weekday: Number(e.target.value) })}>
                    {t.weekdays.map((name, day) => (
                      <option key={day} value={day}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label className="block space-y-1.5">
                <span className="block text-xs text-muted-foreground">{ts.at}</span>
                <select className={cn(inputStyles, "pr-8")} value={s.hour} onChange={(e) => update({ hour: Number(e.target.value) })}>
                  {HOURS.map((h) => (
                    <option key={h} value={h}>
                      {String(h).padStart(2, "0")}:00
                    </option>
                  ))}
                </select>
              </label>
              <label className={cn("block space-y-1.5", s.frequency !== "weekly" && "sm:col-span-2")}>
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
          </Group>

          {!first && (
            <div className="flex items-center justify-between gap-4 p-5">
              <div>
                <p className="text-sm font-semibold text-foreground">{ts.pausedLabel}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">{ts.pausedHint}</p>
              </div>
              <Toggle checked={Boolean(s.paused)} onChange={(paused) => update({ paused })} label={ts.pausedLabel} />
            </div>
          )}
        </div>

        <div id="report-save-error" className="scroll-mt-32 space-y-3 empty:hidden lg:scroll-mt-20">
          {errorKey === "other" && (
            <p role="alert" className="text-sm text-destructive">
              {ts.errors.other}
            </p>
          )}
          {failure != null && <ApiErrorNotice error={failure} />}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" disabled={saving} className={cn(buttonStyles.primary, "h-10")}>
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            {saving ? ts.saving : first ? ts.saveFirst : ts.save}
          </button>
          {savedAt && !first && (
            <p role="status" className="inline-flex items-center gap-1 text-sm text-success">
              <Check className="h-4 w-4" />
              {ts.saved}
              {savedAt.next_run_at && !savedAt.settings.paused && <span className="text-muted-foreground"> {t.nextRun(formatMoment(savedAt.next_run_at, locale))}</span>}
            </p>
          )}
        </div>
      </form>
    </div>
  )
}

/** /reports/settings: the first set-up and every later change. */
export function ReportSettingsPage() {
  const t = useT().dailyReports.settings
  const router = useRouter()
  const config = useReportConfig()

  if (config.error) return <ErrorState error={config.error} onRetry={() => void config.reload()} />
  if (config.loading) return <LoadingState />

  return (
    <div className="space-y-5">
      <p className="text-sm text-muted-foreground">{config.data ? t.intro : t.introFirst}</p>
      <SettingsForm
        // A fresh form for another account or after the first save.
        key={config.data?.id ?? "new"}
        saved={config.data}
        onSaved={(_, first) => {
          // The first save queues the first report: watch it arrive on /reports.
          if (first) router.push("/reports")
        }}
      />
    </div>
  )
}
