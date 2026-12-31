/**
 * Building a Spec: what the agent asks Specrails for while it works.
 *
 * - `specState`: the Spec and what stands between it and a delivery. What is left to
 *   do lives here, not in the agent's memory.
 * - `decide`, `amendByAgent`: what gets written at the moment it happens.
 * - `prove`: how criteria are shown to be met. Specrails runs each proof; one that does
 *   not pass is not registered.
 * - `verify`: Specrails runs the project's checks and the proofs on the content as it is,
 *   and can register in that same run the proofs it is given.
 */
import { NOT_KNOWN_FROM_AFAR, SpecRecordError, activeCriteria, amend, deliveryGaps, fillIn, gapsFromAfar, leaveFindings, markProofsPassed, notAcceptedText, recordDecision, registerProof, replaceDecisions, undeliveredChanges, type AmendmentChange, type CriterionKind, type DeliveryGap, type ProofCommand, type ProofKind, type SpecAmendment, type SpecDecision, type Said, type SpecRecord, type SpecRules } from '../../specs/domain/spec-record'
import { changeSpec, loadSpec, specRules, type SpecChange, type SpecRecordsEnv, type SpecSummary } from '../../specs/runtime/spec-records'
import { asStandardCheck, measuredBefore, measuredOf, standingOf, withMeasured, type CheckCommand, type VerificationRequest, type VerificationResult, type VerificationStanding } from '../domain/verification'
import { commandHash } from '../../accepted-commands/domain/command-hash'
import type { ProjectCommands } from '../../accepted-commands/runtime/project-commands'
import type { CoreVerification } from './core-verification'
import type { ChainEngine } from '../../specs/domain/spec-chain'
import { refuseElsewhere } from '../../specs/domain/spec-ownership'
import { HarnessFailure } from './harness-failure'
import { summaryOf } from './intent-shown'
import { effectiveBase } from './change-measure'
import { measureFailing } from './unchanged-code'
import { checkoutsInUse, mergeFlakeHistory, noteLeftByChecks, readFlakeHistory, readStoredVerification, storeVerification, workExclusions, type SpecWorkspace } from './spec-workspace'
import { specVerificationDir } from '../../specs/runtime/spec-record-store'
import { AGENT, PERSON, type ChangeAuthor } from '../../specs/domain/spec-history'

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
  /** The files on this computer that go with a Spec and are not in its checkout (see spec-files). */
  filesOf?: (record: SpecRecord) => string[]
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
  /** What this computer cannot say of it, because its work is on another one. */
  notKnown?: typeof NOT_KNOWN_FROM_AFAR
}

function requireWorkspace(env: BuildEnv, id: number): SpecWorkspace {
  const workspace = checkoutsInUse(env.projectHome, id)
  if (!workspace) throw new SpecRecordError('not-building', 'This Spec is not being built yet: it has no checkout.')
  return workspace
}
/** A Spec's checkouts as verification is told of them: what is not the work is named, so it is never content. */
export function coreWorkspace(env: BuildEnv, id: number, workspace: SpecWorkspace, stateRoot: string = specVerificationDir(env.projectHome, id)): VerificationRequest['workspace'] {
  return { id: `spec-${id}`, stateRoot, repositories: workspace.repositories.map(repository => { const exclude = workExclusions(repository); return { id: repository.id, name: repository.name, path: repository.path, baseSha: effectiveBase(repository), ...(exclude.length ? { exclude } : {}) } }) }
}
/** What the proofs of a Spec run: nothing but what a proof is made of, whatever else came written beside it. */
export function proofCommands(record: SpecRecord): CheckCommand[] {
  const active = new Set(activeCriteria(record).map(criterion => criterion.id))
  return record.proofs.flatMap(({ criterionId, command: runs }) => runs && active.has(criterionId) ? [{ key: criterionId, repositoryId: runs.repositoryId, command: runs.command, args: runs.args, ...(runs.cwd ? { cwd: runs.cwd } : {}) }] : [])
}
/** The criteria whose proof does not run on this computer: until its command is accepted, or there is another proof, they are unproven here. */
export const proofsNotAccepted = (env: Pick<BuildEnv, 'commands'>, record: SpecRecord): string[] => proofCommands(record).filter(command => !env.commands.isAccepted(command)).map(command => command.key!)
/** What a verification of the whole runs, besides the standard check of a repository the project sets none for. `own`: the criteria whose proof is being written here. */
export const verifiedCommands = (env: BuildEnv, record: SpecRecord, own: readonly string[] = []): CheckCommand[] => [...env.projectChecks().checks, ...proofCommands(record).filter(command => own.includes(command.key!) || env.commands.isAccepted(command))]
/** `own`: the criteria whose proof is being written here. */
function request(env: BuildEnv, id: number, record: SpecRecord, workspace: SpecWorkspace, only?: string[], own: readonly string[] = []): VerificationRequest {
  const stored = readStoredVerification(env.projectHome, id)
  const { checks, setup } = env.projectChecks()
  // One that was measured on the unchanged code as it is written is asked for that way: Core compares it by its words.
  const asMeasured = (command: CheckCommand): CheckCommand => measuredBefore(stored.baseline, command) ? command : asStandardCheck(command)
  return { workspace: coreWorkspace(env, id, workspace), checks: checks.map(asMeasured), ...(setup.length ? { setup } : {}), proofs: proofCommands(record).filter(command => own.includes(command.key!) || env.commands.isAccepted(command)).map(asMeasured), ...(only?.length ? { only } : {}),
    ...(stored.baseline !== undefined ? { baseline: stored.baseline } : {}), ...(stored.state !== undefined ? { state: stored.state } : {}), flakeHistory: readFlakeHistory(env.projectHome) }
}

