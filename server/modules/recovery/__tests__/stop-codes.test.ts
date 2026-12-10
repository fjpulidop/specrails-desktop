import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { autoContinueVerdict, deriveFailureDiagnosis, parseStoredDiagnosis, presentFailureDiagnosis, rankRemedies, serializeDiagnosis, FAILURE_KINDS, REMEDY_IDS, type FailureDiagnosis } from '..'
import { AUTO_CONTINUATIONS_PER_LINEAGE, PROVIDER_OUTAGE_WAIT_MS } from '../continuation'
import { STOP_ACTORS, STOP_CODE_TABLE, isDefectStop, isFailureStop, isUnclassifiedStop, lineageBudgetLine, mergeCoreStop, parseCoreStop, parseLineageBudget, stopAutomation, stopPolicy } from '../domain'

/**
 * Core's closed list of stop codes (integration-contract.json `agentRuntime.stopRecord.codes`,
 * contract 5.21) as of the day this table was written. The contract file itself is read below
 * wherever one is available, so a code Core adds later fails this suite until the table has it.
 */
const CONTRACT_5_21_CODES = [
  'succeeded', 'question', 'host_task', 'paused', 'idle_timeout', 'total_timeout', 'output_limit', 'max_turns', 'provider_unavailable',
  'provider_execution_error', 'incomplete_response', 'provider_limit', 'provider_auth', 'provider_configuration', 'launch_failed',
  'invalid_role_output', 'workflow_protocol', 'definition_invalid', 'engine_error', 'lease_lost', 'recover_required', 'cancelled_by_signal',
  'cancelled_by_person', 'budget_exhausted', 'retry_exhausted', 'verification_failed', 'verification_environment', 'verification_timeout',
  'host_blocker', 'budget_stop', 'scope_decision', 'policy_end', 'recipe_end', 'unknown',
]

/** Every Core contract this checkout can see: the installed package, a sibling Core checkout, or one named by the environment. */
function contractFiles(): string[] {
  const root = path.resolve(__dirname, '../../../..')
  const candidates = [
    process.env.SPECRAILS_CORE_CONTRACT,
    path.join(root, 'node_modules', 'specrails-core', 'integration-contract.json'),
    path.join(root, '..', 'specrails-core', 'integration-contract.json'),
    // A Desktop worktree next to a Core worktree of the same name (`<repo>/.worktrees/<name>`).
    path.join(root, '..', '..', '..', 'specrails-core', '.worktrees', path.basename(root), 'integration-contract.json'),
    path.join(root, '..', '..', '..', 'specrails-core', 'integration-contract.json'),
  ].filter((file): file is string => !!file)
  return [...new Set(candidates.map((file) => path.resolve(file)))].filter((file) => existsSync(file))
}

function contractStopRecord(file: string): { codes: string[]; actors: string[] } | null {
  const contract = JSON.parse(readFileSync(file, 'utf8')) as { agentRuntime?: { stopRecord?: { codes?: unknown; actors?: unknown } } }
  const record = contract.agentRuntime?.stopRecord
  if (!record || !Array.isArray(record.codes)) return null
  return { codes: record.codes.filter((code): code is string => typeof code === 'string'), actors: Array.isArray(record.actors) ? record.actors.filter((actor): actor is string => typeof actor === 'string') : [] }
}

