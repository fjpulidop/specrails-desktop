import { translator } from '../core/lang'
import { createScheduleStore } from '../../../modules/schedule/adapters/store'
import { world } from '../../../modules/schedule/__fixtures__/world'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.fn()
vi.mock('../core/loopback', () => ({ api: (...args: unknown[]) => api(...args) }))

import { specRecordActions } from './spec-records'
import { V2ToolError } from '../core/envelope'
import type { V2CallContext } from '../core/registry'
import { matchesPointer } from '../__fixtures__/untrusted-pointer'
import type { ProjectRow } from '../../../desktop-db'
import { initDesktopDb } from '../../../desktop-db'

// `specrails_specs(record)`: reading a card's Spec, and the person's changes to it.

const row = { id: 'p1', slug: 'proj', name: 'Proj' } as unknown as ProjectRow
const action = specRecordActions(() => ({ row, id: 7, ref: 'spec:proj/7' as never })).record
const desktopDb = initDesktopDb(':memory:')
const ctx = ({ v2, ...over }: Record<string, unknown> = {}) => ({ v2: { t: (key: string) => key, project: () => row, state: (input: object) => input, ...(v2 as object | undefined) }, desktopDb, ...over }) as unknown as V2CallContext
const body = { record: { id: 7, state: 'intent' }, persisted: true, summary: { criteria: { total: 2 } }, rules: { keepTheBar: true }, changed: [] }

beforeEach(() => { api.mockReset(); api.mockResolvedValue(body) })

