import type { ReactNode } from "react"
import { LocaleProvider } from "@/components/i18n/locale-provider"
import { ChatStoreProvider } from "@/components/workspace/chat-store"
import { QueryProvider } from "@/components/workspace/query-provider"
import { WorkspaceShell } from "@/components/workspace/workspace-shell"
import { getRequestLocale } from "@/lib/i18n/server"

/** Ask AI, Reports and Monitors (and the hidden Trends) share one workspace: the sidebar and chats persist across them. */
export default async function WorkspaceLayout({ children }: { children: ReactNode }) {
  const locale = await getRequestLocale()
  return (
    <LocaleProvider locale={locale}>
      <QueryProvider>
        <ChatStoreProvider>
          <WorkspaceShell>{children}</WorkspaceShell>
        </ChatStoreProvider>
      </QueryProvider>
    </LocaleProvider>
  )
}
