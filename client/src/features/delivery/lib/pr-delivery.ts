import type {
  PrDeliveryFlowReview,
  PrDeliveryLocalStash,
  PrDeliveryLocalRestore,
  PrDeliveryRiskSummary,
  ReviewRiskSeverity,
  RailDeliveryOutcome,
  RailImplementationOutcome,
  RailPrDecision,
  RailPrStateSnapshot,
  RailPrUnitOutcome,
} from '../../../types'

const DECISIONS: ReadonlySet<string> = new Set([
  'building', 'on_review', 'pr_draft', 'pr_ready', 'no_changes', 'completed', 'pr_closed',
  'superseded', 'merged', 'discarded', 'implementation_failed', 'pr_failed',
])
const PR_STATES: ReadonlySet<string> = new Set(['none', 'local-only', 'pushed', 'pr-created'])
const IMPLEMENTATION_OUTCOMES: ReadonlySet<string> = new Set([
  'running', 'succeeded', 'partially_succeeded', 'failed', 'unknown',
])
const DELIVERY_OUTCOMES: ReadonlySet<string> = new Set([
  'pending', 'ready', 'delivered', 'partial', 'no_changes',
  'retryable_failure', 'blocked', 'not_started', 'unknown',
])
const OPERATIONS: ReadonlySet<string> = new Set([
  'create-pr', 'publish', 'discard', 'poll-merge', 'merge-local', 'dismiss', 'reopen', 'acknowledge-no-changes', 'recover-and-retry', 'checkout', 'refresh-on-base',
])
const STATUS_CODES: ReadonlySet<string> = new Set([
  'implementation_running', 'implementation_failed', 'run_stopped', 'ready_for_review', 'restart_pending',
  'partial_success', 'partial_delivery', 'existing_pr_updated', 'ci_green', 'ci_needs_attention', 'no_changes',
  'commit_failed', 'branch_verification_failed', 'push_failed',
  'settlement_interrupted', 'recovery_unavailable', 'operation_interrupted', 'delivery_failed', 'local_integration_failed', 'pr_draft_ready', 'pr_ready',
  'pr_closed', 'merged', 'discarded', 'superseded', 'cleanup_incomplete',
  'review_changes_requested', 'returned_to_flow', 'local_changes_attention',
  // Conservative legacy aliases retained by old recovered rows.
  'status_failed', 'ref_mismatch',
])

/** Stable machine statuses that have localized primary copy on both surfaces. */
export function isKnownPrDeliveryStatusCode(code: string | null | undefined): code is string {
  return typeof code === 'string' && STATUS_CODES.has(code)
}

/** Older merge-local failures used the generic delivery_failed status. */
export function isLocalIntegrationFailure(delivery: { statusCode?: string | null; statusDetail?: string | null }): boolean {
  return delivery.statusCode === 'local_integration_failed'
    || (delivery.statusCode === 'delivery_failed' && /^(?:(?:merging|advancing) '[^']+': |isolated assembly produced no verifiable HEAD$)/.test(delivery.statusDetail ?? ''))
}

const INTERRUPTED_OPERATION_DETAIL_FRAGMENT = 'previous delivery action was interrupted by restart'

/** Stable-code detection with a narrow legacy-detail fallback for snapshots
 * emitted before `operation_interrupted` was added to the wire contract. */
export function isInterruptedPrDeliveryOperation(
  statusCode: string | null | undefined,
  statusDetail: string | null | undefined,
): boolean {
  return statusCode === 'operation_interrupted'
    || (typeof statusDetail === 'string' && statusDetail.toLowerCase().includes(INTERRUPTED_OPERATION_DETAIL_FRAGMENT))
}

const asString = (v: unknown): string | null => typeof v === 'string' && v.length > 0 ? v : null
const asNullableString = (v: unknown): string | null => typeof v === 'string' && v.length > 0 ? v : null

function parseDurableTimestamp(value: string | null | undefined): number | null {
  if (!value) return null
  // SQLite's datetime('now') wire value is UTC but omits both `T` and `Z`.
  // Normalize that exact durable shape before falling back to ordinary ISO.
  const sqliteUtc = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)
    ? `${value.replace(' ', 'T')}Z`
    : value
  const parsed = Date.parse(sqliteUtc)
  return Number.isFinite(parsed) ? parsed : null
}

