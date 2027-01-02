import { afterEach, describe, expect, it, vi } from 'vitest'
import { documentName, type Json, type MissionDocument, type SpecDocument } from '../../../../server/modules/cloud-profiles/domain/contract'
import { createKeyPair } from '../../../../server/modules/cloud-profiles/domain/encryption'
import type { OrderReply } from '../../../../server/modules/cloud-profiles/domain/orders'
import { missionAsk, specAsks } from '../../../../server/modules/cloud-profiles/runtime/order-asks'
import type { SpecRecord } from '../../../../server/modules/specs/domain/spec-record'
import type { Can, Place } from '../about'
import type { KeptOrder } from '../keep'
import type { OrderShown } from '../orders'
import { createAccount, PROFILE_ID, type Account, type Mail } from './account'
import { ATLAS, atlas, LAPTOP, LOGIN_MISSION, NOW, STUDIO } from './documents'
import type { createIndexedDb } from './indexed-db'
import { closeAll, later, letIn, openPhone, type Phone } from './phone'

const HOUR = 3_600_000, named = (local: string): string => documentName(ATLAS, local as never)
const reply = (state: OrderReply['state'], more: Partial<OrderReply> = {}): OrderReply => ({ v: 1, state, ...more })
const SPEC = 'spec/4', MISSION = `mission/${LOGIN_MISSION}`
afterEach(() => { closeAll(); vi.restoreAllMocks() })

/** With a change of its criteria that waits, a delivery over a finding, and a card of a mission: all of it in Studio. */
function documents(): Record<string, Json> {
  const all = structuredClone(atlas()), spec = (id: number): SpecDocument => all[named(`spec/${id}`)] as unknown as SpecDocument, mission = all[named(MISSION)] as unknown as MissionDocument
  const amended = spec(3).record as unknown as SpecRecord, judged = spec(2).record as unknown as SpecRecord
  judged.findings = [{ ...(spec(4).record as unknown as SpecRecord).findings[0]!, id: 'R1' }]
  spec(3).progress = { [STUDIO]: { workedMs: 1, spentUsd: null, turns: 1, asks: specAsks(amended, null) } }
  spec(2).progress = { [STUDIO]: { workedMs: 1, spentUsd: null, turns: 1, asks: specAsks(judged, { waits: 'findings', findings: ['R1'], content: 'c' }) } }
  Object.assign(mission, { home: STUDIO, asks: [missionAsk('m2:options:0', ['Yes', 'No'], true)], workingSince: new Date(NOW).toISOString() })
  return all
}
interface Asking { account: Account; phone: Phone & { db: ReturnType<typeof createIndexedDb> }; clock: { now: number }; me: string; write: (name: string, content: Json) => Promise<void> }
async function asking({ page, all = documents() }: { page?: number; all?: Record<string, Json> } = {}): Promise<Asking> {
  const account = await createAccount(page ? { page } : {}), profile = await account.profile('Work', all), clock = { now: NOW }, phone = await openPhone(account, { now: () => clock.now })
  await letIn(account, phone)
  const me = account.phone().id
  await account.write(profile, `computer/${STUDIO}`, { app: '4.2.0', accepts: [me], projects: [ATLAS] })
  for (const local of ['spec/2', 'spec/3', 'spec/4', 'chain/K1']) await account.turn(profile, named(local), STUDIO)
  await phone.door.refresh()
  phone.frames.length = 0; account.requests.length = 0
  return { account, phone, clock, me, write: (name, content) => account.write(profile, name, content) }
}
interface Shown { can: Can[]; places?: Place[]; at: Place | null; orders: OrderShown[] }
const aboutOf = async (phone: Phone, item: string): Promise<Shown> => (await phone.ask('GET', `/v1/orders/about?project=${ATLAS}&item=${encodeURIComponent(item)}`)).json as Shown
/** What the app sends when the person says yes to what it was offered. */
async function offer(phone: Phone, item: string, kind: string, says: object = {}): Promise<Record<string, unknown>> {
  const can = (await aboutOf(phone, item)).can.find(one => one.kind === kind) as Record<string, unknown> | undefined
  if (!can) throw new Error(`${kind} is not offered`)
  const { seen, from, change, card } = can
  return { to: STUDIO, project: ATLAS, item, kind, ...(kind === 'mission.stop' ? {} : { seen }), ...(from ? { from } : {}), ...(change ? { change: (change as { id: string }).id } : {}), ...(card ? { card } : {}), ...says }
}
const post = async (phone: Phone, body: unknown): Promise<{ status: number; json: { order: OrderShown; error?: string } }> => await phone.ask('POST', '/v1/orders', body) as never
async function ordered(phone: Phone, item = SPEC, kind = 'spec.discard', says: object = {}): Promise<OrderShown> {
  const { status, json } = await post(phone, await offer(phone, item, kind, says))
  if (status !== 200) throw new Error(`it was refused: ${JSON.stringify(json)}`)
  return json.order
}
const orderOf = async (phone: Phone, id: string): Promise<OrderShown> => ((await phone.ask('GET', `/v1/orders/${id}`)).json as { order: OrderShown }).order
const moves = (phone: Phone): string[] => phone.frames.filter(({ type }) => type === 'cloud.order').map(({ order }) => (order as OrderShown).state)
const rowsOf = (phone: Asking['phone']): KeptOrder[] => phone.db.rows('orders') as KeptOrder[]
const sentBy = (account: Account): Mail[] => account.requests.filter(({ method, path }) => method === 'POST' && path === '/orders').map(({ body }) => body as Mail)

