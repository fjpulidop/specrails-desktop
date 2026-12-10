/**
 * Loop scorecard: pure rules. One loop run row is one ATTEMPT; the attempts of one piece of
 * work form a LINEAGE. Everything here is computed from an attempt's own facts (its own step
 * events, its own Core invocations), so a fork never counts what its source already did.
 * Metric definitions: docs/internals/loop-scorecard.md.
 */

/** 2: evidence flags have writers; clean rates and the per-flag split of deliveries were added. */
export const SCORECARD_VERSION = 2

/** Where an attempt's active time went. They never overlap; with `overheadMs` they add up to the active time. */
export const TIME_BUCKETS = ['plan', 'build', 'verifyFirst', 'verifyRepeat', 'review', 'fix', 'control', 'hostTask', 'other'] as const
export type TimeBucket = typeof TIME_BUCKETS[number]
export const ROLE_BUCKETS = ['plan', 'build', 'review', 'fix', 'other'] as const
export type RoleBucket = typeof ROLE_BUCKETS[number]
export type NodeClass = RoleBucket | 'verify' | 'control' | 'hostTask'

/** What the attempt's frozen graph says about one node. */
export interface NodeFacts { kind: string | null; roleId: string | null; access: 'read' | 'write' | null }

// Nodes of the built-in loops, by id. A role id is the fallback, so a custom loop that reuses
// the built-in roles is classified too; anything else that runs a model is `other`.
const NODE_BUCKET: Readonly<Record<string, RoleBucket>> = {
  architect: 'plan', derive: 'plan',
  developer: 'build', unblock: 'build', tag: 'build',
  reviewer: 'review', review: 'review',
  fixer: 'fix', fix: 'fix', resolver: 'fix',
}
const ROLE_BUCKET: Readonly<Record<string, RoleBucket>> = {
  plan: 'plan', architect: 'plan',
  build: 'build', developer: 'build',
  assess: 'review', reviewer: 'review',
  correct: 'fix', fixer: 'fix',
}
const MODEL_KINDS = new Set(['role-turn', 'derive-change', 'implementation', 'implementation-step', 'prompt', 'decider'])

const leaf = (nodeId: string): string => nodeId.slice(nodeId.lastIndexOf('/') + 1)
const own = <T>(table: Readonly<Record<string, T>>, key: string | null): T | undefined => key !== null && Object.prototype.hasOwnProperty.call(table, key) ? table[key] : undefined

/** The bucket family of a node. `verify` is split into first / repeat per candidate by `timeBuckets`. */
export function classifyNode(nodeId: string, facts: NodeFacts | undefined): NodeClass {
  const kind = facts?.kind ?? null
  if (kind === 'verify') return 'verify'
  if (kind === 'host-task') return 'hostTask'
  if (kind === null || MODEL_KINDS.has(kind)) {
    const known = own(NODE_BUCKET, leaf(nodeId)) ?? own(ROLE_BUCKET, facts?.roleId ?? null)
    if (known) return known
    if (kind === 'derive-change') return 'plan'
    if (kind === 'implementation' || kind === 'implementation-step') return 'build'
    return 'other'
  }
  return 'control'
}

/** Does a finished step of this class change the candidate the checks run on? */
function writesCandidate(nodeClass: NodeClass, facts: NodeFacts | undefined): boolean {
  if (nodeClass === 'build' || nodeClass === 'fix') return true
  return nodeClass === 'other' && facts?.access === 'write'
}

export type AttemptResult = 'success' | 'failed' | 'stopped' | 'blocked' | 'stalled' | 'limit' | 'in_progress'

export function attemptResult(status: string, outcome: string | null): AttemptResult {
  if (status !== 'completed') return 'in_progress'
  if (outcome === 'success' || outcome === 'stopped' || outcome === 'blocked' || outcome === 'stalled') return outcome
  if (outcome === 'max-iterations' || outcome === 'max-cost') return 'limit'
  return 'failed'
}

