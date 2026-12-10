/**
 * Failure diagnosis: pure vocabulary and rules. A failed or blocked run is
 * explained by ONE typed record (what stopped it, why when known, which
 * remedies fit). Core classifies on contract 5.8+ and names a closed stop code
 * on contract 5.21+ (`STOP_CODE_TABLE` below maps every code); for older Core results
 * and for runs Desktop's own loop engine executes, the record is derived from
 * signals Desktop already holds, and reading the run's own words is the marked
 * last resort (`classifiedBy: 'text'`). A cause is never invented: anything not
 * tied to a certain signal is `unknown` with low confidence.
 */
import { classifyProviderLimit } from '../../provider-limit'
import { remainingAreHumanChecks } from './continuation'

export const FAILURE_KINDS = ['tests_failed', 'provider_limit', 'provider_unavailable', 'environment', 'port_in_use', 'blocked', 'timeout', 'tool_inactivity', 'crash', 'incomplete_tasks', 'spec_invalid', 'workflow_protocol', 'unknown'] as const
export type FailureKind = (typeof FAILURE_KINDS)[number]
export type FailureConfidence = 'high' | 'low'
export type FailureSource = 'core' | 'desktop'

/**
 * Remedies that map to ACTIONS THAT ALREADY EXIST; the client shows only those its surface can run.
 * `continue` is the one primary remedy for a run that can go on (it keeps the work and attaches the
 * cause's guidance); `retry` is "Start over" from the base. `resume` and `retry-with-browser` are the
 * older ids of `continue`: still read, never ranked.
 */
export const REMEDY_IDS = ['continue', 'resume', 'retry', 'edit-spec', 'fix-environment', 'open-logs', 'continue-to-review', 'retry-with-browser', 'copy-env-files'] as const
export type RemedyId = (typeof REMEDY_IDS)[number]

// ── Core's typed stop record ─────────────────────────────────────────────────
// Contract `agentRuntime.stopRecord` (capabilities `stopRecord: 1`, `failureClassification: 5`).
// Core says WHY a run stopped with a closed code, the node, the attempt, whether running the
// same step again can help (`retryable`) and who must act next (`actor`). `STOP_CODE_TABLE` is
// the one table that turns a code into what Desktop does with it: the diagnosis kind the person
// reads, the remedies, and whether Specrails may go on by itself. Nothing in this section reads
// error text. Adding a code to Core without adding it here fails `stop-codes.test.ts`.

export const STOP_ACTORS = ['engine', 'host', 'person', 'provider'] as const
export type StopActor = (typeof STOP_ACTORS)[number]

/** The typed part of a Core stop (or of a `failure` record since classification 5). */
export interface CoreStop {
  code: string
  nodeId: string | null
  attempt: number | null
  retryable: boolean
  actor: StopActor
  /** The underlying error code; `text:<kind>` marks the one case Core read from provider wording. */
  cause: string | null
  detail: string | null
}

/**
 * What Specrails may do by itself for a code:
 * - `in-place`: the host re-runs the same step in the same run, once (an interrupted or timed-out turn).
 * - `continue`: the automatic continuation goes on from the step at once.
 * - `wait`: the provider's service must recover; the automatic continuation waits first.
 * - `by-kind`: the code is a recipe's own end; the diagnosis kind decides (unfinished tasks, a missing tool, a stall).
 * - `never`: a person must decide or repair, or the cause is not understood.
 */
export type StopAutomation = 'in-place' | 'continue' | 'wait' | 'by-kind' | 'never'

export interface StopCodePolicy {
  /** The diagnosis kind when Core's own classification names none. Null: not a failure, or the recipe's end decides. */
  kind: FailureKind | null
  automation: StopAutomation
  /** Ranked remedies when they differ from the kind's own ranking. */
  remedies?: readonly RemedyId[]
  /** Desktop's sentence when Core sent no detail. */
  detail?: string
  /** A stop that should not happen in a built-in loop: counted as a defect when it does. */
  defect?: true
}

const SAME_STEP = 'Nothing about the work is wrong, and the same step runs again.'

