/**
 * Building a Spec: what the agent asks Specrails for while it works.
 *
 * - `specState`: the Spec and what stands between it and a delivery. What is left to
 *   do lives here, not in the agent's memory.
 * - `decide`, `amendByAgent`: what gets written at the moment it happens.
 * - `prove`: how a criterion is shown to be met. Specrails runs the proof; one that
 *   does not pass is not registered.
 * - `verify`: Specrails runs the project's checks and the proofs on the content as it is.
 */
import { SpecRecordError, activeCriteria, amend, deliveryGaps, markProofsPassed, notAcceptedText, recordDecision, registerProof, undeliveredChanges, type AmendmentChange, type CriterionKind, type DeliveryGap, type ProofCommand, type ProofKind, type SpecAmendment, type SpecDecision, type SpecRecord, type SpecRules } from '../../specs/domain/spec-record'
import { changeSpec, loadSpec, specRules, type SpecChange, type SpecRecordsEnv, type SpecSummary } from '../../specs/runtime/spec-records'
import { standingOf, type CheckCommand, type VerificationRequest, type VerificationResult, type VerificationStanding } from '../domain/verification'
import { commandHash } from '../../accepted-commands/domain/command-hash'
import type { ProjectCommands } from '../../accepted-commands/runtime/project-commands'
import type { CoreVerification } from './core-verification'
import type { ChainEngine } from '../../specs/domain/spec-chain'
import { refuseElsewhere } from '../../specs/domain/spec-ownership'
import { HarnessFailure } from './harness-failure'
import { summaryOf } from './intent-shown'
import { effectiveBase } from './change-measure'
import { checkoutExclusions, checkoutsInUse, mergeFlakeHistory, noteLeftByChecks, readFlakeHistory, readStoredVerification, storeVerification, type SpecWorkspace } from './spec-workspace'
import { specVerificationDir } from '../../specs/runtime/spec-record-store'
import { AGENT } from '../../specs/domain/spec-history'

export interface BuildEnv extends SpecRecordsEnv {
  verification: CoreVerification
  /** The project's own checks and the commands that prepare a fresh checkout. */
  projectChecks: () => { checks: CheckCommand[]; setup: CheckCommand[] }
  /** Which commands may run on this computer. One that was written on another one does not until the person accepts it here. */
  commands: Pick<ProjectCommands, 'isAccepted' | 'accept' | 'waiting' | 'waitingChecks'>
  /**
   * Who builds the Specs of a chain the person chose nobody for: the agent of the mission that planned it
   * (`conversationId`, its provider, model and effort), else the project's own provider.
   */
  chainEngine?: (conversationId: string | undefined) => ChainEngine | undefined
  /** What a checkout holds that nobody committed, besides what Specrails put there. */
  leftovers?: (checkout: { path: string; excludes?: string[] }) => Promise<string[]>
}
export interface RunOptions { onProgress?: (line: string) => void; signal?: AbortSignal }

interface SpecState {
  record: SpecRecord
  summary: SpecSummary
  rules: SpecRules
  workspace?: SpecWorkspace
  /** The identity of the content now; absent while nothing is being built or it cannot be named. */
  candidateHash?: string
  verification?: VerificationStanding
  gaps: DeliveryGap[]
  /** Delivered, and the content now is not what went out: there is work to deliver again. */
  undelivered?: true
}