export interface AttemptFacts {
  runId: string
  projectId: string
  loopId: string
  loopName: string | null
  provider: string | null
  model: string | null
  /** The effort the roles were really given; null = the provider default (or not recorded). */
  effort: string | null
  /** The effort the launch asked for; differs from `effort` when a Settings default was not applied. */
  effortRequested: string | null
  /** Speed experiments the attempt's graph was built with (`SPECRAILS_LOOP_EXPERIMENTS`); empty for an ordinary run. */
  experiments: string[]
  lineageId: string
  attemptNumber: number
  forkOf: string | null
  status: string
  outcome: string | null
  startedAt: string
  finishedAt: string | null
  heldMs: number
  /** Measured Core process time of this attempt; null when it was never measured. */
  activeMs: number | null
  /** Start of a Core invocation still running (epoch ms). */
  activeSinceMs: number | null
  endNodeId: string | null
  failureCode: string | null
  failureClass: string | null
  failureActor: string | null
  /** Every relaxation recorded for the attempt (`loop_runs.evidence_flags` and its `loop_evidence` record). */
  evidenceFlags: string[]
}

/**
 * One step of the attempt: its start and, once it ended for good, its end. A step waiting on
 * a pause (a question, an approval) has no end yet, only the instant it paused.
 */
export interface StepSpan { index: number; nodeId: string; startedAtMs: number; endedAtMs: number | null; pausedAtMs?: number | null }
/** One Core process of the attempt. */
export interface ActivityWindow { startMs: number; endMs: number }
/** One model invocation of the attempt, as Core recorded it. A null is "not recorded", never zero. */
export interface RoleInvocation {
  nodeId: string
  inputTokens: number | null
  cacheReadTokens: number | null
  cacheWriteTokens: number | null
  outputTokens: number | null
  costUsd: number | null
  costEstimated: boolean
}

export interface RoleTokens { invocations: number; input: number; cacheRead: number; cacheWrite: number; output: number; unrecorded: number }
const noTokens = (): RoleTokens => ({ invocations: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0, unrecorded: 0 })

export interface AttemptScorecard {
  runId: string
  projectId: string
  loopId: string
  loopName: string | null
  provider: string | null
  model: string | null
  /** The effort the roles were really given; null = the provider default (or not recorded). */
  effort: string | null
  /** The effort the launch asked for; differs from `effort` when a Settings default was not applied. */
  effortRequested: string | null
  /** Speed experiments the attempt's graph was built with (`SPECRAILS_LOOP_EXPERIMENTS`); empty for an ordinary run. */
  experiments: string[]
  lineageId: string
  attemptNumber: number
  forkOf: string | null
  result: AttemptResult
  startedAt: string
  finishedAt: string | null
  /** Time a Core process of this attempt was alive. */
  activeMs: number
  /** `measured`: recorded per Core invocation. `derived`: wall clock minus held time (older rows). */
  activeSource: 'measured' | 'derived'
  heldMs: number
  bucketsMs: Record<TimeBucket, number>
  /** `clipped`: step time inside the Core invocations only. `unclipped`: raw step time (older rows). */
  bucketSource: 'clipped' | 'unclipped'
  /** Active time outside every step (start-up, gaps between steps); null when not measured. */
  overheadMs: number | null
  /** Executions of a `verify` node. */
  suiteRuns: number
  /** Suite runs on a candidate a previous suite run of this attempt already covered. */
  verifyRepeatRuns: number
  reviewRounds: number
  /** Fix steps of THIS attempt. A fork starts at zero: its source's rounds are the source's. */
  correctionRounds: number
  tokens: Record<RoleBucket, RoleTokens>
  /** Sum of the recorded invocation costs; null when no invocation carried one. */
  costUsd: number | null
  costEstimated: boolean
  /** Invocations with tokens but a missing or zero cost: the cost above is a lower bound. */
  costUnrecorded: number
  endNodeId: string | null
  failureCode: string | null
  failureClass: string | null
  failureActor: string | null
  /**
   * What qualifies the result. `clean`: a success with no relaxation. `stacked`: a success that
   * rests on more than one relaxation at once (never clean, and reported apart).
   */
  evidence: { flags: string[]; clean: boolean; stacked: boolean }
}

