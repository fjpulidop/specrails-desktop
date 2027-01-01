import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { documentName, type Json, type JsonObject, type MissionDocument, type SpecDocument } from '../../../../server/modules/cloud-profiles/domain/contract'
import { seenToDiscard, seenToHold, seenToLaunch, seenToStart } from '../../../../server/modules/cloud-profiles/domain/orders'
import { missionAsk, seenOf, specAsks, type DeliveryWaits } from '../../../../server/modules/cloud-profiles/runtime/order-asks'
import type { SpecProgress } from '../../../../server/modules/specs/domain/spec-progress'
import type { SpecRecord } from '../../../../server/modules/specs/domain/spec-record'
import { createAbout, type Before, type Can } from '../about'
import type { KnownComputer } from '../session'
import { deskOf, turnsIn } from './desk-of'
import { at, ATLAS, atlas, LAPTOP, LOGIN_MISSION, LOST, NOW, OLD_MISSION, PLAN_MISSION, plansOf, RESET_MISSION, STUDIO } from './documents'

beforeEach(() => { vi.useFakeTimers({ now: NOW, toFake: ['Date'] }) })
afterEach(() => { vi.useRealTimers() })

const ME = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', THIRD = 'ffffffff-ffff-4fff-8fff-ffffffffffff'
const COMPUTERS: KnownComputer[] = [
  { id: STUDIO, name: 'Studio', platform: 'darwin', lastSeenAt: at(-1), compared: true },
  { id: LAPTOP, name: 'Laptop', platform: 'win32', lastSeenAt: at(-300), compared: true },
  { id: THIRD, name: 'Third', platform: 'linux', lastSeenAt: at(0), compared: false },
]
const says = (more: object = {}): Json => ({ app: '4.2.0', accepts: [ME], projects: [ATLAS], ...more })
const named = (local: string): string => documentName(ATLAS, local as never)
const contentOf = <Content>(documents: Record<string, Json>, local: string): Content => documents[named(local)] as unknown as Content
const recordOf = (documents: Record<string, Json>, spec: number): SpecRecord => contentOf<SpecDocument>(documents, `spec/${spec}`).record as unknown as SpecRecord
/** The computer that has the Spec says how it goes, and what it lets be decided, with its own functions. */
function working(documents: Record<string, Json>, spec: number, computer: string, delivery: DeliveryWaits | null = null, more: Partial<SpecProgress> = {}): void {
  const document = contentOf<SpecDocument>(documents, `spec/${spec}`), asks = specAsks(document.record as unknown as SpecRecord, delivery)
  document.progress = { ...document.progress, [computer]: { workedMs: 1, spentUsd: null, turns: 1, ...more, ...(asks ? { asks } : {}) } }
}

interface World { documents?: (all: Record<string, Json>) => void; turns?: Record<string, string>; carries?: 'now' | 'before' | 'never'; computers?: KnownComputer[] }
function world({ documents, turns = {}, carries = 'now', computers = COMPUTERS }: World = {}) {
  const all: Record<string, Json> = { ...structuredClone(atlas()), [`computer/${STUDIO}`]: says(), [`computer/${LAPTOP}`]: says() }
  documents?.(all)
  const { desk } = deskOf(all, { turns: turnsIn(ATLAS, turns), computers })
  const about = createAbout({ desk, session: { identity: () => ({ device: ME }) as never, known: () => computers, computers: async () => computers.map(computer => computer.compared ? computer : { ...computer, letters: 'AB12' }), carries: () => carries, offers: () => true } })
  const of = (item: string, before: Before[] = []) => about.about(about.find(ATLAS, item)!, before)
  return { all, about, of, can: async (item: string, before?: Before[]): Promise<Can[]> => (await of(item, before)).can, kinds: async (item: string, before?: Before[]): Promise<string[]> => (await of(item, before)).can.map(({ kind }) => kind) }
}

