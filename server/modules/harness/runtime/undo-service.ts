/**
 * The person takes back what they have just said: the Spec is an Intent again, with everything they had answered, and
 * nothing is left of starting it. It is for the moments after their yes. Once there is work it is stopped, amended or
 * discarded instead, so that nothing of it is lost by a hurried press.
 */
import path from 'path'
import { canonicalPath } from '../../../repo-lock'
import { ALREADY_WORKED, isUntouched, undoGesture } from '../../specs/domain/intent-card'
import { holdChain, reopenChain, type SpecChain } from '../../specs/domain/spec-chain'
import type { ChangeAuthor } from '../../specs/domain/spec-history'
import { refuseElsewhere } from '../../specs/domain/spec-ownership'
import { SpecRecordError, refuse, type SpecRecord } from '../../specs/domain/spec-record'
import { changeSpec, loadSpec, saveChain, type SpecChange } from '../../specs/runtime/spec-records'
import { oneAct } from './agree-service'
import type { BuildEnv } from './build-service'
import { undoBuildSession, type LeftBuildSession } from './build-turns'
import { chainOf, chainRecords, everyStep, loadChain } from './chain-service'
import { messageOf } from './harness-failure'
import { dropKept, keptAgreement } from './kept-agreements'
import { forgetRailState } from './rail-supervisor'
import { cancelJobs, specJobs } from './running-jobs'
import { checkoutsInUse, forgetSpecWorkspace, isLeftByChecks, readTakenBack } from './spec-workspace'
import { inTurn, withTurn } from './start-build'
import { clearTakenBack, noteTakenBack, setAsideIn, type TakenBackPorts } from './taken-back'

export interface UndoPorts extends TakenBackPorts {
  projectId: string
  /** What its agent is known to have done since then that may have written a file. `wrote`: a path it wrote itself. */
  did: (record: SpecRecord, since: string) => Array<{ what: string; wrote: boolean }>
  /** The turn that starts a live build does not begin, when it still waits behind another one. */
  unqueue: (conversationId: string, id: number) => void
  /** Ends the turn that builds it, and closes its session. */
  leave: (session: LeftBuildSession) => Promise<void>
  /** Settles once no turn runs in that conversation. */
  idle: (conversationId: string) => Promise<void>
  /** The mission it goes back to: the one that defined it, while it is still there. */
  missionOf: (record: SpecRecord) => string | undefined
  /** Puts away a conversation that only its build had opened, and brings back the mission it had come from (`backTo`). */
  putAway: (conversationId: string, backTo?: string) => void
  /** Its agent, whose turn was cut to look, goes on: something was done already. */
  goOn: (record: SpecRecord) => void
  changed: (change: SpecChange) => void
  chainMoved: (chain: SpecChain) => void
}

const now = (env: BuildEnv): string => env.now?.() ?? new Date().toISOString()
const alreadyWorked = (): SpecRecordError => new SpecRecordError('being-built', ALREADY_WORKED)

type Looks = Pick<UndoPorts, 'commits' | 'leftovers' | 'did'>
const isInside = (folder: string, file: string): boolean => { const from = path.relative(folder, path.resolve(folder, file)); return !!from && from !== '..' && !from.startsWith(`..${path.sep}`) && !path.isAbsolute(from) }
/**
 * Something was done in its checkouts since they were cut, or nobody can tell. A commit is work wherever it is now, and so
 * is what its agent wrote there, though the project keeps that file out of git. What the setup and the checks of the
 * project left is nobody's; the agent works while they run, so what it is known to have touched is its own.
 */
async function hasWork(env: BuildEnv, record: SpecRecord, ports: Looks): Promise<boolean> {
  const workspace = checkoutsInUse(env.projectHome, record.id)
  if (!workspace) return true
  try {
    const did = ports.did(record, workspace.createdAt)
    for (const checkout of workspace.repositories) {
      if (did.some(({ what, wrote }) => wrote && (isInside(checkout.path, what) || isInside(canonicalPath(checkout.path), what)))) return true
      const [{ made }, left] = await Promise.all([ports.commits(checkout, workspace.createdAt), ports.leftovers(checkout)])
      if (made || left.some(file => !isLeftByChecks(checkout, file) || did.some(({ what }) => what.includes(path.posix.basename(file))))) return true
    }
    return false
  } catch (error) {
    console.warn(`[harness] what is in the checkouts of spec ${record.id} could not be read:`, messageOf(error))
    return true
  }
}

/** Whether their last gesture on it can still be taken back. Never throws: what cannot be looked at is not taken back. */
export async function isUndoable(env: BuildEnv, record: SpecRecord, ports: Looks): Promise<boolean> {
  if (!isUntouched(record) || env.ownership?.elsewhere({ spec: record.id })) return false
  return record.state === 'saved' ? !!record.agreed : !await hasWork(env, record, ports)
}

