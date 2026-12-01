import { redirect } from "next/navigation"

// A monitor's page is its settings; its reports are in Reports (backend #152).
export default async function MonitorRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  redirect(`/monitors/${encodeURIComponent(id)}/edit`)
}
