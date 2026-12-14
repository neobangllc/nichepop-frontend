import type { MonitorSchedule } from "@/lib/api/report-monitors"
import type { Dictionary } from "@/lib/i18n/en"
import { foreignZone } from "../../lib/utils/timezones"

/**
 * The schedule in a few words: "每天 09:30", "每周一 10:00", "每 6 小时". Missing fields take the form's defaults.
 * With `here` (the browser's zone), a daily or weekly time in another zone says which: "每周二 08:30（America/New_York）".
 */
export function describeSchedule(
  s: Partial<MonitorSchedule> & Pick<MonitorSchedule, "frequency"> & { timezone?: string },
  w: Dictionary["reportMonitors"]["schedule"],
  here?: string,
): string {
  const hour = s.hour ?? 9
  const minute = s.minute ?? 0
  if (s.frequency === "hourly") return w.hourly(s.every_hours ?? 24)
  const zone = here === undefined ? null : foreignZone(s.timezone, here)
  let text: string
  if (s.frequency === "weekly") {
    const days = [...(s.weekdays?.length ? s.weekdays : [1])].sort((a, b) => a - b).map((d) => w.weekdaysShort[d])
    text = w.weekly(days.join(w.listJoin), hour, minute)
  } else {
    text = w.daily(hour, minute)
  }
  return zone ? w.inZone(text, zone) : text
}