/** Compare two durable PR snapshot versions by `updatedAt`.
 *
 * Returns the INCOMING snapshot's order relative to CURRENT, or `null` when
 * either timestamp is absent/malformed. Equal timestamps are intentionally
 * explicit: SQLite stores these values at one-second precision, so callers
 * must not mistake a tie for proof that a conflicting payload is newer.
 */
export function comparePrSnapshotUpdatedAt(
  current: string | null | undefined,
  incoming: string | null | undefined,
): -1 | 0 | 1 | null {
  const currentMs = parseDurableTimestamp(current)
  const incomingMs = parseDurableTimestamp(incoming)
  if (currentMs == null || incomingMs == null) return null
  if (incomingMs < currentMs) return -1
  if (incomingMs > currentMs) return 1
  return 0
}

function coerceUnit(v: unknown): RailPrUnitOutcome | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  if (typeof o.ticketId !== 'number' || !Number.isFinite(o.ticketId) || typeof o.branch !== 'string') return null
  const implementationOutcome = typeof o.implementationOutcome === 'string' && IMPLEMENTATION_OUTCOMES.has(o.implementationOutcome)
    ? o.implementationOutcome as RailImplementationOutcome
    : undefined
  const deliveryOutcome = typeof o.deliveryOutcome === 'string' && DELIVERY_OUTCOMES.has(o.deliveryOutcome)
    ? o.deliveryOutcome as RailDeliveryOutcome
    : undefined
  return {
    ticketId: o.ticketId,
    branch: o.branch,
    succeeded: o.succeeded === true,
    ...(asString(o.runId) ? { runId: asString(o.runId) } : {}),
    ...(implementationOutcome ? { implementationOutcome } : {}),
    ...(deliveryOutcome ? { deliveryOutcome } : {}),
    initialSha: asNullableString(o.initialSha),
    finalSha: asNullableString(o.finalSha),
    ...(typeof o.changed === 'boolean' ? { changed: o.changed } : {}),
    failureCode: asNullableString(o.failureCode),
    ...(o.branchOwnership === 'created' || o.branchOwnership === 'preexisting' || o.branchOwnership === 'borrowed-pr'
      ? { branchOwnership: o.branchOwnership }
      : {}),
    worktreePath: asNullableString(o.worktreePath),
  }
}

/** Tolerant wire coercion used by HTTP action snapshots and GET /rails hydration. */
const RISK_SEVERITIES = new Set(['high', 'medium', 'low'])

/** Tolerant read of the reviewer risk brief summary; null when absent or malformed. */
export function coerceRiskSummary(v: unknown): PrDeliveryRiskSummary | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const o = v as Record<string, unknown>
  const count = (value: unknown) => typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : 0
  const top = o.top && typeof o.top === 'object' ? o.top as Record<string, unknown> : null
  return {
    highCount: count(o.highCount),
    mediumCount: count(o.mediumCount),
    lowCount: count(o.lowCount),
    top: top && typeof top.severity === 'string' && RISK_SEVERITIES.has(top.severity) && typeof top.whatToLookAt === 'string' && top.whatToLookAt
      ? { severity: top.severity as ReviewRiskSeverity, area: asNullableString(top.area), whatToLookAt: top.whatToLookAt, ref: asNullableString(top.ref) }
      : null,
    diagnostic: o.diagnostic === true,
  }
}

const FLOW_REVIEW_ISSUES_CAP = 50