/** Every code of `agentRuntime.stopRecord.codes` (Core STOP_CODES). */
export const STOP_CODE_TABLE = {
  // Not failures: the run finished, waits for an answer or for the host.
  succeeded: { kind: null, automation: 'never' },
  question: { kind: null, automation: 'never' },
  host_task: { kind: null, automation: 'never' },
  paused: { kind: null, automation: 'never' },
  cancelled_by_person: { kind: null, automation: 'never' },
  // A role turn that hit one of the engine's limits.
  idle_timeout: { kind: 'tool_inactivity', automation: 'in-place', detail: `The agent produced no output for longer than the silence limit. ${SAME_STEP}` },
  total_timeout: { kind: 'timeout', automation: 'in-place', detail: `The agent's turn passed its time limit. ${SAME_STEP}` },
  output_limit: { kind: 'crash', automation: 'in-place', detail: `The agent's turn printed more output than one turn may. ${SAME_STEP}` },
  max_turns: { kind: 'blocked', automation: 'never', detail: 'The role used every turn its configuration allows without finishing. Raise the role\'s turn limit or split the work, then continue.' },
  // The provider.
  provider_unavailable: { kind: 'provider_unavailable', automation: 'wait' },
  provider_execution_error: { kind: 'crash', automation: 'continue' },
  incomplete_response: { kind: 'crash', automation: 'continue', detail: `The provider's reply ended before it was complete. ${SAME_STEP}` },
  provider_limit: { kind: 'provider_limit', automation: 'never' },
  provider_auth: { kind: 'environment', automation: 'never', remedies: ['fix-environment', 'continue', 'open-logs', 'retry'], detail: 'The provider refused the sign-in or the credentials of this machine. Sign in to the provider again, then continue.' },
  provider_configuration: { kind: 'environment', automation: 'never', remedies: ['fix-environment', 'continue', 'open-logs', 'retry'], detail: 'The provider rejected its configuration (a model, an option or a setting it does not accept). Correct it in the provider settings, then continue.' },
  launch_failed: { kind: 'crash', automation: 'wait', detail: `The provider's process ended before it did any work, also when started again. ${SAME_STEP}` },
  // A role's reply or workflow.
  invalid_role_output: { kind: 'crash', automation: 'in-place', detail: `A role's reply did not have the required structure, also after it was asked to repair it. ${SAME_STEP}` },
  workflow_protocol: { kind: 'workflow_protocol', automation: 'in-place' },
  // The definition and the engine.
  definition_invalid: { kind: 'blocked', automation: 'never', remedies: ['open-logs', 'retry'], detail: 'This loop\'s definition is not valid for the Core that ran it, so the run could not go on. Continuing runs the same definition; the loop has to be corrected or the app updated.' },
  engine_error: { kind: 'crash', automation: 'never', defect: true },
  lease_lost: { kind: 'crash', automation: 'in-place', detail: `The run lost its claim on its own state while it worked (another process took it over). ${SAME_STEP}` },
  recover_required: { kind: 'crash', automation: 'in-place', detail: 'A step that writes files was cut off before it finished. Its work is kept, and the step runs again from its saved state.' },
  cancelled_by_signal: { kind: 'crash', automation: 'never' },
  budget_exhausted: { kind: 'blocked', automation: 'never', detail: 'The run used its whole time or spend budget. Raise the budget, then continue.' },
  retry_exhausted: { kind: 'crash', automation: 'never', detail: 'The step failed on every automatic retry.' },
  // Verification.
  verification_failed: { kind: 'tests_failed', automation: 'never' },
  verification_environment: { kind: 'environment', automation: 'by-kind' },
  verification_timeout: { kind: 'timeout', automation: 'never' },
  // The recipe's own ends.
  host_blocker: { kind: 'environment', automation: 'by-kind' },
  budget_stop: { kind: 'blocked', automation: 'by-kind' },
  scope_decision: { kind: 'blocked', automation: 'never', remedies: ['continue', 'edit-spec', 'open-logs'], detail: 'The run needs your decision about work outside the agreed scope. Nothing failed.' },
  policy_end: { kind: 'blocked', automation: 'never' },
  recipe_end: { kind: null, automation: 'by-kind' },
  unknown: { kind: 'unknown', automation: 'never', defect: true },
} as const satisfies Record<string, StopCodePolicy>

export type KnownStopCode = keyof typeof STOP_CODE_TABLE

/** The policy of a code, or null for one this Desktop does not know (a newer Core): treated as not understood. */
export function stopPolicy(code: string | null | undefined): StopCodePolicy | null {
  return code && Object.hasOwn(STOP_CODE_TABLE, code) ? STOP_CODE_TABLE[code as KnownStopCode] : null
}

/** Codes that end a run without a failure. */
export function isFailureStop(code: string): boolean {
  return !(['succeeded', 'question', 'host_task', 'paused', 'cancelled_by_person'] as string[]).includes(code)
}

const TOKEN = /^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,119}$/
const token = (raw: unknown): string | null => typeof raw === 'string' && TOKEN.test(raw) ? raw : null
const sentence = (raw: unknown, max: number): string | null => {
  if (typeof raw !== 'string') return null
  const flat = raw.replace(/\s+/g, ' ').trim()
  return flat ? flat.length > max ? `${flat.slice(0, max - 1)}…` : flat : null
}

/**
 * Read the typed stop from a Core `stop` record or from a `failure` record that carries the
 * same fields (classification 5). Null when there is no code: an older Core, or a malformed
 * record. `retryable` is true only when Core said so, and an `unknown` code is never retryable.
 */
export function parseCoreStop(raw: unknown): CoreStop | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const value = raw as Record<string, unknown>
  const code = token(value.code)
  if (!code) return null
  const actor = (STOP_ACTORS as readonly string[]).includes(String(value.actor)) ? value.actor as StopActor : 'person'
  const attempt = typeof value.attempt === 'number' && Number.isSafeInteger(value.attempt) && value.attempt >= 0 ? value.attempt : null
  return {
    code,
    nodeId: sentence(value.nodeId, 200),
    attempt,
    retryable: value.retryable === true && code !== 'unknown' && stopPolicy(code) !== null,
    actor,
    cause: sentence(value.cause, 160),
    detail: sentence(value.detail, 900),
  }
}

/**
 * One record for the diagnosis: Core's `failure` (failed and blocked runs) with the typed
 * fields of the run's `stop` filled in where the failure has none. An interrupted or
 * cancelled run has no `failure` at all: its stop becomes a record with no classified kind,
 * so the code table names the cause. Fields Core already set on the failure are never replaced.
 */
