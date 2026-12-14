/**
 * Delegated plan steps: pure vocabulary, validation, the state machine and the
 * scheduling rules. An orchestrator (an Intent session today; a run later) hands
 * a self-contained step to Specrails; Specrails runs it in its own worktree as a
 * loop run, verifies it and integrates the result back into the parent's working
 * tree. No clock, IO or provider registry here: the use cases inject them.
 *
 *   queued → preparing → running ⇄ verifying → ready → integrating → integrated
 *      terminal: conflicts | failed | budget_exhausted | cancelled
 *   budget_exhausted is a hold (the run keeps its place): a raised budget resumes it.
 *   conflicts keeps the step branch; integrate again with another strategy, or retry.
 */

export const DELEGATED_STEP_STATES = [
  'queued', 'preparing', 'running', 'verifying', 'ready', 'integrating', 'integrated',
  'conflicts', 'failed', 'budget_exhausted', 'cancelled',
] as const
export type DelegatedStepState = (typeof DELEGATED_STEP_STATES)[number]

/** Nothing more happens to the step by itself. */
export const TERMINAL_STEP_STATES: ReadonlySet<DelegatedStepState> = new Set(['integrated', 'conflicts', 'failed', 'budget_exhausted', 'cancelled'])
/** A run slot of the parent's `maxConcurrentSteps` is taken. */
export const SLOT_STATES: ReadonlySet<DelegatedStepState> = new Set(['preparing', 'running', 'verifying'])
/** Work the parent would lose if it ended now (hand-off is refused while any is in one). */
export const OPEN_STEP_STATES: ReadonlySet<DelegatedStepState> = new Set(['queued', 'preparing', 'running', 'verifying', 'ready', 'integrating', 'budget_exhausted'])

export const DELEGATION_ROLES = ['builder', 'verifier', 'runner', 'scribe', 'preflight'] as const
/** The role of a spec sync: Specrails brings the parent's OpenSpec change up to date (its own recipe, no brief needed). */
export const SPEC_SYNC_ROLE = 'scribe' as const
export const SPEC_SYNC_STEP = 'Spec sync'
export const SPEC_SYNC_BRIEF = 'Bring the OpenSpec change of this work up to date with the code and the decisions so far.'
/** The role of a pre-hand-off: Specrails runs the checks the hand-off will run, on the parent's work as it is (its own recipe, no brief needed). */
export const PRE_HAND_OFF_ROLE = 'preflight' as const
export const PRE_HAND_OFF_STEP = 'Pre-hand-off check'
export const PRE_HAND_OFF_BRIEF = 'Run the checks the hand-off runs on this work as it is, and bring its OpenSpec change up to date when Specrails keeps it.'
/** Roles Specrails runs itself: no task of the orchestrator's, no step of its plan. */
export const HOST_STEP_ROLES: ReadonlySet<string> = new Set([SPEC_SYNC_ROLE, PRE_HAND_OFF_ROLE])
export type DelegationRole = (typeof DELEGATION_ROLES)[number]
export const INTEGRATE_MODES = ['auto', 'manual'] as const
export type IntegrateMode = (typeof INTEGRATE_MODES)[number]
export const INTEGRATION_STRATEGIES = ['auto', 'theirs', 'markers'] as const
export type IntegrationStrategy = (typeof INTEGRATION_STRATEGIES)[number]

export type ParentRef = { kind: 'intent'; flowId: string } | { kind: 'run'; runId: string }
export type StepVerify = { kind: 'configured' } | { kind: 'commands'; commands: string[] } | { kind: 'verifier' }

export interface StepDiffstat { files: number; additions: number; deletions: number }
export interface StepFileChange { path: string; additions: number | null; deletions: number | null }

/** What the step's run produced (filled when the run settles). */
export interface StepResult {
  /** Verification of the step: what the run's end means. */
  verification: 'passed' | 'passed_after_fix' | 'failed' | 'blocked' | 'not_run' | null
  files: StepFileChange[]
  diffstat: StepDiffstat
  /** USD per role turn of the run (builder, verifier); null = not reported by the provider. */
  costByRole: Record<string, number | null>
  endNode: string | null
}

