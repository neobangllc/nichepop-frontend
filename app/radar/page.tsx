import { redirect } from "next/navigation"

export const dynamic = "force-dynamic"

// Radar became Trends, which is hidden for now: send readers to Ask AI.
export default function RadarRedirect() {
  redirect("/ask")
}
