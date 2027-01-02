import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clockText } from '../../../../server/mcp/v2/core/lang'
import { documentName, type Json, type JsonObject } from '../../../../server/modules/cloud-profiles/domain/contract'
import type { Reply } from '../answers'
import { agentsOf, ATLAS, at, atlas, BRISA, brisa, LAPTOP, LOGIN_MISSION, LOST, NOW, OLD_MISSION, plansOf, RESET_MISSION, spendOf, STUDIO } from './documents'
import { COMPUTERS, copyOf, deskOf, PROFILE, turnsIn } from './desk-of'

beforeEach(() => { vi.useFakeTimers({ now: NOW, toFake: ['Date'] }) })
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

const TURNS = turnsIn(ATLAS, { 'spec/2': STUDIO, 'spec/3': LAPTOP, 'spec/4': LOST, 'chain/K1': STUDIO })
const all = (more: Record<string, Json> = {}, options: Parameters<typeof deskOf>[1] = {}) => deskOf({ ...atlas(), ...brisa(), ...more }, { turns: TURNS, ...options })
interface Envelope { summary: string; data: Record<string, never> & { items: Array<Record<string, unknown>> }; state?: Record<string, unknown>; warnings?: string[]; untrusted: string[] }
const ok = ({ status, json }: Reply): Envelope => { expect(json).toMatchObject({ ok: true }); expect(status).toBe(200); return json as Envelope }
const ELSEWHERE = 'Studio, another computer, has it: here it can only be read.'

describe('projects', () => {
  it('are the ones of the profiles, each with its own', async () => {
    const { ask } = all(), { data } = ok(await ask('projects', { action: 'list', view: 'detail' }))
    expect(data.items).toEqual([
      { ref: 'project:atlas', id: ATLAS, slug: 'atlas', name: 'Atlas', provider: 'claude', providers: ['claude', 'codex'], profile: PROFILE, repositories: [
        { ref: 'repository:atlas/repo-app', id: 'repo-app', name: 'app', primary: true, integrationBranch: 'develop' }, { ref: 'repository:atlas/repo-api', id: 'repo-api', name: 'api', primary: false, integrationBranch: null },
      ] },
      expect.objectContaining({ slug: 'brisa', name: 'Brisa', providers: [], profile: PROFILE }),
    ])
    // No computer says which agents it has, and neither is it known where it is.
    expect(data.items[1]).not.toHaveProperty('provider')
    expect(ok(await ask('projects', { action: 'get', project: 'atlas' })).data).toMatchObject({ id: ATLAS, profile: PROFILE })
    expect(ok(await ask('projects', { action: 'repositories', project: ATLAS })).data.items).toMatchObject([{ name: 'app' }, { name: 'api' }])
  })

  describe('have the agents of the computers that have them open', () => {
    const says = (id: string, projects: string[], more: object = {}): Record<string, Json> => ({ [`computer/${id}`]: { app: '5.0.0', accepts: [], projects, ...more } as unknown as Json })
    const agents = async (ask: ReturnType<typeof deskOf>['ask']): Promise<unknown> => ok(await ask('projects', { action: 'list', view: 'detail' })).data.items.map(({ provider, providers }) => [provider, providers])

    it('also the ones that never worked in them, after the ones that did', async () => {
      const { ask } = all({ ...says(STUDIO, [ATLAS, BRISA], { engines: ['codex', 'claude'] }), ...says(LAPTOP, [ATLAS], { engines: ['gemini', 'codex'] }) })
      expect(await agents(ask)).toEqual([['claude', ['claude', 'codex', 'gemini']], ['codex', ['codex', 'claude']]])
    })
    it('the ones whose plans it has read, with one that does not say them: also without a session now', async () => {
      const { providers: [claude], limits } = plansOf(41) as unknown as { providers: object[]; limits: object[] }
      const { ask } = all(says(STUDIO, [BRISA], { plans: { providers: [{ ...claude, availability: 'signed-out', windows: [] }, { ...claude, providerId: 'codex' }], limits } }))
      expect(await agents(ask)).toEqual([['claude', ['claude', 'codex']], ['claude', ['claude', 'codex']]])
    })
    it('as soon as the computer says so, when nothing of the project has changed', async () => {
      const { ask, desk } = all(says(STUDIO, [BRISA], { engines: ['codex'] }))
      expect((await agents(ask) as unknown[])[1]).toEqual(['codex', ['codex']])
      desk.put([{ profile: PROFILE, copy: copyOf({ ...atlas(), ...brisa(), ...says(STUDIO, [BRISA], { engines: ['codex', 'claude'] }) }) }], new Set(), 'Ana', COMPUTERS)
      expect((await agents(ask) as unknown[])[1]).toEqual(['codex', ['codex', 'claude']])
    })
  })

  it('with one name are told apart', async () => {
    const other = '33333333-3333-4333-8333-333333333333', { ask } = deskOf({ ...atlas(), ...atlas(other) }), { data } = ok(await ask('projects', { action: 'list' }))
    expect(data.items.map(({ slug }) => slug)).toEqual(['atlas', `atlas-${other.slice(0, 8)}`])
    expect(ok(await ask('specs', { action: 'list', project: `atlas-${other.slice(0, 8)}` })).data.items.length).toBeGreaterThan(0)
  })

  it('that are not there are not found, which is not the same as not known', async () => {
    expect(await all().ask('projects', { action: 'get', project: 'nothing' })).toMatchObject({ status: 200, json: { ok: false, error: { code: 'not_found' } } })
  })
})

