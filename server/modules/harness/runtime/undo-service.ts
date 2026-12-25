/**
 * The person takes back what they have just said: the Spec is an Intent again, with everything they had answered, and
 * nothing is left of starting it. It is for the moments after their yes. Once there is work it is stopped, amended or
 * discarded instead, so that nothing of it is lost by a hurried press.
 */
import path from 'path'
import { ALREADY_WORKED, isUntouched, undoGesture } from '../../specs/domain/intent-card'
import { holdChain, reopenChain, type SpecChain } from '../../specs/domain/spec-chain'
import type { ChangeAuthor } from '../../specs/domain/spec-history'
import { refuseElsewhere } from '../../specs/domain/spec-ownership'
import { SpecRecordError, refuse, type SpecRecord } from '../../specs/domain/spec-record'
import { listSpecRecords } from '../../specs/runtime/spec-record-store'
import { changeSpec, loadSpec, saveChain, type SpecChange } from '../../specs/runtime/spec-records'
import { oneAct } from './agree-service'
import type { BuildEnv } from './build-service'
import { undoBuildSession, type LeftBuildSession } from './build-turns'
import { chainOf, chainRecords, loadChain } from './chain-service'
import { dropKept } from './kept-agreements'
import { forgetRailState } from './rail-supervisor'
import { cancelJobs, specJobs } from './running-jobs'
import { checkoutsInUse, forgetSpecWorkspace, isLeftByChecks, readSpecWorkspace, type SpecWorkspace } from './spec-workspace'
import { withTurn } from './start-build'

type Checkout = SpecWorkspace['repositories'][number]
export interface UndoPorts {
  projectId: string
  /** The commit a checkout stands on. */
  head: (checkout: Checkout) => Promise<string | null>
  /** What a checkout holds besides what Specrails put there. */
  leftovers: (checkout: Checkout) => Promise<string[]>
  /** The paths its agent is known to have written since then, and the commands it is known to have run. */
  did: (record: SpecRecord, since: string) => string[]
  /** Moves what nobody committed in a checkout to a branch of its own. */
  setAside: (checkout: Checkout, label: string) => Promise<unknown>
  /** Stops what the build left running in these checkouts. */
  stopProcesses: (id: number, paths: string[]) => Promise<void>
  /** Takes a checkout off the disk, and its branch, which has no commit of its own. */
  remove: (checkout: Checkout) => Promise<void>
  /** The turn that starts a live build does not begin, when it still waits behind another one. */
  unqueue: (conversationId: string, id: number) => void
  /** Ends the turn that builds it, and closes its session. */
  leave: (session: LeftBuildSession) => Promise<void>
  /** Settles once no turn runs in that conversation. */
  idle: (conversationId: string) => Promise<void>
  /** The mission it goes back to: the one that defined it, while it is still there. */
  missionOf: (record: SpecRecord) => string | undefined
  /** Puts away a conversation that only its build had opened. */
  putAway: (conversationId: string) => void
  /** Its agent, whose turn was cut to look, goes on: something was done already. */
  goOn: (record: SpecRecord) => void
  changed: (change: SpecChange) => void
  chainMoved: (chain: SpecChain) => void
}

const now = (env: BuildEnv): string => env.now?.() ?? new Date().toISOString()
const alreadyWorked = (): SpecRecordError => new SpecRecordError('being-built', ALREADY_WORKED)

type Looks = Pick<UndoPorts, 'head' | 'leftovers' | 'did'>
/**
 * Something is in its checkouts that was not there when they were cut, or they are not here to look at. What the setup and
 * the checks of the project left is nobody's work; the agent works while they run, so what it is known to have touched is its own.
 */
async function hasWork(env: BuildEnv, record: SpecRecord, ports: Looks): Promise<boolean> {
  const workspace = checkoutsInUse(env.projectHome, record.id)
  if (!workspace) return true
  for (const checkout of workspace.repositories) {
    if (await ports.head(checkout) !== checkout.baseSha) return true
    const left = await ports.leftovers(checkout)
    if (left.some(file => !isLeftByChecks(checkout, file))) return true
    const did = left.length ? ports.did(record, workspace.createdAt) : []
    if (left.some(file => did.some(action => action.includes(path.posix.basename(file))))) return true
  }
  return false
}