describe('the stop code table', () => {
  it('has an entry for every code of contract 5.21', () => {
    expect(CONTRACT_5_21_CODES.filter((code) => !Object.hasOwn(STOP_CODE_TABLE, code))).toEqual([])
    // And nothing Core does not emit: a stale row would hide a renamed code.
    expect(Object.keys(STOP_CODE_TABLE).filter((code) => !CONTRACT_5_21_CODES.includes(code))).toEqual([])
  })

  const contracts = contractFiles().map((file) => ({ file, record: contractStopRecord(file) })).filter((entry): entry is { file: string; record: { codes: string[]; actors: string[] } } => entry.record !== null)
  it.skipIf(contracts.length === 0)('has an entry for every code of every Core contract in reach (fails when Core adds one)', () => {
    for (const { file, record } of contracts) {
      expect({ file, missing: record.codes.filter((code) => !Object.hasOwn(STOP_CODE_TABLE, code)) }).toEqual({ file, missing: [] })
      expect({ file, actors: record.actors.filter((actor) => !(STOP_ACTORS as readonly string[]).includes(actor)) }).toEqual({ file, actors: [] })
    }
  })

  it('maps every code to a diagnosis kind, remedies and an automation the app knows', () => {
    for (const [code, policy] of Object.entries(STOP_CODE_TABLE)) {
      if (policy.kind !== null) expect(FAILURE_KINDS, code).toContain(policy.kind)
      expect(['in-place', 'continue', 'wait', 'by-kind', 'never'], code).toContain(policy.automation)
      for (const remedy of ('remedies' in policy ? policy.remedies : [])) expect(REMEDY_IDS, code).toContain(remedy)
      // A failure code without a kind is the recipe's own end, where the kind rules decide.
      if (isFailureStop(code) && policy.kind === null) expect(policy.automation, code).toBe('by-kind')
      // Every failure code yields ranked remedies the client can show.
      if (isFailureStop(code) && policy.kind) expect(rankRemedies({ kind: policy.kind, confidence: 'high', resumablePhase: null, code }).length, code).toBeGreaterThan(0)
    }
  })

  it('never lets a code go on by itself when Core says it is not retryable, and never an unknown one', () => {
    expect(stopAutomation({ code: 'idle_timeout', retryable: true })).toBe('in-place')
    expect(stopAutomation({ code: 'idle_timeout', retryable: false })).toBe('never')
    expect(stopAutomation({ code: 'provider_unavailable', retryable: true })).toBe('wait')
    expect(stopAutomation({ code: 'provider_execution_error', retryable: true })).toBe('continue')
    expect(stopAutomation({ code: 'unknown', retryable: true })).toBe('never')
    expect(stopAutomation({ code: 'a_code_from_a_newer_core', retryable: true })).toBe('never')
    // Codes a person must act on stay the person's whatever Core says about retrying.
    for (const code of ['provider_auth', 'provider_configuration', 'provider_limit', 'scope_decision', 'definition_invalid', 'budget_exhausted', 'verification_failed', 'verification_timeout', 'max_turns', 'engine_error', 'cancelled_by_signal', 'retry_exhausted']) {
      expect(stopAutomation({ code, retryable: true }), code).toBe('never')
    }
    // The recipe's own ends defer to the diagnosis kind.
    for (const code of ['recipe_end', 'budget_stop', 'host_blocker', 'verification_environment']) expect(stopAutomation({ code, retryable: false }), code).toBe('by-kind')
    expect(stopAutomation(null)).toBeNull()
    expect(stopPolicy('nope')).toBeNull()
    expect(isDefectStop('unknown')).toBe(true)
    expect(isDefectStop('engine_error')).toBe(true)
    expect(isDefectStop('a_code_from_a_newer_core')).toBe(true)
    expect(isDefectStop('idle_timeout')).toBe(false)
    expect(isDefectStop(null)).toBe(false)
  })
})

describe('reading Core\'s typed stop', () => {
  it('parses a stop record and bounds it; a record without a code is not one', () => {
    expect(parseCoreStop({ code: 'idle_timeout', nodeId: 'reviewer', attempt: 2, retryable: true, actor: 'host', cause: 'idle_timeout', detail: 'Agent produced no output for 900000 ms (idle timeout)' }))
      .toEqual({ code: 'idle_timeout', nodeId: 'reviewer', attempt: 2, retryable: true, actor: 'host', cause: 'idle_timeout', detail: 'Agent produced no output for 900000 ms (idle timeout)' })
    expect(parseCoreStop({ kind: 'crash', confidence: 'high' })).toBeNull()
    expect(parseCoreStop({ code: 'not a token!' })).toBeNull()
    expect(parseCoreStop(null)).toBeNull()
    expect(parseCoreStop([])).toBeNull()
    // An actor this Desktop does not know is the person's; retryable must be a real `true`.
    expect(parseCoreStop({ code: 'idle_timeout', actor: 'nobody', retryable: 'yes' })).toMatchObject({ actor: 'person', retryable: false })
    // `unknown` and a code from a newer Core are never retryable, whatever the record says.
    expect(parseCoreStop({ code: 'unknown', retryable: true, actor: 'host' })).toMatchObject({ retryable: false })
    expect(parseCoreStop({ code: 'brand_new_code', retryable: true, actor: 'host' })).toMatchObject({ retryable: false })
  })

  it('merges the run\'s stop into its failure record without replacing what Core classified', () => {
    const stop = { code: 'idle_timeout', nodeId: 'reviewer', attempt: 1, retryable: true, actor: 'host' }
    // A failure Core already typed (classification 5) is left as it is.
    const typed = { kind: 'timeout', confidence: 'high', code: 'total_timeout', actor: 'host', retryable: true }
    expect(mergeCoreStop(typed, stop)).toBe(typed)
    // A classification without a code gains the stop's fields.
    expect(mergeCoreStop({ kind: 'unknown', confidence: 'low', detail: 'x' }, stop)).toMatchObject({ kind: 'unknown', detail: 'x', code: 'idle_timeout', nodeId: 'reviewer', retryable: true, actor: 'host' })
    // An interrupted or cancelled run has no failure record at all: the stop is the record.
    expect(mergeCoreStop(undefined, { ...stop, detail: 'cut off' })).toMatchObject({ kind: 'unknown', confidence: 'low', phase: 'reviewer', detail: 'cut off', code: 'idle_timeout' })
    // No stop (an older Core): the failure passes through untouched.
    const older = { kind: 'crash', confidence: 'high' }
    expect(mergeCoreStop(older, undefined)).toBe(older)
    expect(mergeCoreStop(undefined, undefined)).toBeUndefined()
  })
})