describe('a Spec', () => {
  it('that is saved can begin on any other computer, the usable ones first', async () => {
    const { of, all } = world({ documents: all => { delete all[named('chain/K1')] } }), { at: holder, can, places, title } = await of('spec/6')
    expect({ holder, can, title }).toEqual({ holder: null, title: 'Invitations', can: [{ kind: 'spec.start', seen: seenOf(seenToStart(all[named('spec/6')], all[named('rules')])), rules: { minutes: 90, spendUsd: 12 } }] })
    expect(places).toEqual([
      { id: STUDIO, name: 'Studio', platform: 'darwin', lastSeenAt: at(-1), accepts: true, compared: true, project: true, app: '4.2.0' },
      { id: LAPTOP, name: 'Laptop', platform: 'win32', lastSeenAt: at(-300), accepts: true, compared: true, project: true, app: '4.2.0' },
      { id: THIRD, name: 'Third', platform: 'linux', lastSeenAt: at(0), accepts: false, compared: false, letters: 'AB12', project: false, app: null },
    ])
  })
  it('goes with the agents that each computer has, only when it says them', async () => {
    const { about } = world({ documents: all => { all[`computer/${STUDIO}`] = says({ calls: true, engines: ['claude', 'codex'] }); all[`computer/${LAPTOP}`] = says({ plans: plansOf(41) }) } })
    expect((await about.places(ATLAS))!.map(({ name, engines }) => [name, engines])).toEqual([['Studio', ['claude', 'codex']], ['Third', undefined], ['Laptop', undefined]])
  })
  it('has the computers in an order that stays while they are heard of', async () => {
    const seen = async (studio: number, laptop: number): Promise<string[]> => {
      const computers = COMPUTERS.map(computer => ({ ...computer, lastSeenAt: at(computer.id === STUDIO ? studio : computer.id === LAPTOP ? laptop : 0) }))
      return (await world({ documents: all => { delete all[named('chain/K1')] }, computers }).of('spec/6')).places!.map(({ name }) => name)
    }
    // Both are on: by their names, whoever was heard last.
    expect(await seen(-1, -2)).toEqual(['Laptop', 'Studio', 'Third'])
    expect(await seen(-2, -1)).toEqual(['Laptop', 'Studio', 'Third'])
    // One that is off goes after.
    expect(await seen(-1, -300)).toEqual(['Studio', 'Laptop', 'Third'])
  })
  it('says its own limits over the ones of the project, and none when there is none', async () => {
    const limits = async (own: object | undefined, project: Json | null) => (await world({ documents: all => { delete all[named('chain/K1')]; if (project) all[named('rules')] = project; else delete all[named('rules')]; if (own) recordOf(all, 6).rules = own } }).can('spec/6'))[0]
    expect(await limits({ budget: { minutes: null, spendUsd: 3 } }, { budget: { minutes: 90, spendUsd: 12 } })).toMatchObject({ rules: { spendUsd: 3 } })
    expect((await limits({ budget: { minutes: null, spendUsd: null } }, null) as { rules: object }).rules).toEqual({})
    // As the app builds with when nobody has said anything.
    expect(await limits(undefined, null)).toMatchObject({ rules: { minutes: 240 } })
  })
  it('that is an Intent, delivered, only a card, or in the trash has nothing to ask', async () => {
    const { can, about } = world({ documents: all => { delete contentOf<SpecDocument>(all, 'spec/6').record; delete all[named('chain/K1')] } })
    for (const spec of [1, 5, 6]) expect(await can(`spec/${spec}`), `spec ${spec}`).toEqual([])
    expect([about.find(ATLAS, 'spec/8'), about.find(ATLAS, 'spec/77'), about.find(LAPTOP, 'spec/1')]).toEqual([null, null, null])
  })
  it('of a chain begins by itself only where the chain is, when its turn has come', async () => {
    const held = (all: Record<string, Json>): void => { contentOf<JsonObject>(all, 'chain/K1').state = 'held' }, studio = { 'spec/6': STUDIO, 'spec/7': STUDIO, 'chain/K1': STUDIO }
    expect(await world({ documents: held }).kinds('spec/6')).toEqual([])
    expect(await world({ turns: studio }).kinds('spec/6')).toEqual([])
    const { of, kinds } = world({ documents: held, turns: studio }), { can, places } = await of('spec/6')
    expect([can.map(({ kind }) => kind), places!.map(({ id }) => id)]).toEqual([['spec.start'], [STUDIO]])
    expect(await kinds('spec/7')).toEqual([])
    expect((await world({ documents: all => { contentOf<JsonObject>(all, 'chain/K1').state = 'done' } }).of('spec/6')).places).toHaveLength(3)
  })

  it('that is being built asks what its computer says that it lets be decided', async () => {
    const { of, all } = world({ turns: { 'spec/3': LAPTOP }, documents: all => working(all, 3, LAPTOP) }), { at: holder, can, places } = await of('spec/3'), { asks } = contentOf<SpecDocument>(all, 'spec/3').progress![LAPTOP]!, [change] = recordOf(all, 3).amendments
    expect(holder).toMatchObject({ id: LAPTOP, name: 'Laptop' })
    expect(can).toEqual([
      { kind: 'spec.answer', seen: asks!.changes![0]!.seen, change: { id: change!.id, what: 'change', criterion: 'C1', before: change!.before, after: 'Shows the last sessions', reason: 'The list may be long' } },
      { kind: 'spec.stop', seen: asks!.build }, { kind: 'spec.discard', seen: seenOf(seenToDiscard(all[named('spec/3')])) },
    ])
    expect(places).toBeUndefined()
  })
  it('is not answered over something else than what is shown', async () => {
    // The computer says that it asks for another text than the one that has come in the record.
    const { kinds } = world({ turns: { 'spec/3': LAPTOP }, documents: all => { working(all, 3, LAPTOP); recordOf(all, 3).amendments[0]!.after = 'Shows everything' } })
    expect(await kinds('spec/3')).toEqual(['spec.stop', 'spec.discard'])
    // Nor is what somebody has answered already.
    const other = world({ turns: { 'spec/3': LAPTOP }, documents: all => { working(all, 3, LAPTOP); recordOf(all, 3).amendments[0]!.state = 'applied' } })
    expect(await other.kinds('spec/3')).toEqual(['spec.stop', 'spec.discard'])
  })
  it('is only asked of the computer that has it now', async () => {
    const { kinds } = world({ turns: { 'spec/3': STUDIO }, documents: all => working(all, 3, LAPTOP) })
    expect(await kinds('spec/3')).toEqual(['spec.discard'])
  })
  it('that waits to be delivered says over which findings, with their words', async () => {
    const waits = (delivery: DeliveryWaits, change: (record: SpecRecord) => void = () => undefined) => world({ turns: { 'spec/4': STUDIO }, documents: all => { const record = recordOf(all, 4); record.state = 'building'; change(record); working(all, 4, STUDIO, delivery) } }).can('spec/4')
    const [id] = recordOf(atlas(), 4).findings.map(({ id }) => id), over = { waits: 'findings' as const, findings: [id!], content: 'c4' }
    expect(await waits(over)).toContainEqual({ kind: 'spec.deliver', seen: expect.any(String), waits: 'findings', findings: [{ id, text: 'It loses accents' }] })
    expect(await waits({ waits: 'word', content: 'c4' })).toContainEqual({ kind: 'spec.deliver', seen: expect.any(String), waits: 'word', findings: [] })
    // Nobody lets through what they cannot read.
    for (const wrong of [await waits(over, record => { record.findings = [] }), await waits({ ...over, findings: [id!, 'R9'] }), await waits({ waits: 'findings', content: 'c4' })]) expect(wrong.map(({ kind }) => kind)).not.toContain('spec.deliver')
  })
  it('that stopped can be discarded where it is, or begin again anywhere', async () => {
    const { of, all } = world({ turns: { 'spec/4': STUDIO } }), { can, places } = await of('spec/4')
    expect(can).toEqual([{ kind: 'spec.start', seen: seenOf(seenToStart(all[named('spec/4')], all[named('rules')])), from: STUDIO, rules: { minutes: 90, spendUsd: 12 } }, { kind: 'spec.discard', seen: seenOf(seenToDiscard(all[named('spec/4')])) }])
    expect(places!.map(({ id }) => id)).toEqual([STUDIO, LAPTOP, THIRD])
  })
  it('that was being built by a computer that left begins on another one, taken from it', async () => {
    const { of } = world({ turns: { 'spec/2': LOST } }), { at: holder, can } = await of('spec/2')
    expect([holder, can]).toEqual([null, [expect.objectContaining({ kind: 'spec.start', from: LOST })]])
  })
})

