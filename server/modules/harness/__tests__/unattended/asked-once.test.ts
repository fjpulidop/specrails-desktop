// What only the person can do is asked once, by one of the Specs that wait for it, for as long as it is missing: not once for
// each Spec, not again after each cut, not by one that nobody shows, and not when it is there again.
import { unattended, WORDS, type Unattended } from '../../__fixtures__/unattended'
import { afterEach, describe, expect, it } from 'vitest'
import { factsIn, type NoticeReading } from '../../../cloud-profiles/domain/notice-rule'
import { PERSON } from '../../../specs/domain/spec-history'
import { softDeleteTicket } from '../../../specs/runtime/ticket-trash'
import { stopByPerson } from '../../runtime/stop-build'

let app: Unattended
afterEach(async () => { await app.ends() })
const SIGNED_OUT = { kind: 'fails', ...WORDS.signedOut } as const
/** What the inbox asks, and by which Spec. */
const asked = (project = 'shop'): Array<[string, number | undefined]> => app.inbox(project).map(item => [item.kind, item.specId])
const env = (project = 'shop') => app.projects.get(project)!.env
/** What a phone would be told of a Spec now. */
const noticesOf = (id: number): string[] => factsIn(`project/00000000-0000-4000-8000-000000000001/spec/${id}`, { record: app.record(id), rail: app.state(id) } as never, { here: 'pc', isChained: () => false } as unknown as NoticeReading).map(({ fact }) => fact).filter(fact => fact.startsWith('asks:'))
/** The different notices that the phone gets of some Specs, looked at each minute. */
async function noticesIn(ids: readonly number[], minutes: number, each: (minute: number) => void = () => {}): Promise<Set<string>> {
  const seen = new Set<string>()
  for (let minute = 0; minute < minutes; minute++) { each(minute); await app.goesBy({ minutes: 1 }); for (const fact of ids.flatMap(noticesOf)) seen.add(fact) }
  return seen
}

describe('the session expired', () => {
  it('is asked for once, also when the connection goes for some minutes each hour', { timeout: 60_000 }, async () => {
    app = await unattended({ places: 2, everyMs: 60_000 })
    const ids = Array.from({ length: 5 }, () => app.rail())
    app.engine.answers = () => SIGNED_OUT
    expect((await noticesIn(ids, 8 * 60, minute => { app.network = minute % 60 >= 40 ? 'down' : 'up' })).size).toBe(1)
  })

  it('is asked for once, also when the person writes to the Spec that asks', async () => {
    app = await unattended({ places: 2, everyMs: 60_000 })
    const ids = Array.from({ length: 3 }, () => app.rail())
    app.engine.answers = () => SIGNED_OUT
    const notices = await noticesIn(ids, 60), [[, asking] = []] = asked()
    app.writes(asking!, 'What happens?')
    for (const fact of await noticesIn(ids, 12)) notices.add(fact)
    expect([notices.size, asked().length]).toEqual([1, 1])
    expect(asked()[0]![1]).not.toBe(asking)
  })

  it('is asked for once for all the projects', async () => {
    const projects = ['shop', 'notes', 'site'], all = () => projects.flatMap(asked)
    app = await unattended({ places: 2, projects })
    const ids = projects.map(project => app.rail(project))
    app.engine.answers = () => SIGNED_OUT
    await app.goesBy({ minutes: 50 })
    const once = all().length, asking = projects.findIndex(project => asked(project).length)
    app.writes(ids[asking]!, 'How is it going?', projects[asking])
    await app.goesBy({ minutes: 5 })
    expect([once, all().length]).toEqual([1, 1])
  })

  it('is not asked for once it is there, also by a Spec that the person kept with them', async () => {
    app = await unattended({ places: 2, everyMs: 60_000 })
    Array.from({ length: 3 }, () => app.rail())
    app.engine.answers = () => SIGNED_OUT
    await app.goesBy({ hours: 1 })
    const asking = asked()[0]![1]!
    app.writes(asking, 'What happens?')
    await app.goesBy({ minutes: 2 })
    app.engine.answers = turn => turn.spec === asking ? { kind: 'works', minutes: 5 } : { kind: 'works', minutes: 20, delivers: true }
    // They signed in, and write to it every now and then.
    for (let round = 0; round < 8; round++) { app.writes(asking, `Go on (${round}).`); await app.goesBy({ minutes: 15 }) }
    expect(asked()).toEqual([])
  })

  it('is not asked for because of what failed hours ago', async () => {
    app = await unattended({ places: 2 })
    const before = app.rail()
    app.engine.answers = () => SIGNED_OUT
    await app.goesBy({ minutes: 5 })
    // They see it, stop that Spec, sign in, and launch another one five hours later.
    stopByPerson(PERSON, env(), 'shop', before, () => {})
    app.engine.answers = () => ({ kind: 'works', minutes: 20, delivers: true })
    await app.goesBy({ hours: 5 })
    const id = app.rail(), seen: string[] = []
    for (let second = 0; second < 90; second += 5) { await app.goesBy({ seconds: 5 }); seen.push(...noticesOf(id)) }
    expect(seen).toEqual([])
  })
})

describe('the Spec that asked is no longer one that waits', () => {
  it('because it was delivered, and its checks take the whole night: another one asks', async () => {
    app = await unattended({ places: 2 })
    const ids = Array.from({ length: 4 }, () => app.rail())
    app.told.ci = () => ({ state: 'pending' })
    app.engine.answers = turn => turn.spec === ids[0] ? { kind: 'works', minutes: 10, delivers: true } : { kind: 'works', minutes: 12 }
    await app.goesBy({ minutes: 15 })
    expect(ids.map(id => app.record(id).state)).toEqual(['delivered', 'building', 'building', 'building'])
    app.engine.refuses = 'open'
    await app.goesBy({ hours: 2 })
    expect(asked()).toEqual([['engine', expect.not.toSatisfy((id: number) => id === ids[0])]])
  })

  it.each(['stopped', 'thrown away'] as const)('because the person has %s it: another one asks', async what => {
    app = await unattended({ places: 2 })
    const ids = Array.from({ length: 3 }, () => app.rail())
    app.engine.answers = () => SIGNED_OUT
    await app.goesBy({ hours: 1 })
    const [[, asking] = []] = asked()
    if (what === 'stopped') stopByPerson(PERSON, env(), 'shop', asking!, () => {}); else softDeleteTicket(PERSON, env().ticketStorePath, asking!)
    await app.goesBy({ hours: 1 })
    const [first, ...rest] = asked().filter(([kind]) => kind === 'engine')
    expect([first?.[0], rest]).toEqual(['engine', []])
    expect(ids.filter(id => id !== asking)).toContain(first![1])
  })
})

describe('a delivered Spec that has something to put right', () => {
  it.each([1, 5])('asks too, when the session expired and its checks fail (%i Specs, one place)', { timeout: 60_000 }, async howMany => {
    app = await unattended({ at: '2026-12-25T00:00:00.000Z', places: 1, everyMs: 60_000 })
    Array.from({ length: howMany }, () => app.rail())
    app.told.ci = () => Date.now() < Date.parse('2026-12-25T00:40:00.000Z') ? { state: 'pending' } : { state: 'failing', detail: 'build: exit 1' }
    app.engine.answers = () => Date.now() < Date.parse('2026-12-25T00:15:00.000Z') ? { kind: 'works', minutes: 20, delivers: true } : SIGNED_OUT
    await app.goesBy({ hours: 4 })
    expect(asked()).toHaveLength(1)
  })
})
