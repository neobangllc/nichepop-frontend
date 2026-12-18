"use client"

import { Fragment, useEffect, useState, type ReactNode } from "react"
import Link from "next/link"
import { ArrowRight, CalendarClock, Clock, SlidersHorizontal, Sparkles } from "lucide-react"
import { useLocale, useT } from "@/components/i18n/locale-provider"
import { TagInput } from "@/components/radar/tag-input"
import { cleaned } from "@/components/report-monitors/monitor-form"
import { TargetsInput } from "@/components/report-monitors/targets-input"
import { describeSchedule } from "@/components/report-monitors/schedule"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { useMonitorCacheActions, useFeishuBinding, useMonitorChannelStates, useReportMonitors } from "@/hooks/use-report-monitors"
import type { MonitorOffer } from "@/lib/api/agent"
import { REPORT_PLATFORMS, type ReportPlatform } from "@/lib/api/daily-reports"
import { createMonitor, EVERY_HOURS, limitCode, MONITOR_CHANNELS, MONITOR_LIMITS, type MonitorChannel, type MonitorFrequency, type MonitorSettings } from "@/lib/api/report-monitors"
import { isMade, monitorPrefillHref, offerMonitorOf, offerSettings, settingsPrefill, type MadeMonitor, type OfferMonitor } from "@/lib/data/ask-intents"
import { applyCardEdit, monitorCardProblem, offerFromSettings, scheduleAsked, type CardPart, type MonitorCardProblem, type MonitorPart } from "@/lib/data/monitor-offer"
import { targetLabel } from "@/lib/data/monitor-targets"
import { canChoose, channelsLine, withoutMissing } from "@/lib/monitor-channels"
import { feishuBroken } from "@/lib/feishu-checks"
import { ChannelsUnset } from "@/components/report-monitors/channels-unset"
import { cn } from "@/lib/utils"
import { browserZone } from "@/lib/utils/timezones"

const pad = (n: number) => String(n).padStart(2, "0")
const HOURS = Array.from({ length: 24 }, (_, h) => h)
const MINUTES = Array.from({ length: 12 }, (_, i) => i * 5)
const CHIP = "h-7 flex-none rounded-full border border-border px-2.5 text-xs first:rounded-full last:rounded-full data-[variant=outline]:border-l data-[state=on]:border-transparent data-[state=on]:bg-foreground data-[state=on]:text-background"
const SELECT = "h-8 rounded-lg px-2.5 text-xs shadow-none"

/**
 * Saving a card's changes on its message (task #52, the page's useCardDrafts): `save` a moment after
 * the last change, `flush` what waits now, `failed` when the last save did not go through.
 */
export interface CardDrafts {
  save: (settings: MonitorSettings, offer: MonitorOffer) => void
  flush: () => Promise<void>
  failed: boolean
  retry: () => void
}

/**
 * The card to confirm a monitor (monitor_offer). It is only a way in (rule 1 of monitors): the
 * monitor, once made, is its own thing. While none is made it is a draft (tagged so) and every part of
 * it can be changed here by hand (2026-12-11): what it watches, the keywords, where, how often and
 * where results go. Every draft in the chat stays so, the latest or not, each on its own: on the web
 * nothing said in the chat changes a card (2026-12-14, rule 11). The changes stay on this page (not
 * saved: a reload shows the analyst's draft). 「建监控」 makes it at once with what
 * the card says (POST /reports/monitors with the card's `offer_message_id`); 「更多设置」 opens the new
 * monitor form prefilled with it. A refusal (all the plan's monitors in use, too often, no points) is
 * said on the card, which keeps waiting. Once a monitor was made from it the card shows that monitor
 * as the backend has it; once that monitor is deleted, the card is as if none was made (task #52,
 * owner 2026-12-16): it shows its saved draft, to change and make again. What the reader changes on it
 * is saved on its message (`onDraft`, task #52): it shows so after switching chats, a reload, or on
 * another device.
 */