export interface IntegrationOutcome {
  /** clean: applied; already_merged / no_changes: nothing to apply; conflicts: nothing applied;
   *  theirs: applied with the step's side on overlapping hunks; markers: applied with conflict
   *  markers for the person; deferred: waiting for a safe point. */
  outcome: 'clean' | 'already_merged' | 'no_changes' | 'conflicts' | 'theirs' | 'markers' | 'deferred'
  strategy: IntegrationStrategy
  /** Files changed in the parent's working tree (or that conflict). */
  files: string[]
  conflicts?: string[]
  /** merge-tree (Git ≥ 2.40) or the patch fallback. */
  method?: 'merge-tree' | 'apply'
  /** deferred only: what the integration waits for. */
  waitingFor?: 'subagents' | 'orchestrator'
  /** The orchestrator asked for it (step_integrate) rather than the automatic integration. */
  requested?: boolean
  at: string
}

export interface StepError {
  code: string
  message: string
  /** False when the step failed before any provider spend. */
  spent: boolean
}

export interface DelegatedStep {
  id: string
  parent: ParentRef
  /** The orchestrator's mission (Intent sessions): safe points and the plan card key on it. */
  conversationId: string | null
  planStep: string
  brief: string
  role: DelegationRole
  files: string[]
  verify: StepVerify
  /** Per-step budget (the run's soft cap); null = the project's default run cap. */
  budgetUsd: number | null
  /** Steps (same parent) that must be integrated first: their changes are in this step's base. */
  needs: string[]
  integrate: IntegrateMode
  baseSha: string | null
  branch: string | null
  worktreePath: string | null
  runId: string | null
  state: DelegatedStepState
  resultSha: string | null
  result: StepResult | null
  integration: IntegrationOutcome | null
  summary: string | null
  costUsd: number | null
  slotWaitS: number
  error: StepError | null
  attempt: number
  createdAt: string
  updatedAt: string
  startedAt: string | null
  finishedAt: string | null
}

export class DelegationError extends Error {
  constructor(readonly code: string, message: string, readonly status = 409, readonly details?: Record<string, unknown>) {
    super(message)
    this.name = 'DelegationError'
  }
}

// ── Settings ────────────────────────────────────────────────────────────────

export interface DelegationSettings {
  /** Steps of one parent running at once (the machine and project limits still apply). */
  maxConcurrentSteps: number
  /** Budget of a step that names none; null = the project's default run cap. */
  defaultBudgetUsd: number | null
  /** A ready step integrates by itself at the next safe point (else it waits for step_integrate). */
  autoIntegrate: boolean
  /** An Intent session runs the checks the hand-off runs before it calls its work ready (the pre-hand-off). */
  preHandOffCheck: boolean
  /**
   * A pre-hand-off somebody asked for ends with a review of the code and its tests (off by default: in the
   * sessions measured it made the tests better and cost about two dollars, without sparing the hand-off a round).
   */
  preHandOffReview: boolean
}

export const DELEGATION_DEFAULTS: DelegationSettings = { maxConcurrentSteps: 3, defaultBudgetUsd: null, autoIntegrate: true, preHandOffCheck: true, preHandOffReview: false }
export const MAX_CONCURRENT_STEPS_LIMIT = 8
export const MAX_STEP_BUDGET_USD = 1000

/** Tolerant read of a stored value: anything malformed falls back to the default. */
export function normalizeDelegationSettings(raw: unknown): DelegationSettings {
  const value = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {}
  const max = value.maxConcurrentSteps
  const budget = value.defaultBudgetUsd
  return {
    maxConcurrentSteps: typeof max === 'number' && Number.isSafeInteger(max) && max >= 1 && max <= MAX_CONCURRENT_STEPS_LIMIT ? max : DELEGATION_DEFAULTS.maxConcurrentSteps,
    defaultBudgetUsd: typeof budget === 'number' && Number.isFinite(budget) && budget > 0 && budget <= MAX_STEP_BUDGET_USD ? budget : DELEGATION_DEFAULTS.defaultBudgetUsd,
    autoIntegrate: typeof value.autoIntegrate === 'boolean' ? value.autoIntegrate : DELEGATION_DEFAULTS.autoIntegrate,
    preHandOffCheck: typeof value.preHandOffCheck === 'boolean' ? value.preHandOffCheck : DELEGATION_DEFAULTS.preHandOffCheck,
    preHandOffReview: typeof value.preHandOffReview === 'boolean' ? value.preHandOffReview : DELEGATION_DEFAULTS.preHandOffReview,
  }
}