function overlapMs(startMs: number, endMs: number, windows: readonly ActivityWindow[]): number {
  let total = 0
  for (const window of windows) total += Math.max(0, Math.min(endMs, window.endMs) - Math.max(startMs, window.startMs))
  return total
}

/** Overlapping windows merged, so a step is never counted twice. */
export function mergeWindows(windows: readonly ActivityWindow[]): ActivityWindow[] {
  const sorted = windows.filter(window => window.endMs > window.startMs).map(window => ({ ...window })).sort((a, b) => a.startMs - b.startMs)
  const merged: ActivityWindow[] = []
  for (const window of sorted) {
    const last = merged[merged.length - 1]
    if (last && window.startMs <= last.endMs) last.endMs = Math.max(last.endMs, window.endMs)
    else merged.push(window)
  }
  return merged
}

export interface TimeBucketResult { bucketsMs: Record<TimeBucket, number>; suiteRuns: number; verifyRepeatRuns: number; reviewRounds: number; correctionRounds: number }

/**
 * Step time by bucket. With `windows` (the attempt's Core invocations) a step counts only
 * while a Core process was alive, so a step that spans a question, a restart or a sleep of
 * the app does not carry that wait. Without windows the raw step time is used.
 *
 * A suite run is `verifyFirst` when it is the first on its candidate and `verifyRepeat`
 * otherwise. A new candidate starts when a step that writes code ends (build, fix, or an
 * unclassified role with write access); archiving does not start one, so the suite run after
 * the archive is a repeat.
 */
export function timeBuckets(steps: readonly StepSpan[], nodes: ReadonlyMap<string, NodeFacts>, windows: readonly ActivityWindow[] | null): TimeBucketResult {
  const bucketsMs = Object.fromEntries(TIME_BUCKETS.map(bucket => [bucket, 0])) as Record<TimeBucket, number>
  const merged = windows ? mergeWindows(windows) : null
  let suiteRuns = 0, verifyRepeatRuns = 0, reviewRounds = 0, correctionRounds = 0, candidateVerified = false
  for (const step of [...steps].sort((a, b) => a.startedAtMs - b.startedAtMs || a.index - b.index)) {
    const facts = nodes.get(step.nodeId) ?? nodes.get(leaf(step.nodeId))
    const nodeClass = classifyNode(step.nodeId, facts)
    // An open step runs until the last Core invocation ends (clipped); its raw time stops at its pause.
    const ms = merged ? overlapMs(step.startedAtMs, step.endedAtMs ?? Number.POSITIVE_INFINITY, merged) : Math.max(0, (step.endedAtMs ?? step.pausedAtMs ?? step.startedAtMs) - step.startedAtMs)
    let bucket: TimeBucket
    if (nodeClass === 'verify') {
      suiteRuns += 1
      bucket = candidateVerified ? 'verifyRepeat' : 'verifyFirst'
      if (candidateVerified) verifyRepeatRuns += 1
      candidateVerified = true
    } else {
      bucket = nodeClass
      if (nodeClass === 'review') reviewRounds += 1
      if (nodeClass === 'fix') correctionRounds += 1
      if (writesCandidate(nodeClass, facts)) candidateVerified = false
    }
    bucketsMs[bucket] += ms
  }
  return { bucketsMs, suiteRuns, verifyRepeatRuns, reviewRounds, correctionRounds }
}

const wallMs = (attempt: Pick<AttemptFacts, 'startedAt' | 'finishedAt'>, nowMs: number): number => {
  const start = Date.parse(attempt.startedAt), end = attempt.finishedAt ? Date.parse(attempt.finishedAt) : nowMs
  return Number.isFinite(start) && Number.isFinite(end) ? Math.max(0, end - start) : 0
}