describe('a chain', () => {
  const states = (state: string, more: JsonObject = {}) => (all: Record<string, Json>): void => { Object.assign(contentOf<JsonObject>(all, 'chain/K1'), { state, ...more }) }
  it('that goes on is held where it is, and one that waits is launched, from whoever has it', async () => {
    const running = world({ turns: { 'chain/K1': STUDIO } })
    expect(await running.of('chain/K1')).toMatchObject({ title: 'Accounts', at: { id: STUDIO }, can: [{ kind: 'chain.hold', seen: seenOf(seenToHold(running.all[named('chain/K1')])) }] })
    const held = world({ turns: { 'chain/K1': STUDIO }, documents: states('held') }), specs = [6, 7].map(spec => held.all[named(`spec/${spec}`)])
    expect(await held.of('chain/K1')).toMatchObject({ can: [{ kind: 'chain.launch', from: STUDIO, seen: seenOf(seenToLaunch(held.all[named('chain/K1')], specs, held.all[named('rules')])) }], places: [{ id: STUDIO }, { id: LAPTOP }, { id: THIRD }] })
  })
  it('that nobody has launched is launched when all of it is saved', async () => {
    expect(await world({ documents: states('draft') }).kinds('chain/K1')).toEqual(['chain.launch'])
    expect(await world({ documents: states('draft', { specs: [6, 1] }) }).kinds('chain/K1')).toEqual([])
    expect(await world({ documents: states('done') }).kinds('chain/K1')).toEqual([])
  })
  it('of a computer that left is launched again somewhere else', async () => {
    expect((await world({ turns: { 'chain/K1': LOST } }).of('chain/K1'))).toMatchObject({ at: null, can: [{ kind: 'chain.launch', from: LOST }] })
  })
})