/** Strict patch validation (a write): the error names the key. */
export function validateDelegationSettingsPatch(raw: unknown): Partial<DelegationSettings> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new DelegationError('invalid_input', 'Delegation settings must be an object', 400)
  const patch: Partial<DelegationSettings> = {}
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (key === 'maxConcurrentSteps') {
      if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > MAX_CONCURRENT_STEPS_LIMIT) throw new DelegationError('invalid_input', `maxConcurrentSteps must be an integer from 1 to ${MAX_CONCURRENT_STEPS_LIMIT}`, 400)
      patch.maxConcurrentSteps = value
    } else if (key === 'defaultBudgetUsd') {
      if (value !== null && (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > MAX_STEP_BUDGET_USD)) throw new DelegationError('invalid_input', `defaultBudgetUsd must be null or a number above 0 and at most ${MAX_STEP_BUDGET_USD}`, 400)
      patch.defaultBudgetUsd = value as number | null
    } else if (key === 'autoIntegrate') {
      if (typeof value !== 'boolean') throw new DelegationError('invalid_input', 'autoIntegrate must be true or false', 400)
      patch.autoIntegrate = value
    } else if (key === 'preHandOffCheck') {
      if (typeof value !== 'boolean') throw new DelegationError('invalid_input', 'preHandOffCheck must be true or false', 400)
      patch.preHandOffCheck = value
    } else if (key === 'preHandOffReview') {
      if (typeof value !== 'boolean') throw new DelegationError('invalid_input', 'preHandOffReview must be true or false', 400)
      patch.preHandOffReview = value
    } else {
      throw new DelegationError('invalid_input', `Unknown delegation setting "${key}"`, 400)
    }
  }
  return patch
}

// ── Input ───────────────────────────────────────────────────────────────────

export interface DelegateStepInput {
  step: unknown
  brief: unknown
  role?: unknown
  files?: unknown
  verify?: unknown
  budgetUsd?: unknown
  needs?: unknown
  integrate?: unknown
}

export interface NormalizedStepInput {
  planStep: string
  brief: string
  role: DelegationRole
  files: string[]
  verify: StepVerify
  budgetUsd: number | null
  needs: string[]
  integrate: IntegrateMode
}

const BRIEF_MAX = 64 * 1024
const invalid = (message: string) => new DelegationError('invalid_input', message, 400)