export function MonitorOfferCard({
  offer,
  offerMessageId,
  monitor,
  readOnly,
  edit,
  onCreated,
  onUpgrade,
  initialSettings,
  signInFirst,
  drafts,
  lit,
}: {
  offer: MonitorOffer
  offerMessageId?: string
  /** The monitor made from it was just changed by a sentence in Ask AI (task #54): those parts light up. */
  lit?: { n: number; changed: MonitorPart[]; live?: boolean }
  /** Saving what is changed on the card (task #52); absent: the changes stay on this page. */
  drafts?: CardDrafts
  /** Changed by a sentence in Ask AI (rule 13): which parts, and a count so each change is applied once. */
  edit?: { n: number; changed: CardPart[] }
  monitor: OfferMonitor | null
  readOnly?: boolean
  /** A monitor was made from the card: it shows it from now on. */
  onCreated: (monitor: OfferMonitor) => void
  onUpgrade: () => void
  /** What the card shows to start with instead of the analyst's draft (a guest's card as they left it). */
  initialSettings?: MonitorSettings
  /**
   * Signed out (2026-12-15): 「建监控」 and 「更多设置」 make nothing and go nowhere; they hand over what the
   * card says, and the sign-in dialog opens. Absent for a signed-in reader.
   */
  signInFirst?: (settings: MonitorSettings) => void
}) {
  // Made, and still there: the monitor as it is now (task #54), never the card's own draft.
  if (isMade(monitor)) return <MadeMonitorCard monitor={monitor} fallbackName={offer.subject} lit={lit} />

  // None made, or the one made was deleted: the card as it was before, its saved draft (task #52), or how
  // the monitor was when it was deleted (task #54: the backend writes that back on the card too).
  const last = monitor && "deleted" in monitor ? monitor.last : undefined
  return <MonitorDraft offer={offer} offerMessageId={offerMessageId} edit={edit} readOnly={readOnly} onCreated={onCreated} onUpgrade={onUpgrade} initialSettings={initialSettings ?? last?.settings} signInFirst={signInFirst} drafts={drafts} />
}

/**
 * A monitor already made, as it is now (task #54): its name and state, what it watches, the keywords,
 * where, how often and where results go, and the way to its page. What a sentence in Ask AI just changed
 * lights up for a moment, as on a draft. An older snapshot (`partial`) knows only its schedule and state.
 */
