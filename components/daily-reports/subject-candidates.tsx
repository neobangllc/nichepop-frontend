import { buttonStyles } from "@/components/radar/ui"
import { candidateLabel, type SubjectCandidate } from "@/lib/data/new-report"
import { cn } from "@/lib/utils"

/**
 * The sites the backend offers when the name matches none (400 `SUBJECT_UNCLEAR` with `candidates`,
 * owner 2026-12-24): one small button each, 「Instagram · instagram.com」. Picking one only fills the box.
 */
export function SubjectCandidates({
  id,
  label,
  candidates,
  onPick,
}: {
  id?: string
  /** What the group is, for screen readers (「可选的网站」). */
  label: string
  candidates: SubjectCandidate[]
  onPick: (candidate: SubjectCandidate) => void
}) {
  if (!candidates.length) return null
  return (
    <div id={id} role="group" aria-label={label} className="mt-2 flex flex-wrap gap-2">
      {candidates.map((candidate) => (
        <button key={candidate.domain} type="button" onClick={() => onPick(candidate)} className={cn(buttonStyles.secondary, "h-8 px-2.5 text-xs")}>
          {candidateLabel(candidate)}
        </button>
      ))}
    </div>
  )
}
