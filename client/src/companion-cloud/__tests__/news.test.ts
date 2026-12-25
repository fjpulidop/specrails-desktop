import { afterEach, describe, expect, it, vi } from 'vitest'
import { documentName, type Json, type JsonObject } from '../../../../server/modules/cloud-profiles/domain/contract'
import type { News } from '../news'
import { createAccount } from './account'
import { at, ATLAS, atlas, BRISA, brisa, LAPTOP, LOGIN_MISSION, NOW, PLAN_MISSION, STUDIO } from './documents'
import { closeAll, letIn, openPhone, readingPhone, type Phone } from './phone'

const HOUR = 60 * 60_000, DAY = 24 * HOUR
afterEach(() => { closeAll(); vi.restoreAllMocks() })

const name = (local: string, project = ATLAS): string => documentName(project, local as never)
const spec = (id: number): JsonObject & { card: JsonObject; record: JsonObject } => atlas()[name(`spec/${id}`)] as never
/** Built alone and delivered: its rail was started at one moment, and ended in this way at another. */
const ended = (id: number, code: string, minutes: number, { started = minutes - 30, checks }: { started?: number; checks?: string } = {}): Json => ({
  ...spec(5), card: { ...spec(5).card, id, title: `Page ${id}` }, record: { ...spec(5).record, id, title: `Page ${id}`, mode: 'alone' },
  rail: { started: true, finished: true, told: {}, harnessFailures: 0, log: [{ at: at(started), code: 'started' }, { at: at(minutes), code, ...(checks ? { checks } : {}) }] },
})
const stopped = (id: number, minutes: number, rule = 'machine'): Json => ({ ...spec(4), card: { ...spec(4).card, id, title: `Page ${id}` }, record: { ...spec(4).record, id, title: `Page ${id}`, stop: { rule, reason: 'x', at: at(minutes) } } })
/** One that nobody has to know anything of. */
const quiet = (id: number): Json => ({ ...spec(6), card: { ...spec(6).card, id }, record: { ...spec(6).record, id } })
const said = (id: string, role: 'user' | 'assistant', content: string, minutes: number, more: JsonObject = {}): JsonObject => ({ id, role, content, at: at(minutes).replace('T', ' ').replace('Z', ''), ...more })
const mission = (id: string, change: JsonObject): Json => ({ ...atlas()[name(`mission/${id}`)] as JsonObject, ...change })
const card = (id: string): JsonObject => ({ card: id, seen: `seen ${id}`, options: ['Yes', 'No'] })
/** Without what waits in it from the beginning. */
const calm = (more: Record<string, Json> = {}): Record<string, Json> => ({ ...atlas(), [name('spec/3')]: quiet(3), [name('spec/4')]: quiet(4), ...more })

async function world(documents: Record<string, Json> = calm(), options: Parameters<typeof readingPhone>[1] = {}) {
  const clock = { now: NOW }, now = (): number => clock.now, all = await readingPhone(documents, { now, ...options }), { account, phone, profile } = all
  const news = (one: Phone = phone): News[] => one.state().news!
  return {
    ...all, clock, news, me: account.phone().id,
    /** What each one is, of what, and whether it was seen. */
    told: (one?: Phone): string[] => news(one).map(({ kind, id, seen }) => `${kind} ${id}${seen ? ' seen' : ''}`),
    async write(local: string, content: Json, by = STUDIO): Promise<void> { await account.write(profile, name(local), content, by); await phone.door.refresh() },
    async after(ms: number): Promise<void> { clock.now += ms; account.time(clock.now); await phone.door.refresh() },
    async tab(): Promise<Phone> { const other = await openPhone(account, { db: phone.db, now }); await other.door.refresh(); return other },
    seen: (keys: string[], one: Phone = phone): Promise<void> => one.door.seen(JSON.stringify(keys)),
  }
}