/** The Spec, the rules in force and what stands between it and a delivery. */
export async function specState(env: BuildEnv, id: number, options: RunOptions = {}): Promise<SpecState> {
  const { record } = loadSpec(env, id)
  // A checkout of it that was left here is not what that computer builds, nor what was verified in it.
  if (record.state !== 'intent' && record.state !== 'saved' && env.ownership?.elsewhere({ spec: id })) return { record, summary: summaryOf(env, record), rules: specRules(env, record).rules, gaps: gapsFromAfar(record), notKnown: NOT_KNOWN_FROM_AFAR }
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

export interface DecisionInput { text: string; reason: string; criteria?: string[]; outsideSpec?: boolean; /** The earlier ones it takes the place of. */ replaces?: string[]; /** Something only the person can give stays empty: they fill it in before the work is published. */ beforePublishing?: boolean }
/**
 * Writes what the agent decided. `said`: the person asked for it in those words, so it is theirs. A decision that is already written
 * as it is (the call that carried it was made again) is not written twice, though it may take the place of another now.
 */
export function decide(env: BuildEnv, id: number, inputs: readonly DecisionInput[], said?: Said): SpecChange & { decisions: SpecDecision[] } {
  const change = changeSpec<SpecDecision[]>(said ? PERSON : AGENT, env, id, (record, at) => {
    const decisions: SpecDecision[] = []
    const next = inputs.reduce((current, input) => {
      const written = current.decisions.find(item => !item.defining && !item.replacedBy && (said ? item.said?.messageId === said.messageId : item.by === 'agent' && item.reason === input.reason.trim()) && item.text === input.text.trim())
      if (written) { decisions.push(written); return replaceDecisions(current, written.id, input.replaces ?? [], !!said, at) }
      const outcome = recordDecision(current, { ...input, ...(said ? { by: 'person', said } : { by: 'agent' }) }, at)
      decisions.push(outcome.decision)
      return outcome.record
    }, record)
    return { record: next, value: decisions }
  })
  return { ...change, decisions: change.value! }
}

/** The remarks of the review that the agent leaves as they are, each with why. */
export const leaveRemarks = (env: BuildEnv, id: number, left: ReadonlyArray<{ id: string; reason: string }>): SpecChange => changeSpec(AGENT, env, id, (record, at) => leaveFindings(record, left, at))

/** The person says that what was left empty for them is filled in, or that it is not after all. */
export const markFilledIn = (author: ChangeAuthor, env: BuildEnv, id: number, decision: string, isFilled: boolean): SpecChange => changeSpec(author, env, id, (record, at) => fillIn(record, decision, isFilled, at))

export interface AmendmentInput { change: AmendmentChange; criterionId?: string; text?: string; kind?: CriterionKind; shown?: string; reason: string; /** The decisions that do not hold with it. */ replaces?: string[] }
/**
 * With the person present an amendment waits for their answer; alone it applies at once. Either way it is written with its
 * reason. `said`: they asked for it themselves, so it is theirs and applies at once; the same one twice is one. What one
 * message asks for goes in together, or none of it does.
 */
export function amendByAgent(env: BuildEnv, id: number, inputs: readonly AmendmentInput[], said?: Said): SpecChange & { amendments: SpecAmendment[] } {
  const change = changeSpec<SpecAmendment[]>(said ? PERSON : AGENT, env, id, (record, at) => {
    const amendments: SpecAmendment[] = []
    const next = inputs.reduce((current, input) => {
      const written = said && current.amendments.find(item => item.said?.messageId === said.messageId && item.change === input.change && (item.change === 'added' || item.criterionId === input.criterionId) && (item.after ?? '') === (item.change === 'retired' ? '' : input.text?.trim() ?? ''))
      if (written) { amendments.push(written); return current }
      const outcome = amend(current, { ...input, ...(said ? { by: 'person', said } : { by: 'agent' }) }, record.mode ?? 'live', at)
      amendments.push(outcome.amendment)
      return outcome.record
    }, record)
    return { record: next, value: amendments }
  })
  return { ...change, amendments: change.value! }
}

async function runVerification(env: BuildEnv, id: number, record: SpecRecord, workspace: SpecWorkspace, only: string[] | undefined, options: RunOptions, own?: readonly string[]): Promise<VerificationResult> {
  const outcome = await env.verification.verify(request(env, id, record, workspace, only, own), options)
  mergeFlakeHistory(env.projectHome, outcome.flakeHistory)
  // A scoped run says nothing about the whole: it never replaces the standing of the content.
  storeVerification(env.projectHome, id, { state: outcome.state, ...(outcome.result.scoped ? {} : { last: outcome.result, standing: standingOf(outcome.result) }) })
  return outcome.result
}

/** How one criterion is shown to be met, as the agent gives it. A `note` beside a command says which test shows it. */
export interface ProofInput { criterionId: string; kind: ProofKind; command?: ProofCommand; artifact?: string; note?: string }
/** A proof that was not registered, and why. */
export interface ProofRefusal { criterionId: string; error: SpecRecordError }

/** The record with these proofs in it, for the run that decides whether they are registered (`own`: the criteria whose proof runs). `refused`: for what the record alone can tell. */
export function withProofs(record: SpecRecord, proofs: readonly ProofInput[]): { candidate: SpecRecord; given: ProofInput[]; own: string[]; refused: ProofRefusal[] } {
  const at = new Date().toISOString(), given: ProofInput[] = [], refused: ProofRefusal[] = []
  let candidate = record
  for (const proof of proofs) {
    try { candidate = registerProof(candidate, proof, at); given.push(proof) } catch (error) {
      if (!(error instanceof SpecRecordError)) throw error
      refused.push({ criterionId: proof.criterionId, error })
    }
  }
  return { candidate, given, own: running(given), refused }
}
const running = (proofs: readonly ProofInput[]): string[] => proofs.filter(proof => proof.command).map(proof => proof.criterionId)
/**
 * What a call gives to show a criterion is kept until it is registered: whoever builds puts right what fails and asks
 * again, and says again only what changes. It stands for the criterion as it reads then: when that one changes, it was
 * given for something else. Answers with all there is to run: what was left, and what comes now.
 */
export function keepGiven(env: BuildEnv, id: number, record: SpecRecord, proofs: readonly ProofInput[]): ProofInput[] {
  const reads = new Map(activeCriteria(record).map(criterion => [criterion.id, criterion.text]))
  const left = (readStoredVerification(env.projectHome, id).given ?? []).filter(({ proof, of }) => reads.get(proof.criterionId) === of && !proofs.some(item => item.criterionId === proof.criterionId))
  if (proofs.length) storeVerification(env.projectHome, id, { given: [...left, ...proofs.map(proof => ({ proof, of: reads.get(proof.criterionId) ?? '' }))] })
  return [...left.map(item => item.proof), ...proofs]
}

/** The Spec with every proof it was given, these ones too, for whoever has to know how it will be shown before anything runs. */
export function proofsToRun(env: BuildEnv, id: number, proofs: readonly ProofInput[]): ReturnType<typeof withProofs> {
  const { record } = loadSpec(env, id)
  return withProofs(record, keepGiven(env, id, record, proofs))
}

/** Why what ran for a criterion shows nothing of it. Nothing: it passed. */
function refusalOf(criterionId: string, result: VerificationResult): SpecRecordError | undefined {
  const check = result.checks.find(item => item.kind === 'proof' && item.key === criterionId)
  if (!check) throw new HarnessFailure(`The proof of ${criterionId} did not run.`)
  if (check.class === 'passed') return undefined
  const refusal = (text: string): SpecRecordError => new SpecRecordError('proof-mismatch', `The proof of ${criterionId} ${text}`, check.output ? [check.output] : undefined)
  switch (check.class) {
    case 'environment': return refusal(`could not run on this machine: ${check.detail ?? 'something it needs is missing'}.`)
    // The run lets both of these through, because they are not the change's to fix. For the same reason they show nothing of it.
    case 'preexisting': return refusal(`fails, and it failed the same way before the work, so it shows nothing of it. Give a command that runs only the test that shows ${criterionId}.`)
    case 'flaky': return refusal(`failed, and passed when it was run again on the same content, so it does not show it for sure. Give a command that runs only the test that shows ${criterionId}, or make that test steady.`)
    default: return refusal(`${check.class === 'not-run' ? 'did not run' : 'does not pass'}${check.detail ? `: ${check.detail}` : '.'}`)
  }
}
/** The criteria that do not read any more as they did in `candidate`: what ran for them was for something else. */
function askedOtherwise(candidate: SpecRecord, now: SpecRecord): Set<string> {
  const reads = new Map(activeCriteria(now).map(criterion => [criterion.id, criterion.text]))
  return new Set(activeCriteria(candidate).filter(criterion => reads.get(criterion.id) !== criterion.text).map(criterion => criterion.id))
}

/**
 * After a run on `candidate`: registers the proofs it was given that passed, and only those, and remembers on
 * which content every proof of the Spec passed. A criterion never carries a proof that never passed, nor one that ran
 * for what it said before. `refused` also names a proof that already stood and shows nothing of the work any more.
 */
function settleProofs(env: BuildEnv, id: number, candidate: SpecRecord, given: readonly ProofInput[], result: VerificationResult | undefined): { change?: SpecChange; refused: ProofRefusal[] } {
  const stood = result?.checks.filter(check => check.kind === 'proof' && check.class === 'preexisting').map(check => check.key) ?? []
  const refused = result ? [...new Set([...running(given), ...stood])].flatMap(criterionId => { const error = refusalOf(criterionId, result); return error ? [{ criterionId, error }] : [] }) : []
  const passed = result?.checks.filter(check => check.kind === 'proof' && check.class === 'passed').map(check => check.key) ?? []
  const kept = given.filter(proof => !refused.some(item => item.criterionId === proof.criterionId)), own = new Set(running(kept))
  if (own.size) env.commands.accept(proofCommands(candidate).filter(command => own.has(command.key!)).map(commandHash))
  if (!kept.length && !passed.length) return { refused }
  const change = changeSpec<Set<string>>(AGENT, env, id, (current, at) => {
    const otherwise = askedOtherwise(candidate, current), next = kept.filter(proof => !otherwise.has(proof.criterionId)).reduce((record, proof) => registerProof(record, proof, at), current)
    return { record: result && passed.length ? markProofsPassed(next, passed.filter(criterionId => !otherwise.has(criterionId)), result.candidateHash, at) : next, value: otherwise }
  })
  const waiting = readStoredVerification(env.projectHome, id).given
  if (waiting?.length && kept.length) storeVerification(env.projectHome, id, { given: waiting.filter(({ proof }) => !kept.some(item => item.criterionId === proof.criterionId)) })
  const late = kept.filter(proof => change.value!.has(proof.criterionId)).map(({ criterionId }) => ({ criterionId, error: new SpecRecordError('proof-mismatch', `${criterionId} was changed or taken out while its proof ran: show what the Spec asks for now.`) }))
  return { refused: [...refused, ...late], change }
}

/**
 * Registers how criteria are shown to be met. The ones that run something are run first, all
 * together, on the content as it is: criteria that share a command share its run. One that does
 * not pass is refused, with what it said, and the others are registered all the same.
 */
export async function prove(env: BuildEnv, id: number, proofs: readonly ProofInput[], options: RunOptions = {}): Promise<{ change?: SpecChange; result?: VerificationResult; refused: ProofRefusal[] }> {
  refuseElsewhere(env.ownership, { spec: id })
  const { record } = loadSpec(env, id), { candidate, given, own, refused } = withProofs(record, proofs)
  keepGiven(env, id, record, given)
  const result = own.length ? await runVerification(env, id, candidate, requireWorkspace(env, id), own, options, own) : undefined
  const settled = settleProofs(env, id, candidate, given, result)
  return { ...(settled.change ? { change: settled.change } : {}), ...(result ? { result } : {}), refused: [...refused, ...settled.refused] }
}

/**
 * Runs the project's checks and the proofs on the content as it is (or only `only`), and remembers what passed.
 * `proofs`: more of them, run with the rest and registered when they pass.
 */
export async function verify(env: BuildEnv, id: number, only: string[] | undefined, options: RunOptions & { proofs?: readonly ProofInput[] } = {}): Promise<{ result: VerificationResult; change?: SpecChange; refused: ProofRefusal[] }> {
  refuseElsewhere(env.ownership, { spec: id })
  const { record } = loadSpec(env, id)
  if (record.state === 'intent') throw new SpecRecordError('not-saved', 'This is still an Intent: it has to be saved as a Spec first.')
  const workspace = requireWorkspace(env, id), { candidate, given, own, refused } = withProofs(record, options.proofs ?? [])
  const elsewhere = proofsNotAccepted(env, candidate).filter(criterion => only?.includes(criterion) && !own.includes(criterion))
  if (elsewhere.length) throw new SpecRecordError('proof-mismatch', notAcceptedText(elsewhere))
  let result = await runVerification(env, id, candidate, workspace, only, options, own)
  if (await measureFailing(env, id, workspace, result, request(env, id, candidate, workspace).checks ?? [], options)) result = await runVerification(env, id, candidate, workspace, only, options, own)
  const settled = settleProofs(env, id, candidate, given, result)
  return { result, ...(settled.change ? { change: settled.change } : {}), refused: [...refused, ...settled.refused] }
}

/** What the checks say on the unchanged code, measured once when the checkout is fresh, so later failures can be told apart. */
export async function measureBaseline(env: BuildEnv, id: number, options: RunOptions = {}): Promise<void> {
  const workspace = requireWorkspace(env, id)
  const { checks, setup } = env.projectChecks()
  const target = coreWorkspace(env, id, workspace), alone = target.repositories.map(repository => ({ ...target, repositories: [repository] }))
  const contents = (): Promise<Array<string | undefined>> => Promise.all(alone.map(one => env.verification.identify(one, options).catch(() => undefined)))
  const several = alone.length > 1 ? await contents() : undefined, { state: known } = readStoredVerification(env.projectHome, id)
  const outcome = await env.verification.baseline({ workspace: target, checks: checks.map(asStandardCheck), ...(setup.length ? { setup } : {}), ...(known !== undefined ? { state: known } : {}) }, options)
  // A baseline describes the unchanged code. In a repository whose content moved while it was measured (the agent
  // already started to write) it describes nothing and is not kept: a check that fails there is measured then.
  const now = await contents(), still = target.repositories.filter((_, index) => now[index] !== undefined && now[index] === (several ? several[index] : outcome.candidateHash)).map(({ id: repository }) => repository)
  const facts = still.length === alone.length ? outcome.facts : still.length ? measuredOf(outcome.facts, still) : undefined
  storeVerification(env.projectHome, id, { state: outcome.state, ...(facts ? { baseline: withMeasured(readStoredVerification(env.projectHome, id).baseline, facts) } : {}) })
  if (env.leftovers && (checks.length || setup.length)) await noteLeftByChecks(env.projectHome, id, env.leftovers)
}