/** Defensive parse of an Intent session → Spec review outcome; null when absent or malformed. */
export function coerceFlowReview(v: unknown): PrDeliveryFlowReview | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const o = v as Record<string, unknown>
  if (o.reason !== 'review' && o.reason !== 'check') return null
  const count = (value: unknown) => typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : 0
  return {
    reason: o.reason,
    summary: asNullableString(o.summary),
    issues: Array.isArray(o.issues) ? o.issues.filter((issue): issue is string => typeof issue === 'string' && issue.trim().length > 0).slice(0, FLOW_REVIEW_ISSUES_CAP) : [],
    issuesOmitted: count(o.issuesOmitted),
    score: typeof o.score === 'number' && Number.isFinite(o.score) ? o.score : null,
    failingChecks: Array.isArray(o.failingChecks) ? o.failingChecks.flatMap((check) => {
      if (!check || typeof check !== 'object') return []
      const c = check as Record<string, unknown>
      return typeof c.command === 'string' && c.command ? [{ command: c.command, exitCode: typeof c.exitCode === 'number' && Number.isInteger(c.exitCode) ? c.exitCode : null }] : []
    }).slice(0, 10) : [],
  }
}

const LOCAL_STASH_STATES: ReadonlySet<string> = new Set(['saved', 'restored', 'needs_attention', 'released'])

/** Defensive parse of the saved-local-changes record; null when absent or malformed. */
export function coerceLocalStash(v: unknown): PrDeliveryLocalStash | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const o = v as Record<string, unknown>
  if (typeof o.sha !== 'string' || !/^[0-9a-f]{40,64}$/i.test(o.sha)) return null
  if (typeof o.state !== 'string' || !LOCAL_STASH_STATES.has(o.state)) return null
  return {
    sha: o.sha,
    name: typeof o.name === 'string' ? o.name : '',
    branch: typeof o.branch === 'string' ? o.branch : '',
    state: o.state as PrDeliveryLocalStash['state'],
    restoreBranch: asNullableString(o.restoreBranch),
    conflictPaths: Array.isArray(o.conflictPaths) ? o.conflictPaths.filter((p): p is string => typeof p === 'string' && p.length > 0).slice(0, 20) : [],
    ...(() => { const restore = coerceLocalRestore(o.restore); return restore ? { restore } : {} })(),
    savedAt: typeof o.savedAt === 'string' ? o.savedAt : '',
    updatedAt: typeof o.updatedAt === 'string' ? o.updatedAt : '',
  }
}

const LOCAL_RESTORE_STATUSES: ReadonlySet<string> = new Set(['resolving', 'ready', 'failed', 'brought_back', 'discarded'])
const SHA_RE = /^[0-9a-f]{40,64}$/i
const strList = (v: unknown, max: number): string[] => Array.isArray(v) ? v.filter((p): p is string => typeof p === 'string' && p.length > 0).slice(0, max) : []
const countOrNull = (v: unknown): number | null => typeof v === 'number' && Number.isFinite(v) ? v : null

/** Defensive parse of the server-side restore branch; null when absent or malformed. */
export function coerceLocalRestore(v: unknown): PrDeliveryLocalRestore | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const o = v as Record<string, unknown>
  if (typeof o.status !== 'string' || !LOCAL_RESTORE_STATUSES.has(o.status) || typeof o.branch !== 'string' || !o.branch) return null
  return {
    status: o.status as PrDeliveryLocalRestore['status'],
    branch: o.branch,
    baseSha: typeof o.baseSha === 'string' && SHA_RE.test(o.baseSha) ? o.baseSha : null,
    commitSha: typeof o.commitSha === 'string' && SHA_RE.test(o.commitSha) ? o.commitSha : null,
    resolvedBy: o.resolvedBy === 'clean' || o.resolvedBy === 'resolver' ? o.resolvedBy : null,
    managedPaths: strList(o.managedPaths, 50),
    conflictPaths: strList(o.conflictPaths, 20),
    files: Array.isArray(o.files)
      ? o.files.flatMap((f) => {
        if (!f || typeof f !== 'object') return []
        const r = f as Record<string, unknown>
        return typeof r.path === 'string' && r.path ? [{ path: r.path, added: countOrNull(r.added), removed: countOrNull(r.removed) }] : []
      }).slice(0, 50)
      : [],
    detail: typeof o.detail === 'string' ? o.detail : null,
    updatedAt: typeof o.updatedAt === 'string' ? o.updatedAt : '',
  }
}