function relativePath(value: unknown): string {
  if (typeof value !== 'string') throw invalid('files must be relative paths')
  const path = value.trim().replace(/\\/g, '/').replace(/^\.\//, '')
  if (!path || path.length > 400 || path.includes('\0') || path.startsWith('/') || /^[A-Za-z]:/.test(path) || path.split('/').includes('..')) {
    throw invalid(`"${value}" is not a path inside the worktree`)
  }
  return path
}

export function normalizeStepInput(input: DelegateStepInput, settings: DelegationSettings): NormalizedStepInput {
  const role = input.role === undefined || input.role === null ? 'builder' : input.role
  if (!DELEGATION_ROLES.includes(role as DelegationRole)) throw invalid(`role must be one of ${DELEGATION_ROLES.join(', ')}`)
  // A spec sync carries no task of the orchestrator's: its step and brief have a fixed default.
  const sync = HOST_STEP_ROLES.has(role as string)
  const preflight = role === PRE_HAND_OFF_ROLE
  const planStep = (typeof input.step === 'string' ? input.step.replace(/\s+/g, ' ').trim() : '') || (preflight ? PRE_HAND_OFF_STEP : sync ? SPEC_SYNC_STEP : '')
  if (!planStep || planStep.length > 400) throw invalid('step must name the plan step (1-400 characters)')
  const brief = (typeof input.brief === 'string' ? input.brief.trim() : '') || (preflight ? PRE_HAND_OFF_BRIEF : sync ? SPEC_SYNC_BRIEF : '')
  if (!brief || Buffer.byteLength(brief, 'utf8') > BRIEF_MAX) throw invalid('brief must be a self-contained task of up to 64 KB')
  if (input.files !== undefined && input.files !== null && !Array.isArray(input.files)) throw invalid('files must be a list of relative paths')
  const files = [...new Set(((input.files as unknown[] | undefined) ?? []).map(relativePath))]
  if (files.length > 200) throw invalid('files may name at most 200 paths')
  let verify: StepVerify
  if (input.verify === undefined || input.verify === null || input.verify === 'verifier') verify = { kind: 'verifier' }
  else if (input.verify === 'configured') verify = { kind: 'configured' }
  else if (Array.isArray(input.verify)) {
    const commands = input.verify.map((command) => typeof command === 'string' ? command.trim() : '').filter(Boolean)
    if (commands.length !== input.verify.length || commands.length > 20 || commands.some((command) => command.length > 1000 || command.includes('\0'))) throw invalid('verify commands must be up to 20 non-empty commands')
    verify = commands.length ? { kind: 'commands', commands } : { kind: 'verifier' }
  } else throw invalid('verify must be "configured", "verifier" or a list of commands')
  let budgetUsd: number | null = settings.defaultBudgetUsd
  if (input.budgetUsd !== undefined && input.budgetUsd !== null) {
    if (typeof input.budgetUsd !== 'number' || !Number.isFinite(input.budgetUsd) || input.budgetUsd <= 0 || input.budgetUsd > MAX_STEP_BUDGET_USD) throw invalid(`budgetUsd must be above 0 and at most ${MAX_STEP_BUDGET_USD}`)
    budgetUsd = input.budgetUsd
  }
  if (input.needs !== undefined && input.needs !== null && !Array.isArray(input.needs)) throw invalid('needs must be a list of step ids')
  const needs = [...new Set(((input.needs as unknown[] | undefined) ?? []).map((need) => typeof need === 'string' ? need.trim() : ''))]
  if (needs.some((need) => !/^[A-Za-z0-9_-]{1,64}$/.test(need)) || needs.length > 20) throw invalid('needs must name up to 20 earlier steps of this parent')
  const integrate = input.integrate === undefined || input.integrate === null ? (settings.autoIntegrate ? 'auto' : 'manual') : input.integrate
  if (!INTEGRATE_MODES.includes(integrate as IntegrateMode)) throw invalid('integrate must be auto or manual')
  return { planStep, brief, role: role as DelegationRole, files, verify, budgetUsd, needs, integrate: integrate as IntegrateMode }
}

export function parseStrategy(value: unknown): IntegrationStrategy {
  if (value === undefined || value === null) return 'auto'
  if (!INTEGRATION_STRATEGIES.includes(value as IntegrationStrategy)) throw invalid(`strategy must be one of ${INTEGRATION_STRATEGIES.join(', ')}`)
  return value as IntegrationStrategy
}

export function sameParent(a: ParentRef, b: ParentRef): boolean {
  return a.kind === b.kind && (a.kind === 'intent' ? a.flowId === (b as { flowId: string }).flowId : a.runId === (b as { runId: string }).runId)
}

export function parentId(parent: ParentRef): string {
  return parent.kind === 'intent' ? parent.flowId : parent.runId
}

// ── State machine ───────────────────────────────────────────────────────────

export type StepEvent =
  | { type: 'prepare' }
  | { type: 'prepared'; baseSha: string; branch: string; worktreePath: string; runId: string }
  | { type: 'verifying' }
  | { type: 'fixing' }
  | { type: 'budget_hold' }
  | { type: 'budget_resumed' }
  | { type: 'run_succeeded'; resultSha: string; summary: string | null; result: StepResult; costUsd: number | null }
  | { type: 'run_failed'; error: StepError; resultSha?: string | null; summary?: string | null; result?: StepResult | null; costUsd?: number | null }
  | { type: 'integrate' }
  | { type: 'integrated'; integration: IntegrationOutcome }
  | { type: 'conflicts'; integration: IntegrationOutcome }
  | { type: 'integration_deferred'; integration: IntegrationOutcome }
  | { type: 'integration_failed'; error: StepError }
  | { type: 'cancel' }
  | { type: 'retry' }
  | { type: 'slot_wait'; seconds: number }

const ALLOWED: Record<StepEvent['type'], readonly DelegatedStepState[]> = {
  prepare: ['queued'],
  prepared: ['preparing'],
  verifying: ['running', 'verifying'],
  fixing: ['verifying', 'running'],
  budget_hold: ['running', 'verifying', 'budget_exhausted'],
  budget_resumed: ['budget_exhausted', 'running', 'verifying'],
  run_succeeded: ['running', 'verifying', 'budget_exhausted'],
  run_failed: ['queued', 'preparing', 'running', 'verifying', 'budget_exhausted'],
  integrate: ['ready', 'conflicts', 'integrating'],
  integrated: ['integrating'],
  conflicts: ['integrating'],
  integration_deferred: ['ready', 'conflicts', 'integrating'],
  integration_failed: ['integrating'],
  cancel: ['queued', 'preparing', 'running', 'verifying', 'ready', 'integrating', 'budget_exhausted', 'conflicts', 'failed'],
  retry: ['failed', 'cancelled', 'budget_exhausted', 'conflicts'],
  slot_wait: DELEGATED_STEP_STATES,
}

export function canApply(step: Pick<DelegatedStep, 'state'>, type: StepEvent['type']): boolean {
  return ALLOWED[type].includes(step.state)
}

/** The step after `event`; an event its state does not accept throws `illegal_transition`. */
export function transition(step: DelegatedStep, event: StepEvent, now: string): DelegatedStep {
  if (!canApply(step, event.type)) throw new DelegationError('illegal_transition', `A ${step.state.replace('_', ' ')} step cannot take "${event.type}"`)
  const next = (patch: Partial<DelegatedStep>): DelegatedStep => ({ ...step, ...patch, updatedAt: now })
  switch (event.type) {
    case 'prepare': return next({ state: 'preparing', startedAt: step.startedAt ?? now, error: null })
    case 'prepared': return next({ state: 'running', baseSha: event.baseSha, branch: event.branch, worktreePath: event.worktreePath, runId: event.runId })
    case 'verifying': return next({ state: 'verifying' })
    case 'fixing': return next({ state: 'running' })
    case 'budget_hold': return next({ state: 'budget_exhausted', error: { code: 'budget_exhausted', message: `The step reached its budget${step.budgetUsd !== null ? ` of $${step.budgetUsd.toFixed(2)}` : ''}; its run holds. Retry with a larger budget to continue it, or stop it.`, spent: true } })
    case 'budget_resumed': return next({ state: 'running', error: null })
    case 'run_succeeded': return next({ state: 'ready', resultSha: event.resultSha, summary: event.summary, result: event.result, costUsd: event.costUsd, error: null })
    case 'run_failed': return next({
      state: 'failed', error: event.error, finishedAt: now,
      ...(event.resultSha !== undefined ? { resultSha: event.resultSha } : {}),
      ...(event.summary !== undefined ? { summary: event.summary } : {}),
      ...(event.result !== undefined ? { result: event.result } : {}),
      ...(event.costUsd !== undefined ? { costUsd: event.costUsd } : {}),
    })
    case 'integrate': return next({ state: 'integrating', error: null })
    case 'integrated': return next({ state: 'integrated', integration: event.integration, finishedAt: now })
    case 'conflicts': return next({ state: 'conflicts', integration: event.integration, finishedAt: now })
    case 'integration_deferred': return next({ state: step.state === 'integrating' ? 'ready' : step.state, integration: event.integration })
    case 'integration_failed': return next({ state: 'ready', error: event.error })
    case 'cancel': return next({ state: 'cancelled', finishedAt: now })
    case 'retry': return next({
      state: 'queued', attempt: step.attempt + 1, baseSha: null, branch: null, worktreePath: null, runId: null,
      resultSha: null, result: null, integration: null, summary: null, error: null, startedAt: null, finishedAt: null,
    })
    case 'slot_wait': return next({ slotWaitS: Math.round((step.slotWaitS + Math.max(0, event.seconds)) * 10) / 10 })
  }
}

// ── Scheduling ──────────────────────────────────────────────────────────────

/** Why a queued step cannot start yet, or that it never will. */
export type NeedsStatus = { ready: true } | { ready: false; waitingFor: string[] } | { ready: false; dead: string[] }

export function needsStatus(step: DelegatedStep, siblings: readonly DelegatedStep[]): NeedsStatus {
  const byId = new Map(siblings.map((sibling) => [sibling.id, sibling]))
  const dead = step.needs.filter((need) => { const other = byId.get(need); return !other || (TERMINAL_STEP_STATES.has(other.state) && other.state !== 'integrated') })
  if (dead.length) return { ready: false, dead }
  const waiting = step.needs.filter((need) => byId.get(need)!.state !== 'integrated')
  return waiting.length ? { ready: false, waitingFor: waiting } : { ready: true }
}

/** The queued steps of one parent to start now, oldest first, within `maxConcurrent`. */
export function stepsToStart(steps: readonly DelegatedStep[], maxConcurrent: number): DelegatedStep[] {
  const busy = steps.filter((step) => SLOT_STATES.has(step.state)).length
  const room = Math.max(0, maxConcurrent - busy)
  if (!room) return []
  return steps
    .filter((step) => step.state === 'queued' && needsStatus(step, steps).ready)
    .sort((a, b) => a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : 1)
    .slice(0, room)
}

// ── Reading ─────────────────────────────────────────────────────────────────

/** A wait on the step can stop: nothing more happens without the orchestrator. */
export function isSettledStep(step: Pick<DelegatedStep, 'state' | 'integrate'>): boolean {
  return TERMINAL_STEP_STATES.has(step.state) || (step.state === 'ready' && step.integrate === 'manual')
}

/** Why someone must act now, or null. */
export function stepAttention(step: Pick<DelegatedStep, 'state' | 'integrate'>): 'review' | 'failed' | 'budget' | null {
  if (step.state === 'conflicts' || (step.state === 'ready' && step.integrate === 'manual')) return 'review'
  if (step.state === 'failed') return 'failed'
  if (step.state === 'budget_exhausted') return 'budget'
  return null
}

export interface StepView {
  id: string
  step: string
  state: DelegatedStepState
  role: DelegationRole
  parent: ParentRef
  attempt: number
  integrate: IntegrateMode
  files: string[]
  verify: StepVerify
  budgetUsd: number | null
  needs: string[]
  branch: string | null
  baseSha: string | null
  resultSha: string | null
  runId: string | null
  result: {
    summary: string | null
    verification: StepResult['verification']
    files: StepFileChange[]
    diffstat: StepDiffstat | null
    costUsd: number | null
    costByRole: Record<string, number | null>
    slotWaitS: number
  }
  integration: IntegrationOutcome | null
  error: StepError | null
  settled: boolean
  attention: 'review' | 'failed' | 'budget' | null
  /** What the step does next by itself, in one line (absent when settled). */
  next?: string
  createdAt: string
  updatedAt: string
  startedAt: string | null
  finishedAt: string | null
}

function nextLine(step: DelegatedStep, siblings: readonly DelegatedStep[]): string | undefined {
  switch (step.state) {
    case 'queued': {
      const needs = needsStatus(step, siblings)
      return !needs.ready && 'waitingFor' in needs ? `starts after ${needs.waitingFor.join(', ')} integrate` : 'starts when a step slot frees'
    }
    case 'preparing': return 'creating its worktree'
    case 'running': return 'working'
    case 'verifying': return 'verifying'
    case 'ready':
      if (step.integrate === 'manual') return undefined
      return step.integration?.outcome === 'deferred'
        ? `integrates when ${step.integration.waitingFor === 'subagents' ? 'no sub-agent is running' : 'the orchestrator is idle or waiting'}`
        : 'integrates at the next safe point'
    case 'integrating': return 'integrating'
    default: return undefined
  }
}

export function stepView(step: DelegatedStep, siblings: readonly DelegatedStep[] = []): StepView {
  const settled = isSettledStep(step)
  const next = settled ? undefined : nextLine(step, siblings)
  return {
    id: step.id, step: step.planStep, state: step.state, role: step.role, parent: step.parent, attempt: step.attempt, integrate: step.integrate,
    files: step.files, verify: step.verify, budgetUsd: step.budgetUsd, needs: step.needs,
    branch: step.branch, baseSha: step.baseSha, resultSha: step.resultSha, runId: step.runId,
    result: {
      summary: step.summary, verification: step.result?.verification ?? null, files: step.result?.files ?? [], diffstat: step.result?.diffstat ?? null,
      costUsd: step.costUsd, costByRole: step.result?.costByRole ?? {}, slotWaitS: step.slotWaitS,
    },
    integration: step.integration, error: step.error, settled, attention: stepAttention(step),
    ...(next ? { next } : {}),
    createdAt: step.createdAt, updatedAt: step.updatedAt, startedAt: step.startedAt, finishedAt: step.finishedAt,
  }
}

/** Which verification state a run's current node means (`running` while it builds or fixes). */
export function phaseOfNode(nodePath: string | null | undefined): 'verifying' | 'running' | null {
  if (!nodePath) return null
  const node = nodePath.split('/')[0]
  if (node === 'check' || node === 'verdict' || node === 'verdict-blocked') return 'verifying'
  if (node === 'work' || node === 'fix') return 'running'
  return null
}