const core = (code: string, extra: Record<string, unknown> = {}) => ({ kind: 'unknown', confidence: 'low', code, actor: 'host', retryable: true, nodeId: 'reviewer', ...extra })

describe('diagnosis from a stop code', () => {
  it('names the gaps the text rules left unknown: a silent engine 2 turn, an invalid reply, a scope decision, an invalid definition', () => {
    const idle = deriveFailureDiagnosis({ outcome: 'failed', core: core('idle_timeout', { detail: 'Agent produced no output for 900000 ms (idle timeout)' }) })
    expect(idle).toMatchObject({ kind: 'tool_inactivity', confidence: 'high', phase: 'reviewer', resumablePhase: 'reviewer', code: 'idle_timeout', actor: 'host', retryable: true, classifiedBy: 'code', detail: 'Agent produced no output for 900000 ms (idle timeout)' })
    expect(deriveFailureDiagnosis({ outcome: 'failed', core: core('invalid_role_output') })).toMatchObject({ kind: 'crash', confidence: 'high', code: 'invalid_role_output', detail: expect.stringContaining('required structure') })
    const scope = deriveFailureDiagnosis({ outcome: 'failed', core: core('scope_decision', { actor: 'person', retryable: false, nodeId: 'scope-decision', detail: 'Intent → Spec: the review found changes that no request supports' }) })
    expect(scope).toMatchObject({ kind: 'blocked', confidence: 'high', phase: 'scope-decision', actor: 'person', resumablePhase: null })
    expect(isUnclassifiedStop(scope)).toBe(false)
    const invalid = deriveFailureDiagnosis({ outcome: 'failed', core: core('definition_invalid', { retryable: false }), errorText: 'invalid_definition: node reviewer has no end for outcome next' })
    expect(invalid).toMatchObject({ kind: 'blocked', confidence: 'high', code: 'definition_invalid', detail: 'invalid_definition: node reviewer has no end for outcome next' })
    expect(presentFailureDiagnosis(invalid).remedies).toEqual(['open-logs', 'retry'])
    expect(presentFailureDiagnosis(deriveFailureDiagnosis({ outcome: 'failed', core: core('provider_auth', { actor: 'person', retryable: false }) })).remedies[0]).toBe('fix-environment')
  })

  it('keeps Core\'s own high-confidence classification and only adds the typed fields to it', () => {
    const diagnosis = deriveFailureDiagnosis({ outcome: 'failed', core: { kind: 'tests_failed', confidence: 'high', phase: 'verify', code: 'verification_failed', actor: 'person', retryable: false, attempt: 3 } })
    expect(diagnosis).toMatchObject({ kind: 'tests_failed', source: 'core', code: 'verification_failed', actor: 'person', retryable: false, attempt: 3, classifiedBy: 'code' })
  })

  it('a limit the run waited out earlier no longer hides the real terminal cause', () => {
    const limit = { kind: 'session_limit', message: 'You have hit your limit', resetsAt: '3am' }
    expect(deriveFailureDiagnosis({ outcome: 'failed', providerLimit: limit, core: core('idle_timeout') })).toMatchObject({ kind: 'tool_inactivity' })
    expect(deriveFailureDiagnosis({ outcome: 'failed', providerLimit: limit, core: core('recipe_end', { actor: 'person', retryable: false }), blockedReason: 'The reviewer rejected the change' })).toMatchObject({ kind: 'blocked' })
    // Without a code (an older Core) and when the limit IS the stop, it still is the cause.
    expect(deriveFailureDiagnosis({ outcome: 'failed', providerLimit: limit })).toMatchObject({ kind: 'provider_limit' })
    expect(deriveFailureDiagnosis({ outcome: 'failed', providerLimit: limit, core: core('provider_limit', { actor: 'provider' }) })).toMatchObject({ kind: 'provider_limit' })
  })

  it('a recipe\'s own end stays with the kind rules, and is a known cause even when no rule knows its sentence', () => {
    const end = core('recipe_end', { actor: 'person', retryable: false, nodeId: 'implementation-stalled' })
    expect(deriveFailureDiagnosis({ outcome: 'failed', core: end, blockedReason: 'The developer made no changes while approved tasks are still incomplete. Incomplete: ["5.2 Visual review"]' }))
      .toMatchObject({ kind: 'incomplete_tasks', incompleteTasks: ['5.2 Visual review'], code: 'recipe_end' })
    const custom = deriveFailureDiagnosis({ outcome: 'failed', core: { ...end, nodeId: 'changes-requested' }, blockedReason: 'Intent → Spec: the reviewer requested changes that 2 correction round(s) did not resolve.' })
    expect(custom).toMatchObject({ kind: 'blocked', confidence: 'high', phase: 'changes-requested', detail: expect.stringContaining('reviewer requested changes') })
    expect(isUnclassifiedStop(custom)).toBe(false)
    // A budget end keeps its end node as the phase, which is how the stall is recognised.
    expect(deriveFailureDiagnosis({ outcome: 'failed', core: core('budget_stop', { actor: 'person', retryable: false, nodeId: 'correction-exhausted' }) })).toMatchObject({ kind: 'blocked', phase: 'correction-exhausted' })
  })

  it('counts what nobody could classify as a defect: an unknown code, an engine fault, no cause at all', () => {
    expect(isUnclassifiedStop(deriveFailureDiagnosis({ outcome: 'failed' }))).toBe(true)
    expect(isUnclassifiedStop(deriveFailureDiagnosis({ outcome: 'failed', core: core('unknown', { retryable: false }) }))).toBe(true)
    expect(isUnclassifiedStop(deriveFailureDiagnosis({ outcome: 'failed', core: { kind: 'crash', confidence: 'high', source: 'desktop', code: 'engine_error', actor: 'host', retryable: false, phase: 'derive', detail: 'Core paused without an addressable interrupt' } }))).toBe(true)
    expect(isUnclassifiedStop(deriveFailureDiagnosis({ outcome: 'failed', core: core('idle_timeout') }))).toBe(false)
    expect(isUnclassifiedStop(deriveFailureDiagnosis({ outcome: 'failed', core: { kind: 'tests_failed', confidence: 'high' } }))).toBe(false)
  })

  it('a traversal error of the app keeps its cause, its step and its origin', () => {
    const diagnosis = deriveFailureDiagnosis({ outcome: 'failed', errorText: 'The run stopped on an error of the app', stepId: 'derive',
      core: { kind: 'crash', confidence: 'high', source: 'desktop', code: 'engine_error', actor: 'host', retryable: false, phase: 'derive', detail: 'The run stopped on an error of the app\'s own run handling, not of the work: Core paused without an addressable interrupt' } })
    expect(diagnosis).toMatchObject({ kind: 'crash', confidence: 'high', phase: 'derive', source: 'desktop', code: 'engine_error', detail: expect.stringContaining('Core paused without an addressable interrupt') })
    expect(autoContinueVerdict({ enabled: true, outcome: 'failed', diagnosis, chainAlreadyContinued: false })).toEqual({ continue: false, reason: 'not_auto_fixable' })
  })

  it('survives storage with its typed fields and its lineage budget', () => {
    const lineage = { attempts: 3, budgets: [{ counter: 'correctionAttempts', spent: 4, limit: 3, granted: 1 }], automaticContinuations: 1 }
    const stored = parseStoredDiagnosis(serializeDiagnosis({ ...deriveFailureDiagnosis({ outcome: 'failed', core: core('idle_timeout', { attempt: 2 }) }), lineage }))
    expect(stored).toMatchObject({ kind: 'tool_inactivity', code: 'idle_timeout', actor: 'host', retryable: true, attempt: 2, classifiedBy: 'code', lineage })
    // A record written before the typed fields existed reads as before.
    expect(parseStoredDiagnosis(JSON.stringify({ kind: 'crash', confidence: 'high', phase: 'developer', detail: 'x', source: 'desktop' }))).toEqual({ kind: 'crash', confidence: 'high', phase: 'developer', rounds: null, resetAt: null, detail: 'x', resumablePhase: null, blocker: null, source: 'desktop' })
  })
})