/** Active time of one attempt and how it is known. Never includes a fork source's time. */
export function attemptActiveMs(attempt: Pick<AttemptFacts, 'activeMs' | 'activeSinceMs' | 'startedAt' | 'finishedAt' | 'heldMs' | 'status'>, nowMs: number): { activeMs: number; activeSource: 'measured' | 'derived' } {
  if (attempt.activeMs !== null) {
    const open = attempt.activeSinceMs !== null && attempt.status !== 'completed' ? Math.max(0, nowMs - attempt.activeSinceMs) : 0
    return { activeMs: attempt.activeMs + open, activeSource: 'measured' }
  }
  return { activeMs: Math.max(0, wallMs(attempt, nowMs) - attempt.heldMs), activeSource: 'derived' }
}

export function attemptScorecard(input: {
  attempt: AttemptFacts
  nodes: ReadonlyMap<string, NodeFacts>
  steps: readonly StepSpan[]
  windows: readonly ActivityWindow[]
  invocations: readonly RoleInvocation[]
  nowMs: number
}): AttemptScorecard {
  const { attempt, nodes, steps, invocations, nowMs } = input
  const { activeMs, activeSource } = attemptActiveMs(attempt, nowMs)
  const clipped = activeSource === 'measured' && input.windows.length > 0
  const time = timeBuckets(steps, nodes, clipped ? input.windows : null)
  const stepMs = TIME_BUCKETS.reduce((sum, bucket) => sum + time.bucketsMs[bucket], 0)
  const tokens = Object.fromEntries(ROLE_BUCKETS.map(bucket => [bucket, noTokens()])) as Record<RoleBucket, RoleTokens>
  let cost: number | null = null, costEstimated = false, costUnrecorded = 0
  for (const invocation of invocations) {
    const nodeClass = classifyNode(invocation.nodeId, nodes.get(invocation.nodeId) ?? nodes.get(leaf(invocation.nodeId)))
    const entry = tokens[nodeClass === 'verify' || nodeClass === 'control' || nodeClass === 'hostTask' ? 'other' : nodeClass]
    entry.invocations += 1
    entry.input += invocation.inputTokens ?? 0
    entry.cacheRead += invocation.cacheReadTokens ?? 0
    entry.cacheWrite += invocation.cacheWriteTokens ?? 0
    entry.output += invocation.outputTokens ?? 0
    if (invocation.inputTokens === null && invocation.outputTokens === null) entry.unrecorded += 1
    const usedTokens = (invocation.inputTokens ?? 0) + (invocation.outputTokens ?? 0) + (invocation.cacheReadTokens ?? 0) > 0
    if (invocation.costUsd !== null && invocation.costUsd > 0) { cost = (cost ?? 0) + invocation.costUsd; costEstimated ||= invocation.costEstimated }
    else if (usedTokens) costUnrecorded += 1
    else if (invocation.costUsd === 0) cost = cost ?? 0
  }
  const result = attemptResult(attempt.status, attempt.outcome)
  return {
    runId: attempt.runId, projectId: attempt.projectId, loopId: attempt.loopId, loopName: attempt.loopName, provider: attempt.provider, model: attempt.model, effort: attempt.effort, effortRequested: attempt.effortRequested, experiments: attempt.experiments,
    lineageId: attempt.lineageId, attemptNumber: attempt.attemptNumber, forkOf: attempt.forkOf, result, startedAt: attempt.startedAt, finishedAt: attempt.finishedAt,
    activeMs, activeSource, heldMs: attempt.heldMs,
    bucketsMs: time.bucketsMs, bucketSource: clipped ? 'clipped' : 'unclipped', overheadMs: clipped ? Math.max(0, activeMs - stepMs) : null,
    suiteRuns: time.suiteRuns, verifyRepeatRuns: time.verifyRepeatRuns, reviewRounds: time.reviewRounds, correctionRounds: time.correctionRounds,
    tokens, costUsd: cost, costEstimated, costUnrecorded,
    endNodeId: attempt.endNodeId, failureCode: attempt.failureCode, failureClass: attempt.failureClass, failureActor: attempt.failureActor,
    evidence: { flags: attempt.evidenceFlags, clean: result === 'success' && attempt.evidenceFlags.length === 0, stacked: result === 'success' && attempt.evidenceFlags.length > 1 },
  }
}

