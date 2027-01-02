import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { beginAppProcessQuiescence, resetProcessAdmissionForTests } from '../../../process-admission'
import { answerQuestion, defineIntent, noteTheirs, undoGesture } from '../../specs/domain/intent-card'
import { AGENT, PERSON, SPECRAILS } from '../../specs/domain/spec-history'
import { LOCAL_OWNERSHIP } from '../../specs/domain/spec-ownership'
import { startBuilding, type IntentInput, type Said, type SpecRecord } from '../../specs/domain/spec-record'
import { writeSpecRecord } from '../../specs/runtime/spec-record-store'
import { changeSpec, loadSpec } from '../../specs/runtime/spec-records'
import { mutateStore } from '../../specs/runtime/ticket-store'
import { agreeByPerson, goOnWithKept, type AgreeAsk, type AgreeHost } from './agree-service'
import { agreementsOf } from './agreements-of-mission'
import type { BuildEnv } from './build-service'
import { chainView, createChain, dissolveChain, loadChain } from './chain-service'
import { afterTheirHand, readNow } from './intent-reading'
import { presentIntent, type ReaderDeps } from './intent-service'
import { noteUnderWay, summaryOf } from './intent-shown'
import { dropKept, forgetLapsed, hadInFront, keptAgreement, yesOn } from './kept-agreements'
import { startPlanAutoCheck, stopPlanAutoCheck } from './plan-auto-check-service'
import { readNotes, writeNotes } from './spec-workspace'

const usage = { model: 'm', provider: 'claude', costUsd: 0, costEstimated: false, tokensIn: 1, tokensOut: 1, durationMs: 1 }
const INTENT: IntentInput = { title: 'Export the customers', problem: 'They are copied by hand.', outcome: 'A file with every customer is downloaded.', criteria: [{ text: 'There is an Export button.' }] }
const SAID: Said = { text: 'vale, hazlo', at: '2026-12-22T10:00:00.000Z', messageId: 'said-1' }
let root: string, env: BuildEnv, repositories: Array<{ id: string; name: string }>, host: AgreeHost, told: string[], marks: (signal?: AbortSignal) => Promise<object[]>
const deps = (): ReaderDeps => ({ projectId: 'p1', project: { slug: 'proj', path: root }, provider: 'claude', model: 'm', runModel: async ({ signal }) => ({ ...usage, text: JSON.stringify({ marks: await marks(signal) }) }) })
const now = (id: number): SpecRecord => loadSpec(env, id).record
const rewrite = (id: number, change: (record: SpecRecord) => SpecRecord): void => { changeSpec(SPECRAILS, env, id, change) }
const reading = (state: 'reading' | 'settling' | 'done') => ({ state, round: 1, startedAt: '2026-12-22T09:59:00.000Z' })
async function intent(given: Partial<IntentInput> = {}, conversationId: string | undefined = 'm1'): Promise<number> {
  const { id } = presentIntent(AGENT, env, conversationId ? { conversationId } : {}, { ...INTENT, ...given }, 'agent').record
  await readNow(env, id, deps())
  return id
}
const yes = (item: { spec: number } | { chain: string }, ask: Partial<AgreeAsk> = {}) => agreeByPerson(PERSON, env, item, { then: 'save', via: 'words', said: SAID, ...ask }, host)

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'agree-service-'))
  fs.mkdirSync(path.join(root, 'project', '.specrails'), { recursive: true })
  repositories = [{ id: 'shop', name: 'shop' }]; told = []; marks = async () => []
  env = { projectHome: path.join(root, 'home'), ticketStorePath: path.join(root, 'project', '.specrails', 'local-tickets.json'), repositories: () => repositories } as unknown as BuildEnv
  host = {
    read: id => readNow(env, id, deps()), commands: () => [], place: () => ({ running: 0, most: 2 }), limit: () => null, changed: () => undefined,
    // Whoever shows it reads it again.
    moved: item => { if ('chain' in item) loadChain(env, item.chain); else now(item.spec) },
    start: async (item, mode) => 'chain' in item ? {} : { record: changeSpec(PERSON, env, item.spec, (record, at) => startBuilding(record, mode, at, record.conversationId)).record },
    tell: (mission, text, key) => { told.push(`${mission}: ${text} [${key}]`) },
  }
})
afterEach(() => { resetProcessAdmissionForTests(); fs.rmSync(root, { recursive: true, force: true }) })

