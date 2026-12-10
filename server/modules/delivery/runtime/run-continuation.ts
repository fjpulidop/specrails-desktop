/**
 * "Continue" for a failed or stopped definition run: decide HOW it goes on,
 * keeping every piece of work.
 *
 * Budgets belong to the piece of work (its lineage), never to one attempt: no
 * continuation starts a correction, implementation or unblock budget again.
 * Core cuts a fork BEFORE the visit it starts from, so a fork's own state can
 * predate rounds the run counted afterwards (every unblock round runs after the
 * developer's last turn). Whenever a fork starts before a counter's last
 * update, the counters go with the request as the run left them
 * (`spentCounters`).
 *
 * - A paused run (a restart, a limit, a question) resumes in place.
 * - A run that left approved tasks unticked continues with the developer and the
 *   cause's guidance inside the budget that is left: from the budget's own check,
 *   so the recipe counts that turn like any other. When the developer's budget is
 *   spent it is a spent budget like the next case: only a person goes on, with
 *   exactly one more developer turn.
 * - A run that spent a budget (the corrections ran out, the implementation
 *   attempts ran out) goes on only when a PERSON continues it, and that grants
 *   exactly one more round: from the budget's own check with one round of room
 *   (the fixer gets the latest findings), or from the step the round runs.
 * - A run whose fixer changed nothing (a correction stall, typically a failure
 *   it could not reproduce: a flaky or contended verification) continues from
 *   the verification it was correcting, on the same candidate, with the rounds
 *   it spent: a pass goes on to review, a failure back to the fixer if a round
 *   is left.
 * - A run that stopped at a step that judges a verified candidate (a reviewer)
 *   goes on from that step only when the verification feeding it passed and
 *   its record is kept; otherwise it goes on from the verification.
 * - Anything else (a stop, a crash, a host blocker) continues as a new attempt
 *   from the step that failed or stopped, in the same worktree.
 *
 * A settled run with any step in its ledger always has a step to go on from
 * (`stoppedStep` falls back to the work step the run ended after), so the
 * `continuable` the attempts endpoint reports never meets a refusal here.
 *
 * The HTTP route and the automatic continuation apply the decision; the
 * cause's guidance (recovery `continuationGuidance`) goes with it.
 */
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readDefinitionForkStartVars, readDefinitionRun } from '../../loops/runtime/loop-runs-store'
import { recipeBudgets, spentBudgetAt, walkedSteps, type RecipeBudget } from '../../loops/runtime/lineage-budget'
import type { DefinitionRunProbe } from '../../loops/runtime/loop-definition-recovery'
import { recipeStall, type FailureDiagnosis } from '../../recovery'
import type { DbInstance } from '../../../db'
import type { DefinitionForkRequest } from './definition-fork'
import { IncompleteTasksRemedyError, prepareIncompleteTasksFork } from './incomplete-tasks-remedy'
import { routeOverrideRequest } from '../../loops/runtime/loop-provider-switch'
import type { ProviderSwitchChoice, SettledProviderSwitch } from '../../loops/runtime/loop-provider-switch-settled'
import type { DefinitionRouteOverride } from '../../agent-runtime/runtime/agent-runtime-route-overrides'

/** Remedy ids `POST /loop-runs/:id/remedy` accepts. `retry-with-browser` is the older id of `continue`. */
export const CONTINUE_REMEDIES = ['continue', 'continue-to-review', 'retry-with-browser'] as const
export type ContinueRemedy = 'continue' | 'continue-to-review'

export function normalizeContinueRemedy(value: unknown): ContinueRemedy | null {
  if (value === 'continue' || value === 'retry-with-browser') return 'continue'
  if (value === 'continue-to-review') return 'continue-to-review'
  return null
}

/** One more round of a spent budget, granted by the person who continued the run. */
export interface BudgetGrant { counter: string; rounds: 1; limit: number | null; by: 'person' }

export type ContinuationPlan =
  | { mode: 'resume'; fromStep: string | null }
  | { mode: 'fork'; fromStep: string; request: DefinitionForkRequest; grant?: BudgetGrant }