export function mergeCoreStop(failure: unknown, stop: unknown): unknown {
  const typed = parseCoreStop(stop)
  if (!typed) return failure
  const fields = { code: typed.code, ...(typed.nodeId ? { nodeId: typed.nodeId } : {}), ...(typed.attempt !== null ? { attempt: typed.attempt } : {}), retryable: typed.retryable, actor: typed.actor, ...(typed.cause ? { cause: typed.cause } : {}) }
  if (!failure || typeof failure !== 'object' || Array.isArray(failure)) {
    return { kind: 'unknown', confidence: 'low', phase: typed.nodeId, detail: typed.detail, ...fields }
  }
  const record = failure as Record<string, unknown>
  return token(record.code) ? record : { ...record, ...fields }
}

/**
 * What Specrails may do by itself for a typed stop. Core's `retryable` is a ceiling: a stop
 * Core calls not retryable is never continued by its code alone (`by-kind` codes are the
 * recipe's own ends, where the diagnosis kind decides as it always did).
 */
export function stopAutomation(stop: Pick<CoreStop, 'code' | 'retryable'> | null | undefined): StopAutomation | null {
  if (!stop) return null
  const policy = stopPolicy(stop.code)
  if (!policy) return 'never'
  if (policy.automation === 'never' || policy.automation === 'by-kind') return policy.automation
  return stop.retryable ? policy.automation : 'never'
}

/** A stop a built-in loop should never end with: no code Desktop knows, `unknown`, or an engine fault. */
export function isDefectStop(code: string | null | undefined): boolean {
  if (!code) return false
  const policy = stopPolicy(code)
  return !policy || policy.defect === true
}

/** The structured host precondition behind an `environment` failure (Core's HostBlocker, bounded). */
export interface FailureBlocker {
  kind: string
  reason: string
  command: string
  args: string[]
  cwd: string
  requiredAction: string
  /** The exact machine-wide install the run asked the person for (Core `machineInstalls`); the person's step. */
  install?: string
}

export interface FailureDiagnosis {
  kind: FailureKind
  confidence: FailureConfidence
  /** Step / node that stopped the run (raw id; the client humanizes it). */
  phase: string | null
  /** Correction rounds spent before the run stopped. */
  rounds: number | null
  /** `provider_limit`: the provider's own wording of the reset time. */
  resetAt: string | null
  /** `provider_limit`: the exact reset (ISO) when the provider reported it typed (Core 5.14) or the words pin it. */
  resetsAt?: string | null
  /** One short sentence from the run's own error; never a log tail. */
  detail: string | null
  /** Step a resume continues from, when resuming can help. */
  resumablePhase: string | null
  /** `environment`: what the host must do, when Core named it. */
  blocker: FailureBlocker | null
  /** `port_in_use`: the contested port, when the message named it. */
  port?: number | null
  /** `incomplete_tasks`: the approved tasks still unticked, as the run named them. */
  incompleteTasks?: string[] | null
  /** `workflow_protocol`: the role whose model skipped the required OpenSpec steps, what it ran on, and the steps. */
  role?: string | null
  provider?: string | null
  model?: string | null
  missingSteps?: string[] | null
  /** Core's typed stop (contract `stopRecord`): the closed code of why the run stopped. Absent on an older Core. */
  code?: string | null
  /** Who must act for the work to go on, as Core says it. */
  actor?: StopActor | null
  /** Core says running the same step again, with nothing changed by a person, can succeed. */
  retryable?: boolean | null
  /** The attempt of the step that stopped. */
  attempt?: number | null
  /** How the cause was named: by Core's stop code, or by reading the run's own words (an older Core, a custom loop). */
  classifiedBy?: 'code' | 'text'
  /** The budgets every attempt of this piece of work has spent, as of this stop. */
  lineage?: LineageBudgetSnapshot | null
  source: FailureSource
}

/** One budget of a recipe (a counter checked against a limit) over every attempt of one piece of work. */
export interface LineageBudgetLine {
  /** The recipe's counter (`correctionAttempts`, `implementationAttempts`, …). */
  counter: string
  /** Rounds the attempts of the lineage ran, whatever attempt ran them. */
  spent: number
  /** The recipe's limit for one piece of work; null when the definition does not state it. */
  limit: number | null
  /** Extra rounds a person granted by continuing a run whose budget was spent. */
  granted: number
}

/** What a lineage (a run, its continuations and its relaunches before a success) has spent. */
export interface LineageBudgetSnapshot {
  /** Attempts of the lineage up to and including this run. */
  attempts: number
  budgets: LineageBudgetLine[]
  /** Continuations Specrails made by itself in this lineage (forks and same-step re-runs). */
  automaticContinuations: number
}

const BUDGET_LINES = 12
/** Bounded copy of a stored lineage snapshot; anything malformed is dropped. */
export function parseLineageBudget(raw: unknown): LineageBudgetSnapshot | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const value = raw as Record<string, unknown>
  const count = (item: unknown): number | null => typeof item === 'number' && Number.isSafeInteger(item) && item >= 0 ? item : null
  const attempts = count(value.attempts)
  if (attempts === null || !Array.isArray(value.budgets)) return null
  const budgets: LineageBudgetLine[] = []
  for (const item of value.budgets.slice(0, BUDGET_LINES)) {
    if (!item || typeof item !== 'object') continue
    const line = item as Record<string, unknown>
    const counter = optionalText(line.counter, 80), spent = count(line.spent)
    if (!counter || spent === null) continue
    budgets.push({ counter, spent, limit: count(line.limit), granted: count(line.granted) ?? 0 })
  }
  return { attempts, budgets, automaticContinuations: count(value.automaticContinuations) ?? 0 }
}

