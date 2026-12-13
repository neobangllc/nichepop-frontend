import { createAppLayout } from "@/lib/i18n/app-layout"

const { generateMetadata, Layout } = createAppLayout((t) => t.adminCosts)

export { generateMetadata }
export default Layout