/** The restore branch still needs the person (review / bring back / discard). */
export function localRestorePending(stash: PrDeliveryLocalStash | null | undefined): boolean {
  const status = stash?.restore?.status
  return status === 'resolving' || status === 'ready' || status === 'failed'
}

/** The saved stash still holds the person's work (Restore / copy name apply). */
export function localStashHeld(stash: PrDeliveryLocalStash | null | undefined): stash is PrDeliveryLocalStash {
  return !!stash && (stash.state === 'saved' || stash.state === 'needs_attention')
}

export function coerceRailPrStateSnapshot(v: unknown, fallbackRailIndex?: number): RailPrStateSnapshot | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  const prDeliveryId = asString(o.prDeliveryId) ?? asString(o.id)
  const railIndex = typeof o.railIndex === 'number' && Number.isFinite(o.railIndex) ? o.railIndex : fallbackRailIndex
  if (!prDeliveryId || railIndex == null || typeof o.decision !== 'string' || !DECISIONS.has(o.decision)) return null
  const implementationOutcome = typeof o.implementationOutcome === 'string' && IMPLEMENTATION_OUTCOMES.has(o.implementationOutcome)
    ? o.implementationOutcome as RailImplementationOutcome
    : undefined
  const deliveryOutcome = typeof o.deliveryOutcome === 'string' && DELIVERY_OUTCOMES.has(o.deliveryOutcome)
    ? o.deliveryOutcome as RailDeliveryOutcome
    : undefined
  const rawUnits = Array.isArray(o.units) ? o.units : Array.isArray(o.branches) ? o.branches : []
  const units = rawUnits.map(coerceUnit).filter((unit): unit is RailPrUnitOutcome => unit !== null)
  return {
    prDeliveryId,
    railIndex,
    railKey: typeof o.railKey === 'string' ? o.railKey : '',
    ticketIds: Array.isArray(o.ticketIds) ? o.ticketIds.filter((n): n is number => typeof n === 'number' && Number.isFinite(n)) : [],
    baseBranch: typeof o.baseBranch === 'string' ? o.baseBranch : '',
    branch: asNullableString(o.branch),
    prUrl: asNullableString(o.prUrl),
    prNumber: typeof o.prNumber === 'number' && Number.isInteger(o.prNumber) && o.prNumber > 0 ? o.prNumber : null,
    prState: typeof o.prState === 'string' && PR_STATES.has(o.prState)
      ? o.prState as RailPrStateSnapshot['prState']
      : 'none',
    decision: o.decision as RailPrDecision,
    runIds: Array.isArray(o.runIds)
      ? o.runIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
      : units.map((unit) => unit.runId).filter((id): id is string => typeof id === 'string' && id.length > 0),
    originConversationId: asNullableString(o.originConversationId),
    ...(() => { const riskSummary = coerceRiskSummary(o.riskSummary); return riskSummary ? { riskSummary } : {} })(),
    ...(() => { const flowReview = coerceFlowReview(o.flowReview); return flowReview ? { flowReview } : {} })(),
    ...(() => { const localStash = coerceLocalStash(o.localStash); return localStash ? { localStash } : {} })(),
    ...(asString(o.loopId) ? { loopId: asString(o.loopId) } : {}),
    ...(asString(o.loopName) ? { loopName: asString(o.loopName) } : {}),
    createdAt: typeof o.createdAt === 'string' ? o.createdAt : undefined,
    updatedAt: typeof o.updatedAt === 'string' ? o.updatedAt : undefined,
    ...(implementationOutcome ? { implementationOutcome } : {}),
    ...(deliveryOutcome ? { deliveryOutcome } : {}),
    statusCode: asNullableString(o.statusCode),
    statusDetail: asNullableString(o.statusDetail),
    deliverySha: asNullableString(o.deliverySha),
    isContinuation: o.isContinuation === true,
    supersedesDeliveryId: asNullableString(o.supersedesDeliveryId),
    restoredFromDeliveryId: asNullableString(o.restoredFromDeliveryId),
    operation: typeof o.operation === 'string' && OPERATIONS.has(o.operation)
      ? o.operation as RailPrStateSnapshot['operation']
      : null,
    cleanupWarnings: Array.isArray(o.cleanupWarnings)
      ? o.cleanupWarnings.filter((warning): warning is string => typeof warning === 'string' && warning.length > 0)
      : [],
    safetyArchives: Array.isArray(o.safetyArchives)
      ? o.safetyArchives.filter((archive): archive is string => typeof archive === 'string' && archive.length > 0)
      : [],
    units,
    executionManifest: o.executionManifest && typeof o.executionManifest === 'object' && (o.executionManifest as {version?: unknown}).version === 1
      ? o.executionManifest as RailPrStateSnapshot['executionManifest'] : undefined,
    repositoryDeliveries: Array.isArray(o.repositoryDeliveries) ? o.repositoryDeliveries.slice(0, 100).flatMap((value) => {
      if (!value || typeof value !== 'object') return []
      const repo = value as Record<string, unknown>
      if (typeof repo.repositoryId !== 'string' || typeof repo.deliveryId !== 'string' || typeof repo.name !== 'string' || typeof repo.path !== 'string') return []
      const child = coerceRailPrStateSnapshot({ ...repo, prDeliveryId: repo.deliveryId, repositoryDeliveries: undefined }, railIndex)
      if (!child) return []
      return [{
        repositoryId: repo.repositoryId, deliveryId: repo.deliveryId, name: repo.name, path: repo.path,
        baseBranch: child.baseBranch, ...(asString(repo.integrationBranch) ? { integrationBranch: asString(repo.integrationBranch)! } : {}),
        branch: child.branch, deliverySha: child.deliverySha ?? null,
        decision: child.decision, implementationOutcome: child.implementationOutcome ?? 'unknown', deliveryOutcome: child.deliveryOutcome ?? 'unknown',
        statusCode: child.statusCode ?? null, statusDetail: child.statusDetail ?? null,
        prUrl: child.prUrl, prNumber: child.prNumber, runIds: child.runIds,
        worktreeIds: Array.isArray(repo.worktreeIds) ? repo.worktreeIds.filter((id): id is string => typeof id === 'string') : [],
      }]
    }) : undefined,
  }
}