describe('Specs', () => {
  it('are on the board, and the deleted ones in the trash while they last', async () => {
    const { ask } = all(), { data } = ok(await ask('specs', { action: 'list', project: 'atlas', filter: { status: 'all' }, limit: 100 }))
    expect(data.items.map(({ ref }) => ref).sort()).toEqual([1, 2, 3, 4, 5, 6, 7].map(id => `spec:atlas/${id}`))
    expect(ok(await ask('specs', { action: 'trash', project: 'atlas' })).data.items).toEqual([{ ref: 'spec:atlas/8', title: 'Old idea', status: 'todo', deleted: at(-60).replace(':00.000Z', 'Z'), purge: '2026-04-01T09:00Z' }])
    expect(ok(await ask('specs', { action: 'search', project: 'atlas', query: 'LOGIN' })).data.items).toMatchObject([{ ref: 'spec:atlas/5', match: 'title' }])
  })

  it('say who builds them, how it goes, and nothing that can be done from here', async () => {
    const { ask } = all(), { data, state, warnings } = ok(await ask('specs', { action: 'get', ref: 'spec:atlas/2', view: 'detail' }))
    expect(data).toMatchObject({ title: 'Password reset', body: 'What Password reset is for', profile: 'Work' })
    expect(state).toMatchObject({ status: 'running', hold: { kind: 'elsewhere', reason: ELSEWHERE } })
    expect(state).not.toHaveProperty('offers')
    expect(warnings).toEqual(['partial: only the computers know the files of the Spec', 'partial: only the computers know the code the Spec changed', 'partial: only the computers know what each part of the Spec cost'])
    const { data: { rails } } = ok(await ask('specs', { action: 'record', project: 'atlas', options: { op: 'rails' } }))
    expect(rails).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 2, standing: 'working', step: { number: 2, of: 5, text: 'Write the mail' }, total: { workedMs: 960_000, spentUsd: 1.75, turns: 5 }, limit: { minutes: 90, spendUsd: 12 } }) as unknown,
      expect.objectContaining({ id: 4, standing: 'stopped', stop: expect.objectContaining({ rule: 'noProgress' }) as unknown }) as unknown,
    ]))
  })

  it('have their criteria, decisions and changes, and say what only a computer knows of the delivery', async () => {
    const { ask } = all(), built = ok(await ask('specs', { action: 'record', ref: 'spec:atlas/2', options: { op: 'state' } })).data as unknown as { record: Record<string, unknown>; gaps: Array<Record<string, unknown>>; notKnown: string[] }
    expect(built.record).toMatchObject({ criteria: [{ text: 'Password reset can be used' }, { text: 'Password reset is tested' }], decisions: [{ text: 'Links last one hour' }] })
    expect(built.gaps).toContainEqual({ kind: 'verification', notKnown: true, text: 'Only the computer that builds it knows whether its content is verified and reviewed.' })
    expect(built.notKnown).toEqual(['lastVerification', 'candidateHash', 'undelivered'])
    // One that nobody has built yet has nothing unknown.
    expect(ok(await ask('specs', { action: 'record', ref: 'spec:atlas/6', options: { op: 'state' } })).data).not.toHaveProperty('notKnown')
    const amended = ok(await ask('specs', { action: 'record', ref: 'spec:atlas/3', options: { op: 'state' } })).data as unknown as { record: { amendments: unknown[] } }
    expect(amended.record.amendments).toMatchObject([{ criterionId: 'C1', reason: 'The list may be long' }])
  })

  it.each([
    ['that wrote it a moment ago', { by: STUDIO, at: NOW - 60_000 }, 'checking'],
    ['that has written nothing for longer than a reading takes', { by: STUDIO, at: NOW - 6 * 60_000 }, 'unread'],
    ['that has not been seen for a while', { by: LAPTOP, at: NOW - 60_000 }, 'unread'],
    ['that is not in the account any more', { by: LOST, at: NOW - 60_000 }, 'unread'],
  ])('are being read where their record says so and it was a computer %s', async (_which, by, stage) => {
    const name = documentName(ATLAS, 'spec/1' as never), theme = atlas()[name] as JsonObject
    const { ask } = all({ [name]: { ...theme, record: { ...theme.record as JsonObject, repositoryIds: ['repo-app'], reading: { state: 'reading', round: 1, startedAt: at(-1) } } } }, { wrote: { [name]: by } })
    const { record, summary } = ok(await ask('specs', { action: 'record', ref: 'spec:atlas/1', options: { op: 'state' } })).data as unknown as { record: { reading: { state: string } }; summary: { intent: { stage: string } } }
    const { records } = ok(await ask('specs', { action: 'record', project: 'atlas', options: { op: 'summaries' } })).data as unknown as { records: Array<{ id: number; intent: { stage: string } }> }
    expect([summary.intent.stage, records.find(({ id }) => id === 1)!.intent.stage, record.reading.state]).toEqual([stage, stage, stage === 'checking' ? 'reading' : 'done'])
  })

  it('are the ones of a mission: the one it is about, and then the other Intents it is defining', async () => {
    const theme = documentName(ATLAS, 'spec/1' as never), more = (id: number) => ({ [documentName(ATLAS, `spec/${id}` as never)]: { ...atlas()[theme] as JsonObject, mission: LOGIN_MISSION } })
    const of = async (documents: Record<string, Json>): Promise<unknown[]> => {
      const { data } = ok(await all(documents).ask('specs', { action: 'record', project: 'atlas', options: { op: 'summaries', conversation: LOGIN_MISSION } })) as unknown as { data: { records: Array<Record<string, unknown>> } }
      return data.records.map(({ ref, state, conversationId }) => [ref, state, conversationId])
    }
    expect(await of({})).toEqual([['spec:atlas/5', 'delivered', LOGIN_MISSION]])
    expect(await of(more(1))).toEqual([['spec:atlas/1', 'intent', LOGIN_MISSION]])
    expect((await of({ ...more(1), ...more(11) })).sort()).toEqual([['spec:atlas/1', 'intent', LOGIN_MISSION], ['spec:atlas/11', 'intent', LOGIN_MISSION]])
  })

  it('have the rules of the project, and its chains', async () => {
    const { ask } = all(), rules = ok(await ask('specs', { action: 'record', project: 'atlas' }))
    expect(JSON.stringify(rules.data)).toContain('"minutes":90')
    const { data: { chains } } = ok(await ask('specs', { action: 'record', project: 'atlas', options: { op: 'chains' } })) as unknown as { data: { chains: Array<Record<string, unknown>> } }
    expect(chains).toMatchObject([{ id: 'K1', name: 'Accounts', current: 6, members: [{ id: 6, title: 'Invitations' }, { id: 7, waitsFor: 6 }], state: { hold: { kind: 'elsewhere', reason: expect.stringContaining('the whole chain K1') as string } } }])
    expect(chains[0]!.state).not.toHaveProperty('offers')
  })

  it('of a computer that left can only be read until another one goes on', async () => {
    const { data: { records } } = ok(await all().ask('specs', { action: 'record', project: 'atlas', options: { op: 'summaries' } })) as unknown as { data: { records: Array<{ id: number; hold?: { reason: string } }> } }
    expect(records.find(({ id }) => id === 4)!.hold!.reason).toBe('The computer that had it is not in the account any more: it can only be read until another computer continues it.')
  })
})

