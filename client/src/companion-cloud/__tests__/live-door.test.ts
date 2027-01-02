/** With a direct line, the same things happen sooner; and when it is cut, as if it had never been there. */
import { gzipSync } from 'zlib'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { documentName, type Json } from '../../../../server/modules/cloud-profiles/domain/contract'
import type { PhoneSays } from '../../../../server/modules/cloud-profiles/domain/live-link'
import type { OrderReply } from '../../../../server/modules/cloud-profiles/domain/orders'
import type { Can } from '../about'
import type { KeptOrder } from '../keep'
import type { OrderShown } from '../orders'
import { createAccount, type Account, type Mail } from './account'
import { ATLAS, atlas, LAPTOP, LOGIN_MISSION, NOW, STUDIO } from './documents'
import { ANSWER, createLines, OFFER, PASS, type FakeLine, type Lines } from './lines'
import { closeAll, later, letIn, openPhone } from './phone'

afterEach(() => { closeAll(); vi.restoreAllMocks() })
const named = (local: string): string => documentName(ATLAS, local as never), MISSION = `mission/${LOGIN_MISSION}`
type Phone = Awaited<ReturnType<typeof openPhone>>
interface World { account: Account; phone: Phone; lines: Lines; clock: { now: number }; write: (name: string, content: Json) => Promise<void> }
async function world({ live = true, lines = createLines() } = {}): Promise<World> {
  const all = structuredClone(atlas()), mission = all[named(MISSION)] as unknown as { home: string }
  mission.home = STUDIO
  const account = await createAccount(), profile = await account.profile('Work', all), clock = { now: NOW }, phone = await openPhone(account, { now: () => clock.now, offer: lines.offer })
  account.knows(['orders', 'pictures'])
  await letIn(account, phone)
  await account.write(profile, `computer/${STUDIO}`, { app: '4.4.0', accepts: [account.phone().id], projects: [ATLAS], calls: true, ...(live ? { live: true } : {}) })
  await account.turn(profile, named('spec/4'), STUDIO)
  await phone.door.refresh()
  phone.frames.length = 0
  return { account, phone, lines, clock, write: (name, content) => account.write(profile, name, content) }
}
/** The computer answers where it is, by the mailbox. */
async function answersWhere({ account, phone }: World, reply: OrderReply = { v: 1, state: 'done', sdp: ANSWER, pass: PASS }): Promise<string> {
  const id = await vi.waitFor(async () => { for (const { id, state } of [...account.mail.values()].reverse()) if (state === 'waiting' && (await account.opened(id))?.kind === 'connect') return id; throw new Error('no line was asked for') })
  await account.answer(id, reply)
  await phone.door.refresh()
  return id
}
async function linked(how: Parameters<typeof world>[0] = {}): Promise<World & { line: FakeLine }> {
  const all = await world(how)
  await answersWhere(all)
  await vi.waitFor(() => expect(all.phone.state().live).toEqual([STUDIO]))
  all.account.requests.length = 0; all.phone.frames.length = 0
  return { ...all, line: all.lines.last() }
}
const left = (account: Account): Mail[] => account.requests.filter(({ method, path }) => method === 'POST' && path === '/orders').map(({ body }) => body as Mail)
const rows = ({ db }: Phone): KeptOrder[] => (db.rows('orders') as KeptOrder[]).filter(({ kind }) => kind !== 'connect')
const moves = ({ frames }: Phone): string[] => frames.filter(({ type }) => type === 'cloud.order').map(({ order }) => (order as OrderShown).state)
const orderOf = async (phone: Phone, id: string): Promise<OrderShown> => ((await phone.ask('GET', `/v1/orders/${id}`)).json as { order: OrderShown }).order
/** The person writes in the mission. */
async function writes(phone: Phone, text = 'Go on', item = MISSION): Promise<{ status: number; json: { order: OrderShown; error?: string } }> {
  const { can } = (await phone.ask('GET', `/v1/orders/about?project=${ATLAS}&item=${encodeURIComponent(item)}`)).json as { can: Can[] }, { seen } = can.find(({ kind }) => kind === 'mission.send') as { seen?: string }
  return await phone.ask('POST', '/v1/orders', { to: STUDIO, project: ATLAS, item, kind: 'mission.send', seen, text }) as never
}
const overLine = (line: FakeLine, n = 0): Promise<PhoneSays & { t: 'order' }> => vi.waitFor(() => { const one = line.orders()[n]; if (!one) throw new Error('nothing came over the line'); return one })
/** The computer says something of an order over the line. */
async function tells({ account }: World, line: FakeLine, id: string, reply: OrderReply): Promise<void> { line.tell({ t: 'reply', id, body: await account.sealed(id, reply, { by: STUDIO }), final: reply.state !== 'running' }) }
const send = { action: 'send', ref: `mission:${LOGIN_MISSION}`, project: ATLAS, message: 'Go on' }
const packed = (answer: object): string => gzipSync(JSON.stringify(answer)).toString('base64')