export interface PrDeliverySemanticInput {
  decision: RailPrDecision
  ticketIds: number[]
  prUrl: string | null
  branch?: string | null
  prState: RailPrStateSnapshot['prState']
  implementationOutcome?: RailImplementationOutcome
  deliveryOutcome?: RailDeliveryOutcome
  statusCode?: string | null
  statusDetail?: string | null
  deliverySha?: string | null
  isContinuation?: boolean
  runIds?: string[]
  cleanupWarnings?: string[]
  safetyArchives?: string[]
  units?: RailPrUnitOutcome[]
}

export interface PrDeliveryPresentation {
  noChanges: boolean
  partial: boolean
  partialUndeliverable: boolean
  implementationFailed: boolean
  deliveryBlocked: boolean
  retryablePush: boolean
  retryablePrCreation: boolean
  manualRecovery: boolean
  recoveryUnavailable: boolean
  recoveryRecheck: boolean
  hasDiscardableRecoveryResult: boolean
  continuation: boolean
  localOnly: boolean
  closed: boolean
  superseded: boolean
  terminal: boolean
  succeededCount: number
  deliverableCount: number
  failedCount: number
  totalCount: number
  units: RailPrUnitOutcome[]
  cleanupWarnings: string[]
  /** The warnings mean cleanup did not finish (false: the delivery landed and only reports notices, e.g. a failed push). */
  cleanupIncomplete: boolean
  safetyArchives: string[]
  recoveryWorktreePaths: string[]
}

