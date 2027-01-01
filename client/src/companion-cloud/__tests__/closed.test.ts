import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { V2_TOOLS } from '../../../../server/mcp/v2/tools'
import { READS } from '../answers'
import { ORDER_KINDS } from '../../../../server/modules/cloud-profiles/domain/orders'
import { createAccount, PROFILE_ID } from './account'
import { createBrowser } from './browser'
import { documentName } from '../../../../server/modules/cloud-profiles/domain/contract'
import { agentsOf, ATLAS, atlas, brisa, LAPTOP, LOGIN_MISSION, NOW, plansOf, STUDIO } from './documents'
import { letIn, openPhone, readingPhone, type Phone } from './phone'

// The tools that are not in this page need it to be listed.
vi.mock('../stand-ins/databases', async actual => ({ ...await actual<object>(), WEBHOOK_EVENTS: [] }))

/** What each call would be about, so that nothing stops it but the door. */
const TARGETS = {
  ref: 'spec:atlas/2', refs: ['spec:atlas/2'], project: 'atlas', query: 'login', title: 'New', body: 'New', message: 'Go', until: '2026-04-01T00:00:00Z', offerId: 'open', cardId: 'x', patch: { title: 'New' }, confirm: 'token', name: 'New', path: '/tmp/x', url: 'https://example.com',
  id: 'x', provider: 'claude', model: 'opus', key: 'x', value: 'x',
}
const RECORD_OPS = ['', 'state', 'summaries', 'rails', 'archived_rails', 'chains', 'start', 'answer', 'deliver', 'save', 'stop', 'resume', 'retry', 'review', 'amend', 'merge', 'merge_state', 'take_over', 'launch_chain', 'chain', 'history', 'set_rules', 'commands', 'anything']
/** What offers something to do, wherever it is. */
function offersIn(value: unknown, at = ''): string[] {
  if (value === null || typeof value !== 'object') return []
  return Object.entries(value).flatMap(([name, inside]) => [...(['offers', 'recommended', 'choices', 'next', 'call', 'ask', 'resend', 'confirmToken', 'menuOther'].includes(name) ? [`${at}/${name}`] : []), ...offersIn(inside, `${at}/${name}`)])
}