export function MadeMonitorCard({ monitor, fallbackName, lit }: { monitor: MadeMonitor; fallbackName?: string; lit?: { n: number; changed: MonitorPart[]; live?: boolean } }) {
  const dict = useT()
  const t = dict.ask.monitorOffer
  const tm = dict.reportMonitors
  // Lit once per change: one changed before the card was drawn (read with the chat) does not light; one
  // that came with the card in this visit (shown under its reply) does.
  const [seen, setSeen] = useState(lit?.live ? 0 : lit?.n ?? 0)
  const [glow, setGlow] = useState<MonitorPart[]>([])
  if (lit && lit.n !== seen) {
    setSeen(lit.n)
    setGlow(lit.changed)
  }
  useEffect(() => {
    if (!glow.length) return
    const timer = setTimeout(() => setGlow([]), 2000)
    return () => clearTimeout(timer)
  }, [glow])
  const glows = (part: MonitorPart) => glow.includes(part)
  const s = monitor.settings
  const paused = monitor.status === "paused"
  // A chosen channel that cannot deliver says so after its name, as on the monitors list: "邮件 · 未订阅", "飞书 · 未连接" (E9).
  const { states: channelStates, reasons: channelReasons } = useMonitorChannelStates()
  const line = channelsLine(s.channels, channelStates, feishuBroken(useFeishuBinding().data))
  const channelLabel = (c: MonitorChannel) => (channelStates[c] === "missing" ? `${tm.channelNames[c]} · ${tm.issueState[channelReasons[c]]}` : tm.channelNames[c])
  // The tag says the state only; why it is paused is on the monitor's page.
  const state = paused ? tm.status.paused : tm.status.active
  const schedule = describeSchedule(s, tm.schedule, browserZone())
  const link = (
    <Button asChild variant="secondary" size="sm" className="shrink-0">
      <Link href={`/monitors/${encodeURIComponent(monitor.id)}`}>
        {t.toMonitor}
        <ArrowRight className="size-3.5" />
      </Link>
    </Button>
  )
  const head = (
    <p className="flex min-w-0 flex-wrap items-center gap-2">
      <span className={cn("min-w-0 truncate rounded-md text-sm font-semibold text-foreground transition-colors duration-500", glows("name") && "bg-primary-soft px-1 text-primary")}>{monitor.name || fallbackName}</span>
      <StateTag>{t.made}</StateTag>
      <span className={cn("shrink-0 rounded-md px-1.5 py-0.5 text-xs font-medium", paused ? "bg-muted text-muted-foreground" : "bg-mint-soft text-success")}>{state}</span>
    </p>
  )

  if (monitor.partial) {
    return (
      <Card className="flex-col gap-3 py-0 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          {head}
          <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
            <Clock className="size-3" />
            {schedule}
          </p>
        </div>
        {link}
      </Card>
    )
  }

  return (
    <Card className="gap-0 py-0 p-4">
      <div className="mb-3">{head}</div>
      <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] items-start gap-x-3 gap-y-2.5 text-sm">
        <Row label={t.targets} lit={glows("targets")} still>
          <Chips values={s.targets.map(targetLabel)} />
        </Row>
        <Row label={t.keywords} lit={glows("keywords")} still>
          {s.keywords.length ? <Chips values={s.keywords} /> : <span className="text-muted-foreground">{t.none}</span>}
        </Row>
        {/* What it looks out for (task #54): changed in Ask AI too, so it shows here; none made, no line. */}
        {s.description && (
          <Row label={t.focus} lit={glows("description")} still>
            <span className="block min-w-0 break-words [overflow-wrap:anywhere] text-foreground">{s.description}</span>
          </Row>
        )}
        <Row label={t.platforms} lit={glows("platforms")} still>
          <span className="text-foreground">{s.platforms.map((p) => dict.dailyReports.platforms[p]).join(t.join)}</span>
        </Row>
        <Row label={t.frequency} lit={glows("schedule")} still>
          <span className="text-foreground">{schedule}</span>
        </Row>
        <Row label={t.channels} lit={glows("channels")} still>
          {/* Neither can deliver: one sentence (batch 12-18 rule 3); none chosen: 「暂无推送渠道」. */}
          {line === "unset" ? (
            <ChannelsUnset />
          ) : line === "none" ? (
            <span className="text-muted-foreground">{t.noChannels}</span>
          ) : (
            // A chosen channel that cannot deliver keeps its state and opens where to fix it (rule 3).
            <span className="text-foreground">
              {s.channels.map((c, i) => (
                <Fragment key={c}>
                  {i > 0 && t.join}
                  {channelStates[c] === "missing" ? (
                    <Link href={`/channels?tab=${c}`} className="text-warning underline decoration-warning/40 underline-offset-4 hover:decoration-warning">
                      {channelLabel(c)}
                    </Link>
                  ) : (
                    channelLabel(c)
                  )}
                </Fragment>
              ))}
            </span>
          )}
        </Row>
      </div>
      <div className="mt-4">{link}</div>
    </Card>
  )
}

/** A made monitor's targets or keywords, as the draft's tags look, not to be changed here. */
function Chips({ values }: { values: string[] }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {values.map((value, i) => (
        <span key={`${value}-${i}`} className="inline-flex max-w-full items-center truncate rounded-md bg-subtle px-2 py-0.5 text-xs text-foreground ring-1 ring-border">
          {value}
        </span>
      ))}
    </div>
  )
}

/** The card's state once a monitor is made from it: 「已建」 (2026-12-15: a card not built yet carries no tag). */
function StateTag({ children }: { children: ReactNode }) {
  return <span className="shrink-0 rounded-md bg-primary-soft px-1.5 py-0.5 text-xs font-medium text-primary">{children}</span>
}