/** A local checkout needs a single verified branch, never a GitHub PR. Before
 * PR assembly, a one-unit rail carries that evidence on the unit itself. */
export function prDeliveryCheckoutBranch(input: PrDeliverySemanticInput): string | null {
  const presentation = derivePrDeliveryPresentation(input)
  if (presentation.terminal || presentation.deliveryBlocked || presentation.implementationFailed || presentation.noChanges || input.decision === 'building' || input.decision === 'implementation_failed') return null
  if (input.branch || input.deliverySha) {
    return input.branch && /^[0-9a-f]{40,64}$/i.test(input.deliverySha ?? '') ? input.branch : null
  }
  const units = input.units ?? []
  if (units.length !== 1) return null
  const unit = units[0]
  if (!unit.succeeded || unit.implementationOutcome === 'failed' || unit.deliveryOutcome === 'blocked' || unit.deliveryOutcome === 'no_changes' || unit.changed === false) return null
  return unit.branch && /^[0-9a-f]{40,64}$/i.test(unit.finalSha ?? '') ? unit.branch : null
}

/** ONE semantic derivation shared by dashboard and agent-chat cards. */
export function derivePrDeliveryPresentation(input: PrDeliverySemanticInput): PrDeliveryPresentation {
  const units = input.units ?? []
  const succeededCount = units.length > 0
    ? units.filter((u) => u.implementationOutcome === 'succeeded' || (u.implementationOutcome == null && u.succeeded)).length
    : input.implementationOutcome === 'failed' ? 0 : input.ticketIds.length
  const failedCount = units.length > 0
    ? units.filter((u) => u.implementationOutcome === 'failed' || (u.implementationOutcome == null && !u.succeeded)).length
    : input.implementationOutcome === 'failed' ? input.ticketIds.length : 0
  const noChanges = input.decision === 'no_changes' || input.decision === 'completed' || input.deliveryOutcome === 'no_changes' || input.statusCode === 'no_changes'
  const partial = input.implementationOutcome === 'partially_succeeded' || input.deliveryOutcome === 'partial' || (succeededCount > 0 && failedCount > 0)
  const deliverableCount = units.length > 0
    ? units.filter((u) => u.deliveryOutcome === 'ready' || u.deliveryOutcome === 'delivered' || (u.deliveryOutcome == null && u.succeeded)).length
    : partial ? 0 : succeededCount
  const partialUndeliverable = partial && deliverableCount === 0
  // Legacy implementation_failed rows had no orthogonal outcome. Preserve their
  // old rendering, but never let a successful implementation inherit that copy.
  const implementationFailed = input.implementationOutcome === 'failed' || (
    input.implementationOutcome == null && input.decision === 'implementation_failed'
  )
  const retryableFailure = input.deliveryOutcome === 'retryable_failure'
  // Outcome precedence is deliberately exclusive. Historical recovery rows can
  // retain a blocked-looking status code (notably settlement_interrupted) after
  // the exact commit has become retryable, while an implementation failure may
  // also carry delivery diagnostics. Neither must steal the card from the more
  // actionable/truthful state.
  const deliveryBlocked = !implementationFailed && !retryableFailure && (
    partialUndeliverable || input.deliveryOutcome === 'blocked' || [
      'commit_failed', 'branch_verification_failed', 'settlement_interrupted', 'recovery_unavailable',
      'status_failed', 'ref_mismatch', 'delivery_failed', 'local_integration_failed',
    ].includes(input.statusCode ?? '')
  )
  // Card/ticket semantics follow the durable generation contract. Per-unit
  // branch ownership is a cleanup constraint only: a fresh replacement PR can
  // borrow or predate a branch and still be safely discarded without deleting
  // that protected ref. Startup repairs legacy continuation bits before
  // actions are admitted, so presentation must not infer them from failures or
  // ownership.
  const continuation = input.isContinuation === true
  const recoveryRunIds = [...new Set((input.runIds ?? [])
    .filter((value): value is string => typeof value === 'string' && value.length > 0))]
  const recoveryRunId = recoveryRunIds.length === 1 ? recoveryRunIds[0] : null
  const matchingRecoveryUnits = recoveryRunId && input.branch
    ? units.filter((unit) => unit.runId === recoveryRunId && unit.branch === input.branch)
    : []
  const matchingRecoveryWorktreePaths = [...new Set(
    matchingRecoveryUnits
      .map((unit) => unit.worktreePath)
      .filter((value): value is string => Boolean(value)),
  )]
  const recoveryFamily = (input.statusCode === 'settlement_interrupted' || input.statusCode === 'recovery_unavailable') && continuation
  const recoveryWorktreePaths = recoveryFamily
    ? matchingRecoveryWorktreePaths
    : [...new Set(
        units.map((unit) => unit.worktreePath).filter((value): value is string => Boolean(value)),
      )]
  const manualRecovery = input.decision === 'pr_failed' && input.deliveryOutcome === 'blocked' &&
    deliveryBlocked && continuation && Boolean(input.prUrl) && Boolean(input.branch) &&
    recoveryRunIds.length === 1 && matchingRecoveryUnits.length > 0 && matchingRecoveryWorktreePaths.length <= 1 &&
    input.statusCode === 'settlement_interrupted' &&
    (input.implementationOutcome === 'succeeded' || input.implementationOutcome === 'partially_succeeded')
  const recoveryUnavailable = input.decision === 'pr_failed' && input.deliveryOutcome === 'blocked' &&
    deliveryBlocked && continuation && input.statusCode === 'recovery_unavailable'
  const recoveryRecheck = recoveryUnavailable && Boolean(input.prUrl) && Boolean(input.branch) &&
    recoveryRunIds.length === 1 && matchingRecoveryUnits.length > 0 && matchingRecoveryWorktreePaths.length <= 1 &&
    (input.implementationOutcome === 'succeeded' || input.implementationOutcome === 'partially_succeeded')
  const hasDiscardableRecoveryResult = recoveryWorktreePaths.length > 0 ||
    (recoveryUnavailable && Boolean(input.deliverySha))
  const retryablePush = !implementationFailed && retryableFailure && (
    input.statusCode === 'push_failed' || continuation || Boolean(input.prUrl)
  )
  const retryablePrCreation = !implementationFailed && retryableFailure && !retryablePush
  const closed = input.decision === 'pr_closed'
  const superseded = input.decision === 'superseded'
  return {
    noChanges,
    partial,
    partialUndeliverable,
    implementationFailed,
    deliveryBlocked,
    retryablePush,
    retryablePrCreation,
    manualRecovery,
    recoveryUnavailable,
    recoveryRecheck,
    hasDiscardableRecoveryResult,
    continuation,
    localOnly: input.prState === 'local-only',
    closed,
    superseded,
    terminal: input.decision === 'merged' || input.decision === 'discarded' || input.decision === 'completed' || superseded,
    succeededCount,
    deliverableCount,
    failedCount,
    totalCount: units.length > 0 ? units.length : input.ticketIds.length,
    units,
    cleanupWarnings: input.cleanupWarnings ?? [],
    cleanupIncomplete: (input.cleanupWarnings?.length ?? 0) > 0 && !(input.decision === 'merged' && input.statusCode === 'merged'),
    safetyArchives: input.safetyArchives ?? [],
    recoveryWorktreePaths,
  }
}
