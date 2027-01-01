import { describe, expect, it, vi } from 'vitest'
import { newIntent, type SpecRecord } from '../../specs/domain/spec-record'
import type { BuildEnv } from './build-service'
import { createRailPorts, startRailSupervisor, type RailPortDeps } from './rail-ports'
import * as supervisor from './rail-supervisor'
import { resetRailState, type RailPorts } from './rail-supervisor'

const env = {} as BuildEnv
let clock = Date.parse('2026-12-19T10:00:00.000Z')
const deps = (over: Partial<RailPortDeps> = {}): RailPortDeps => ({ projects: () => [{ projectId: 'p1', path: '/repo', env }], mission: id => id === 'gone' ? null : { provider: 'claude' },
  totals: () => ({ turns: 3, workedMs: 60_000, spentUsd: 1.5 }), busy: () => false, networkWaiting: () => false, quotaResumeAt: () => null, startTurn: vi.fn(), abort: vi.fn(),
  isOurs: async () => true, readCi: vi.fn(async () => ({ state: 'green' as const, failing: [], headSha: 'abc' })), readPullRequest: vi.fn(async (_cwd: string, prUrl: string) => prUrl.endsWith('/merged') ? 'merged' as const : prUrl.endsWith('/closed') ? 'closed' as const : 'open' as const), capacity: () => 2, changed: vi.fn(), moved: vi.fn(), delivering: () => false, now: () => new Date(clock), ...over })
const delivered = (prUrl?: string): SpecRecord => ({ ...newIntent(1, '2026-12-19T09:00:00.000Z'), state: 'delivered', ...(prUrl ? { delivery: { prUrl, deliveredAt: '', commits: ['abc'] } } : {}) })