describe('asking', () => {
  it('goes sealed to that computer alone, and is followed until it says how it ended', async () => {
    const { account, phone, me } = await asking(), order = await ordered(phone), [mail] = account.mail.values()
    expect(order).toEqual({ id: mail!.id, to: { id: STUDIO, name: 'Studio' }, kind: 'spec.discard', project: ATLAS, item: SPEC, title: 'Export to CSV', at: new Date(NOW).toISOString(), expiresAt: new Date(NOW + HOUR).toISOString(), state: 'waiting' })
    expect(mail).toMatchObject({ from: me, to: STUDIO, urgent: false, expiresInMs: HOUR })
    expect(await account.opened(order.id)).toEqual({ v: 1, seq: NOW, at: NOW, expiresAt: NOW + HOUR, profile: PROFILE_ID, project: ATLAS, kind: 'spec.discard', item: SPEC, seen: expect.any(String) })
    expect(await account.opened(order.id, LAPTOP)).toBeNull()

    await account.answer(order.id, reply('running'))
    await phone.door.refresh()
    await account.answer(order.id, reply('done'))
    await phone.door.refresh()
    await phone.door.refresh()
    expect(moves(phone)).toEqual(['waiting', 'running', 'done'])
    expect(phone.frames.at(-1)).toEqual({ type: 'cloud.order', order: { ...order, state: 'done' } })
    expect((await phone.ask('GET', '/v1/orders')).json).toEqual({ orders: [{ ...order, state: 'done' }] })
    // Once there is nothing to wait for, nobody asks about it.
    account.requests.length = 0
    await phone.door.refresh()
    expect(account.requests.map(({ path }) => path)).toEqual(['/profiles'])
  })

  it.each([
    ['spec/3', 'spec.stop', {}, {}], ['spec/3', 'spec.answer', { accept: false }, { change: 'A1', accept: false }], ['spec/2', 'spec.deliver', { acceptFindings: ['R1'] }, { acceptFindings: ['R1'] }],
    [SPEC, 'spec.start', { engine: { provider: 'claude', model: 'opus', other: 'x' } }, { engine: { provider: 'claude', model: 'opus' } }], ['chain/K1', 'chain.hold', {}, {}],
    [MISSION, 'mission.send', { text: 'Go on' }, { text: 'Go on' }], [MISSION, 'mission.card', { answer: 1 }, { card: 'm2:options:0', answer: 1 }], [MISSION, 'mission.card', { answer: 'dismiss' }, { card: 'm2:options:0', answer: 'dismiss' }], [MISSION, 'mission.stop', {}, {}],
  ] as const)('of %s: %s carries what its kind says, and nothing else of what the page was given', async (item, kind, says, carries) => {
    const { account, phone } = await asking(), body = await offer(phone, item, kind, says)
    // A phone never says which commands may run, nor how anything is done.
    const { status, json: { order } } = await post(phone, { ...body, commands: ['a'.repeat(64)], route: '/api/x', seq: 1, at: 1 })
    expect(status).toBe(200)
    const opened = await account.opened(order.id)
    expect(opened).toEqual({ v: 1, seq: NOW, at: NOW, expiresAt: NOW + (kind.endsWith('.stop') ? HOUR / 6 : HOUR), profile: PROFILE_ID, project: ATLAS, kind, item, ...(body.seen ? { seen: body.seen } : {}), ...carries })
    expect(account.mail.get(order.id)!.urgent).toBe(kind.endsWith('.stop'))
  })

  it('says from which computer it takes what begins, and only looks when it asks what one has', async () => {
    const all = documents(), { account, phone, me, write } = await asking({ all })
    await phone.door.confirm(LAPTOP, await account.between(LAPTOP))
    await write(`computer/${LAPTOP}`, { app: '4.2.0', accepts: [me], projects: [ATLAS] })
    await phone.door.refresh()
    const check = await post(phone, { to: LAPTOP, project: ATLAS, item: SPEC, kind: 'check' }), start = await post(phone, await offer(phone, SPEC, 'spec.start', { to: LAPTOP }))
    expect(await account.opened(check.json.order.id)).toMatchObject({ kind: 'check', item: SPEC })
    expect(await account.opened(start.json.order.id)).toMatchObject({ kind: 'spec.start', from: STUDIO })
    const has = { app: '4.2.0', item: 'free' as const, missing: { tools: [], variables: ['TOKEN'], repositories: [] }, agents: [], places: { total: 2, taken: 1 } }
    await account.answer(check.json.order.id, reply('done', { check: has }))
    await phone.door.refresh()
    expect(await orderOf(phone, check.json.order.id)).toMatchObject({ state: 'done', check: has })
    // Whoever asked has the answer on the screen when it comes, without looking for it.
    expect(phone.frames.filter(({ type, order }) => type === 'cloud.order' && (order as OrderShown).id === check.json.order.id).at(-1)).toMatchObject({ order: { kind: 'check', state: 'done', check: has } })
  })

  it('says what comes with it', async () => {
    const { account, phone } = await asking(), { id } = await ordered(phone, SPEC, 'spec.start'), comes = [{ spec: 5, title: 'Other', chain: { id: 'K2', name: 'More' } }]
    await account.answer(id, reply('refused', { code: 'more_comes', comes, detail: 'It goes with K2' }))
    await phone.door.refresh()
    expect(await orderOf(phone, id)).toMatchObject({ state: 'refused', code: 'more_comes', comes, detail: 'It goes with K2' })
  })
})

