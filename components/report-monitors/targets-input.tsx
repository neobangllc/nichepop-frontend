"use client"

import { TagInput } from "@/components/radar/tag-input"
import { MONITOR_LIMITS, type MonitorTarget } from "@/lib/api/report-monitors"
import { targetFromInput, targetLabel, targetsFromLabels } from "@/lib/data/monitor-targets"

/**
 * 「盯什么」 on a monitor card and on /monitors/new (task #46 B): one tag per target, its website in the
 * tag (「Copilot · github.com」, or 「nichepop.app」 alone when it says the name: targetLabel). Changing a website is removing the tag and typing it again: a name,
 * or a website, which brings itself.
 */
export function TargetsInput({ targets, onChange, placeholder, disabled }: { targets: MonitorTarget[]; onChange: (targets: MonitorTarget[]) => void; placeholder: string; disabled?: boolean }) {
  return (
    <TagInput
      disabled={disabled}
      values={targets.map(targetLabel)}
      max={MONITOR_LIMITS.targets}
      placeholder={placeholder}
      normalize={(value) => {
        const target = targetFromInput(value)
        return target ? targetLabel(target) : ""
      }}
      onChange={(labels) => onChange(targetsFromLabels(labels, targets))}
    />
  )
}