/** Whether their last gesture on it can still be taken back. */
export async function isUndoable(env: BuildEnv, record: SpecRecord, ports: Looks): Promise<boolean> {
  if (!isUntouched(record) || env.ownership?.elsewhere({ spec: record.id })) return false
  return record.state === 'saved' ? !!record.agreed : !await hasWork(env, record, ports)
}

/**
 * Takes back their last gesture on a Spec; one that waits for its reading only stops waiting. Taken back twice, it answers
 * how it stands. `mission`: the one whose own agent passes on their words, in a turn that may be the one that builds it:
 * that turn is not cut, and what starting it had made goes when it ends.
 */
export function undoAgreement(author: ChangeAuthor, env: BuildEnv, id: number, ports: UndoPorts, { mission }: { mission?: string } = {}): Promise<SpecRecord> {
  return oneAct(env, { spec: id }, async () => {
    refuseElsewhere(env.ownership, { spec: id })
    const { record } = loadSpec(env, id)
    if (dropKept(env, { spec: id }) || record.state === 'intent') return record
    if (record.state === 'saved') return written(author, env, record, ports)
    if (record.state !== 'building') refuse('invalid-state', `The Spec is ${record.state}: there is no yes to take back.`)
    if (!isUntouched(record)) throw alreadyWorked()
    return withTurn(env, { spec: id }, () => undoStart(author, env, record, ports, mission))
  })
}

async function undoStart(author: ChangeAuthor, env: BuildEnv, record: SpecRecord, ports: UndoPorts, mission: string | undefined): Promise<SpecRecord> {
  const { id, conversationId: builder } = record
  if (await hasWork(env, record, ports)) throw alreadyWorked()
  if (builder) ports.unqueue(builder, id)
  if (builder && builder === mission) {
    const back = written(author, env, record, ports)
    void ports.idle(builder).then(() => oneAct(env, { spec: id }, async () => {
      // They may have agreed to it again meanwhile: then it is being built in what this would take away.
      if (['intent', 'saved'].includes(loadSpec(env, id).record.state)) { await leave(env, id, ports); await forgetStart(env, record, ports) }
    })).catch(error => console.error(`[harness] what starting spec ${id} had made was not taken away:`, error))
    return back
  }
  // Its agent stops before looking again: whatever it did from here on would be lost.
  await leave(env, id, ports)
  if (await hasWork(env, record, ports)) { ports.goOn(record); throw alreadyWorked() }
  const back = written(author, env, record, ports)
  await forgetStart(env, record, ports)
  return back
}
async function leave(env: BuildEnv, id: number, ports: UndoPorts): Promise<void> {
  const session = undoBuildSession(env, id)
  if (session) await ports.leave(session).catch(error => console.warn(`[harness] the session spec ${id} was being built in was not closed:`, error instanceof Error ? error.message : error))
}

/** It is as they had it, and in the mission it came from; a chain that only this had launched is a plan again. */
function written(author: ChangeAuthor, env: BuildEnv, { id }: SpecRecord, ports: UndoPorts): SpecRecord {
  const change = changeSpec(author, env, id, (record, at) => {
    const { conversationId: _conversationId, ...back } = undoGesture(record, at), mission = ports.missionOf(record)
    return { ...back, ...(mission ? { conversationId: mission } : {}) }
  })
  ports.changed(change)
  const chain = chainOf(env, id), again = chain && reopenChain(chain, chainRecords(env, chain).map(({ member }) => member), now(env))
  if (again && again !== chain) ports.chainMoved(saveChain(env, again))
  return change.record
}

