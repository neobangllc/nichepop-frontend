import { MonitorPage } from "@/components/report-monitors/pages"

export default async function MonitorRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <MonitorPage id={id} />
}