describe('a yes that cannot be taken yet', () => {
  it('says what the Intent still lacks, and which repositories it changes when there are several', async () => {
    const id = await intent({ criteria: [] })
    await expect(yes({ spec: id })).rejects.toMatchObject({ code: 'not-sufficient', details: [expect.stringMatching(/criteri/i)] })
    rewrite(id, (record) => defineIntent(record, { criteria: INTENT.criteria }, 'agent', record.createdAt))
    repositories.push({ id: 'api', name: 'api' })
    // Decided or not, this is theirs to say first. In words, whoever passes them on can write it in.
    await expect(yes({ spec: id }, { said: undefined, seen: summaryOf(env, now(id)).intent!.version, decided: true })).rejects.toMatchObject({ code: 'to-decide', needs: { repositories } })
    await expect(yes({ spec: id })).rejects.toMatchObject({ code: 'not-sufficient', details: [expect.stringMatching(/repositor/i)] })
    expect(now(id).state).toBe('intent')
  })
  it('waits for what an earlier version had asked the person, and does not leave it to the agent for them', async () => {
    const id = await intent(), { reading: _reading, ...old } = now(id)
    writeSpecRecord(env.projectHome, { ...old, marks: [{ id: 'M1', about: 'question', text: 'Who pays when a card is refused?', state: 'open', at: old.updatedAt }] })
    expect(summaryOf(env, now(id)).intent).toMatchObject({ stage: 'asks', asks: 1 })
    await expect(yes({ spec: id })).rejects.toMatchObject({ code: 'not-sufficient', details: [expect.stringContaining('Who pays when a card is refused?')] })
    expect(now(id)).toMatchObject({ state: 'intent', openQuestions: [{ question: 'Who pays when a card is refused?' }] })
    rewrite(id, record => answerQuestion(record, 0, { answer: 'The shop.' }, record.updatedAt))
    expect((await yes({ spec: id })).records).toMatchObject([{ state: 'saved', openQuestions: [{ question: 'Who pays when a card is refused?', answer: 'The shop.' }] }])
  })
  it('says that Specrails closed, when that is what cut its start', async () => {
    const id = await intent()
    host.start = async () => { beginAppProcessQuiescence(); throw new Error('git was cut') }
    expect((await yes({ spec: id }, { then: 'alone' })).notStarted).toEqual({ mode: 'alone', code: 'closed-before-start', reason: 'Specrails closed before it started.' })
    expect(now(id)).toMatchObject({ state: 'saved', notStarted: { code: 'closed-before-start' } })
  })
  it('does not start a second Spec in the mission that builds one, nor a step of a plan before its turn; both can be saved', async () => {
    const first = await intent(), second = await intent({ title: 'Import' }, '')
    rewrite(second, record => ({ ...record, conversationId: 'm1' }))
    await yes({ spec: first }, { then: 'live' })
    await expect(yes({ spec: second }, { then: 'live' })).rejects.toMatchObject({ code: 'being-built', message: expect.stringContaining(`#${first}`) })
    expect((await yes({ spec: second }, { then: 'alone' })).started).toEqual({ mode: 'alone', conversationId: 'm1' })
    const steps = [await intent({ title: 'Print' }, ''), await intent({ title: 'Send' }, '')]
    createChain(env, { name: 'Out', specs: steps })
    await expect(yes({ spec: steps[1]! }, { then: 'alone' })).rejects.toMatchObject({ code: 'in-chain' })
    expect((await yes({ spec: steps[1]! })).records).toMatchObject([{ id: steps[1], state: 'saved' }])
  })
  it('waits for Auto Check of its plan to end', async () => {
    const steps = [await intent({}, ''), await intent({ title: 'Import' }, '')], chain = createChain(env, { name: 'In and out', specs: steps }).id
    marks = signal => new Promise((_, reject) => { signal!.addEventListener('abort', () => reject(new Error('aborted'))) })
    rewrite(steps[0]!, record => defineIntent(record, { outcome: 'Another one.' }, 'agent', record.createdAt))
    startPlanAutoCheck(env, chain, { readerOf: deps, onStep: () => undefined, onMove: () => undefined })
    await expect(yes({ chain })).rejects.toMatchObject({ code: 'auto-checking' })
    await stopPlanAutoCheck(env, chain)
  })
})

describe('what they agreed to have built, while its building is being started', () => {
  /** What whoever shows it is told, from their yes until it is over. */
  async function shown(item: { spec: number } | { chain: string }, look: () => unknown, ask: Partial<AgreeAsk> = {}): Promise<{ during: unknown; news: unknown[] }> {
    const start = host.start, news: unknown[] = []
    let during: unknown
    host.changed = () => { news.push(look()) }
    host.moved = () => { news.push(look()) }
    host.start = async (...started) => { during = look(); return start(...started) }
    await yes(item, { then: 'alone', ...ask })
    return { during, news }
  }
  it('says so from the moment it is saved, and no more once it is built', async () => {
    const id = await intent(), look = (): unknown => { const { state, starting } = summaryOf(env, now(id)); return [state, starting] }
    expect(await shown({ spec: id }, look, { then: 'live' })).toEqual({ during: ['saved', 'live'], news: [['saved', 'live'], ['building', undefined]] })
  })
  it('says why instead, when it could not start', async () => {
    const id = await intent()
    host.start = async () => { throw new Error('no room') }
    const { news } = await shown({ spec: id }, () => { const { starting, notStarted } = summaryOf(env, now(id)); return [starting, notStarted?.reason] })
    expect(news).toEqual([['alone', undefined], [undefined, 'no room'], [undefined, 'no room']])
  })
  it('is said of a whole plan, and of the Spec it starts with', async () => {
    const steps = [await intent({}, ''), await intent({ title: 'Import' }, '')], chain = createChain(env, { name: 'In and out', specs: steps }).id
    const look = (): unknown => [chainView(env, loadChain(env, chain)).starting, ...steps.map(id => summaryOf(env, now(id)).starting)]
    const { during, news } = await shown({ chain }, look)
    expect([during, news.at(-1)]).toEqual([['alone', 'alone', undefined], [undefined, undefined, undefined]])
  })
})

