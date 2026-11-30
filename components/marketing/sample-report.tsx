import { CornerDownRight, Swords, Rocket, TrendingUp, MessageCircle, ListChecks, type LucideIcon } from "lucide-react"
import type { Dictionary } from "@/lib/i18n/en"

const ITEM_ICONS: LucideIcon[] = [MessageCircle, Swords, Rocket, TrendingUp]

/**
 * A static sample of the daily report, labelled as a sample everywhere it shows.
 * The product and competitors are fictional; swap in a screenshot of a real report once one exists.
 */
export function SampleReport({ t }: { t: Dictionary["home"]["sample"] }) {
  return (
    <figure className="relative min-w-0">
      <div className="overflow-hidden rounded-2xl bg-raised shadow-lift ring-1 ring-rule">
        <div className="flex items-center justify-between gap-3 border-b border-border bg-subtle px-4 py-3 text-xs">
          <span className="flex min-w-0 items-center gap-2 font-semibold text-foreground">
            <span className="truncate">{t.title}</span>
            <span className="shrink-0 rounded-full bg-lavender-soft px-2 py-0.5 text-[11px] font-semibold text-lavender-ink ring-1 ring-lavender">{t.tag}</span>
          </span>
          <span className="shrink-0 text-muted-foreground tabular-nums">{t.date}</span>
        </div>

        <ul className="divide-y divide-border">
          {t.items.map((item, i) => {
            const Icon = ITEM_ICONS[i]
            return (
              <li key={item.label} className="flex gap-3 px-4 py-3">
                <Icon className="mt-0.5 h-4 w-4 shrink-0 text-ink-3" aria-hidden />
                <p className="min-w-0 text-sm leading-relaxed text-body">
                  <span className="font-semibold text-foreground">{item.label}</span> · {item.text}
                </p>
              </li>
            )
          })}
          <li className="bg-sky-soft/60 px-4 py-3">
            <p className="text-xs font-medium text-muted-foreground">{t.post.source}</p>
            <p className="mt-1 text-sm font-medium leading-relaxed text-foreground">{t.post.text}</p>
            <p className="mt-1.5 flex gap-1.5 text-xs leading-relaxed text-body">
              <CornerDownRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-ink" aria-hidden />
              {t.post.reply}
            </p>
          </li>
          <li className="px-4 py-3">
            <p className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <ListChecks className="h-4 w-4 text-ink-3" aria-hidden />
              {t.actionsLabel}
            </p>
            <ol className="mt-2 space-y-1.5">
              {t.actions.map((action, i) => (
                <li key={action} className="flex gap-2.5 text-sm leading-relaxed text-body">
                  <span className="font-mono text-xs font-medium leading-relaxed text-muted-foreground tabular-nums">{i + 1}</span>
                  {action}
                </li>
              ))}
            </ol>
          </li>
        </ul>
      </div>
      <figcaption className="mt-3 text-xs text-muted-foreground">{t.note}</figcaption>
    </figure>
  )
}
