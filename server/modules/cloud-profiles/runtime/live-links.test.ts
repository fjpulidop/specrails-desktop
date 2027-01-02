/** The direct line of a phone: who gets one, what goes over it, that nothing is done twice when it is cut, and when it is closed. */
import { gunzipSync } from 'zlib'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bindMissionHomes } from '../../agents/runtime/mission-home'
import { roundOver, settle, twoComputers, type Atlas } from '../__fixtures__/atlas'
import type { TestComputer, TestLine } from '../__fixtures__/computers'
import { ALL_FEATURES, startFakeCloud, type FakeCloud } from '../__fixtures__/fake-cloud'
import { phone, type TestPhone } from '../__fixtures__/phones'
import { LIVE_LIMITS, type ComputerSays } from '../domain/live-link'
import type { OrderReply, OrderSays } from '../domain/orders'
import { createLiveLinks, type LivePeer, type PeerHears } from './live-links'

const idOf = ({ cloud }: TestComputer): string => cloud.view().computers.find(({ here }) => here)!.id
const MISSION = '6b0f4c1e-58a1-4c5b-9a39-6a5f0a3f7f11'

describe('over the cloud', () => {
  let server: FakeCloud, atlas: Atlas, pc: TestComputer, mobile: TestPhone
  const letIn = async (one: TestPhone): Promise<void> => {
    await one.letters(idOf(pc)); await pc.cloud.sync()
    await pc.cloud.approve(one.id, pc.cloud.view().computers.find(({ id }) => id === one.id)!.letters!)
    pc.clock -= 1_000; pc.cloud.orders.accept(one.id, true); pc.clock += 1_000
  }
  beforeEach(async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined); vi.spyOn(console, 'error').mockImplementation(() => undefined)
    server = startFakeCloud({ features: [...ALL_FEATURES] }); atlas = await twoComputers(server); pc = atlas.pc
    mobile = await phone(server)
    await letIn(mobile)
  })
  afterEach(() => { for (const { cloud } of [atlas.mac, atlas.pc]) void cloud.stop(); vi.restoreAllMocks(); bindMissionHomes(null) })

  const place = (): { profile: string; project: string } => ({ profile: atlas.profile, project: atlas.cloudId })
  const attend = async (): Promise<void> => { await pc.cloud.sync(); await pc.cloud.orders.idle() }
  const connect = async (offer = 'offer', by = mobile): Promise<OrderReply | null> => { const id = await by.ask(idOf(pc), place(), { kind: 'connect', item: 'project', offer }); await attend(); return by.heard(id) }
  const line = async (offer = 'offer', by = mobile): Promise<TestLine> => { const answered = await connect(offer, by); expect(answered).toMatchObject({ state: 'done', sdp: `answer to ${offer}` }); const one = pc.host.lines.at(-1)!; one.says({ t: 'hello', pass: answered!.pass! }); expect(one.told.splice(0)).toEqual([{ t: 'welcome' }]); return one }
  const call = (more: object = {}): OrderSays => ({ kind: 'call', item: 'project', tool: 'specrails_specs', slug: 'shop', args: { action: 'create', project: atlas.cloudId, title: 'New' }, ...more }) as OrderSays
  const replies = (on: TestLine, id: string): Array<ComputerSays & { t: 'reply' }> => on.told.filter((one): one is ComputerSays & { t: 'reply' } => one.t === 'reply' && one.id === id)
  const over = async (on: TestLine, says: OrderSays, by = mobile): Promise<{ id: string; body: string }> => { const sealed = await by.seal(idOf(pc), place(), says); on.says({ t: 'order', ...sealed }); await vi.waitFor(() => expect(on.isClosed || replies(on, sealed.id).some(({ final }) => final)).toBe(true)); await pc.cloud.orders.idle(); return sealed }
  const answerOf = (reply: OrderReply | null): unknown => reply?.answer ? JSON.parse(gunzipSync(Buffer.from(reply.answer, 'base64')).toString('utf8')) : reply
  const inMailbox = (): number => [...server.data.orders.values()].length

  it('is for a phone that was let in, and is told in what this computer says of itself', async () => {
    expect((await line()).offer).toBe('offer')
    await settle(pc, atlas.mac)
    expect(await connect('nonsense')).toMatchObject({ state: 'refused', code: 'bad_order' })
  })

  it('takes an order without the cloud, says that it has it and how it ended, and does it once', async () => {
    const on = await line(), before = inMailbox()
    const { id, body } = await over(on, call())
    expect(on.told.filter(one => one.t === 'got')).toEqual([{ t: 'got', id }])
    expect(answerOf(await mobile.opens(idOf(pc), id, replies(on, id)[0]!.body))).toMatchObject({ status: 200, json: { ok: true } })
    expect([pc.host.phoned.length, inMailbox()]).toEqual([1, before])
    // The phone did not hear it, and says it again: over the line, and through the mailbox.
    on.says({ t: 'order', id, body }); await vi.waitFor(() => expect(replies(on, id)).toHaveLength(2))
    await mobile.mail(idOf(pc), { id, body }, 'call'); await attend()
    expect(answerOf(await mobile.heard(id))).toMatchObject({ status: 200, json: { ok: true } })
    expect(pc.host.phoned).toHaveLength(1)
  })

  it('does it once when the line is cut while it is being done and the phone leaves it in the mailbox', async () => {
    const on = await line(), sealed = await mobile.seal(idOf(pc), place(), call())
    let goOn = (): void => undefined
    pc.host.onPhone = () => new Promise(resolve => { goOn = () => resolve({ v: 2, ok: true, done: 1 }) })
    on.says({ t: 'order', ...sealed })
    await vi.waitFor(() => expect(pc.host.phoned).toHaveLength(1))
    on.cut()
    await mobile.mail(idOf(pc), sealed, 'call')
    await pc.cloud.sync()
    goOn(); await pc.cloud.orders.idle()
    expect(answerOf(await mobile.heard(sealed.id))).toMatchObject({ json: { done: 1 } })
    expect([pc.host.phoned.length, replies(on, sealed.id)]).toEqual([1, []])
  })

  it('does it once when the line is cut after it was done, whatever time goes by', async () => {
    const on = await line(), sealed = await mobile.seal(idOf(pc), place(), call())
    const say = on.told.push.bind(on.told)
    // What it says does not arrive.
    on.told.push = (...some) => some[0]!.t === 'reply' ? 0 : say(...some)
    on.says({ t: 'order', ...sealed })
    await vi.waitFor(() => expect(pc.host.phoned).toHaveLength(1)); await pc.cloud.orders.idle()
    on.cut(); await attend(); await attend()
    pc.clock += 5 * 60_000
    await mobile.mail(idOf(pc), sealed, 'call'); await attend()
    expect([(await mobile.heard(sealed.id))?.state, pc.host.phoned.length]).toEqual(['done', 1])
  })

  it('does not wait for the cloud to have what moves the mission on the screen, and says so when it has it', async () => {
    const on = await line(); let inCloud = (): void => undefined
    pc.before = () => new Promise(resolve => { inCloud = () => { pc.before = null; resolve() } })
    await over(on, call({ tool: 'specrails_missions', args: { action: 'send', project: atlas.cloudId, options: { mission: 'none' } } }))
    expect(pc.host.phoned.map(({ args }) => args.action)).toEqual(['send'])
    on.told.length = 0
    inCloud()
    await vi.waitFor(() => expect(on.told).toContainEqual({ t: 'news' }))
  })

  it('reads a mission as it is here now, by what each one calls its project, and nothing else', async () => {
    const on = await line()
    pc.host.onPhone = (_tool, args) => ({ ok: true, project: args.project, ref: `spec:${encodeURIComponent(`pc-${atlas.pcProject}`)}/3` })
    const read = (n: number, more: object = {}): void => on.says({ t: 'read', n, ...place(), slug: 'shop', tool: 'specrails_missions', args: { action: 'get', project: atlas.cloudId, options: { mission: MISSION } }, ...more } as never)
    read(1); read(2, { tool: 'specrails_settings', args: { action: 'get' } }); read(3, { project: MISSION }); read(4, { args: { action: 'send' } })
    await vi.waitFor(() => expect(on.told.filter(({ t }) => t === 'answer')).toHaveLength(4))
    expect(on.told.filter(one => one.t === 'answer').sort((a, b) => a.n - b.n)).toMatchObject([
      { n: 1, status: 200, json: { ok: true, project: atlas.cloudId, ref: 'spec:shop/3' } }, { n: 2, status: 403 }, { n: 3, status: 409 }, { n: 4, status: 403 },
    ])
    expect(pc.host.phoned.map(({ projectId, args }) => [projectId, args.project])).toEqual([[atlas.pcProject, atlas.pcProject]])
  })

  it('tells what happens in the missions of the projects that are in the cloud, and to nobody when nobody is there', async () => {
    expect(pc.host.following).toBeNull()
    const on = await line()
    on.says({ t: 'watch', missions: [MISSION] })
    const { of, tell } = pc.host.following!, [watcher] = of(atlas.pcProject)
    expect([[...watcher!.watchedMissions!], of('of-this-computer-only')]).toEqual([[MISSION], []])
    tell(watcher!, { type: 'mission.updated', projectId: atlas.pcProject, conversationId: MISSION, event: 'agent_stream', delta: 'Hi' })
    tell(watcher!, { type: 'mission.updated', projectId: 'of-this-computer-only', event: 'agent_stream', delta: 'secret' })
    expect(on.told.filter(({ t }) => t === 'frame')).toEqual([{ t: 'frame', frame: { type: 'mission.updated', projectId: atlas.cloudId, conversationId: MISSION, event: 'agent_stream', delta: 'Hi' } }])
    on.cut()
    expect(pc.host.following).toBeNull()
  })

  describe('whoever should not be there', () => {
    it('gets no line: one that this computer does nothing for, or that is not in the account', async () => {
      const other = await phone(server, 'Other')
      await other.letters(idOf(pc)); await pc.cloud.sync()
      // The cloud does not even carry it.
      await expect(connect('offer', other)).rejects.toThrow('device_pending')
      expect(pc.host.lines).toEqual([])
      await pc.cloud.approve(other.id, pc.cloud.view().computers.find(({ id }) => id === other.id)!.letters!)
      pc.cloud.orders.accept(other.id, false)
      expect(await connect('offer', other)).toMatchObject({ state: 'refused', code: 'not_accepted' })
      expect(pc.host.lines).toEqual([])
    })
    it('is cut at once when the person stops accepting it, and when it is removed', async () => {
      const on = await line()
      pc.cloud.orders.accept(mobile.id, false)
      expect(on.isClosed).toBe(true)
      pc.clock -= 1_000; pc.cloud.orders.accept(mobile.id, true); pc.clock += 1_000
      const again = await line('again')
      await pc.cloud.removeComputer(mobile.id)
      expect(again.isClosed).toBe(true)
      again.says({ t: 'ping', n: 1 }); await attend()
      expect([again.told.filter(({ t }) => t === 'pong'), pc.host.phoned]).toEqual([[], []])
    })
    it('does nothing with the order of another one, nor with one that was touched', async () => {
      const on = await line(), other = await phone(server, 'Other')
      await letIn(other)
      const theirs = await other.seal(idOf(pc), place(), call()), mine = await mobile.seal(idOf(pc), place(), call())
      on.says({ t: 'order', ...theirs }); on.says({ t: 'order', id: mine.id, body: `${mine.body.slice(0, -8)}AAAAAAA=` }); on.says({ t: 'order', id: theirs.id, body: mine.body })
      await attend(); await new Promise(resolve => setTimeout(resolve, 20))
      expect([pc.host.phoned, on.told.filter(({ t }) => t === 'got' || t === 'reply')]).toEqual([[], []])
    })
    it('does not do again one that was taken from the mailbox and is played over the line', async () => {
      const sealed = await mobile.seal(idOf(pc), place(), call())
      await mobile.mail(idOf(pc), sealed, 'call'); await attend()
      expect(pc.host.phoned).toHaveLength(1)
      const on = await line()
      on.says({ t: 'order', ...sealed }); await vi.waitFor(() => expect(replies(on, sealed.id)).toHaveLength(1))
      expect(pc.host.phoned).toHaveLength(1)
    })
  })

  it('keeps nothing of where this computer was when one is over, only whether it was opened and how long that took', async () => {
    const kept = (): string[] => (pc.db.prepare("SELECT reply FROM cloud_orders WHERE kind = 'connect' ORDER BY created_at").all() as Array<{ reply: string }>).map(({ reply }) => reply)
    const on = await line()
    expect(kept()).toEqual([expect.stringContaining('answer to offer')])
    on.says({ t: 'bye' })
    expect(JSON.parse(kept()[0]!)).toEqual({ v: 1, state: 'done', code: 'connected', detail: expect.stringMatching(/^\d+ ms$/) })
    // Nobody got to connect.
    pc.clock += 1_000; await connect('another')
    pc.host.lines.at(-1)!.cut()
    expect(JSON.parse(kept()[1]!)).toEqual({ v: 1, state: 'done', code: 'not_connected' })
    // Specrails is closed in the middle, and is not there to say anything.
    pc.clock += 1_000; await connect('a third'); await pc.cloud.stop()
    pc.db.prepare("UPDATE cloud_orders SET reply = @reply WHERE created_at = (SELECT MAX(created_at) FROM cloud_orders)").run({ reply: JSON.stringify({ v: 1, state: 'done', sdp: 'where it is', pass: 'p' }) })
    pc.restart()
    expect(kept().join()).not.toMatch(/sdp|where it is|answer to/)
  })

  it('looks at the mailbox closely for some minutes after one is gone: the phone that had it asks for another as soon as it is looked at again', async () => {
    const on = await line(), looks = (): number => server.requests.filter(request => request === 'GET /v1/profiles').length
    pc.watched = false
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    const looksIn = async (seconds: number): Promise<number> => { const before = looks(); for (let second = 0; second < seconds; second++) { await vi.advanceTimersByTimeAsync(1_000); await roundOver() } return looks() - before }
    void pc.cloud.start(); await looksIn(2)
    // It came, and was let in, long ago.
    pc.clock += 11 * 60_000; on.says({ t: 'ping', n: 1 }); await looksIn(16)
    expect(await looksIn(30)).toBeLessThanOrEqual(3)
    on.says({ t: 'bye' }); await looksIn(16)
    expect(await looksIn(30)).toBeGreaterThanOrEqual(8)
    pc.clock += 11 * 60_000; await looksIn(16)
    expect(await looksIn(30)).toBeLessThanOrEqual(3)
    void pc.cloud.stop(); vi.useRealTimers()
  })

  it('closes them all when the person signs out, and when Specrails closes', async () => {
    const on = await line()
    await pc.cloud.signOut(true)
    expect(on.isClosed).toBe(true)
  })
  it('closes them when Specrails closes', async () => { const on = await line(); void pc.cloud.stop(); expect(on.isClosed).toBe(true) })
})