describe('what is not asked', () => {
  const nothingLeft = ({ account, phone }: Asking): void => { expect([sentBy(account), rowsOf(phone)]).toEqual([[], []]) }
  it('is what is not as the person saw it', async () => {
    const world = await asking(), { phone, write } = world, start = await offer(phone, SPEC, 'spec.start'), discard = await offer(phone, SPEC, 'spec.discard'), changed = { status: 409, json: { error: 'changed' } }
    for (const wrong of [{ seen: 'A'.repeat(43) }, { seen: undefined }, { from: undefined }, { from: LAPTOP }]) expect(await post(phone, { ...start, ...wrong })).toEqual(changed)
    expect(await post(phone, { ...discard, kind: 'spec.stop' })).toEqual(changed)
    expect(await post(phone, { ...await offer(phone, 'spec/3', 'spec.answer', { accept: true }), change: 'A2' })).toEqual(changed)
    const rules = { budget: { minutes: 5, spendUsd: 1 } }
    await write(named('rules'), rules)
    await phone.door.refresh()
    // The person saw it with other limits.
    expect(await post(phone, start)).toEqual(changed)
    nothingLeft(world)
    expect((await post(phone, await offer(phone, SPEC, 'spec.start'))).status).toBe(200)
  })
  it('is what its computer would not do', async () => {
    const world = await asking(), { account, phone, write, me } = world, body = await offer(phone, SPEC, 'spec.start')
    expect(await post(phone, { ...body, to: LAPTOP })).toEqual({ status: 409, json: { error: 'not_compared' } })
    expect(await post(phone, { ...body, to: me })).toEqual({ status: 409, json: { error: 'not_compared' } })
    // The letters are the same: now it is only that it has never said that it takes orders.
    await phone.door.confirm(LAPTOP, await account.between(LAPTOP))
    expect(await post(phone, { ...body, to: LAPTOP })).toEqual({ status: 409, json: { error: 'not_accepted' } })
    for (const [says, error] of [[{ accepts: [LAPTOP], projects: [ATLAS] }, 'not_accepted'], [{ accepts: [me], projects: [] }, 'project_closed']] as const) {
      await write(`computer/${STUDIO}`, { app: '4.2.0', ...says } as unknown as Json)
      await phone.door.refresh()
      expect(await post(phone, body)).toEqual({ status: 409, json: { error } })
    }
    nothingLeft(world)
  })
  it('is of another computer than the one that has it, nor one of a chain away from its chain', async () => {
    const all = documents()
    Object.assign(all[named('chain/K1')] as object, { state: 'held' })
    const world = await asking({ all }), { account, phone, me, write } = world, profile = account.profiles.get(PROFILE_ID)!
    for (const spec of [6, 7]) await account.turn(profile, named(`spec/${spec}`), STUDIO)
    await phone.door.confirm(LAPTOP, await account.between(LAPTOP))
    await write(`computer/${LAPTOP}`, { app: '4.2.0', accepts: [me], projects: [ATLAS] })
    await phone.door.refresh()
    for (const body of [await offer(phone, SPEC, 'spec.discard'), await offer(phone, 'spec/6', 'spec.start')]) expect(await post(phone, { ...body, to: LAPTOP })).toEqual({ status: 409, json: { error: 'changed' } })
    nothingLeft(world)
  })
  it('is what nobody offered, or is not there', async () => {
    const world = await asking(), { phone } = world, card = await offer(phone, MISSION, 'mission.card'), send = await offer(phone, MISSION, 'mission.send'), deliver = await offer(phone, 'spec/2', 'spec.deliver'), answer = await offer(phone, 'spec/3', 'spec.answer')
    const wrong = [null, [], {}, { ...card, answer: 2 }, { ...card, answer: -1 }, card, { ...send, text: '  ' }, { ...send, text: 'x'.repeat(20_001) }, send, { ...deliver, acceptFindings: [] }, { ...deliver, acceptFindings: ['R1', 'R2'] }, answer, { ...answer, kind: 'spec.run' }, { ...answer, item: 'chain/K1' }, { ...answer, item: 'spec/3/../4' }, { to: STUDIO, project: ATLAS, item: MISSION, kind: 'check' }]
    for (const body of wrong) expect(await post(phone, body), JSON.stringify(body)?.slice(0, 200)).toMatchObject({ status: 400, json: { error: 'bad_order' } })
    for (const more of [{ item: 'spec/99' }, { item: 'spec/8' }, { project: LAPTOP }]) expect(await post(phone, { ...answer, accept: true, ...more })).toEqual({ status: 404, json: { error: 'not_there' } })
    expect((await phone.ask('GET', `/v1/orders/about?project=${ATLAS}&item=spec/99`))).toEqual({ status: 404, json: { error: 'not_there' } })
    expect((await phone.ask('GET', '/v1/orders/about?item=x'))).toEqual({ status: 400, json: { error: 'bad_order' } })
    expect(await phone.ask('GET', `/v1/orders/${LAPTOP}`)).toEqual({ status: 404, json: { error: 'not_there' } })
    expect(await phone.ask('POST', `/v1/orders/${LAPTOP}/cancel`)).toEqual({ status: 404, json: { error: 'not_there' } })
    nothingLeft(world)
  })
  it('is a delivery over fewer findings than the person was shown, also when one is said twice', async () => {
    const all = documents(), document = all[named('spec/2')] as unknown as SpecDocument, record = document.record as unknown as SpecRecord
    record.findings = [record.findings[0]!, { ...record.findings[0]!, id: 'R2' }]
    document.progress = { [STUDIO]: { workedMs: 1, spentUsd: null, turns: 1, asks: specAsks(record, { waits: 'findings', findings: ['R1', 'R2'], content: 'c' }) } }
    const world = await asking({ all }), { phone } = world, deliver = await offer(phone, 'spec/2', 'spec.deliver')
    for (const acceptFindings of [['R1'], ['R1', 'R1'], ['R1', 'R2', 'R3']]) expect(await post(phone, { ...deliver, acceptFindings })).toMatchObject({ status: 400, json: { error: 'bad_order' } })
    nothingLeft(world)
    expect((await post(phone, { ...deliver, acceptFindings: ['R2', 'R1'] })).status).toBe(200)
  })
  it('is the same thing twice: of two taps, one leaves', async () => {
    const { account, phone } = await asking(), body = await offer(phone, SPEC, 'spec.discard')
    const both = await Promise.all([post(phone, body), post(phone, body)])
    expect(both.map(({ status }) => status).sort()).toEqual([200, 409])
    expect(sentBy(account)).toHaveLength(1)
    expect((await aboutOf(phone, SPEC)).can).toEqual([])
    // Done, and what it changed has not come back yet.
    await account.answer([...account.mail.keys()][0]!, reply('done'))
    await phone.door.refresh()
    expect(await post(phone, body)).toEqual({ status: 409, json: { error: 'changed' } })
    expect(sentBy(account)).toHaveLength(1)
  })
  it('is anything while there is no network, and nothing is kept to be asked later', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const world = await asking(), { account, phone } = world, body = await offer(phone, SPEC, 'spec.discard')
    account.down()
    await phone.door.refresh()
    expect(await post(phone, body)).toEqual({ status: 503, json: { error: 'offline' } })
    account.down(false)
    await phone.door.refresh()
    nothingLeft(world)
    expect((await post(phone, body)).status).toBe(200)
  })
  it('is what the server says no to: it is told at once and not kept', async () => {
    const world = await asking(), { account, phone } = world, body = await offer(phone, MISSION, 'mission.send', { text: 'Hello' })
    for (let n = 0; n < 10; n++) expect((await post(phone, body)).status).toBe(200)
    expect(await post(phone, body)).toEqual({ status: 429, json: { error: 'too_many_orders' } })
    expect(rowsOf(phone)).toHaveLength(10)
    // One that left the account a moment ago.
    account.computers.get(STUDIO)!.state = 'revoked'; account.requests.length = 0
    expect(await post(phone, await offer(phone, SPEC, 'spec.discard'))).toEqual({ status: 409, json: { error: 'changed' } })
    await vi.waitFor(() => expect(account.requests.map(({ path }) => path)).toContain('/devices'))
    expect(rowsOf(phone)).toHaveLength(10)
  })
  it('is anything when the server asks to be left alone: it is told at once, and not kept to be asked later', async () => {
    const world = await asking(), { account, phone, clock } = world, body = await offer(phone, SPEC, 'spec.discard')
    account.slow(60_000)
    for (let n = 0; n < 2; n++) expect(await post(phone, body)).toEqual({ status: 429, json: { error: 'slow_down' } })
    expect([sentBy(account).length, account.mail.size, rowsOf(phone), phone.state().offline]).toEqual([1, 0, [], false])
    account.slow(0); clock.now += 60_000
    expect((await post(phone, body)).status).toBe(200)
  })
  it('is anything before everything has been read', async () => {
    const account = await createAccount(), phone = await openPhone(account)
    for (const [method, path] of [['GET', '/v1/orders'], ['POST', '/v1/orders'], ['GET', `/v1/orders/about?project=${ATLAS}&item=spec/4`]] as const) expect(await phone.ask(method, path, {})).toEqual({ status: 409, json: { error: 'not_available' } })
  })
  it('is anything that cannot be written down first', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { account, phone } = await asking(), body = await offer(phone, SPEC, 'spec.discard')
    phone.db.silent('orders')
    expect(await post(phone, body)).toEqual({ status: 500, json: { error: 'internal' } })
    expect(sentBy(account)).toEqual([])
    // And the rest is still read.
    await phone.door.refresh()
    expect(phone.state()).toMatchObject({ reading: 'ready', offline: false })
  })
})