export interface ContinuationOptions {
  /** Specrails continues by itself: it never extends a spent budget. A person's Continue (the default) grants one round. */
  automatic?: boolean
}

/**
 * Ends of the Implement recipe a PERSON's answer or a spent decision cap reaches (Core `endStopCode`
 * generation; `loop-implement-recipe.test.ts` pins the ids against the recipe's own constants).
 * - `stopped-by-person`: green checks, open findings, the person said stop. Continuing is the same
 *   act as "one more round": one correction round is granted.
 * - `stopped-on-checks`, `checks-unresolved`: a red check nobody could settle. Continuing means
 *   something outside the run changed: the same verification runs again on the same candidate.
 */
export const PERSON_STOP_END = 'stopped-by-person'
export const CHECKS_STOP_ENDS: readonly string[] = ['stopped-on-checks', 'checks-unresolved']

/** Counters of the built-in recipes: never reset by a continuation, also when the frozen definition cannot be read. */
const BUILT_IN_COUNTERS = ['correctionAttempts', 'implementationAttempts', 'unblockAttempts', 'planRepairs', 'correctionRounds', 'checkRepairs', 'reviewRounds', 'roundsGranted', 'scopeQuestions', 'personDecisions', 'traceRepairs']

/** The fork request without any budget counter in its state patch: the lineage's spent rounds are carried, not reset. */
export function carryLineageBudgets(request: DefinitionForkRequest, budgets: readonly RecipeBudget[]): DefinitionForkRequest {
  const vars = request.state?.$vars
  if (!vars || typeof vars !== 'object' || Array.isArray(vars)) return request
  const counters = new Set([...BUILT_IN_COUNTERS, ...budgets.map((budget) => budget.counter)])
  const kept = Object.fromEntries(Object.entries(vars as Record<string, unknown>).filter(([name]) => !counters.has(name)))
  if (Object.keys(kept).length === Object.keys(vars as Record<string, unknown>).length) return request
  const { state, ...rest } = request
  const { $vars: _reset, ...others } = state as Record<string, unknown>
  const next = { ...others, ...(Object.keys(kept).length ? { $vars: kept } : {}) }
  return Object.keys(next).length ? { ...rest, state: next } : rest
}

/**
 * Whether the run's frozen Core state (its admission context) is still on disk. A settled run
 * whose state was removed with its worktree can never continue from its step: callers then
 * report it not continuable and offer a fresh launch instead. Runs without a recorded context
 * path (older rows) are treated as available; the probe decides for them.
 */
export function frozenRuntimeStateAvailable(db: DbInstance, runId: string): boolean {
  let contextPath: string | undefined
  try { contextPath = readDefinitionRun(db, runId)?.metadata.contextPath } catch { return false }
  return !contextPath || existsSync(contextPath)
}

/** Scope statuses of the step a run was on when it failed or stopped. */
const STOPPED_AT = ['failed', 'interrupted', 'cancelled', 'blocked', 'running']

function requestId(runId: string, remedy: string): string {
  return `remedy-${remedy}-${createHash('sha256').update(runId).digest('hex').slice(0, 16)}`
}

function rootScopes(probe: DefinitionRunProbe) {
  return (probe.scopes ?? []).filter((scope) => scope.scopeId === 'root' && typeof scope.visits === 'number' && Number.isSafeInteger(scope.visits) && scope.visits > 0)
}

/** Node kinds that only route or record (they decide nothing new when re-run) or end the run. */
const ROUTING_KINDS = new Set(['condition', 'assign', 'end'])
interface DefinitionNodeShape { kind?: unknown; params?: { blockerFrom?: unknown }; ends?: unknown }

/** Kinds between a verification and the step that judges its candidate: they route or compute, and change nothing. */
const AFTER_VERIFY_KINDS = new Set(['condition', 'assign', 'requirement-trace'])

/**
 * The verification whose passing candidate `step` judges: `step` is an agent turn reached from a
 * verify node's `pass` through routing nodes only (the reviewer of the built-in recipes). Null for
 * any other step.
 */