function requireWorkspace(env: BuildEnv, id: number): SpecWorkspace {
  const workspace = checkoutsInUse(env.projectHome, id)
  if (!workspace) throw new SpecRecordError('not-building', 'This Spec is not being built yet: it has no checkout.')
  return workspace
}
/** A Spec's checkouts as verification is told of them: what Specrails put in each is named, so it is never content. */
export function coreWorkspace(env: BuildEnv, id: number, workspace: SpecWorkspace, stateRoot: string = specVerificationDir(env.projectHome, id)): VerificationRequest['workspace'] {
  return { id: `spec-${id}`, stateRoot, repositories: workspace.repositories.map(repository => { const exclude = checkoutExclusions(repository); return { id: repository.id, name: repository.name, path: repository.path, baseSha: effectiveBase(repository), ...(exclude.length ? { exclude } : {}) } }) }
}
/** What the proofs of a Spec run: nothing but what a proof is made of, whatever else came written beside it. */
export function proofCommands(record: SpecRecord): CheckCommand[] {
  const active = new Set(activeCriteria(record).map(criterion => criterion.id))
  return record.proofs.flatMap(({ criterionId, command: runs }) => runs && active.has(criterionId) ? [{ key: criterionId, repositoryId: runs.repositoryId, command: runs.command, args: runs.args, ...(runs.cwd ? { cwd: runs.cwd } : {}) }] : [])
}
/** The criteria whose proof does not run on this computer: until its command is accepted, or there is another proof, they are unproven here. */
export const proofsNotAccepted = (env: Pick<BuildEnv, 'commands'>, record: SpecRecord): string[] => proofCommands(record).filter(command => !env.commands.isAccepted(command)).map(command => command.key!)
/** `own`: the criterion whose proof is being written here. */
function request(env: BuildEnv, id: number, record: SpecRecord, workspace: SpecWorkspace, only?: string[], own?: string): VerificationRequest {
  const stored = readStoredVerification(env.projectHome, id)
  const { checks, setup } = env.projectChecks()
  return { workspace: coreWorkspace(env, id, workspace), checks, ...(setup.length ? { setup } : {}), proofs: proofCommands(record).filter(command => command.key === own || env.commands.isAccepted(command)), ...(only?.length ? { only } : {}),
    ...(stored.baseline !== undefined ? { baseline: stored.baseline } : {}), ...(stored.state !== undefined ? { state: stored.state } : {}), flakeHistory: readFlakeHistory(env.projectHome) }
}

/** The Spec, the rules in force and what stands between it and a delivery. */
export async function specState(env: BuildEnv, id: number, options: RunOptions = {}): Promise<SpecState> {
  const { record } = loadSpec(env, id)
  const workspace = checkoutsInUse(env.projectHome, id)
  const stored = readStoredVerification(env.projectHome, id)
  let candidateHash: string | undefined
  if (workspace) {
    try { candidateHash = await env.verification.identify(coreWorkspace(env, id, workspace), options) } catch { /* the content cannot be named right now: the gaps say it is not verified */ }
  }
  const elsewhere = workspace ? proofsNotAccepted(env, record) : []
  return { record, summary: summaryOf(env, record, elsewhere), rules: specRules(env, record).rules, ...(workspace ? { workspace } : {}), ...(candidateHash ? { candidateHash } : {}), ...(stored.standing ? { verification: stored.standing } : {}),
    gaps: record.state === 'intent' ? [] : deliveryGaps(record, candidateHash, stored.standing, elsewhere), ...(undeliveredChanges(record, candidateHash) ? { undelivered: true as const } : {}) }
}

export function decide(env: BuildEnv, id: number, input: { text: string; reason: string; criteria?: string[]; outsideSpec?: boolean }): SpecChange & { decision: SpecDecision } {
  const change = changeSpec<SpecDecision>(AGENT, env, id, (record, at) => { const outcome = recordDecision(record, { ...input, by: 'agent' }, at); return { record: outcome.record, value: outcome.decision } })
  return { ...change, decision: change.value! }
}

/** With the person present the amendment waits for their answer; alone it applies at once. Either way it is written with its reason. */
export function amendByAgent(env: BuildEnv, id: number, input: { change: AmendmentChange; criterionId?: string; text?: string; kind?: CriterionKind; reason: string }): SpecChange & { amendment: SpecAmendment } {
  const change = changeSpec<SpecAmendment>(AGENT, env, id, (record, at) => { const outcome = amend(record, { ...input, by: 'agent' }, record.mode ?? 'live', at); return { record: outcome.record, value: outcome.amendment } })
  return { ...change, amendment: change.value! }
}

async function runVerification(env: BuildEnv, id: number, record: SpecRecord, workspace: SpecWorkspace, only: string[] | undefined, options: RunOptions, own?: string): Promise<VerificationResult> {
  const outcome = await env.verification.verify(request(env, id, record, workspace, only, own), options)
  mergeFlakeHistory(env.projectHome, outcome.flakeHistory)
  // A scoped run says nothing about the whole: it never replaces the standing of the content.
  storeVerification(env.projectHome, id, { state: outcome.state, ...(outcome.result.scoped ? {} : { last: outcome.result, standing: standingOf(outcome.result) }) })
  return outcome.result
}