describe('a mission', () => {
  const asking = (...asks: ReturnType<typeof missionAsk>[]) => (all: Record<string, Json>): void => { contentOf<MissionDocument>(all, `mission/${LOGIN_MISSION}`).asks = asks }
  it('is written to over the last thing that was said, and its cards hang from their message', async () => {
    const { of } = world({ documents: asking(missionAsk('m2:options:0', ['Yes', 'No']), missionAsk('m2:save:1', [], true)) }), { at: holder, can } = await of(`mission/${LOGIN_MISSION}`)
    expect([holder?.id, can]).toEqual([LAPTOP, [
      { kind: 'mission.send', seen: 'm2' }, { kind: 'mission.card', seen: expect.any(String), card: 'm2:options:0', message: 'm2', options: ['Yes', 'No'] },
      { kind: 'mission.card', seen: expect.any(String), card: 'm2:save:1', message: 'm2', options: [], dismiss: true },
    ]])
  })
  it('has no card whose options are not what its computer asks, or whose message is not there', async () => {
    const { kinds } = world({ documents: asking({ ...missionAsk('m2:options:0', ['Yes', 'No']), options: ['No', 'Yes'] }, missionAsk('m9:options:0', ['Yes'])) })
    expect(await kinds(`mission/${LOGIN_MISSION}`)).toEqual(['mission.send'])
  })
  it('is interrupted while its agent works, unless it builds a Spec with nobody present', async () => {
    const works = (all: Record<string, Json>): void => { contentOf<MissionDocument>(all, `mission/${PLAN_MISSION}`).workingSince = at(-1) }
    expect(await world({ documents: works }).kinds(`mission/${PLAN_MISSION}`)).toEqual(['mission.send', 'mission.stop'])
    expect(await world().kinds(`mission/${RESET_MISSION}`)).toEqual(['mission.send'])
  })
  it('that is archived is only read, as on its computer', async () => {
    const archived = (all: Record<string, Json>): void => { asking(missionAsk('m2:options:0', ['Yes']))(all); Object.assign(contentOf<MissionDocument>(all, `mission/${LOGIN_MISSION}`), { archivedAt: at(-1), workingSince: at(-2) }) }
    expect(await world({ documents: archived }).of(`mission/${LOGIN_MISSION}`)).toMatchObject({ at: { id: LAPTOP }, can: [] })
  })
  it('of a computer that left has nobody to ask', async () => {
    expect(await world().of(`mission/${OLD_MISSION}`)).toMatchObject({ at: null, can: [] })
  })
})