describe('a yes to what another computer is reading', () => {
  it('does not wait for that one, as nothing here would say that it ended: it is read here, and goes on', async () => {
    const id = await intent()
    env = { ...env, ownership: { ...LOCAL_OWNERSHIP, isAtIt: () => true } }
    rewrite(id, record => ({ ...record, readerSeen: undefined, reading: reading('reading') }))
    expect(summaryOf(env, now(id)).intent!.stage).toBe('checking')
    expect((await yes({ spec: id }, { then: 'live', later: 'being-read' })).kept).toBeUndefined()
    expect(now(id)).toMatchObject({ state: 'building', mode: 'live', reading: { state: 'done' } })
  })
})

describe('a yes in words that waits for the reading', () => {
  /** It is being read when they say it, and `ends` leaves it as it is by then. */
  async function kept(change: (record: SpecRecord) => SpecRecord, given: Partial<IntentInput> = {}): Promise<number> {
    const id = await intent(given)
    noteUnderWay('reading', env, id, true)
    rewrite(id, record => ({ ...record, reading: reading('reading') }))
    expect((await yes({ spec: id }, { then: 'live', later: 'always' })).kept).toEqual({ then: 'live' })
    noteUnderWay('reading', env, id, false)
    rewrite(id, record => change({ ...record, reading: reading('done') }))
    return id
  }
  it.each([
    ['something is theirs to answer', (record: SpecRecord): SpecRecord => ({ ...record, openQuestions: [{ question: 'Who may export?' }] }), 'the reading left something only they can answer: "Who may export?". Ask them.'],
    ['it says something else', (record: SpecRecord): SpecRecord => ({ ...record, outcome: 'A spreadsheet.', wordedAt: '2026-12-22T11:00:00.000Z' }), 'it changed after they said it. Tell them what is different, and ask them again.'],
  ])('its agent is told when %s, for them to hear of it', async (_what, change, why) => {
    const id = await kept(change)
    await vi.waitFor(() => expect(told).toEqual([`m1: They said yes to Spec ${id}, and it is not agreed: ${why} [agree-kept:${id}:said-1]`]))
    expect([now(id).state, keptAgreement(env, { spec: id })]).toEqual(['intent', null])
  })
  it('its agent is told when it was saved and its building could not start', async () => {
    const start = host.start
    host.start = async () => { throw new Error('The branch main could not be read.') }
    const id = await kept(record => record)
    await vi.waitFor(() => expect(told).toEqual([`m1: They said yes to Spec ${id}. It is saved, but its building could not start: The branch main could not be read. Tell them. [agree-kept:${id}:said-1]`]))
    expect(now(id)).toMatchObject({ state: 'saved', notStarted: { mode: 'live', reason: 'The branch main could not be read.' } })
    host.start = start
  })
  it('has read what the reading left unread, once, and goes on', async () => {
    const id = await kept(record => ({ ...record, readerSeen: undefined }))
    await vi.waitFor(() => expect(now(id)).toMatchObject({ state: 'building', mode: 'live', agreed: { said: SAID } }))
    expect(told).toEqual([])
  })
  it('does not count on what could not be read', async () => {
    marks = async () => { if (told.length === 0 && keptAgreement(env, { spec: 1 })) throw new Error('no network'); return [] }
    const id = await kept(record => ({ ...record, readerSeen: undefined }))
    await vi.waitFor(() => expect(told).toEqual([expect.stringContaining('it could not be read')]))
    expect(now(id).state).toBe('intent')
  })
  it('is one for a whole plan', async () => {
    const steps = [await intent({}, ''), await intent({ title: 'Import' }, '')], chain = createChain(env, { name: 'In and out', specs: steps, conversationId: 'm1' }).id
    noteUnderWay('reading', env, steps[1]!, true)
    rewrite(steps[1]!, record => ({ ...record, reading: reading('reading') }))
    expect((await yes({ chain }, { then: 'alone', later: 'always' })).kept).toEqual({ then: 'alone' })
    expect(agreementsOf(env, 'm1')).toEqual({ yes: [{ chain, title: 'In and out' }], undo: { chain, title: 'In and out' } })
    noteUnderWay('reading', env, steps[1]!, false)
    rewrite(steps[1]!, record => ({ ...record, reading: reading('done'), openQuestions: [{ question: 'Who may import?' }] }))
    await vi.waitFor(() => expect(told).toEqual([expect.stringContaining('They said yes to the plan "In and out", and it is not agreed: the reading left something only they can answer: "Who may import?"')]))
    expect(steps.map(id => now(id).state)).toEqual(['intent', 'intent'])
  })
  it('leaves nothing behind when its card is deleted, or its plan taken apart', async () => {
    const steps = [await intent({}, ''), await intent({ title: 'Import' }, '')], chain = createChain(env, { name: 'In and out', specs: steps, conversationId: 'm1' }).id, alone = await intent({ title: 'Print' })
    for (const id of [steps[0]!, alone]) { noteUnderWay('reading', env, id, true); rewrite(id, record => ({ ...record, reading: reading('reading') })) }
    await yes({ chain }, { later: 'always' }); await yes({ spec: alone }, { later: 'always' })
    dissolveChain(env, chain)
    mutateStore(null, env.ticketStorePath, store => { delete store.tickets[String(alone)] })
    noteUnderWay('reading', env, steps[0]!, false)
    rewrite(steps[0]!, record => ({ ...record, reading: reading('done') }))
    await vi.waitFor(() => expect([keptAgreement(env, { chain }), keptAgreement(env, { spec: alone })]).toEqual([null, null]))
    expect([now(steps[0]!).state, now(alone).state, told]).toEqual(['intent', 'intent', []])
  })
})