describe('missions', () => {
  it('are the ones of the project, with who has each', async () => {
    const { ask } = all(), { data } = ok(await ask('missions', { action: 'list', project: 'atlas', options: { view: 'mobile' } }))
    expect(data.items.map(({ id, title, elsewhere, isStreaming }) => [id, title, elsewhere, isStreaming])).toEqual([
      [RESET_MISSION, 'Password reset', { name: 'Studio', computerId: STUDIO, workingSince: at(-5) }, true], [expect.any(String), 'Accounts plan', { name: 'Studio', computerId: STUDIO }, false], [LOGIN_MISSION, 'Login page', { name: 'Laptop', computerId: LAPTOP }, false],
    ])
    expect(ok(await ask('missions', { action: 'list', project: 'atlas', filter: { archived: true } })).data.items).toMatchObject([{ ref: `mission:${OLD_MISSION}` }])
  })

  it('open with what was said, and with their Spec', async () => {
    const { ask } = all(), { data } = ok(await ask('missions', { action: 'get', ref: `mission:${LOGIN_MISSION}`, options: { view: 'mobile', cards: 'all' } })) as unknown as { data: Record<string, unknown> & { snapshotId: string } }
    expect(data).toMatchObject({ messages: [{ id: 'm1', role: 'user', content: 'I want a login page' }, { id: 'm2', content: 'Here it is, with a **café** theme' }], cards: [], live: { isStreaming: false }, conversation: { elsewhere: { name: 'Laptop' } }, spec: { ref: 'spec:atlas/5', state: 'delivered' } })
    // The app says what it has, and is given only what is not there.
    const again = ok(await ask('missions', { action: 'get', ref: `mission:${LOGIN_MISSION}`, options: { view: 'mobile', cards: 'all', base: data.snapshotId } }))
    expect(JSON.stringify(again)).not.toContain('I want a login page')
  })

  it('are found by what was said, whatever its accents', async () => {
    const { ask } = all()
    expect(ok(await ask('missions', { action: 'search', query: 'CAFE' })).data.items).toMatchObject([{ ref: `mission:${LOGIN_MISSION}`, match: 'content', messageId: 'm2', snippet: 'Here it is, with a **café** theme' }, { ref: `mission:${OLD_MISSION}` }])
    expect(ok(await ask('missions', { action: 'search', query: 'reset' })).data.items[0]).toMatchObject({ ref: `mission:${RESET_MISSION}`, match: 'title' })
  })

  it('that were not looked at in a search are said', async () => {
    const { ask, desk } = all(), first = ask('missions', { action: 'search', query: 'cafe' }), second = ask('missions', { action: 'search', query: 'mail' })
    expect(ok(await first).warnings).toEqual([expect.stringMatching(/^partial: \d missions were not searched$/)])
    expect(ok(await second)).toMatchObject({ data: { items: [{ match: 'content', messageId: 'm4' }] } })
    expect((await desk.missions.search('mail', 10)).unread).toBe(0)
  })

  it('whose words do not open are not empty', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { ask, desk } = all()
    vi.spyOn(desk.projects.get(ATLAS)!.copy, 'mission').mockRejectedValue(new Error('it does not open'))
    expect(await ask('missions', { action: 'get', ref: `mission:${LOGIN_MISSION}`, options: { view: 'mobile' } })).toMatchObject({ status: 409, json: { error: { code: 'not_available' } } })
  })
})