// ── Lineages ─────────────────────────────────────────────────────────────────

/** The part of an attempt a lineage needs. Lineage metrics read every attempt of the lineage, whatever the window. */
export interface LineageAttempt {
  runId: string
  lineageId: string
  attemptNumber: number
  result: AttemptResult
  activeMs: number
  startedAt: string
  projectId: string
  loopId: string
  loopName: string | null
  provider: string | null
  /** The relaxations recorded for this attempt; absent = none. */
  evidenceFlags?: readonly string[]
}

export interface LineageSummary {
  lineageId: string
  /** Concluded attempts (an attempt still running or held is not one yet). */
  attempts: number
  delivered: boolean
  /** Delivered by a success that rests on no relaxation. False for a flagged delivery and without a delivery. */
  deliveredClean: boolean
  /** The relaxations of the delivering attempt (the first success); empty without one. */
  deliveryFlags: string[]
  inProgress: boolean
  /** Concluded attempts up to and including the first success; null without a success. */
  attemptsToSuccess: number | null
  /** null while the first attempt has not concluded. */
  firstAttemptSucceeded: boolean | null
  /** Active time of the non-successful attempts before the first success (all of them without one). */
  failedAttemptTaxMs: number
  /** Failed-attempt tax plus the successful attempt's own active time; null without a success. */
  activeToSuccessMs: number | null
  /** The attempt that decides which group the lineage belongs to: the first success, else the latest. */
  finalAttempt: LineageAttempt
}

export function lineageSummary(attempts: readonly LineageAttempt[]): LineageSummary {
  if (attempts.length === 0) throw new Error('A lineage has at least one attempt')
  const ordered = [...attempts].sort((a, b) => a.attemptNumber - b.attemptNumber || a.startedAt.localeCompare(b.startedAt) || a.runId.localeCompare(b.runId))
  const concluded = ordered.filter(attempt => attempt.result !== 'in_progress')
  const successAt = concluded.findIndex(attempt => attempt.result === 'success')
  const before = successAt < 0 ? concluded : concluded.slice(0, successAt)
  const failedAttemptTaxMs = before.reduce((sum, attempt) => sum + attempt.activeMs, 0)
  const first = ordered[0]
  const deliveryFlags = successAt < 0 ? [] : [...new Set(concluded[successAt].evidenceFlags ?? [])]
  return {
    lineageId: first.lineageId, attempts: concluded.length, delivered: successAt >= 0, deliveredClean: successAt >= 0 && deliveryFlags.length === 0, deliveryFlags, inProgress: ordered.some(attempt => attempt.result === 'in_progress'),
    attemptsToSuccess: successAt < 0 ? null : successAt + 1,
    firstAttemptSucceeded: first.result === 'in_progress' ? null : first.result === 'success',
    failedAttemptTaxMs, activeToSuccessMs: successAt < 0 ? null : failedAttemptTaxMs + concluded[successAt].activeMs,
    finalAttempt: successAt >= 0 ? concluded[successAt] : ordered[ordered.length - 1],
  }
}

// ── Aggregation ──────────────────────────────────────────────────────────────

export const GROUP_DIMENSIONS = ['loop', 'provider', 'project', 'day', 'week'] as const
export type GroupDimension = typeof GROUP_DIMENSIONS[number]
export interface GroupKey { loopId?: string; loopName?: string | null; provider?: string | null; projectId?: string; day?: string; week?: string }

const dayOf = (iso: string): string => { const ms = Date.parse(iso); return Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : 'unknown' }
/** The Monday (UTC) of the attempt's week. */
const weekOf = (iso: string): string => {
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return 'unknown'
  const date = new Date(ms)
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7)
  return date.toISOString().slice(0, 10)
}

