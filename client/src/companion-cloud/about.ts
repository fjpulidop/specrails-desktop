/**
 * What can be asked of the computers about one thing, as this page knows it now: only what the computer that has it says that it lets
 * be decided, or what begins with an order (`GET /v1/orders/about`). What each one was offered with (`seen`) is what the
 * person had in front of them: it is never made again for them when they answer.
 */
import { seenNow, whyNotAsked, type WhyNotAsked } from '../../../server/modules/cloud-profiles/domain/asking'
import type { Json, MissionDocument } from '../../../server/modules/cloud-profiles/domain/contract'
import { isLaunch, isToStart, seenHash, seenOfCard, seenToAnswer, type OrderKind } from '../../../server/modules/cloud-profiles/domain/orders'
import { PICTURE_LIMITS } from '../../../server/modules/cloud-profiles/domain/pictures'
import { titleIn } from '../../../server/modules/cloud-profiles/runtime/documents'
import { onRail } from '../../../server/modules/harness/runtime/rail-view'
import { chainOfSpec, type SpecChain } from '../../../server/modules/specs/domain/spec-chain'
import { readProgress, type SpecAsks } from '../../../server/modules/specs/domain/spec-progress'
import { effectiveRules, pendingAmendments, type SpecRecord } from '../../../server/modules/specs/domain/spec-record'
import { readProjectSpecRules } from '../../../server/modules/specs/runtime/spec-record-store'
import type { Held } from './copy'
import type { Desk } from './desk/desk'
import type { DeskProject } from './desk/projects'
import type { KnownComputer, Session } from './session'

export interface Place { id: string; name: string; platform: string; lastSeenAt: string; /** It says that it does what this phone asks. */ accepts: boolean; compared: boolean; letters?: string; /** It has the project open. */ project: boolean; /** Its version. Null: it says nothing, as one from before orders. */ app: string | null; /** The agents that can work on it. Absent: it does not say them. */ engines?: string[] }
type What = 'add' | 'change' | 'retire'
export type Can =
  | { kind: 'spec.start'; seen: string; from?: string; rules: { minutes?: number; spendUsd?: number } }
  | { kind: 'chain.launch'; seen: string; from?: string }
  | { kind: 'spec.stop' | 'spec.discard' | 'chain.hold'; seen: string }
  /** `pictures`: how many may go with it. Absent: none, there or on the way. */
  | { kind: 'mission.send'; seen: string; pictures?: number }
  | { kind: 'spec.answer'; seen: string; change: { id: string; what: What; criterion?: string; before?: string; after?: string; reason: string } }
  | { kind: 'spec.deliver'; seen: string; waits: 'word' | 'findings'; findings: Array<{ id: string; text: string }> }
  | { kind: 'mission.card'; seen: string; card: string; message: string; options: string[]; dismiss?: true }
  | { kind: 'mission.stop' }
/** A Spec, a chain or a mission that is in the copy. */
export interface Thing {
  project: DeskProject; item: string; title: string; held: Held
  /** The computer that has it, also when it is not in the account any more. */
  holder: string | null
}
/** What was asked of the same thing before. `key`, `rev`: only while the page that asked is open. */
export interface Before { kind: OrderKind; key?: string; /** How the document was then. */ rev?: string; isOpen: boolean; isDone: boolean }

