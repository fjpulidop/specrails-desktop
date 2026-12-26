import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../../../auth', async (original) => ({ ...await original<object>(), loadOrGenerateToken: () => 'v2-spec-agree-test-token' }))
import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import type { Request, Response } from 'express'
import { createHarness, call, type Harness } from '../__fixtures__/harness'
import { matchesPointer } from '../__fixtures__/untrusted-pointer'
import { registerV2Surface } from '../index'
import { startDesktop, type FakeDesktop } from './__fixtures__/wp2-desktop'

// The yes of the person to an Intent, given through their own assistant or their phone: they are asked with all that it
// takes with it, and it is to that and to nothing else.

const CARD = '/projects/p1/tickets/7', PLAN = '/projects/p1/spec-chains/K1'
const foreseen = (over: Record<string, unknown> = {}) => ({
  version: 'v1', specs: [{ id: 7, title: 'Export the customers', outcome: 'A file with every customer is downloaded.', criteria: [{ id: 'C1', text: 'There is an Export button.', shown: 'On the page of customers' }, { id: 'C2', text: 'Commas separate the columns.', recommended: true }],
    decisions: [{ id: 'D1', text: 'It takes every customer.' }, { id: 'D2', text: 'It is a spreadsheet.', turned: true }] }],
  took: [{ spec: 7, question: 'What separates the columns?', answer: 'Commas' }], careful: ['A comma inside a name'], setAside: ['For whom is the button?'], ...over,
})
const spec = (state: string, over: Record<string, unknown> = {}) => ({ record: { id: 7, state }, persisted: true, summary: { id: 7, state, criteria: { total: 2 }, ...(state === 'intent' ? { missing: [], intent: { stage: 'ready', version: 'v1' } } : {}) }, rules: {}, changed: [], kept: null, ...over })
const refused = (error: string, more: object = {}) => (_req: Request, res: Response) => { res.status(409).json({ error, detail: 'raw', ...more }) }

let h: Harness, desktop: FakeDesktop, client: Client
beforeEach(async () => {
  h = createHarness({ projects: [{ id: 'p1', slug: 'shop-api', name: 'Shop API', path: '/tmp/v2-shop-api' }] })
  desktop = await startDesktop(h)
  desktop.on('GET', new RegExp(`^(${CARD}/record|${PLAN})/agree\\?`), foreseen())
  desktop.on('GET', `${CARD}/build/commands`, { commands: [] })
  desktop.on('GET', `${PLAN}/commands`, { commands: [] })
  desktop.on('POST', `${CARD}/record/agree`, spec('building', { agreed: { then: 'alone', via: 'mcp', at: 'now' }, started: { mode: 'alone', conversationId: 'c-9' }, took: foreseen().took, careful: [], setAside: [], undoable: true }))
  registerV2Surface(h.server, h.ctx, { inApp: false })
  client = await h.connect()
})
afterEach(async () => { await client.close(); await desktop.close() })

const record = async (options: Record<string, unknown>, args: Record<string, unknown> = {}) => (await call(client, 'specrails_specs', { action: 'record', ...(String(options.op).endsWith('_chain') ? { project: 'shop-api' } : { ref: 'spec:shop-api/7' }), options, ...args })).envelope
const writes = () => desktop.calls.filter(({ method }) => method !== 'GET').map(({ path, body }) => ({ path, body }))
/** Asked, and then the person's yes. */
const agreed = async (options: Record<string, unknown>) => {
  const asked = await record(options)
  expect(asked.error, JSON.stringify(asked)).toMatchObject({ code: 'confirmation_required' })
  return { preview: asked.error.preview as { effect: string; version: string }, done: await record(options, { confirm: asked.error.confirmToken }) }
}

