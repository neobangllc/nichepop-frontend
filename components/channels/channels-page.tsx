"use client"
/* Hallmark · genre: playful · macrostructure: workbench · design-system: design.md · designed-as-app */

import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react"
import Link from "next/link"
import { ArrowUpRight, Bell, Check, Loader2, Mail, MessageSquare, MousePointerClick, RefreshCw, Send } from "lucide-react"
import { AccountGate, AccountPage, ApiErrorNotice } from "@/components/account/ui"
import { useT } from "@/components/i18n/locale-provider"
import { buttonStyles, cardStyles, inputStyles } from "@/components/radar/ui"
import { ErrorState, LoadingState } from "@/components/workspace/resource-states"
import { useAccount } from "@/hooks/use-account"
import { useResource } from "@/hooks/use-resource"
import { chooseFeishuChat, feishuErrorCode, getFeishuBinding, listFeishuChats, saveFeishuApp, testFeishu, unbindFeishu, type FeishuBinding, type FeishuChat } from "@/lib/api/channels"
import { DEMO_MODE } from "@/lib/demo"
import { cn } from "@/lib/utils"

const FEISHU_OPEN_PLATFORM = "https://open.feishu.cn/app"

type Tone = "on" | "half" | "off"
const DOT: Record<Tone, string> = { on: "bg-success", half: "bg-warning", off: "bg-ink-4" }

/** A channel's state at a glance: connected, half-way, or not yet. */
function Status({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span className={cn("inline-flex h-6 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-[11px] font-semibold", tone === "on" ? "bg-success-soft text-success" : tone === "half" ? "bg-warning-soft text-warning" : "bg-paper-2 text-ink-3 ring-1 ring-rule")}>
      <span aria-hidden className={cn("h-1.5 w-1.5 rounded-full", DOT[tone])} />
      {children}
    </span>
  )
}

/** The head of a channel's panel: its name, what it is for, and its state. */
function PanelHead({ title, text, status }: { title: string; text: string; status: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
      <div className="min-w-0">
        <h2 className="text-xl font-semibold tracking-tight text-foreground">{title}</h2>
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{text}</p>
      </div>
      {status}
    </div>
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <dt className="w-12 shrink-0 text-xs text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-sm font-medium text-foreground">{children}</dd>
    </div>
  )
}

/** What connecting Feishu gives: asking in the group first, then the findings and handling them on the card. */
function FeishuAbilities() {
  const t = useT().channels.feishu
  const icons = [MessageSquare, Bell, MousePointerClick]
  return (
    <ul className="grid gap-3 sm:grid-cols-3">
      {t.canDo.map((item, i) => {
        const Icon = icons[i]
        return (
          <li key={item.title} className="rounded-lg bg-paper-2 p-4 ring-1 ring-rule">
            <Icon className="h-4 w-4 text-sky-ink" />
            <p className="mt-2 text-sm font-semibold text-foreground">{item.title}</p>
            <p className="mt-1 text-xs leading-relaxed text-body">{item.text}</p>
          </li>
        )
      })}
    </ul>
  )
}

/** Connected: a sentence to send in the group, so the first thing the reader does is ask. */
function FeishuTry() {
  const t = useT().channels.feishu
  return (
    <div className="rounded-lg bg-sky-soft px-4 py-3.5">
      <p className="text-sm font-semibold text-foreground">{t.tryTitle}</p>
      <p className="mt-1 text-sm text-body">{t.tryText}</p>
      <p className="mt-2 w-fit max-w-full rounded-lg bg-raised px-3 py-2 font-mono text-[13px] text-foreground ring-1 ring-rule">{t.tryExample}</p>
      <p className="mt-2 text-xs leading-relaxed text-body">{t.tryNote}</p>
    </div>
  )
}

/**
 * One step of the guide. The steps are a real order (Feishu refuses step 4 before step 3), so they
 * are numbered; a finished step turns its numeral into a tick, and the rail joins them.
 */