/** "corrections 3 of 3 (+1 granted)": the budgets of a lineage in one line, for the run log. Null when it has none. */
export function lineageBudgetLine(lineage: LineageBudgetSnapshot | null | undefined): string | null {
  if (!lineage?.budgets.length) return null
  const lines = lineage.budgets.filter((line) => line.spent > 0 || line.granted > 0)
    .map((line) => `${line.counter} ${line.spent}${line.limit !== null ? ` of ${line.limit}` : ''}${line.granted ? ` (+${line.granted} granted by a person)` : ''}`)
  if (!lines.length) return null
  return `Budgets spent on this work over ${lineage.attempts} attempt${lineage.attempts === 1 ? '' : 's'}: ${lines.join(', ')}${lineage.automaticContinuations ? `; ${lineage.automaticContinuations} automatic continuation${lineage.automaticContinuations === 1 ? '' : 's'}` : ''}.`
}

/** A stronger model of the same provider to run the role on (from the provider's own catalog). */
export interface StrongerModel {
  provider: string
  model: string
  label: string
}

/** What the API returns: the diagnosis plus its ranked remedies. */
export interface PresentedFailureDiagnosis extends FailureDiagnosis {
  remedies: RemedyId[]
  /** `workflow_protocol` on a small model: the provider's default model to suggest for that role. */
  strongerModel?: StrongerModel | null
  /** Tests the latest host verification failed, read from the recorded output (`file › title`). */
  failingTests?: string[]
  /** Those of them the recorded rounds of the attempt chain show to be flaky (verification-tests.ts). */
  flakyTests?: string[]
}

/** A provider's model catalog as its adapter lists it (`small` marks a smaller size class). */
export type ModelCatalogLookup = (provider: string) => readonly { value: string; label: string; default?: boolean; small?: boolean }[] | null

/**
 * The model to suggest when a small model skipped the workflow: the provider's
 * default, when the model that ran is one the catalog marks small. Pure; null
 * when the catalog says nothing certain (unknown provider or model, not small).
 */
export function strongerModelFor(provider: string | null | undefined, model: string | null | undefined, catalog: ModelCatalogLookup): StrongerModel | null {
  if (!provider || !model) return null
  const models = catalog(provider)
  if (!models) return null
  // Catalog aliases (`haiku`) or a pinned id that names them (`claude-haiku-5-5`).
  const ran = models.find((entry) => entry.value === model) ?? models.find((entry) => entry.small && model.split(/[-_/.:]/).includes(entry.value))
  const recommended = models.find((entry) => entry.default && !entry.small)
  if (!ran?.small || !recommended || recommended.value === ran.value) return null
  return { provider, model: recommended.value, label: recommended.label }
}

const DETAIL_LIMIT = 280
const CORE_DETAIL_LIMIT = 900

export function oneSentence(value: unknown, max = DETAIL_LIMIT): string | null {
  if (typeof value !== 'string') return null
  const flat = value.replace(/\s+/g, ' ').trim()
  if (!flat) return null
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}

function validPort(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 65535 ? value : null
}

function optionalText(value: unknown, max: number): string | null {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null
}

const TASK_LIMIT = 20, TASK_TEXT_LIMIT = 300
function taskList(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null
  const tasks = value.filter((item): item is string => typeof item === 'string' && !!item.trim()).slice(0, TASK_LIMIT).map((item) => item.trim().slice(0, TASK_TEXT_LIMIT))
  return tasks.length ? tasks : null
}

/** The `Incomplete: [...]` JSON list an Implement end reason carries (a task text may itself contain "]"). */
export function incompleteTasksOf(message: string): string[] | null {
  const start = message.indexOf('Incomplete: [')
  if (start < 0) return null
  const from = start + 'Incomplete: '.length
  for (let end = message.indexOf(']', from); end >= 0; end = message.indexOf(']', end + 1)) {
    let value: unknown
    try { value = JSON.parse(message.slice(from, end + 1)) } catch { continue }
    return taskList(value)
  }
  return null
}

/** Bounded copy of a host blocker; anything malformed is dropped. */
export function parseBlocker(raw: unknown): FailureBlocker | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const value = raw as Record<string, unknown>
  const reason = optionalText(value.reason, 600)
  const requiredAction = optionalText(value.requiredAction, 600)
  if (!reason || !requiredAction) return null
  const args = Array.isArray(value.args) ? value.args.filter((a): a is string => typeof a === 'string').slice(0, 16).map((a) => a.slice(0, 256)) : []
  const install = typeof value.install === 'string' && !/[\r\n]/.test(value.install) ? optionalText(value.install, 300) : null
  return { kind: optionalText(value.kind, 40) ?? 'environment', reason, command: optionalText(value.command, 512) ?? '', args, cwd: optionalText(value.cwd, 512) ?? '', requiredAction, ...(install ? { install } : {}) }
}

/**
 * Validate the `failure` record of a Core runtime result. Tolerant: a newer
 * Core's unknown kind degrades to `unknown`; a malformed record is rejected.
 */