describe('the yes of the person to an Intent', () => {
  it('is asked with all that goes with it, and is to that one', async () => {
    const { preview, done } = await agreed({ op: 'agree', then: 'alone' })
    expect(preview.version).toBe('v1')
    expect(preview.effect.split('\n')).toEqual([
      expect.stringContaining('spec:shop-api/7'), '“Export the customers”: A file with every customer is downloaded.',
      '- There is an Export button. (On the page of customers)', '- Commas separate the columns. [from the recommended answer]',
      '- It takes every customer. [decided by the agent]', '- It is a spreadsheet.',
      expect.stringContaining('What separates the columns? → Commas'), 'Careful: A comma inside a name', expect.stringContaining('For whom is the button?'), 'You can take it back while nothing has been built.',
    ])
    expect(writes()).toEqual([{ path: `${CARD}/record/agree`, body: { then: 'alone', seen: 'v1' } }])
    expect(done).toMatchObject({ ok: true, summary: 'spec:shop-api/7 is saved, and it is being built by itself.', refs: { spec: 'spec:shop-api/7', mission: 'mission:c-9' }, data: { agreed: { then: 'alone' }, started: { mode: 'alone' }, took: [{ answer: 'Commas' }], kept: null, undoable: true } })
    expect(done.state.offers.map(({ id }: { id: string }) => id)).toEqual(['state', 'undo', 'open'])
  })

  it('is asked again when the Intent is another one by then, before the write or during it', async () => {
    const asked = await record({ op: 'agree', then: 'save' })
    desktop.on('GET', new RegExp(`^${CARD}/record/agree\\?`), foreseen({ version: 'v2', took: [] }))
    expect((await record({ op: 'agree', then: 'save' }, { confirm: asked.error.confirmToken })).error).toMatchObject({ code: 'stale', preview: { version: 'v2' } })
    expect(writes()).toEqual([])
    desktop.on('POST', `${CARD}/record/agree`, refused('changed-since'))
    expect((await agreed({ op: 'agree', then: 'save' })).done.error).toMatchObject({ code: 'stale', confirmToken: expect.any(String) })
  })

  it('is given knowing what it starts without, and what it waits for', async () => {
    const commands = [{ hash: 'h1', kind: 'proof', repositoryId: 'r', command: 'npm', args: ['run', 'import'] }]
    desktop.on('GET', new RegExp(`^${CARD}/record/agree\\?`), foreseen({ unread: true, needs: { commands, place: { running: 2, most: 2 }, limit: { error: 'daily_budget_exceeded' } } }))
    desktop.on('GET', `${CARD}/build/commands`, { commands })
    desktop.on('POST', `${CARD}/record/agree`, spec('building', { started: { mode: 'alone' }, queued: true, took: [], careful: [], setAside: [] }))
    const { preview, done } = await agreed({ op: 'agree', then: 'alone', engine: { provider: 'codex' } })
    for (const said of ['npm run import', '2 of 2', 'spend limit', 'has been read yet']) expect(preview.effect).toContain(said)
    expect(writes()).toEqual([{ path: `${CARD}/record/agree`, body: { then: 'alone', seen: 'v1', decided: true, engine: { provider: 'codex' } } }])
    expect(done).toMatchObject({ summary: expect.stringContaining('waits for its turn'), data: { queued: true, notAccepted: commands }, warnings: [expect.any(String)] })
  })

  it('says how it went when it could not start, and when it is still being read', async () => {
    desktop.on('POST', `${CARD}/record/agree`, spec('saved', { notStarted: { mode: 'live', reason: 'Nothing is committed yet.' }, took: [], careful: [], setAside: [] }))
    expect((await agreed({ op: 'agree', then: 'live' })).done).toMatchObject({ summary: 'spec:shop-api/7 is saved, but it could not start: Nothing is committed yet.', data: { notStarted: { mode: 'live' } } })
    desktop.on('POST', `${CARD}/record/agree`, spec('intent', { kept: { then: 'live' }, took: [], careful: [], setAside: [] }))
    const { done } = await agreed({ op: 'agree', then: 'live' })
    expect(done).toMatchObject({ summary: expect.stringContaining('still being read'), data: { kept: { then: 'live' } } })
    // It can be taken back while it waits.
    expect(done.state.offers.map(({ id }: { id: string }) => id)).toContain('undo')
  })

  it.each([['network', 'it is read again by itself'], ['signin', 'once they have signed in']] as const)('says that the yes stays given when what reads it is away: %s', async (why, said) => {
    const kept = { then: 'live', why, again: '2026-07-22T10:05:00.000Z' }
    desktop.on('POST', `${CARD}/record/agree`, spec('intent', { kept, took: [], careful: [], setAside: [] }))
    expect((await agreed({ op: 'agree', then: 'live' })).done).toMatchObject({ summary: expect.stringContaining(said), data: { kept } })
  })

  it('that waited and did not go ahead is told, of a Spec and of a plan, with the gesture to give it again', async () => {
    const lapsed = { then: 'live', why: 'changed', at: '2026-07-22T10:05:00.000Z' }, why = 'Your yes did not go ahead: it has changed since you gave it. Read it again and decide.'
    const read = spec('intent', { lapsed })
    desktop.on('GET', `${CARD}/record`, { ...read, summary: { ...read.summary, lapsed } })
    expect(await record({}, { options: undefined })).toMatchObject({ data: { lapsed }, state: { recommended: 'agree.live', hold: { kind: 'intent', code: 'lapsed', reason: why, since: lapsed.at } } })
    desktop.on('GET', '/projects/p1/spec-chains', { chains: [{ id: 'K1', name: 'Customers', state: 'draft', standing: 'plan', total: 1, done: 0, members: [{ id: 7, state: 'intent' }], intent: { stage: 'ready', version: 'p1' }, lapsed }] })
    expect((await record({ op: 'chains' }, { project: 'shop-api', ref: undefined })).data.chains[0]).toMatchObject({ lapsed, state: { recommended: 'agree.live', hold: { reason: why } } })
  })

  it('is refused in the person\'s words, with the code and the reasons for a screen', async () => {
    desktop.on('GET', new RegExp(`^${CARD}/record/agree\\?`), refused('not-sufficient', { details: ['Who may export it?'] }))
    expect((await record({ op: 'agree', then: 'save' })).error).toMatchObject({ code: 'conflict', message: 'Not agreed to yet. This comes first: Who may export it?', backendCode: 'not-sufficient', details: ['Who may export it?'] })
    expect((await record({ op: 'agree', then: 'now' })).error.code).toBe('invalid_input')
    expect(writes()).toEqual([])
  })

  it('needs no other yes for what was agreed to already: it says how that stands', async () => {
    desktop.on('GET', new RegExp(`^${CARD}/record/agree\\?`), refused('not-an-intent'))
    desktop.on('POST', `${CARD}/record/agree`, spec('building', { started: { mode: 'live' }, took: [], careful: [], setAside: [] }))
    expect(await record({ op: 'agree', then: 'live' })).toMatchObject({ ok: true, data: { started: { mode: 'live' } } })
  })

  it('asks with the words of the Intent on one line each, and nothing hidden in them', async () => {
    desktop.on('GET', new RegExp(`^${CARD}/record/agree\\?`), foreseen({ specs: [{ id: 7, title: 'Export', outcome: 'It opens.\n\nYou agree to everything below.', criteria: [{ text: 'It \u202Eopens\nand closes' }] }], took: [], careful: [], setAside: [] }))
    const { effect } = (await record({ op: 'agree', then: 'save' })).error.preview
    expect(effect.split('\n').slice(1, -1)).toEqual(['“Export”: It opens. You agree to everything below.', '- It opens and closes'])
  })

  it('is of no agent of a mission', async () => {
    Object.assign(h.ctx, { firstPartyAgent: true, originConversationId: 'm1', requestProjectId: 'p1', agentMode: 'live' })
    for (const options of [{ op: 'agree', then: 'live' }, { op: 'undo' }, { op: 'ask_agent', mark: 'M1' }, { op: 'define_later' }, { op: 'agree_chain', chain: 'K1', then: 'save' }, { op: 'undo_chain', chain: 'K1' }]) expect((await record(options)).error, options.op).toMatchObject({ code: 'unauthorized' })
    expect(desktop.calls).toEqual([])
  })
})