describe('one that was leaving', () => {
  /** The network goes just then. `arrives`: the server gets it, and its answer is lost. */
  async function cut({ arrives = false } = {}): Promise<Asking & { order: OrderShown }> {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const world = await asking(), { account, phone } = world
    if (arrives) account.lie((path, answer) => { if (path === '/orders') throw new TypeError('Failed to fetch'); return answer }); else account.down()
    return { ...world, order: await ordered(phone) }
  }
  it.each([['it is there again', false], ['the page opens again', true]])('leaves when %s, with the same id and the same bytes', async (_when, isClosed) => {
    const { account, phone, order } = await cut()
    expect(order.state).toBe('sending')
    account.down(false)
    let now = phone
    if (isClosed) { phone.door.close(); now = await openPhone(account, { db: phone.db }) }
    await now.door.refresh()
    const [first, second] = sentBy(account)
    expect(second).toEqual(first)
    expect([account.mail.size, sentBy(account).length, (await orderOf(now, order.id)).state]).toEqual([1, 2, 'waiting'])
    // It is nowhere any more.
    expect(rowsOf(now)[0]).not.toHaveProperty('body')
  })
  it('may be refused by then, and the person is told that nothing was asked', async () => {
    const { account, phone, order, me } = await cut()
    for (let n = 0; n < 10; n++) account.mail.set(`other-${n}`, { id: `other-${n}`, from: me, to: STUDIO, urgent: false, state: 'waiting', body: '', reply: null, expiresInMs: HOUR, changed: 0 })
    account.down(false)
    await phone.door.refresh()
    expect(phone.frames.at(-1)).toMatchObject({ order: { id: order.id, state: 'failed', code: 'not_sent' } })
    // What the app shows as `detail` are the words of a computer, and no computer has said any.
    expect((phone.frames.at(-1) as { order: OrderShown }).order).not.toHaveProperty('detail')
    account.mail.clear()
    await phone.door.refresh()
    expect(sentBy(account)).toHaveLength(2)
  })
  it('waits a little more when the server asks to be left alone, and leaves then', async () => {
    const { account, phone, order, clock } = await cut()
    account.down(false); account.slow(120_000)
    await phone.door.refresh()
    expect([(await orderOf(phone, order.id)).state, phone.state().offline]).toEqual(['sending', false])
    account.slow(0); clock.now += 120_000
    await phone.door.refresh()
    expect([(await orderOf(phone, order.id)).state, account.mail.size]).toEqual(['waiting', 1])
  })
  it('and had arrived is the same one', async () => {
    const { account, phone, order } = await cut({ arrives: true })
    expect([order.state, account.mail.size]).toEqual(['sending', 1])
    account.take(order.id)
    account.lie(null)
    await phone.door.refresh()
    expect([account.mail.size, (await orderOf(phone, order.id)).state]).toEqual([1, 'running'])
  })
  it('does not leave when it is too late, and the person is told that nothing was asked', async () => {
    const { account, phone, order, clock } = await cut()
    clock.now += HOUR + 1
    await phone.door.refresh()
    expect(phone.state().offline).toBe(true)
    expect(phone.frames.at(-1)).toMatchObject({ order: { id: order.id, state: 'expired', code: 'not_sent' } })
    account.down(false)
    await phone.door.refresh()
    expect([account.mail.size, (await orderOf(phone, order.id)).state]).toEqual([0, 'expired'])
  })
  it('does not leave once it is taken back, and is taken back there if it had arrived', async () => {
    const lost = await cut()
    expect((await lost.phone.ask('POST', `/v1/orders/${lost.order.id}/cancel`)).json).toMatchObject({ order: { state: 'cancelled' } })
    lost.account.down(false)
    await lost.phone.door.refresh()
    expect(lost.account.mail.size).toBe(0)

    const arrived = await cut({ arrives: true }), { account, phone, order } = arrived
    account.down()
    expect((await phone.ask('POST', `/v1/orders/${order.id}/cancel`)).json).toMatchObject({ order: { state: 'cancelled' } })
    account.down(false); account.lie(null)
    await phone.door.refresh()
    expect([account.mail.get(order.id)!.state, (await orderOf(phone, order.id)).state]).toEqual(['cancelled', 'cancelled'])
    // And then nobody goes on asking about it.
    account.requests.length = 0
    await phone.door.refresh()
    expect(account.requests.map(({ path }) => path)).toEqual(['/profiles'])
  })
  it('is not looked for any more once the server says that it was taken back, also when that answer was lost', async () => {
    const { account, phone, order } = await cut({ arrives: true })
    account.down()
    await phone.ask('POST', `/v1/orders/${order.id}/cancel`)
    account.down(false); account.lie((path, answer) => { if (path === `/orders/${order.id}`) throw new TypeError('Failed to fetch'); return answer })
    await phone.door.refresh()
    expect([account.mail.get(order.id)!.state, phone.state().offline]).toEqual(['cancelled', true])
    account.lie(null)
    await phone.door.refresh()
    account.requests.length = 0
    await phone.door.refresh()
    expect(account.requests.map(({ path }) => path)).toEqual(['/profiles'])
    expect((await orderOf(phone, order.id)).state).toBe('cancelled')
  })
  it('from two tabs is one, whatever the server says to each of them', async () => {
    const { account, phone } = await asking(), other = await openPhone(account, { db: phone.db }), body = await offer(phone, SPEC, 'spec.discard'), sending = account.fetch
    await other.door.refresh()
    // It is full for the first one that asks, and there is room a moment later: the answer of that one comes the last.
    const way: { opens?: () => void } = {}, isOpen = new Promise<void>(resolve => { way.opens = resolve })
    let isFirst = true
    account.fetch = (async (address: string, init?: RequestInit) => {
      if (init?.method !== 'POST' || !isFirst) return sending(address, init)
      isFirst = false
      await isOpen
      return new Response(JSON.stringify({ error: 'too_many_orders' }), { status: 429 })
    }) as typeof fetch
    const first = await openPhone(account, { db: phone.db })
    await first.door.refresh()
    const posted = post(first, body)
    await vi.waitFor(() => expect(rowsOf(phone)).toHaveLength(1))
    await other.door.refresh()
    expect(account.mail.size).toBe(1)
    way.opens!()
    // It is there: the person is not told that nothing was asked.
    expect(await posted).toMatchObject({ status: 200, json: { order: { state: 'waiting' } } })
    expect(rowsOf(phone)).toMatchObject([{ state: 'waiting' }])
  })
  it('and arrived after another tab was told no, is taken back', async () => {
    const { account, phone } = await asking(), other = await openPhone(account, { db: phone.db }), body = await offer(phone, SPEC, 'spec.discard'), sending = account.fetch, way: { opens?: () => void } = {}, isOpen = new Promise<void>(resolve => { way.opens = resolve })
    await other.door.refresh()
    let asked = 0
    account.fetch = (async (address: string, init?: RequestInit) => {
      if (init?.method !== 'POST') return sending(address, init)
      if (asked++ === 0) { await vi.waitFor(() => expect(asked).toBe(2)); return new Response(JSON.stringify({ error: 'too_many_orders' }), { status: 429 }) }
      await isOpen
      return sending(address, init)
    }) as typeof fetch
    const [first, second] = [await openPhone(account, { db: phone.db }), await openPhone(account, { db: phone.db })]
    for (const tab of [first, second]) await tab.door.refresh()
    const posted = post(first, body)
    await vi.waitFor(() => expect(rowsOf(phone)).toHaveLength(1))
    const looked = second.door.refresh()
    expect(await posted).toMatchObject({ status: 429 })
    way.opens!()
    await looked
    expect([...account.mail.values()].map(({ state }) => state)).toEqual(['cancelled'])
    expect((await second.ask('GET', '/v1/orders')).json).toEqual({ orders: [] })
  })
  it('does not go to a computer that is not believed any more', async () => {
    const { account, phone, order, clock } = await cut()
    account.computers.get(STUDIO)!.state = 'revoked'; clock.now += 60_000
    account.down(false)
    // The phone still reads, by another one.
    await phone.door.confirm(LAPTOP, await account.between(LAPTOP))
    await account.give(account.profiles.get(PROFILE_ID)!, LAPTOP)
    await phone.door.refresh()
    // It is not even tried.
    expect([account.mail.size, sentBy(account).length]).toEqual([0, 1])
    expect(await orderOf(phone, order.id)).toMatchObject({ state: 'failed', code: 'not_sent' })
  })
  it('does not leave for the little time that it has left', async () => {
    const { account, phone, order, clock } = await cut()
    phone.door.close(); account.down(false); clock.now += HOUR - 30_000
    const again = await openPhone(account, { db: phone.db, now: () => clock.now })
    await again.door.refresh()
    expect(sentBy(account)).toHaveLength(1)
    expect(await orderOf(again, order.id)).toMatchObject({ state: 'expired', code: 'not_sent' })
  })
  it('is taken back once it has got there, if it is taken back on its way', async () => {
    const { account, phone } = await asking(), body = await offer(phone, SPEC, 'spec.discard'), way: { opens?: () => void } = {}, isOpen = new Promise<void>(resolve => { way.opens = resolve }), sending = account.fetch
    account.fetch = (async (address: string, init?: RequestInit) => { if (init?.method === 'POST') await isOpen; return sending(address, init) }) as typeof fetch
    const other = await openPhone(account, { db: phone.db })
    await other.door.refresh()
    const posted = post(other, body)
    await vi.waitFor(() => expect(rowsOf(phone)).toHaveLength(1))
    const cancelled = other.ask('POST', `/v1/orders/${rowsOf(phone)[0]!.id}/cancel`)
    for (let n = 0; n < 50; n++) await later()
    expect(account.requests.filter(({ method }) => method === 'DELETE')).toEqual([])
    way.opens!()
    expect([(await posted).status, (await cancelled).json]).toMatchObject([200, { order: { state: 'cancelled' } }])
    expect([...account.mail.values()].map(({ state }) => state)).toEqual(['cancelled'])
  })
})

