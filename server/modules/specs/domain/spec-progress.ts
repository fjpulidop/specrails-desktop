/**
 * How the build of a Spec goes on one computer, as the others see it. The computer that builds it tells
 * only what it knows by itself: a Spec that changed hands has one of these for each computer that worked on it.
 */
export interface SpecProgress {
  /** What its finished turns took, since the Spec was saved. */
  workedMs: number
  /** Null: the provider does not say what it costs. */
  spentUsd: number | null
  turns: number
  /** Its agent is working since. What it takes until now is not in `workedMs`. */
  workingSince?: string
  /** Why its agent waits. */
  held?: 'quota' | 'network'
  /** It is being delivered: verified, reviewed, or put in its pull request. */
  delivering?: true
  /** A spending limit of that computer is used up. */
  limitSpent?: true
  /** The step of its plan it is on. */
  step?: { number: number; of: number; text: string }
}

export interface TotalProgress { workedMs: number; spentUsd: number | null; turns: number }
/** What all of them make together. */
export function totalProgress(parts: Iterable<Pick<SpecProgress, 'workedMs' | 'spentUsd' | 'turns'>>): TotalProgress {
  const total: TotalProgress = { workedMs: 0, spentUsd: null, turns: 0 }
  for (const { workedMs, spentUsd, turns } of parts) {
    total.workedMs += workedMs
    total.turns += turns
    if (spentUsd !== null) total.spentUsd = (total.spentUsd ?? 0) + spentUsd
  }
  return total
}

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
/** What each computer says of a Spec, as another one wrote it: what is not understood is left out. */
export function readProgress(value: unknown): Record<string, SpecProgress> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return Object.fromEntries(Object.entries(value).flatMap(([computer, part]: [string, Partial<SpecProgress> | null]) => {
    if (!part || typeof part !== 'object' || !isNumber(part.workedMs)) return []
    const { workedMs, spentUsd, turns, workingSince, held, delivering, limitSpent, step } = part
    return [[computer, {
      workedMs, spentUsd: isNumber(spentUsd) ? spentUsd : null, turns: isNumber(turns) ? turns : 0,
      ...(typeof workingSince === 'string' && Number.isFinite(Date.parse(workingSince)) ? { workingSince } : {}), ...(held === 'quota' || held === 'network' ? { held } : {}),
      ...(delivering === true ? { delivering } : {}), ...(limitSpent === true ? { limitSpent } : {}),
      ...(step && isNumber(step.number) && isNumber(step.of) && typeof step.text === 'string' ? { step: { number: step.number, of: step.of, text: step.text } } : {}),
    }]]
  }))
}
/** How it goes on the computer that has it, with what all of them have worked and spent. Null: nobody has said anything of it. */
export function progressOn(computer: string, parts: Record<string, SpecProgress>): SpecProgress | null {
  const all = Object.values(parts)
  return all.length ? { ...parts[computer], ...totalProgress(all) } : null
}
