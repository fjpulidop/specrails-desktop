/** The Specs on a rail that go on by themselves, also while they wait: what an update asks about, and what keeps the computer awake. */
import type { SpecRecord } from '../../specs/domain/spec-record'
import { listSpecRecords } from '../../specs/runtime/spec-record-store'
import { isRail, lookedAfter, readRailState, WAITS, workedHere, type RailPorts, type RailState } from './rail-supervisor'

/** For one same wait, no longer than this. */
const AWAKE_FOR = 6 * 60 * 60_000
type Reads = Pick<RailPorts, 'projects' | 'delivering'>
const railsOf = (projects: Reads['projects']): Array<{ projectId: string; record: SpecRecord; state: RailState | undefined }> => projects().flatMap(({ projectId, env }) => {
  const looked = lookedAfter(env)
  return listSpecRecords(env.projectHome).filter(record => isRail(record) && workedHere(env, record) && looked(record)).map(record => ({ projectId, record, state: readRailState(env, record.id) }))
})

/** Conversations with a rail that is being built, in line or waiting. One whose engine opens nothing has nothing under way: what a restart brings may be what it waits for. Nor has one that waits for the person since its hour limit. */
export const railsAtWork = (projects: Reads['projects']): string[] => railsOf(projects).filter(({ record, state }) => record.state === 'building' && state?.waiting !== 'engine' && state?.waiting !== 'hour').map(({ record }) => record.conversationId!)

/** When what it waits for began: while nothing outside has answered it is one wait, whatever it is called. */
function waitsSince({ waiting, log }: RailState): string | undefined {
  let since: string | undefined
  for (const { at, code } of [...log].reverse()) {
    if (WAITS.test(`waiting-${waiting}`) ? !WAITS.test(code) : code !== `waiting-${waiting}`) break
    since = at
  }
  return since
}
/** Rails that wait for something that comes back by itself within the hours that are worth staying awake for: also for the checks of what they delivered. What is being delivered goes on without a turn of its agent. */
export function railsKeepingAwake({ projects, delivering }: Reads, comesBackAt: (projectId: string, conversationId: string, waiting: string) => string | null, now = Date.now()): string[] {
  return railsOf(projects).flatMap(({ projectId, record, state }) => {
    const key = `${projectId}/${record.id}`
    if (!state || state.finished) return []
    if (delivering(projectId, record.id)) return [key]
    const since = state.waiting && state.waiting !== 'signin' && state.waiting !== 'hour' ? waitsSince(state) : undefined
    if (!since || now - Date.parse(since) >= AWAKE_FOR) return []
    const at = comesBackAt(projectId, record.conversationId!, state.waiting!)
    return at && Date.parse(at) - now > AWAKE_FOR ? [] : [key]
  })
}