function Step({ n, last, done, where, title, points, children }: { n: number; last: boolean; done: boolean; where: string; title: string; points: string[]; children?: ReactNode }) {
  const t = useT().channels.feishu
  return (
    <li className="relative flex gap-4 pb-7 last:pb-0">
      {!last && <span aria-hidden className="absolute bottom-0 left-[15px] top-9 w-px bg-rule" />}
      <span className={cn("relative z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full font-mono text-sm font-medium tabular-nums ring-1", done ? "bg-mint-soft text-success ring-mint" : "bg-raised text-foreground ring-rule")}>
        {done ? <Check className="h-4 w-4" aria-label={t.done} /> : n}
      </span>
      <div className="min-w-0 flex-1 pt-1">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-base font-semibold text-foreground">{title}</h3>
          <span className={cn("rounded-md px-1.5 py-0.5 text-[11px] font-medium", where === "here" ? "bg-sky-soft text-sky-ink" : "bg-paper-2 text-ink-3 ring-1 ring-rule")}>{where === "here" ? t.here : t.inFeishu}</span>
        </div>
        {points.length === 1 ? (
          <p className="mt-1.5 text-sm leading-relaxed text-body">{points[0]}</p>
        ) : (
          <ul className="mt-1.5 space-y-1">
            {points.map((point) => (
              <li key={point} className="flex gap-2 text-sm leading-relaxed text-body">
                <span aria-hidden className="mt-[0.6em] h-1 w-1 shrink-0 rounded-full bg-ink-4" />
                {point}
              </li>
            ))}
          </ul>
        )}
        {children && <div className="mt-3.5">{children}</div>}
      </div>
    </li>
  )
}

/**
 * Feishu, with the reader's own app (backend docs/feishu.md): a guide of five steps in which the
 * two steps done on this page hold their own controls. Connected, it shows the group, a sentence
 * to try, and the steps folded away.
 */