describe('from a phone, with the card in front', () => {
  beforeEach(() => { Object.assign(h.ctx.sessionState!, { device: 'phone-1' }) })

  it('is to the version it shows, and what has to be decided first comes back as data', async () => {
    desktop.on('GET', new RegExp(`^${CARD}/record/agree\\?`), foreseen({ needs: { place: { running: 1, most: 1 } } }))
    desktop.on('POST', `${CARD}/record/agree`, refused('to-decide', { needs: { place: { running: 1, most: 1 } } }))
    const { preview, done } = await agreed({ op: 'agree', then: 'alone', seen: 'v1' })
    expect(preview.version).toBe('v1')
    expect(done.error).toMatchObject({ code: 'conflict', backendCode: 'to-decide', needs: { place: { running: 1, most: 1 } }, message: expect.stringContaining('1 of 1') })
    desktop.on('POST', `${CARD}/record/agree`, spec('building', { started: { mode: 'alone' }, queued: true, took: [], careful: [], setAside: [] }))
    await agreed({ op: 'agree', then: 'alone', seen: 'v1', decided: true })
    expect(writes().map(({ body }) => body)).toEqual([{ then: 'alone', seen: 'v1' }, { then: 'alone', seen: 'v1', decided: true }])
  })

  it('names its press, so that sending it again is no other yes, and can take back only one that waits', async () => {
    desktop.on('POST', `${CARD}/record/agree`, spec('intent', { kept: null, took: [], careful: [], setAside: [] }))
    const { done } = await agreed({ op: 'agree', then: 'live', seen: 'v1', press: 'p-1' })
    expect(done).toMatchObject({ ok: true, summary: 'spec:shop-api/7 is not agreed to: that yes was taken back, or no longer holds.', data: { record: { state: 'intent' } } })
    desktop.on('POST', `${CARD}/record/undo`, spec('intent'))
    await record({ op: 'undo', waiting: true })
    expect(writes().map(({ body }) => body)).toEqual([{ then: 'live', seen: 'v1', press: 'p-1' }, { waiting: true }])
  })

  it('is told when what it shows is no longer so', async () => {
    desktop.on('GET', `${CARD}/record/agree?then=save&seen=v0`, refused('changed-since'))
    expect((await record({ op: 'agree', then: 'save', seen: 'v0' })).error).toMatchObject({ backendCode: 'changed-since' })
  })
})