describe('the supervisor’s eyes and hands', () => {
  it('reads from a conversation what it worked and spent, and whether something holds it', () => {
    expect(createRailPorts(deps()).conversation('c1', 'since')).toEqual({ turnLive: false, held: 'no', workedMs: 60_000, endedMs: 60_000, spentUsd: 1.5, turnsEnded: 3 })
    expect(createRailPorts(deps()).conversation('gone', 'since')).toBeUndefined()
    expect(createRailPorts(deps({ networkWaiting: () => true })).conversation('c1', 'since')!.held).toBe('network')
    expect(createRailPorts(deps({ quotaResumeAt: () => '2026-12-19T12:00:00.000Z' })).conversation('c1', 'since')!.held).toBe('quota')
    // A limit that has already reset holds nothing.
    expect(createRailPorts(deps({ quotaResumeAt: () => '2026-12-19T08:00:00.000Z' })).conversation('c1', 'since')!.held).toBe('no')
  })

  it('waits no more for the hour of a Spec whose session failed once its engine has answered another, also when nobody works now', () => {
    const turn = (conversationId: string, minute: number, why: 'signin' | 'provider' | null) => ({ conversationId, startedAt: `2026-12-19T09:${minute - 1}:00.000Z`, endedAt: `2026-12-19T09:${minute}:00.000Z`, ok: !why, why })
    const held = (why: 'signin' | 'provider', others: ReturnType<typeof turn>[]): string => {
      const own = [turn('c1', 51, why), turn('c1', 49, why)]
      return createRailPorts(deps({ now: () => new Date('2026-12-19T09:52:00.000Z'), engineTurns: () => [...others, ...own], turnsOf: () => own })).conversation('c1', 'since')!.held
    }
    expect([held('signin', []), held('signin', [turn('c2', 52, null)])]).toEqual(['signin', 'no'])
    // What its service refused may be of what this one asks: it keeps its own hour.
    expect(held('provider', [turn('c2', 52, null)])).toBe('provider')
  })

  it('says why nobody can go on in a mission, and nothing of one that is on its way here', () => {
    const of = (mission: object): RailPorts => createRailPorts(deps({ mission: () => ({ provider: 'claude', ...mission }) }))
    const tower = of({ elsewhere: { name: 'Tower' } })
    expect([tower.conversation('c1', ''), tower.unattended!('c1')]).toEqual([undefined, { rule: 'missionElsewhere', reason: 'Its mission goes on in Tower, so nobody builds it here.' }])
    expect(of({ elsewhere: { name: '' } }).unattended!('c1')!.reason).toContain('in another computer')
    const coming = of({ elsewhere: { name: 'Laptop', coming: true } })
    expect([coming.conversation('c1', ''), coming.unattended!('c1')]).toEqual([undefined, null])
    // What an archived one is still saying counts.
    const archived = of({ archivedAt: '2026-12-19T09:00:00.000Z' })
    expect([archived.conversation('c1', ''), archived.unattended!('c1')]).toMatchObject([{ turnsEnded: 3 }, { rule: 'missionArchived', reason: 'Its mission was archived, so nobody goes on building it.' }])
    expect(of({ archivedAt: 'x', deleted_at: 'x' }).unattended!('c1')).toMatchObject({ rule: 'missionArchived', reason: expect.stringContaining('deleted') })
    expect(createRailPorts(deps()).unattended!('gone')).toMatchObject({ rule: 'missionArchived', reason: expect.stringContaining('deleted') })
    expect(of({ archivedAt: null, deleted_at: null }).unattended!('c1')).toBeNull()
  })

  it('counts the time of a turn that is still running from when it was first seen', () => {
    const ports = createRailPorts(deps({ busy: () => true }))
    expect(ports.conversation('c1', 'since')).toMatchObject({ turnLive: true, workedMs: 60_000 })
    clock += 5 * 60_000
    expect(ports.conversation('c1', 'since')!.workedMs).toBe(6 * 60_000)
  })

  it('says when the running turn started, which stays while its time goes by, and never before the moment asked about', () => {
    let started: string | undefined = '2026-12-19T09:58:00.000Z'
    const ports = createRailPorts(deps({ busy: () => started !== undefined, turnStartedAt: () => started, now: () => new Date('2026-12-19T10:00:00.000Z') }))
    expect(ports.conversation('c1', '2026-12-19T09:00:00.000Z')).toMatchObject({ workingSince: started, workedMs: 3 * 60_000, endedMs: 60_000 })
    // The Spec was saved in the middle of that turn: what came before is not of the Spec.
    expect(ports.conversation('c1', '2026-12-19T09:59:00.000Z')).toMatchObject({ workingSince: '2026-12-19T09:59:00.000Z', workedMs: 2 * 60_000 })
    started = undefined
    expect(ports.conversation('c1', '2026-12-19T09:00:00.000Z')).not.toHaveProperty('workingSince')
  })

  it('counts from the start of each turn, also when nobody looked between one and the next', () => {
    let at = '2026-12-19T10:00:00.000Z', started = at
    const ports = createRailPorts(deps({ busy: () => true, turnStartedAt: () => started, now: () => new Date(at) }))
    ports.conversation('c1', '')
    at = '2026-12-19T10:10:00.000Z'; started = '2026-12-19T10:09:00.000Z'
    expect(ports.conversation('c1', '')).toMatchObject({ workedMs: 2 * 60_000, workingSince: started })
  })

  it('names the step of the plan of that conversation since the same moment', () => {
    const planStep = vi.fn(() => ({ number: 2, of: 3, text: 'Tests' }))
    expect(createRailPorts(deps({ planStep })).conversation('c1', 'since')!.step).toEqual({ number: 2, of: 3, text: 'Tests' })
    expect(planStep).toHaveBeenCalledWith('c1', 'since')
    expect(createRailPorts(deps({ planStep: () => null })).conversation('c1', 'since')).not.toHaveProperty('step')
  })

  it('speaks to the agent through a turn of its own and cuts one that is running', async () => {
    const d = deps()
    const ports = createRailPorts(d)
    ports.say('c1', 'Go on.', 'key-1')
    expect(d.startTurn).toHaveBeenCalledWith('c1', 'Go on.', 'key-1')
    await ports.interrupt('c1', 'budget')
    expect(d.abort).toHaveBeenCalledWith('c1', 'budget')
  })

  it('reads the checks of the delivered pull request beside the look at the rails: each look answers what was read last', async () => {
    const read = async (over: Partial<RailPortDeps> = {}): Promise<unknown> => {
      const ports = createRailPorts(deps(over)), ask = () => ports.ci('p1', delivered('https://example.test/pr/1'))
      expect(await ask()).toEqual({ state: 'pending' })
      await new Promise(resolve => setImmediate(resolve))
      return ask()
    }
    expect(await read()).toEqual({ state: 'passing', head: 'abc' })
    expect(await read({ readCi: async () => ({ state: 'red', failing: ['test', 'lint'], headSha: 'abc' }) })).toEqual({ state: 'failing', head: 'abc', detail: 'Failing: test, lint' })
    expect(await read({ readCi: async () => ({ state: 'conflict', failing: [], headSha: null }) })).toEqual({ state: 'conflict' })
    expect(await read({ readCi: async () => ({ state: 'unknown', failing: [], headSha: null }) })).toEqual({ state: 'pending' })
    // One that cannot be read leaves what was known; one that does not answer stops nothing.
    expect(await read({ readCi: async () => { throw new Error('offline') } })).toEqual({ state: 'pending' })
    expect(await read({ readCi: () => new Promise(() => {}) })).toEqual({ state: 'pending' })
    // No pull request: nothing to wait for.
    expect(await createRailPorts(deps()).ci('p1', delivered())).toEqual({ state: 'none' })
  })

  it('says nothing yet of the checks of what was just delivered to a pull request that had passed', async () => {
    const ports = createRailPorts(deps()), record = delivered('https://example.test/pr/1')
    await ports.ci('p1', record)
    await new Promise(resolve => setImmediate(resolve))
    expect(await ports.ci('p1', record)).toEqual({ state: 'passing', head: 'abc' })
    expect(await ports.ci('p1', { ...record, delivery: { ...record.delivery!, commits: ['abc', 'def'] } })).toEqual({ state: 'pending' })
  })

  it('asks where a pull request stands, in the project it belongs to', async () => {
    const d = deps()
    expect(await createRailPorts(d).pullRequest('p1', 'https://example.test/pr/merged')).toBe('merged')
    expect(d.readPullRequest).toHaveBeenCalledWith('/repo', 'https://example.test/pr/merged')
    expect(await createRailPorts(d).pullRequest('p1', 'https://example.test/pr/closed')).toBe('closed')
    expect(await createRailPorts(d).pullRequest('p1', 'https://example.test/pr/open')).toBe('open')
    expect(await createRailPorts(d).pullRequest('another-project', 'https://example.test/pr/merged')).toBe('unknown')
  })

  it('asks nothing about a pull request that is of no repository of the project: its rail waits, and nothing is closed by it', async () => {
    const isOurs = vi.fn(async () => false), d = deps({ isOurs })
    expect(await createRailPorts(d).ci('p1', delivered('https://example.test/pr/merged'))).toEqual({ state: 'pending' })
    expect(await createRailPorts(d).pullRequest('p1', 'https://example.test/pr/merged')).toBe('unknown')
    expect(isOurs.mock.calls).toEqual([['p1', 'https://example.test/pr/merged'], ['p1', 'https://example.test/pr/merged']])
    expect([d.readCi, d.readPullRequest].map(read => vi.mocked(read).mock.calls.length)).toEqual([0, 0])
  })
})