describe('what waits for the person, and today', () => {
  it('is what the documents say, and it is said that there may be more', async () => {
    const { ask } = all(), { data, warnings } = ok(await ask('inbox', { action: 'list', view: 'detail' }))
    expect(data.items.map(({ kind, title }) => [kind, title])).toEqual([['amendment', 'Session list'], ['stopped', 'Export to CSV']])
    expect(warnings).toEqual(['partial: only the computers know the missions, limits and links that wait on one of them'])
    expect(ok(await ask('inbox', { action: 'open', ref: data.items[0]!.ref })).data).toMatchObject({ title: 'Session list' })
  })

  it('has nothing of a Spec that was deleted, in the trash or gone from it, although it keeps all that it asked', async () => {
    const asking = (trashedAt?: string): Record<string, Json> => Object.fromEntries(['spec/3', 'spec/4'].map(local => { const name = documentName(ATLAS, local as never); return [name, { ...atlas()[name] as object, ...(trashedAt ? { trashedAt } : {}) } as Json] }))
    const listed = async (trashedAt?: string) => ok(await all(asking(trashedAt)).ask('inbox', { action: 'list' })).data.items.map(({ kind }) => kind)
    expect(await listed()).toEqual(['amendment', 'stopped'])
    for (const trashedAt of [at(-60), '2025-01-01T00:00:00.000Z']) expect(await listed(trashedAt), trashedAt).toEqual([])
    expect(ok(await all(asking(at(-60))).ask('overview', { action: 'app' })).data).toMatchObject({ counts: { needsYou: 0 } })
  })

  it('has the deliveries that wait, as the computer that has each one says it, whatever that computer lets this phone ask', async () => {
    const spec = documentName(ATLAS, 'spec/3' as never), { progress: _none, ...session } = atlas()[spec] as Record<string, Json>, seen = 'x'.repeat(43)
    const asking = (delivery: Json, by = LAPTOP, more: object = {}): Record<string, Json> => ({ [spec]: { ...session, ...more, progress: { [by]: { workedMs: 1000, spentUsd: null, turns: 1, asks: { delivery } } } } as Json })
    const listed = async (documents: Record<string, Json>, options?: Parameters<typeof deskOf>[1]) => ok(await all(documents, options).ask('inbox', { action: 'list', view: 'detail' })).data.items.filter(({ kind }) => kind === 'delivery')
    const word = asking({ waits: 'word', seen })
    expect(await listed(word)).toEqual([expect.objectContaining({ ref: `inbox:${ATLAS}:delivery:3`, title: 'Session list', subject: 'spec:atlas/3', delivery: { waits: 'word' } })])
    expect(ok(await all(word).ask('inbox', { action: 'open', ref: `inbox:${ATLAS}:delivery:3` })).data).toMatchObject({ title: 'Session list' })
    expect(ok(await all(word).ask('overview', { action: 'app' })).data).toMatchObject({ counts: { needsYou: 3 } })
    expect(await listed(asking({ waits: 'findings', findings: ['F1'], seen }))).toHaveLength(1)
    // Nobody has it any more, and one that did still says it.
    expect(await listed(word, { turns: {} })).toHaveLength(1)
    // It passed to another computer, which has verified nothing yet; it is of one that left; it is in the trash.
    expect(await listed(asking({ waits: 'word', seen }, STUDIO))).toEqual([])
    expect(await listed(asking({ waits: 'word', seen }, LOST), { turns: turnsIn(ATLAS, { 'spec/3': LOST }) })).toEqual([])
    expect(await listed(asking({ waits: 'word', seen }, LAPTOP, { trashedAt: at(-60) }))).toEqual([])
    // Another computer ended it, and gave back its turn, while the one that was asking was off.
    const { record } = session as unknown as { record: object }
    for (const state of ['closed', 'discarded', 'stopped', 'saved']) expect(await listed(asking({ waits: 'word', seen }, LAPTOP, { record: { ...record, state } }), { turns: {} })).toEqual([])
  })

  it('counts what is being built, and what was spent on every computer', async () => {
    const { data, warnings } = ok(await all().ask('overview', { action: 'app' }))
    expect(data).toMatchObject({ mood: 'needs_you', counts: { needsYou: 2, building: 1, projects: 2, missionsRunning: 1 }, building: [{ ref: 'spec:atlas/2', step: '2/5 Write the mail', hold: { reason: ELSEWHERE } }], spend: { todayUsd: 2.5 } })
    expect(data.spend).toEqual({ todayUsd: 2.5 })
    expect(warnings).toEqual(expect.arrayContaining(['partial: only the computers know what is left of each provider']))
    expect(ok(await all().ask('overview', { action: 'project', project: 'atlas' })).data).toMatchObject({ project: 'project:atlas' })
  })
})