describe('what is said of one', () => {
  it('counts only if it is of that computer, about this order, and later than what it had said', async () => {
    const { account, phone, clock } = await asking(), { id } = await ordered(phone), other = await ordered(phone, 'chain/K1', 'chain.hold')
    const is = async (state: string): Promise<void> => { await phone.door.refresh(); expect((await orderOf(phone, id)).state).toBe(state) }
    await account.answer(id, reply('running'), { n: 5 })
    await is('running')
    for (const [what, how] of [[reply('done'), { by: LAPTOP, n: 9 }], [reply('done'), { about: other.id, n: 9 }], [reply('done'), { n: 5 }], [reply('done'), { n: 4 }]] as const) {
      await account.answer(id, what, how)
      account.mark(id, { state: 'taken' })
      await is('running')
    }
    // The server passes off the mail of this one as sent to another.
    await account.answer(id, reply('done'), { n: 9 })
    account.lie((path, answer) => path === '/orders' ? { ...answer as object, sent: (answer as { sent: Mail[] }).sent.map(one => ({ ...one, to: LAPTOP })) } : answer)
    await is('running')
    account.lie(null)
    account.mark(id, {})
    await is('done')
    // How it ended is how it ended.
    clock.now += 1000
    for (const state of ['waiting', 'taken', 'cancelled'] as const) { await account.answer(id, reply('failed'), { n: 20 }); account.mark(id, { state }); await is('done') }
  })
  it('by the server alone is not the last word', async () => {
    const { account, phone } = await asking(), { id } = await ordered(phone)
    // It gives something that is not an answer, and says that nothing more will come.
    account.mark(id, { state: 'answered', reply: btoa('x'.repeat(200)) })
    await phone.door.refresh()
    expect((await orderOf(phone, id)).state).toBe('unknown')
    await account.answer(id, reply('done'))
    await phone.door.refresh()
    expect((await orderOf(phone, id)).state).toBe('done')

    const { id: next } = await ordered(phone, 'chain/K1', 'chain.hold')
    account.mark(next, { state: 'answered' })
    await phone.door.refresh()
    expect(await orderOf(phone, next)).toMatchObject({ state: 'refused', code: 'not_opened' })
    await account.answer(next, reply('running'))
    await phone.door.refresh()
    expect((await orderOf(phone, next)).state).toBe('running')
  })
  it('nothing by anybody in its time is that nobody was there, and what comes a little later still counts', async () => {
    const { account, phone, clock } = await asking(), { id } = await ordered(phone)
    clock.now += HOUR + 1
    await phone.door.refresh()
    expect(await orderOf(phone, id)).toMatchObject({ state: 'expired' })
    expect(await orderOf(phone, id)).not.toHaveProperty('code')
    await account.answer(id, reply('done'))
    await phone.door.refresh()
    expect((await orderOf(phone, id)).state).toBe('done')
  })
  it('comes by pages, all of them, and a server that gives the same one again is not asked for ever', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { account, phone } = await asking({ page: 1 }), ids = [(await ordered(phone)).id, (await ordered(phone, 'chain/K1', 'chain.hold')).id, (await ordered(phone, 'spec/3', 'spec.stop')).id]
    for (const id of ids) await account.answer(id, reply('done'))
    account.requests.length = 0
    await phone.door.refresh()
    expect((await Promise.all(ids.map(id => orderOf(phone, id)))).map(({ state }) => state)).toEqual(['done', 'done', 'done'])
    expect(account.requests.filter(({ path }) => path.startsWith('/orders?')).map(({ path }) => path)).toEqual(['/orders?since=0', '/orders?since=0&after=4', '/orders?since=0&after=5'])

    await ordered(phone, MISSION, 'mission.send', { text: 'Hello' })
    account.lie((path, answer) => path === '/orders' ? { ...answer as object, since: 0, more: true } : answer)
    await phone.door.refresh()
    expect(phone.state()).toMatchObject({ reading: 'ready', offline: true })
  })
})

