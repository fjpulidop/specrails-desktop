/**
 * Receipt carry, per project: when may a run skip the second full suite run after the archive
 * and stand on the receipt it already holds (Core `receiptCarry`, `openspec-archive` param
 * `carryReceipt`)?
 *
 * Core gives the two modes and, in `compare`, says whether the full verification after the
 * archive agreed with its carry decision. Trusting that decision is this policy:
 *
 * - A project starts in `compare`: the suite still runs after the archive and nothing is skipped.
 * - A loop earns trust with `promoteAfter` consecutive successful deliveries whose comparison
 *   AGREED, all on the same verification plan (the project's own plan, `receiptCarryTrustKey`).
 *   Trust is earned per loop: a plan proven for one recipe says nothing about another's.
 * - One disagreement, from any loop, sends the project back to `compare` and every loop starts
 *   over. A different plan hash starts that loop over.
 * - A trusted loop is audited: after `sampleEvery - 1` carried deliveries its next launch runs in
 *   `compare` again, inside the run, before the delivery is offered.
 * - `compare` set by the person stays: it measures and is never promoted until they turn
 *   `autoPromote` on (or set `trusted`).
 * - `off` is the person's switch: nothing is carried and nothing is measured.
 *
 * The stored mode is `off | compare | trusted` (default `compare`). The person can set it; setting
 * `trusted` allows promotion but never skips the earning, setting `compare` starts every loop over.
 * State lives in the project's own database (`queue_state`), so it never crosses projects.
 */
import type { DbInstance } from '../../../db'
import type { LoopGraph } from './loop-graph'
import { withReceiptCarryMode } from './loop-implement-recipe'

export const RECEIPT_CARRY_MODES = ['off', 'compare', 'trusted'] as const
export type ReceiptCarryMode = typeof RECEIPT_CARRY_MODES[number]

export const DEFAULT_RECEIPT_CARRY_PROMOTE_AFTER = 5
export const DEFAULT_RECEIPT_CARRY_SAMPLE_EVERY = 20
const PROMOTE_AFTER_RANGE = { min: 2, max: 50 } as const
const SAMPLE_EVERY_RANGE = { min: 2, max: 200 } as const
const HISTORY_CAP = 20
const COUNTED_RUNS_CAP = 60
const LOOPS_CAP = 50

export interface ReceiptCarrySettings {
  mode: ReceiptCarryMode
  /** Promote a loop to `trusted` by itself once it has earned it. Off: only the person's `trusted` does. */
  autoPromote: boolean
  /** Consecutive agreeing compare deliveries a loop needs. */
  promoteAfter: number
  /** A trusted loop is compared again once every this many deliveries. */
  sampleEvery: number
}

export interface ReceiptCarryLoopState {
  /** The verification plan the streak was earned on; null until a comparison named one. */
  planHash: string | null
  /** Consecutive agreeing compare deliveries on that plan. */
  agreed: number
  /** Deliveries carried since the last comparison (the audit counter). */
  carriedSinceAudit: number
  lastResult: 'agreed' | 'disagreed' | 'inconclusive' | 'carried' | null
  lastRunId: string | null
  lastAt: string | null
}

export interface ReceiptCarryHistoryEntry {
  at: string
  event: 'promoted' | 'demoted' | 'set' | 'plan_changed'
  loopId?: string
  runId?: string
  /** Why: `agreements`, `disagreed`, `plan_changed`, `person`. */
  reason: string
  mode: ReceiptCarryMode
}

export interface ReceiptCarryState {
  settings: ReceiptCarrySettings
  loops: Record<string, ReceiptCarryLoopState>
  /** Runs already counted, so a settlement replayed after a restart never counts twice. */
  countedRuns: string[]
  history: ReceiptCarryHistoryEntry[]
}

export class ReceiptCarrySettingsError extends Error {
  constructor(message: string) { super(message); this.name = 'ReceiptCarrySettingsError' }
}

/**
 * `autoPromote` is ON by default: a loop that earned it (`promoteAfter` deliveries in a row whose full
 * verification after the archive agreed) stops running the suite twice. A project still starts in
 * `compare`, where nothing is skipped. Every later step that needs fresh evidence (base refresh,
 * delivery recovery) runs the suite again (`deliveryVerificationCut`). The person's own setting
 * wins: `autoPromote: false`, `off`, or `compare` set by hand, which turns `autoPromote` off.
 */