describe('reading the run\'s own words, for a Core that sends no code (marked last resort)', () => {
  it('recognises an engine 2 turn that went silent and a reply that kept failing its schema', () => {
    const idle = deriveFailureDiagnosis({ outcome: 'failed', errorText: 'codex: Agent produced no output for 900000 ms (idle timeout)', core: { kind: 'unknown', confidence: 'low', phase: 'review' } })
    expect(idle).toMatchObject({ kind: 'tool_inactivity', confidence: 'high', phase: 'review', resumablePhase: 'review', classifiedBy: 'text' })
    expect(idle.code).toBeUndefined()
    expect(autoContinueVerdict({ enabled: true, outcome: 'failed', diagnosis: idle, chainAlreadyContinued: false })).toEqual({ continue: true, reason: 'transient_error' })
    const invalid = deriveFailureDiagnosis({ outcome: 'failed', errorText: 'Invalid structured role response: data must have required property approved', stepId: 'reviewer' })
    expect(invalid).toMatchObject({ kind: 'crash', confidence: 'high', phase: 'reviewer', classifiedBy: 'text' })
    // A sentence that only resembles them is still not a cause.
    expect(deriveFailureDiagnosis({ outcome: 'failed', errorText: 'The test produced no output for a while' })).toMatchObject({ kind: 'unknown', confidence: 'low' })
  })
  it('marks the older text rules too, and never a structured signal', () => {
    expect(deriveFailureDiagnosis({ outcome: 'failed', errorText: 'interrupted write requires explicit recovery' }).classifiedBy).toBe('text')
    expect(deriveFailureDiagnosis({ outcome: 'stalled', stallReason: 'idle_timeout' }).classifiedBy).toBeUndefined()
    expect(deriveFailureDiagnosis({ outcome: 'failed', core: { kind: 'tests_failed', confidence: 'high' } }).classifiedBy).toBeUndefined()
  })
})