describe('spending', () => {
  it('adds up what each computer says', async () => {
    const { ask } = all(), { data, warnings } = ok(await ask('insights', { action: 'spend', project: 'atlas', view: 'detail' }))
    expect(data).toMatchObject({ usd: 2.5, runs: 6, byProvider: [{ provider: 'claude', usd: 2.5 }], byComputer: [{ name: 'Studio', usd: 2 }, { name: 'Laptop', usd: 0.5 }] })
    // That there are no limits would be something to say, and nobody here knows it.
    for (const field of ['caps', 'top', 'onlyThisComputer']) expect(data).not.toHaveProperty(field)
    expect(warnings).toEqual(['partial: only the computers know the spending limits'])
  })

  it('of all the projects says which one spent most', async () => {
    const { data } = ok(await all().ask('insights', { action: 'spend' }))
    expect(data).toMatchObject({ usd: 2.5, top: [{ ref: 'project:atlas', usd: 2.5 }] })
    for (const field of ['caps', 'byProvider', 'onlyThisComputer']) expect(data).not.toHaveProperty(field)
  })

  it('of a month that is over is there too', async () => {
    const january = { [documentName(ATLAS, `spend/${STUDIO}/2026-01`)]: spendOf(STUDIO, 7, '2026-01-10') }
    expect(ok(await all(january).ask('insights', { action: 'spend', project: 'atlas', since: 'all' })).data).toMatchObject({ usd: 9.5 })
  })
})