export const defaultReceiptCarrySettings = (): ReceiptCarrySettings => ({ mode: 'compare', autoPromote: true, promoteAfter: DEFAULT_RECEIPT_CARRY_PROMOTE_AFTER, sampleEvery: DEFAULT_RECEIPT_CARRY_SAMPLE_EVERY })
const emptyLoop = (): ReceiptCarryLoopState => ({ planHash: null, agreed: 0, carriedSinceAudit: 0, lastResult: null, lastRunId: null, lastAt: null })
export const emptyReceiptCarryState = (): ReceiptCarryState => ({ settings: defaultReceiptCarrySettings(), loops: {}, countedRuns: [], history: [] })

type Row = Record<string, unknown>
const record = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}
const intIn = (value: unknown, range: { min: number; max: number }, fallback: number): number => typeof value === 'number' && Number.isInteger(value) && value >= range.min && value <= range.max ? value : fallback
const LOOP_ID = /^[A-Za-z0-9][A-Za-z0-9:._-]{0,119}$/

/** Strict parse of the person's change. Unknown keys and out-of-range values are rejected, never coerced. */
export function parseReceiptCarrySettingsPatch(input: unknown): Partial<ReceiptCarrySettings> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new ReceiptCarrySettingsError('The receipt carry settings must be an object')
  const values = input as Row, patch: Partial<ReceiptCarrySettings> = {}
  const unknown = Object.keys(values).filter(key => !['mode', 'autoPromote', 'promoteAfter', 'sampleEvery'].includes(key))
  if (unknown.length) throw new ReceiptCarrySettingsError(`Unknown receipt carry setting: ${unknown.join(', ')}`)
  if (values.mode !== undefined) {
    if (!(RECEIPT_CARRY_MODES as readonly unknown[]).includes(values.mode)) throw new ReceiptCarrySettingsError(`mode must be one of: ${RECEIPT_CARRY_MODES.join(', ')}`)
    patch.mode = values.mode as ReceiptCarryMode
  }
  if (values.autoPromote !== undefined) {
    if (typeof values.autoPromote !== 'boolean') throw new ReceiptCarrySettingsError('autoPromote must be a boolean')
    patch.autoPromote = values.autoPromote
  }
  for (const [key, range] of [['promoteAfter', PROMOTE_AFTER_RANGE], ['sampleEvery', SAMPLE_EVERY_RANGE]] as const) {
    if (values[key] === undefined) continue
    const value = values[key]
    if (typeof value !== 'number' || !Number.isInteger(value) || value < range.min || value > range.max) throw new ReceiptCarrySettingsError(`${key} must be an integer from ${range.min} to ${range.max}`)
    patch[key] = value
  }
  return patch
}

/** A stored value that no longer parses reads as the default (`compare`): never as trust. */
export function parseReceiptCarryState(settingsRaw: string | null | undefined, stateRaw: string | null | undefined): ReceiptCarryState {
  const state = emptyReceiptCarryState()
  let settings: Row = {}, stored: Row = {}, readable = true
  try { settings = record(JSON.parse(settingsRaw ?? '{}')) } catch { readable = false }
  try { stored = record(JSON.parse(stateRaw ?? '{}')) } catch { /* nothing earned */ }
  state.settings = {
    mode: (RECEIPT_CARRY_MODES as readonly unknown[]).includes(settings.mode) ? settings.mode as ReceiptCarryMode : 'compare',
    // Never set: the default. Settings that cannot be read may hold the person's "no".
    autoPromote: settings.autoPromote === undefined ? readable && state.settings.autoPromote : settings.autoPromote === true,
    promoteAfter: intIn(settings.promoteAfter, PROMOTE_AFTER_RANGE, DEFAULT_RECEIPT_CARRY_PROMOTE_AFTER),
    sampleEvery: intIn(settings.sampleEvery, SAMPLE_EVERY_RANGE, DEFAULT_RECEIPT_CARRY_SAMPLE_EVERY),
  }
  for (const [loopId, raw] of Object.entries(record(stored.loops)).slice(0, LOOPS_CAP)) {
    const loop = record(raw)
    if (!LOOP_ID.test(loopId)) continue
    state.loops[loopId] = {
      planHash: typeof loop.planHash === 'string' && loop.planHash ? loop.planHash.slice(0, 128) : null,
      agreed: intIn(loop.agreed, { min: 0, max: 100_000 }, 0), carriedSinceAudit: intIn(loop.carriedSinceAudit, { min: 0, max: 100_000 }, 0),
      lastResult: ['agreed', 'disagreed', 'inconclusive', 'carried'].includes(String(loop.lastResult)) ? loop.lastResult as ReceiptCarryLoopState['lastResult'] : null,
      lastRunId: typeof loop.lastRunId === 'string' ? loop.lastRunId.slice(0, 128) : null, lastAt: typeof loop.lastAt === 'string' ? loop.lastAt.slice(0, 40) : null,
    }
  }
  state.countedRuns = (Array.isArray(stored.countedRuns) ? stored.countedRuns : []).filter((id): id is string => typeof id === 'string').slice(-COUNTED_RUNS_CAP)
  state.history = (Array.isArray(stored.history) ? stored.history : []).map(record)
    .filter(entry => typeof entry.at === 'string' && ['promoted', 'demoted', 'set', 'plan_changed'].includes(String(entry.event)) && (RECEIPT_CARRY_MODES as readonly unknown[]).includes(entry.mode))
    .slice(-HISTORY_CAP).map(entry => ({
      at: String(entry.at).slice(0, 40), event: entry.event as ReceiptCarryHistoryEntry['event'], reason: String(entry.reason ?? '').slice(0, 40), mode: entry.mode as ReceiptCarryMode,
      ...(typeof entry.loopId === 'string' ? { loopId: entry.loopId.slice(0, 120) } : {}), ...(typeof entry.runId === 'string' ? { runId: entry.runId.slice(0, 128) } : {}),
    }))
  return state
}