describe('a yes to an Intent that cannot be read now', () => {
  const GONE = "API Error: Can't reach the API server — check your internet or DNS (ENOTFOUND)", MINUTE = 60_000
  let reads: number, says: string | null
  const kept = (id: number) => keptAgreement(env, { spec: id }), after = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms)
  /** What reads it is gone when they say yes. */
  async function given(how: Partial<AgreeAsk> = {}): Promise<number> {
    const id = await intent()
    rewrite(id, record => ({ ...record, readerSeen: undefined }))
    says = GONE; reads = 0
    marks = async () => { reads++; if (says) throw new Error(says); return [] }
    await yes({ spec: id }, { then: 'alone', later: 'always', ...how })
    await after(10)
    return id
  }
  beforeEach(() => { vi.useFakeTimers({ now: new Date('2026-12-22T10:00:00.000Z') }) })
  afterEach(() => { vi.useRealTimers() })

  it('stays given, and goes on by itself when it can be read again', async () => {
    const id = await given()
    expect(now(id)).toMatchObject({ state: 'intent', reading: { state: 'failed', why: 'network', detail: expect.stringContaining('ENOTFOUND') } })
    expect(kept(id)).toEqual({ then: 'alone', why: 'network', again: '2026-12-22T10:01:00.000Z' })
    // Nobody is asked again before its hour, and each time it is a longer one.
    const first = reads
    await after(MINUTE - 10_000)
    expect(reads).toBe(first)
    await after(20_000)
    expect(reads).toBeGreaterThan(first)
    expect(Date.parse(kept(id)!.again!) - Date.now()).toBeGreaterThan(MINUTE)
    says = null
    await after(3 * MINUTE)
    expect(now(id)).toMatchObject({ state: 'building', mode: 'alone', agreed: { then: 'alone', said: SAID } })
    expect([kept(id), told]).toEqual([null, []])
  })
  it('is told with the Spec to whoever shows it, for as long as it waits', async () => {
    const id = await given()
    expect(summaryOf(env, now(id)).kept).toEqual({ then: 'alone', why: 'network', again: '2026-12-22T10:01:00.000Z' })
    dropKept(env, { spec: id })
    expect(summaryOf(env, now(id)).kept).toBeUndefined()
  })
  it('goes on as soon as somebody has it read before that', async () => {
    const id = await given()
    says = null
    await readNow(env, id, deps())
    await after(10)
    expect(now(id).state).toBe('building')
  })
  it('can still be taken back, and nothing is read for it any more', async () => {
    const id = await given(), before = reads
    dropKept(env, { spec: id })
    await after(10 * MINUTE)
    expect([kept(id), now(id).state, reads]).toEqual([null, 'intent', before])
  })
  it('is over after an hour of a service that fails, which may charge for each time, and its agent is told', async () => {
    const id = await given()
    says = 'API Error: 529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}'
    await after(55 * MINUTE)
    expect([kept(id), told]).toEqual([expect.objectContaining({ then: 'alone' }), []])
    await after(60 * MINUTE)
    expect([kept(id), now(id).state]).toEqual([null, 'intent'])
    expect(told).toEqual([expect.stringContaining('it could not be read')])
  })
  it('waits for a usage limit for as long as it takes', async () => {
    const id = await given()
    says = "You've hit your session limit · resets 3am (Europe/Madrid)"
    await after(5 * 60 * MINUTE)
    expect([kept(id), now(id).reading?.why]).toEqual([expect.objectContaining({ then: 'alone' }), 'quota'])
    says = null
    await after(31 * MINUTE)
    expect(now(id).state).toBe('building')
  })
})