describe('a door whose tools only read', () => {
  let phone: Phone & { db: { rows(name: string): unknown[] } }, requests: Array<{ method: string; path: string }>
  const storage = vi.fn()
  beforeAll(async () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
    // Nothing that was opened is left where any script of the page can read it later.
    for (const name of ['localStorage', 'sessionStorage']) vi.stubGlobal(name, new Proxy({}, { get: storage, set: storage, has: storage, ownKeys: storage }))
    const documents = atlas(), login = documentName(ATLAS, `mission/${LOGIN_MISSION}` as never)
    documents[login] = { ...documents[login] as object, usage: { [LAPTOP]: { workedMs: 1, spentUsd: 0.5, turns: 1, agents: agentsOf(30) } } }
    const read = await readingPhone({ ...documents, ...brisa(), [`computer/${LAPTOP}`]: { app: '5.0.0', accepts: [], projects: [ATLAS], plans: plansOf(41) } })
    phone = read.phone as typeof phone; requests = read.account.requests
  })
  afterAll(() => { expect(storage).not.toHaveBeenCalled(); vi.unstubAllGlobals(); vi.useRealTimers() })

  const calls = V2_TOOLS.flatMap(({ name, actions }) => Object.keys(actions).flatMap(action => name === 'specrails_specs' && action === 'record' ? RECORD_OPS.map(op => ({ name, action, op })) : [{ name, action, op: undefined as string | undefined }]))
  it('knows every tool of the server', () => { expect(calls.length).toBeGreaterThan(150) })

  it.each(calls.map(call => [`${call.name} ${call.action} ${call.op ?? ''}`.trim(), call] as const))('%s', async (_call, { name, action, op }) => {
    const before = JSON.stringify([requests, phone.db.rows('records'), phone.db.rows('own'), phone.db.rows('orders')]), isRead = !!READS[name]?.includes(action) && (op === undefined || ['', 'state', 'summaries', 'rails', 'archived_rails', 'chains'].includes(op))
    const ref = name === 'specrails_missions' ? `mission:${LOGIN_MISSION}` : name === 'specrails_inbox' ? 'inbox:11111111-1111-4111-8111-111111111111:stopped:4' : name === 'specrails_projects' ? 'project:atlas' : TARGETS.ref
    const args = { ...TARGETS, ref, action, options: op ? { op } : {} }
    const { status, json } = await phone.ask('POST', `/v1/mcp/${name}`, isRead ? { action, ref, project: name === 'specrails_overview' && action === 'app' ? undefined : 'atlas', query: 'login', options: args.options } : args)
    if (isRead) {
      expect({ status, json }).toMatchObject({ status: 200, json: { v: 2, ok: true } })
      expect(offersIn(json)).toEqual([])
    } else expect({ status, json }).toMatchObject({ status: 409, json: { v: 2, ok: false, error: { code: 'not_available', retryable: false } } })
    expect(JSON.stringify([requests, phone.db.rows('records'), phone.db.rows('own'), phone.db.rows('orders')])).toBe(before)
  })

  it.each([['POST', '/v1/devices/x/revoke'], ['GET', '/v1/projects'], ['DELETE', '/v1/mcp/specrails_specs'], ['GET', '/v1/mcp/specrails_specs'], ['POST', '/v1/mcp/other'], ['POST', '/v1/mcp/__proto__'], ['POST', '/v1/mcp/specrails_constructor'], [undefined, undefined],])('refuses %s %s', async (method, path) => {
    expect(await phone.ask(method as string, path as string, { action: 'list' })).toMatchObject({ status: 409, json: { error: { code: 'not_available' } } })
  })

  it('announces what it answers, and no more', async () => {
    const { status, json } = await phone.ask('GET', '/v1/capabilities')
    expect({ status, json }).toEqual({ status: 200, json: { protocolVersion: 5, features: {
      source: 'cloud', missions: true, missionControl: false, missionQueue: false, missionProcesses: false, repositories: true, codeExplorer: false, missionImages: true, mcp: {
        specrails_overview: ['app', 'project'], specrails_inbox: ['list', 'open'], specrails_projects: ['list', 'get', 'repositories'], specrails_specs: ['list', 'get', 'search', 'trash', 'record'], specrails_missions: ['list', 'get', 'search', 'usage'], specrails_insights: ['spend', 'usage', 'quota'],
      },
      // Everything that controls a paired Desktop stays out: what can be asked has its own calls.
      orders: [...ORDER_KINDS],
    } } })
  })

  it.each([['a frame that is not one', 'not json'], ['a list', '[]'], ['a type that nobody knows', '{"type":"other"}']])('takes no notice of %s', async (_what, frame) => {
    const before = phone.frames.length
    phone.door.send(frame)
    phone.door.send('{"type":"subscribe","topics":["inbox"],"projects":[]}')
    phone.door.send('{"type":"watch_missions","conversationIds":["x"]}')
    phone.door.send('{"type":"ping","t":7}')
    await vi.waitFor(() => expect(phone.frames).toHaveLength(before + 1))
    expect(phone.frames.at(-1)).toEqual({ type: 'pong', t: 7 })
  })

  it('answers whoever asks, however long what they ask is', async () => {
    const text = 'x'.repeat(300_000)
    expect(await phone.ask('POST', '/v1/orders', { to: STUDIO, project: ATLAS, item: `mission/${LOGIN_MISSION}`, kind: 'mission.send', seen: 'm2', text })).toMatchObject({ status: expect.any(Number), json: { error: expect.any(String) } })
    expect(await phone.ask('GET', `/v1/${text}`)).toMatchObject({ status: 409, json: { error: { code: 'not_available' } } })
  })

  it('takes a body that is not one for an empty one', async () => {
    for (const body of [null, 'x', [], { action: 7 }, { action: 'list', options: 'x', filter: 7 }]) expect((await phone.ask('POST', '/v1/mcp/specrails_specs', body)).status).toBeLessThan(500)
  })
})

/** What each kind would carry, with nothing missing. */
const ORDERS = ORDER_KINDS.map(kind => ({ kind, item: kind.startsWith('chain.') ? 'chain/K1' : kind.startsWith('mission.') ? `mission/${LOGIN_MISSION}` : 'spec/2', to: STUDIO, project: ATLAS, seen: 'x'.repeat(43), change: 'A1', card: 'm2:options:0', accept: true, acceptFindings: [], text: 'Go', answer: 0 }))
const WRITES = /^(?!GET )/