describe('what is new', () => {
  it('is what waits for the person and what happened, the newest first, each with what the app opens it by', async () => {
    const delivery = { [LAPTOP]: { workedMs: 1000, spentUsd: null, turns: 1, asks: { delivery: { waits: 'word', seen: 'd1' } } } }
    const { news } = await world({
      ...atlas(), [name('spec/3')]: { ...spec(3), progress: delivery }, [name('spec/5')]: ended(5, 'finished', -20),
      [name(`mission/${LOGIN_MISSION}`)]: mission(LOGIN_MISSION, { asks: [card('c1')], messages: [said('q', 'user', 'A page', -12), said('a', 'assistant', 'Which one?', -10)] }),
    })
    const atlasIs = { project: ATLAS, projectName: 'Atlas' }
    expect(news()).toEqual([
      { ...atlasIs, key: `mission/${ATLAS}/${LOGIN_MISSION} card:c1:seen c1`, kind: 'waits_card', at: at(-10), place: 'mission', id: LOGIN_MISSION, title: 'Login page', seen: false },
      { ...atlasIs, key: `spec/${ATLAS}/5 ready:${at(-50)}`, kind: 'ready', at: at(-20), place: 'spec', id: '5', title: 'Page 5', seen: true },
      { ...atlasIs, key: `spec/${ATLAS}/3 amendment:A1`, kind: 'waits_change', at: at(-500), place: 'spec', id: '3', title: 'Session list', seen: false },
      { ...atlasIs, key: `spec/${ATLAS}/3 delivery:word:d1`, kind: 'waits_delivery', at: at(-500), place: 'spec', id: '3', title: 'Session list', seen: false },
      { ...atlasIs, key: `spec/${ATLAS}/4 stopped:noProgress:${at(-700)}`, kind: 'stopped', at: at(-700), place: 'spec', id: '4', title: 'Export to CSV', seen: false },
    ])
  })

  it('says each thing with the words of the notices, and a chain in the place of its Specs', async () => {
    const chain = { ...atlas()[name('chain/K1')] as JsonObject, state: 'done', doneAt: at(-5) }
    const { told } = await world(calm({
      [name('spec/2')]: stopped(2, -3, 'personOnly'), [name('spec/6')]: ended(6, 'finished', -8), [name('spec/7')]: ended(7, 'finished', -7), [name('chain/K1')]: chain,
      [name('spec/1')]: ended(1, 'ended-budget', -2, { checks: 'failing' }), [name('spec/5')]: ended(5, 'ended-failure', -1),
    }))
    expect(told()).toEqual(['ended_limit 5 seen', 'ended 1 seen', 'waits_you 2', 'ready_chain K1 seen'])
  })

  it('has what happened for a day, and what waits for as long as it does', async () => {
    const { told, after, write } = await world(calm({ [name('spec/4')]: stopped(4, -3 * 24 * 60), [name('spec/5')]: ended(5, 'finished', -60) }))
    expect(told()).toEqual(['ready 5 seen', 'stopped 4'])
    await after(22 * HOUR)
    expect(told()).toEqual(['ready 5 seen', 'stopped 4'])
    await after(HOUR + 1)
    expect(told()).toEqual(['stopped 4'])
    await write('spec/4', quiet(4))
    expect(told()).toEqual([])
  })

  it('does not go by a moment that is not one, or that is far from now', async () => {
    const { told, news } = await world(calm({ [name('spec/4')]: { ...stopped(4, 0) as JsonObject, record: { ...(stopped(4, 0) as JsonObject).record as JsonObject, stop: { rule: 'machine', reason: 'x', at: 'yesterday' } } }, [name('spec/5')]: ended(5, 'finished', 3 * 24 * 60), [name('spec/10')]: ended(10, 'finished', 5) }))
    // Whatever waits is said, also when nobody knows since when. The clock of a computer may be some minutes ahead.
    expect([told(), news()[0]!.at]).toEqual([['stopped 4', 'ready 10 seen'], null])
  })

  it('is thirty things at most, and what only happened is left out before what waits', async () => {
    const many = Object.fromEntries(Array.from({ length: 40 }, (_, at) => [name(`spec/${20 + at}`), ended(20 + at, 'finished', -10 - at)]))
    const { told } = await world(calm({ ...many, [name('spec/3')]: stopped(3, -5000), [name('spec/4')]: stopped(4, -6000) }))
    expect(told()).toEqual([...Array.from({ length: 28 }, (_, at) => `ready ${20 + at} seen`), 'stopped 3', 'stopped 4'])
  })

  it('leaves out what was seen before what was not, however many are waiting', async () => {
    const waits = (many: number): string[] => Array.from({ length: many }, (_, at) => `stopped ${20 + at} seen`)
    const { told, news, seen, write } = await world(calm(Object.fromEntries(Array.from({ length: 31 }, (_, at) => [name(`spec/${20 + at}`), stopped(20 + at, -100 - at)]))))
    await seen(news().map(({ key }) => key))
    await write('spec/5', ended(5, 'finished', -1))
    // There was no room for the oldest until then.
    expect(told()).toEqual(['ready 5', ...waits(28), 'stopped 50'])
    await seen(news().map(({ key }) => key)); await write('spec/8', ended(8, 'finished', -50))
    expect(told()).toEqual(['ready 5 seen', 'ready 8', ...waits(28)])
  })

  it('has the answers of an agent to what was written here, and not to what was written in another phone or on a computer', async () => {
    const { told, write, me } = await world(), answered = (byOrder?: string, ...more: JsonObject[]): Json => mission(PLAN_MISSION, { messages: [said('q', 'user', 'And the names?', -4, byOrder ? { byOrder } : {}), said('a', 'assistant', 'Done', -3, { turn: 't1' }), ...more] })
    await write(`mission/${PLAN_MISSION}`, answered('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'))
    expect(told()).toEqual([])
    await write(`mission/${PLAN_MISSION}`, answered())
    expect(told()).toEqual([])
    // Its turn was stopped there: what it had said is not its answer.
    await write(`mission/${PLAN_MISSION}`, answered(me, said('e', 'assistant', '{"kind":"turn-end","v":1,"status":"stopped","code":"stopped"}', -2, { role: 'system', turn: 't1' })))
    expect(told()).toEqual([])
    await write(`mission/${PLAN_MISSION}`, answered(me))
    expect(told()).toEqual([`answers ${PLAN_MISSION}`])
  })

  it('says nothing of a delivery that nobody can answer any more, nor of what is in the trash', async () => {
    const asks = { workedMs: 1, spentUsd: null, turns: 1, asks: { delivery: { waits: 'word', seen: 'd1' } } }, { told, write } = await world(calm({ [name('spec/3')]: { ...quiet(3) as JsonObject, record: { ...spec(3).record, amendments: [] }, progress: { [LAPTOP]: asks } } }))
    expect(told()).toEqual(['waits_delivery 3'])
    // What that computer said last stays in the document after it.
    await write('spec/3', { ...quiet(3) as JsonObject, record: { ...spec(3).record, state: 'closed', amendments: [] }, progress: { [LAPTOP]: asks } })
    expect(told()).toEqual([])
    await write('spec/4', { ...stopped(4, -1) as JsonObject, trashedAt: at(0) })
    expect(told()).toEqual([])
  })

  it('is not there while nobody is in, nor until something has been read, and needs no notices', async () => {
    const account = await createAccount(), phone = await openPhone(account)
    await account.profile('Work', atlas())
    expect(phone.state()).not.toHaveProperty('news')
    await phone.door.finishSignIn(account.signedIn(await phone.door.beginSignIn()))
    await phone.door.refresh()
    expect([phone.state().session, 'news' in phone.state()]).toEqual(['waiting', false])
    await letInNow(account, phone)
    expect(phone.state()).not.toHaveProperty('notices')
    expect(phone.state().news!.map(({ kind }) => kind)).toEqual(['waits_change', 'stopped'])
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    account.down()
    const other = await openPhone(account, { db: phone.db })
    await other.door.refresh()
    expect([other.state().session, other.state().reading, 'news' in other.state()]).toEqual(['in', 'nothing', false])
    await phone.door.signOut()
    expect(phone.state()).not.toHaveProperty('news')
  })
  async function letInNow(account: Awaited<ReturnType<typeof createAccount>>, phone: Phone): Promise<void> { await account.letIn(); await phone.door.confirm(STUDIO, await account.entering()); await phone.door.refresh() }

  it('is what there was while the server does not answer', async () => {
    const { told, account, phone, news } = await world(), warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await account.write(account.profiles.values().next().value!, name('spec/5'), ended(5, 'finished', -1))
    account.down()
    await phone.door.refresh()
    expect([phone.state().offline, told(), news().length]).toEqual([true, [], 0])
    account.down(false)
    await phone.door.refresh()
    expect([told(), warned.mock.calls.length]).toEqual([['ready 5'], 1])
  })

  it('is said also of a profile that is read while another one cannot be', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { account, phone, told, write } = await world(), other = await account.profile('Home', brisa(), { id: '88888888-0000-4000-8000-000000000000' })
    await account.give(other)
    account.lie((path, answer) => path.startsWith(`/profiles/${other.id}/`) ? { not: 'a page' } : answer)
    await write('spec/5', ended(5, 'finished', -1))
    expect([phone.state().offline, told()]).toEqual([true, ['ready 5']])
  })
})