describe('a yes that was waiting when Specrails closed', () => {
  const written = (): unknown[] => readNotes(env.projectHome, 'kept-agreements')
  /** What was in memory is gone, and nobody is reading: only what is on the disk is there on opening. */
  const closes = (...ids: number[]): void => {
    const notes = written()
    for (const { item } of notes as Array<{ item: { spec: number } }>) dropKept(env, item)
    for (const id of ids) noteUnderWay('reading', env, id, false)
    expect([notes.length > 0, written()]).toEqual([true, []])
    writeNotes(env.projectHome, 'kept-agreements', notes)
  }
  const waits = async (ask: Partial<AgreeAsk> = {}, mission = 'm1'): Promise<number> => {
    const id = await intent({}, mission)
    noteUnderWay('reading', env, id, true)
    rewrite(id, record => ({ ...record, readerSeen: undefined, reading: reading('reading') }))
    expect((await yes({ spec: id }, { then: 'alone', later: 'always', ...ask, ...(ask.said === undefined && 'said' in ask ? { via: 'app', seen: summaryOf(env, now(id)).intent!.version } : {}) })).kept).toEqual({ then: 'alone' })
    return id
  }

  it.each([['pressed', { said: undefined }], ['said', {}]] as const)('goes on on opening, once what was being read then is read (%s)', async (_how, ask) => {
    const id = await waits(ask)
    closes(id)
    goOnWithKept(env, () => host)
    expect(keptAgreement(env, { spec: id })).toEqual({ then: 'alone' })
    await vi.waitFor(() => expect(now(id)).toMatchObject({ state: 'building', mode: 'alone' }))
    expect([written(), keptAgreement(env, { spec: id }), told]).toEqual([[], null, []])
  })

  it('stays written down when it is closing that cuts the reading, which did not fail', async () => {
    const id = await waits({ said: undefined }), read = vi.spyOn(host, 'read')
    beginAppProcessQuiescence()
    marks = async () => { throw new Error('The reader was cut.') }
    noteUnderWay('reading', env, id, false)
    rewrite(id, record => ({ ...record }))
    await vi.waitFor(() => expect(read).toHaveBeenCalled())
    await expect(read.mock.results[0]!.value).rejects.toThrow('The reader was cut.')
    await new Promise(resolve => setImmediate(resolve))
    expect([written().length, now(id).reading!.state, summaryOf(env, now(id)).intent!.stage]).toEqual([1, 'reading', 'unread'])
    closes(id)
    resetProcessAdmissionForTests()
    marks = async () => []
    goOnWithKept(env, () => host)
    await vi.waitFor(() => expect(now(id)).toMatchObject({ state: 'building', mode: 'alone' }))
  })

  it('does not when it says something else by then, or something of it is theirs to answer', async () => {
    const changed = await waits({ said: undefined }), asks = await waits({}, 'm2')
    closes(changed, asks)
    rewrite(changed, record => defineIntent(record, { outcome: 'A file with the customers of this month.' }, 'agent', record.createdAt))
    rewrite(asks, record => ({ ...record, openQuestions: [{ question: 'Who may export?' }] }))
    goOnWithKept(env, () => host)
    await vi.waitFor(() => expect([keptAgreement(env, { spec: changed }), keptAgreement(env, { spec: asks })]).toEqual([null, null]))
    expect([now(changed).state, now(asks).state]).toEqual(['intent', 'intent'])
    // Its agent, that heard it, tells them. Whoever shows it says what became of a press, which waits for another one.
    expect(told).toEqual([expect.stringMatching(/^m2: .*something only they can answer: "Who may export\?"/)])
    expect([changed, asks].map(id => summaryOf(env, now(id)).lapsed)).toEqual([expect.objectContaining({ then: 'alone', why: 'changed' }), expect.objectContaining({ then: 'alone', why: 'asks' })])
  })

  it('is one for a whole plan, and leaves nothing of what is not there any more, or was said again', async () => {
    const steps = [await intent({}, ''), await intent({ title: 'Import' }, '')], chain = createChain(env, { name: 'In and out', specs: steps, conversationId: 'm1' }).id, gone = await waits({}, 'm2'), again = await waits({}, 'm3')
    rewrite(steps[1]!, record => ({ ...record, readerSeen: undefined }))
    await yes({ chain }, { then: 'alone', later: 'always' })
    closes(gone, again)
    mutateStore(null, env.ticketStorePath, store => { delete store.tickets[String(gone)] })
    await yes({ spec: again }, { then: 'save', later: 'always', said: { ...SAID, messageId: 'said-2' } })
    const read = vi.spyOn(host, 'read')
    goOnWithKept(env, () => host)
    expect([keptAgreement(env, { chain }), keptAgreement(env, { spec: again })]).toEqual([{ then: 'alone' }, { then: 'save' }])
    await vi.waitFor(() => expect(keptAgreement(env, { spec: gone })).toBeNull())
    expect(read).not.toHaveBeenCalledWith(gone)
    await vi.waitFor(() => expect([...steps, again].map(id => now(id).agreed)).toEqual([expect.objectContaining({ then: 'alone' }), expect.objectContaining({ then: 'alone' }), expect.objectContaining({ then: 'save', said: expect.objectContaining({ messageId: 'said-2' }) })]))
    expect(written()).toEqual([])
  })
})

