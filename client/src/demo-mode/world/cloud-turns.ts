/**
 * What goes from one computer of the demo's person to another: a Spec or a chain that is continued here, a mission with what is being
 * built in it, and what is left when a project or a computer leaves the cloud. What comes with what, what is refused and in which
 * words are those of the server (`server/modules/cloud-profiles/runtime`), which asks its files where this asks the world.
 */
import { LOCAL_OWNERSHIP, OwnershipError, refuseElsewhere, type Buildable, type SpecOwnership } from '../../../../server/modules/specs/domain/spec-ownership'
import type { ComesWithMission } from '../../features/cloud-profiles/lib/types'
import { buildWorld, isBegun } from './build-world'
import { chainWorld } from './chain-world'
import { chainItem, computers, specItem } from './computers'
import { missionWorld } from './mission-world'
import { projectWorld } from './project-world'
import { DemoRefusal } from './refusal'
import { specWorld } from './spec-world'

const itemOf = (item: Buildable): string => 'spec' in item ? specItem(item.spec) : chainItem(item.chain)
/** `spec/55`, `chain/K1`. */
export function readItem(item: string): Buildable { const key = item.slice(item.indexOf('/') + 1); return item.startsWith('chain/') ? { chain: key } : { spec: Number(key) } }
const specsOf = (item: Buildable): readonly number[] => 'spec' in item ? [item.spec] : chainWorld.find(item.chain)?.specs ?? []
/** The project of this computer that something is of. */
export const homeOf = (item: string): string => projectWorld.homeOf(specsOf(readItem(item))[0]!)
const isOver = (id: number): boolean => { const state = specWorld.get(id)?.state; return !state || state === 'closed' || state === 'discarded' }
/** The chain of a Spec, when the computer that has the Spec has it too: from another one it comes whole. */
function chainWith(spec: number): { id: string; name: string } | undefined {
  const chain = chainWorld.of(spec), holder = computers.of(specItem(spec))
  return chain && holder && computers.of(chainItem(chain.id)) === holder ? { id: chain.id, name: chain.name } : undefined
}

/** `comes`: all that would come now, for the person to be asked again. Nothing of it was taken. */
const moreComes = (comes: ComesWithMission[], computer: string): DemoRefusal => new DemoRefusal('more_comes', 'More comes with it than what was said.', 409, { comes, details: [computer] })

/** The Specs that the computer that has a mission builds in it. */
const builtIn = (mission: string, computer: string): number[] =>
  specWorld.all().filter(({ id, state, conversationId }) => conversationId === mission && isBegun(state) && computers.of(specItem(id)) === computer).map(({ id }) => id).sort((a, b) => a - b)
/** What going on here with a mission would bring besides it. Of a chain that comes whole, the Spec in hand is named. */
export function comesWith(mission: string): ComesWithMission[] {
  const { elsewhere } = missionWorld.get(mission) ?? {}
  if (!elsewhere) return []
  const all = new Map<string, ComesWithMission>()
  for (const spec of builtIn(mission, elsewhere.computerId)) {
    const { title, state } = specWorld.get(spec)!, chain = chainWith(spec), key = chain?.id ?? `${spec}`
    if (!all.has(key) || state === 'building') all.set(key, { spec, title, ...(chain ? { chain } : {}) })
  }
  return [...all.values()]
}

/** It is this computer's from now on, with the missions it was being built in, unless another Spec of theirs is still being built there. */
function take(item: Buildable): void {
  const computer = computers.of(itemOf(item)), taken = specsOf(item).filter(id => computers.of(specItem(id)) === computer)
  if ('spec' in item) buildWorld.pass(item.spec, null); else chainWorld.pass(item.chain, null)
  for (const id of taken) {
    const mission = specWorld.get(id)?.conversationId, elsewhere = mission ? missionWorld.get(mission)?.elsewhere : undefined
    if (mission && elsewhere?.computerId === computer && !builtIn(mission, elsewhere!.computerId).length) missionWorld.move(mission, null)
  }
}
export function takeOver(item: Buildable): void {
  const computer = computers.of(itemOf(item)), chain = 'spec' in item ? chainWith(item.spec) : undefined
  if (!computer) throw new OwnershipError('cloud-not-ready', 'No other computer is building it.')
  if ('spec' in item && chain) throw moreComes([{ spec: item.spec, title: specWorld.get(item.spec)!.title, chain }], computers.name(computer))
  take(item)
}
/** `told`: what the person knows that comes with it. A chain that was told may be with another of its Specs by now: it is the same one. */
export function continueMission(mission: string, told: ReadonlyArray<{ spec: number; chain?: string }>): void {
  const { elsewhere } = missionWorld.get(mission) ?? {}, comes = comesWith(mission)
  if (!elsewhere) return
  if (comes.some(({ spec, chain }) => !told.some(one => chain ? one.chain === chain.id : one.spec === spec))) throw moreComes(comes, elsewhere.name)
  for (const { spec, chain } of comes) take(chain ? { chain: chain.id } : { spec })
  missionWorld.move(mission, null)
}

