"use client"

import Link from "next/link"
import { useState, type FormEvent, type ReactNode } from "react"
import { ShieldAlert, ShieldCheck } from "lucide-react"
import LoginDialog from "@/components/LoginDialog"
import { ApiErrorNotice } from "@/components/account/ui"
import { useT } from "@/components/i18n/locale-provider"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import { useAdminAccess } from "@/hooks/use-admin-access"
import { loginAdmin } from "@/lib/api"
import { writeSession } from "@/lib/auth"

function AdminPasswordLoginForm({ onSuccess }: { onSuccess?: () => void }) {
  const t = useT().adminCosts.gate
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState("")

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    if (!email.trim() || !password) return
    setSubmitting(true)
    setError("")
    try {
      const session = await loginAdmin(email.trim(), password)
      writeSession(session)
      setPassword("")
      onSuccess?.()
    } catch {
      setError(t.loginFailed)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <div className="space-y-1.5">
        <Label htmlFor="admin-email">{t.emailLabel}</Label>
        <Input
          id="admin-email"
          type="email"
          autoComplete="username"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder={t.emailPlaceholder}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="admin-password">{t.passwordLabel}</Label>
        <Input
          id="admin-password"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder={t.passwordPlaceholder}
        />
      </div>
      <Button type="submit" loading={submitting} className="w-full">
        {submitting ? t.signingIn : t.signInAdmin}
      </Button>
    </form>
  )
}

export function AdminGate({ children }: { children: (token: string) => ReactNode }) {
  const t = useT().adminCosts.gate
  const { status, token, user, error, refetch } = useAdminAccess()
  const [showStandardLogin, setShowStandardLogin] = useState(false)
  const [showAdminSwitch, setShowAdminSwitch] = useState(false)

  if (status === "checking") {
    return (
      <Card className="mx-auto max-w-xl">
        <CardHeader>
          <Skeleton className="h-6 w-48" />
          <Skeleton className="h-4 w-72" />
        </CardHeader>
        <CardContent className="space-y-3">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
          <p role="status" className="text-xs text-muted-foreground">
            {t.checking}
          </p>
        </CardContent>
      </Card>
    )
  }

  if (status === "unauthenticated") {
    return (
      <Card className="mx-auto max-w-md">
        <CardHeader>
          <div className="mb-1 flex items-center gap-2 text-foreground">
            <ShieldCheck className="size-5 text-primary" />
            <CardTitle>{t.signInTitle}</CardTitle>
          </div>
          <CardDescription>{t.signInIntro}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <AdminPasswordLoginForm />
          <div className="flex flex-col gap-2 border-t border-border pt-4">
            <Button type="button" variant="secondary" onClick={() => setShowStandardLogin(true)} className="w-full">
              {t.signInStandard}
            </Button>
            <Button type="button" variant="quiet" asChild className="w-full">
              <Link href="/ask">{t.backToWorkspace}</Link>
            </Button>
          </div>
          <LoginDialog open={showStandardLogin} onClose={() => setShowStandardLogin(false)} />
        </CardContent>
      </Card>
    )
  }

  if (status === "forbidden") {
    return (
      <Card className="mx-auto max-w-md">
        <CardHeader>
          <div className="mb-1 flex items-center gap-2 text-destructive">
            <ShieldAlert className="size-5" />
            <CardTitle>{t.forbiddenTitle}</CardTitle>
          </div>
          <CardDescription>{t.forbiddenIntro(user?.email || "")}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {showAdminSwitch ? (
            <AdminPasswordLoginForm onSuccess={() => setShowAdminSwitch(false)} />
          ) : (
            <Button type="button" variant="secondary" onClick={() => setShowAdminSwitch(true)} className="w-full">
              {t.switchAdmin}
            </Button>
          )}
          <Button type="button" variant="quiet" asChild className="w-full">
            <Link href="/ask">{t.backToWorkspace}</Link>
          </Button>
        </CardContent>
      </Card>
    )
  }

  if (status === "error") {
    return (
      <div className="mx-auto max-w-xl">
        <ApiErrorNotice error={error} onRetry={() => void refetch()} />
      </div>
    )
  }

  return <>{children(token)}</>
}
