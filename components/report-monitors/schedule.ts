import type { MonitorSchedule } from "@/lib/api/report-monitors"
import type { Dictionary } from "@/lib/i18n/en"

/** The schedule in a few words: "每天 09:30", "每周一 10:00", "每 6 小时". Missing fields take the form's defaults. */
export function describeSchedule(s: Partial<MonitorSchedule> & Pick<MonitorSchedule, "frequency">, w: Dictionary["reportMonitors"]["schedule"]): string {
  const hour = s.hour ?? 9
  const minute = s.minute ?? 0
  if (s.frequency === "hourly") return w.hourly(s.every_hours ?? 24)
  if (s.frequency === "weekly") {
    const days = [...(s.weekdays?.length ? s.weekdays : [1])].sort((a, b) => a - b).map((d) => w.weekdaysShort[d])
    return w.weekly(days.join(w.listJoin), hour, minute)
  }
  return w.daily(hour, minute)
}