export function verificationJudgedBy(step: string, nodes: Readonly<Record<string, unknown>>): string | null {
  const node = (path: string) => nodes[path] as DefinitionNodeShape | undefined
  if (node(step)?.kind !== 'role-turn') return null
  for (const path of Object.keys(nodes)) {
    if (node(path)?.kind !== 'verify') continue
    const ends = node(path)?.ends
    const first = ends && typeof ends === 'object' ? (ends as Record<string, unknown>).pass : undefined
    const seen = new Set<string>(), queue = typeof first === 'string' ? [first] : []
    while (queue.length) {
      const current = queue.shift()!
      if (seen.has(current)) continue
      seen.add(current)
      if (current === step) return path
      if (!AFTER_VERIFY_KINDS.has(String(node(current)?.kind ?? ''))) continue
      const next = node(current)?.ends
      if (next && typeof next === 'object') for (const target of Object.values(next as Record<string, unknown>)) if (typeof target === 'string') queue.push(target)
    }
  }
  return null
}

/**
 * The value a run variable last had: the largest of what the assign nodes committed (their output
 * `vars`) and what the run was started with when it is a fork (`started`, the `$vars` of its fork
 * request, which no step output shows).
 */
function lastAssigned(probe: DefinitionRunProbe, name: string, started: Readonly<Record<string, unknown>> = {}): number | null {
  const integer = (candidate: unknown): candidate is number => typeof candidate === 'number' && Number.isSafeInteger(candidate)
  let value: number | null = integer(started[name]) ? started[name] as number : null
  for (const scope of probe.scopes ?? []) {
    if (scope.scopeId !== 'root') continue
    const vars = (scope.output as { vars?: Record<string, unknown> } | null | undefined)?.vars
    const assigned = vars && typeof vars === 'object' ? vars[name] : undefined
    // Counters only grow between two grants, so the largest committed value is the latest one.
    if (integer(assigned) && (value === null || assigned > value)) value = assigned
  }
  return value
}

/** The spent counters of the run as its ledger shows them: the state a fork carries explicitly when it forks before their last update. */
function spentCounters(probe: DefinitionRunProbe, budgets: readonly RecipeBudget[], started: Readonly<Record<string, unknown>> = {}): Record<string, number> {
  const spent: Record<string, number> = {}
  for (const budget of budgets) {
    const value = lastAssigned(probe, budget.counter, started)
    if (value !== null) spent[budget.counter] = value
  }
  return spent
}

/**
 * The work steps that lead to `endPath` through routing nodes only (conditions, assigns): the steps
 * whose result the end reports ("Fixer settled no decision" ← … ← the fixer). Definition order.
 */
function reportersOf(endPath: string, nodes: Readonly<Record<string, unknown>>): string[] {
  const node = (path: string) => nodes[path] as DefinitionNodeShape | undefined
  const targets = (path: string): string[] => {
    const ends = node(path)?.ends
    return ends && typeof ends === 'object' ? Object.values(ends as Record<string, unknown>).filter((value): value is string => typeof value === 'string') : []
  }
  const found = new Set<string>(), seen = new Set<string>([endPath]), queue = [endPath]
  while (queue.length) {
    const target = queue.shift()!
    for (const path of Object.keys(nodes)) {
      if (seen.has(path) || !targets(path).includes(target)) continue
      seen.add(path)
      if (ROUTING_KINDS.has(String(node(path)?.kind ?? ''))) queue.push(path)
      else found.add(path)
    }
  }
  return Object.keys(nodes).filter((path) => found.has(path))
}

/**
 * The step a run failed or stopped on, with its latest visit: the one the diagnosis names, else the
 * one the runtime marks interrupted, else the first step that did not finish. A run that ended
 * cleanly at a failure `end` (every step succeeded) goes on from the work step that end reports,
 * else the developer, else the last work step it ran. Null only when the ledger has no step at all.
 */