export function parseCoreFailure(raw: unknown): FailureDiagnosis | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const value = raw as Record<string, unknown>
  const known = typeof value.kind === 'string' && (FAILURE_KINDS as readonly string[]).includes(value.kind)
  if (typeof value.kind !== 'string') return null
  const kind: FailureKind = known ? (value.kind as FailureKind) : 'unknown'
  const confidence: FailureConfidence = known && value.confidence === 'high' ? 'high' : 'low'
  const rounds = typeof value.rounds === 'number' && Number.isInteger(value.rounds) && value.rounds > 0 ? value.rounds : null
  // Classification 5: the record carries the run's typed stop (code, node, attempt, retryable, actor).
  const stop = parseCoreStop(value)
  const lineage = parseLineageBudget(value.lineage)
  return {
    // Low confidence is never presented as a cause.
    kind: confidence === 'low' ? 'unknown' : kind,
    confidence,
    phase: optionalText(value.phase, 200) ?? stop?.nodeId ?? null,
    rounds,
    resetAt: kind === 'provider_limit' ? optionalText(value.resetAt, 80) : null,
    ...(kind === 'provider_limit' ? { resetsAt: typeof value.resetsAt === 'string' && Number.isFinite(Date.parse(value.resetsAt)) ? new Date(value.resetsAt).toISOString() : null } : {}),
    // Core clamps its own details; a stalled correction's names the reviewer's open issues.
    detail: oneSentence(value.detail, CORE_DETAIL_LIMIT),
    resumablePhase: optionalText(value.resumablePhase, 200),
    blocker: parseBlocker(value.blocker),
    ...(kind === 'port_in_use' ? { port: validPort(value.port) } : {}),
    ...(kind === 'incomplete_tasks' ? { incompleteTasks: taskList(value.incompleteTasks) } : {}),
    ...(kind === 'workflow_protocol' ? {
      role: optionalText(value.role, 64), provider: optionalText(value.provider, 64), model: optionalText(value.model, 128),
      missingSteps: Array.isArray(value.missingSteps) ? value.missingSteps.filter((step): step is string => typeof step === 'string' && !!step.trim()).slice(0, 4).map((step) => step.trim().slice(0, 64)) : null,
    } : {}),
    ...(stop ? { code: stop.code, actor: stop.actor, retryable: stop.retryable, ...(stop.attempt !== null ? { attempt: stop.attempt } : {}) } : {}),
    ...(value.classifiedBy === 'code' || value.classifiedBy === 'text' ? { classifiedBy: value.classifiedBy } : {}),
    ...(lineage ? { lineage } : {}),
    // Desktop writes its own typed record for a failure of its side of the run (a traversal error).
    source: value.source === 'desktop' ? 'desktop' : 'core',
  }
}

export interface DeriveInput {
  /** The run's final outcome (`failed`, `blocked`, `stalled`, …). */
  outcome: string | null
  /** Loop stall reason when the engine stalled the run. */
  stallReason?: string | null
  providerLimit?: { kind?: string; message?: string; resetsAt?: string | null } | null
  /** The run's own terminal error text. */
  errorText?: string | null
  /** Step that failed last. */
  stepId?: string | null
  /** Raw `failure` record of a Core runtime result (contract 5.8+). */
  core?: unknown
  /** Why Core's own acceptance (completion) blocked a run whose execution succeeded. */
  blockedReason?: string | null
  /** Core's structured host blocker (`completion.blocker`): the cause is the environment. */
  hostBlocker?: unknown
  /** A port collision (`EADDRINUSE`, "address already in use") seen in the run's own output,
   *  with the step that printed it. */
  portConflict?: { port: number | null; line: string; stepId: string | null } | null
}

const BASELINE_CODE = /baseline_characterization_failed|^Baseline blocked:/i
const EMPTY_CHANGE_SET = /empty_change_set|Nothing to derive: no file/i
// The Implement recipe's own end reasons (Desktop data, fixed templates): known causes even when
// an older Core sends no classification, or a low-confidence one.
const INCOMPLETE_TASKS = /approved tasks (?:are )?still incomplete/i
const INTERRUPTED_WRITE = /interrupted write requires explicit recovery/i
// Desktop's own sentence (loops `unrequestedStopText`) for a Core stopped by a signal it did not send.
export const EXTERNAL_STOP = /a stop Specrails did not request/
const LEGACY_CONTINUE_PROMISE = /; Continue resumes from that step\.$/
const SPEC_INVALID = /Not implemented: the person declined this ticket|still fails OpenSpec validation|OpenSpec could not archive change/i
const RECIPE_HOST_BLOCKER = /\b(?:Developer|Fixer|Unblock) reported a host blocker\b|^Host blocker \(/im
const RECIPE_STALLED = /Implementation attempt limit reached|Automatic correction made no candidate changes|Automatic correction limit reached/i
// Core's own sentence for a host precondition (a fixed template, not a guess).
const HOST_PRECONDITION = /Verification cannot run in this environment/i
// Core's fixed sentence for a role that ended without its required OpenSpec steps; a Core
// before contract 5.16 sends it with no classification (or `unknown`).
const WORKFLOW_PROTOCOL = /Required OpenSpec role workflow was not executed: (\S+) must execute \S+ \(missing ([^)]*)\)/
// A provider CLI's own sentence for a brief outage of its service (Core's PROVIDER_UNAVAILABLE_TEXT,
// contract 5.17). A Core before 5.17 classifies it `crash`; it is a certain signal either way.
export const PROVIDER_UNAVAILABLE = /\bworkspace routing discovery (?:failed|timed out|cancelled)\b|\bstream disconnected before completion\b|\berror sending request for url\b|\bexceeded retry limit, last status: 5\d\d\b|\b(?:500 Internal Server Error|502 Bad Gateway|503 Service Unavailable|504 Gateway Time-?out)\b|\boverloaded_error\b|\bAPI Error: 5\d\d\b|\bConnection (?:reset|closed) by (?:peer|remote)\b|\b(?:ECONNRESET|ETIMEDOUT|EAI_AGAIN)\b/i
const PROVIDER_EXECUTION = /\b(claude|codex|gemini|kimi) execution failed\b/i
// LAST RESORT (text), for a Core that sends no stop code (before contract 5.21). Core's fixed
// sentences for a role turn that went silent and for a reply that kept failing its schema.
const ROLE_IDLE_TIMEOUT = /\bAgent produced no output for \d+ ms\b[^\n]*\(idle timeout\)/
const INVALID_ROLE_OUTPUT = /\bInvalid structured role response\b/
/** The provider's words for an outage, when the text is a provider CLI's failure (never verification output). */
function providerOutage(text: string | null | undefined): string | null {
  if (!text) return null
  const provider = PROVIDER_EXECUTION.exec(text)?.[1]?.toLowerCase()
  const match = provider ? PROVIDER_UNAVAILABLE.exec(text) : null
  return match ? `${provider}: ${match[0]}` : null
}
const outageDetail = (cause: string): string => `The provider's service was unavailable for a moment (${cause}); nothing about the work is wrong, and continuing re-runs the same step.`

