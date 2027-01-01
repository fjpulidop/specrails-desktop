/**
 * How the build of a Spec goes on one computer, as the others see it. The computer that builds it tells
 * only what it knows by itself: a Spec that changed hands has one of these for each computer that worked on it.
 */
export interface SpecProgress extends SpecDone {
  /** Its agent is working since. What it takes until now is not in `workedMs`. */
  workingSince?: string
  /** Why its agent waits, in one of the two words that every version of the app reads. */
  held?: 'quota' | 'network'
  /** The same said better, when it is another thing: its service is down, it asks to sign in, its engine does not open, or the hour limit of its list has come. */
  why?: 'provider' | 'signin' | 'engine' | 'hour'
  /** It is being delivered: verified, reviewed, or put in its pull request. */
  delivering?: true
  /** A spending limit of that computer is used up. */
  limitSpent?: true
  /** The step of its plan it is on. */
  step?: { number: number; of: number; text: string }
  asks?: SpecAsks
}
/**
 * What it lets the person decide from another of their computers. Each `seen` says what was there when it was told: only the
 * computer that wrote it knows what it is made of. It comes back with the answer, and one that was given to something else does nothing.
 */
export interface SpecAsks {
  /** It is being built: to stop it. */
  build?: string
  /** The changes of its criteria that wait for an answer, by their id in the record. */
  changes?: Array<{ id: string; seen: string }>
  /** Everything passes and only the person's word is missing, or the reviews ran out and these findings still block. */
  delivery?: { waits: 'word' | 'findings'; findings?: string[]; seen: string }
}

export interface SpecDone {
  /** What its finished turns took, since the Spec was saved. */
  workedMs: number
  /** Null: the provider does not say what it costs. */
  spentUsd: number | null
  turns: number
}
export type TotalProgress = SpecDone
/** What a computer did, without what goes on: all there is to say of one that has stopped, or that nobody can see. */
export const whatItDid = ({ workedMs, spentUsd, turns }: SpecDone): SpecDone => ({ workedMs, spentUsd, turns })
/** Something goes on there. */
export const isGoingOn = ({ workingSince, held, delivering, limitSpent, step, asks }: SpecProgress): boolean => !!(workingSince || held || delivering || limitSpent || step || asks)
/**
 * What a computer leaves said of a Spec that it builds when it stops taking part. A rail that is not over waits for the
 * connection, as the one of a computer that nobody can see.
 */
export function leavingSaid(part: SpecProgress, { mode, state }: { mode?: unknown; state?: unknown }, railIsOver: boolean): SpecProgress {
  const waits = mode === 'alone' && (state === 'building' || (state === 'delivered' && !railIsOver))
  return { ...whatItDid(part), ...(waits ? { held: 'network' as const } : {}) }
}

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

const isText = (value: unknown): value is string => typeof value === 'string' && value !== ''
function readAsks(value: SpecAsks | null | undefined): SpecAsks | undefined {
  if (!value || typeof value !== 'object') return undefined
  const changes = Array.isArray(value.changes) ? value.changes.filter(change => isText(change?.id) && isText(change.seen)).map(({ id, seen }) => ({ id, seen })) : [], { waits, findings, seen } = value.delivery ?? {}
  const asks: SpecAsks = {
    ...(isText(value.build) ? { build: value.build } : {}), ...(changes.length ? { changes } : {}),
    ...(isText(seen) && (waits === 'word' || waits === 'findings') ? { delivery: { waits, ...(Array.isArray(findings) ? { findings: findings.filter(isText) } : {}), seen } } : {}),
  }
  return Object.keys(asks).length ? asks : undefined
}
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
/** What each computer says of a Spec, as another one wrote it: what is not understood is left out. */
export function readProgress(value: unknown): Record<string, SpecProgress> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return Object.fromEntries(Object.entries(value).flatMap(([computer, part]: [string, Partial<SpecProgress> | null]) => {
    if (!part || typeof part !== 'object' || !isNumber(part.workedMs)) return []
    const { workedMs, spentUsd, turns, workingSince, held, why, delivering, limitSpent, step } = part, asks = readAsks(part.asks)
    return [[computer, {
      workedMs, spentUsd: isNumber(spentUsd) ? spentUsd : null, turns: isNumber(turns) ? turns : 0,
      ...(typeof workingSince === 'string' && Number.isFinite(Date.parse(workingSince)) ? { workingSince } : {}), ...(held === 'quota' || held === 'network' ? { held } : {}), ...(why === 'provider' || why === 'signin' || why === 'engine' || why === 'hour' ? { why } : {}),
      ...(delivering === true ? { delivering } : {}), ...(limitSpent === true ? { limitSpent } : {}),
      ...(step && isNumber(step.number) && isNumber(step.of) && typeof step.text === 'string' ? { step: { number: step.number, of: step.of, text: step.text } } : {}),
      ...(asks ? { asks } : {}),
    }]]
  }))
}
/** How it goes on the computer that has it, with what all of them have worked and spent. Null: nobody has said anything of it. */
export function progressOn(computer: string, parts: Record<string, SpecProgress>): SpecProgress | null {
  const all = Object.values(parts)
  return all.length ? { ...parts[computer], ...totalProgress(all) } : null
}