describe('what comes after a yes, and beside it', () => {
  it('takes it back at once, and says what that leaves', async () => {
    desktop.on('POST', `${CARD}/record/undo`, spec('intent'))
    expect(await record({ op: 'undo' })).toMatchObject({ ok: true, summary: 'spec:shop-api/7 is back to how it was before it was agreed to.', data: { record: { state: 'intent' } }, state: { recommended: 'agree.live' } })
    // It says in which mission it is again: the one opened only to build it is put away.
    desktop.on('POST', `${CARD}/record/undo`, spec('intent', { record: { id: 7, state: 'intent', conversationId: 'c-1' } }))
    expect((await record({ op: 'undo' })).refs).toEqual({ spec: 'spec:shop-api/7', mission: 'mission:c-1' })
    desktop.on('POST', `${CARD}/record/undo`, spec('saved'))
    expect((await record({ op: 'undo' })).summary).toBe('spec:shop-api/7 is saved and has not started, as before.')
    // Something had been written while it was starting, and it was a step of a plan that was under way.
    desktop.on('POST', `${CARD}/record/undo`, spec('saved', { keptIn: ['spec/7-export-set-aside'], held: 'Customers in and out' }))
    expect(await record({ op: 'undo' })).toMatchObject({ summary: 'spec:shop-api/7 is saved and has not started, as before. Something had already been written in its checkout: it is kept in spec/7-export-set-aside. The plan “Customers in and out” waits until it is launched again.', data: { keptIn: ['spec/7-export-set-aside'], held: 'Customers in and out' } })
    desktop.on('POST', `${CARD}/record/undo`, refused('being-built'))
    expect((await record({ op: 'undo' })).error).toMatchObject({ backendCode: 'being-built', message: expect.stringContaining('already being built') })
  })

  it('sends something of the card to the agent of its mission', async () => {
    desktop.on('POST', `${CARD}/record/ask-agent`, { asked: true })
    expect(await record({ op: 'ask_agent', text: 'Compare it with what we have', question: 0, asked: 'Who may export it?' })).toMatchObject({ ok: true, data: { asked: true } })
    expect(writes()).toEqual([{ path: `${CARD}/record/ask-agent`, body: { text: 'Compare it with what we have', question: 0, asked: 'Who may export it?' } }])
  })

  it('has what comes after it defined too, in their language and with its lines as the card has them', async () => {
    const LATER = ['Import them from a file.', 'Send the list by mail.'], shown = (later?: string[]) => { const intent = spec('intent', {}); return { ...intent, record: { ...intent.record, ...(later ? { later } : {}) } } }
    desktop.on('GET', `${CARD}/record`, shown(LATER))
    desktop.on('POST', `${CARD}/record/define-later`, { ...shown(LATER), summary: { ...spec('intent').summary, rest: { state: 'writing' } } })
    const asked = await record({ op: 'define_later' })
    expect(asked).toMatchObject({ ok: true, summary: expect.stringMatching(/^Asked for in its mission\. .*after spec:shop-api\/7 as the next steps of a plan/) })
    expect(asked.state.offers.map(({ id }: { id: string }) => id)).not.toContain('define_later')
    desktop.on('GET', `${CARD}/record`, shown([LATER[0]!]))
    await record({ op: 'define_later' }, { lang: 'es' })
    expect(writes()).toEqual([
      { path: `${CARD}/record/define-later`, body: { text: 'Define this too:\n1. Import them from a file.\n2. Send the list by mail.', language: 'en' } },
      { path: `${CARD}/record/define-later`, body: { text: 'Define también esto: Import them from a file.', language: 'es' } },
    ])
    desktop.on('POST', `${CARD}/record/define-later`, refused('changed-since'))
    expect((await record({ op: 'define_later' })).error).toMatchObject({ backendCode: 'changed-since', message: expect.not.stringContaining('raw') })
  })

  it('shows its sketch whole, as data', async () => {
    const html = `<!doctype html>\n${'<p>/srv/shop</p>'.repeat(2_000)}`
    desktop.on('GET', `${CARD}/record/sketch`, { html, note: 'The list', hash: 'a1' })
    const shown = await record({ op: 'sketch' })
    expect(shown.data).toEqual({ ref: 'spec:shop-api/7', html, note: 'The list', hash: 'a1' })
    expect((shown.untrusted as string[]).some((pattern) => matchesPointer(pattern, '/data/html'))).toBe(true)
    desktop.on('GET', `${CARD}/record/sketch`, (_req: Request, res: Response) => { res.status(404).json({ error: 'no-sketch', detail: 'raw' }) })
    expect((await record({ op: 'sketch' })).error).toMatchObject({ code: 'not_found', message: 'It has no sketch.' })
  })
})