/**
 * Diagnosis of a terminal run. Core's classification wins; otherwise only
 * certain signals (a stall reason, the provider-limit classifier, Core's fixed
 * blocker sentences) produce a cause. Everything else is `unknown`/low.
 */
export function deriveFailureDiagnosis(input: DeriveInput): FailureDiagnosis {
  // Core's typed stop travels on its failure record (see `mergeCoreStop`): the diagnosis keeps it
  // whatever rule named the kind, so remedies and the automatic continuation read a code, not words.
  const stop = parseCoreStop(input.core)
  const reading = { text: false }
  const diagnosis = diagnosisByRules(input, reading)
  if (stop) return { ...diagnosis, code: stop.code, actor: stop.actor, retryable: stop.retryable, ...(stop.attempt !== null ? { attempt: stop.attempt } : {}), classifiedBy: 'code' }
  return reading.text ? { ...diagnosis, classifiedBy: 'text' } : diagnosis
}

function diagnosisByRules(input: DeriveInput, reading: { text: boolean }): FailureDiagnosis {
  const core = parseCoreFailure(input.core)
  const stop = parseCoreStop(input.core)
  const policy = stop && isFailureStop(stop.code) ? stopPolicy(stop.code) : null
  /** The run's own words named the cause (marked on the record). */
  const says = (pattern: RegExp, value: string): boolean => { const hit = pattern.test(value); if (hit) reading.text = true; return hit }
  const conflict = portConflictOf(input)
  const portInUse = (base: FailureDiagnosis | null): FailureDiagnosis => ({
    kind: 'port_in_use', confidence: 'high', phase: base?.phase ?? input.stepId ?? null, rounds: base?.rounds ?? null, resetAt: null,
    detail: conflict!.line, resumablePhase: base?.resumablePhase ?? null, blocker: null, port: conflict!.port, source: base ? base.source : 'desktop',
  })
  // A check whose own step could not bind its port did not fail on the change: the collision is
  // the certain cause, whatever the checks' exit code made Core call it. Core's other causes win.
  if (core && conflict && (core.kind === 'tests_failed' || core.kind === 'unknown')) return portInUse(core)
  // A Core before contract 5.17 calls a provider outage a crash; its own words say what it was.
  const limited = !!input.providerLimit || input.stallReason === 'provider_limit' || !!classifyProviderLimit(input.errorText ?? '')
  const outage = !limited && (core?.kind === 'crash' || !core || core.kind === 'unknown') ? providerOutage(core?.detail ?? input.errorText) ?? providerOutage(input.errorText) : null
  if (outage) return { ...(core ?? { rounds: null, resetAt: null, blocker: null, source: 'desktop' as const }), kind: 'provider_unavailable', confidence: 'high', phase: core?.phase ?? input.stepId ?? null,
    detail: outageDetail(outage), resumablePhase: core?.resumablePhase ?? core?.phase ?? input.stepId ?? null }
  // A low-confidence Core record is not a cause: Desktop's own certain signals may still name one.
  if (core && core.confidence === 'high') return { ...core, phase: core.phase ?? input.stepId ?? null }
  const make = (kind: FailureKind, confidence: FailureConfidence, extra: Partial<FailureDiagnosis> = {}): FailureDiagnosis => ({
    kind, confidence, phase: input.stepId ?? null, rounds: null, resetAt: null, detail: oneSentence(input.errorText), resumablePhase: null, blocker: null, source: 'desktop', ...extra,
  })
  // The step that stopped, as far as anything names it.
  const at = stop?.nodeId ?? core?.phase ?? input.stepId ?? null
  // Core named the stop with a code its coarse classification has no kind for (an idle role turn,
  // an invalid reply, a scope decision, an invalid definition): the table names the kind. The
  // run's own sentence stays the detail; the table's is used when the run said nothing.
  if (stop && policy?.kind && policy.kind !== 'unknown') {
    const blocker = policy.kind === 'environment' ? parseBlocker(input.hostBlocker) ?? core?.blocker ?? null : null
    return make(policy.kind, 'high', {
      phase: at, rounds: core?.rounds ?? null, blocker, source: 'core',
      detail: core?.detail ?? stop.detail ?? oneSentence(blocker?.reason) ?? oneSentence(input.errorText, CORE_DETAIL_LIMIT) ?? policy.detail ?? null,
      resumablePhase: core?.resumablePhase ?? (stop.retryable ? at : null),
    })
  }
  // A limit the run waited out earlier is not why it stopped later: Core's code says what did.
  if (input.providerLimit && (!stop || stop.code === 'provider_limit' || !policy)) {
    return make('provider_limit', 'high', { resetAt: optionalText(input.providerLimit.resetsAt, 80), detail: oneSentence(input.providerLimit.message) })
  }
  if (input.stallReason === 'provider_limit') return make('provider_limit', 'high')
  if (input.stallReason === 'idle_timeout') return make('tool_inactivity', 'high')
  // The loop's own limits (cost cap, iteration cap) are deliberate stops, not failures of the change.
  if (input.outcome === 'max-cost' || input.outcome === 'max-iterations') return make('blocked', 'high', { detail: null })
  if (input.stallReason === 'no_progress') return make('blocked', 'high', { detail: oneSentence(input.errorText) ?? 'no_progress' })
  const blocker = parseBlocker(input.hostBlocker)
  if (blocker) return make('environment', 'high', { blocker, detail: oneSentence(blocker.reason) })
  const ended = input.blockedReason ?? ''
  if (says(INCOMPLETE_TASKS, ended)) return make('incomplete_tasks', 'high', { detail: oneSentence(ended), incompleteTasks: incompleteTasksOf(ended), ...(core?.phase ? { phase: core.phase } : {}) })
  if (says(SPEC_INVALID, ended)) return make('spec_invalid', 'high', { detail: oneSentence(ended) })
  if (says(RECIPE_HOST_BLOCKER, ended)) return make('environment', 'high', { detail: oneSentence(ended) })
  if (says(RECIPE_STALLED, ended)) return make('blocked', 'high', { detail: oneSentence(ended) })
  if (input.outcome === 'blocked' && input.blockedReason) return make('blocked', 'high', { detail: oneSentence(input.blockedReason) })
  if (conflict) return portInUse(null)
  const text = input.errorText ?? ''
  const limit = classifyProviderLimit(text)
  if (limit) return make('provider_limit', 'high', { resetAt: limit.resetsAt, detail: oneSentence(limit.message) })
  if (says(BASELINE_CODE, text)) return make('blocked', 'high')
  // An Intent handed off before it built anything: nothing to derive, and a retry of the same run
  // ends the same way. The way on is Back to Intent (build there), then Hand off again.
  if (says(EMPTY_CHANGE_SET, text)) return make('blocked', 'high', { detail: 'Nothing was built yet: no file in the repositories differs from the base, so there was nothing to turn into a spec. Go back to the Intent, ask the agent to build the change, then hand off again.' })
  if (says(HOST_PRECONDITION, text)) return make('environment', 'high')
  // Core refused to re-run a step that writes files because a restart cut it off and the
  // resume did not authorize recovering it. Nothing about the work failed: Continue re-runs it.
  if (says(EXTERNAL_STOP, text)) return make('crash', 'high', { detail: oneSentence(text), resumablePhase: input.stepId ?? null })
  if (says(INTERRUPTED_WRITE, text)) return make('crash', 'high', { detail: 'A restart cut off a step that writes files, and the resume did not re-run it. Continue re-runs that step from its saved state.' })
  // An engine 2 role turn that went silent, or whose reply kept failing its schema, on a Core that
  // names no code for it: the same step can run again.
  if (says(ROLE_IDLE_TIMEOUT, text)) return make('tool_inactivity', 'high', { phase: at, resumablePhase: at })
  if (says(INVALID_ROLE_OUTPUT, text)) return make('crash', 'high', { phase: at, resumablePhase: at, detail: STOP_CODE_TABLE.invalid_role_output.detail })
  const skipped = WORKFLOW_PROTOCOL.exec(text)
  if (skipped) {
    reading.text = true
    const missingSteps = skipped[2]!.split(',').map((step) => step.trim()).filter(Boolean).slice(0, 4)
    return make('workflow_protocol', 'high', { role: skipped[1]!, provider: null, model: null, missingSteps, resumablePhase: input.stepId ?? null, phase: core?.phase ?? input.stepId ?? null })
  }
  // A failure end the recipe declared (Core's `recipe_end`) is a known cause even when no rule
  // above recognises its sentence: the run ended where its definition said it should.
  if (stop && policy && policy.automation === 'by-kind' && policy.kind === null) {
    return make('blocked', 'high', { phase: at, rounds: core?.rounds ?? null, source: 'core', detail: core?.detail ?? stop.detail ?? oneSentence(ended, CORE_DETAIL_LIMIT) ?? oneSentence(text) })
  }
  return core ? { ...core, phase: core.phase ?? input.stepId ?? null } : make('unknown', 'low')
}