describe('every answer', () => {
  it('tells what is not there from what is not known here', async () => {
    const { ask } = all(), code = async (tool: string, args: Record<string, unknown>): Promise<unknown> => { const { status, json } = await ask(tool, args); return [status, (json as { error?: { code: string } }).error?.code] }
    expect(await code('specs', { action: 'get', ref: 'spec:atlas/99' })).toEqual([200, 'not_found'])
    expect(await code('specs', { action: 'record', ref: 'spec:atlas/99', options: { op: 'state' } })).toEqual([200, 'not_found'])
    // The card is there, and nobody has written what it is for.
    expect(await code('specs', { action: 'record', ref: 'spec:brisa/1', options: { op: 'state' } })).toEqual([200, undefined])
    expect(await code('missions', { action: 'get', ref: `mission:${ATLAS}` })).toEqual([200, 'not_found'])
    expect(await code('specs', { action: 'list', project: 'atlas', cursor: 'nothing' })).toEqual([200, 'invalid_input'])
    expect(await code('specs', { action: 'record', ref: 'spec:atlas/2', options: { op: 'history' } })).toEqual([409, 'not_available'])
  })

  it('is in the language that is asked for, or in the one of the app', async () => {
    const { ask } = all(), reason = async (lang?: unknown): Promise<unknown> => (ok(await ask('specs', { action: 'get', ref: 'spec:atlas/2', ...(lang ? { lang } : {}) })).state as { hold: { reason: string } }).hold.reason
    expect(await reason()).toBe(ELSEWHERE)
    expect(await reason('es')).toContain('otro ordenador')
    for (const wrong of ['xx', 7, { a: 1 }]) expect(await reason(wrong)).toBe(ELSEWHERE)
    for (const lang of ['de', 'fr', 'it', 'ja', 'pt', 'zh']) expect(await reason(lang)).not.toBe(ELSEWHERE)
    // Also what a tool says by itself of a part that is missing: it is said once, and not again as if it had failed.
    for (const lang of ['de', 'en', 'es', 'fr', 'it', 'ja', 'pt', 'zh']) expect(ok(await ask('insights', { action: 'spend', project: 'atlas', lang })).warnings).toEqual(['partial: only the computers know the spending limits'])
  })

  it('names the texts that somebody else wrote', async () => {
    expect(ok(await all().ask('specs', { action: 'get', ref: 'spec:atlas/2' })).untrusted).toContain('/data/title')
  })

  it('without what a tool asked for and nobody knows is not given', async () => {
    const { ask, desk } = all(), error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.spyOn(desk.missions, 'list').mockImplementation(() => { throw new Error('broken') })
    expect(await ask('missions', { action: 'list' })).toEqual({ status: 409, json: { v: 2, ok: false, summary: 'specrails_missions(list) is not available here', error: { code: 'not_available', message: 'specrails_missions(list) is only known, or done, on one of the computers.', retryable: false } } })
    expect(error).toHaveBeenCalled()
    // Only that one: another that goes on at the same time knows what it asked for.
    const [missions, projects] = await Promise.all([ask('missions', { action: 'list' }), ask('projects', { action: 'list' })])
    expect([missions.status, projects.status]).toEqual([409, 200])
  })

  it('says how a computer that is not seen left things, not how they are', async () => {
    const { ask } = all({}, { computers: COMPUTERS.map(computer => ({ ...computer, lastSeenAt: at(-600) })) })
    expect(ok(await ask('specs', { action: 'get', ref: 'spec:atlas/2' })).state).toMatchObject({ hold: { reason: `${ELSEWHERE} That computer was last seen: ${clockText('en', at(-600))}.` } })
    expect(ok(await ask('overview', { action: 'app' })).data).toMatchObject({ counts: { missionsRunning: 0 } })
  })
})