describe('running the supervisor', () => {
  const settled = (): Promise<void> => new Promise(resolve => { setTimeout(resolve, 20) })
  const launch = (): void => resetRailState({ projectHome: '/nowhere' } as BuildEnv, 1)

  it('looks at once at a rail that is launched, once however many are, and not any more when it is stopped', async () => {
    const projects = vi.fn(() => []), running = startRailSupervisor(createRailPorts(deps({ projects })), 60_000)
    try {
      await settled()
      expect(projects).not.toHaveBeenCalled()
      launch(); launch()
      await settled()
      expect(projects).toHaveBeenCalledTimes(1)
      running.wake()
      await settled()
      expect(projects).toHaveBeenCalledTimes(2)
    } finally { running.stop() }
    launch()
    await settled()
    expect(projects).toHaveBeenCalledTimes(2)
  })

  it('never looks twice at the same time: what is launched during a look is looked at after it', async () => {
    const looks: string[] = [], projects = vi.fn(() => { looks.push('another'); return [] })
    projects.mockImplementationOnce(() => { launch(); looks.push('the first one, whole'); return [] })
    const running = startRailSupervisor(createRailPorts(deps({ projects })), 60_000)
    try {
      launch()
      await settled()
      expect(looks).toEqual(['the first one, whole', 'another'])
    } finally { running.stop() }
  })

  it('looks at what was merged from the first pass, one look at a time, and no rail waits for it', async () => {
    const answers: Array<() => void> = [], close = vi.spyOn(supervisor, 'closeMergedSpecs').mockImplementation(() => new Promise(resolve => { answers.push(() => { resolve([]) }) }))
    const rails = vi.spyOn(supervisor, 'superviseRails').mockResolvedValue([])
    vi.useFakeTimers()
    const running = startRailSupervisor(createRailPorts(deps({})), 15_000)
    try {
      await vi.advanceTimersByTimeAsync(15_000)
      expect([close.mock.calls.length, rails.mock.calls.length]).toEqual([1, 1])
      await vi.advanceTimersByTimeAsync(60_000)
      expect([close.mock.calls.length, rails.mock.calls.length]).toEqual([1, 5])
      answers[0]!()
      await vi.advanceTimersByTimeAsync(30_000)
      expect(close).toHaveBeenCalledTimes(2)
    } finally { running.stop(); vi.useRealTimers(); close.mockRestore(); rails.mockRestore() }
  })

  it('goes on after a look that fails', async () => {
    const failed = vi.fn(), projects = vi.fn(() => [])
    projects.mockImplementationOnce(() => { throw new Error('cannot read it') })
    const running = startRailSupervisor(createRailPorts(deps({ projects })), 60_000, failed)
    try {
      launch()
      await settled()
      expect(failed).toHaveBeenCalledTimes(1)
      launch()
      await settled()
      expect(projects).toHaveBeenCalledTimes(2)
    } finally { running.stop() }
  })
})
