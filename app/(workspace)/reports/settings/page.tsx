import { redirect } from "next/navigation"

// Report settings moved to Monitors (backend #152): a monitor is what a report watches, when and where it goes.
export default function ReportSettingsRoute() {
  redirect("/monitors")
}