describe('automatic continuation by stop code', () => {
  const diagnosis = (patch: Partial<FailureDiagnosis>): FailureDiagnosis => ({ kind: 'crash', confidence: 'high', phase: 'developer', rounds: null, resetAt: null, detail: null, resumablePhase: null, blocker: null, source: 'core', ...patch })
  const verdict = (patch: Partial<FailureDiagnosis>, extra: Partial<Parameters<typeof autoContinueVerdict>[0]> = {}) => autoContinueVerdict({ enabled: true, outcome: 'failed', diagnosis: diagnosis(patch), chainAlreadyContinued: false, ...extra })

  it('goes on for a retryable host or provider stop, waits for the provider, and never for a person\'s', () => {
    expect(verdict({ kind: 'tool_inactivity', code: 'idle_timeout', retryable: true, actor: 'host' })).toEqual({ continue: true, reason: 'transient_error' })
    expect(verdict({ code: 'recover_required', retryable: true, actor: 'host' })).toEqual({ continue: true, reason: 'transient_error' })
    expect(verdict({ code: 'provider_execution_error', retryable: true, actor: 'provider' })).toEqual({ continue: true, reason: 'transient_error' })
    expect(verdict({ kind: 'provider_unavailable', code: 'provider_unavailable', retryable: true, actor: 'provider' })).toEqual({ continue: true, reason: 'provider_unavailable', delayMs: PROVIDER_OUTAGE_WAIT_MS })
    expect(verdict({ code: 'launch_failed', retryable: true, actor: 'provider' })).toMatchObject({ continue: true, delayMs: PROVIDER_OUTAGE_WAIT_MS })
    // Core says the same step cannot succeed by itself: its code alone never continues it.
    expect(verdict({ kind: 'tool_inactivity', code: 'idle_timeout', retryable: false, actor: 'host' })).toEqual({ continue: false, reason: 'not_auto_fixable' })
    expect(verdict({ kind: 'environment', code: 'provider_auth', retryable: false, actor: 'person', detail: 'Sign in again' })).toMatchObject({ continue: false, reason: 'person_must_resolve' })
    expect(verdict({ kind: 'blocked', code: 'scope_decision', retryable: false, actor: 'person' })).toEqual({ continue: false, reason: 'person_must_resolve' })
    expect(verdict({ kind: 'blocked', code: 'definition_invalid', retryable: false, actor: 'host' })).toEqual({ continue: false, reason: 'not_auto_fixable' })
    // A crash Core typed as retries exhausted or as an engine fault is no longer retried blindly.
    expect(verdict({ kind: 'crash', code: 'retry_exhausted', retryable: false, actor: 'person' })).toMatchObject({ continue: false })
    expect(verdict({ kind: 'crash', code: 'engine_error', retryable: false, actor: 'host' })).toMatchObject({ continue: false })
    // A code from a newer Core is not understood: never continued.
    expect(verdict({ kind: 'crash', code: 'brand_new_code', retryable: true, actor: 'host' })).toMatchObject({ continue: false })
  })

  it('leaves the recipe\'s own ends to the kind rules exactly as before', () => {
    expect(verdict({ kind: 'incomplete_tasks', code: 'recipe_end', retryable: false, actor: 'person', incompleteTasks: ['5.2'] })).toEqual({ continue: true, reason: 'unfinished_tasks' })
    const blocker = { kind: 'toolchain', reason: 'pnpm is not installed', command: 'pnpm', args: ['test'], cwd: '.', requiredAction: 'Install pnpm' }
    expect(verdict({ kind: 'environment', code: 'host_blocker', retryable: false, actor: 'person', blocker })).toEqual({ continue: true, reason: 'missing_tool' })
    expect(verdict({ kind: 'blocked', code: 'budget_stop', retryable: false, actor: 'person', phase: 'correction-stalled' })).toEqual({ continue: true, reason: 'stalled' })
  })

  it('never extends a spent budget, and stops at the cap of the lineage', () => {
    expect(verdict({ kind: 'blocked', code: 'budget_stop', retryable: false, actor: 'person', phase: 'correction-exhausted' })).toEqual({ continue: false, reason: 'budget_spent' })
    expect(verdict({ kind: 'blocked', phase: 'implementation-exhausted' })).toEqual({ continue: false, reason: 'budget_spent' })
    expect(verdict({ kind: 'blocked', detail: 'Automatic correction limit reached (3/3).' })).toEqual({ continue: false, reason: 'budget_spent' })
    const transient = { kind: 'tool_inactivity' as const, code: 'idle_timeout', retryable: true, actor: 'host' as const }
    expect(verdict(transient, { lineageAutomaticContinuations: AUTO_CONTINUATIONS_PER_LINEAGE - 1 })).toMatchObject({ continue: true })
    expect(verdict(transient, { lineageAutomaticContinuations: AUTO_CONTINUATIONS_PER_LINEAGE })).toEqual({ continue: false, reason: 'lineage_cap' })
    expect(verdict(transient, { chainAlreadyContinued: true })).toEqual({ continue: false, reason: 'already_continued' })
  })
})