export function stoppedStep(
  probe: DefinitionRunProbe,
  diagnosis: Pick<FailureDiagnosis, 'phase' | 'resumablePhase'> | null,
  nodes: Readonly<Record<string, unknown>> = {},
): { nodePath: string; visit: number } | null {
  const node = (path: string) => nodes[path] as DefinitionNodeShape | undefined
  // An `end` node only reports how the run ended ("Fixer reported a host blocker"):
  // forking from it replays the same end. Go on from the step whose output it
  // reports (`blockerFrom`), else from where the run otherwise stopped.
  const isEnd = (path: string) => node(path)?.kind === 'end'
  const all = rootScopes(probe)
  const scopes = all.filter((scope) => !isEnd(scope.nodePath))
  const unfinished = scopes.filter((scope) => STOPPED_AT.includes(scope.status))
  const reporter = (path: string | null | undefined): string | null => {
    if (!path || !isEnd(path)) return path ?? null
    const from = node(path)?.params?.blockerFrom
    return typeof from === 'string' && from ? from : null
  }
  const named = [diagnosis?.resumablePhase, diagnosis?.phase].map(reporter).filter((value): value is string => !!value)
  const recoverable = new Set(probe.recoverableSteps.filter((step) => step.scopeId === 'root').map((step) => step.nodePath))
  const ran = (path: string) => scopes.find((scope) => scope.nodePath === path)
  const pick = named.map(ran).find(Boolean)
    ?? unfinished.find((scope) => recoverable.has(scope.nodePath))
    ?? unfinished.find((scope) => scope.status !== 'running')
    ?? unfinished[0]
    ?? endedAfter()
  return pick ? { nodePath: pick.nodePath, visit: pick.visits! } : null

  // Every step finished and the run took a failure `end`: re-run the one work step that end reports,
  // else the developer (the Implement recipe's own restart point), else the last work step it ran.
  function endedAfter() {
    const work = scopes.filter((scope) => !ROUTING_KINDS.has(String(node(scope.nodePath)?.kind ?? '')))
    const end = [diagnosis?.phase, diagnosis?.resumablePhase].find((path): path is string => !!path && isEnd(path))
      ?? all.find((scope) => isEnd(scope.nodePath))?.nodePath
    const reporters = end ? reportersOf(end, nodes).map(ran).filter((scope): scope is NonNullable<typeof scope> => !!scope) : []
    return (reporters.length === 1 ? reporters[0] : undefined) ?? ran('developer') ?? work[work.length - 1] ?? scopes[scopes.length - 1]
  }
}

/**
 * Continue for a run that left approved tasks unticked: the developer works again, with the cause's
 * guidance, and never outside the budgets of the lineage.
 *
 * The remedy's fork starts at the developer's latest visit. Core cuts it before that visit, so its
 * state holds the implementation attempts counted so far but none of the unblock rounds that ran
 * afterwards, and no count node counts the turn the fork starts with. So:
 * - every counter goes with the request as the run left it;
 * - with room in the developer's budget, the fork starts at that budget's own check instead: the
 *   recipe counts the turn itself and its ledger shows it;
 * - with that budget spent (or a spent budget's end reached, or a budget that cannot be read), only a
 *   person goes on, and the Continue grants exactly one developer turn: the counters stay spent, so
 *   the recipe's own checks end the run again after it unless the tasks are finished.
 */