describe('meanwhile', () => {
  it('the keys of the profile change: nothing is asked until it can be read again, and what was asked goes on', async () => {
    const { account, phone, clock } = await asking(), profile = account.profiles.get(PROFILE_ID)!, body = await offer(phone, 'chain/K1', 'chain.hold'), { id } = await ordered(phone), again = await account.newKey(profile)
    await account.give(profile)
    await account.answer(id, reply('running'))
    await phone.door.refresh()
    expect([phone.state().reading, await post(phone, body)]).toEqual(['preparing', { status: 409, json: { error: 'not_available' } }])
    expect(sentBy(account)).toHaveLength(1)
    await again()
    await account.answer(id, reply('done'))
    clock.now += 1000
    await phone.door.refresh()
    expect([phone.state().reading, (await orderOf(phone, id)).state, (await post(phone, body)).status]).toEqual(['ready', 'done', 200])
  })
  it('the clock of the phone is hours ahead: it says when it was for it, and that computer says that they differ', async () => {
    const { account, phone, clock } = await asking()
    clock.now += 7 * HOUR
    const { id } = await ordered(phone)
    expect(await account.opened(id)).toMatchObject({ at: NOW + 7 * HOUR, expiresAt: NOW + 8 * HOUR })
    expect(account.mail.get(id)!.expiresInMs).toBe(HOUR)
    await account.answer(id, reply('refused', { code: 'clock' }))
    // It is put right, and what was said is not lost, nor is anything taken for late.
    clock.now = NOW
    await phone.door.refresh()
    expect(await orderOf(phone, id)).toMatchObject({ state: 'refused', code: 'clock' })
    expect((await account.opened((await ordered(phone)).id))!.seq).toBe(NOW + 7 * HOUR + 1)
  })
})

describe('a computer that says that it came too late', () => {
  it('to a phone for which it is still in time has another time: that is what is said', async () => {
    const { account, phone, clock } = await asking()
    clock.now -= 7 * HOUR
    const slow = await ordered(phone)
    await account.answer(slow.id, reply('refused', { code: 'expired' }))
    await phone.door.refresh()
    expect(await orderOf(phone, slow.id)).toMatchObject({ state: 'refused', code: 'clock' })
    const late = await ordered(phone, 'chain/K1', 'chain.hold')
    await account.answer(late.id, reply('refused', { code: 'expired' }))
    clock.now += HOUR + 1
    await phone.door.refresh()
    expect(await orderOf(phone, late.id)).toMatchObject({ state: 'refused', code: 'expired' })
  })
})

describe('taking one back', () => {
  it('is only while nobody has taken it', async () => {
    const { account, phone } = await asking(), first = await ordered(phone), second = await ordered(phone, 'chain/K1', 'chain.hold')
    expect(await phone.ask('POST', `/v1/orders/${first.id}/cancel`)).toMatchObject({ status: 200, json: { order: { state: 'cancelled' } } })
    // It can be asked again.
    expect((await aboutOf(phone, SPEC)).can.map(({ kind }) => kind)).toEqual(['spec.start', 'spec.discard'])
    account.take(second.id)
    expect(await phone.ask('POST', `/v1/orders/${second.id}/cancel`)).toMatchObject({ status: 200, json: { order: { state: 'running' } } })
    account.requests.length = 0
    expect(await phone.ask('POST', `/v1/orders/${second.id}/cancel`)).toMatchObject({ status: 200, json: { order: { state: 'running' } } })
    expect(account.requests).toEqual([])
  })
  it('is for later when the server asks to be left alone: that one goes on as it was', async () => {
    const { account, phone, clock } = await asking(), { id } = await ordered(phone)
    account.slow(60_000)
    expect(await phone.ask('POST', `/v1/orders/${id}/cancel`)).toEqual({ status: 429, json: { error: 'slow_down' } })
    expect((await orderOf(phone, id)).state).toBe('waiting')
    account.slow(0); clock.now += 60_000
    expect(await phone.ask('POST', `/v1/orders/${id}/cancel`)).toMatchObject({ status: 200, json: { order: { state: 'cancelled' } } })
  })
  it('of one that waits there needs the server', async () => {
    const { account, phone } = await asking(), { id } = await ordered(phone)
    account.down()
    expect(await phone.ask('POST', `/v1/orders/${id}/cancel`)).toEqual({ status: 503, json: { error: 'offline' } })
    account.down(false)
    expect((await orderOf(phone, id)).state).toBe('waiting')
  })
})

describe('the number of each one', () => {
  it('goes up in every tab, with a clock that is put back, and over what a computer had seen', async () => {
    const { account, phone, clock } = await asking(), other = await openPhone(account, { db: phone.db, now: () => clock.now }), seqOf = async ({ id }: OrderShown): Promise<number> => (await account.opened(id))!.seq
    await other.door.refresh()
    const both = await Promise.all([ordered(phone), ordered(other, 'chain/K1', 'chain.hold')])
    expect((await Promise.all(both.map(seqOf))).sort()).toEqual([NOW, NOW + 1])
    clock.now -= 5 * HOUR
    const late = await ordered(phone, 'spec/3', 'spec.stop')
    expect(await account.opened(late.id)).toMatchObject({ seq: NOW + 2, at: NOW - 5 * HOUR })
    await account.answer(late.id, reply('refused', { code: 'out_of_order', seq: NOW + 500 }))
    await phone.door.refresh()
    expect(await seqOf(await ordered(other, MISSION, 'mission.send', { text: 'Go' }))).toBe(NOW + 501)
  })
})

