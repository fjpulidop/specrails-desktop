/**
 * Whether an engine takes work now, read from how its last turns ended. Nothing is remembered: turns that failed one after
 * another for something that passes are a wait, and any turn that went well ends it. It goes through a restart by itself.
 */
export type WaitReason = 'quota' | 'network' | 'provider' | 'signin' | 'engine'
export interface EngineTurn {
  conversationId: string; startedAt: string; endedAt: string; ok: boolean; why: WaitReason | null
  /** What was said when it failed. */
  said?: string
  /** The model its conversation asks for. */
  model?: string
  /** When its plan comes back, if it said so. */
  until?: string
}
export interface EngineWait {
  why: WaitReason; since: string
  /** When its last turn failed, and what was said. */
  last: string; said?: string
  tries: number
  /** When one more is worth a try. */
  next: string
  /** A service, or a program, that fails after a while: that the next turn says something is not yet that it works. */
  isSlow?: true
}

const MINUTE = 60_000
/** After each failure, how long until the next try; the last one repeats. */
const LONGEST = 30 * MINUTE, TRY_AFTER = [1 * MINUTE, 2 * MINUTE, 5 * MINUTE, 10 * MINUTE, 15 * MINUTE, LONGEST]
/** How long after the `tries`-th failure in a row one more is worth a try. */
export const tryAfter = (tries: number): number => TRY_AFTER[Math.min(Math.max(tries, 1), TRY_AFTER.length) - 1]!
/** Its hour has come. One that is further away than any pause was written by a clock that has been put back since. */
export function isDue(next: string, now: number): boolean { const left = Date.parse(next) - now; return left <= 0 || left > LONGEST }
/** Turns that failed together are one failure: five Specs, one session. */
export const TOGETHER = MINUTE
/** An engine answered a turn that lived longer: Core cuts one that hears nothing in five minutes. */
export const ANSWERED_AFTER = 6 * MINUTE
const lived = ({ startedAt, endedAt }: EngineTurn): number => Date.parse(endedAt) - Date.parse(startedAt)

/**
 * Two conversations failed one after the other and nobody was answered in between: whatever was said, it is their engine's and
 * not theirs. What failed longer ago than two of the longest pauses says nothing of what fails now.
 */
function isShared(turns: readonly EngineTurn[]): boolean {
  const answered = turns.findIndex(turn => turn.ok), last = Date.parse(turns[0]?.endedAt ?? '')
  return new Set(turns.slice(0, answered < 0 ? undefined : answered).filter(turn => last - Date.parse(turn.endedAt) <= 2 * LONGEST).map(turn => turn.conversationId)).size > 1
}

/**
 * `turns`: the last one first, without the ones that somebody stopped. Those of an engine say whether it takes work: what passes
 * counts, and what nobody recognises only when more than one had it. Those of one Spec (`own`) say when it may try again: whatever it failed for.
 */
export function engineWait(turns: readonly EngineTurn[], own = false): EngineWait | null {
  const [newest] = turns, isAnything = own || isShared(turns)
  const reasonOf = ({ ok, why }: EngineTurn): WaitReason | null => ok ? null : why ?? (isAnything ? 'engine' : null)
  const reason = newest && reasonOf(newest)
  if (!newest || !reason) return null
  // One that was answered and failed later starts the count again; several in a row do not.
  const isLong = lived(newest) > ANSWERED_AFTER
  let since = newest.endedAt, tries = 0, before = Infinity
  for (const turn of turns) {
    if (!reasonOf(turn) || (isLong && lived(turn) <= ANSWERED_AFTER)) break
    const at = Date.parse(turn.endedAt)
    if (before - at >= TOGETHER) tries++
    before = at
    since = turn.endedAt
    if (!isLong && lived(turn) > ANSWERED_AFTER) break
  }
  const last = Date.parse(newest.endedAt), back = Date.parse(newest.until ?? ''), pause = last + tryAfter(tries)
  return { why: reason, since, last: newest.endedAt, ...(newest.said ? { said: newest.said } : {}), tries, next: new Date(back > last ? Math.min(back, pause) : pause).toISOString(), ...((reason === 'provider' || reason === 'engine') && lived(newest) >= TOGETHER ? { isSlow: true } : {}) }
}

/** No turn of a Spec was ever answered: none ended well, and none lived long enough to have been. */
export const isUnheard = (own: readonly EngineTurn[]): boolean => own.length > 0 && own.every(turn => !turn.ok && lived(turn) <= ANSWERED_AFTER)

/**
 * The last turn of a Spec was cut by something that says nothing about its work. One that fails again after its engine has
 * answered somebody else, with the same model, is not: it is that Spec that its engine refuses, and that does not pass.
 */
export function isCut([last, before]: readonly EngineTurn[], ofEngine: readonly EngineTurn[]): boolean {
  if (!last || last.ok || !(last.why || isShared(ofEngine))) return false
  // A usage limit is of the account or of a model, never of what was asked.
  if (last.why === 'quota') return true
  return !before || before.ok || !ofEngine.some(turn => turn.ok && turn.model === last.model && turn.endedAt > before.endedAt && turn.endedAt < last.endedAt)
}