/** Has this loop earned trust on its current plan? */
export const loopEarnedTrust = (state: ReceiptCarryState, loopId: string): boolean => (state.loops[loopId]?.agreed ?? 0) >= state.settings.promoteAfter

/** Is a trusted loop due for its audit (its next launch compares again)? */
export const loopAuditDue = (state: ReceiptCarryState, loopId: string): boolean => (state.loops[loopId]?.carriedSinceAudit ?? 0) >= state.settings.sampleEvery - 1

/**
 * The mode the next launch of this loop passes to its recipe. Pure. `trusted` only for a loop
 * that earned it, in a project whose mode is `trusted`, and that is not due for its audit.
 */
export function receiptCarryModeFor(state: ReceiptCarryState, loopId: string): ReceiptCarryMode {
  if (state.settings.mode === 'off') return 'off'
  if (state.settings.mode === 'trusted' && loopEarnedTrust(state, loopId) && !loopAuditDue(state, loopId)) return 'trusted'
  return 'compare'
}

export interface ReceiptCarryOutcome {
  loopId: string
  runId: string
  /** The run's accepted outcome; an agreement counts only on a success (a delivery). */
  outcome: string
  /** What Core reported for the run (`RunEvidence.carry`); null when it carried and compared nothing. */
  carry: { carried: boolean; comparison: 'agreed' | 'disagreed' | 'inconclusive' | null; planHash?: string; configuredPlanHash?: string } | null
  at: string
}

export type ReceiptCarryTransition = 'promoted' | 'demoted' | 'plan_changed' | null

/**
 * The plan a loop's trust is bound to. Core's `planHash` covers every command of the receipt, the
 * ones a role proposed for the ticket included, so it differs from ticket to ticket and a loop bound
 * to it would start over on every delivery. `configuredPlanHash` is the project's own plan (its
 * configured checks) and stays the same until the project changes them. A Core that does not name
 * it, and a plan made only of proposals, fall back to `planHash`: such a loop earns no trust, which
 * is the safe side.
 */
export const receiptCarryTrustKey = (carry: { planHash?: string; configuredPlanHash?: string }): string | null => carry.configuredPlanHash || carry.planHash || null