describe('how long each one is there', () => {
  let at: number, letIn: Set<string>, peers: Array<PeerHears & { closed_: boolean; told: ComputerSays[] }>, links: ReturnType<typeof createLiveLinks>, orders: string[], reads: Array<() => void>
  beforeEach(() => {
    at = 1_000_000; letIn = new Set(['a', 'b', 'c', 'd']); peers = []; orders = []; reads = []
    links = createLiveLinks({
      now: () => at, isLetIn: id => letIn.has(id), changed: () => undefined, order: (_link, { id }) => { orders.push(id) },
      read: () => new Promise(resolve => { reads.push(() => resolve({ status: 200, json: null })) }),
      async answer(_offer, hears) { const one = { ...hears, closed_: false, told: [] as ComputerSays[] }; peers.push(one); const peer: LivePeer = { send: text => { one.told.push(JSON.parse(text) as ComputerSays) }, close: () => { one.closed_ = true } }; return { sdp: 'here', peer } },
    })
  })
  afterEach(() => links.stop())
  const open = async (id = 'a'): Promise<(typeof peers)[number]> => { const { state, pass } = await links.open(id, 'offer'); expect(state).toBe('done'); const one = peers.at(-1)!; one.said(JSON.stringify({ t: 'hello', pass })); expect(one.told.splice(0)).toEqual([{ t: 'welcome' }]); return one }

  it('closes one that does not connect, and one that says nothing any more', async () => {
    await links.open('a', 'offer')
    at += LIVE_LIMITS.connectMs; links.look(); expect(peers[0]!.closed_).toBe(false)
    at += 1; links.look(); expect(peers[0]!.closed_).toBe(true)
    const one = await open()
    at += LIVE_LIMITS.silentMs; one.said('{"t":"ping","n":1}'); at += LIVE_LIMITS.silentMs; links.look()
    expect([one.closed_, one.told]).toEqual([false, [{ t: 'pong', n: 1 }]])
    at += 1; links.look()
    expect([one.closed_, links.isAny()]).toEqual([true, false])
  })
  it('has two of a phone, and the one before gives way; and so many in all', async () => {
    const [first, second] = [await open(), await open()]
    at += 1; second.said('{"t":"ping","n":1}')
    await open()
    expect([first.closed_, second.closed_]).toEqual([true, false])
    for (const id of ['b', 'b', 'c', 'c', 'd', 'd']) await open(id)
    expect(links.now()).toHaveLength(LIVE_LIMITS.links)
  })
  it('answers a phone that asks for too many with a no, and not the others', async () => {
    for (let time = 0; time < LIVE_LIMITS.opensPerMinute; time++) await links.open('a', 'offer')
    expect([await links.open('a', 'offer'), (await links.open('b', 'offer')).state]).toMatchObject([{ state: 'refused', code: 'too_many' }, 'done'])
    at += 61_000
    expect((await links.open('a', 'offer')).state).toBe('done')
  })
  it('closes one that says what no phone says, too much at once or too many things', async () => {
    for (const text of ['hello', '{"t":"shell","run":"ls"}', '[]', 'x'.repeat(LIVE_LIMITS.fromPhone + 1), '{"type":"__chunk","g":1,"i":4,"n":9,"d":"x"}']) { const one = await open(); one.said(text); expect([text.slice(0, 20), one.closed_]).toEqual([text.slice(0, 20), true]); at += 61_000 }
    const one = await open()
    for (let time = 0; time <= LIVE_LIMITS.framesPerMinute; time++) one.said('{"t":"ping","n":1}')
    expect(one.closed_).toBe(true)
  })
  it('listens to nothing until it says the word that it was sent sealed, which is good once', async () => {
    const words = [JSON.stringify({ t: 'hello', pass: 'x'.repeat(43) }), '{"t":"hello","pass":""}', '{"t":"order","id":"1","body":"x"}', '{"t":"read","n":1,"profile":"p","project":"q","slug":"s","tool":"t","args":{}}', '{"t":"ping","n":1}']
    for (const text of words) { await links.open('a', 'offer'); const one = peers.at(-1)!; one.said(text); expect([text, one.closed_, one.told]).toEqual([text, true, []]) }
    const { pass } = await links.open('b', 'offer'), other = await open('b')
    other.said(JSON.stringify({ t: 'hello', pass }))
    expect([other.closed_, orders, reads]).toEqual([true, [], []])
  })
  it('hears nothing after it says goodbye', async () => {
    const one = await open()
    one.said('{"t":"bye"}'); one.said('{"t":"order","id":"1","body":"x"}')
    expect([one.closed_, orders]).toEqual([true, []])
  })
  it('remembers when a phone was heard and what it had on its screen, also once its line is over, until it is not listened to any more', async () => {
    expect(links.heard('a')).toBeNull()
    const one = await open(), began = at
    at += 5_000; one.said(JSON.stringify({ t: 'watch', missions: [MISSION] })); at += 5_000; one.said('{"t":"ping","n":1}'); at += 5_000
    // It is over, and nobody was there by then.
    one.said('{"t":"bye"}')
    expect(links.heard('a')).toEqual({ at: began + 10_000, askedAt: began, isShowing: true, missions: new Map([[MISSION, began + 10_000]]) })
    const other = await open(); at += 1_000
    for (let number = 0; number < 60; number++) other.said(JSON.stringify({ t: 'watch', missions: [`m${number}`] }))
    other.said(JSON.stringify({ t: 'watch', missions: [] }))
    expect([links.heard('a')!.missions.size, links.heard('a')!.missions.has('m59'), links.heard('a')!.isShowing, links.heard('b')]).toEqual([50, true, false, null])
    links.close('a'); expect(links.heard('a')).toBeNull()
    // It asks for one, and has not said anything over it.
    await links.open('b', 'offer'); letIn.delete('c'); await links.open('c', 'offer')
    expect([links.heard('b'), links.heard('c')]).toEqual([{ at: -Infinity, askedAt: at, isShowing: false, missions: new Map() }, null])
  })
  it('reads a few things at once', async () => {
    const one = await open()
    for (let n = 0; n <= LIVE_LIMITS.readsAtOnce; n++) one.said(JSON.stringify({ t: 'read', n, profile: 'p', project: 'q', slug: 's', tool: 't', args: {} }))
    expect([reads.length, one.told]).toEqual([LIVE_LIMITS.readsAtOnce, [{ t: 'answer', n: LIVE_LIMITS.readsAtOnce, status: 429, json: { error: 'too_many' } }]])
  })
  it('sends a long answer compressed', async () => {
    const told: ComputerSays[] = [], long = { ok: true, text: 'the agent said '.repeat(10_000) }
    let says = (_text: string): void => undefined
    links.stop()
    links = createLiveLinks({ now: () => at, isLetIn: () => true, changed: () => undefined, order: () => undefined, read: async () => ({ status: 200, json: long }), answer: async (_offer, hears) => { says = hears.said; return { sdp: 'here', peer: { send: text => { told.push(JSON.parse(text) as ComputerSays) }, close: () => undefined } } } })
    const { pass } = await links.open('a', 'offer')
    says(JSON.stringify({ t: 'hello', pass })); says(JSON.stringify({ t: 'read', n: 7, profile: 'p', project: 'q', slug: 's', tool: 't', args: {} }))
    await vi.waitFor(() => expect(told.at(-1)).toMatchObject({ t: 'answer', n: 7, status: 200 }))
    const { packed } = told.at(-1) as { packed: string }
    expect([packed.length < 2_000, JSON.parse(gunzipSync(Buffer.from(packed, 'base64')).toString('utf8'))]).toEqual([true, long])
  })
  it('tells nothing more to one that is not let in any more', async () => {
    const one = await open()
    letIn.delete('a'); links.news()
    expect([one.told, one.closed_, (await links.open('a', 'offer')).code]).toEqual([[], true, 'not_accepted'])
  })
})