const ITEM = /^(?:spec\/[1-9]\d{0,8}|chain\/K[1-9]\d{0,5}|mission\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/
export const isItem = (item: unknown): item is string => typeof item === 'string' && ITEM.test(item)
const WHAT: Record<SpecRecord['amendments'][number]['change'], What> = { added: 'add', changed: 'change', retired: 'retire' }
/** Of several of the same kind, which one. */
export const keyOf = (can: Pick<Can, 'kind'> & { change?: { id: string }; card?: string }): string => [can.kind, can.change?.id, can.card].filter(Boolean).join(' ')
/** On now, as the app says it: a computer is heard of every few minutes. */
const THERE_MS = 10 * 60_000
const isThere = ({ lastSeenAt }: KnownComputer): boolean => Date.now() - Date.parse(lastSeenAt) < THERE_MS
const revOf = ({ rev, changedAt }: Held): string => `${rev} ${changedAt}`

export interface AboutDeps { desk: Desk; session: Pick<Session, 'identity' | 'known' | 'computers' | 'carries' | 'offers'> }
export function createAbout({ desk, session }: AboutDeps) {
  const known = (id: string | null): KnownComputer | undefined => session.known().find(computer => computer.id === id)

  function find(projectId: string, item: string): Thing | null {
    const project = desk.projects.get(projectId), [kind, key = ''] = item.split('/')
    if (!project) return null
    const paper = kind === 'spec' ? project.specs.get(Number(key)) : kind === 'chain' ? project.chains.get(key) : project.missions.get(key)
    // What is in the trash is not there for a computer either.
    if (!paper || (paper.content as { trashedAt?: string }).trashedAt) return null
    const holder = kind === 'mission' ? project.missions.get(key)!.content.home : desk.computers.holderOf(project, kind === 'spec' ? { spec: Number(key) } : { chain: key })
    return { project, item, title: titleIn(paper.content as unknown as Json) ?? '', held: paper.held, holder }
  }
  function placeOf({ id, name, platform, lastSeenAt, compared, letters }: KnownComputer, project: DeskProject): Place {
    const said = desk.computers.saysOf(id), me = session.identity()?.device
    return { id, name, platform, lastSeenAt, accepts: !!me && !!said?.accepts.includes(me), compared, ...(letters ? { letters } : {}), project: !!said?.projects.includes(project.row.id), app: said?.app ?? null, ...(said?.engines ? { engines: said.engines } : {}) }
  }
  /** Why that computer cannot be asked for something of the project, as far as is known here. Null: it can. */
  function whyNot({ id, compared }: KnownComputer, project: DeskProject): WhyNotAsked | null {
    const said = desk.computers.saysOf(id), me = session.identity()?.device
    return whyNotAsked({ compared, ...(said ? { there: { ...said, accepts: !!me && said.accepts.includes(me) } } : {}) }, project.row.id)
  }

  const read = ({ project }: Thing) => (local: string): unknown => {
    const [kind, key = ''] = local.split('/')
    return kind === 'spec' ? project.specs.get(Number(key))?.content : kind === 'chain' ? project.chains.get(key)?.content : project.rules
  }
  const seenOf = async (thing: Thing, kind: OrderKind): Promise<string> => seenHash(seenNow(kind, thing.item, read(thing))!)
  const fromOf = ({ holder }: Thing): { from?: string } => holder ? { from: holder } : {}

  /** `isAskable`: whoever has it would do what is asked. */
  async function ofSpec(thing: Thing, isAskable: boolean): Promise<Can[]> {
    const { project, item, holder } = thing, spec = Number(item.slice('spec/'.length)), { record: written, progress } = project.specs.get(spec)!.content, can: Can[] = []
    // One from before there were criteria is only a card: there is nothing to build yet.
    if (!written) return can
    const record = written as unknown as SpecRecord, asks: SpecAsks = (isAskable && holder && readProgress(progress)[holder]?.asks) || {}
    const chain = chainOfSpec([...project.chains.values()].map(({ content }) => content as unknown as SpecChain), spec)
    // Whoever begins one of a chain takes the whole chain: by itself, it is only started where the chain is.
    if (isToStart(read(thing)(item), !!holder && !known(holder)) && (!chain || chain.state === 'done' || (isAskable && desk.startRefusal(project, spec) === null))) {
      const { minutes, spendUsd } = effectiveRules(readProjectSpecRules(project.home), record.rules ?? {}).budget
      can.push({ kind: 'spec.start', seen: await seenOf(thing, 'spec.start'), ...fromOf(thing), rules: { ...(minutes === null ? {} : { minutes }), ...(spendUsd === null ? {} : { spendUsd }) } })
    }
    for (const change of pendingAmendments({ amendments: record.amendments ?? [] })) {
      const seen = asks.changes?.find(({ id }) => id === change.id)?.seen
      // What is answered is what is shown: the change that is in the copy, and not another one with its number.
      if (seen && await seenHash(seenToAnswer(change)) === seen) can.push({ kind: 'spec.answer', seen, change: { id: change.id, what: WHAT[change.change], ...(change.criterionId ? { criterion: change.criterionId } : {}), ...(change.before === undefined ? {} : { before: change.before }), ...(change.after === undefined ? {} : { after: change.after }), reason: change.reason } })
    }
    if (asks.delivery) {
      const { waits, seen, findings: ids = [] } = asks.delivery, findings = ids.flatMap(id => { const text = record.findings?.find(finding => finding.id === id)?.text; return text ? [{ id, text }] : [] })
      // Nobody lets through what they cannot read.
      if (findings.length === ids.length && (waits === 'findings') === ids.length > 0) can.push({ kind: 'spec.deliver', seen, waits, findings })
    }
    if (asks.build && record.state === 'building') can.push({ kind: 'spec.stop', seen: asks.build })
    if (isAskable && (record.state === 'building' || record.state === 'stopped')) can.push({ kind: 'spec.discard', seen: await seenOf(thing, 'spec.discard') })
    return can
  }
  async function ofChain(thing: Thing, isAskable: boolean): Promise<Can[]> {
    const { project, item, holder } = thing, { state, standing } = desk.chainOf(project, item.slice('chain/'.length)), hasLeft = !!holder && !known(holder)
    if (state === 'running' && standing !== 'done' && isAskable) return [{ kind: 'chain.hold', seen: await seenOf(thing, 'chain.hold') }]
    return state === 'held' || (state === 'draft' && standing === 'ready') || (state === 'running' && standing !== 'done' && hasLeft) ? [{ kind: 'chain.launch', seen: await seenOf(thing, 'chain.launch'), ...fromOf(thing) }] : []
  }
  async function ofMission({ project, item, held, holder }: Thing, isAskable: boolean): Promise<Can[]> {
    const id = item.slice('mission/'.length), { workingSince, asks = [], home, archivedAt } = project.missions.get(id)!.content
    // One that was put away is only read, on its computer too.
    if (!isAskable || archivedAt) return []
    const messages = (await project.copy.mission(held) as MissionDocument | null)?.messages ?? [], last = messages.at(-1)?.id, can: Can[] = []
    if (last) can.push({ kind: 'mission.send', seen: last, ...(session.offers('pictures') && holder && desk.computers.saysOf(holder)?.pictures ? { pictures: PICTURE_LIMITS.sent } : {}) })
    for (const { card, options, dismiss, seen } of asks) {
      const message = card.split(':')[0]!
      if (messages.some(one => one.id === message) && await seenHash(seenOfCard(card, options)) === seen) can.push({ kind: 'mission.card', seen, card, message, options, ...(dismiss ? { dismiss: true as const } : {}) })
    }
    // Of a Spec that is built with nobody present, it is the Spec that is stopped.
    const isAlone = [...project.specs.values()].some(({ content }) => content.mission === id && !!content.record && onRail(content.record as unknown as SpecRecord) && content.record.state !== 'stopped')
    if (workingSince && !desk.computers.isGone(home) && !isAlone) can.push({ kind: 'mission.stop' })
    return can
  }

  /** What is asked already, or done without what it changed having come back yet, is not asked again. A message may follow another one. */
  function isAsked(can: Can, before: readonly Before[], rev: string): boolean {
    if (can.kind === 'mission.send') return false
    return before.some(one => {
      if (!one.isOpen && !(one.isDone && one.rev === rev)) return false
      const leavesNothing = one.kind === 'spec.stop' || one.kind === 'spec.discard' || (one.kind.startsWith('chain.') && can.kind.startsWith('chain.'))
      return leavesNothing || (one.kind === can.kind && (one.key === undefined || can.kind === 'mission.card' || one.key === keyOf(can)))
    })
  }
  /** Everything that can be asked now. */
  async function canOf(thing: Thing, before: readonly Before[]): Promise<Can[]> {
    const { item, project, holder } = thing, at = known(holder), why = at ? whyNot(at, project) : null
    // The one that has it says nothing of itself: nobody can tell what it is doing with it.
    if (session.carries() === 'never' || (at && desk.computers.saysOf(at.id) === null)) return []
    const isAskable = !!at && why === null, all = await (item.startsWith('spec/') ? ofSpec : item.startsWith('chain/') ? ofChain : ofMission)(thing, isAskable)
    return all.filter(can => !isAsked(can, before, revOf(thing.held)))
  }
  /** Where something that begins can go: a Spec of a chain, only where its chain is. */
  function goesTo({ project, item, holder }: Thing, computer: string): boolean {
    const chain = item.startsWith('spec/') ? chainOfSpec([...project.chains.values()].map(({ content }) => content as unknown as SpecChain), Number(item.slice('spec/'.length))) : undefined
    return !!known(computer) && (!chain || chain.state === 'done' || computer === holder)
  }

  /** Never by when each was last seen, which changes all the time: a list that moves makes the person choose another one. */
  const inOrder = (computers: KnownComputer[], isUsable: (computer: KnownComputer) => boolean): KnownComputer[] =>
    [...computers].sort((a, b) => Number(isUsable(b)) - Number(isUsable(a)) || Number(isThere(b)) - Number(isThere(a)) || a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1))

  return {
    /** The computers where a mission of that project can begin, or go on. One that does not do what a phone asks is as one that says nothing. Null: there is no such project. */
    async places(projectId: string): Promise<Place[] | null> {
      const project = desk.projects.get(projectId), does = ({ id }: KnownComputer): boolean => desk.computers.saysOf(id)?.calls === true
      if (!project) return null
      return inOrder(await session.computers(), computer => does(computer) && whyNot(computer, project) === null).map(computer => ({ ...placeOf(computer, project), ...(does(computer) ? {} : { app: null }) }))
    },
    find, canOf, goesTo, whyNot, known,
    revOf: ({ held }: Thing): string => revOf(held),
    async about(thing: Thing, before: readonly Before[]): Promise<{ item: string; title: string; at: Place | null; can: Can[]; places?: Place[] }> {
      const { project, item, title, holder } = thing, can = await canOf(thing, before)
      // The letters take a while: they are asked for once it is known that something is shown.
      const computers = await session.computers(), at = computers.find(({ id }) => id === holder)
      const places = can.some(({ kind }) => isLaunch(kind)) ? inOrder(computers.filter(({ id }) => goesTo(thing, id)), computer => whyNot(computer, project) === null).map(computer => placeOf(computer, project)) : undefined
      return { item, title, at: at ? placeOf(at, project) : null, can, ...(places ? { places } : {}) }
    },
  }
}
export type About = ReturnType<typeof createAbout>
