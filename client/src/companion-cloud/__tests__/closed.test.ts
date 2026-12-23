import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { V2_TOOLS } from '../../../../server/mcp/v2/tools'
import { READS, type Acts } from '../answers'
import { atlas, brisa, LOGIN_MISSION, NOW } from './documents'
import { readingPhone, type Phone } from './phone'

// The tools that are not in this page need it to be listed.
vi.mock('../stand-ins/databases', async actual => ({ ...await actual<object>(), WEBHOOK_EVENTS: [] }))

/** What each call would be about, so that nothing stops it but the door. */
const TARGETS = {
  ref: 'spec:atlas/2', refs: ['spec:atlas/2'], project: 'atlas', query: 'login', title: 'New', body: 'New', message: 'Go', until: '2026-04-01T00:00:00Z', offerId: 'open', cardId: 'x', patch: { title: 'New' }, confirm: 'token', name: 'New', path: '/tmp/x', url: 'https://example.com',
  id: 'x', provider: 'claude', model: 'opus', key: 'x', value: 'x',
}
const RECORD_OPS = ['', 'state', 'summaries', 'rails', 'chains', 'start', 'answer', 'deliver', 'save', 'stop', 'resume', 'review', 'amend', 'merge', 'merge_state', 'take_over', 'launch_chain', 'chain', 'history', 'set_rules', 'commands', 'anything']
/** What offers something to do, wherever it is. */
function offersIn(value: unknown, at = ''): string[] {
  if (value === null || typeof value !== 'object') return []
  return Object.entries(value).flatMap(([name, inside]) => [...(['offers', 'recommended', 'choices', 'next', 'call', 'ask', 'resend', 'confirmToken', 'menuOther'].includes(name) ? [`${at}/${name}`] : []), ...offersIn(inside, `${at}/${name}`)])
}