/** What starting it made goes: its checkouts and their branches, what was measured in them, its rail, and the conversation that was opened for it. */
async function forgetStart(env: BuildEnv, started: SpecRecord, ports: UndoPorts): Promise<void> {
  const { id, conversationId: builder } = started, workspace = readSpecWorkspace(env.projectHome, id)
  cancelJobs(specJobs(ports.projectId, id), new SpecRecordError('invalid-state', 'The start of this build was taken back.'))
  if (builder && builder !== loadSpec(env, id).record.conversationId) ports.putAway(builder)
  if (workspace && !await takeOffDisk(env, id, workspace, ports)) return
  forgetSpecWorkspace(env.projectHome, id)
  forgetRailState(env, id)
}
/** False: something is in them after all, so they stay, and building the Spec again goes on there. */
async function takeOffDisk(env: BuildEnv, id: number, workspace: SpecWorkspace, ports: UndoPorts): Promise<boolean> {
  // The Specs of a chain are built one after another in the same checkouts.
  const others = new Set(listSpecRecords(env.projectHome).filter(other => other.id !== id).flatMap(other => readSpecWorkspace(env.projectHome, other.id)?.repositories.map(checkout => path.resolve(checkout.path)) ?? []))
  const own = workspace.repositories.filter(checkout => !others.has(path.resolve(checkout.path)))
  try {
    await ports.stopProcesses(id, own.map(checkout => checkout.path))
    for (const checkout of own) {
      // Whatever is in it is kept in a branch, also what looks like the checks': an agent may have written there unseen while they ran.
      await ports.setAside(checkout, `spec-${id}`)
      if (await ports.head(checkout) !== checkout.baseSha || (await ports.leftovers(checkout)).length) return false
    }
  } catch (error) {
    console.warn(`[harness] the checkouts of spec ${id} stay:`, error instanceof Error ? error.message : error)
    return false
  }
  for (const checkout of own) await ports.remove(checkout).catch(error => console.warn(`[harness] ${checkout.path} was not taken off the disk:`, error instanceof Error ? error.message : error))
  return true
}

/**
 * Takes back a whole plan: the yes that saved its steps, or only its launch when that came apart. All of them or none:
 * refused when one has work already, though each of the others can be taken back by itself.
 */
export function undoPlan(author: ChangeAuthor, env: BuildEnv, chainId: string, ports: UndoPorts, options: { mission?: string } = {}): Promise<{ chain: SpecChain; records: SpecRecord[] }> {
  return oneAct(env, { chain: chainId }, async () => {
    refuseElsewhere(env.ownership, { chain: chainId })
    const chain = loadChain(env, chainId), steps = (): SpecRecord[] => chainRecords(env, chain).map(({ record }) => record)
    if (dropKept(env, { chain: chainId })) return { chain, records: steps() }
    const agreed = steps().filter(record => record.state !== 'intent' && record.state !== 'discarded' && !(record.state === 'saved' && !record.agreed))
    const launchedApart = chain.state !== 'draft' && agreed.every(record => record.agreed?.then !== 'alone')
    const worked: string[] = []
    for (const record of agreed) if (!await isUndoable(env, record, ports)) worked.push(`#${record.id}`)
    if (worked.length) throw new SpecRecordError('being-built', `Something was already done for ${worked.join(', ')}. A step with nothing done is taken back by itself.`, worked)
    // Held first, so that it starts nothing while its steps are taken back.
    if (chain.state === 'running') saveChain(env, holdChain(chain, now(env)))
    try {
      const building = agreed.filter(record => record.state === 'building')
      for (const { id } of launchedApart ? building : [...building, ...agreed.filter(record => record.state !== 'building')]) await undoAgreement(author, env, id, ports, options)
    } catch (error) {
      const left = loadChain(env, chainId)
      if (chain.state === 'running' && left.state === 'held') ports.chainMoved(saveChain(env, chain))
      throw error
    }
    const left = loadChain(env, chainId), again = reopenChain(left, chainRecords(env, left).map(({ member }) => member), now(env))
    const saved = again === left ? left : saveChain(env, again)
    ports.chainMoved(saved)
    return { chain: saved, records: steps() }
  })
}