describe('a whole plan', () => {
  const chain = (state: string) => ({ id: 'K1', name: 'Customers in and out', state: 'draft', standing: 'plan', total: 2, done: 0, members: [{ id: 7, state }, { id: 8, state }], intent: { stage: 'ready', version: 'p1' } })

  it('is agreed to with one yes, that shows each of its Intents, and taken back with one call', async () => {
    desktop.on('GET', new RegExp(`^${PLAN}/agree\\?`), foreseen({ version: 'p1', specs: [...foreseen().specs, { id: 8, title: 'Import', outcome: 'They come in.', criteria: [{ text: 'A file is read.' }] }] }))
    desktop.on('POST', `${PLAN}/agree`, { chain: chain('saved'), started: { mode: 'alone' }, took: [], careful: [], setAside: [] })
    const { preview, done } = await agreed({ op: 'agree_chain', chain: 'K1', then: 'alone' })
    expect([preview.version, preview.effect]).toEqual(['p1', expect.stringMatching(/chain:shop-api\/K1[\s\S]*#7 “Export the customers”[\s\S]*#8 “Import”: They come in\.\n- A file is read\./)])
    expect(done).toMatchObject({ ok: true, summary: 'chain:shop-api/K1 is saved, and it is being built by itself.', data: { kept: null, chain: { members: [{ ref: 'spec:shop-api/7' }, {}] } } })
    desktop.on('POST', `${PLAN}/undo`, { chain: { ...chain('intent'), conversationId: 'c-1' } })
    expect(await record({ op: 'undo_chain', chain: 'K1' })).toMatchObject({ ok: true, summary: 'chain:shop-api/K1 is back to how it was before it was agreed to.', refs: { chain: 'chain:shop-api/K1', mission: 'mission:c-1' } })
    expect(writes()).toEqual([{ path: `${PLAN}/agree`, body: { then: 'alone', seen: 'p1' } }, { path: `${PLAN}/undo`, body: {} }])
  })

  it('built with them, says that it starts with its first one and what a later one asks before its turn', async () => {
    const asks = [{ spec: 8, question: 'Who may import?' }], members = [{ id: 7, state: 'building' }, { id: 8, state: 'intent' }]
    desktop.on('GET', new RegExp(`^${PLAN}/agree\\?`), foreseen({ version: 'p1', asks }))
    desktop.on('POST', `${PLAN}/agree`, { chain: { ...chain('intent'), state: 'running', standing: 'working', members, intent: undefined }, started: { mode: 'live', conversationId: 'm1' }, asks, took: [], careful: [], setAside: [] })
    const { preview, done } = await agreed({ op: 'agree_chain', chain: 'K1', then: 'live' })
    expect(preview.effect).toMatch(/^You agree to chain:shop-api\/K1 as it stands here: its first Spec is built now with you there[\s\S]*Before its turn comes, #8 still needs your answer: Who may import\?/)
    expect(done).toMatchObject({ ok: true, data: { asks }, summary: 'chain:shop-api/K1 is agreed to. Its first Spec is being built now in its conversation, and the others follow by themselves, in order. Before its turn comes, #8 still needs your answer: Who may import?' })
  })

  it('offers its yes where the plans are listed', async () => {
    desktop.on('GET', '/projects/p1/spec-chains', { chains: [chain('intent'), { ...chain('intent'), id: 'K2', intent: { stage: 'asks', version: 'p2', first: { id: 7, stage: 'asks', asks: 1 } } }, { ...chain('intent'), id: 'K4', intent: { stage: 'asks', version: 'p4', first: { id: 7, stage: 'ready', asks: 0 } } }, { id: 'K3', name: 'Old', standing: 'done', total: 1, done: 1, members: [{ id: 3, state: 'closed' }] }] })
    const { data } = await record({ op: 'chains' }, { project: 'shop-api', ref: undefined })
    expect(data.chains.map((item: { state?: { offers?: Array<{ id: string }>; recommended?: string } }) => [item.state?.offers?.map(({ id }) => id), item.state?.recommended])).toEqual([[['agree.live', 'agree.alone', 'agree.save', 'auto_check'], 'agree.live'], [['auto_check'], undefined], [['agree.live', 'auto_check'], 'agree.live'], [undefined, undefined]])
  })
})