describe('what the app is told', () => {
  it('is nothing of the orders until everything can be read, and then it asks', async () => {
    const { account, phone } = await asking(), { id } = await ordered(phone), all = <T>(answer: T): T => ({ profiles: (answer as { profiles: object[] }).profiles.map(profile => ({ ...profile, sealedKey: null, sealedBy: null })) }) as T
    phone.door.close()
    account.lie((path, answer) => path === '/profiles' ? all(answer) : answer)
    const again = await openPhone(account, { db: phone.db })
    await again.door.refresh()
    await account.answer(id, reply('done'))
    await again.door.refresh()
    expect([again.state().reading, again.frames]).toEqual(['preparing', []])
    account.lie(null)
    await again.door.refresh()
    expect([again.state().reading, moves(again), (await orderOf(again, id)).state]).toEqual(['ready', [], 'done'])
  })
  it('is also what is heard after a first look that could not ask about the orders', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { account, phone } = await asking(), { id } = await ordered(phone)
    phone.door.close()
    account.lie((path, answer) => { if (path === '/orders') throw new TypeError('Failed to fetch'); return answer })
    const again = await openPhone(account, { db: phone.db })
    await again.door.refresh()
    // The app asks for them as soon as it can read.
    expect([again.state().reading, (await orderOf(again, id)).state]).toEqual(['ready', 'waiting'])
    account.lie(null)
    await account.answer(id, reply('done'))
    await again.door.refresh()
    expect(moves(again)).toEqual(['done'])
  })
  it('is also that a computer takes orders now: what is open is looked at again', async () => {
    const { phone, me, write } = await asking()
    await write(`computer/${LAPTOP}`, { app: '4.2.0', accepts: [me], projects: [ATLAS] })
    await phone.door.refresh()
    expect(phone.frames).toContainEqual({ type: 'ticket_updated', projectId: ATLAS })
  })
})

describe('in another tab', () => {
  it('it is known too, and not asked again', async () => {
    const { account, phone } = await asking(), other = await openPhone(account, { db: phone.db })
    await other.door.refresh()
    const { id } = await ordered(phone)
    expect((await aboutOf(other, SPEC)).can).toEqual([])
    await other.door.refresh()
    await account.answer(id, reply('done'))
    await other.door.refresh()
    expect(moves(other)).toEqual(['waiting', 'done'])
    // And this one hears of it with its next look.
    await phone.door.refresh()
    expect(moves(phone)).toEqual(['waiting', 'done'])
  })
})

describe('what a computer says in its own words', () => {
  it('is read in every tab, whichever heard of it first', async () => {
    const { account, phone } = await asking(), other = await openPhone(account, { db: phone.db }), { id } = await ordered(phone)
    await account.answer(id, reply('running', { detail: 'It has begun' }))
    for (const tab of [phone, other]) { await tab.door.refresh(); expect(await orderOf(tab, id)).toMatchObject({ state: 'running', detail: 'It has begun' }) }
    await account.answer(id, reply('failed', { code: 'failed', detail: 'The disk is full' }))
    await phone.door.refresh()
    await other.door.refresh()
    expect((other.frames.at(-1) as { order: OrderShown }).order).toMatchObject({ state: 'failed', detail: 'The disk is full' })
    // And then nobody asks about it again.
    account.requests.length = 0
    for (const tab of [phone, other]) await tab.door.refresh()
    expect(account.requests.map(({ path }) => path)).toEqual(['/profiles', '/profiles'])
  })
  it('is not said of what came after it, nor asked for again and again when the server has it no more', async () => {
    const { account, phone } = await asking(), other = await openPhone(account, { db: phone.db }), { id } = await ordered(phone)
    await account.answer(id, reply('running', { detail: 'It has begun' }))
    for (const tab of [phone, other]) await tab.door.refresh()
    await account.answer(id, reply('done'))
    await phone.door.refresh()
    // This tab knows by the browser that it is done, before it looks.
    expect(await orderOf(other, id)).toMatchObject({ state: 'done' })
    expect(await orderOf(other, id)).not.toHaveProperty('detail')
    account.mail.clear(); account.requests.length = 0
    for (let n = 0; n < 3; n++) await other.door.refresh()
    expect((await orderOf(other, id))).not.toHaveProperty('detail')
    expect(account.requests.filter(({ path }) => path.startsWith('/orders'))).toHaveLength(1)
  })
})

describe('what stays in the browser', () => {
  it('says nothing of what it was about, nor anything that the person or a computer wrote', async () => {
    const { account, phone } = await asking(), text = 'Secret words'
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    account.down()
    const { id } = await ordered(phone, MISSION, 'mission.send', { text }), kept = (): string => JSON.stringify(phone.db.rows('orders'))
    expect(Object.keys(rowsOf(phone)[0]!).sort()).toEqual(['at', 'body', 'changedAt', 'expiresAt', 'id', 'item', 'kind', 'profile', 'project', 'replies', 'seq', 'state', 'to'])
    for (const word of [text, btoa(text), 'Login', 'Studio']) expect(kept()).not.toContain(word)
    account.down(false)
    await phone.door.refresh()
    await account.answer(id, reply('refused', { code: 'elsewhere', detail: 'Laptop has it' }))
    await phone.door.refresh()
    expect(await orderOf(phone, id)).toMatchObject({ code: 'elsewhere', detail: 'Laptop has it', title: 'Login page' })
    expect(rowsOf(phone)).toMatchObject([{ state: 'refused', code: 'elsewhere' }])
    expect(kept()).not.toContain('Laptop')
    // It is read again from the sealed answer when the page opens.
    phone.door.close()
    const again = await openPhone(account, { db: phone.db })
    await again.door.refresh()
    expect(await orderOf(again, id)).toMatchObject({ state: 'refused', code: 'elsewhere', detail: 'Laptop has it' })
    expect(moves(again)).toEqual([])
  })
  it('are the last ones, and never less than what is under way', async () => {
    const { account, phone, clock } = await asking(), { id } = await ordered(phone)
    for (let n = 0; n < 55; n++) { clock.now += 1000; const { id } = await ordered(phone, MISSION, 'mission.send', { text: `${n}` }); await phone.ask('POST', `/v1/orders/${id}/cancel`) }
    const { orders } = (await phone.ask('GET', '/v1/orders')).json as { orders: OrderShown[] }
    expect([rowsOf(phone).length, orders.length, orders[0]!.at]).toEqual([51, 50, new Date(clock.now).toISOString()])
    expect((await orderOf(phone, id)).state).toBe('waiting')
    // Beside what it was about, only for a day.
    expect((await aboutOf(phone, MISSION)).orders).toHaveLength(50)
    clock.now += 24 * HOUR + 60_000
    expect((await aboutOf(phone, MISSION)).orders.length).toBeLessThan(50)
    expect(account.mail.size).toBe(56)
  })
})