describe('what leaves this page', () => {
  it('is, of what changes something, only signing in and out and the orders', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { account, phone } = await readingPhone({ ...atlas(), [`computer/${STUDIO}`]: { app: '4.2.0', accepts: [], projects: [ATLAS] } }), wrote = (): string[] => account.requests.map(({ method, path }) => `${method} ${path}`).filter(line => WRITES.test(line))
    const me = account.phone().id
    expect(wrote()).toEqual(['POST /auth/token'])
    // That computer takes nothing from this phone: nothing of all this leaves.
    for (const body of [...ORDERS, {}, null, [], 'x']) expect((await phone.ask('POST', '/v1/orders', body)).status).toBeGreaterThanOrEqual(400)
    for (const [method, path] of [['PUT', '/v1/orders'], ['DELETE', '/v1/orders/x'], ['POST', '/v1/orders/x'], ['POST', '/v1/orders/x/cancel'], ['POST', '/v1/orders/x/answer'], ['GET', '/v1/orders/x/cancel'], ['POST', '/v1/ordersx']] as const) expect((await phone.ask(method, path, {})).status).toBeGreaterThanOrEqual(400)
    expect(wrote()).toEqual(['POST /auth/token'])

    await account.write(account.profiles.get(PROFILE_ID)!, `computer/${STUDIO}`, { app: '4.2.0', accepts: [me], projects: [ATLAS] })
    await phone.door.refresh()
    expect((await phone.ask('POST', '/v1/orders', ORDERS[0])).status).toBe(200)
    const [id] = account.mail.keys()
    expect((await phone.ask('POST', `/v1/orders/${id}/cancel`)).status).toBe(200)
    await phone.door.signOut()
    expect(wrote()).toEqual(['POST /auth/token', 'POST /orders', `DELETE /orders/${id}`, `DELETE /devices/${me}`])
    // The computer is the only one that can read it, and nothing else of it leaves.
    const [{ body }] = account.requests.filter(({ method, path }) => method === 'POST' && path === '/orders')
    expect(Object.keys(body as object).sort()).toEqual(['body', 'expiresInMs', 'id', 'to', 'urgent'])
  })

  it('is also, once the person turns them on, how the computers may tell this phone something: that, and taking it back', async () => {
    const account = await createAccount(), browser = createBrowser(), phone = await openPhone(account, { browser }), wrote = (): string[] => account.requests.map(({ method, path }) => `${method} ${path}`).filter(line => WRITES.test(line))
    account.knows(['orders', 'keys', 'phones', 'notices'])
    await account.profile('Work', atlas())
    await letIn(account, phone)
    await browser.settled()
    expect(wrote()).toEqual(['POST /auth/token'])
    expect(await phone.door.setNotices('{"on":true}')).toBe('done')
    expect(await phone.door.setNotices('{"on":false}')).toBe('done')
    expect(wrote()).toEqual(['POST /auth/token', 'POST /notices', 'DELETE /notices'])
    // Each box is only for its computer, and the server can use none of the passes.
    const { boxes, passes, ...more } = account.requests.find(({ method, path }) => method === 'POST' && path === '/notices')!.body as unknown as { boxes: object[]; passes: object[] }
    expect([more, boxes.map(box => Object.keys(box).sort()), new Set(passes.flatMap(pass => Object.keys(pass)))]).toEqual([{}, [['body', 'to']], new Set(['from', 'body'])])
    expect([new Set(passes.map(pass => atob((pass as { body: string }).body).length)), new Set(boxes.map(box => atob((box as { body: string }).body).length))]).toEqual([new Set([540]), new Set([2145])])
    // Nothing of it is asked for through the tools or the frames of the app.
    for (const [method, path] of [['POST', '/v1/notices'], ['DELETE', '/v1/notices'], ['GET', '/v1/notices']] as const) expect(await phone.ask(method, path, {})).toMatchObject({ status: 409 })
    expect(wrote()).toHaveLength(3)
  })

  it('has no orders with a server that does not carry them, until it does', async () => {
    let clock = NOW
    const account = await createAccount(), phone = await openPhone(account, { now: () => clock })
    account.knows(undefined)
    await account.profile('Work', atlas())
    await letIn(account, phone)
    expect((await phone.ask('GET', '/v1/capabilities')).json).not.toHaveProperty('features.orders')
    expect(await phone.ask('POST', '/v1/orders', ORDERS[0])).toEqual({ status: 409, json: { error: 'not_yet' } })
    expect((await phone.ask('GET', `/v1/orders/about?project=${ATLAS}&item=spec/6`)).json).toMatchObject({ can: [], orders: [] })
    expect(account.requests.filter(({ path }) => path.startsWith('/orders'))).toEqual([])
    account.knows(['orders'])
    // The page stays open for days. The clock of the phone was wrong, and is put back.
    clock -= 5 * 3_600_000
    await phone.door.refresh()
    expect((await phone.ask('GET', '/v1/capabilities')).json).toHaveProperty('features.orders')
  })

  it('goes on the same with a server that carries no notices, or carries them no more', async () => {
    let clock = NOW
    const account = await createAccount(), phone = await openPhone(account, { now: () => clock })
    await account.profile('Work', atlas())
    await letIn(account, phone)
    for (const more of [['notices'], [], ['notices', 'something newer']]) {
      account.knows(['orders', 'keys', 'phones', ...more])
      clock += 3_600_000
      await phone.door.refresh()
      expect(phone.state()).toMatchObject({ session: 'in', reading: 'ready', offline: false, syncedAt: new Date(clock).toISOString() })
    }
  })
})
