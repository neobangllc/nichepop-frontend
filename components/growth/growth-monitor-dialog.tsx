"use client"

import { useState } from "react"
import { Bell, Clock, Loader2, Mail, Pause, Play, Send, Sparkles } from "lucide-react"
import { toast } from "sonner"
import { ApiErrorNotice } from "@/components/account/ui"
import { useLocale, useT } from "@/components/i18n/locale-provider"
import { PricingModal } from "@/components/pricing-modal"
import { buttonStyles } from "@/components/radar/ui"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import {
  enableGrowthMonitor,
  GROWTH_PENDING_MONITOR_KEY,
  isSubscriptionRequired,
  parsePushTime,
  updateGrowthMonitor,
  type GrowthMonitorChannel,
  type GrowthMonitorState,
} from "@/lib/api/growth"
import { cn } from "@/lib/utils"
import { browserZone } from "@/lib/utils/timezones"

const PUSH_TIME_PRESETS = ["08:00", "09:00", "10:00", "12:00", "18:00", "21:00"] as const

type ChannelPreset = "email" | "feishu" | "both"

function channelsToPreset(channels?: GrowthMonitorChannel[]): ChannelPreset {
  if (!channels || channels.length === 0) return "email"
  const hasEmail = channels.includes("email")
  const hasFeishu = channels.includes("feishu")
  if (hasEmail && hasFeishu) return "both"
  return hasFeishu ? "feishu" : "email"
}

function presetToChannels(preset: ChannelPreset): GrowthMonitorChannel[] {
  if (preset === "both") return ["email", "feishu"]
  return [preset]
}

interface GrowthMonitorDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  monitor: GrowthMonitorState | null
  stageLabel: string
  mixLabel?: string
  onSaved: (monitor: GrowthMonitorState) => void
}

/**
 * 1-step Enable / Edit Growth Monitor modal (#112).
 * Auto-applies the stage strategy (zero keyword forms); only confirms channels + daily push time.
 * Smoothly routes HTTP 402 / SUBSCRIPTION_REQUIRED into the existing free-trial checkout with a
 * return callback to /growth?checkout=success&activate_monitor=1.
 */
