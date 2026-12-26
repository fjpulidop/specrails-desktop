/**
 * A Spec, or a whole chain, changes hands between two computers of the person. The one that
 * takes it has none of the other's checkouts or conversations: what was being built waits,
 * stopped, for the person to start it here. The one that loses it stops what it was doing with
 * it at once, and keeps its checkouts and branches as they are.
 */
import { OwnershipError, type Buildable } from '../../specs/domain/spec-ownership'
import { holdChain } from '../../specs/domain/spec-chain'
import { stopBuilding, type SpecRecord } from '../../specs/domain/spec-record'
import { readSpecChain, readSpecRecord } from '../../specs/runtime/spec-record-store'
import { buildsHere, changeSpec, saveChain } from '../../specs/runtime/spec-records'
import type { BuildEnv } from './build-service'
import type { RailPorts } from './rail-supervisor'
import { cancelJobs, chainJobs, specJobs } from './running-jobs'
import { readSpecWorkspace, writeSpecWorkspace } from './spec-workspace'
import { SPECRAILS } from '../../specs/domain/spec-history'

/** What the supervisor has too: which project is which, cutting an agent's turn, and telling whoever shows a Spec or a chain. */
export type HandoverPorts = Pick<RailPorts, 'projects' | 'interrupt' | 'changed' | 'chainMoved'>

const projectOf = (env: BuildEnv, ports: HandoverPorts): string => ports.projects().find(project => project.env.projectHome === env.projectHome)?.projectId ?? ''
/**
 * The Specs that change hands with it. Each one of a chain has its own turn, so one that this computer builds under its own
 * stays as it is. One that is being taken is not built here (`builds`) until it has been put in order.
 */
const recordsOf = (env: BuildEnv, item: Buildable): SpecRecord[] => ('chain' in item ? readSpecChain(env.projectHome, item.chain)?.specs.filter(spec => !buildsHere(env, { spec })) ?? [] : [item.spec])
  .flatMap(id => readSpecRecord(env.projectHome, id) ?? [])

/** Marks the checkouts a Spec has here as out of date. Whether it has any. */
function leaveCheckouts(env: BuildEnv, id: number): boolean {
  const workspace = readSpecWorkspace(env.projectHome, id)
  if (workspace) writeSpecWorkspace(env.projectHome, id, { ...workspace, left: true })
  return !!workspace
}

/** Why it waits, and where what the other computer did can be found. */
function takenReason(computer: string, delivered: SpecRecord | undefined): string {
  const { prUrl, branch } = delivered?.delivery ?? {}
  return `Taken over from ${computer}. ${prUrl || branch ? `Its work so far is in ${prUrl ?? `the branch ${branch}`}.` : 'What it had not delivered stays on that computer.'}`
}

/**
 * This computer has just taken what `computer` was building. A Spec that was being built there stops, and
 * the person starts it again here: from its delivered branch when it has one, else from the integration
 * branch. A delivery stays delivered. A chain that was running is held, and a Spec of it that a third computer
 * builds goes on there.
 */
export function takenOver(env: BuildEnv, item: Buildable, computer: string, ports: HandoverPorts): void {
  const projectId = projectOf(env, ports), records = recordsOf(env, item).filter(({ id }) => !env.ownership?.elsewhere({ spec: id }))
  for (const record of records) {
    // A checkout this computer had is from before the other one built it: it is brought up to date when the Spec is started here.
    leaveCheckouts(env, record.id)
    if (record.state !== 'building') continue
    ports.changed(projectId, changeSpec(SPECRAILS, env, record.id, (current, at) => stopBuilding(current, { rule: 'person', reason: takenReason(computer, current) }, at)))
  }
  const chain = 'chain' in item ? readSpecChain(env.projectHome, item.chain) : undefined
  if (chain?.state !== 'running') return
  const reason = takenReason(computer, records.filter(record => record.state === 'delivered').at(-1))
  ports.chainMoved?.(projectId, saveChain(env, holdChain(chain, env.now?.() ?? new Date().toISOString(), reason)))
}

/**
 * `computer` has just taken what this one was building: the agent's turn and whatever Specrails was running
 * for it (a verification, a review, a delivery) are cut. The checkouts and their branches stay, marked, so
 * that building it here again starts from what is delivered by then. The records are not written: they are
 * the other computer's now.
 */
export function lostTo(env: BuildEnv, item: Buildable, computer: string, ports: HandoverPorts): void {
  const projectId = projectOf(env, ports)
  const cut = (jobs: string, what: string): void => cancelJobs(jobs, new OwnershipError('built-elsewhere', `${what} is being built on ${computer} now: here it can only be read.`, [computer]))
  if ('chain' in item) cut(chainJobs(projectId, item.chain), `Chain ${item.chain}`)
  for (const record of recordsOf(env, item)) {
    cut(specJobs(projectId, record.id), `Spec #${record.id}`)
    if (leaveCheckouts(env, record.id) && record.conversationId) void ports.interrupt(record.conversationId, 'computer').catch(() => undefined)
  }
}