/** The projects of the cloud that this computer left, with how each thing of theirs that another computer had comes back. */
const apart = new Map<string, Array<() => void>>()
/** Here a project goes on without the cloud (`left-alone.ts` of the server): what another computer was building waits for the person, and its missions are this one's. */
export function leaveAlone(inCloud: string, projectId: string): void {
  const builds = computers.held().filter(([item]) => homeOf(item) === projectId).map(([item, computer]) => {
    const one = readItem(item), was = `${computers.name(computer)} was building it when this project went on only on this computer.`
    return 'spec' in one ? buildWorld.apart(one.spec, `${was} Start it to build it here.`) : chainWorld.apart(one.chain, `${was} Launch it to build it here.`)
  })
  const missions = missionWorld.list().filter(({ elsewhere, pinned_project_id }) => elsewhere && pinned_project_id === projectId).map(({ id }) => missionWorld.apart(id))
  apart.set(inCloud, [...builds, ...missions])
}
/** This computer has it from the cloud again: where the others have gone on with something, that is what there is. */
export function comeBack(inCloud: string): void {
  for (const back of apart.get(inCloud) ?? []) back()
  apart.delete(inCloud)
}
/** A computer is not in the account any more. What it had stays as it was, and nobody goes on with it there. */
export function computerLeft(id: string): void {
  computers.leave(id)
  for (const { id: mission, elsewhere } of missionWorld.list()) if (elsewhere?.computerId === id) missionWorld.abort(mission, { unheard: true })
  for (const [item, holder] of computers.held()) if (holder === id) for (const spec of specsOf(readItem(item))) if (computers.of(specItem(spec)) === id) buildWorld.leave(spec)
  for (const { id: spec } of specWorld.all()) if (computers.of(specItem(spec)) === id) specWorld.touch(spec)
}
/** The computer that has something of a project, if any. */
export const holderIn = (projectId: string): string | undefined => computers.held().find(([item]) => homeOf(item) === projectId)?.[1]
/** What is over is nobody's. */
export function release(): void {
  for (const [item] of computers.held()) if (specsOf(readItem(item)).every(isOver)) computers.give(item, null)
}
export const forgetTurns = (): void => apart.clear()

const ownership: SpecOwnership = { ...LOCAL_OWNERSHIP, elsewhere: item => { const computer = computers.of(itemOf(item)); return computer ? computers.name(computer) : null } }
/** What is done from any computer with a mission that another one has: none of it says anything in it. */
const ANYWHERE = new Set(['POST /abort', 'POST /archive', 'POST /unarchive', 'POST /branch', 'POST /restore', 'DELETE /'])
const isOfTheList = (body: object): boolean => { const fields = Object.keys(body); return fields.length > 0 && fields.every(field => field === 'title' || field === 'favorite') }
/** What another computer has can only be read here: whatever would change it is refused, as the real routes do. */
export function refuseIfElsewhere(method: string, path: string, body: object): void {
  if (method === 'GET') return
  const [, spec, action = ''] = /^\/api\/projects\/[^/]+\/tickets\/(\d+)(\/.*)?$/.exec(path) ?? [], [, chain] = /^\/api\/projects\/[^/]+\/spec-chains\/([^/]+)/.exec(path) ?? []
  if (spec && !action.startsWith('/attachments')) refuseElsewhere(ownership, { spec: Number(spec) })
  if (chain) refuseElsewhere(ownership, { chain })
  const [, mission, asked = '/'] = /^\/api\/agent\/conversations\/([^/]+)(\/.*)?$/.exec(path) ?? [], { elsewhere } = (mission && missionWorld.get(mission)) || {}
  if (!elsewhere || ANYWHERE.has(`${method} ${asked}`) || (method === 'PATCH' && asked === '/' && isOfTheList(body))) return
  const detail = `This mission is on your computer ${elsewhere.name}: here it can only be read. Continue it here to go on with it.`
  throw new DemoRefusal('mission-elsewhere', detail, 409, { error: 'mission-elsewhere', detail, details: [elsewhere.name] })
}