describe('the line', () => {
  it('is asked for through the mailbox, sealed, and what each one says of where it is goes in it', async () => {
    const all = await world(), id = await answersWhere(all)
    expect(await all.account.opened(id)).toMatchObject({ kind: 'connect', item: 'project', offer: OFFER, project: ATLAS })
    expect(JSON.stringify(all.account.requests)).not.toContain(OFFER)
    await vi.waitFor(() => expect(all.phone.state().live).toEqual([STUDIO]))
    expect(all.lines.last().said[0]).toEqual({ t: 'hello', pass: PASS })
    expect((await all.phone.ask('GET', '/v1/orders')).json).toEqual({ orders: [] })
  })
  it('is not asked for to a computer with an earlier Specrails, and everything goes through the mailbox', async () => {
    const { account, phone, lines } = await world({ live: false })
    const { json } = await writes(phone)
    expect([lines.all.length, json.order.state, account.mail.size, phone.state().live]).toEqual([0, 'waiting', 1, undefined])
  })
  it('is not had when the computer says no', async () => {
    const all = await world()
    await answersWhere(all, { v: 1, state: 'refused', code: 'too_many' })
    await later()
    expect([all.lines.last().isClosed, all.phone.state().live]).toEqual([true, undefined])
    expect((await writes(all.phone)).json.order.state).toBe('waiting')
  })
  it('is let go when this phone leaves the account, or its computer does', async () => {
    const one = await linked()
    await one.phone.door.signOut()
    expect([one.line.isClosed, one.line.said.at(-1)]).toEqual([true, { t: 'bye' }])
    const other = await linked()
    other.account.computers.get(STUDIO)!.state = 'revoked'
    other.clock.now += 120_000
    await other.phone.door.refresh()
    await vi.waitFor(() => expect([other.line.isClosed, other.phone.state().live]).toEqual([true, undefined]))
  })
})