/** Pure: the state after one settled run, and whether the project's mode moved. */
export function applyReceiptCarryOutcome(state: ReceiptCarryState, outcome: ReceiptCarryOutcome): { state: ReceiptCarryState; transition: ReceiptCarryTransition } {
  const { carry, loopId, runId } = outcome
  if (!carry || (!carry.carried && carry.comparison === null) || !LOOP_ID.test(loopId) || state.countedRuns.includes(runId)) return { state, transition: null }
  const next: ReceiptCarryState = { settings: { ...state.settings }, loops: { ...state.loops }, countedRuns: [...state.countedRuns, runId].slice(-COUNTED_RUNS_CAP), history: [...state.history] }
  const loop: ReceiptCarryLoopState = { ...(next.loops[loopId] ?? emptyLoop()), lastRunId: runId, lastAt: outcome.at }
  next.loops[loopId] = loop
  const note = (event: ReceiptCarryHistoryEntry['event'], reason: string) => { next.history = [...next.history, { at: outcome.at, event, loopId, runId, reason, mode: next.settings.mode }].slice(-HISTORY_CAP) }
  let transition: ReceiptCarryTransition = null
  const planHash = receiptCarryTrustKey(carry)
  if (carry.comparison === null) {
    // A trusted carry: nothing was checked again, so it only moves the audit counter.
    loop.lastResult = 'carried'
    if (planHash && loop.planHash && planHash !== loop.planHash) {
      // The verification plan changed under a trusted loop (a check was added or removed): the trust
      // was earned on another plan, so this loop compares again from zero, starting with its next launch.
      loop.agreed = 0
      loop.carriedSinceAudit = 0
      loop.planHash = planHash
      note('plan_changed', 'plan_changed')
      return { state: next, transition: 'plan_changed' }
    }
    if (outcome.outcome === 'success') loop.carriedSinceAudit += 1
    return { state: next, transition }
  }
  loop.lastResult = carry.comparison
  if (planHash && loop.planHash && planHash !== loop.planHash) {
    // Another verification plan: what the old one proved does not transfer.
    loop.agreed = 0
    loop.carriedSinceAudit = 0
    transition = 'plan_changed'
    note('plan_changed', 'plan_changed')
  }
  if (planHash) loop.planHash = planHash
  if (carry.comparison === 'disagreed') {
    // The carry called the tree identical and a check failed on it: nobody keeps their trust.
    const wasTrusted = next.settings.mode === 'trusted'
    for (const id of Object.keys(next.loops)) next.loops[id] = { ...next.loops[id]!, agreed: 0, carriedSinceAudit: 0 }
    next.loops[loopId] = { ...next.loops[loopId]!, lastResult: 'disagreed', lastRunId: runId, lastAt: outcome.at, planHash: loop.planHash }
    if (next.settings.mode !== 'off') next.settings.mode = 'compare'
    note('demoted', 'disagreed')
    return { state: next, transition: wasTrusted ? 'demoted' : transition }
  }
  if (carry.comparison === 'agreed' && outcome.outcome === 'success') {
    loop.agreed += 1
    loop.carriedSinceAudit = 0
    if (next.settings.mode === 'compare' && next.settings.autoPromote && loop.agreed >= next.settings.promoteAfter) {
      next.settings.mode = 'trusted'
      transition = 'promoted'
      note('promoted', 'agreements')
    }
  }
  // Inconclusive (every command was reused): nothing learnt, nothing counted; a due audit stays due.
  return { state: next, transition }
}

/** Pure: the person's change. `compare` set by hand starts every loop over and stays (no promotion); `trusted` never skips the earning. */
export function applyReceiptCarrySettings(state: ReceiptCarryState, patch: Partial<ReceiptCarrySettings>, at: string): ReceiptCarryState {
  const next: ReceiptCarryState = { settings: { ...state.settings, ...(patch.mode === 'compare' ? { autoPromote: false } : {}), ...patch }, loops: { ...state.loops }, countedRuns: state.countedRuns, history: state.history }
  if (patch.mode !== undefined && patch.mode !== state.settings.mode) {
    if (patch.mode === 'compare') for (const id of Object.keys(next.loops)) next.loops[id] = { ...next.loops[id]!, agreed: 0, carriedSinceAudit: 0 }
    next.history = [...state.history, { at, event: 'set' as const, reason: 'person', mode: patch.mode }].slice(-HISTORY_CAP)
  }
  return next
}

// ── Storage (the project's own queue_state) ──────────────────────────────────

const SETTINGS_KEY = 'config.receipt_carry'
const STATE_KEY = 'state.receipt_carry'

export function readReceiptCarryState(db: DbInstance): ReceiptCarryState {
  try {
    const rows = db.prepare('SELECT key, value FROM queue_state WHERE key IN (?, ?)').all(SETTINGS_KEY, STATE_KEY) as Array<{ key: string; value: string }>
    const byKey = new Map(rows.map(row => [row.key, row.value]))
    return parseReceiptCarryState(byKey.get(SETTINGS_KEY), byKey.get(STATE_KEY))
  } catch { return emptyReceiptCarryState() }
}

