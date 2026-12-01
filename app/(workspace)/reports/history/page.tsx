import { redirect } from "next/navigation"

// The list of reports is /reports itself.
export default function ReportHistoryPage() {
  redirect("/reports")
}
