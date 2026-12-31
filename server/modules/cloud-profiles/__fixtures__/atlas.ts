/** A project named Atlas and the computers that have it, for the tests of the engine and of the service. */
import { vi } from 'vitest'
import type { Json, JsonObject, LocalName, ToldToCome } from '../domain/contract'
import { sameContent } from '../domain/merge'
import { letIn, testComputer, type MemoryProject, type TestComputer } from './computers'
import type { FakeCloud } from './fake-cloud'

const T0 = '2026-12-01T10:00:00.000Z'
/** No two things are created at the same moment. */
let moments = 0
export const moment = (): string => new Date(Date.parse(T0) + ++moments).toISOString()
const card = (id: number, title: string): JsonObject => ({ id, title, description: '', status: 'draft', priority: null, labels: [], assignee: null, prerequisites: [], metadata: {}, comments: [], is_epic: false, parent_epic_id: null, execution_order: null, short_summary: null, created_at: moment(), updated_at: T0, created_by: 'hub', source: 'hub' })
const record = (id: number, title: string, state: string): JsonObject => ({
  schemaVersion: 1, id, state, title, problem: `Problem ${title}`, outcome: `Outcome ${title}`, constraints: [], outOfScope: [], openQuestions: [], marks: [], decisions: [], amendments: [], proofs: [], reviews: [], findings: [], ruleChanges: [], rules: {},
  criteria: [{ id: 'C1', text: `First of ${title}`, kind: 'checkable', accepted: true, proposedBy: 'agent' }, { id: 'C2', text: `Second of ${title}`, kind: 'checkable', accepted: true, proposedBy: 'agent' }], counters: { C: 2, D: 0, A: 0, R: 0, M: 0 }, createdAt: T0, updatedAt: T0,
})
export const spec = (id: number, title: string, state = 'saved'): Json => ({ uid: '', card: card(id, title), record: record(id, title, state) })
export const chain = (id: string, name: string, specs: number[], state = 'draft'): Json => ({ id, createdAt: moment(), updatedAt: T0, name, state, specs })
/** What an action answers: `ok`, or the word of its refusal. */
export const code = (work: Promise<unknown>): Promise<string> => work.then(() => 'ok', error => (error as { code?: string }).code ?? `unexpected ${String(error)}`)

/** Until nobody has anything to say. */
export async function settle(...computers: TestComputer[]): Promise<void> { for (let time = 0; time < 4; time++) for (const computer of computers) await computer.cloud.sync() }
/** With the timers of `vi` (`setTimeout`, `clearTimeout`): the round that runs is over. It sets the timer of the next one when it ends, however long it took: what is sealed and spelled takes real time, more on a busy machine. */
export async function roundOver(): Promise<void> { while (!vi.getTimerCount()) await new Promise(resolve => setImmediate(resolve)) }
/** What a project says, whatever the order it was written in. The `uid` is only known once it has been published. */
export const plain = (project: MemoryProject): Array<[LocalName, Json]> => [...project.documents].map(([name, content]): [LocalName, Json] => [name, name.startsWith('spec/') ? { ...content as JsonObject, uid: '' } : content]).sort(([a], [b]) => a.localeCompare(b))
/** The documents that are not the same in both. */
export function differences(a: MemoryProject, b: MemoryProject): LocalName[] {
  const [mine, theirs] = [new Map(plain(a)), new Map(plain(b))]
  return [...new Set([...mine.keys(), ...theirs.keys()])].filter(name => !mine.has(name) || !theirs.has(name) || !sameContent(mine.get(name), theirs.get(name)))
}
export const title = (project: MemoryProject, number: number): unknown => project.spec(number)?.record.title
export const state = (project: MemoryProject, number: number): unknown => project.spec(number)?.record.state
/** Its agent starts, once it has the turn. */
export const build = (project: MemoryProject, number: number, state = 'building'): void => { project.checkouts.add(`spec/${number}`); project.edit(number, document => { document.record.state = state }) }
export const finish = (project: MemoryProject, number: number): void => { project.checkouts.delete(`spec/${number}`); project.edit(number, document => { document.record.state = 'closed' }) }
export const moveChain = (project: MemoryProject, id: string, change: JsonObject): void => project.set(`chain/${id}`, { ...project.documents.get(`chain/${id}`) as JsonObject, ...change })

export interface Atlas { mac: TestComputer; pc: TestComputer; onMac: MemoryProject; onPc: MemoryProject; profile: string; cloudId: string; pcProject: string }
/** A Mac with Atlas in a profile (Specs 15, 16 and 17, the last two in the chain K1) and a PC that opened it from there. */
export async function twoComputers(server: FakeCloud): Promise<Atlas> {
  const mac = testComputer('Mac', server), pc = testComputer('PC', server)
  await mac.signIn()
  const profile = await mac.cloud.createProfile('Personal'), onMac = mac.addProject('atlas')
  onMac.set('spec/15', spec(15, 'Fifteen')); onMac.set('spec/16', spec(16, 'Sixteen')); onMac.set('spec/17', spec(17, 'Seventeen')); onMac.set('chain/K1', chain('K1', 'First steps', [16, 17])); onMac.set('settings', { budgets: { day: 5 } })
  const cloudId = await mac.cloud.share('atlas', profile)
  await pc.signIn()
  await letIn(mac, pc)
  const pcProject = await pc.cloud.open(cloudId, { destination: '/PC/atlas' }), onPc = pc.projects.get(pcProject)!
  await settle(mac, pc)
  return { mac, pc, onMac, onPc, profile, cloudId, pcProject }
}
/** One more, that somebody who is in lets in, with its own copy of Atlas. */
export async function another(name: string, server: FakeCloud, approver: TestComputer, cloudId: string): Promise<{ computer: TestComputer; project: MemoryProject; projectId: string }> {
  const computer = testComputer(name, server)
  await computer.signIn()
  await letIn(approver, computer)
  const projectId = await computer.cloud.open(cloudId, { destination: `/${name}/atlas` })
  await settle(computer)
  return { computer, projectId, project: computer.projects.get(projectId)! }
}
/** What this computer would tell the person that comes with a mission, as they say it back with their yes. */
export const told = (computer: TestComputer, mission: string): ToldToCome[] => computer.cloud.comesWithMission(mission).map(({ spec, chain }) => ({ spec, ...(chain && { chain: chain.id }) }))
/** The person goes on with it here, having read what comes with it. */
export const goOn = (computer: TestComputer, mission: string): Promise<void> => computer.cloud.continueMission(mission, told(computer, mission))