export function groupKeyOf(attempt: Pick<LineageAttempt, 'loopId' | 'loopName' | 'provider' | 'projectId' | 'startedAt'>, groupBy: readonly GroupDimension[]): GroupKey {
  const key: GroupKey = {}
  if (groupBy.includes('project')) key.projectId = attempt.projectId
  if (groupBy.includes('loop')) { key.loopId = attempt.loopId; key.loopName = attempt.loopName }
  if (groupBy.includes('provider')) key.provider = attempt.provider
  if (groupBy.includes('day')) key.day = dayOf(attempt.startedAt)
  if (groupBy.includes('week')) key.week = weekOf(attempt.startedAt)
  return key
}
const keyId = (key: GroupKey): string => JSON.stringify([key.projectId ?? null, key.loopId ?? null, key.provider ?? null, key.day ?? null, key.week ?? null])

export interface Distribution { count: number; sum: number; mean: number | null; median: number | null; p90: number | null; max: number | null }
export function distribution(values: readonly number[]): Distribution {
  const sorted = [...values].sort((a, b) => a - b)
  const rank = (q: number): number | null => sorted.length ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))] : null
  const sum = sorted.reduce((total, value) => total + value, 0)
  return { count: sorted.length, sum, mean: sorted.length ? sum / sorted.length : null, median: rank(0.5), p90: rank(0.9), max: sorted.length ? sorted[sorted.length - 1] : null }
}
const ratio = (part: number, whole: number): number | null => whole > 0 ? part / whole : null

export interface ScorecardGroup {
  key: GroupKey
  attempts: {
    total: number
    concluded: number
    inProgress: number
    byResult: Record<Exclude<AttemptResult, 'in_progress'>, number>
    /** success / concluded. */
    successRate: number | null
    /** How many attempts have a measured active time (the rest is derived). */
    measured: number
  }
  /** Active time of concluded attempts. */
  activeMs: Distribution
  /** Active time of the concluded attempts that did not succeed, and its share of all active time. */
  failedAttemptActiveMs: number
  failedAttemptShare: number | null
  bucketsMs: Record<TimeBucket, number>
  bucketShare: Record<TimeBucket, number | null>
  overheadMs: number
  suiteRuns: number
  verifyRepeatRuns: number
  reviewRounds: number
  correctionRounds: number
  /** Fix steps per concluded attempt (own steps only). */
  correctionRoundsPerAttempt: number | null
  tokens: Record<RoleBucket, RoleTokens>
  costUsd: number | null
  costEstimated: boolean
  costUnrecorded: number
  /**
   * Successful attempts by what qualifies them. `clean` has no flag; `flagged` has at least one;
   * `stacked` (part of `flagged`) has more than one. `cleanRate` and `flagRate` are shares of the
   * successful attempts; a success with two flags counts in both of their rates.
   */
  evidence: { clean: number; flagged: number; stacked: number; byFlag: Record<string, number>; cleanRate: number | null; flagRate: Record<string, number | null> }
  /** Where the non-successful attempts ended, most frequent first. */
  ends: Array<{ endNodeId: string | null; failureCode: string | null; result: AttemptResult; count: number }>
  lineages: {
    total: number
    delivered: number
    inProgress: number
    /** delivered / lineages with no attempt in progress (or already delivered). Counts every delivery, flagged or not. */
    deliveryRate: number | null
    /** Lineages delivered by a success with no relaxation. */
    deliveredClean: number
    /** deliveredClean / the same lineages as `deliveryRate`: a flaky pass, a carried receipt, a delivery accepted with open findings or an unverified end is not a clean delivery. */
    cleanDeliveryRate: number | null
    /** Delivered lineages by the relaxation their delivery rests on, and each one's share of the delivered lineages. */
    deliveredByFlag: Record<string, number>
    deliveryFlagRate: Record<string, number | null>
    /** Delivered lineages whose delivery rests on more than one relaxation. */
    deliveredStacked: number
    /** Lineages whose first attempt succeeded / lineages whose first attempt concluded. */
    firstAttemptSuccessRate: number | null
    /** Attempts needed to succeed, over delivered lineages. */
    attemptsToSuccess: Distribution
    /** Active time lost to non-successful attempts, per lineage (delivered or not). */
    failedAttemptTaxMs: Distribution
    /** Failed-attempt tax of delivered lineages only: the price paid before a success. */
    failedAttemptTaxBeforeSuccessMs: number
    /** Active time from the first attempt to the success, over delivered lineages. */
    activeToSuccessMs: Distribution
  }
}