function FeishuPanel({ binding, onChange }: { binding: FeishuBinding; onChange: (binding: FeishuBinding) => void }) {
  const tc = useT().channels
  const t = tc.feishu
  const b = binding
  const active = Boolean(b.bound && b.state === "active")
  const [picking, setPicking] = useState(false)
  const [showSteps, setShowSteps] = useState(false)
  // The groups the bot is in: asked for while a group has to be picked (an app without one, or changing it).
  const wantsChats = Boolean(b.bound) && (!active || picking)
  const loadChatList = useCallback(() => listFeishuChats(), [])
  const chatsResource = useResource<FeishuChat[]>(wantsChats ? loadChatList : null)
  const chats = wantsChats ? chatsResource.data : null
  const [appId, setAppId] = useState("")
  const [secret, setSecret] = useState("")
  const [busy, setBusy] = useState<"" | "save" | "chats" | "choose" | "test" | "unbind">("")
  const [chosen, setChosen] = useState("")
  const [message, setMessage] = useState("")
  const [failure, setFailure] = useState<unknown>(null)
  const [tested, setTested] = useState(false)
  const [confirming, setConfirming] = useState(false)
  // Bumped on a failed save, so the form scrolls to the problem and puts the cursor there.
  const [failed, setFailed] = useState(0)

  const fail = (error: unknown) => {
    const code = feishuErrorCode(error)
    if (code) setMessage(t.errors[code] ?? t.errors.FEISHU_ERROR)
    else setFailure(error)
    setFailed((n) => n + 1)
  }
  const start = (what: typeof busy) => {
    setBusy(what)
    setMessage("")
    setFailure(null)
    setTested(false)
  }
  const act = async (what: typeof busy, action: () => Promise<void>) => {
    start(what)
    try {
      await action()
    } catch (error) {
      fail(error)
    } finally {
      setBusy("")
    }
  }

  useEffect(() => {
    if (failed === 0) return
    document.getElementById("feishu-problem")?.scrollIntoView({ behavior: "smooth", block: "center" })
    if (!b.bound) document.getElementById(appId.trim() ? "feishu-app-secret" : "feishu-app-id")?.focus({ preventScroll: true })
    // Only a new failure moves the page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [failed])

  const save = (event: FormEvent) => {
    event.preventDefault()
    if (!appId.trim() || !secret.trim()) {
      setMessage(t.errors.required)
      setFailure(null)
      setFailed((n) => n + 1)
      return
    }
    void act("save", async () => {
      onChange((await saveFeishuApp(appId.trim(), secret.trim())).binding)
      setSecret("")
    })
  }
  const choose = (chatId: string) => {
    setChosen(chatId)
    void act("choose", async () => {
      onChange(await chooseFeishuChat(chatId))
      setPicking(false)
    })
  }
  const unbind = () =>
    void act("unbind", async () => {
      await unbindFeishu()
      onChange({ bound: false })
      setPicking(false)
      setConfirming(false)
      setAppId("")
    })

  const problem = (
    <div id="feishu-problem" className="space-y-3 empty:hidden">
      {message && (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      )}
      {failure != null && <ApiErrorNotice error={failure} />}
    </div>
  )

  const credentials = b.bound ? (
    <p className="font-mono text-[13px] text-foreground">{b.app_id}</p>
  ) : (
    <form onSubmit={save} noValidate className="space-y-3.5">
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block space-y-1.5">
          <span className="block text-xs text-muted-foreground">
            {t.appId}
            <span className="ml-0.5 text-destructive" aria-hidden>
              *
            </span>
          </span>
          <input id="feishu-app-id" className={cn(inputStyles, "font-mono")} value={appId} onChange={(e) => setAppId(e.target.value)} placeholder="cli_a1b2c3d4e5f6" autoComplete="off" spellCheck={false} aria-required />
        </label>
        <label className="block space-y-1.5">
          <span className="block text-xs text-muted-foreground">
            {t.appSecret}
            <span className="ml-0.5 text-destructive" aria-hidden>
              *
            </span>
          </span>
          <input id="feishu-app-secret" type="password" className={cn(inputStyles, "font-mono")} value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="off" spellCheck={false} aria-required />
        </label>
      </div>
      <p className="text-xs text-muted-foreground">{t.secretNote}</p>
      {problem}
      <button type="submit" disabled={busy !== ""} className={cn(buttonStyles.primary, "h-10")}>
        {busy === "save" && <Loader2 className="h-4 w-4 animate-spin" />}
        {busy === "save" ? t.saving : t.save}
      </button>
    </form>
  )

  const chatList = !b.bound ? (
    <p className="rounded-lg bg-paper-2 px-4 py-3 text-sm leading-relaxed text-muted-foreground ring-1 ring-rule">{t.waitingApp}</p>
  ) : (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="min-w-0 flex-1 text-xs leading-relaxed text-muted-foreground">{t.pickText}</p>
        <button type="button" onClick={() => void act("chats", () => chatsResource.reload())} disabled={busy !== ""} className={cn(buttonStyles.ghost, "h-8 px-2.5")}>
          {busy === "chats" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
          {t.refresh}
        </button>
      </div>
      {chatsResource.error ? (
        <ErrorState error={chatsResource.error} onRetry={() => void chatsResource.reload()} />
      ) : chats === null ? (
        <LoadingState />
      ) : chats.length === 0 ? (
        <p className="rounded-lg bg-paper-2 px-4 py-3 text-sm leading-relaxed text-body ring-1 ring-rule">{t.noChats}</p>
      ) : (
        <ul className="divide-y divide-border rounded-lg ring-1 ring-rule">
          {chats.map((chat) => (
            <li key={chat.chat_id} className="flex items-center justify-between gap-3 px-4 py-2.5">
              <span className="min-w-0 truncate text-sm text-foreground">{chat.name}</span>
              {/* The bound group is ticked, unless Feishu now names it differently: choosing it again saves the new name (#60). */}
              {b.chat_id === chat.chat_id && active && chat.name === b.chat_name ? (
                <Check className="h-4 w-4 shrink-0 text-success" />
              ) : (
                <button type="button" onClick={() => choose(chat.chat_id)} disabled={busy !== ""} className={cn(buttonStyles.secondary, "h-8 shrink-0")}>
                  {busy === "choose" && chosen === chat.chat_id && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {t.choose}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {b.bound && problem}
    </div>
  )

  const steps = (
    <section aria-labelledby="feishu-steps-title">
      <h3 id="feishu-steps-title" className="text-base font-semibold text-foreground">
        {t.howTitle}
      </h3>
      <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{t.howNote}</p>
      <a href={FEISHU_OPEN_PLATFORM} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex items-center gap-1 text-sm font-semibold text-sky-ink underline decoration-sky/40 decoration-2 underline-offset-[6px] hover:decoration-sky">
        {t.openPlatform}
        <ArrowUpRight className="h-4 w-4" />
      </a>
      <ol className="mt-6">
        {t.steps.map((step, i) => (
          <Step key={step.title} n={i + 1} last={i === t.steps.length - 1} done={i < 3 ? Boolean(b.bound) : active} where={step.where} title={step.title} points={step.points}>
            {i === 1 && (
              <ul className="flex flex-wrap gap-1.5">
                {t.permissions.map((permission) => (
                  <li key={permission} className="rounded-md bg-paper-2 px-1.5 py-0.5 font-mono text-[11px] text-foreground ring-1 ring-rule">
                    {permission}
                  </li>
                ))}
              </ul>
            )}
            {i === 2 && credentials}
            {i === 4 && !active && chatList}
          </Step>
        ))}
      </ol>
    </section>
  )

  const status = active ? <Status tone="on">{tc.connected}</Status> : b.bound ? <Status tone="half">{tc.needsGroup}</Status> : <Status tone="off">{tc.notConnected}</Status>

  return (
    <div className="space-y-6">
      <PanelHead title={t.title} text={t.text} status={status} />
      {b.connected === false && <p className="rounded-lg bg-warning-soft px-4 py-3 text-sm leading-relaxed text-body">{b.connection_error || t.offline}</p>}

      {active ? (
        <>
          <dl className="space-y-2 rounded-lg bg-paper-2 px-4 py-3.5 ring-1 ring-rule">
            {/* chat_name is the group's own name from Feishu's group list (backend internal/feishu); there is no organisation name to show (#57). */}
            <Row label={t.group}>
              <span>{b.chat_name || b.chat_id}</span>
              {b.chat_name && b.chat_id && <span className="ml-2 font-mono text-[11px] font-normal text-muted-foreground">{b.chat_id}</span>}
            </Row>
            <Row label={t.app}>
              <span className="font-mono text-[13px]">{b.app_id}</span>
            </Row>
          </dl>
          <p className="-mt-3 text-xs leading-relaxed text-muted-foreground">{t.groupNote}</p>
          {picking && (
            <div className="space-y-2">
              <p className="text-sm font-semibold text-foreground">{t.pickTitle}</p>
              {chatList}
            </div>
          )}
          {!picking && problem}
          {confirming ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm text-body">{t.unbindConfirm}</span>
              <button type="button" onClick={unbind} disabled={busy !== ""} className={cn(buttonStyles.secondary, "h-8 text-destructive")}>
                {busy === "unbind" && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {t.unbind}
              </button>
              <button type="button" onClick={() => setConfirming(false)} disabled={busy !== ""} className={cn(buttonStyles.ghost, "h-8")}>
                {t.cancel}
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => void act("test", async () => { await testFeishu(); setTested(true) })} disabled={busy !== ""} className={cn(buttonStyles.secondary, "h-9")}>
                {busy === "test" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                {t.test}
              </button>
              {!picking && (
                <button type="button" onClick={() => setPicking(true)} disabled={busy !== ""} className={cn(buttonStyles.secondary, "h-9")}>
                  {t.changeGroup}
                </button>
              )}
              <button type="button" onClick={() => setConfirming(true)} disabled={busy !== ""} className={cn(buttonStyles.ghost, "h-9")}>
                {t.unbind}
              </button>
              {tested && (
                <p role="status" className="inline-flex items-center gap-1 text-sm text-success">
                  <Check className="h-4 w-4" />
                  {t.testSent}
                </p>
              )}
            </div>
          )}
          <FeishuTry />
          <FeishuAbilities />
          <div className="border-t border-border pt-5">
            <button type="button" onClick={() => setShowSteps((v) => !v)} aria-expanded={showSteps} className="cursor-pointer text-sm font-medium text-sky-ink hover:underline">
              {showSteps ? t.hideSteps : t.showSteps}
            </button>
            {showSteps && <div className="mt-5">{steps}</div>}
          </div>
        </>
      ) : (
        <>
          <FeishuAbilities />
          <div className="border-t border-border pt-6">{steps}</div>
          {b.bound && (
            <div className="border-t border-border pt-5">
              {confirming ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm text-body">{t.unbindConfirm}</span>
                  <button type="button" onClick={unbind} disabled={busy !== ""} className={cn(buttonStyles.secondary, "h-8 text-destructive")}>
                    {busy === "unbind" && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    {t.unbind}
                  </button>
                  <button type="button" onClick={() => setConfirming(false)} disabled={busy !== ""} className={cn(buttonStyles.ghost, "h-8")}>
                    {t.cancel}
                  </button>
                </div>
              ) : (
                <button type="button" onClick={() => setConfirming(true)} disabled={busy !== ""} className={cn(buttonStyles.ghost, "-ml-3 h-9")}>
                  {t.unbind}
                </button>
              )}
            </div>
          )}
        </>
      )}
    </div>
  )
}

function EmailPanel() {
  const tc = useT().channels
  const t = tc.email
  const { user } = useAccount()
  return (
    <div className="space-y-6">
      <PanelHead title={t.title} text={t.text} status={<Status tone="on">{tc.connected}</Status>} />
      <dl className="rounded-lg bg-paper-2 px-4 py-3.5 ring-1 ring-rule">
        <Row label={t.address}>{user?.email ?? (DEMO_MODE ? "you@example.com" : t.signedOut)}</Row>
      </dl>
    </div>
  )
}

type ChannelId = "feishu" | "email"

/** One tab per channel, each with a dot for its state; a new channel is one more entry here and one more panel. */
function Channels() {
  const t = useT().channels
  const load = useCallback(() => getFeishuBinding(), [])
  const loaded = useResource(load)
  const [changed, setChanged] = useState<FeishuBinding | null>(null)
  const feishu = changed ?? loaded.data
  const [tab, setTab] = useState<ChannelId>("feishu")
  const feishuTone: Tone = feishu?.bound ? (feishu.state === "active" ? "on" : "half") : "off"
  const tabs: { id: ChannelId; label: string; icon: typeof Mail; tone: Tone }[] = [
    { id: "feishu", label: t.tabNames.feishu, icon: Send, tone: feishuTone },
    { id: "email", label: t.tabNames.email, icon: Mail, tone: "on" },
  ]

  return (
    <>
      <div role="tablist" aria-label={t.tabs} className="flex flex-wrap gap-1.5">
        {tabs.map((item) => {
          const selected = tab === item.id
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              id={`channel-tab-${item.id}`}
              aria-selected={selected}
              aria-controls={`channel-panel-${item.id}`}
              onClick={() => setTab(item.id)}
              className={cn(
                "inline-flex h-9 cursor-pointer items-center gap-2 rounded-full pl-3 pr-3.5 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky",
                selected ? "bg-raised font-semibold text-foreground ring-1 ring-rule shadow-card" : "text-body hover:bg-paper-3 hover:text-foreground",
              )}
            >
              <item.icon className="h-4 w-4" />
              {item.label}
              <span aria-hidden className={cn("h-1.5 w-1.5 rounded-full", DOT[item.tone])} />
            </button>
          )
        })}
      </div>

      <section role="tabpanel" id={`channel-panel-${tab}`} aria-labelledby={`channel-tab-${tab}`} className={cn(cardStyles, "p-5 sm:p-7")}>
        {tab === "email" ? (
          <EmailPanel />
        ) : loaded.error && !feishu ? (
          <ErrorState error={loaded.error} onRetry={() => void loaded.reload()} />
        ) : !feishu ? (
          <LoadingState />
        ) : (
          <FeishuPanel binding={feishu} onChange={setChanged} />
        )}
      </section>

      <p className="text-sm text-muted-foreground">
        {t.usedBy}{" "}
        <Link href="/monitors" className="font-medium text-sky-ink underline decoration-sky/40 decoration-2 underline-offset-4 hover:decoration-sky">
          {t.toMonitors}
        </Link>
      </p>
    </>
  )
}

/** /channels: where the AI joins the team's group and where what monitors find is sent. */
export function ChannelsPage() {
  const t = useT().channels
  return (
    <AccountPage title={t.title} intro={t.intro}>
      {DEMO_MODE ? (
        <Channels />
      ) : (
        <AccountGate>
          <Channels />
        </AccountGate>
      )}
    </AccountPage>
  )
}