describe('the lineage budget on a diagnosis', () => {
  it('is bounded when read back, and one line in the run log', () => {
    expect(parseLineageBudget({ attempts: 2, budgets: [{ counter: 'correctionAttempts', spent: 3, limit: 3, granted: 0 }, { counter: '', spent: 1 }, { counter: 'x', spent: -1 }, 'junk'], automaticContinuations: 1 }))
      .toEqual({ attempts: 2, budgets: [{ counter: 'correctionAttempts', spent: 3, limit: 3, granted: 0 }], automaticContinuations: 1 })
    expect(parseLineageBudget(null)).toBeNull()
    expect(parseLineageBudget({ attempts: 'two', budgets: [] })).toBeNull()
    expect(lineageBudgetLine({ attempts: 3, budgets: [{ counter: 'correctionAttempts', spent: 4, limit: 3, granted: 1 }, { counter: 'unblockAttempts', spent: 0, limit: 2, granted: 0 }], automaticContinuations: 1 }))
      .toBe('Budgets spent on this work over 3 attempts: correctionAttempts 4 of 3 (+1 granted by a person); 1 automatic continuation.')
    expect(lineageBudgetLine({ attempts: 1, budgets: [{ counter: 'correctionAttempts', spent: 0, limit: 3, granted: 0 }], automaticContinuations: 0 })).toBeNull()
    expect(lineageBudgetLine(null)).toBeNull()
  })
})