function groupOf(key: GroupKey, attempts: readonly AttemptScorecard[], lineages: readonly LineageSummary[]): ScorecardGroup {
  const concluded = attempts.filter(attempt => attempt.result !== 'in_progress')
  const byResult = { success: 0, failed: 0, stopped: 0, blocked: 0, stalled: 0, limit: 0 }
  for (const attempt of concluded) byResult[attempt.result as keyof typeof byResult] += 1
  const bucketsMs = Object.fromEntries(TIME_BUCKETS.map(bucket => [bucket, 0])) as Record<TimeBucket, number>
  const tokens = Object.fromEntries(ROLE_BUCKETS.map(bucket => [bucket, noTokens()])) as Record<RoleBucket, RoleTokens>
  const evidence = { clean: 0, flagged: 0, stacked: 0, byFlag: {} as Record<string, number> }
  const ends = new Map<string, ScorecardGroup['ends'][number]>()
  let overheadMs = 0, suiteRuns = 0, verifyRepeatRuns = 0, reviewRounds = 0, correctionRounds = 0, cost: number | null = null, costEstimated = false, costUnrecorded = 0, failedActive = 0
  for (const attempt of attempts) {
    for (const bucket of TIME_BUCKETS) bucketsMs[bucket] += attempt.bucketsMs[bucket]
    for (const bucket of ROLE_BUCKETS) for (const field of ['invocations', 'input', 'cacheRead', 'cacheWrite', 'output', 'unrecorded'] as const) tokens[bucket][field] += attempt.tokens[bucket][field]
    overheadMs += attempt.overheadMs ?? 0
    suiteRuns += attempt.suiteRuns; verifyRepeatRuns += attempt.verifyRepeatRuns; reviewRounds += attempt.reviewRounds
    if (attempt.costUsd !== null) { cost = (cost ?? 0) + attempt.costUsd; costEstimated ||= attempt.costEstimated }
    costUnrecorded += attempt.costUnrecorded
    if (attempt.result === 'in_progress') continue
    correctionRounds += attempt.correctionRounds
    if (attempt.result === 'success') {
      if (attempt.evidence.clean) evidence.clean += 1
      else { evidence.flagged += 1; if (attempt.evidence.stacked) evidence.stacked += 1; for (const flag of new Set(attempt.evidence.flags)) evidence.byFlag[flag] = (evidence.byFlag[flag] ?? 0) + 1 }
      continue
    }
    failedActive += attempt.activeMs
    const id = JSON.stringify([attempt.endNodeId, attempt.failureCode, attempt.result])
    const entry = ends.get(id) ?? { endNodeId: attempt.endNodeId, failureCode: attempt.failureCode, result: attempt.result, count: 0 }
    entry.count += 1
    ends.set(id, entry)
  }
  const activeMs = distribution(concluded.map(attempt => attempt.activeMs))
  const stepMs = TIME_BUCKETS.reduce((sum, bucket) => sum + bucketsMs[bucket], 0)
  const delivered = lineages.filter(lineage => lineage.delivered)
  const decided = lineages.filter(lineage => lineage.delivered || !lineage.inProgress)
  const firstKnown = lineages.filter(lineage => lineage.firstAttemptSucceeded !== null)
  const deliveredByFlag: Record<string, number> = {}
  for (const lineage of delivered) for (const flag of lineage.deliveryFlags) deliveredByFlag[flag] = (deliveredByFlag[flag] ?? 0) + 1
  const deliveredClean = delivered.filter(lineage => lineage.deliveredClean).length
  const shares = (counts: Record<string, number>, whole: number): Record<string, number | null> => Object.fromEntries(Object.entries(counts).map(([flag, n]) => [flag, ratio(n, whole)]))
  return {
    key,
    attempts: { total: attempts.length, concluded: concluded.length, inProgress: attempts.length - concluded.length, byResult, successRate: ratio(byResult.success, concluded.length), measured: attempts.filter(attempt => attempt.activeSource === 'measured').length },
    activeMs, failedAttemptActiveMs: failedActive, failedAttemptShare: ratio(failedActive, activeMs.sum),
    bucketsMs, bucketShare: Object.fromEntries(TIME_BUCKETS.map(bucket => [bucket, ratio(bucketsMs[bucket], stepMs)])) as Record<TimeBucket, number | null>, overheadMs,
    suiteRuns, verifyRepeatRuns, reviewRounds, correctionRounds, correctionRoundsPerAttempt: ratio(correctionRounds, concluded.length),
    tokens, costUsd: cost, costEstimated, costUnrecorded,
    evidence: { ...evidence, cleanRate: ratio(evidence.clean, byResult.success), flagRate: shares(evidence.byFlag, byResult.success) },
    ends: [...ends.values()].sort((a, b) => b.count - a.count || String(a.endNodeId).localeCompare(String(b.endNodeId))),
    lineages: {
      total: lineages.length, delivered: delivered.length, inProgress: lineages.filter(lineage => lineage.inProgress && !lineage.delivered).length,
      deliveryRate: ratio(delivered.length, decided.length),
      deliveredClean, cleanDeliveryRate: ratio(deliveredClean, decided.length), deliveredByFlag, deliveryFlagRate: shares(deliveredByFlag, delivered.length),
      deliveredStacked: delivered.filter(lineage => lineage.deliveryFlags.length > 1).length,
      firstAttemptSuccessRate: ratio(firstKnown.filter(lineage => lineage.firstAttemptSucceeded).length, firstKnown.length),
      attemptsToSuccess: distribution(delivered.map(lineage => lineage.attemptsToSuccess!)),
      failedAttemptTaxMs: distribution(lineages.map(lineage => lineage.failedAttemptTaxMs)),
      failedAttemptTaxBeforeSuccessMs: delivered.reduce((sum, lineage) => sum + lineage.failedAttemptTaxMs, 0),
      activeToSuccessMs: distribution(delivered.map(lineage => lineage.activeToSuccessMs!)),
    },
  }
}

