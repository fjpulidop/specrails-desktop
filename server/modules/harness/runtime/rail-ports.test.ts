import { describe, expect, it, vi } from 'vitest'
import { newIntent, type SpecRecord } from '../../specs/domain/spec-record'
import type { BuildEnv } from './build-service'
import { createRailPorts, type RailPortDeps } from './rail-ports'

const env = {} as BuildEnv
let clock = Date.parse('2026-12-19T10:00:00.000Z')
const deps = (over: Partial<RailPortDeps> = {}): RailPortDeps => ({ projects: () => [{ projectId: 'p1', path: '/repo', env }], conversationProvider: id => id === 'gone' ? null : 'claude',
  totals: () => ({ turns: 3, workedMs: 60_000, spentUsd: 1.5 }), busy: () => false, networkWaiting: () => false, quotaResumeAt: () => null, startTurn: vi.fn(), abort: vi.fn(),
  readCi: vi.fn(async () => ({ state: 'green' as const, failing: [], headSha: 'abc' })), readPullRequest: vi.fn(async (_cwd: string, prUrl: string) => prUrl.endsWith('/merged') ? 'merged' as const : prUrl.endsWith('/closed') ? 'closed' as const : 'open' as const), capacity: () => 2, changed: vi.fn(), moved: vi.fn(), delivering: () => false, now: () => new Date(clock), ...over })
const delivered = (prUrl?: string): SpecRecord => ({ ...newIntent(1, '2026-12-19T09:00:00.000Z'), state: 'delivered', ...(prUrl ? { delivery: { prUrl, deliveredAt: '', commits: ['abc'] } } : {}) })

describe('the supervisor’s eyes and hands', () => {
  it('reads from a conversation what it worked and spent, and whether something holds it', () => {
    expect(createRailPorts(deps()).conversation('c1', 'since')).toEqual({ turnLive: false, held: 'no', workedMs: 60_000, spentUsd: 1.5, turnsEnded: 3 })
    expect(createRailPorts(deps()).conversation('gone', 'since')).toBeUndefined()
    expect(createRailPorts(deps({ networkWaiting: () => true })).conversation('c1', 'since')!.held).toBe('network')
    expect(createRailPorts(deps({ quotaResumeAt: () => '2026-12-19T12:00:00.000Z' })).conversation('c1', 'since')!.held).toBe('quota')
    // A limit that has already reset holds nothing.
    expect(createRailPorts(deps({ quotaResumeAt: () => '2026-12-19T08:00:00.000Z' })).conversation('c1', 'since')!.held).toBe('no')
  })

  it('counts the time of a turn that is still running from when it was first seen', () => {
    const ports = createRailPorts(deps({ busy: () => true }))
    expect(ports.conversation('c1', 'since')).toMatchObject({ turnLive: true, workedMs: 60_000 })
    clock += 5 * 60_000
    expect(ports.conversation('c1', 'since')!.workedMs).toBe(6 * 60_000)
  })

  it('speaks to the agent through a turn of its own and cuts one that is running', async () => {
    const d = deps()
    const ports = createRailPorts(d)
    ports.say('c1', 'Go on.', 'key-1')
    expect(d.startTurn).toHaveBeenCalledWith('c1', 'Go on.', 'key-1')
    await ports.interrupt('c1')
    expect(d.abort).toHaveBeenCalledWith('c1')
  })

  it('reads the checks of the delivered pull request', async () => {
    expect(await createRailPorts(deps()).ci('p1', delivered('https://example.test/pr/1'))).toEqual({ state: 'passing', head: 'abc' })
    expect(await createRailPorts(deps({ readCi: async () => ({ state: 'red', failing: ['test', 'lint'], headSha: 'abc' }) })).ci('p1', delivered('https://example.test/pr/1'))).toEqual({ state: 'failing', head: 'abc', detail: 'Failing: test, lint' })
    expect(await createRailPorts(deps({ readCi: async () => ({ state: 'conflict', failing: [], headSha: null }) })).ci('p1', delivered('https://example.test/pr/1'))).toEqual({ state: 'conflict' })
    expect(await createRailPorts(deps({ readCi: async () => ({ state: 'unknown', failing: [], headSha: null }) })).ci('p1', delivered('https://example.test/pr/1'))).toEqual({ state: 'pending' })
    // No pull request: nothing to wait for.
    expect(await createRailPorts(deps()).ci('p1', delivered())).toEqual({ state: 'none' })
  })

  it('asks where a pull request stands, in the project it belongs to', async () => {
    const d = deps()
    expect(await createRailPorts(d).pullRequest('p1', 'https://example.test/pr/merged')).toBe('merged')
    expect(d.readPullRequest).toHaveBeenCalledWith('/repo', 'https://example.test/pr/merged')
    expect(await createRailPorts(d).pullRequest('p1', 'https://example.test/pr/closed')).toBe('closed')
    expect(await createRailPorts(d).pullRequest('p1', 'https://example.test/pr/open')).toBe('open')
    expect(await createRailPorts(d).pullRequest('another-project', 'https://example.test/pr/merged')).toBe('unknown')
  })
})