describe('a yes that waited and holds no more', () => {
  const lapsed = (id: number) => summaryOf(env, now(id)).lapsed, written = (): unknown[] => readNotes(env.projectHome, 'kept-agreements')
  const ports = { readerOf: deps, onStep: () => undefined }
  /** They press while it is being read, and `ends` leaves it as it is by then. */
  async function pressed(ends: (record: SpecRecord) => SpecRecord, mission = 'm1'): Promise<number> {
    const id = await intent({}, mission)
    noteUnderWay('reading', env, id, true)
    rewrite(id, record => ({ ...record, reading: reading('reading') }))
    await yes({ spec: id }, { then: 'live', later: 'always', via: 'app', said: undefined, seen: summaryOf(env, now(id)).intent!.version })
    noteUnderWay('reading', env, id, false)
    rewrite(id, record => ends({ ...record, reading: reading('done') }))
    await vi.waitFor(() => expect(keptAgreement(env, { spec: id })).toBeNull())
    return id
  }
  const rewriteBy = (id: number, change: (record: SpecRecord) => SpecRecord): SpecRecord => changeSpec(PERSON, env, id, change).record
  const reworded = (record: SpecRecord): SpecRecord => ({ ...record, outcome: 'A spreadsheet is downloaded.' })
  const marked = (record: SpecRecord): SpecRecord => ({ ...record, marks: [{ id: 'M1', about: 'criterion', criterionId: 'C1', text: 'Which button?', state: 'open', at: record.createdAt }] })

  it.each([
    ['it says something else', reworded, { why: 'changed' }],
    ['the reader would still change something', marked, { why: 'marks' }],
    ['something of it is theirs to say', (record: SpecRecord): SpecRecord => ({ ...record, openQuestions: [{ question: 'Who may export?' }] }), { why: 'asks' }],
  ])('is told by whoever shows it when %s, with what they had in front', async (_what, ends, why) => {
    const id = await pressed(ends)
    expect(lapsed(id)).toEqual({ then: 'live', at: expect.any(String), ...why })
    expect(hadInFront(env, id)).toMatchObject({ outcome: INTENT.outcome, marks: [], openQuestions: [] })
    expect([now(id).state, told]).toEqual(['intent', []])
  })
  it('is told when it could not be read, and when it was read and something else refuses it', async () => {
    const id = await pressed(record => { marks = async () => { throw new Error('The answer was cut.') }; return { ...record, readerSeen: undefined } })
    expect(lapsed(id)).toEqual({ then: 'live', at: expect.any(String), why: 'unread' })
    marks = async () => []
    // Its mission began to build another one while this one was read.
    const other = await pressed(record => { mutateStore(null, env.ticketStorePath, store => { store.tickets['90'] = { ...store.tickets['2']!, id: 90 } }); writeSpecRecord(env.projectHome, { ...record, id: 90, state: 'building', mode: 'live' }); return record }, 'm2')
    expect(lapsed(other)).toEqual({ then: 'live', at: expect.any(String), why: 'refused', reason: expect.stringContaining('This mission is building #90'), code: 'being-built', details: ['90'] })
  })
  it('is told again once Specrails is opened, until it is agreed to', async () => {
    const id = await pressed(reworded), gone = await pressed(reworded, 'm2'), notes = written(), moved = vi.spyOn(host, 'moved')
    forgetLapsed(env, [id, gone])
    expect([lapsed(id), hadInFront(env, id), written()]).toEqual([undefined, undefined, []])
    writeNotes(env.projectHome, 'kept-agreements', notes)
    mutateStore(null, env.ticketStorePath, store => { delete store.tickets[String(gone)] })
    goOnWithKept(env, () => host)
    expect([lapsed(id), hadInFront(env, id)?.outcome, moved.mock.calls, written().length]).toEqual([expect.objectContaining({ why: 'changed' }), INTENT.outcome, [[{ spec: id }]], 1])
    await yes({ spec: id }, { via: 'app', said: undefined, seen: summaryOf(env, now(id)).intent!.version })
    expect([now(id).state, lapsed(id), written()]).toEqual(['saved', undefined, []])
    // One that was agreed to while Specrails was closed has nothing to tell.
    writeNotes(env.projectHome, 'kept-agreements', notes)
    goOnWithKept(env, () => host)
    expect([yesOn(env, { spec: id }), written()]).toEqual([{ kept: null, lapsed: null }, []])
  })
  it('says nothing any more once they change something of it, or give another one', async () => {
    const id = await pressed(reworded), before = now(id)
    afterTheirHand(env, before, rewriteBy(id, record => ({ ...record, outcome: 'A sheet.' })), ports)
    expect([lapsed(id), hadInFront(env, id), written()]).toEqual([undefined, undefined, []])
    const other = await pressed(marked, 'm2')
    noteUnderWay('reading', env, other, true)
    rewrite(other, record => ({ ...record, reading: reading('reading') }))
    await yes({ spec: other }, { then: 'save', later: 'always' })
    expect(summaryOf(env, now(other))).toMatchObject({ kept: { then: 'save' } })
    expect([lapsed(other), written()]).toEqual([undefined, [expect.objectContaining({ ask: expect.objectContaining({ then: 'save' }) })]])
  })
  it('is of a whole plan, and of each Intent of it as they had it', async () => {
    const steps = [await intent({}, ''), await intent({ title: 'Import' }, '')], chain = createChain(env, { name: 'In and out', specs: steps, conversationId: 'm1' }).id
    noteUnderWay('reading', env, steps[1]!, true)
    rewrite(steps[1]!, record => ({ ...record, reading: reading('reading') }))
    await yes({ chain }, { then: 'alone', later: 'always' })
    noteUnderWay('reading', env, steps[1]!, false)
    rewrite(steps[1]!, record => ({ ...reworded(record), reading: reading('done'), wordedAt: '2026-12-22T11:00:00.000Z' }))
    await vi.waitFor(() => expect(chainView(env, loadChain(env, chain))).toMatchObject({ kept: null, lapsed: { then: 'alone', why: 'changed' } }))
    expect(hadInFront(env, steps[1]!)).toMatchObject({ title: 'Import', outcome: INTENT.outcome })
    const before = now(steps[0]!)
    afterTheirHand(env, before, rewriteBy(steps[0]!, record => ({ ...record, outcome: 'A sheet.' })), ports)
    expect(chainView(env, loadChain(env, chain)).lapsed).toBeNull()
  })
})