/**
 * Whether a stored diagnosis is one nobody could classify: no cause Desktop can name, or a stop
 * code that marks an engine fault. Settlement counts these as defects of the loop design
 * (the goal is none), never as something the automatic continuation acts on.
 */
export function isUnclassifiedStop(diagnosis: Pick<FailureDiagnosis, 'kind' | 'confidence' | 'code'>): boolean {
  if (diagnosis.kind === 'unknown' || diagnosis.confidence !== 'high') return true
  const policy = diagnosis.code ? stopPolicy(diagnosis.code) : null
  return !!diagnosis.code && (!policy || policy.defect === true)
}

/** The conflict counts only for a run that failed in the very step that printed it. */
function portConflictOf(input: DeriveInput): { port: number | null; line: string } | null {
  const conflict = input.portConflict
  if (!conflict || input.outcome !== 'failed') return null
  if (conflict.stepId && input.stepId && conflict.stepId !== input.stepId) return null
  return { port: conflict.port, line: oneSentence(conflict.line) ?? conflict.line }
}

const CONTINUABLE_KINDS: ReadonlySet<FailureKind> = new Set(['provider_limit', 'provider_unavailable', 'environment', 'port_in_use', 'blocked', 'timeout', 'tool_inactivity', 'crash', 'incomplete_tasks', 'workflow_protocol'])