describe('what the person has seen', () => {
  it('is, the first time that this phone reads, everything that had happened, and not what waits', async () => {
    const { told, write } = await world(calm({ [name('spec/4')]: stopped(4, -5), [name('spec/5')]: ended(5, 'finished', -60) }))
    expect(told()).toEqual(['stopped 4', 'ready 5 seen'])
    await write('spec/10', ended(10, 'finished', -1))
    expect(told()).toEqual(['ready 10', 'stopped 4', 'ready 5 seen'])
  })

  it('is also what had happened in a profile that opens later, the first time that it does', async () => {
    const { told, account, phone, clock } = await world(), done = (id: number, minutes: number): Json => ({ ...ended(id, 'finished', minutes) as JsonObject, mission: LOGIN_MISSION })
    const other = await account.profile('Home', { ...brisa(), [name('spec/2', BRISA)]: done(2, -30) }, { id: '88888888-0000-4000-8000-000000000000' })
    await phone.door.refresh()
    expect(told()).toEqual([])
    await account.give(other); await phone.door.refresh()
    expect(told()).toEqual(['ready 2 seen'])
    // Its key changes, and it cannot be read until a computer has sealed it all again.
    const sealAgain = await account.newKey(other)
    await phone.door.refresh()
    expect(told()).toEqual([])
    await account.write(other, name('spec/3', BRISA), done(3, -1))
    await sealAgain(); await account.give(other)
    clock.now += 60_000; await phone.door.refresh()
    expect(told()).toEqual(['ready 3', 'ready 2 seen'])
  })

  it('is what the app says, at once, and also in another tab and when the page is opened again', async () => {
    const { told, news, seen, phone, tab } = await world(calm({ [name('spec/3')]: stopped(3, -2), [name('spec/4')]: stopped(4, -5) })), other = await tab(), states = phone.states.length
    await seen([news()[0]!.key])
    expect([told(), phone.states.length]).toEqual([['stopped 3 seen', 'stopped 4'], states + 1])
    await other.door.refresh()
    expect(told(other)).toEqual(['stopped 3 seen', 'stopped 4'])
    await seen(news(other).map(({ key }) => key), other)
    phone.door.close(); other.door.close()
    expect(told(await tab())).toEqual(['stopped 3 seen', 'stopped 4 seen'])
  })

  it('is of whoever is in: it goes away with them', async () => {
    const { news, seen, account, phone } = await world(calm({ [name('spec/4')]: stopped(4, -5) }))
    await seen([news()[0]!.key])
    await phone.door.signOut()
    expect(phone.db.rows('own')).toEqual([])
    await letIn(account, phone)
    expect(news()).toMatchObject([{ kind: 'stopped', seen: false }])
  })

  it('is each thing and not what it is about: another failure of the same Spec is another one', async () => {
    const { told, news, seen, write } = await world(calm({ [name('spec/4')]: stopped(4, -5) })), key = news()[0]!.key
    await seen([key])
    await write('spec/4', { ...stopped(4, -5) as JsonObject, texts: { notes: 'something else of it changes' } })
    expect([told(), news()[0]!.key]).toEqual([['stopped 4 seen'], key])
    await write('spec/4', stopped(4, -1))
    expect(told()).toEqual(['stopped 4'])
  })

  it('is the same card when it comes back after a turn of its agent, and is forgotten a week after it is gone', async () => {
    const local = `mission/${LOGIN_MISSION}`, asking = mission(LOGIN_MISSION, { asks: [card('c1')] }), working = mission(LOGIN_MISSION, { workingSince: at(0) })
    const { told, news, seen, write, after, phone } = await world(calm({ [name(local)]: asking })), kept = (): number => Object.keys((phone.db.rows('own') as Array<{ seen?: Record<string, number>; profiles?: string[] }>).find(row => row.profiles)!.seen!).length
    await seen([news()[0]!.key])
    await write(local, working)
    expect([told(), kept()]).toEqual([[], 1])
    await after(2 * DAY); await write(local, asking)
    expect([told(), kept()]).toEqual([[`waits_card ${LOGIN_MISSION} seen`], 1])
    await write(local, working)
    await after(6 * DAY); await after(DAY + 1)
    expect(kept()).toBe(0)
    await write(local, asking)
    expect(told()).toEqual([`waits_card ${LOGIN_MISSION}`])
  })

  it('is nothing that is not in the list, whatever the app sends, and it never fails', async () => {
    const { told, phone, seen } = await world(calm({ [name('spec/4')]: stopped(4, -5) })), states = phone.states.length, before = JSON.stringify(phone.db.rows('own'))
    for (const wrong of ['', 'x', 'null', '{}', '"a"', '[1]', '[null]', '["not there"]', '[]']) expect(await phone.door.seen(wrong)).toBeUndefined()
    expect([told(), phone.states.length, JSON.stringify(phone.db.rows('own'))]).toEqual([['stopped 4'], states, before])
    await phone.door.signOut()
    expect(await seen(['x'])).toBeUndefined()
  })

  it('goes on being so while the page is open where the browser keeps nothing', async () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined), { told, news, seen, write, phone } = await world(calm({ [name('spec/4')]: stopped(4, -5), [name('spec/5')]: ended(5, 'finished', -60) }))
    phone.db.noMoreRoom('own')
    await seen([news()[0]!.key])
    await write('spec/10', ended(10, 'finished', -1)); await phone.door.refresh()
    expect(told()).toEqual(['ready 10', 'stopped 4 seen', 'ready 5 seen'])
    expect(warned).toHaveBeenCalled()
  })

  it('is kept without a word that can be read', async () => {
    const { news, seen, phone } = await world(calm({ [name('spec/4')]: stopped(4, -5) }))
    await seen(news().map(({ key }) => key))
    const kept = JSON.stringify((phone.db.rows('own') as object[]).filter(row => 'profiles' in row))
    expect(kept).toContain(`spec/${ATLAS}/4`)
    for (const word of ['Page', 'Atlas', 'Work']) expect(kept).not.toContain(word)
  })
})