export interface UndoOptions {
  /** The mission whose own agent passes on their words, in a turn that may be the one that builds it: that turn is not cut, and what starting it had made goes when it ends. */
  mission?: string
  /** Throws why their words do not take it back. Asked once it is the turn of this act, of how the Specs stand by then: another one of theirs may have come first. */
  covers?: (records: readonly SpecRecord[]) => void
}
/** `keptIn`: where what was in its checkouts is now, when something was: a branch, or the folder it could not be taken out of. `held`: the plan it is a step of, that waits since then for them to launch it again. */
interface Undone { record: SpecRecord; keptIn: string[]; held?: string }

/**
 * Takes back their last gesture on a Spec; one that waits for its reading only stops waiting. Taken back twice, it answers
 * how it stands.
 */
export function undoAgreement(author: ChangeAuthor, env: BuildEnv, id: number, ports: UndoPorts, { mission, covers }: UndoOptions = {}): Promise<Undone> {
  return oneAct(env, { spec: id }, async () => {
    refuseElsewhere(env.ownership, { spec: id })
    const { record } = loadSpec(env, id)
    if (record.state !== 'intent' || keptAgreement(env, { spec: id })) covers?.([record])
    if (dropKept(env, { spec: id }) || record.state === 'intent') return { record, keptIn: [] }
    if (record.state === 'saved') return { ...written(author, env, record, ports), keptIn: [] }
    if (record.state !== 'building') refuse('invalid-state', `The Spec is ${record.state}: there is no yes to take back.`)
    if (!isUntouched(record)) throw alreadyWorked()
    return withTurn(env, { spec: id }, async turn => {
      const undone = await undoStart(author, env, record, ports, mission)
      // Nothing of it is under way here any more: any other computer of theirs may go on with it.
      turn.giveBack()
      return undone
    })
  })
}

async function undoStart(author: ChangeAuthor, env: BuildEnv, record: SpecRecord, ports: UndoPorts, mission: string | undefined): Promise<Undone> {
  const { id, conversationId: builder } = record, isInItsTurn = !!builder && builder === mission
  if (await hasWork(env, record, ports)) throw alreadyWorked()
  if (builder) ports.unqueue(builder, id)
  if (!isInItsTurn) {
    // Its agent stops before looking again: whatever it did from here on would be lost.
    await leave(env, id, ports)
    if (await hasWork(env, record, ports)) { ports.goOn(record); throw alreadyWorked() }
  }
  // Before the Spec is as it was, so that nothing goes on in them if Specrails closes in the middle.
  const gone = noteTakenBack(env.projectHome, id)
  let back: Omit<Undone, 'keptIn'>
  try { back = written(author, env, record, ports) } catch (error) { gone.undo(); throw error }
  forgetStart(env, record, ports)
  // The checks may have left something there, and somebody may have written unseen while they ran: nothing of it goes without a word.
  if (!isInItsTurn) return { ...back, keptIn: await clearTakenBack(env.projectHome, id, ports) }
  void ports.idle(builder).then(() => inTurn(env, { spec: id }, async () => {
    // They may have agreed to it again meanwhile: then it is being built in a session of its own.
    if (['intent', 'saved'].includes(loadSpec(env, id).record.state)) await leave(env, id, ports)
    tellKept(id, await clearTakenBack(env.projectHome, id, ports))
  })).catch(error => console.error(`[harness] what starting spec ${id} had made was not taken away:`, error))
  return { ...back, keptIn: await setAsideIn(id, gone.checkouts, ports) }
}
const tellKept = (id: number, keptIn: readonly string[]): void => { if (keptIn.length) console.info(`[harness] what was in the checkouts of spec ${id} is in ${keptIn.join(', ')}`) }
/** Once a project opens: what was still waiting to go when Specrails closed. Never in the middle of a start of the same Spec. */
export async function clearAllTakenBack(projectHome: string, ports: TakenBackPorts): Promise<void> {
  for (const id of new Set(readTakenBack(projectHome).map(({ spec }) => spec))) await inTurn({ projectHome }, { spec: id }, async () => tellKept(id, await clearTakenBack(projectHome, id, ports)))
}
async function leave(env: BuildEnv, id: number, ports: UndoPorts): Promise<void> {
  const session = undoBuildSession(env, id)
  if (session) await ports.leave(session).catch(error => console.warn(`[harness] the session spec ${id} was being built in was not closed:`, messageOf(error)))
}