it('what only looks is not among what was asked, nor takes its place', async () => {
  const { account, phone, clock } = await asking(), { id } = await ordered(phone)
  await account.answer(id, reply('done'))
  await phone.door.refresh()
  for (let n = 0; n < 55; n++) {
    clock.now += 1000
    const check = (await post(phone, { to: STUDIO, project: ATLAS, item: SPEC, kind: 'check' })).json.order
    await phone.ask('POST', `/v1/orders/${check.id}/cancel`)
  }
  expect(((await phone.ask('GET', '/v1/orders')).json as { orders: OrderShown[] }).orders).toMatchObject([{ id, state: 'done' }])
  expect((await aboutOf(phone, SPEC)).orders).toMatchObject([{ id }])
  expect(rowsOf(phone)).toHaveLength(51)
})

describe('who this phone is', () => {
  it('may be nobody while it is asked: nothing is kept, and nothing more is said', async () => {
    const { account, phone } = await asking(), body = await offer(phone, SPEC, 'spec.discard')
    let out: ReturnType<typeof phone.door.signOut> | undefined
    account.lie((path, answer) => { if (path === '/orders') out ??= phone.door.signOut(); return answer })
    expect(await post(phone, body)).toEqual({ status: 409, json: { error: 'not_available' } })
    await out
    expect([phone.db.rows('orders'), phone.db.rows('own'), moves(phone)]).toEqual([[], [], []])
  })
  it('is taken away by the account with everything that it asked', async () => {
    const { account, phone } = await asking()
    await ordered(phone)
    account.phones.length = 0
    await phone.door.refresh()
    expect([phone.state().session, phone.db.rows('orders'), phone.db.rows('own')]).toEqual(['out', [], []])
  })
  it('is somebody else in this browser: it knows nothing of what was asked before, in any tab', async () => {
    const { account, phone, clock } = await asking(), other = await openPhone(account, { db: phone.db, now: () => clock.now })
    await other.door.refresh()
    account.down(); vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await ordered(phone)
    account.down(false)
    await phone.door.signOut()
    const profile = account.profiles.get(PROFILE_ID)!
    await letIn(account, phone)
    await account.write(profile, `computer/${STUDIO}`, { app: '4.2.0', accepts: [account.phone().id], projects: [ATLAS] })
    // The tab that was left behind had one that was leaving: it goes with who this was.
    await Promise.all([phone.door.refresh(), other.door.refresh()])
    expect(account.mail.size).toBe(0)
    for (const one of [phone, other]) expect((await one.ask('GET', '/v1/orders')).json).toEqual({ orders: [] })
  })
})

it('what is said of the orders of whoever comes next is heard from the beginning', async () => {
  const { account, phone } = await asking()
  for (const [item, kind] of [[SPEC, 'spec.discard'], ['chain/K1', 'chain.hold'], ['spec/3', 'spec.stop']] as const) await account.answer((await ordered(phone, item, kind)).id, reply('done'))
  await phone.door.refresh()
  await phone.door.signOut()
  account.emptyMail()
  await letIn(account, phone)
  await account.write(account.profiles.get(PROFILE_ID)!, `computer/${STUDIO}`, { app: '4.2.0', accepts: [account.phone().id], projects: [ATLAS] })
  await phone.door.refresh()
  const { id } = await ordered(phone)
  await account.answer(id, reply('done'))
  await phone.door.refresh()
  expect((await orderOf(phone, id)).state).toBe('done')
})

describe('a server that is not to be believed', () => {
  it('cannot have an order sealed for a key that the person did not compare', async () => {
    const { account, phone, clock } = await asking(), real = account.computers.get(STUDIO)!.keys
    account.computers.get(STUDIO)!.keys = await createKeyPair(); clock.now += 60_000
    await phone.door.refresh()
    const { id } = await ordered(phone)
    expect(await account.opened(id)).toBeNull()
    account.computers.get(STUDIO)!.keys = real
    expect(await account.opened(id)).toMatchObject({ kind: 'spec.discard' })
  })
  it('that says one day that it carries no orders is one that fails, and what was asked does not wait for ever', async () => {
    const { account, phone, clock } = await asking(), body = await offer(phone, 'chain/K1', 'chain.hold'), { id } = await ordered(phone)
    account.knows([]); clock.now += 10 * 60_000
    await phone.door.refresh()
    expect((await phone.ask('GET', '/v1/capabilities')).json).toHaveProperty('features.orders')
    expect(await post(phone, body)).toEqual({ status: 503, json: { error: 'offline' } })
    expect((await orderOf(phone, id)).state).toBe('waiting')
    clock.now += 2 * HOUR
    await phone.door.refresh()
    expect((await orderOf(phone, id)).state).toBe('unknown')
    account.knows(['orders']); clock.now += 10 * 60_000
    await phone.door.refresh()
    expect((await post(phone, await offer(phone, 'chain/K1', 'chain.hold'))).status).toBe(200)
  })
})

describe('when it looks', () => {
  it('is sooner while something is awaited and just after it ends, and never while nobody sees the page', async () => {
    const { account, phone, clock } = await asking(), timers = vi.spyOn(globalThis, 'setTimeout')
    // What is asked of the server has a limit of its own.
    const planned = (): number | undefined => timers.mock.calls.map(([, ms]) => ms).filter(ms => ms !== 20_000 && ms !== 60_000).at(-1), wait = async (): Promise<number | undefined> => { timers.mockClear(); await phone.door.refresh(); return planned() }
    expect(await wait()).toBe(10_000)
    timers.mockClear()
    const { id } = await ordered(phone)
    expect(planned()).toBe(5_000)
    expect(await wait()).toBe(5_000)
    await account.answer(id, reply('running'))
    expect(await wait()).toBe(5_000)
    await account.answer(id, reply('done'))
    expect(await wait()).toBe(3_000)
    clock.now += 15_000
    expect(await wait()).toBe(10_000)

    const check = (await post(phone, { to: STUDIO, project: ATLAS, item: SPEC, kind: 'check' })).json.order
    expect(await wait()).toBe(5_000)
    await account.answer(check.id, reply('done'))
    // Nothing changed there: there is nothing to wait for.
    expect(await wait()).toBe(10_000)

    await ordered(phone, 'chain/K1', 'chain.hold')
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    account.down()
    expect(await wait()).toBe(10_000)
    account.down(false)
    expect(await wait()).toBe(5_000)
    phone.around.hidden = true
    expect(await wait()).toBeUndefined()
  })
})