/**
 * Aggregate attempts and their lineages. `attempts` are the attempts of the window;
 * `lineageAttempts` are ALL attempts of every lineage those belong to, so attempts-to-success
 * and the failed-attempt tax are never cut by the window. A lineage is counted in the group of
 * its final attempt (the first success, else the latest attempt).
 */
export function aggregateScorecards(input: { attempts: readonly AttemptScorecard[]; lineageAttempts: readonly LineageAttempt[]; groupBy: readonly GroupDimension[] }): { total: ScorecardGroup; groups: ScorecardGroup[] } {
  const byLineage = new Map<string, LineageAttempt[]>()
  for (const attempt of input.lineageAttempts) byLineage.set(attempt.lineageId, [...(byLineage.get(attempt.lineageId) ?? []), attempt])
  const touched = new Set(input.attempts.map(attempt => attempt.lineageId))
  const lineages = [...byLineage.entries()].filter(([id]) => touched.has(id)).map(([, attempts]) => lineageSummary(attempts))
  const total = groupOf({}, input.attempts, lineages)
  if (input.groupBy.length === 0) return { total, groups: [] }
  const groups = new Map<string, { key: GroupKey; attempts: AttemptScorecard[]; lineages: LineageSummary[] }>()
  const slot = (key: GroupKey) => { const id = keyId(key); if (!groups.has(id)) groups.set(id, { key, attempts: [], lineages: [] }); return groups.get(id)! }
  for (const attempt of input.attempts) slot(groupKeyOf(attempt, input.groupBy)).attempts.push(attempt)
  for (const lineage of lineages) slot(groupKeyOf(lineage.finalAttempt, input.groupBy)).lineages.push(lineage)
  return { total, groups: [...groups.values()].map(group => groupOf(group.key, group.attempts, group.lineages)).sort((a, b) => b.activeMs.sum - a.activeMs.sum || keyId(a.key).localeCompare(keyId(b.key))) }
}