/** Ranked remedies for a diagnosis. Order matters: the client shows the first available ones; `retry` (Start over) sits apart. */
export function rankRemedies(diagnosis: Pick<FailureDiagnosis, 'kind' | 'confidence' | 'resumablePhase'> & Partial<Pick<FailureDiagnosis, 'incompleteTasks' | 'code'>>): RemedyId[] {
  // Continuing helps when Core named a phase, and for causes that are outside the change itself
  // or that more work in the same run can finish. A plain failed verification needs a change first.
  const go: RemedyId[] = diagnosis.resumablePhase || CONTINUABLE_KINDS.has(diagnosis.kind) ? ['continue'] : []
  if (diagnosis.confidence === 'low') return ['open-logs', 'retry']
  // A stop code whose way on differs from its kind's (sign in again, a definition to correct).
  const typed = diagnosis.code ? stopPolicy(diagnosis.code)?.remedies : undefined
  if (typed) return [...typed]
  switch (diagnosis.kind) {
    case 'tests_failed': return [...go, 'edit-spec', 'open-logs', 'retry']
    // Continue first: its guidance says what is missing and how to install it; the panel shows the host's part.
    case 'environment': return [...go, 'fix-environment', 'open-logs', 'retry']
    case 'blocked': return [...go, 'edit-spec', 'open-logs', 'retry']
    case 'provider_limit':
    case 'provider_unavailable':
    case 'port_in_use':
    case 'timeout':
    case 'tool_inactivity':
    case 'crash': return [...go, 'open-logs', 'retry']
    // The run can finish what is left with its tools; only checks a person must make go to review.
    case 'incomplete_tasks': return [...go, ...(remainingAreHumanChecks(diagnosis.incompleteTasks) ? ['continue-to-review' as const] : []), 'open-logs', 'retry']
    case 'spec_invalid': return ['edit-spec', 'open-logs', 'retry']
    // The work before the step is fine: continue from it (Core reruns the role with a
    // fresh corrective budget); a person may also run it again on a stronger model.
    case 'workflow_protocol': return [...go, 'open-logs', 'retry']
    default: return ['open-logs', 'retry']
  }
}

// A missing environment file (`.env`, `.env.testing`) or a value only it holds (Laravel's APP_KEY).
const ENV_FILE_NEED = /(?:^|[\s`'"(/])\.env(?:\.[A-Za-z0-9_-]+)?\b|\bAPP_KEY\b|\bdotenv\b|\benvironment file\b/i

/**
 * True when a high-confidence host blocker says the run is missing the
 * repository's environment file, which the project's `worktreeEnvFiles`
 * setting can copy into the run worktree.
 */
export function needsEnvFiles(diagnosis: Pick<FailureDiagnosis, 'kind' | 'confidence' | 'detail' | 'blocker'>): boolean {
  if (diagnosis.kind !== 'environment' || diagnosis.confidence !== 'high') return false
  const blocker = diagnosis.blocker
  const text = [diagnosis.detail, blocker?.reason, blocker?.requiredAction, blocker?.command, ...(blocker?.args ?? [])].filter(Boolean).join('\n')
  return ENV_FILE_NEED.test(text)
}

export interface PresentOptions {
  /** The project's `worktreeEnvFiles` setting; when off, an env-file blocker offers to turn it on and continue. */
  envFilesEnabled?: boolean
}

export function presentFailureDiagnosis(diagnosis: FailureDiagnosis, catalog?: ModelCatalogLookup, options: PresentOptions = {}): PresentedFailureDiagnosis {
  const strongerModel = diagnosis.kind === 'workflow_protocol' && catalog ? strongerModelFor(diagnosis.provider, diagnosis.model, catalog) : null
  const ranked = rankRemedies(diagnosis)
  // The one-click remedy is Continue with the setting turned on first.
  const remedies: RemedyId[] = options.envFilesEnabled === false && needsEnvFiles(diagnosis) ? ['copy-env-files', ...ranked] : ranked
  return { ...diagnosis, remedies, ...(diagnosis.kind === 'workflow_protocol' ? { strongerModel } : {}) }
}

/** Outcomes that deserve a diagnosis. */
export function isDiagnosableOutcome(outcome: string | null | undefined): boolean {
  return outcome === 'failed' || outcome === 'blocked' || outcome === 'stalled' || outcome === 'max-cost' || outcome === 'max-iterations'
}

/** Read a stored record; anything unreadable is treated as absent so the caller re-derives. */
export function parseStoredDiagnosis(raw: string | null | undefined): FailureDiagnosis | null {
  if (!raw) return null
  try {
    const value = JSON.parse(raw) as Record<string, unknown>
    const parsed = parseCoreFailure(value)
    if (!parsed) return null
    // Older rows promised Continue in an external stop's record; whether it
    // applies is the run's offers' to say when read (unrequestedStopText).
    const detail = typeof parsed.detail === 'string' ? parsed.detail.replace(LEGACY_CONTINUE_PROMISE, '.') : parsed.detail
    return { ...parsed, detail, source: value.source === 'core' ? 'core' : 'desktop' }
  } catch { return null }
}

export function serializeDiagnosis(diagnosis: FailureDiagnosis): string {
  return JSON.stringify(diagnosis)
}