describe('what is left of the plans, and what a mission used', () => {
  const says = (id: string, projects: string[], used?: number): Record<string, Json> => ({ [`computer/${id}`]: { app: '5.0.0', accepts: [], projects, ...(used === undefined ? {} : { plans: plansOf(used) }) } as unknown as Json })
  const percent = async (ask: ReturnType<typeof deskOf>['ask'], args: object = {}): Promise<unknown> => (ok(await ask('insights', { action: 'usage', ...args })).data as unknown as { providers: Array<{ freshness: string; observedAt: string; windows: Array<{ usedPct: number }> }> }).providers.map(({ freshness, observedAt, windows }) => [freshness, observedAt, windows[0]!.usedPct])

  it('are the ones of the computer that is named, of now while it is there and as old when it is not', async () => {
    const { ask } = all({ ...says(STUDIO, [ATLAS], 41), ...says(LAPTOP, [ATLAS], 90) })
    expect(await percent(ask, { on: STUDIO })).toEqual([['fresh', at(0), 41]])
    expect(await percent(ask, { on: LAPTOP })).toEqual([['stale', at(-200), 90]])
    expect(ok(await ask('insights', { action: 'quota', on: LAPTOP })).data).toMatchObject({ providers: [{ provider: 'claude', level: 'ok', usedPct: 90 }] })
  })
  it('are the ones of the computer heard of last when none is named, and of one that has the project when there is one', async () => {
    const { ask } = all({ ...says(STUDIO, [], 41), ...says(LAPTOP, [ATLAS], 90) })
    expect([await percent(ask), await percent(ask, { project: ATLAS })]).toEqual([[['fresh', at(0), 41]], [['stale', at(-200), 90]]])
  })
  it('are not known with an earlier Specrails', async () => {
    const { ask } = all(says(STUDIO, [ATLAS]))
    for (const args of [{}, { on: STUDIO }, { on: 'nobody' }]) for (const action of ['usage', 'quota']) expect(await ask('insights', { action, ...args })).toMatchObject({ status: 409, json: { error: { code: 'not_available' } } })
    expect(await ask('missions', { action: 'usage', ref: `mission:${RESET_MISSION}` })).toMatchObject({ json: { ok: false } })
  })
  it('a mission says what each of its agents used, as the computer that has it says it', async () => {
    const name = documentName(ATLAS, `mission/${RESET_MISSION}` as never)
    const mission = { ...atlas()[name] as JsonObject, usage: { [LAPTOP]: { workedMs: 1, spentUsd: 1, turns: 9, agents: agentsOf(99) }, [STUDIO]: { workedMs: 1, spentUsd: 1, turns: 1, agents: agentsOf(30) } } } as unknown as Json
    const { ask } = all({ [name]: mission, ...says(STUDIO, [ATLAS], 41) })
    const { data } = ok(await ask('missions', { action: 'get', ref: `mission:${RESET_MISSION}`, options: { view: 'mobile', cards: 'all' } }))
    expect(data.usage).toMatchObject({ headline: 'tokens', processedTokens: 30, plan: 'Max', shares: { main: 1 }, context: { percent: 10 } })
    expect(ok(await ask('missions', { action: 'usage', ref: `mission:${RESET_MISSION}` })).data).toMatchObject({ totals: { processedTokens: 30 }, agents: [{ id: 'main', processedTokens: 30 }] })
  })
})