describe('an order over the line', () => {
  it('does not go through the mailbox, and says how it goes as soon as it is so', async () => {
    const all = await linked(), { account, phone, line } = all, asking = writes(phone), { id, body } = await overLine(line)
    expect(await account.openedOver(id, body)).toMatchObject({ kind: 'mission.send', item: MISSION, text: 'Go on' })
    line.tell({ t: 'got', id })
    expect((await asking).json.order).toMatchObject({ id, state: 'running' })
    await tells(all, line, id, { v: 1, state: 'running' })
    await tells(all, line, id, { v: 1, state: 'done' })
    await vi.waitFor(() => expect(moves(phone).at(-1)).toBe('done'))
    await phone.door.refresh()
    expect([left(account), rows(phone)[0]!.body, rows(phone)[0]!.isDirect]).toEqual([[], undefined, undefined])
  })
  it('is left in the mailbox, the same one, when the line is cut before its computer says that it has it', async () => {
    const all = await linked(), { account, phone, line } = all, asking = writes(phone), { id, body } = await overLine(line)
    line.cut()
    expect((await asking).json.order).toMatchObject({ id, state: 'waiting' })
    expect(left(account).filter(one => one.id === id)).toMatchObject([{ id, body, to: STUDIO }])
    await account.answer(id, { v: 1, state: 'done' })
    await phone.door.refresh()
    expect((await orderOf(phone, id)).state).toBe('done')
  })
  it('is left there too when it is cut once its computer has it, and its time is almost over', async () => {
    const all = await linked(), { account, phone, line, clock } = all, asking = writes(phone), { id, body } = await overLine(line)
    line.tell({ t: 'got', id })
    await asking
    clock.now = rows(phone)[0]!.expiresAt - 1_000
    line.cut()
    await vi.waitFor(() => expect(left(account).filter(one => one.id === id)).toMatchObject([{ id, body, expiresInMs: 60_000 }]))
    await account.answer(id, { v: 1, state: 'done' })
    await phone.door.refresh()
    expect((await orderOf(phone, id)).state).toBe('done')
  })
  it('is not left there when it was known how it ended', async () => {
    const all = await linked(), { account, phone, line } = all, asking = writes(phone), { id } = await overLine(line)
    line.tell({ t: 'got', id })
    await asking
    await tells(all, line, id, { v: 1, state: 'done' })
    await vi.waitFor(() => expect(moves(phone).at(-1)).toBe('done'))
    line.cut()
    await phone.door.refresh()
    expect(left(account).filter(one => one.id === id)).toEqual([])
  })
  it('is never said not to have been done when nobody takes it from the mailbox', async () => {
    const all = await linked(), { account, phone, line, clock } = all, asking = writes(phone), { id } = await overLine(line)
    line.cut()
    await asking
    clock.now = rows(phone)[0]!.expiresAt + 1_000
    account.mark(id, { state: 'cancelled' })
    await phone.door.refresh()
    expect((await orderOf(phone, id)).state).toBe('unknown')
  })
  it('nor when the person takes it back from there', async () => {
    const all = await linked(), { phone, line } = all, asking = writes(phone), { id } = await overLine(line)
    line.cut()
    await asking
    expect(((await phone.ask('POST', `/v1/orders/${id}/cancel`)).json as { order: OrderShown }).order.state).toBe('unknown')
  })
  it('cannot be taken back while its computer has it', async () => {
    const all = await linked(), { account, phone, line } = all, asking = writes(phone), { id } = await overLine(line)
    line.tell({ t: 'got', id })
    await asking
    expect(((await phone.ask('POST', `/v1/orders/${id}/cancel`)).json as { order: OrderShown }).order.state).toBe('running')
    expect(account.requests.filter(({ method }) => method === 'DELETE')).toEqual([])
  })
  it('waits behind another about the same thing that is in the mailbox', async () => {
    const all = await world(), { phone, account } = all, { json } = await writes(phone, 'First')
    await answersWhere(all)
    await vi.waitFor(() => expect(phone.state().live).toEqual([STUDIO]))
    await writes(phone, 'Second')
    expect(all.lines.last().orders()).toEqual([])
    expect([...account.mail.values()].filter(({ state }) => state === 'waiting')).toHaveLength(2)
    await account.answer(json.order.id, { v: 1, state: 'done' })
  })
  it('is looked for by the page that opens after it', async () => {
    const all = await linked(), { account, phone, line, clock } = all, asking = writes(phone), { id } = await overLine(line)
    line.tell({ t: 'got', id })
    await asking
    phone.door.close()
    clock.now += 30_000
    const again = await openPhone(account, { db: phone.db, now: () => clock.now })
    await again.door.refresh()
    expect(left(account).map(one => one.id)).toContain(id)
  })
  it('is not believed when it is not of that computer', async () => {
    const all = await linked(), { account, phone, line } = all, asking = writes(phone), { id } = await overLine(line)
    line.tell({ t: 'got', id })
    await asking
    line.tell({ t: 'reply', id, body: await account.sealed(id, { v: 1, state: 'done' }, { by: LAPTOP }), final: true })
    await later(); await later()
    expect((await orderOf(phone, id)).state).not.toBe('done')
  })
})