function MonitorDraft({
  offer,
  offerMessageId,
  edit,
  readOnly,
  onCreated,
  onUpgrade,
  initialSettings,
  signInFirst,
  drafts,
}: {
  offer: MonitorOffer
  offerMessageId?: string
  edit?: { n: number; changed: CardPart[] }
  readOnly?: boolean
  onCreated: (monitor: OfferMonitor) => void
  onUpgrade: () => void
  initialSettings?: MonitorSettings
  signInFirst?: (settings: MonitorSettings) => void
  drafts?: CardDrafts
}) {
  const dict = useT()
  const locale = useLocale()
  const t = dict.ask.monitorOffer
  const tm = dict.reportMonitors
  const tf = tm.form
  const [s, setS] = useState<MonitorSettings>(() => initialSettings ?? offerSettings(offer, locale, browserZone()))
  // New values from the backend. Changed by a sentence in Ask AI (rule 13): only the parts it changed
  // take them, what the reader changed by hand stays, and those parts light up for a moment. Otherwise
  // (the chat read again, e.g. changed from Feishu): the card starts afresh on what the backend has.
  const [seen, setSeen] = useState({ n: edit?.n ?? 0, offer: JSON.stringify(offer) })
  const [lit, setLit] = useState<{ parts: CardPart[]; n: number } | null>(null)
  const offerKey = JSON.stringify(offer)
  // The card's own changes, as saved on its message (task #52): coming back as the offer, they change nothing here.
  const [own, setOwn] = useState<string[]>([])
  if (edit && edit.n !== seen.n) {
    setSeen({ n: edit.n, offer: offerKey })
    setS((previous) => applyCardEdit(previous, offerSettings(offer, locale, browserZone()), edit.changed))
    setLit({ parts: edit.changed, n: edit.n })
  } else if (offerKey !== seen.offer) {
    setSeen({ n: edit?.n ?? 0, offer: offerKey })
    if (!own.includes(offerKey)) setS(offerSettings(offer, locale, browserZone()))
  } else if (!edit && seen.n !== 0) {
    // Read again with the chat (no change counted any more): the next change, counted from 1, is still one.
    setSeen({ n: 0, offer: offerKey })
  }
  useEffect(() => {
    if (!lit) return
    const timer = setTimeout(() => setLit(null), 2000)
    return () => clearTimeout(timer)
  }, [lit])
  const glows = (part: CardPart) => Boolean(lit?.parts.includes(part))
  const [problem, setProblem] = useState<MonitorCardProblem | null>(null)
  const [saving, setSaving] = useState(false)
  const list = useReportMonitors()
  const limits = list.fresh ? list.data?.limits : undefined
  const minInterval = limits?.min_interval_hours ?? 1
  const { onMonitorCreated } = useMonitorCacheActions()
  // A channel that cannot deliver is not offered (rule 8): dropped once that is known, as on the form; nothing takes its place.
  const { states: channelStates, reasons: channelReasons } = useMonitorChannelStates()
  const [settled, setSettled] = useState(false)
  if (!settled && !Object.values(channelStates).includes("checking")) {
    setSettled(true)
    setS((previous) => ({ ...previous, channels: withoutMissing(previous.channels, channelStates) }))
  }
  const update = (patch: Partial<MonitorSettings>) => {
    const next = { ...s, ...patch }
    setS(next)
    setProblem(null)
    // Saved as the card's draft (task #52), once the card could be made as it is; until then it stays here.
    if (drafts && !monitorCardProblem(next, minInterval)) {
      const saved = offerFromSettings(offer, next, offerSettings(offer, locale, browserZone()))
      setOwn((before) => [...before.slice(-9), JSON.stringify(saved)])
      drafts.save(next, saved)
    }
  }

  const build = async () => {
    if (readOnly || saving) return
    if (signInFirst) return signInFirst(s)
    const found = monitorCardProblem(s, minInterval)
    if (found) return setProblem(found)
    setProblem(null)
    setSaving(true)
    try {
      // A change still waiting to be saved goes first: the card's draft is what the monitor was made from.
      await drafts?.flush()
      const created = await createMonitor(cleaned(s), { offerMessageId })
      onMonitorCreated(created)
      onCreated(offerMonitorOf(created))
    } catch (error) {
      setProblem({ code: limitCode(error) ?? "failed" })
    } finally {
      setSaving(false)
    }
  }

  const words =
    problem &&
    (problem.code === "MONITOR_LIMIT"
      ? limits?.monitors === 0
        ? tf.errors.noMonitors
        : tf.errors.monitorLimit
      : problem.code === "TOO_FREQUENT"
        ? tf.errors.tooFrequent(minInterval)
        : problem.code === "INSUFFICIENT_CREDITS"
          ? tf.errors.noCredits
          : problem.code === "failed"
            ? t.failed
            : tf.errors[problem.code])
  const missing = MONITOR_CHANNELS.filter((channel) => channelStates[channel] === "missing")
  const line = channelsLine(s.channels, channelStates, feishuBroken(useFeishuBinding().data))
  // Asked for a frequency monitors cannot run at: the card says what it runs at instead, until changed by hand.
  const asked = scheduleAsked(offer.schedule_asked, s, offerSettings(offer, locale, s.timezone))

  return (
    <div className="space-y-2">
      <Card className="gap-0 py-0 p-4">
        <p className="mb-3 text-sm font-semibold text-foreground">{t.newTitle}</p>
        {/* Asked for a frequency monitors cannot run at (task #52): said where it is seen at once, as the AI's
            answer on the new monitor form, until the time is changed by hand. */}
        {asked && (
          <p className="mb-3 flex items-start gap-2 rounded-lg bg-primary-soft px-3 py-2 text-sm leading-relaxed text-foreground">
            <Sparkles className="mt-0.5 size-3.5 shrink-0 text-primary" />
            {t.scheduleChanged(asked, describeSchedule(s, tm.schedule))}
          </p>
        )}
        <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] items-start gap-x-3 gap-y-3 text-sm">
          <Row label={t.targets} invalid={problem?.code === "plan"} lit={glows("targets")}>
            <TargetsInput disabled={readOnly} targets={s.targets} placeholder={t.targetsPlaceholder} onChange={(targets) => update({ targets })} />
          </Row>
          <Row label={t.keywords} lit={glows("keywords")}>
            <TagInput disabled={readOnly} values={s.keywords} max={MONITOR_LIMITS.keywords} placeholder={t.keywordsPlaceholder} normalize={(v) => v.trim().slice(0, MONITOR_LIMITS.keyword)} onChange={(keywords) => update({ keywords })} />
          </Row>
          <Row label={t.platforms} invalid={problem?.code === "platforms"} lit={glows("platforms")}>
            <ToggleGroup type="multiple" variant="outline" size="sm" value={s.platforms} disabled={readOnly} onValueChange={(platforms) => update({ platforms: REPORT_PLATFORMS.filter((p) => platforms.includes(p)) as ReportPlatform[] })} className="flex-wrap gap-1.5" aria-label={t.platforms}>
              {REPORT_PLATFORMS.map((platform) => (
                <ToggleGroupItem key={platform} value={platform} className={CHIP}>
                  {dict.dailyReports.platforms[platform]}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </Row>
          <Row label={t.frequency} invalid={problem?.code === "weekdays"} lit={glows("schedule")}>
            <Schedule s={s} minInterval={minInterval} disabled={readOnly} onChange={update} />
          </Row>
          <Row label={t.channels} lit={glows("channels")}>
            <ToggleGroup type="multiple" variant="outline" size="sm" value={s.channels} disabled={readOnly} onValueChange={(channels) => update({ channels: MONITOR_CHANNELS.filter((c) => channels.includes(c)) })} className="flex-wrap gap-1.5" aria-label={t.channels}>
              {MONITOR_CHANNELS.map((channel) => (
                <ToggleGroupItem key={channel} value={channel} disabled={!s.channels.includes(channel) && !canChoose(channelStates[channel])} className={CHIP}>
                  {tm.channelNames[channel]}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            {line === "unset" && <ChannelsUnset className="mt-1 block text-xs" />}
            {line === "none" && <p className="mt-1 text-xs text-muted-foreground">{t.noChannels}</p>}
            {line !== "unset" && missing.map((channel: MonitorChannel) => (
              <p key={channel} className="mt-1 text-xs text-muted-foreground">
                {t.channelMissing[channelReasons[channel]]} ·{" "}
                <Link href={`/channels?tab=${channel}`} className="font-medium text-primary hover:text-primary-hover">
                  {t.channelFix[channelReasons[channel]]}
                </Link>
              </p>
            ))}
          </Row>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-2">
          <Button size="sm" loading={saving} disabled={readOnly} onClick={() => void build()}>
            <CalendarClock className="size-3.5" />
            {t.build}
          </Button>
          <Button asChild variant="secondary" size="sm" disabled={readOnly || saving}>
            <Link
              href={monitorPrefillHref(settingsPrefill(s, offerMessageId, asked))}
              onClick={(event) => {
                if (!signInFirst) return
                event.preventDefault()
                signInFirst(s)
              }}
            >
              <SlidersHorizontal className="size-3.5" />
              {t.more}
            </Link>
          </Button>
          <span className="text-xs text-muted-foreground">{t.runCost(limits?.run_credits ?? 5)}</span>
        </div>
        {drafts?.failed && <DraftNotSaved onRetry={drafts.retry} />}
        {words && (
          <p role="alert" className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-destructive">
            {words}
            {(problem?.code === "MONITOR_LIMIT" || problem?.code === "TOO_FREQUENT" || problem?.code === "INSUFFICIENT_CREDITS") && (
              <button type="button" onClick={onUpgrade} className="cursor-pointer font-medium text-primary hover:text-primary-hover">
                {problem.code === "INSUFFICIENT_CREDITS" ? dict.ask.getPoints : t.upgrade}
              </button>
            )}
          </p>
        )}
      </Card>
    </div>
  )
}

/** The card's changes did not reach the backend (task #52): said on it, never dropped quietly; tried again on a click. */
export function DraftNotSaved({ onRetry }: { onRetry: () => void }) {
  const ta = useT().ask
  return (
    <p role="alert" className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-destructive">
      {ta.draftNotSaved}
      <button type="button" onClick={onRetry} className="cursor-pointer font-medium text-primary hover:text-primary-hover">
        {ta.draftRetry}
      </button>
    </p>
  )
}

/** A line of the card; `lit`: just changed by a sentence in Ask AI (rule 13), shown for a moment. */
function Row({ label, invalid, lit, still, children }: { label: string; invalid?: boolean; lit?: boolean; still?: boolean; children: ReactNode }) {
  return (
    <>
      <span className={cn(still ? "pt-0.5" : "pt-1.5", "text-muted-foreground transition-colors duration-500", invalid && "text-destructive", lit && "font-medium text-primary")}>{label}</span>
      <div className={cn("-mx-1.5 min-w-0 rounded-md px-1.5 transition-colors duration-500", lit && "bg-primary-soft")} data-lit={lit ? "" : undefined}>
        {children}
      </div>
    </>
  )
}

/** How often, on one line: the frequency, then the time (or the interval), and the days of a weekly one. */
function Schedule({ s, minInterval, disabled, onChange }: { s: MonitorSettings; minInterval: number; disabled?: boolean; onChange: (patch: Partial<MonitorSettings>) => void }) {
  const tm = useT().reportMonitors
  const tf = tm.form
  // The card's minutes come in fives; one the analyst set off the grid (15:32) stays a choice.
  const minutes = MINUTES.includes(s.minute) ? MINUTES : [...MINUTES, s.minute].sort((a, b) => a - b)
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <Select value={s.frequency} disabled={disabled} onValueChange={(v) => onChange({ frequency: v as MonitorFrequency })}>
          <SelectTrigger size="sm" className={cn(SELECT, "w-auto")} aria-label={tf.time}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(["daily", "weekly", "hourly"] as const).map((frequency) => (
              <SelectItem key={frequency} value={frequency}>
                {tf[frequency]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {s.frequency === "hourly" ? (
          <Select value={String(s.every_hours ?? 6)} disabled={disabled} onValueChange={(v) => onChange({ every_hours: Number(v) })}>
            <SelectTrigger size="sm" className={cn(SELECT, "w-auto")} aria-label={tf.every}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {EVERY_HOURS.map((n) => (
                <SelectItem key={n} value={String(n)} disabled={n < minInterval}>
                  {tf.everyHours(n)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <>
            <Select value={String(s.hour)} disabled={disabled} onValueChange={(v) => onChange({ hour: Number(v) })}>
              <SelectTrigger size="sm" className={cn(SELECT, "w-auto tabular-nums")} aria-label={tf.hourLabel}>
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
            <span aria-hidden className="text-xs font-semibold text-muted-foreground">
              :
            </span>
            <Select value={String(s.minute)} disabled={disabled} onValueChange={(v) => onChange({ minute: Number(v) })}>
              <SelectTrigger size="sm" className={cn(SELECT, "w-auto tabular-nums")} aria-label={tf.minuteLabel}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="max-h-72">
                {minutes.map((m) => (
                  <SelectItem key={m} value={String(m)} className="tabular-nums">
                    {pad(m)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </>
        )}
      </div>
      {s.frequency === "weekly" && (
        <ToggleGroup type="multiple" variant="outline" size="sm" value={(s.weekdays ?? []).map(String)} disabled={disabled} onValueChange={(days) => onChange({ weekdays: days.map(Number).sort((a, b) => a - b) })} className="flex-wrap gap-1" aria-label={tf.days}>
          {tm.schedule.weekdaysShort.map((name, day) => (
            <ToggleGroupItem key={day} value={String(day)} className={CHIP}>
              {name}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      )}
    </div>
  )
}