describe('a door that only reads', () => {
  let phone: Phone & { db: { rows(name: string): unknown[] } }, requests: Array<{ method: string; path: string }>
  const storage = vi.fn()
  beforeAll(async () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
    // Nothing that was opened is left where any script of the page can read it later.
    for (const name of ['localStorage', 'sessionStorage']) vi.stubGlobal(name, new Proxy({}, { get: storage, set: storage, has: storage, ownKeys: storage }))
    const read = await readingPhone({ ...atlas(), ...brisa() })
    phone = read.phone as typeof phone; requests = read.account.requests
  })
  afterAll(() => { expect(storage).not.toHaveBeenCalled(); vi.unstubAllGlobals(); vi.useRealTimers() })

  const calls = V2_TOOLS.flatMap(({ name, actions }) => Object.keys(actions).flatMap(action => name === 'specrails_specs' && action === 'record' ? RECORD_OPS.map(op => ({ name, action, op })) : [{ name, action, op: undefined as string | undefined }]))
  it('knows every tool of the server', () => { expect(calls.length).toBeGreaterThan(150) })

  it.each(calls.map(call => [`${call.name} ${call.action} ${call.op ?? ''}`.trim(), call] as const))('%s', async (_call, { name, action, op }) => {
    const before = JSON.stringify([requests, phone.db.rows('records'), phone.db.rows('own')]), isRead = !!READS[name]?.includes(action) && (op === undefined || ['', 'state', 'summaries', 'rails', 'chains'].includes(op))
    const ref = name === 'specrails_missions' ? `mission:${LOGIN_MISSION}` : name === 'specrails_inbox' ? 'inbox:11111111-1111-4111-8111-111111111111:stopped:4' : name === 'specrails_projects' ? 'project:atlas' : TARGETS.ref
    const args = { ...TARGETS, ref, action, options: op ? { op } : {} }
    const { status, json } = await phone.ask('POST', `/v1/mcp/${name}`, isRead ? { action, ref, project: name === 'specrails_overview' && action === 'app' ? undefined : 'atlas', query: 'login', options: args.options } : args)
    if (isRead) {
      expect({ status, json }).toMatchObject({ status: 200, json: { v: 2, ok: true } })
      expect(offersIn(json)).toEqual([])
    } else expect({ status, json }).toMatchObject({ status: 409, json: { v: 2, ok: false, error: { code: 'not_available', retryable: false } } })
    expect(JSON.stringify([requests, phone.db.rows('records'), phone.db.rows('own')])).toBe(before)
  })

  it.each([['POST', '/v1/devices/x/revoke'], ['GET', '/v1/projects'], ['DELETE', '/v1/mcp/specrails_specs'], ['GET', '/v1/mcp/specrails_specs'], ['POST', '/v1/mcp/other'], ['POST', '/v1/mcp/__proto__'], ['POST', '/v1/mcp/specrails_constructor'], [undefined, undefined], ['GET', '/v1/projects/11111111-1111-4111-8111-111111111111/missions/x/attachments/y']])('refuses %s %s', async (method, path) => {
    expect(await phone.ask(method as string, path as string, { action: 'list' })).toMatchObject({ status: 409, json: { error: { code: 'not_available' } } })
  })

  it('announces what it answers, and no more', async () => {
    const { status, json } = await phone.ask('GET', '/v1/capabilities')
    expect({ status, json }).toEqual({ status: 200, json: { protocolVersion: 5, features: {
      source: 'cloud', missions: true, missionControl: false, missionQueue: false, missionProcesses: false, repositories: true, codeExplorer: false, missionImages: false, mcp: {
        specrails_overview: ['app', 'project'], specrails_inbox: ['list', 'open'], specrails_projects: ['list', 'get', 'repositories'], specrails_specs: ['list', 'get', 'search', 'trash', 'record'], specrails_missions: ['list', 'get', 'search'], specrails_insights: ['spend'],
      },
    } } })
  })

  it.each([['a frame that is not one', 'not json'], ['a list', '[]'], ['a type that nobody knows', '{"type":"other"}'], ['one that is too long', JSON.stringify({ type: 'rpc', id: 'long', method: 'GET', path: '/v1/capabilities', body: 'x'.repeat(300_000) })]])('takes no notice of %s', async (_what, frame) => {
    const before = phone.frames.length
    phone.door.send(frame)
    phone.door.send('{"type":"subscribe","topics":["inbox"],"projects":[]}')
    phone.door.send('{"type":"watch_missions","conversationIds":["x"]}')
    phone.door.send('{"type":"ping","t":7}')
    await vi.waitFor(() => expect(phone.frames).toHaveLength(before + 1))
    expect(phone.frames.at(-1)).toEqual({ type: 'pong', t: 7 })
  })

  it('takes a body that is not one for an empty one', async () => {
    for (const body of [null, 'x', [], { action: 7 }, { action: 'list', options: 'x', filter: 7 }]) expect((await phone.ask('POST', '/v1/mcp/specrails_specs', body)).status).toBeLessThan(500)
  })
})

describe('what the person can do from here, when there is something', () => {
  it('is looked for before the tools, and announced', async () => {
    const start = vi.fn(async () => ({ status: 200, json: { v: 2, ok: true, summary: 'asked' } })), update = vi.fn(async () => ({ status: 200, json: { v: 2, ok: true } }))
    const acts: Acts = { 'specrails_specs record start': start, 'specrails_specs update': update }, { phone } = await readingPhone(atlas(), { acts })
    expect((await phone.ask('GET', '/v1/capabilities')).json).toMatchObject({ features: { specOps: ['start'], mcp: { specrails_specs: ['list', 'get', 'search', 'trash', 'record', 'update'] } } })
    expect(await phone.tool('specs', { action: 'record', ref: 'spec:atlas/6', options: { op: 'start' }, lang: 'es' })).toMatchObject({ status: 200, json: { summary: 'asked' } })
    expect(start).toHaveBeenCalledExactlyOnceWith({ action: 'record', ref: 'spec:atlas/6', options: { op: 'start' }, lang: 'es' })
    expect(await phone.tool('specs', { action: 'record', ref: 'spec:atlas/6', options: { op: 'stop' } })).toMatchObject({ status: 409 })
    expect(await phone.tool('specs', { action: 'record', ref: 'spec:atlas/6' })).toMatchObject({ status: 200, json: { ok: true } })
    expect(update).not.toHaveBeenCalled()
  })
})