function continueUnfinishedTasks(db: DbInstance, runId: string, probe: DefinitionRunProbe, diagnosis: FailureDiagnosis, nodes: Record<string, unknown>, options: ContinuationOptions): ContinuationPlan {
  const budgets = recipeBudgets(nodes)
  // Same request identity as the older "Retry with the browser", so a retried click forks once.
  const base = carryLineageBudgets(prepareIncompleteTasksFork(db, runId, 'retry-with-browser', probe), budgets)
  // What this run was started with when it is itself a fork: Core's status does not show it.
  const started = readDefinitionForkStartVars(db, runId)
  const carried = spentCounters(probe, budgets, started)
  const withVars = (request: DefinitionForkRequest, vars: Record<string, unknown>): DefinitionForkRequest => {
    const own = request.state?.$vars
    const merged = { ...(own && typeof own === 'object' && !Array.isArray(own) ? own as Record<string, unknown> : {}), ...vars }
    return Object.keys(merged).length ? { ...request, state: { ...request.state, $vars: merged } } : request
  }
  // `fromStep` names the step that works again (the developer), also when the fork is cut at the check before it.
  const plan = (request: DefinitionForkRequest, grant?: BudgetGrant): ContinuationPlan => ({ mode: 'fork', fromStep: base.fromNodePath, request, ...(grant ? { grant } : {}) })
  // The budget the developer's turns are counted in, and what the run's own ledger says is left of it.
  const round = budgets.find((budget) => budget.roundSteps.includes(base.fromNodePath))
  const used = round ? carried[round.counter] ?? null : null
  const limit = round ? lastAssigned(probe, round.limitVar, started) ?? round.limit : null
  const isEnd = (path: string | null | undefined): path is string => !!path && (nodes[path] as DefinitionNodeShape | undefined)?.kind === 'end'
  const endReached = [diagnosis.phase, diagnosis.resumablePhase].find(isEnd) ?? rootScopes(probe).find((scope) => isEnd(scope.nodePath))?.nodePath ?? null
  // A budget that cannot be read is not known to have room: it is treated as spent.
  const spent = spentBudgetAt(nodes, endReached, walkedSteps(db, runId)) ?? (round && (used === null || limit === null || used >= limit) ? round : null)
  if (spent) {
    if (options.automatic) throw new IncompleteTasksRemedyError('remedy_not_applicable', `The ${spent.counter} budget of this work is spent; only a person can grant another round`)
    const grant: BudgetGrant = { counter: spent.counter, rounds: 1, limit: lastAssigned(probe, spent.limitVar, started) ?? spent.limit, by: 'person' }
    // Room in the developer's own budget while another one is spent: the granted turn is still one of its rounds.
    const counted = round && round.counter !== spent.counter && used !== null && limit !== null && used < limit ? { [round.counter]: used + 1 } : {}
    return plan(withVars(base, { ...carried, ...counted }), grant)
  }
  if (!round) return plan(withVars(base, carried))
  // Room is left: start at the budget's own check, which finds it, counts the round and reaches the developer.
  const check = round.checkNode && nodes[round.checkNode] ? rootScopes(probe).find((scope) => scope.nodePath === round.checkNode) : undefined
  if (check) return plan(withVars({ ...base, fromNodePath: round.checkNode!, visit: check.visits! }, carried))
  // The run never reached that check, so nothing would count the turn: only a person starts it, and it is counted here.
  if (options.automatic) throw new IncompleteTasksRemedyError('remedy_not_applicable', `The ${round.counter} budget of this work cannot be counted from here; only a person can continue it`)
  return plan(withVars(base, { ...carried, [round.counter]: used! + 1 }))
}

/**
 * How `Continue` goes on for this run. Pure over the stored run and its probe,
 * except the one tasks.md edit `continue-to-review` makes (see incomplete-tasks-remedy).
 */
