import { ReportPage } from "@/components/daily-reports/pages"

export default async function SingleReportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <ReportPage id={id} />
}
