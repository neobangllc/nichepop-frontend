import { MonitorRunPage } from "@/components/report-monitors/pages"

export default async function MonitorRunRoute({ params }: { params: Promise<{ id: string; runId: string }> }) {
  const { id, runId } = await params
  return <MonitorRunPage id={id} runId={runId} />
}