describe('a yes given while what they had just decided is written in', () => {
  /** They chose something on the card, its agent is writing it in, and they say yes. */
  async function chosen(how: Partial<AgreeAsk>): Promise<number> {
    const id = await intent()
    noteUnderWay('reading', env, id, true)
    rewrite(id, noteTheirs)
    const seen = how.said === undefined ? { via: 'app' as const, seen: summaryOf(env, now(id)).intent!.version } : {}
    expect((await yes({ spec: id }, { then: 'live', later: 'always', ...how, ...seen })).kept).toEqual({ then: 'live' })
    return id
  }
  const writes = (id: number, change: (record: SpecRecord) => SpecRecord): void => {
    rewrite(id, record => ({ ...change(record), wordedAt: '2026-12-22T11:00:00.000Z' }))
    noteUnderWay('reading', env, id, false)
    rewrite(id, record => ({ ...record, reading: reading('done') }))
  }
  it.each([['pressed', { said: undefined }], ['said', { said: SAID }]])('goes on by itself with what that changes (%s)', async (_how, how) => {
    const id = await chosen(how)
    writes(id, record => defineIntent(record, { outcome: 'A file with the customers of this month is downloaded.' }, 'agent', record.createdAt))
    await vi.waitFor(() => expect(now(id)).toMatchObject({ state: 'building', outcome: 'A file with the customers of this month is downloaded.' }))
    expect(told).toEqual([])
  })
  it('stops when that leaves something they have not seen', async () => {
    const id = await chosen({ said: undefined })
    writes(id, record => ({ ...record, careful: ['It takes the export of today out.'] }))
    await vi.waitFor(() => expect(summaryOf(env, now(id)).lapsed).toMatchObject({ why: 'changed' }))
    expect(now(id).state).toBe('intent')
  })
})

