import { EditMonitorPage } from "@/components/report-monitors/pages"

export default async function EditMonitorRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <EditMonitorPage id={id} />
}