describe('specrails_specs(record)', () => {
  it('reads without options.op, and needs more permission the more it changes', () => {
    expect(action.tier({ ref: 'spec:proj/7' })).toBe('read')
    expect(action.tier({ ref: 'spec:proj/7', options: { op: 'edit' } })).toBe('write')
    expect(action.tier({ ref: 'spec:proj/7', options: { op: 'rule' } })).toBe('destructive')
    expect(action.tier({ ref: 'spec:proj/7', options: { op: 'state' } })).toBe('read')
    expect(action.tier({ ref: 'spec:proj/7', options: { op: 'deliver' } })).toBe('ai-spawn')
    expect(action.tier({ ref: 'spec:proj/7', options: { op: 'take_back' } })).toBe('destructive')
    expect(action.tier({ ref: 'spec:proj/7', options: { op: 'retry' } })).toBe('ai-spawn')
    expect(action.tier({ options: { op: 'rails' } })).toBe('read')
    expect(action.tier({ ref: 'spec:proj/7', options: { op: 'discard' } })).toBe('write')
  })

  it('reads the Spec of a card, or the project rules when no card is named', async () => {
    const read = await action.handler(ctx(), { ref: 'spec:proj/7' }) as { data: Record<string, unknown> }
    expect(api).toHaveBeenCalledWith(expect.anything(), 'GET', '/projects/p1/tickets/7/record')
    expect(read.data).toMatchObject({ ref: 'spec:proj/7', persisted: true, record: { state: 'intent' }, rules: { keepTheBar: true } })
    api.mockResolvedValue({ rules: { keepTheBar: true }, changed: [], defaults: {} })
    await action.handler(ctx(), {})
    expect(api).toHaveBeenLastCalledWith(expect.anything(), 'GET', '/projects/p1/spec-rules')
  })

  it('tells the agent of a mission how what they ask for there gets into a Spec that another conversation builds', async () => {
    const read = async (state: string, over: Record<string, unknown>) => { api.mockResolvedValue({ ...body, record: { id: 7, state, conversationId: 'builder' } }); return (await action.handler(ctx(over), { ref: 'spec:proj/7' }) as { data: Record<string, unknown> }).data.next }
    const mission = { firstPartyAgent: true, originConversationId: 'm1' }
    expect(await read('delivered', mission)).toMatch(/^mission:builder builds it\. .*specrails_mission\(amend\), with spec 7 and all they wrote in words/)
    expect(await read('building', mission)).toBeDefined()
    // Not to who builds it, nor of what nobody builds, nor to an assistant outside, who has no words of theirs to copy.
    expect([await read('delivered', { ...mission, originConversationId: 'builder' }), await read('saved', mission), await read('delivered', {})]).toEqual([undefined, undefined, undefined])
  })

  it('leaves what is the person’s to them, and tells the agent of their mission how it passes on what they said', async () => {
    const agent = ctx({ firstPartyAgent: true, originConversationId: 'm1', v2: { t: (key: string, values: Record<string, unknown> = {}) => [key, ...Object.values(values)].join(' ') } })
    const refused = async (op: string) => (await action.handler(agent, { ref: 'spec:proj/7', options: { op, chain: 'K1' } }).then(() => { throw new Error('it went through') }, (error: V2ToolError) => error)).message
    expect(await refused('check')).toBe('specs.error.person_only specs.error.in_their_words specrails_mission(agree)')
    expect(await refused('undo')).toContain('specrails_mission(undo)')
    expect(await refused('edit')).toContain('specrails_mission(intent)')
    expect([await refused('decide'), await refused('filled_in')]).toEqual(Array(2).fill('specs.error.person_only specs.error.in_their_words specrails_mission(decide)'))
    // A rule is never passed on.
    expect(await refused('rule')).toBe('specs.error.person_only')
    expect(api).not.toHaveBeenCalled()
  })

  it('sends each change to its route', async () => {
    // A launch asks afterwards what it goes on without.
    const call = async (options: Record<string, unknown>, extra: Record<string, unknown> = {}) => { await action.handler(ctx(), { ref: 'spec:proj/7', options, ...extra }); return api.mock.calls.filter(([, , path]) => !String(path).endsWith('/commands')).at(-1)!.slice(1) }
    expect(await call({ op: 'edit' }, { patch: { title: 'T' } })).toEqual(['PUT', '/projects/p1/tickets/7/record/intent', { title: 'T' }])
    // Inside options too, as every other op takes its input; and an edit with nothing in it is refused, never "updated".
    expect(await call({ op: 'edit', patch: { openQuestions: [{ question: 'Q?', delegated: true }] } })).toEqual(['PUT', '/projects/p1/tickets/7/record/intent', { openQuestions: [{ question: 'Q?', delegated: true }] }])
    expect(await call({ op: 'accept', criteria: ['C1'] })).toEqual(['POST', '/projects/p1/tickets/7/record/accept', { ids: ['C1'] }])
    expect(await call({ op: 'accept' })).toEqual(['POST', '/projects/p1/tickets/7/record/accept', {}])
    expect(await call({ op: 'dismiss', mark: 'M2' })).toEqual(['POST', '/projects/p1/tickets/7/record/marks/M2/dismiss', {}])
    expect(await call({ op: 'answer_mark', mark: 'M1', answer: 'best-time' })).toEqual(['POST', '/projects/p1/tickets/7/record/marks/M1/answer', { answer: 'best-time' }])
    expect(await call({ op: 'answer_mark', mark: 'M1', delegated: true })).toEqual(['POST', '/projects/p1/tickets/7/record/marks/M1/answer', { delegated: true }])
    expect(await call({ op: 'repositories', repositories: ['specrails-web'] })).toEqual(['PUT', '/projects/p1/tickets/7/record/repositories', { repositories: ['specrails-web'] }])
    expect(await call({ op: 'decide', text: 'Comma.', reason: 'Standard.' })).toEqual(['POST', '/projects/p1/tickets/7/record/decisions', { text: 'Comma.', reason: 'Standard.', criteria: undefined, replaces: undefined, beforePublishing: undefined }])
    expect((await call({ op: 'decide', text: 'The phone is empty.', reason: 'Nobody gave it.', replaces: ['D2'], beforePublishing: true }))[2]).toMatchObject({ replaces: ['D2'], beforePublishing: true })
    expect(await call({ op: 'filled_in', decision: 'D3' })).toEqual(['PUT', '/projects/p1/tickets/7/build/decisions/D3/filled-in', { filledIn: true }])
    expect(await call({ op: 'filled_in', decision: 'D3', filledIn: false })).toEqual(['PUT', '/projects/p1/tickets/7/build/decisions/D3/filled-in', { filledIn: false }])
    expect(await call({ op: 'amend', change: 'retired', criterion: 'C2', reason: 'r' })).toEqual(['POST', '/projects/p1/tickets/7/record/amendments', { change: 'retired', criterionId: 'C2', text: undefined, kind: undefined, shown: undefined, reason: 'r', replaces: undefined }])
    expect((await call({ op: 'amend', change: 'retired', criterion: 'C2', reason: 'r', replaces: ['D1'] }))[2]).toMatchObject({ replaces: ['D1'] })
    expect(await call({ op: 'answer', amendment: 'A1', accept: false })).toEqual(['POST', '/projects/p1/tickets/7/record/amendments/A1/decide', { accept: false }])
    expect(await call({ op: 'rule', rule: 'budget', value: { minutes: 60, spendUsd: null } })).toEqual(['PUT', '/projects/p1/tickets/7/record/rules/budget', { value: { minutes: 60, spendUsd: null } }])
    expect(await call({ op: 'rule', rule: 'budget' })).toEqual(['PUT', '/projects/p1/tickets/7/record/rules/budget', {}])
    expect(await call({ op: 'auto_check' })).toEqual(['POST', '/projects/p1/tickets/7/record/auto-check', {}])
    expect(await call({ op: 'stop_auto_check' })).toEqual(['POST', '/projects/p1/tickets/7/record/auto-check/stop', {}])
    expect(await call({ op: 'check' })).toEqual(['POST', '/projects/p1/tickets/7/record/check', {}])
    expect(await call({ op: 'save' })).toEqual(['POST', '/projects/p1/tickets/7/record/save', {}])
    expect(await call({ op: 'start', mode: 'alone', conversation: 'conv-1' })).toEqual(['POST', '/projects/p1/tickets/7/build/start', { mode: 'alone', conversationId: 'conv-1' }])
    expect(await call({ op: 'verify', only: ['C1'] })).toEqual(['POST', '/projects/p1/tickets/7/build/verify', { only: ['C1'], waitMs: undefined }])
    expect(await call({ op: 'deliver' })).toEqual(['POST', '/projects/p1/tickets/7/build/deliver', { byPerson: true, waitMs: undefined }])
    expect(await call({ op: 'deliver', accept: true })).toEqual(['POST', '/projects/p1/tickets/7/build/deliver', { byPerson: true, acceptOpenFindings: true, waitMs: undefined }])
    expect(await call({ op: 'review' })).toEqual(['POST', '/projects/p1/tickets/7/build/review', { waitMs: undefined }])
    expect(await call({ op: 'take_back', reason: 'Wrong branch.' })).toEqual(['POST', '/projects/p1/tickets/7/build/take-back', { reason: 'Wrong branch.' }])
    expect(await call({ op: 'stop' })).toEqual(['POST', '/projects/p1/tickets/7/build/stop-by-person', {}])
    expect(await call({ op: 'retry' })).toEqual(['POST', '/projects/p1/tickets/7/build/retry', {}])
    expect(await call({ op: 'state' })).toEqual(['GET', '/projects/p1/tickets/7/build/state', undefined])
    expect(await call({ op: 'discard' })).toEqual(['POST', '/projects/p1/tickets/7/record/discard', {}])
    expect(await call({ op: 'restore' })).toEqual(['POST', '/projects/p1/tickets/7/record/restore', {}])
    expect(await call({ op: 'close' })).toEqual(['POST', '/projects/p1/tickets/7/record/close', {}])
    await action.handler(ctx(), { options: { op: 'rule', rule: 'noProgress', value: null } })
    expect(api).toHaveBeenLastCalledWith(expect.anything(), 'PUT', '/projects/p1/spec-rules/noProgress', { value: null })
  })

  it('tells an assistant how a Spec that is being built stands with what its card says, and the phone with the whole of it', async () => {
    const criterion = { id: 'C1', text: 'It is dark', kind: 'checkable', accepted: true, proposedBy: 'person' }
    const record = { id: 7, state: 'building', criteria: [criterion], decisions: [], openQuestions: [], marks: [{ id: 'M1', state: 'dismissed' }], createdAt: '2026-12-19T10:00:00Z' }
    api.mockResolvedValue({ ...body, record, elapsedMs: 1 })
    const read = async (over: Record<string, unknown>) => await action.handler(ctx(over), { ref: 'spec:proj/7', options: { op: 'state' } }) as { data: { record: Record<string, unknown> }; capTokens?: number }
    const brief = await read({ v2: { view: 'summary' } })
    expect(brief.data).toMatchObject({ elapsedMs: 1, record: { state: 'building', criteria: [{ id: 'C1', text: 'It is dark' }] } })
    for (const key of ['marks', 'createdAt']) expect(brief.data.record).not.toHaveProperty(key)
    // A Spec with all its criteria is longer than what an answer may be by default.
    expect(brief.capTokens).toBeGreaterThan(1_500)
    for (const over of [{ v2: { view: 'detail' } }, { v2: { view: 'summary' }, sessionState: { companion: true } }]) expect((await read(over)).data.record).toEqual(record)
  })

  it('says what became of the Spec, and of a delivery whether it went out', async () => {
    const after = async (options: Record<string, unknown>, answered: Record<string, unknown>) => {
      api.mockImplementation(async (_ctx, _method, path: string) => path.endsWith('/commands') ? { commands: [] } : answered)
      const done = await action.handler(ctx(), { ref: 'spec:proj/7', options }) as { summary: string }
      return done.summary
    }
    const now = (state: string) => ({ ...body, record: { ...body.record, state } })
    expect(await after({ op: 'deliver' }, { delivered: true, pullRequests: [] })).toBe('specs.summary.now.delivered')
    expect(await after({ op: 'deliver' }, { running: true, elapsedMs: 40_000 })).toBe('specs.summary.delivering')
    expect(await after({ op: 'deliver' }, { delivered: false, step: 'verification', reason: 'npm test failed.' })).toBe('specs.summary.not_delivered')
    for (const [op, state] of [['save', 'saved'], ['start', 'building'], ['stop', 'stopped'], ['take_back', 'stopped'], ['close', 'closed'], ['discard', 'discarded']]) expect(await after({ op }, now(state!))).toBe(`specs.summary.now.${state}`)
    // An Intent that is taken up again is not anywhere else, and an edit only changes it.
    expect(await after({ op: 'restore' }, now('intent'))).toBe('specs.summary.record_changed')
    expect(await after({ op: 'dismiss', mark: 'M1' }, now('saved'))).toBe('specs.summary.record_changed')
  })

  it('says which list a Spec or a chain left when it is launched before its hour', async () => {
    const w = world({ now: new Date().toISOString() }), startsAt = new Date(Date.now() + 3_600_000).toISOString(), endsAt = new Date(Date.now() + 7_200_000).toISOString()
    w.projects.add('p1'); w.has(7, { projectId: 'p1' })
    const { groupId } = await w.schedule.act({ do: 'add', items: [7].map(spec => ({ projectId: 'p1', what: { spec } })), by: 'app', startsAt, endsAt, timeZone: 'Europe/Madrid', spendUsd: null })
    const { groups, items } = w.store.read()
    createScheduleStore(desktopDb).save({ groups, items })
    api.mockImplementation(async () => body)
    expect(await action.handler(ctx(), { ref: 'spec:proj/7', options: { op: 'start', mode: 'alone' } })).toMatchObject({ data: { leftSchedule: { ref: `schedule:${groupId}`, startsAt: groups[0]!.startsAt } } })
    createScheduleStore(desktopDb).save({ items: items.map(item => ({ ...item, state: 'left' as const })) })
    expect(((await action.handler(ctx(), { ref: 'spec:proj/7', options: { op: 'start', mode: 'alone' } })) as { data: object }).data).not.toHaveProperty('leftSchedule')
  })
  it('shows what a launch would run that was written elsewhere, and accepts what the person was shown', async () => {
    const waits = [{ hash: 'h1', kind: 'proof', spec: 7, criterionId: 'C1', repositoryId: 'r', command: 'npm', args: ['run', 'e2e'], cwd: 'web' }, { hash: 'h2', kind: 'verification', repositoryId: 'r', command: 'make', args: ['check'], env: ['DB'], from: { computer: 'Studio' } }]
    api.mockImplementation(async (_ctx, _method, path: string) => path.endsWith('/commands') ? { commands: waits } : path.endsWith('/accept') ? { commands: [waits[1]] } : body)
    expect([action.tier({ options: { op: 'commands' } }), action.tier({ options: { op: 'accept_commands' } }), action.confirm({ options: { op: 'commands' } }), action.confirm({ options: { op: 'accept_commands' } })]).toEqual(['read', 'write', null, 'risky'])
    const listed = await action.handler(ctx({ firstPartyAgent: true }), { ref: 'spec:proj/7', options: { op: 'commands' } })
    expect(listed).toMatchObject({ data: { commands: waits }, untrusted: ['/data/commands'] })
    // A launch goes on, and says what it goes on without.
    expect(await action.handler(ctx(), { ref: 'spec:proj/7', options: { op: 'start', mode: 'alone' } })).toMatchObject({ data: { notAccepted: waits }, warnings: ['specs.summary.launched_without'] })
    expect(api).toHaveBeenCalledWith(expect.anything(), 'POST', '/projects/p1/tickets/7/build/start', { mode: 'alone', conversationId: undefined })
    expect(await action.handler(ctx(), { options: { op: 'launch_chain', chain: 'K1' } })).toMatchObject({ data: { notAccepted: waits } })
    // It is launched all the same when that cannot be known.
    api.mockImplementation(async (_ctx, _method, path: string) => { if (path.endsWith('/commands')) throw new Error('no answer'); return body })
    expect(await action.handler(ctx(), { ref: 'spec:proj/7', options: { op: 'start', mode: 'alone' } })).toMatchObject({ data: { ref: 'spec:proj/7' } })
    api.mockImplementation(async (_ctx, _method, path: string) => path.endsWith('/commands') ? { commands: waits } : path.endsWith('/accept') ? { commands: [waits[1]] } : body)

    const args = { ref: 'spec:proj/7', options: { op: 'accept_commands', commands: ['h1'] } }, words = { t: (key: string, values: Record<string, string> = {}) => `${key} ${values.commands ?? ''}`, project: () => row }
    expect((await action.preview(ctx({ v2: words }), args)).effect).toBe('specs.confirm.accept_commands cd web && npm run e2e')
    expect(await action.handler(ctx(), args)).toMatchObject({ data: { commands: [waits[1]] } })
    expect(api).toHaveBeenLastCalledWith(expect.anything(), 'POST', '/projects/p1/tickets/7/build/commands/accept', { commands: ['h1'] })
    await action.handler(ctx(), { options: { op: 'accept_commands', chain: 'K1', commands: ['h1', 'h2'] } })
    expect(api).toHaveBeenLastCalledWith(expect.anything(), 'POST', '/projects/p1/spec-chains/K1/commands/accept', { commands: ['h1', 'h2'] })
    // The yes is to the commands as they were read, and to nothing in general.
    await expect(action.preview(ctx(), { ...args, options: { op: 'accept_commands', commands: ['h1', 'h3'] } })).rejects.toMatchObject({ code: 'stale' })
    await expect(action.handler(ctx(), { ...args, options: { op: 'accept_commands' } })).rejects.toMatchObject({ code: 'invalid_input' })
  })

  it('never lets a phone or the agent of a mission accept them', async () => {
    const args = { ref: 'spec:proj/7', options: { op: 'accept_commands', commands: ['h1'] } }
    for (const caller of [ctx({ sessionState: { companion: true } }), ctx({ firstPartyAgent: true })]) {
      await expect(action.preview(caller, args)).rejects.toMatchObject({ code: 'unauthorized' })
      await expect(action.handler(caller, args)).rejects.toMatchObject({ code: 'unauthorized' })
    }
    expect(api).not.toHaveBeenCalled()
  })

  it('lists the rails of the project for anyone who asks, each with the ref of its Spec', async () => {
    api.mockResolvedValue({ rails: [{ id: 7, title: 'Export', standing: 'stopped', stop: { rule: 'budget', reason: 'Out of time.' } }], capacity: 2 })
    for (const caller of [ctx(), ctx({ firstPartyAgent: true })]) {
      const listed = await action.handler(caller, { options: { op: 'rails' } }) as { data: Record<string, unknown> }
      expect(api).toHaveBeenLastCalledWith(expect.anything(), 'GET', '/projects/p1/spec-rails')
      expect(listed.data).toEqual({ rails: [{ id: 7, title: 'Export', standing: 'stopped', stop: { rule: 'budget', reason: 'Out of time.' }, ref: 'spec:proj/7', status: 'needs_you' }], capacity: 2 })
    }
  })

  it('lists what is over on the rails for anyone who asks, with the ref of each Spec', async () => {
    api.mockResolvedValue({ archived: [{ kind: 'chain', id: 'K1', name: 'Web', outcome: 'completed', done: 1, total: 1, members: [{ id: 7, title: 'Export', state: 'closed' }] }] })
    expect(action.tier({ options: { op: 'archived_rails' } })).toBe('read')
    const listed = await action.handler(ctx({ firstPartyAgent: true }), { options: { op: 'archived_rails' } }) as { data: Record<string, unknown> }
    expect(api).toHaveBeenLastCalledWith(expect.anything(), 'GET', '/projects/p1/spec-rails/archived')
    expect(listed.data).toMatchObject({ archived: [{ id: 'K1', outcome: 'completed', members: [{ ref: 'spec:proj/7' }] }] })
  })

  describe('of a Spec whose rail is at rest', () => {
    const wait = { since: '2026-12-22T01:00:00Z', next: new Date(Date.now() + 900_000).toISOString(), said: 'API Error: 529 Overloaded' }
    const signin = { since: '2026-12-22T01:00:00Z', said: 'API Error: 401' }
    const retry = (ref: string) => ({ id: 'retry', labelKey: 'core.offer.retry', call: { tool: 'specrails_specs', args: { action: 'record', ref, options: { op: 'retry' } } } })
    const marked = (envelope: { untrusted?: string[] }, field: string): boolean => (envelope.untrusted ?? []).some(pattern => matchesPointer(pattern, field))
    it('says in the list of the rails which wait, for what and until when, and which only wait for the person', async () => {
      api.mockResolvedValue({ rails: [{ id: 7, standing: 'paused-provider', wait }, { id: 8, standing: 'paused-signin', wait: signin }, { id: 9, standing: 'working' }, { id: 10, standing: 'paused-limit' }], capacity: 2 })
      const listed = await action.handler(ctx(), { options: { op: 'rails' } }) as { data: { rails: Array<Record<string, unknown>> }; untrusted?: string[] }
      expect(listed.data.rails.map(({ status, hold }) => [status, hold])).toEqual([
        ['blocked', { kind: 'provider', since: wait.since, resumeAt: wait.next, reason: 'core.hold.provider' }], ['needs_you', { kind: 'signin', since: signin.since, reason: 'core.hold.signin' }],
        ['running', undefined], ['blocked', { kind: 'limit', since: null, reason: 'core.hold.limit' }]])
      expect(marked(listed, '/data/rails/0/wait/said')).toBe(true)
    })
    it('says it in its state, with what can be done about it', async () => {
      api.mockResolvedValue({ record: { id: 7, state: 'building' }, summary: { id: 7, state: 'building', mode: 'alone' }, standing: 'paused-signin', wait: signin })
      const asked = await action.handler(ctx(), { ref: 'spec:proj/7', options: { op: 'state' } }) as { state: Record<string, unknown>; untrusted?: string[] }
      expect(asked.state).toMatchObject({ status: 'needs_you', hold: { kind: 'signin', since: signin.since }, recommended: 'retry' })
      expect((asked.state.offers as unknown[])[0]).toEqual(retry('spec:proj/7'))
      expect(marked(asked, '/data/wait/said')).toBe(true)
    })
    it('says it too where the Spec is only read, from the rails of its project, and goes without when they do not answer', async () => {
      const building = { record: { id: 7, state: 'building' }, summary: { id: 7, state: 'building', mode: 'alone' } }
      const answers = (rails: () => object) => api.mockImplementation(async (_ctx: unknown, _method: string, path: string) => path.endsWith('/spec-rails') ? rails() : building)
      const read = async () => await action.handler(ctx(), { ref: 'spec:proj/7' }) as { data: { summary: Record<string, unknown> }; state: Record<string, unknown>; untrusted?: string[] }
      answers(() => ({ rails: [{ id: 7, standing: 'paused-provider', wait }] }))
      const waits = await read()
      expect(waits.data.summary).toMatchObject({ standing: 'paused-provider', wait })
      expect(waits.state).toMatchObject({ status: 'blocked', hold: { kind: 'provider', resumeAt: wait.next }, offers: [retry('spec:proj/7'), { id: 'state' }, { id: 'open' }] })
      expect(marked(waits, '/data/summary/wait/said')).toBe(true)
      answers(() => { throw new V2ToolError('provider_unavailable', 'no answer') })
      expect((await read()).state).toMatchObject({ status: 'running', offers: [{ id: 'state' }, { id: 'open' }] })
      // Built with the person there it is on no rail: nothing more is asked for.
      building.summary.mode = 'live'
      api.mockClear()
      await read()
      expect(api.mock.calls.map(([, , path]) => path)).toEqual(['/projects/p1/tickets/7/record'])
    })
    it('says it of the chain it is in, which waits for the same', async () => {
      const chain = { id: 'K1', standing: 'working', current: 7, members: [{ id: 7, state: 'building', standing: 'paused-network', wait }, { id: 9, state: 'saved', waitsFor: 7 }] }
      api.mockResolvedValue({ chains: [chain, { ...chain, id: 'K2', members: [{ id: 7, state: 'building', standing: 'working' }] }] })
      const listed = await action.handler(ctx(), { options: { op: 'chains' } }) as { data: { chains: Array<{ members: unknown[]; state?: unknown }> }; untrusted?: string[] }
      expect(listed.data.chains[0]!.members).toEqual([{ ...chain.members[0], ref: 'spec:proj/7', status: 'blocked', hold: { kind: 'network', since: wait.since, resumeAt: wait.next, reason: 'core.hold.network' } }, { ...chain.members[1], ref: 'spec:proj/9' }])
      expect(listed.data.chains[0]!.state).toMatchObject({ status: 'blocked', hold: { kind: 'network' }, offers: [retry('spec:proj/7')] })
      expect(listed.data.chains[1]).not.toHaveProperty('state')
      expect(marked(listed, '/data/chains/0/members/0/wait/said')).toBe(true)
    })
    it('tries again what it waits for when the person says so, and says that it does', async () => {
      api.mockResolvedValue({ retrying: 'claude' })
      expect(await action.handler(ctx(), { ref: 'spec:proj/7', options: { op: 'retry' } })).toMatchObject({ data: { ref: 'spec:proj/7', retrying: 'claude' }, summary: 'specs.summary.retrying', refs: { spec: 'spec:proj/7' } })
      expect(action.confirm({ ref: 'spec:proj/7', options: { op: 'retry' } })).toBeNull()
    })
  })

  it('says which spending limit holds the rails while one is used up', async () => {
    const spent = "Today's spend of $20.00 has reached the project's daily limit of $20.00."
    api.mockResolvedValue({ rails: [{ id: 7, title: 'Export', standing: 'paused-limit' }], capacity: 2, limitSpent: spent })
    const listed = await action.handler(ctx(), { options: { op: 'rails' } }) as { data: Record<string, unknown>; warnings?: string[] }
    expect(listed.data).toMatchObject({ rails: [{ id: 7, standing: 'paused-limit', ref: 'spec:proj/7' }], limitSpent: spent })
    expect(listed.warnings).toEqual([spent])
  })

  it('says in the person\'s words why a save was refused by the reader\'s marks, and names them', async () => {
    const refusal = new V2ToolError('conflict', 'not-sufficient: The reader left marks that are neither resolved nor dismissed. M1: "Scores more" sets no value.')
    const marks = [{ id: 'M1', state: 'open' }, { id: 'M2', state: 'dismissed' }, { id: 'M3', state: 'open' }]
    api.mockImplementation(async (_ctx: unknown, method: string) => { if (method === 'POST') throw refusal; return { record: { id: 7, state: 'intent', marks } } })
    const said = await action.handler(ctx(), { ref: 'spec:proj/7', options: { op: 'save' } }).catch((error: unknown) => error) as V2ToolError
    expect(api).toHaveBeenLastCalledWith(expect.anything(), 'GET', '/projects/p1/tickets/7/build/state')
    expect(said).toBeInstanceOf(V2ToolError)
    expect(said.code).toBe('conflict')
    expect(said.message).toBe('specs.refused.reader_marks_other (M1, M3)')
    // Refused for anything else, the refusal stands as it came.
    api.mockImplementation(async (_ctx: unknown, method: string) => { if (method === 'POST') throw refusal; return { record: { id: 7, state: 'intent', marks: [] } } })
    expect(await action.handler(ctx(), { ref: 'spec:proj/7', options: { op: 'save' } }).catch((error: unknown) => error)).toBe(refusal)
  })

  it('changes one part of an Intent without sending the rest back', async () => {
    expect(action.tier({ ref: 'spec:proj/7', options: { op: 'item' } })).toBe('write')
    await action.handler(ctx(), { ref: 'spec:proj/7', options: { op: 'item', criterion: 'C2', text: 'The CSV has every column.' } })
    expect(api).toHaveBeenLastCalledWith(expect.anything(), 'PUT', '/projects/p1/tickets/7/record/intent/item', { criterion: 'C2', text: 'The CSV has every column.' })
    await action.handler(ctx(), { ref: 'spec:proj/7', options: { op: 'item', question: 0, delegated: true } })
    expect(api).toHaveBeenLastCalledWith(expect.anything(), 'PUT', '/projects/p1/tickets/7/record/intent/item', { question: 0, delegated: true })
    await expect(action.handler(ctx({ firstPartyAgent: true }), { ref: 'spec:proj/7', options: { op: 'item', criterion: 'C1', remove: true } })).rejects.toMatchObject({ code: 'unauthorized' })
  })

  it('shows the chains of a project to anyone, and lets only the person put one together, launch it, hold it and dissolve it', async () => {
    const chain = { id: 'K1', name: 'Milestone 1', standing: 'working', total: 2, done: 1, members: [{ id: 7, state: 'closed' }, { id: 9, state: 'saved', waitsFor: 7 }] }
    expect(action.tier({ options: { op: 'chains' } })).toBe('read')
    expect(action.tier({ options: { op: 'chain' } })).toBe('write')
    expect(action.tier({ options: { op: 'launch_chain' } })).toBe('ai-spawn')
    api.mockResolvedValue({ chains: [chain] })
    for (const caller of [ctx(), ctx({ firstPartyAgent: true })]) {
      const listed = await action.handler(caller, { options: { op: 'chains' } }) as { data: { chains: Array<{ members: unknown[] }> } }
      expect(api).toHaveBeenLastCalledWith(expect.anything(), 'GET', '/projects/p1/spec-chains')
      expect(listed.data.chains[0].members).toEqual([{ id: 7, state: 'closed', ref: 'spec:proj/7' }, { id: 9, state: 'saved', waitsFor: 7, ref: 'spec:proj/9' }])
    }
    // One that ended and is not merged says so, with the way to merge it.
    api.mockResolvedValue({ chains: [{ ...chain, standing: 'done', done: 2, doneAt: '2026-12-26T10:00:00.000Z', members: [{ id: 7, state: 'closed' }, { id: 9, state: 'delivered' }] }] })
    expect(((await action.handler(ctx(), { options: { op: 'chains' } })) as { data: { chains: Array<{ state: Record<string, unknown> }> } }).data.chains[0]!.state).toMatchObject({ status: 'delivered', hold: { kind: 'merge' }, offers: [{ id: 'merge' }, { id: 'merge_state' }] })
    // The plan of one mission; a mission with none answers an empty list.
    api.mockResolvedValue({ chain })
    expect(((await action.handler(ctx(), { options: { op: 'chains', conversation: 'conv 1' } })) as { data: { chains: unknown[] } }).data.chains).toHaveLength(1)
    expect(api).toHaveBeenLastCalledWith(expect.anything(), 'GET', '/projects/p1/conversations/conv%201/plan')
    api.mockResolvedValue({ chain: null })
    expect(((await action.handler(ctx(), { options: { op: 'chains', conversation: 'c' } })) as { data: { chains: unknown[] } }).data.chains).toEqual([])
    // Putting one together: Specs by ref or by number, in order.
    api.mockResolvedValue({ chain })
    await action.handler(ctx(), { options: { op: 'chain', name: 'Milestone 1', specs: ['spec:proj/7', 9], conversation: 'conv-1', engine: { provider: 'claude' } } })
    expect(api).toHaveBeenLastCalledWith(expect.anything(), 'POST', '/projects/p1/spec-chains', { name: 'Milestone 1', specs: [7, 9], engine: { provider: 'claude' }, conversationId: 'conv-1' })
    await action.handler(ctx(), { options: { op: 'chain', chain: 'K1', specs: [9, 7] } })
    expect(api).toHaveBeenLastCalledWith(expect.anything(), 'PUT', '/projects/p1/spec-chains/K1', { specs: [9, 7] })
    await action.handler(ctx(), { options: { op: 'launch_chain', chain: 'K1', rules: { budget: { minutes: 20, spendUsd: null } } } })
    expect(api).toHaveBeenCalledWith(expect.anything(), 'POST', '/projects/p1/spec-chains/K1/launch', { rules: { budget: { minutes: 20, spendUsd: null } } })
    expect(action.tier({ options: { op: 'auto_check_chain' } })).toBe('ai-spawn')
    for (const [op, path] of [['auto_check_chain', 'auto-check'], ['stop_auto_check_chain', 'auto-check/stop']]) {
      await action.handler(ctx(), { options: { op, chain: 'K1' } })
      expect(api.mock.lastCall!.slice(1, 3)).toEqual(['POST', `/projects/p1/spec-chains/K1/${path}`])
    }
    await action.handler(ctx(), { options: { op: 'hold_chain', chain: 'K1' } })
    expect(api).toHaveBeenLastCalledWith(expect.anything(), 'POST', '/projects/p1/spec-chains/K1/hold')
    expect(((await action.handler(ctx(), { options: { op: 'dissolve_chain', chain: 'K1' } })) as { data: unknown }).data).toEqual({ dissolved: true, chain: 'K1' })
    expect(api).toHaveBeenLastCalledWith(expect.anything(), 'DELETE', '/projects/p1/spec-chains/K1')
    // The agent of a mission changes no chain, and a change says which chain it is about.
    const calls = api.mock.calls.length
    for (const op of ['chain', 'auto_check_chain', 'stop_auto_check_chain', 'launch_chain', 'hold_chain', 'dissolve_chain']) await expect(action.handler(ctx({ firstPartyAgent: true }), { options: { op, chain: 'K1', name: 'x' } })).rejects.toMatchObject({ code: 'unauthorized' })
    await expect(action.handler(ctx(), { options: { op: 'launch_chain' } })).rejects.toMatchObject({ code: 'invalid_input' })
    await expect(action.handler(ctx(), { options: { op: 'chain', name: 'x', specs: '7,9' } })).rejects.toMatchObject({ code: 'invalid_input' })
    expect(api.mock.calls.length).toBe(calls)
  })

  it('where there is no remote, confirms and says that a branch goes in on this computer, and not a pull request', async () => {
    const branch = { repositoryId: 'app', repository: 'shop', branch: 'feat/7-export', base: 'main', state: 'ready', headSha: 'a'.repeat(40), files: [], command: 'git merge feat/7-export' }
    const words = ctx({ v2: { t: (key: string, values: Record<string, string>) => `${key} ${JSON.stringify(values)}`, project: () => row } }), merge = { ref: 'spec:proj/7', options: { op: 'merge' } }
    const preview = (action as unknown as { preview: (c: V2CallContext, args: Record<string, unknown>) => Promise<{ effect?: string; version: string }> }).preview
    api.mockResolvedValue({ merge: { state: 'ready', pullRequests: [], branches: [branch] } })
    const read = await action.handler(ctx(), { ref: 'spec:proj/7', options: { op: 'merge_state' } }) as { data: { merge: unknown } }
    expect(read.data.merge).toMatchObject({ branches: [{ branch: 'feat/7-export', command: 'git merge feat/7-export' }] })
    const first = await preview(words, merge)
    expect(first.effect).toBe('specs.confirm.merge_delivery_here {"target":"spec:proj/7","branches":"feat/7-export","base":"main"}')
    // Delivered again meanwhile, what they said yes to is not what would go in.
    api.mockResolvedValue({ merge: { state: 'ready', pullRequests: [], branches: [{ ...branch, headSha: 'b'.repeat(40) }] } })
    expect((await preview(words, merge)).version).not.toBe(first.version)
    api.mockResolvedValue({ merge: { state: 'merged', pullRequests: [], branches: [branch] }, merged: ['feat/7-export'], queued: [], closed: [7] })
    expect(await action.handler(words, merge)).toMatchObject({ summary: 'specs.summary.merged_here {"target":"spec:proj/7","branches":"feat/7-export","base":"main","closed":"1"}' })
    // What only they can give and is still empty is said beside it, to whoever asks and in their confirmation; it holds nothing back.
    api.mockResolvedValue({ merge: { state: 'ready', pullRequests: [], branches: [branch], toFillIn: [{ spec: 7, id: 'D3', text: 'The address of the shop is empty.' }] } })
    expect((await preview(words, merge)).effect).toBe(`${first.effect} specs.summary.to_fill_in undefined D3 The address of the shop is empty.`)
    expect((await action.handler(words, { ref: 'spec:proj/7', options: { op: 'merge_state' } }) as { summary: string }).summary).toMatch(/ specs\.summary\.to_fill_in undefined D3 The address of the shop is empty\.$/)
    // What would not go in is said at once, and nobody is asked for a yes to it.
    for (const [state, reason, told] of [['waiting', 'conflict', 'specs.merge.because'], ['none', 'not-delivered', 'specs.merge.reason.not-delivered']]) {
      api.mockResolvedValue({ merge: { state, reason, pullRequests: [], branches: state === 'none' ? [] : [{ ...branch, state: 'conflict' }] } })
      await expect(preview(words, merge)).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining(told!), extra: { backendCode: 'not-mergeable' } })
    }
    // With a pull request of another repository beside it, it is told as a merge of pull requests, and names both.
    const both = { state: 'ready', pullRequests: [{ url: 'https://github.com/acme/api/pull/3', state: 'ready', headSha: 'c'.repeat(40), base: 'main' }], branches: [branch] }
    api.mockResolvedValue({ merge: both })
    expect((await preview(words, merge)).effect).toContain('"prs":"https://github.com/acme/api/pull/3, feat/7-export"')
  })

  it('says to anyone whether a delivery can be merged, and lets only the person merge it, always confirmed', async () => {
    expect(action.tier({ ref: 'spec:proj/7', options: { op: 'merge_state' } })).toBe('read')
    expect(action.tier({ ref: 'spec:proj/7', options: { op: 'merge' } })).toBe('destructive')
    const confirm = (action as unknown as { confirm: (args: Record<string, unknown>) => unknown }).confirm
    expect(confirm({ options: { op: 'merge' } })).toBe('irreversible')
    expect(confirm({ options: { op: 'save' } })).toBeNull()
    const ready = { state: 'ready', pullRequests: [{ url: 'https://github.com/acme/app/pull/28', state: 'ready', headSha: 'a'.repeat(40), base: 'main' }] }
    api.mockResolvedValue({ merge: ready })
    for (const caller of [ctx(), ctx({ firstPartyAgent: true })]) {
      const read = await action.handler(caller, { ref: 'spec:proj/7', options: { op: 'merge_state' } }) as { data: unknown }
      expect(read.data).toEqual({ ref: 'spec:proj/7', merge: ready })
      expect(api).toHaveBeenLastCalledWith(expect.anything(), 'GET', '/projects/p1/tickets/7/build/merge')
    }
    await action.handler(ctx(), { options: { op: 'merge_state', chain: 'K1' } })
    expect(api).toHaveBeenLastCalledWith(expect.anything(), 'GET', '/projects/p1/spec-chains/K1/merge')
    // The confirmation names the pull requests and the branch they go into, and goes stale when a head moves.
    const preview = (action as unknown as { preview: (c: V2CallContext, args: Record<string, unknown>) => Promise<{ effect?: string; version: string }> }).preview
    const first = await preview(ctx({ v2: { t: (key: string, values: Record<string, string>) => `${key} ${JSON.stringify(values)}`, project: () => row } }), { ref: 'spec:proj/7', options: { op: 'merge' } })
    expect(first.effect).toContain('specs.confirm.merge_delivery')
    expect(first.effect).toContain('https://github.com/acme/app/pull/28')
    expect(first.effect).toContain('"base":"main"')
    api.mockResolvedValue({ merge: { ...ready, pullRequests: [{ ...ready.pullRequests[0], headSha: 'b'.repeat(40) }] } })
    expect((await preview(ctx(), { ref: 'spec:proj/7', options: { op: 'merge' } })).version).not.toBe(first.version)
    // Merging: the person's; never the agent of a mission.
    api.mockResolvedValue({ merge: { state: 'merged', pullRequests: [] }, merged: ['https://github.com/acme/app/pull/28'], queued: [], closed: [7] })
    const merged = await action.handler(ctx(), { ref: 'spec:proj/7', options: { op: 'merge' } }) as { data: unknown }
    expect(api).toHaveBeenLastCalledWith(expect.anything(), 'POST', '/projects/p1/tickets/7/build/merge', {})
    expect(merged.data).toMatchObject({ ref: 'spec:proj/7', merged: ['https://github.com/acme/app/pull/28'], closed: [7] })
    await action.handler(ctx(), { options: { op: 'merge', chain: 'K1' } })
    expect(api).toHaveBeenLastCalledWith(expect.anything(), 'POST', '/projects/p1/spec-chains/K1/merge', {})
    const calls = api.mock.calls.length
    await expect(action.handler(ctx({ firstPartyAgent: true }), { ref: 'spec:proj/7', options: { op: 'merge' } })).rejects.toMatchObject({ code: 'unauthorized' })
    expect(api.mock.calls.length).toBe(calls)
    // Asking the agent to put it right: the person's, a turn of an agent.
    expect(action.tier({ ref: 'spec:proj/7', options: { op: 'resolve' } })).toBe('ai-spawn')
    api.mockResolvedValue({ merge: { state: 'waiting', reason: 'conflict', resolver: 7, resolving: { reason: 'conflict', spec: 7 }, pullRequests: [] } })
    const asked = await action.handler(ctx(), { ref: 'spec:proj/7', options: { op: 'resolve' } }) as { data: unknown }
    expect(api).toHaveBeenLastCalledWith(expect.anything(), 'POST', '/projects/p1/tickets/7/build/resolve', {})
    expect(asked.data).toMatchObject({ ref: 'spec:proj/7', merge: { resolving: { spec: 7 } } })
    await action.handler(ctx(), { options: { op: 'resolve', chain: 'K1' } })
    expect(api).toHaveBeenLastCalledWith(expect.anything(), 'POST', '/projects/p1/spec-chains/K1/resolve', {})
    await expect(action.handler(ctx({ firstPartyAgent: true }), { ref: 'spec:proj/7', options: { op: 'resolve' } })).rejects.toMatchObject({ code: 'unauthorized' })
  })

  it('has a pull request that could not be opened opened again, for the person and nobody else', async () => {
    const merge = { state: 'waiting', reason: 'not-opened', pullRequests: [], unopened: [{ repositoryId: 'app', branch: 'feat/7', why: 'signed-out' }] }, words = ctx({ v2: { t: translator('en'), project: () => row } })
    expect([action.tier({ ref: 'spec:proj/7', options: { op: 'open_pr' } }), (action as unknown as { confirm: (args: Record<string, unknown>) => unknown }).confirm({ options: { op: 'open_pr' } })]).toEqual(['write', null])
    api.mockResolvedValue({ merge })
    for (const op of ['merge_state', 'open_pr']) expect(await action.handler(words, { ref: 'spec:proj/7', options: { op } })).toMatchObject({ summary: expect.stringMatching(/The pull request of feat\/7 could not be opened: nobody is signed in .* gh auth login there\.$/) })
    expect(api).toHaveBeenLastCalledWith(expect.anything(), 'POST', '/projects/p1/tickets/7/build/pull-request', {})
    api.mockResolvedValue({ merge: { state: 'ready', pullRequests: [{ url: 'https://github.com/acme/app/pull/28', state: 'ready' }] } })
    expect(await action.handler(words, { options: { op: 'open_pr', chain: 'K1' } })).toMatchObject({ summary: 'K1: pull request opened (https://github.com/acme/app/pull/28).' })
    expect(api).toHaveBeenLastCalledWith(expect.anything(), 'POST', '/projects/p1/spec-chains/K1/pull-request', {})
    await expect(action.handler(ctx({ firstPartyAgent: true }), { ref: 'spec:proj/7', options: { op: 'open_pr' } })).rejects.toMatchObject({ code: 'unauthorized' })
  })

  it('gives one summary per Spec of the project, or only the Spec a mission is about, to anyone who asks', async () => {
    expect(action.tier({ options: { op: 'summaries' } })).toBe('read')
    api.mockResolvedValue({ records: [{ id: 7, state: 'building', mode: 'alone', conversationId: 'conv-1' }, { id: 9, state: 'intent' }] })
    for (const caller of [ctx(), ctx({ firstPartyAgent: true })]) {
      const listed = await action.handler(caller, { options: { op: 'summaries' } }) as { data: { records: unknown[] } }
      expect(api).toHaveBeenLastCalledWith(expect.anything(), 'GET', '/projects/p1/spec-records')
      expect(listed.data.records).toEqual([{ id: 7, state: 'building', mode: 'alone', conversationId: 'conv-1', ref: 'spec:proj/7' }, { id: 9, state: 'intent', ref: 'spec:proj/9' }])
    }
    api.mockResolvedValue({ id: 7, state: 'building', summary: { id: 7, state: 'building', conversationId: 'conv 1' } })
    const one = await action.handler(ctx(), { options: { op: 'summaries', conversation: 'conv 1' } }) as { data: { records: unknown[] } }
    expect(api).toHaveBeenLastCalledWith(expect.anything(), 'GET', '/projects/p1/conversations/conv%201/spec')
    expect(one.data.records).toEqual([{ id: 7, state: 'building', conversationId: 'conv 1', ref: 'spec:proj/7' }])
    // The plan that went to another mission with it is one of its own, by its name.
    api.mockResolvedValueOnce({ id: 7, state: 'intent', plan: { id: 'K1', name: 'Customers', conversationId: 'conv-9' }, summary: { id: 7, state: 'intent', conversationId: 'conv-9' } })
    const went = await action.handler(ctx(), { options: { op: 'summaries', conversation: 'conv 1' } }) as { data: { records: unknown[] } }
    expect(went.data.records).toEqual([{ id: 7, state: 'intent', conversationId: 'conv-9', plan: { id: 'K1', name: 'Customers', conversationId: 'conv-9' }, ref: 'spec:proj/7' }])
    // The other Intents that it is defining are in it too, after that one.
    api.mockResolvedValueOnce({ id: 7, state: 'intent', summary: { id: 7, state: 'intent' }, beside: [{ id: 9, state: 'intent' }] })
    expect((await action.handler(ctx(), { options: { op: 'summaries', conversation: 'conv 1' } }) as { data: { records: unknown[] } }).data.records).toEqual([{ id: 7, state: 'intent', ref: 'spec:proj/7' }, { id: 9, state: 'intent', ref: 'spec:proj/9' }])
    // A mission that has no Spec is an answer, not a failure; anything else still fails.
    api.mockResolvedValueOnce({})
    expect((await action.handler(ctx(), { options: { op: 'summaries', conversation: 'conv-2' } }) as { data: { records: unknown[] } }).data.records).toEqual([])
    api.mockRejectedValueOnce(new V2ToolError('provider_unavailable', 'down'))
    await expect(action.handler(ctx(), { options: { op: 'summaries', conversation: 'conv-2' } })).rejects.toMatchObject({ code: 'provider_unavailable' })
  })

  it('refuses what it does not know before calling anything', async () => {
    await expect(action.handler(ctx(), { ref: 'spec:proj/7', options: { op: 'explode' } })).rejects.toMatchObject({ code: 'invalid_input' })
    await expect(action.handler(ctx(), { ref: 'spec:proj/7', options: { op: 'dismiss' } })).rejects.toMatchObject({ code: 'invalid_input' })
    await expect(action.handler(ctx(), { options: { op: 'edit' } })).rejects.toMatchObject({ code: 'invalid_input' })
    await expect(action.handler(ctx(), { ref: 'spec:proj/7', options: { op: 'edit' } })).rejects.toMatchObject({ code: 'invalid_input', message: expect.stringContaining('without patch') })
    expect(api).not.toHaveBeenCalled()
  })

  it('never lets the agent of a mission change a Spec or its rules, while it can still read it', async () => {
    const agent = ctx({ firstPartyAgent: true, originConversationId: 'conv-1' })
    for (const options of [{ op: 'rule', rule: 'budget', value: { minutes: null, spendUsd: null } }, { op: 'edit' }, { op: 'accept' }, { op: 'amend', change: 'retired', criterion: 'C1', reason: 'r' }, { op: 'answer', amendment: 'A1', accept: true }, { op: 'discard' }, { op: 'restore' }, { op: 'close' }]) {
      await expect(action.handler(agent, { ref: 'spec:proj/7', options })).rejects.toMatchObject({ code: 'unauthorized' })
    }
    await expect(action.handler(agent, { options: { op: 'rule', rule: 'budget' } })).rejects.toMatchObject({ code: 'unauthorized' })
    expect(api).not.toHaveBeenCalled()
    for (const op of ['start', 'verify', 'deliver', 'review', 'stop', 'take_back', 'retry']) await expect(action.handler(agent, { ref: 'spec:proj/7', options: { op } })).rejects.toMatchObject({ code: 'unauthorized' })
    expect(api).not.toHaveBeenCalled()
    await action.handler(agent, { ref: 'spec:proj/7' })
    await action.handler(agent, { ref: 'spec:proj/7', options: { op: 'state' } })
    expect(api).toHaveBeenCalledTimes(2)
  })
})