describe('a plan built with them, with a later step that asks them something', () => {
  const question = 'Who may import?'
  async function agreed(): Promise<{ first: number; second: number; chain: string }> {
    const [first, second] = [await intent({}, ''), await intent({ title: 'Import', openQuestions: [{ question }] }, '')], chain = createChain(env, { name: 'In and out', specs: [first!, second!], conversationId: 'm1' }).id
    const { asks } = await yes({ chain }, { then: 'live' })
    expect([asks, now(first!).state, now(second!).state]).toEqual([[{ spec: second, question }], 'building', 'intent'])
    return { first: first!, second: second!, chain }
  }
  const answers = (id: number, more: Partial<SpecRecord> = {}): void => { rewrite(id, record => ({ ...record, openQuestions: [{ question, answer: 'Only the owner', settledBy: 'person' as const }], wordedAt: '2026-12-22T11:00:00.000Z', ...more })) }

  it('is agreed to once: that step is saved as soon as they have answered', async () => {
    const { second } = await agreed()
    expect(summaryOf(env, now(second)).kept).toEqual({ then: 'save', asks: true })
    answers(second)
    await vi.waitFor(() => expect(now(second)).toMatchObject({ state: 'saved', agreed: { then: 'save', said: SAID } }))
    expect(told).toEqual([])
  })
  it('goes on waiting once Specrails is opened again', async () => {
    const { second } = await agreed(), notes = readNotes(env.projectHome, 'kept-agreements')
    dropKept(env, { spec: second })
    writeNotes(env.projectHome, 'kept-agreements', notes)
    goOnWithKept(env, () => host)
    expect(keptAgreement(env, { spec: second })).toEqual({ then: 'save', asks: true })
    answers(second)
    await vi.waitFor(() => expect(now(second).state).toBe('saved'))
  })
  it('stops when another question comes, which was not there when they said yes', async () => {
    const { second } = await agreed()
    answers(second, { openQuestions: [{ question, answer: 'Only the owner', settledBy: 'person' }, { question: 'In which format?' }] })
    await vi.waitFor(() => expect(summaryOf(env, now(second)).lapsed).toMatchObject({ then: 'save', why: 'asks' }))
    expect(now(second).state).toBe('intent')
  })
})

describe('what somebody can be saying yes to in a mission', () => {
  const at = (id: number, when: string): void => rewrite(id, record => ({ ...record, state: 'saved', savedAt: when, agreed: { at: when, via: 'app', then: 'save' } }))
  it('is every Intent and plan of it, and with none left, what was saved last', async () => {
    const one = await intent(), steps = [await intent({ title: 'Import' }, ''), await intent({ title: 'Print' }, '')], chain = createChain(env, { name: 'In and out', specs: steps, conversationId: 'm1' }).id
    await intent({ title: 'Of another mission' }, 'm2')
    expect(agreementsOf(env, 'm1')).toEqual({ yes: [{ spec: one, title: 'Export the customers' }, { chain, title: 'In and out' }] })
    at(one, '2026-12-22T10:00:00.000Z')
    expect(agreementsOf(env, 'm1')).toEqual({ yes: [{ chain, title: 'In and out' }], undo: { spec: one, title: 'Export the customers' } })
    for (const step of steps) at(step, '2026-12-22T10:05:00.000Z')
    expect(agreementsOf(env, 'm1')).toEqual({ yes: [{ chain, title: 'In and out' }], undo: { chain, title: 'In and out' } })
    // A step that was agreed to by itself afterwards is what they take back.
    at(steps[1]!, '2026-12-22T10:06:00.000Z')
    expect(agreementsOf(env, 'm1').undo).toEqual({ spec: steps[1], title: 'Print' })
    at(one, '2026-12-22T10:07:00.000Z')
    expect(agreementsOf(env, 'm1')).toEqual({ yes: [{ spec: one, title: 'Export the customers' }], undo: { spec: one, title: 'Export the customers' } })
    expect(agreementsOf(env, 'nobody')).toEqual({ yes: [] })
    // Nobody means one whose card they deleted.
    mutateStore(null, env.ticketStorePath, store => { delete store.tickets[String(one)] })
    expect(agreementsOf(env, 'm1')).toEqual({ yes: [{ chain, title: 'In and out' }], undo: { spec: steps[1], title: 'Print' } })
  })
})

describe('the same press, sent again because its answer never arrived', () => {
  const press = (id: number, name: string, then: AgreeAsk['then'] = 'live') => yes({ spec: id }, { then, via: 'companion', said: undefined, seen: summaryOf(env, now(id)).intent?.version ?? 'v', later: 'always', press: name })
  it('is answered with how it stands, also once it was taken back; another one is another yes', async () => {
    const id = await intent()
    expect((await press(id, 'one')).started).toMatchObject({ mode: 'live' })
    expect((await press(id, 'one')).started).toMatchObject({ mode: 'live' })
    rewrite(id, record => undoGesture(record, '2026-12-22T12:00:00.000Z'))
    expect(await press(id, 'one')).toMatchObject({ records: [{ state: 'intent' }], took: [] })
    expect(now(id).state).toBe('intent')
    expect((await press(id, 'two')).started).toMatchObject({ mode: 'live' })
  })
  it('is one while it waits for the reading; one that was refused can be sent again', async () => {
    const id = await intent({ openQuestions: [{ question: 'Who may export?' }] })
    await expect(press(id, 'one')).rejects.toMatchObject({ code: 'not-sufficient' })
    rewrite(id, record => ({ ...record, openQuestions: [], reading: reading('reading') }))
    noteUnderWay('reading', env, id, true)
    expect((await press(id, 'one')).kept).toEqual({ then: 'live' })
    dropKept(env, { spec: id })
    expect((await press(id, 'one')).kept).toBeUndefined()
    expect(keptAgreement(env, { spec: id })).toBeNull()
    noteUnderWay('reading', env, id, false)
  })
})