describe('who can be asked', () => {
  it.each([
    ['says nothing of itself', (all: Record<string, Json>) => { delete all[`computer/${STUDIO}`] }, []],
    ['takes nothing from this phone', (all: Record<string, Json>) => { all[`computer/${STUDIO}`] = says({ accepts: [LAPTOP] }) }, ['spec.start']],
    ['has not the project open', (all: Record<string, Json>) => { all[`computer/${STUDIO}`] = says({ projects: [] }) }, ['spec.start']],
  ])('is not one that %s', async (_why, documents, spec4) => {
    const { kinds } = world({ turns: { 'spec/2': STUDIO, 'spec/4': STUDIO, 'chain/K1': STUDIO }, documents: all => { working(all, 2, STUDIO); documents(all) } })
    // What is stopped there can still be taken from it, unless nobody can tell what it is doing with it.
    expect([await kinds('spec/2'), await kinds('spec/4'), await kinds('chain/K1'), await kinds(`mission/${RESET_MISSION}`)]).toEqual([[], spec4, [], []])
  })
  it('is nobody with a server that carries no orders, and still said with one that no longer says so', async () => {
    const turns = { 'spec/4': STUDIO }
    expect([await world({ turns, carries: 'never' }).kinds('spec/4'), await world({ turns, carries: 'before' }).kinds('spec/4')]).toEqual([[], ['spec.start', 'spec.discard']])
  })
})

describe('what is asked already', () => {
  const open = (kind: Before['kind'], key?: string): Before => ({ kind, ...(key ? { key } : {}), isOpen: true, isDone: false })
  const over = (kind: Before['kind'], rev: string, key: string = kind): Before => ({ kind, key, rev, isOpen: false, isDone: true })
  const built = { turns: { 'spec/3': LAPTOP, 'spec/4': STUDIO, 'chain/K1': STUDIO }, documents: (all: Record<string, Json>) => { working(all, 3, LAPTOP) } }
  it('is not asked again, and what stops a Spec leaves nothing else to ask of it', async () => {
    const { kinds, all } = world(built), { id } = recordOf(all, 3).amendments[0]!
    expect(await kinds('spec/3', [open('spec.stop')])).toEqual([])
    expect(await kinds('spec/4', [open('spec.discard')])).toEqual([])
    expect(await kinds('spec/4', [open('spec.start')])).toEqual(['spec.discard'])
    expect(await kinds('spec/3', [open('spec.answer', `spec.answer ${id}`)])).toEqual(['spec.stop', 'spec.discard'])
    // Another tab asked it, and only its kind is known.
    expect(await kinds('spec/3', [open('spec.answer')])).toEqual(['spec.stop', 'spec.discard'])
    expect(await kinds('spec/3', [open('spec.answer', 'spec.answer A9')])).toContain('spec.answer')
    expect(await kinds('chain/K1', [open('chain.launch')])).toEqual([])
    expect(await kinds(`mission/${LOGIN_MISSION}`, [open('mission.send')])).toEqual(['mission.send'])
  })
  it('and done is not asked again until what it changed comes', async () => {
    const { kinds, about } = world(built), now = about.revOf(about.find(ATLAS, 'spec/3')!)
    expect(await kinds('spec/3', [over('spec.stop', now)])).toEqual([])
    expect(await kinds('spec/3', [over('spec.stop', 'before')])).toEqual(['spec.answer', 'spec.stop', 'spec.discard'])
    expect(await kinds('spec/3', [{ ...over('spec.stop', now), isDone: false }])).toContain('spec.stop')
  })
})