interface ProofOutcome { change: SpecChange; result?: VerificationResult }
/**
 * Registers how a criterion is shown to be met. A proof that runs something is run
 * first, on the content as it is: one that does not pass is refused and nothing is
 * registered, so a criterion never carries a proof that never passed.
 */
export async function prove(env: BuildEnv, id: number, input: { criterionId: string; kind: ProofKind; command?: ProofCommand; artifact?: string; note?: string }, options: RunOptions = {}): Promise<ProofOutcome> {
  refuseElsewhere(env.ownership, { spec: id })
  const { record } = loadSpec(env, id)
  // Refused for what the record alone can tell, before anything runs.
  const candidate = registerProof(record, input, new Date().toISOString())
  if (!input.command) return { change: changeSpec(AGENT, env, id, (current, at) => registerProof(current, input, at)) }
  const workspace = requireWorkspace(env, id)
  const result = await runVerification(env, id, candidate, workspace, [input.criterionId], options, input.criterionId)
  const check = result.checks.find(item => item.kind === 'proof' && item.key === input.criterionId)
  if (!check) throw new HarnessFailure(`The proof of ${input.criterionId} did not run.`)
  if (check.class === 'environment') throw new SpecRecordError('proof-mismatch', `The proof of ${input.criterionId} could not run on this machine: ${check.detail ?? 'something it needs is missing'}.`, check.output ? [check.output] : undefined)
  if (check.class !== 'passed') throw new SpecRecordError('proof-mismatch', `The proof of ${input.criterionId} does not pass${check.detail ? `: ${check.detail}` : '.'}`, check.output ? [check.output] : undefined)
  env.commands.accept(proofCommands(candidate).filter(command => command.key === input.criterionId).map(commandHash))
  return { result, change: changeSpec(AGENT, env, id, (current, at) => markProofsPassed(registerProof(current, input, at), [input.criterionId], result.candidateHash, at)) }
}

/** Runs the project's checks and the proofs on the content as it is (or only `only`), and remembers what passed. */
export async function verify(env: BuildEnv, id: number, only: string[] | undefined, options: RunOptions = {}): Promise<{ result: VerificationResult; change?: SpecChange }> {
  refuseElsewhere(env.ownership, { spec: id })
  const { record } = loadSpec(env, id)
  if (record.state === 'intent') throw new SpecRecordError('not-saved', 'This is still an Intent: it has to be saved as a Spec first.')
  const workspace = requireWorkspace(env, id), elsewhere = proofsNotAccepted(env, record).filter(criterion => only?.includes(criterion))
  if (elsewhere.length) throw new SpecRecordError('proof-mismatch', notAcceptedText(elsewhere))
  const result = await runVerification(env, id, record, workspace, only, options)
  const passed = result.checks.filter(check => check.kind === 'proof' && check.class === 'passed').map(check => check.key)
  return { result, ...(passed.length ? { change: changeSpec(AGENT, env, id, (current, at) => markProofsPassed(current, passed, result.candidateHash, at)) } : {}) }
}

/** What the checks say on the unchanged code, measured once when the checkout is fresh, so later failures can be told apart. */
export async function measureBaseline(env: BuildEnv, id: number, options: RunOptions = {}): Promise<void> {
  const workspace = requireWorkspace(env, id)
  const { checks, setup } = env.projectChecks()
  const stored = readStoredVerification(env.projectHome, id)
  const target = coreWorkspace(env, id, workspace)
  const outcome = await env.verification.baseline({ workspace: target, checks, ...(setup.length ? { setup } : {}), ...(stored.state !== undefined ? { state: stored.state } : {}) }, options)
  // A baseline describes the unchanged code. If the content moved while it was measured
  // (the agent already started to write), it describes nothing and is not kept: failures
  // are then taken for the change's, which is the safe reading.
  const now = await env.verification.identify(target, options).catch(() => undefined)
  storeVerification(env.projectHome, id, { state: outcome.state, ...(now === outcome.candidateHash ? { baseline: outcome.facts } : {}) })
  if (env.leftovers && (checks.length || setup.length)) await noteLeftByChecks(env.projectHome, id, env.leftovers)
}