describe('what is done as in front of the computer', () => {
  it('is answered without looking at the cloud when it moves a mission', async () => {
    const all = await linked(), { account, phone, line } = all, asking = phone.tool('missions', send), { id, body } = await overLine(line)
    expect(await account.openedOver(id, body)).toMatchObject({ kind: 'call', tool: 'specrails_missions' })
    line.tell({ t: 'got', id })
    await tells(all, line, id, { v: 1, state: 'done', answer: packed({ status: 200, json: { v: 2, ok: true, summary: 'Sent' } }) })
    expect(await asking).toEqual({ status: 200, json: { v: 2, ok: true, summary: 'Sent' } })
    expect(account.requests).toEqual([])
  })
  it('begins a mission and shows it, before the copy has it', async () => {
    const all = await linked(), { account, phone, line } = all, NEW = '5b0f3c1e-6c1f-4f0b-9f5e-2f8a4d1c7e90', create = { action: 'create', project: ATLAS, provider: 'claude', message: 'Order the list', on: STUDIO }
    const asking = phone.tool('missions', create), { id } = await overLine(line)
    line.tell({ t: 'got', id })
    await tells(all, line, id, { v: 1, state: 'done', answer: packed({ status: 200, json: { v: 2, ok: true, data: { ref: `mission:${NEW}`, accepted: true } } }) })
    expect(await asking).toMatchObject({ status: 200, json: { data: { ref: `mission:${NEW}` } } })
    line.says = said => { if (said.t === 'read') line.tell({ t: 'answer', n: said.n, status: 200, json: { v: 2, ok: true, data: { conversation: { id: NEW, title: null }, messages: [{ id: 'm1', role: 'user', content: 'Order the list' }], live: { isStreaming: true, startedAt: '2026-03-02T09:59:00.000Z' }, cards: [] } } }) }
    const shown = (await phone.tool('missions', { action: 'get', ref: `mission:${NEW}`, project: ATLAS, options: { view: 'mobile' } })).json as { data: { conversation: object; messages: object[] } }
    expect(shown.data).toMatchObject({ conversation: { elsewhere: { name: 'Studio', computerId: STUDIO } }, messages: [{ content: 'Order the list' }] })
    // What comes next is for the one that has it, whoever else could take it.
    const going = phone.tool('missions', { ...send, ref: `mission:${NEW}` }), next = await overLine(line, 1)
    expect(await account.openedOver(next.id, next.body)).toMatchObject({ item: `mission/${NEW}` })
    line.tell({ t: 'got', id: next.id })
    await tells(all, line, next.id, { v: 1, state: 'done', answer: packed({ status: 200, json: { v: 2, ok: true } }) })
    expect((await going).status).toBe(200)
    expect(account.requests).toEqual([])
  })
  it('waits for the copy to have it when it is of anything else', async () => {
    const all = await linked(), { account, phone, line, write } = all, asking = phone.tool('missions', { action: 'archive', ref: `mission:${LOGIN_MISSION}`, project: ATLAS }), { id } = await overLine(line)
    line.tell({ t: 'got', id })
    await write(named(MISSION), { ...atlas()[named(MISSION)] as object, home: STUDIO, title: 'Put away' } as unknown as Json)
    await tells(all, line, id, { v: 1, state: 'done', answer: packed({ status: 200, json: { v: 2, ok: true } }) })
    expect((await asking).status).toBe(200)
    expect(account.requests.length).toBeGreaterThan(0)
    expect(JSON.stringify((await phone.tool('missions', { action: 'list', project: ATLAS })).json)).toContain('Put away')
  })
  it('is asked again through the mailbox when the line is cut, and answered once', async () => {
    const all = await linked(), { account, phone, line } = all, asking = phone.tool('missions', send), { id, body } = await overLine(line)
    line.tell({ t: 'got', id })
    await later()
    line.cut()
    await vi.waitFor(() => expect(left(account).filter(one => one.id === id)).toMatchObject([{ body }]))
    await account.answer(id, { v: 1, state: 'done', answer: packed({ status: 200, json: { v: 2, ok: true, summary: 'Sent' } }) })
    await phone.door.refresh()
    expect(await asking).toMatchObject({ status: 200, json: { summary: 'Sent' } })
  })
})