/** It is as they had it, and in the mission it came from. A chain that only this had launched is a plan again; one that goes on is held, or it would start the same Spec again by itself. */
function written(author: ChangeAuthor, env: BuildEnv, { id }: SpecRecord, ports: UndoPorts): Omit<Undone, 'keptIn'> {
  const change = changeSpec(author, env, id, (record, at) => {
    const { conversationId: _conversationId, ...back } = undoGesture(record, at), mission = ports.missionOf(record)
    return { ...back, ...(mission ? { conversationId: mission } : {}) }
  })
  ports.changed(change)
  const chain = chainOf(env, id)
  if (!chain) return { record: change.record }
  const again = reopenChain(chain, everyStep(env, chain).map(({ member }) => member), now(env)), waits = again.state === 'running' && change.record.state === 'saved'
  if (again.state === 'draft') dropLater(env, chain)
  const left = waits ? holdChain(again, now(env)) : again
  if (left !== chain) ports.chainMoved(saveChain(env, left))
  return { record: change.record, ...(waits ? { held: chain.name } : {}) }
}

/** The yes to a plan that waits for them to answer what a later step asks: it goes with the rest of it. */
function dropLater(env: BuildEnv, chain: SpecChain): void { for (const { record: { id } } of chainRecords(env, chain)) if (keptAgreement(env, { spec: id })?.asks) dropKept(env, { spec: id }) }

/** Nothing here says any more that it was started: neither where, nor what was measured there, nor its rail; and the conversation that was opened for it is put away. */
function forgetStart(env: BuildEnv, { id, conversationId: builder }: SpecRecord, ports: UndoPorts): void {
  cancelJobs(specJobs(ports.projectId, id), new SpecRecordError('invalid-state', 'The start of this build was taken back.'))
  const mission = loadSpec(env, id).record.conversationId
  if (builder && builder !== mission) ports.putAway(builder, mission ?? chainOf(env, id)?.conversationId)
  forgetSpecWorkspace(env.projectHome, id)
  forgetRailState(env, id)
}

/**
 * Takes back a whole plan: the yes that saved its steps, or only its launch when that came apart. All of them or none:
 * refused when one has work already, though each of the others can be taken back by itself.
 */
export function undoPlan(author: ChangeAuthor, env: BuildEnv, chainId: string, ports: UndoPorts, { mission, covers }: UndoOptions = {}): Promise<UndonePlan> {
  return oneAct(env, { chain: chainId }, async () => {
    refuseElsewhere(env.ownership, { chain: chainId })
    const chain = loadChain(env, chainId), records = chainRecords(env, chain).map(({ record }) => record)
    if (keptAgreement(env, { chain: chainId }) || records.some(({ state }) => state !== 'intent')) covers?.(records)
    if (dropKept(env, { chain: chainId })) return { chain, records, keptIn: [] }
    if (chain.state === 'draft') return undoSteps(author, env, chain, ports, mission)
    return withTurn(env, { chain: chainId }, async turn => {
      const undone = await undoSteps(author, env, chain, ports, mission)
      turn.giveBack()
      return undone
    })
  })
}
interface UndonePlan { chain: SpecChain; records: SpecRecord[]; keptIn: string[] }
async function undoSteps(author: ChangeAuthor, env: BuildEnv, chain: SpecChain, ports: UndoPorts, mission: string | undefined): Promise<UndonePlan> {
  const chainId = chain.id, steps = (): SpecRecord[] => chainRecords(env, chain).map(({ record }) => record), keptIn: string[] = []
  const agreed = steps().filter(record => record.state !== 'intent' && record.state !== 'discarded' && !(record.state === 'saved' && !record.agreed))
  const launchedApart = chain.state !== 'draft' && agreed.every(record => (record.agreed?.then ?? 'save') === 'save')
  const worked: string[] = []
  for (const record of agreed) if (!await isUndoable(env, record, ports)) worked.push(`#${record.id}`)
  if (worked.length) throw new SpecRecordError('being-built', `Something was already done for ${worked.join(', ')}. A step with nothing done can be taken back on its own.`, worked)
  dropLater(env, chain)
  // Held first, so that it starts nothing while its steps are taken back.
  if (chain.state === 'running') saveChain(env, holdChain(chain, now(env)))
  try {
    const building = agreed.filter(record => record.state === 'building')
    for (const { id } of launchedApart ? building : [...building, ...agreed.filter(record => record.state !== 'building')]) keptIn.push(...(await undoAgreement(author, env, id, ports, { mission })).keptIn)
  } catch (error) {
    const left = loadChain(env, chainId)
    // Only what this did: they may have changed it meanwhile, and what held it with a reason of its own still does.
    if (chain.state === 'running' && left.state === 'held' && !left.heldReason) ports.chainMoved(saveChain(env, { ...left, state: 'running', updatedAt: chain.updatedAt }))
    throw error
  }
  const left = loadChain(env, chainId), again = reopenChain(left, everyStep(env, left).map(({ member }) => member), now(env))
  const saved = again === left ? left : saveChain(env, again)
  ports.chainMoved(saved)
  return { chain: saved, records: steps(), keptIn }
}
