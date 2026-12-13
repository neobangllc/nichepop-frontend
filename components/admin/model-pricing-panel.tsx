"use client"

import { useState, type FormEvent } from "react"
import { Pencil, Plus, RefreshCw, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { ApiErrorNotice, useAccountDate } from "@/components/account/ui"
import { useT } from "@/components/i18n/locale-provider"
import { Alert, AlertDescription } from "@/components/ui/alert"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  useAdminCostPricing,
  useDeleteAdminCostPricing,
  useRecalculateAdminCosts,
  useUpsertAdminCostPricing,
} from "@/hooks/use-admin-costs"
import {
  formatPricePerMtok,
  formatTokensCompact,
  formatTokensExact,
  sumTokens,
  validatePricingForm,
  type PricingFormInput,
} from "@/lib/admin-costs-format"
import type { ModelPriceRule, ObservedModel } from "@/lib/api/admin-costs"

const EMPTY_FORM: PricingFormInput = {
  match: "",
  inputUsd: "",
  cachedInputUsd: "0",
  outputUsd: "",
  source: "manual",
  recalculate: true,
}

export function ModelPricingPanel({ token, enabled }: { token: string; enabled: boolean }) {
  const t = useT().adminCosts
  const tp = t.pricing
  const formatDate = useAccountDate()

  const pricingQuery = useAdminCostPricing(token, enabled)
  const upsertMutation = useUpsertAdminCostPricing(token)
  const deleteMutation = useDeleteAdminCostPricing(token)
  const recalculateMutation = useRecalculateAdminCosts(token)

  const [dialogOpen, setDialogOpen] = useState(false)
  const [editingMatch, setEditingMatch] = useState<string | null>(null)
  const [form, setForm] = useState<PricingFormInput>(EMPTY_FORM)
  const [formError, setFormError] = useState("")
  const [deleteTarget, setDeleteTarget] = useState<ModelPriceRule | null>(null)

  const openCreateDialog = () => {
    setEditingMatch(null)
    setForm(EMPTY_FORM)
    setFormError("")
    setDialogOpen(true)
  }

  const openEditObserved = (model: ObservedModel) => {
    setEditingMatch(model.model_name)
    setForm({
      match: model.model_name,
      inputUsd: model.matched_rule ? String(model.current_input_usd_per_mtok ?? 0) : "",
      cachedInputUsd: model.matched_rule ? String(model.current_cached_input_usd_per_mtok ?? 0) : "0",
      outputUsd: model.matched_rule ? String(model.current_output_usd_per_mtok ?? 0) : "",
      source: "manual",
      recalculate: true,
    })
    setFormError("")
    setDialogOpen(true)
  }

  const openEditRule = (rule: ModelPriceRule) => {
    setEditingMatch(rule.match)
    setForm({
      match: rule.match,
      inputUsd: String(rule.input_usd_per_mtok ?? 0),
      cachedInputUsd: String(rule.cached_input_usd_per_mtok ?? 0),
      outputUsd: String(rule.output_usd_per_mtok ?? 0),
      source: rule.source || "manual",
      recalculate: true,
    })
    setFormError("")
    setDialogOpen(true)
  }

  const handleSave = async (event: FormEvent) => {
    event.preventDefault()
    const check = validatePricingForm(form)
    if (!check.ok) {
      setFormError(tp.dialog.validation[check.error])
      return
    }
    setFormError("")
    try {
      const result = await upsertMutation.mutateAsync(check.payload)
      setDialogOpen(false)
      toast.success(tp.dialog.saveSuccess(result?.recalculated_runs ?? 0))
    } catch {
      setFormError(tp.dialog.saveFailed)
    }
  }

  const handleDelete = async () => {
    if (!deleteTarget) return
    try {
      await deleteMutation.mutateAsync(deleteTarget.match)
      setDeleteTarget(null)
      toast.success(tp.deleteDialog.deleteSuccess)
    } catch {
      toast.error(tp.deleteDialog.deleteFailed)
    }
  }

  const handleRecalculate = async (onlyUnpriced: boolean) => {
    try {
      const result = await recalculateMutation.mutateAsync({ only_unpriced: onlyUnpriced })
      toast.success(tp.recalculateSuccess(result?.recalculated_runs ?? 0))
    } catch {
      toast.error(tp.recalculateFailed)
    }
  }

  if (pricingQuery.isError) {
    return <ApiErrorNotice error={pricingQuery.error} onRetry={() => void pricingQuery.refetch()} />
  }

  const observed = pricingQuery.data?.observed_models ?? []
  const rules = pricingQuery.data?.rules ?? []
  const defaultPrice = pricingQuery.data?.default_price

  return (
    <div className="space-y-6">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          {defaultPrice && (
            <p className="text-xs text-muted-foreground">
              {tp.defaultPriceLabel(
                formatPricePerMtok(defaultPrice.input_usd_per_mtok),
                formatPricePerMtok(defaultPrice.cached_input_usd_per_mtok),
                formatPricePerMtok(defaultPrice.output_usd_per_mtok),
              )}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            loading={recalculateMutation.isPending}
            onClick={() => void handleRecalculate(true)}
          >
            <RefreshCw className="size-3.5" />
            {tp.recalculateUnpriced}
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            loading={recalculateMutation.isPending}
            onClick={() => void handleRecalculate(false)}
          >
            <RefreshCw className="size-3.5" />
            {tp.recalculateAll}
          </Button>
          <Button type="button" size="sm" onClick={openCreateDialog}>
            <Plus className="size-3.5" />
            {tp.addRule}
          </Button>
        </div>
      </div>

      {/* Observed models */}
      <Card className="gap-0 overflow-hidden py-0">
        <CardHeader className="border-b border-border px-5 py-4">
          <CardTitle className="text-base">{tp.observedTitle}</CardTitle>
          <CardDescription>{tp.observedNote}</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-5">{tp.cols.model}</TableHead>
                <TableHead className="text-right">{tp.cols.runs}</TableHead>
                <TableHead className="text-right">{tp.cols.unpriced}</TableHead>
                <TableHead>{tp.cols.tokens}</TableHead>
                <TableHead>{tp.cols.matchedRule}</TableHead>
                <TableHead className="text-right">{tp.cols.inputPrice}</TableHead>
                <TableHead className="text-right">{tp.cols.cachedPrice}</TableHead>
                <TableHead className="text-right">{tp.cols.outputPrice}</TableHead>
                <TableHead>{tp.cols.lastSeen}</TableHead>
                <TableHead className="pr-5 text-right">{tp.cols.actions}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pricingQuery.isPending && observed.length === 0 ? (
                Array.from({ length: 4 }).map((_, i) => (
                  <TableRow key={i}>
                    <TableCell colSpan={10}>
                      <Skeleton className="h-8 w-full" />
                    </TableCell>
                  </TableRow>
                ))
              ) : observed.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={10} className="py-8 text-center text-sm text-muted-foreground">
                    {tp.noObserved}
                  </TableCell>
                </TableRow>
              ) : (
                observed.map((model) => {
                  const totalTok = sumTokens(model.input_tokens, model.cached_input_tokens, model.output_tokens)
                  const tokTitle = `In ${formatTokensExact(model.input_tokens)} / Cached ${formatTokensExact(model.cached_input_tokens)} / Out ${formatTokensExact(model.output_tokens)}`
                  return (
                    <TableRow key={model.model_name}>
                      <TableCell className="pl-5 font-mono text-xs font-medium text-foreground">
                        {model.model_name}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{model.runs}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {model.unpriced_runs > 0 ? (
                          <Badge variant="outline" className="border-amber-500/50 text-amber-700 dark:text-amber-300">
                            {model.unpriced_runs}
                          </Badge>
                        ) : (
                          <span className="text-muted-foreground">0</span>
                        )}
                      </TableCell>
                      <TableCell title={tokTitle} className="tabular-nums">
                        <div className="font-medium text-foreground">{formatTokensCompact(totalTok)}</div>
                        <div className="text-[11px] text-muted-foreground">
                          {formatTokensCompact(model.input_tokens)} / {formatTokensCompact(model.cached_input_tokens)} /{" "}
                          {formatTokensCompact(model.output_tokens)}
                        </div>
                      </TableCell>
                      <TableCell>
                        {model.matched_rule ? (
                          <span className="font-mono text-xs text-foreground">{model.matched_rule}</span>
                        ) : (
                          <Badge variant="outline" className="border-amber-500/50 text-amber-700 dark:text-amber-300">
                            {tp.unmatched}
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {model.matched_rule ? formatPricePerMtok(model.current_input_usd_per_mtok) : "—"}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {model.matched_rule ? formatPricePerMtok(model.current_cached_input_usd_per_mtok) : "—"}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {model.matched_rule ? formatPricePerMtok(model.current_output_usd_per_mtok) : "—"}
                      </TableCell>
                      <TableCell className="text-xs tabular-nums text-muted-foreground">
                        {formatDate(model.last_seen_at)}
                      </TableCell>
                      <TableCell className="pr-5 text-right">
                        <Button
                          type="button"
                          variant={model.unpriced_runs > 0 || !model.matched_rule ? "default" : "secondary"}
                          size="sm"
                          onClick={() => openEditObserved(model)}
                        >
                          <Pencil className="size-3.5" />
                          {tp.editPrice}
                        </Button>
                      </TableCell>
                    </TableRow>
                  )
                })
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Configured rules */}
      <Card className="gap-0 overflow-hidden py-0">
        <CardHeader className="border-b border-border px-5 py-4">
          <CardTitle className="text-base">{tp.rulesTitle}</CardTitle>
          <CardDescription>{tp.rulesNote}</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-5">{tp.cols.pattern}</TableHead>
                <TableHead>{tp.cols.origin}</TableHead>
                <TableHead className="text-right">{tp.cols.inputPrice}</TableHead>
                <TableHead className="text-right">{tp.cols.cachedPrice}</TableHead>
                <TableHead className="text-right">{tp.cols.outputPrice}</TableHead>
                <TableHead>{tp.cols.source}</TableHead>
                <TableHead>{tp.cols.updated}</TableHead>
                <TableHead className="pr-5 text-right">{tp.cols.actions}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pricingQuery.isPending && rules.length === 0 ? (
                Array.from({ length: 3 }).map((_, i) => (
                  <TableRow key={i}>
                    <TableCell colSpan={8}>
                      <Skeleton className="h-8 w-full" />
                    </TableCell>
                  </TableRow>
                ))
              ) : rules.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="py-8 text-center text-sm text-muted-foreground">
                    {tp.noRules}
                  </TableCell>
                </TableRow>
              ) : (
                rules.map((rule) => {
                  const isDbOverride = rule.origin?.toLowerCase() === "db" || rule.origin?.toLowerCase() === "override"
                  return (
                    <TableRow key={`${rule.origin}-${rule.match}`}>
                      <TableCell className="pl-5 font-mono text-xs font-medium text-foreground">
                        {rule.match}
                      </TableCell>
                      <TableCell>
                        <Badge variant={isDbOverride ? "default" : "secondary"}>
                          {isDbOverride ? tp.originDb : rule.origin || tp.originDefault}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatPricePerMtok(rule.input_usd_per_mtok)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatPricePerMtok(rule.cached_input_usd_per_mtok)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatPricePerMtok(rule.output_usd_per_mtok)}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">{rule.source || "—"}</TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        <div>{formatDate(rule.updated_at)}</div>
                        {rule.updated_by && <div className="text-[11px]">{rule.updated_by}</div>}
                      </TableCell>
                      <TableCell className="pr-5 text-right">
                        <div className="inline-flex items-center gap-1">
                          <Button type="button" variant="ghost" size="sm" onClick={() => openEditRule(rule)}>
                            <Pencil className="size-3.5" />
                            {tp.editRule}
                          </Button>
                          {isDbOverride && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => setDeleteTarget(rule)}
                              className="text-destructive hover:text-destructive"
                            >
                              <Trash2 className="size-3.5" />
                              {tp.deleteRule}
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  )
                })
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Edit / Add Pricing Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {editingMatch ? tp.dialog.editTitle(editingMatch) : tp.dialog.createTitle}
            </DialogTitle>
            <DialogDescription>{tp.dialog.description}</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSave} className="space-y-4">
            {formError && (
              <Alert variant="destructive">
                <AlertDescription>{formError}</AlertDescription>
              </Alert>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="pricing-match">
                {tp.dialog.matchLabel} <span className="text-destructive">*</span>
              </Label>
              <Input
                id="pricing-match"
                value={form.match}
                onChange={(e) => setForm((prev) => ({ ...prev, match: e.target.value }))}
                placeholder={tp.dialog.matchPlaceholder}
                required
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="pricing-input">
                  {tp.dialog.inputLabel} <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="pricing-input"
                  type="number"
                  step="any"
                  min="0"
                  value={form.inputUsd}
                  onChange={(e) => setForm((prev) => ({ ...prev, inputUsd: e.target.value }))}
                  placeholder="0.15"
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="pricing-cached">{tp.dialog.cachedLabel}</Label>
                <Input
                  id="pricing-cached"
                  type="number"
                  step="any"
                  min="0"
                  value={form.cachedInputUsd}
                  onChange={(e) => setForm((prev) => ({ ...prev, cachedInputUsd: e.target.value }))}
                  placeholder="0"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="pricing-output">
                  {tp.dialog.outputLabel} <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="pricing-output"
                  type="number"
                  step="any"
                  min="0"
                  value={form.outputUsd}
                  onChange={(e) => setForm((prev) => ({ ...prev, outputUsd: e.target.value }))}
                  placeholder="0.60"
                  required
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="pricing-source">{tp.dialog.sourceLabel}</Label>
              <Input
                id="pricing-source"
                value={form.source}
                onChange={(e) => setForm((prev) => ({ ...prev, source: e.target.value }))}
                placeholder={tp.dialog.sourcePlaceholder}
              />
            </div>

            <div className="flex items-center gap-2 pt-1">
              <Checkbox
                id="pricing-recalculate"
                checked={form.recalculate}
                onCheckedChange={(checked) => setForm((prev) => ({ ...prev, recalculate: checked === true }))}
              />
              <Label htmlFor="pricing-recalculate" className="cursor-pointer text-sm font-normal">
                {tp.dialog.recalculateLabel}
              </Label>
            </div>

            <DialogFooter>
              <Button type="button" variant="quiet" onClick={() => setDialogOpen(false)}>
                {tp.dialog.cancel}
              </Button>
              <Button type="submit" loading={upsertMutation.isPending}>
                {upsertMutation.isPending ? tp.dialog.saving : tp.dialog.save}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete Rule Confirm Dialog */}
      <AlertDialog open={Boolean(deleteTarget)} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{tp.deleteDialog.title}</AlertDialogTitle>
            <AlertDialogDescription>
              {deleteTarget ? tp.deleteDialog.description(deleteTarget.match) : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{tp.deleteDialog.cancel}</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault()
                void handleDelete()
              }}
              disabled={deleteMutation.isPending}
              className="bg-destructive text-white hover:bg-destructive/90"
            >
              {deleteMutation.isPending ? tp.deleteDialog.deleting : tp.deleteDialog.confirm}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
