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