export function planContinuation(db: DbInstance, runId: string, remedy: ContinueRemedy, probe: DefinitionRunProbe, diagnosis: FailureDiagnosis | null, options: ContinuationOptions = {}): ContinuationPlan {
  if (probe.lease?.active || probe.status === 'running') throw new IncompleteTasksRemedyError('runtime_run_active', 'The run is still running')
  const definitionNodes = (): Record<string, unknown> => {
    try { return (readDefinitionRun(db, runId)?.metadata.definition as { nodes?: Record<string, unknown> } | undefined)?.nodes ?? {} } catch { return {} }
  }
  if (remedy === 'continue-to-review') {
    const request = carryLineageBudgets(prepareIncompleteTasksFork(db, runId, 'continue-to-review', probe), recipeBudgets(definitionNodes()))
    return { mode: 'fork', fromStep: request.fromNodePath, request }
  }
  if (diagnosis?.kind === 'incomplete_tasks') return continueUnfinishedTasks(db, runId, probe, diagnosis, definitionNodes(), options)
  const frozen = readDefinitionRun(db, runId)
  if (!frozen) throw new IncompleteTasksRemedyError('runtime_run_not_found', 'Definition run not found')
  // A paused run goes on in place. A settled one (failed, stopped) is never re-opened: its
  // record stays as it ended, and the next attempt forks from its last checkpoint.
  if (frozen.row.status === 'paused') return { mode: 'resume', fromStep: diagnosis?.resumablePhase ?? null }
  const nodes = (frozen.metadata.definition as { nodes?: Record<string, unknown> } | undefined)?.nodes ?? {}
  const budgets = recipeBudgets(nodes)
  // What this run was started with when it is itself a fork: Core's status does not show it.
  const started = readDefinitionForkStartVars(db, runId)
  const stall = recipeStall(diagnosis, Array.isArray(probe.completion?.reasons) ? probe.completion.reasons : null)
  const visitOf = (path: string) => nodes[path] ? rootScopes(probe).find((scope) => scope.nodePath === path) : undefined
  const fork = (path: string, visit: number, vars?: Record<string, unknown>): ContinuationPlan & { mode: 'fork' } =>
    ({ mode: 'fork', fromStep: path, request: { requestId: requestId(runId, 'continue'), fromNodePath: path, scopeId: 'root', visit, ...(vars && Object.keys(vars).length ? { state: { $vars: vars } } : {}) } })

  // The run took the end of a spent budget (the corrections or the implementation attempts ran out).
  const isEnd = (path: string | null | undefined): path is string => !!path && (nodes[path] as DefinitionNodeShape | undefined)?.kind === 'end'
  const endReached = [diagnosis?.phase, diagnosis?.resumablePhase].find(isEnd) ?? rootScopes(probe).find((scope) => isEnd(scope.nodePath))?.nodePath ?? null
  // An older Core names no end, and an older definition may not state its budgets: the stall's
  // words still say which built-in budget it was, with the recipe's own node names.
  const builtIn = (counter: string, limitVar: string, checkNode: string | null, roundStep: string): RecipeBudget =>
    budgets.find((budget) => budget.counter === counter) ?? { counter, limitVar, limit: null, checkNode, countNodes: [], checks: checkNode ? [checkNode] : [], spentEnds: [], checkSpentEnd: null, roundSteps: [roundStep] }
  // Which budget ran out is read from the path the run really took (the last budget check before
  // the end), because one end can close several budgets and a recipe may route between a check and
  // its end. The person's own "stop" with green checks continues as one more correction round.
  const personStopped = endReached === PERSON_STOP_END
  const spent = spentBudgetAt(nodes, endReached, walkedSteps(db, runId))
    ?? (stall === 'corrections-spent' || personStopped ? builtIn('correctionAttempts', 'correctionLimit', 'correction-budget', 'fixer')
      : stall === 'implementation-spent' ? builtIn('implementationAttempts', 'implementationLimit', null, 'developer') : null)
  if (spent) {
    // Past the budget of the lineage only a person goes on, one round at a time.
    if (options.automatic) throw new IncompleteTasksRemedyError('remedy_not_applicable', `The ${spent.counter} budget of this work is spent; only a person can grant another round`)
    // The limit the run really had: a recipe raises it when the person grants a round inside the
    // run ("one more round"), so the definition's own number can be behind it.
    const grant: BudgetGrant = { counter: spent.counter, rounds: 1, limit: lastAssigned(probe, spent.limitVar, started) ?? spent.limit, by: 'person' }
    // The budget's own check ends the run when it is spent: go on from that check with room for
    // exactly one round. The state there holds the latest review findings, so the round works on them.
    const check = spent.checkNode && (spent.checkSpentEnd !== null || stall === 'corrections-spent' || personStopped) ? visitOf(spent.checkNode) : undefined
    if (check && grant.limit !== null && grant.limit >= 1) {
      const vars: Record<string, unknown> = { [spent.counter]: grant.limit - 1 }
      // The round may sit behind a second budget (a recipe's total cap next to the budget that ran
      // out). When that one is spent too it gets the same single round of room, or the grant would
      // end the run again without running anything.
      const ends = (nodes[spent.checkNode!] as DefinitionNodeShape | undefined)?.ends
      const next = ends && typeof ends === 'object' ? (ends as Record<string, unknown>).true : undefined
      const gate = typeof next === 'string' ? budgets.find((budget) => budget.counter !== spent.counter && budget.checks.includes(next)) : undefined
      if (gate) {
        const used = lastAssigned(probe, gate.counter, started), limit = lastAssigned(probe, gate.limitVar, started) ?? gate.limit
        if (used !== null && limit !== null && limit >= 1 && used >= limit) vars[gate.counter] = limit - 1
      }
      return { ...fork(spent.checkNode!, check.visits!, vars), grant }
    }
    // Otherwise the step the round runs is run once more; its counters stay as they are, so the
    // recipe's own checks end the run again after it unless the work is finished.
    // That step's checkpoint predates what the run counted after it, so the counters are carried.
    const round = spent.roundSteps.map(visitOf).find(Boolean)
    if (round) return { ...fork(round.nodePath, round.visits!, spentCounters(probe, budgets, started)), grant }
  }
  // The fixer changed nothing on the failure it was given (it could not reproduce it: a flaky test, a
  // port or load contention): run the same verification again on the same candidate. A pass goes on to
  // review; a failure reaches the fixer, with its new output and the flaky-test guidance, only if the
  // lineage has a round left. The verification's checkpoint predates the stalled round, so the rounds
  // the run really spent are carried explicitly.
  if (stall === 'correction-stalled' || (endReached !== null && CHECKS_STOP_ENDS.includes(endReached))) {
    // A red check the person stopped on is never continued by Specrails itself.
    if (options.automatic && stall !== 'correction-stalled') throw new IncompleteTasksRemedyError('remedy_not_applicable', 'The person stopped this run on a failing check; only a person can continue it')
    const verify = visitOf('verify')
    if (verify) return fork('verify', verify.visits!, spentCounters(probe, budgets, started))
  }
  const step = stoppedStep(probe, diagnosis, nodes)
  if (!step) throw new IncompleteTasksRemedyError('remedy_not_applicable', 'The run has no step to continue from')
  // A step that judges a verified candidate goes on by itself only on top of a passing verification
  // whose record this fork keeps (a fork without a state patch keeps Core's receipt, and Core's
  // own delivery gate still checks it against the candidate). Otherwise the verification runs first.
  const judged = verificationJudgedBy(step.nodePath, nodes)
  if (judged) {
    const verify = visitOf(judged)
    const output = verify?.output as { valid?: unknown; candidateHash?: unknown } | null | undefined
    const receipt = verify?.status === 'succeeded' && output?.valid === true && typeof output.candidateHash === 'string' && output.candidateHash.length > 0
    if (verify && !receipt) return fork(judged, verify.visits!, spentCounters(probe, budgets, started))
  }
  return fork(step.nodePath, step.visit)
}

/**
 * Continue on another provider (a run that settled on a usage limit): the roles on the limited
 * provider move for the rest of the run. With `forkRouteOverrides` (`via: 'fork'`) the fork itself
 * carries the move, so every later resume of the next attempt replays it; its first resume carries
 * the same request too (Core applies it once), which is how a retained Core with only
 * `routeOverrides` (`via: 'resume'`) moves them. A switch is its own fork request (not the plain
 * Continue's), so the two never conflict.
 */
export function withProviderSwitch(plan: ContinuationPlan, input: { runId: string; sequence: number; offer: SettledProviderSwitch; choice: ProviderSwitchChoice }): { plan: ContinuationPlan; routeOverrides: DefinitionRouteOverride } {
  const routeOverrides = routeOverrideRequest({ runId: input.runId, sequence: input.sequence, fromProvider: input.offer.providerId, roles: input.offer.roles, choice: input.choice })
  if (plan.mode !== 'fork') return { plan, routeOverrides }
  return { routeOverrides, plan: { ...plan, request: { ...plan.request, requestId: `remedy-switch-${createHash('sha256').update(input.runId).digest('hex').slice(0, 16)}`,
    ...(input.offer.via === 'fork' ? { routeOverrides } : {}) } } }
}
