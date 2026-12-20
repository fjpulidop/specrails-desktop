// ─── Mission run strip: the pure model ────────────────────────────────────────
// One strip above the composer is the single live representation of what a
// mission is building (the runs a mission extension supplies: its Spec, its
// plan). This module owns the vocabulary the strip and the sidebar's attention
// dot share:
//   - the state a run shows (launching · running · waiting for you · failed ·
//     paused) and how urgent it is,
//   - which run the strip shows when several are live.
// No React, no network.

/**
 * How the strip renders a run. `launching` is a skeleton, the rest carry data.
 * `info` is a settled, informational state: nothing to decide right now.
 */
export type MissionRunTone = 'launching' | 'running' | 'decision' | 'failed' | 'paused' | 'info'

/** Strip priority: what needs you first, then what broke, then what moves, then what waits, then what only informs. */
export type MissionRunUrgency = 'decision' | 'failed' | 'running' | 'paused' | 'info'

const URGENCY_RANK: Readonly<Record<MissionRunUrgency, number>> = Object.freeze({
  decision: 0,
  failed: 1,
  running: 2,
  paused: 3,
  info: 4,
})

export function urgencyRank(urgency: MissionRunUrgency): number {
  return URGENCY_RANK[urgency]
}

export function urgencyOfTone(tone: MissionRunTone): MissionRunUrgency {
  return tone === 'launching' ? 'running' : tone
}

/** Why a mission needs the person: a decision waits, or something failed. */
export type MissionAttentionKind = 'decision' | 'failed'

/** One mission's attention from several sources: a waiting decision outranks a failure. */
export function mergeAttention(kinds: Iterable<MissionAttentionKind>): MissionAttentionKind | null {
  let merged: MissionAttentionKind | null = null
  for (const kind of kinds) {
    if (kind === 'decision') return 'decision'
    merged = kind
  }
  return merged
}

interface RankedRun {
  key: string
  urgency: MissionRunUrgency
}

/**
 * The run the strip shows: the person's pick while it is still live, else the
 * most urgent one (ties: the last one listed).
 */
export function pickStripRun<T extends RankedRun>(runs: readonly T[], picked: string | null): T | null {
  if (runs.length === 0) return null
  if (picked) {
    const chosen = runs.find((run) => run.key === picked)
    if (chosen) return chosen
  }
  let best = runs[0]
  for (const run of runs.slice(1)) {
    if (urgencyRank(run.urgency) <= urgencyRank(best.urgency)) best = run
  }
  return best
}

/**
 * The key that just became urgent (newly waiting for the person or newly
 * failed). The strip never swaps to it while the person is using the strip
 * (see heldStripKey): it marks the switcher entry and announces it instead.
 */
export function newlyUrgentKey(previous: ReadonlyMap<string, MissionRunUrgency>, runs: readonly RankedRun[]): string | null {
  let found: RankedRun | null = null
  for (const run of runs) {
    if (run.urgency !== 'decision' && run.urgency !== 'failed') continue
    const before = previous.get(run.key)
    if (before === run.urgency) continue
    if (before !== undefined && urgencyRank(before) <= urgencyRank(run.urgency)) continue
    if (!found || urgencyRank(run.urgency) <= urgencyRank(found.urgency)) found = run
  }
  return found?.key ?? null
}

/** What the person is doing with the strip right now. */
interface StripHold {
  /** The run picked in the switcher (session-only). */
  pick: string | null
  /** The run whose panel is open. */
  open: string | null
  /** The run shown when focus entered the strip (held while focus stays inside). */
  focus: string | null
}

/**
 * The run the strip must keep showing, or null when the strip is IDLE (nothing
 * picked, no panel open, focus elsewhere): only then may it follow urgency on
 * its own. A hold on a run that left the strip no longer holds.
 */
export function heldStripKey(liveKeys: readonly string[], hold: StripHold): string | null {
  for (const key of [hold.pick, hold.open, hold.focus]) {
    if (key && liveKeys.includes(key)) return key
  }
  return null
}

// ── Session-only pick per conversation ────────────────────────────────────────
// SESSION storage, so a fresh app session re-surfaces the most urgent run.
const pickKey = (conversationId: string): string => `specrails-desktop:run-strip-pick:${conversationId}`

export function readStripPick(conversationId: string): string | null {
  try {
    return sessionStorage.getItem(pickKey(conversationId))
  } catch {
    return null
  }
}

export function writeStripPick(conversationId: string, key: string | null): void {
  try {
    if (key) sessionStorage.setItem(pickKey(conversationId), key)
    else sessionStorage.removeItem(pickKey(conversationId))
  } catch {
    /* storage unavailable: the pick stays component-local */
  }
}