describe('a mission on the screen', () => {
  const get = { action: 'get', ref: `mission:${LOGIN_MISSION}`, project: ATLAS, options: { view: 'mobile', cards: 'all' } }
  const answers = (line: FakeLine, answer: (said: PhoneSays & { t: 'read' }) => { status: number; json: unknown } | null): void => { const before = line.says; line.says = said => { if (said.t !== 'read') return before(said); const how = answer(said); if (how) line.tell({ t: 'answer', n: said.n, ...how }); else line.cut() } }
  const now = { conversation: { id: LOGIN_MISSION, title: 'Login page' }, messages: [{ id: 'm9', role: 'user', content: 'see', attachments: [{ id: 'f-1', name: 'a.png', mimeType: 'image/png', size: 3 }] }], live: { isStreaming: true, startedAt: '2026-03-02T09:59:00.000Z', streamingText: 'I am writ' }, cards: [{ id: 'c' }], snapshotId: 's1' }

  it('is read as it is there, and said as the copy says it', async () => {
    const { phone, line } = await linked(), asked: Array<PhoneSays & { t: 'read' }> = []
    answers(line, said => { asked.push(said); return { status: 200, json: { v: 2, ok: true, data: asked.length === 1 ? now : { ...now, conversation: undefined, cards: undefined, live: { isStreaming: false, streamingText: '' } }, state: { status: 'running', offers: [{}] } } } })
    const { status, json } = await phone.tool('missions', get) as { status: number; json: { data: Record<string, never>; state: object } }
    expect(asked[0]).toMatchObject({ project: ATLAS, tool: 'specrails_missions', args: get })
    expect([status, json.data.live, json.data.cards, json.state]).toEqual([200, now.live, [], { status: 'running' }])
    expect(json.data.conversation).toEqual({ id: LOGIN_MISSION, title: 'Login page', elsewhere: { name: 'Studio', computerId: STUDIO, workingSince: '2026-03-02T09:59:00.000Z' } })
    expect(json.data.messages).toMatchObject([{ attachments: [{ id: 'cloud-0-m9', name: 'a.png' }] }])
    // What is as it was is not sent again; that it does not work any more is told all the same.
    expect(((await phone.tool('missions', get)).json as { data: { conversation: unknown } }).data.conversation).toEqual({ id: LOGIN_MISSION, title: 'Login page', elsewhere: { name: 'Studio', computerId: STUDIO } })
  })
  it('is read in the copy when it cannot be read there', async () => {
    const { phone, line } = await linked()
    answers(line, () => ({ status: 500, json: { ok: false } }))
    const copied = (await phone.tool('missions', get)).json as { data: { conversation: { title: string } } }
    expect(copied.data.conversation.title).toBe('Login page')
    answers(line, () => null)
    expect((await phone.tool('missions', get)).status).toBe(200)
  })
  it('tells what its agent writes as it writes it, and nothing of a project that is not here', async () => {
    const { account, phone, line } = await linked(), frame = (projectId: string): object => ({ type: 'mission.updated', projectId, conversationId: LOGIN_MISSION, event: 'agent_stream', delta: 'x' })
    phone.door.send(JSON.stringify({ type: 'watch_missions', conversationIds: [LOGIN_MISSION] }))
    expect(line.said.at(-1)).toEqual({ t: 'watch', missions: [LOGIN_MISSION] })
    line.tell({ t: 'frame', frame: frame('somewhere-else') }); line.tell({ t: 'frame', frame: { type: 'cloud.capabilities' } }); line.tell({ t: 'frame', frame: frame(ATLAS) })
    expect(phone.frames).toEqual([frame(ATLAS)])
    expect(account.requests).toEqual([])
    line.tell({ t: 'news' })
    await vi.waitFor(() => expect(account.requests.length).toBeGreaterThan(0))
  })
})