function writeReceiptCarryState(db: DbInstance, state: ReceiptCarryState): void {
  const put = db.prepare('INSERT OR REPLACE INTO queue_state (key, value) VALUES (?, ?)')
  put.run(SETTINGS_KEY, JSON.stringify(state.settings))
  put.run(STATE_KEY, JSON.stringify({ loops: state.loops, countedRuns: state.countedRuns, history: state.history }))
}

/**
 * The graph a launch of this loop runs: its archive step carries the mode the project's policy
 * gives this loop today (`off`, `compare` or, for a loop that earned it, `trusted`). Only a graph
 * built for a Core with `receiptCarry` has the param, so any other graph is returned as it is. This
 * is the one place a launch reads the policy: the person's `off` and an earned `trusted` both take
 * effect here.
 */
export function launchGraphWithReceiptCarry(db: DbInstance, loopId: string, graph: LoopGraph): LoopGraph {
  const archive = graph.nodes.find(node => node.id === 'archive')
  if (typeof archive?.data?.params?.carryReceipt !== 'string') return graph
  return withReceiptCarryMode(graph, receiptCarryModeFor(readReceiptCarryState(db), loopId))
}

/**
 * The `carryReceipt` mode a launch of this loop gives its recipe (recipe option `receiptCarry`).
 * `off` for a Core that does not announce `receiptCarry`: an older Core rejects the parameter.
 */
export function resolveReceiptCarryMode(db: DbInstance, loopId: string, capabilities?: Record<string, number>): ReceiptCarryMode {
  if (capabilities?.receiptCarry !== 1) return 'off'
  return receiptCarryModeFor(readReceiptCarryState(db), loopId)
}

/** Count one settled run. Read and write share a transaction, so two settlements never lose a count. */
export function recordReceiptCarryOutcome(db: DbInstance, outcome: ReceiptCarryOutcome): { transition: ReceiptCarryTransition; state: ReceiptCarryState } {
  const apply = db.transaction(() => {
    const result = applyReceiptCarryOutcome(readReceiptCarryState(db), outcome)
    if (result.state.countedRuns.includes(outcome.runId)) writeReceiptCarryState(db, result.state)
    return result
  })
  return apply()
}

/** Apply the person's change (validated) and return the new state. */
export function updateReceiptCarrySettings(db: DbInstance, input: unknown, at: string = new Date().toISOString()): ReceiptCarryState {
  const patch = parseReceiptCarrySettingsPatch(input)
  const apply = db.transaction(() => {
    const next = applyReceiptCarrySettings(readReceiptCarryState(db), patch, at)
    writeReceiptCarryState(db, next)
    return next
  })
  return apply()
}

export interface ReceiptCarryView {
  mode: ReceiptCarryMode
  autoPromote: boolean
  promoteAfter: number
  sampleEvery: number
  loops: Array<{
    loopId: string
    /** What the next launch of this loop will pass to Core. */
    nextMode: ReceiptCarryMode
    earned: boolean
    agreed: number
    /** Agreeing deliveries still needed. */
    remaining: number
    auditDue: boolean
    carriedSinceAudit: number
    lastResult: ReceiptCarryLoopState['lastResult']
    lastRunId: string | null
    lastAt: string | null
    planHash: string | null
  }>
  history: ReceiptCarryHistoryEntry[]
}

/** The policy as a person reads it: the mode, and where each loop stands. */
export function receiptCarryView(state: ReceiptCarryState): ReceiptCarryView {
  return {
    ...state.settings,
    loops: Object.entries(state.loops).sort(([a], [b]) => a.localeCompare(b)).map(([loopId, loop]) => ({
      loopId, nextMode: receiptCarryModeFor(state, loopId), earned: loopEarnedTrust(state, loopId), agreed: loop.agreed, remaining: Math.max(0, state.settings.promoteAfter - loop.agreed),
      auditDue: loopEarnedTrust(state, loopId) && loopAuditDue(state, loopId), carriedSinceAudit: loop.carriedSinceAudit, lastResult: loop.lastResult, lastRunId: loop.lastRunId, lastAt: loop.lastAt, planHash: loop.planHash,
    })),
    history: state.history,
  }
}