export function GrowthMonitorDialog({
  open,
  onOpenChange,
  monitor,
  stageLabel,
  mixLabel,
  onSaved,
}: GrowthMonitorDialogProps) {
  const locale = useLocale()
  const t = useT().growth.monitorModal
  const isEditing = Boolean(monitor && (monitor.enabled || monitor.status === "paused"))

  const [channelPreset, setChannelPreset] = useState<ChannelPreset>(() => channelsToPreset(monitor?.channels))
  const [pushTime, setPushTime] = useState(() => monitor?.time || "09:00")
  const [busy, setBusy] = useState<"" | "save" | "toggle">("")
  const [error, setError] = useState<unknown>(null)
  const [showPricing, setShowPricing] = useState(false)
  const [syncedOpen, setSyncedOpen] = useState(false)

  const timezone = monitor?.timezone || browserZone()

  if (open !== syncedOpen) {
    setSyncedOpen(open)
    if (open) {
      setChannelPreset(channelsToPreset(monitor?.channels))
      setPushTime(monitor?.time || "09:00")
      setError(null)
    }
  }

  const strategySummary =
    monitor?.strategy_summary ||
    t.strategyDefault(stageLabel, mixLabel || (locale === "zh" ? "社媒截流 + 长尾页" : "Social + Long-Tail SEO"))

  const handleSubmit = async () => {
    setBusy("save")
    setError(null)
    const channels = presetToChannels(channelPreset)
    const parsed = parsePushTime(pushTime)
    try {
      const next = isEditing
        ? await updateGrowthMonitor({
            channels,
            time: parsed.time,
            hour: parsed.hour,
            minute: parsed.minute,
            timezone,
          })
        : await enableGrowthMonitor({
            channels,
            time: parsed.time,
            hour: parsed.hour,
            minute: parsed.minute,
            timezone,
            locale,
          })
      toast.success(isEditing ? t.savedToast : t.enabledToast(next.time))
      onSaved(next)
      onOpenChange(false)
    } catch (err) {
      if (!isEditing && isSubscriptionRequired(err)) {
        try {
          window.sessionStorage.setItem(
            GROWTH_PENDING_MONITOR_KEY,
            JSON.stringify({
              channels,
              time: parsed.time,
              hour: parsed.hour,
              minute: parsed.minute,
              timezone,
              locale,
            }),
          )
        } catch {
          // Session storage optional; callback still falls back to 09:00 email.
        }
        onOpenChange(false)
        setShowPricing(true)
        return
      }
      setError(err)
    } finally {
      setBusy("")
    }
  }

  const handleTogglePause = async () => {
    if (!monitor) return
    const nextStatus = monitor.status === "paused" ? "active" : "paused"
    setBusy("toggle")
    setError(null)
    try {
      const next = await updateGrowthMonitor({ status: nextStatus })
      toast.success(nextStatus === "paused" ? t.pausedToast : t.resumedToast)
      onSaved(next)
      onOpenChange(false)
    } catch (err) {
      setError(err)
    } finally {
      setBusy("")
    }
  }

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="radar-theme max-w-lg bg-paper">
          <DialogHeader>
            <div className="mb-1 inline-flex w-fit items-center gap-1.5 rounded-full bg-pear-soft px-3 py-1 text-xs font-semibold text-ink ring-1 ring-pear-deep/40">
              <Bell className="h-3.5 w-3.5" />
              Growth Monitor
            </div>
            <DialogTitle className="text-xl font-semibold text-foreground">
              {isEditing ? t.titleEdit : t.titleEnable}
            </DialogTitle>
            <DialogDescription className="text-sm text-muted-foreground">
              {isEditing ? t.subtitleEdit : t.subtitleEnable}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-5 pt-1">
            {/* Auto-configured strategy callout */}
            <div className="rounded-xl border border-rule bg-paper-2 p-3.5">
              <p className="flex items-center gap-1.5 text-xs font-semibold text-sky-ink">
                <Sparkles className="h-3.5 w-3.5" />
                {t.strategyLabel}
              </p>
              <p className="mt-1.5 text-xs leading-relaxed text-body">{strategySummary}</p>
            </div>

            {/* Push channel selector */}
            <div>
              <p className="mb-2 text-sm font-medium text-foreground">{t.channelsLabel}</p>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { id: "email", label: t.channelEmail, icon: Mail },
                    { id: "feishu", label: t.channelFeishu, icon: Send },
                    { id: "both", label: t.channelBoth, icon: Bell },
                  ] as const
                ).map((option) => {
                  const active = channelPreset === option.id
                  return (
                    <button
                      key={option.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setChannelPreset(option.id)}
                      className={cn(
                        "flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border px-3 py-3 text-xs font-medium transition-colors",
                        active
                          ? "border-sky bg-sky-soft text-sky-ink ring-1 ring-sky/30"
                          : "border-rule bg-raised text-body hover:bg-paper-2 hover:text-foreground",
                      )}
                    >
                      <option.icon className="h-4 w-4" />
                      <span>{option.label}</span>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Daily push time selector */}
            <div>
              <div className="mb-2 flex items-center justify-between gap-2">
                <label htmlFor="growth-monitor-time" className="text-sm font-medium text-foreground">
                  {t.timeLabel}
                </label>
                <span className="text-xs text-muted-foreground">{t.timezoneLabel(timezone)}</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {PUSH_TIME_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    aria-pressed={pushTime === preset}
                    onClick={() => setPushTime(preset)}
                    className={cn(
                      "inline-flex h-9 cursor-pointer items-center gap-1 rounded-full px-3 font-mono text-xs font-medium transition-colors ring-1",
                      pushTime === preset
                        ? "bg-foreground text-background ring-foreground"
                        : "bg-raised text-body ring-rule hover:bg-paper-2",
                    )}
                  >
                    <Clock className="h-3 w-3" />
                    {preset}
                  </button>
                ))}
                <input
                  id="growth-monitor-time"
                  type="time"
                  value={pushTime}
                  onChange={(e) => setPushTime(e.target.value || "09:00")}
                  className="h-9 rounded-full border border-rule-strong bg-raised px-3 font-mono text-xs text-foreground outline-none focus:border-sky focus:ring-2 focus:ring-sky/20"
                />
              </div>
            </div>

            {error != null && <ApiErrorNotice error={error} />}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              {isEditing ? (
                <button
                  type="button"
                  disabled={busy !== ""}
                  onClick={() => void handleTogglePause()}
                  className={cn(buttonStyles.ghost, "h-10 text-xs text-muted-foreground")}
                >
                  {busy === "toggle" ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : monitor?.status === "paused" ? (
                    <Play className="h-3.5 w-3.5" />
                  ) : (
                    <Pause className="h-3.5 w-3.5" />
                  )}
                  {monitor?.status === "paused" ? t.resumeCta : t.pauseCta}
                </button>
              ) : (
                <span />
              )}

              <button
                type="button"
                disabled={busy !== ""}
                onClick={() => void handleSubmit()}
                className={cn(buttonStyles.primary, "h-10 px-5")}
              >
                {busy === "save" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Bell className="h-4 w-4" />}
                {busy === "save" ? (isEditing ? t.saving : t.enabling) : isEditing ? t.saveCta : t.enableCta}
              </button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Smooth 402 / SUBSCRIPTION_REQUIRED free-trial checkout with callback to /growth */}
      <PricingModal
        open={showPricing}
        onOpenChange={setShowPricing}
        title={t.subscriptionNoticeTitle}
        description={t.subscriptionNoticeText}
        checkoutReturnPaths={{
          success: "/growth?checkout=success&activate_monitor=1",
          cancel: "/growth?checkout=cancelled",
        }}
      />
    </>
  )
}
