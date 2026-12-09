import { applyAgentDefaultsPatch } from '../../agents/runtime/agent-defaults'
import { coreFactoryGraph } from '../../loops/runtime/loop-core-factory'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import express from 'express'
import request from 'supertest'
import path from 'path'
import os from 'os'
import fs from 'fs'
import { mutateStore, readStore } from '../../specs/runtime/ticket-store'
import { buildSpecAddendum, readSpecAddenda } from '../../specs/runtime/spec-addenda'
import { initDb, type DbInstance } from '../../../db'
import { initDesktopDb } from '../../../desktop-db'
import { createReviewWipGate } from './review-wip-gate'
import { createRailsRouter, prDeliveryRevisionAllowed } from './rails-router'
import { PrContinuationIsolationError } from './rail-isolated-launch'
import { getRail, setRailTickets } from './rails-store'
import { createLoop, getLoop, publishLoop, updateLoop } from '../../loops/runtime/loops-store'
import { ensureBuiltinLoops, probeCoreCapabilities } from '../../loops/runtime/builtin-loops'
import { getFactoryLoop } from '../../loops/runtime/loop-factory'
import { createLoopRun } from '../../loops/runtime/loop-runs-store'
import { FREESTYLE_TEMPLATE_ID, QUICK_SDD_TEMPLATE_ID, getLoopTemplate } from '../../loops/runtime/loop-templates'
import { createPrDelivery, createPrDeliveryGeneration, getActivePrDeliveryByRail, getPrDelivery, transitionDecision, type CreatePrDeliveryInput } from './rail-pr-store'
import type { LoopGraph } from '../../loops/runtime/loop-graph'
import { beginProjectProcessQuiescence, openProjectProcessAdmission } from '../../../process-admission'
import { ExplicitPrTargetError } from './active-pr-continuation'
import { RepositoryHasNoCommitsError } from './isolated-worktree'
import { withRepoLock } from '../../../repo-lock'
import * as profileManager from '../../agents/runtime/profile-manager'
import { defaultGitRunner } from '../../../worktree-manager'
import type { ProjectRepository } from '../../../project-repositories'

const {
  mockExecRun,
  mockRepoStatus,
  mockLaunchIsolated,
  mockCommitWorktreeAndVerify,
  mockGetProjectGitInfo,
  mockInspectProjectCheckoutCleanliness,
  mockCheckoutProjectReviewBranch,
  mockReleaseRailWorktrees,
} = vi.hoisted(() => ({
  mockExecRun: vi.fn(),
  mockRepoStatus: vi.fn(),
  mockLaunchIsolated: vi.fn(),
  mockCommitWorktreeAndVerify: vi.fn(),
  mockGetProjectGitInfo: vi.fn(),
  mockInspectProjectCheckoutCleanliness: vi.fn(),
  mockCheckoutProjectReviewBranch: vi.fn(),
  mockReleaseRailWorktrees: vi.fn(),
}))
vi.mock('../../agent-runtime/runtime/agent-runtime-loader', () => ({ loadCoreAgentRuntime: async () => ({ api: { capabilities: {} } }) }))
const refreshPrCiOfferMock = vi.hoisted(() => vi.fn())
vi.mock('./pr-ci/pr-ci-projection', async (importActual) => ({
  ...(await importActual<typeof import('./pr-ci/pr-ci-projection')>()),
  refreshPrCiOffer: refreshPrCiOfferMock,
}))
vi.mock('./pr-publisher', async (importActual) => ({
  ...(await (importActual as () => Promise<Record<string, unknown>>)()),
  defaultExec: { run: mockExecRun },
}))
// Replace ONLY the git-repo probe + the isolated-launch entry point so the
// isolation branch is drivable without a real repository. The default probe
// result ('no-git', set in the top-level beforeEach) mirrors what the real
// probe returns for the fixture '/repo' path, so every pre-existing suite
// keeps exercising the shared-cwd fallback unchanged.
vi.mock('../../../worktree-manager', async (importActual) => ({
  ...(await (importActual as () => Promise<Record<string, unknown>>)()),
  repoIsolationStatus: mockRepoStatus,
  commitWorktreeAndVerify: mockCommitWorktreeAndVerify,
}))
vi.mock('./rail-isolated-launch', async (importActual) => ({
  ...(await (importActual as () => Promise<Record<string, unknown>>)()),
  launchIsolatedRail: mockLaunchIsolated,
}))
vi.mock('../../../project-git', async (importActual) => ({
  ...(await (importActual as () => Promise<Record<string, unknown>>)()),
  getProjectGitInfo: mockGetProjectGitInfo,
  inspectProjectCheckoutCleanliness: mockInspectProjectCheckoutCleanliness,
  checkoutProjectReviewBranch: mockCheckoutProjectReviewBranch,
}))
vi.mock('./rail-worktree-release', async (importActual) => ({
  ...(await (importActual as () => Promise<Record<string, unknown>>)()),
  releaseRailWorktrees: mockReleaseRailWorktrees,
}))

beforeEach(() => {
  mockRepoStatus.mockReset().mockResolvedValue('no-git')
  mockLaunchIsolated.mockReset()
  mockCommitWorktreeAndVerify.mockReset().mockResolvedValue({ staged: true, committed: true, clean: true, dirty: [] })
  mockGetProjectGitInfo.mockReset().mockResolvedValue({
    git: true,
    branch: 'main',
    detached: false,
    dirty: false,
    branches: ['main', 'feat/review'],
    lastCommit: null,
    worktrees: [],
  })
  mockInspectProjectCheckoutCleanliness.mockReset().mockResolvedValue({ ok: true, clean: true })
  mockCheckoutProjectReviewBranch.mockReset().mockResolvedValue({ ok: true })
  mockReleaseRailWorktrees.mockReset().mockResolvedValue([])
})

function appWith(
  db: DbInstance,
  opts?: {
    providers?: ('claude' | 'codex' | 'gemini' | 'kimi')[]
    queueManager?: { enqueue: (...args: unknown[]) => unknown }
    broadcast?: (msg: unknown) => void
    desktopDb?: DbInstance
    loopRunManager?: { run: (...args: unknown[]) => Promise<unknown>; cancel: (id: string) => void }
    railLoopRuns?: Map<string, { railIndex: number; ticketIds: number[] }>
    railJobs?: Map<string, { railIndex: number; mode: string }>
    getTicketSpec?: (ticketId: number) => { title: string; description: string; repositoryIds?: string[] } | undefined
    onLoopRunFinished?: (runId: string, outcome: string) => void
    projectPath?: string
    repositories?: ProjectRepository[]
    dailyBudgetRejection?: () => unknown
    reviewWipGate?: unknown
  },
) {
  const providers = opts?.providers ?? ['claude']
  const app = express()
  app.use(express.json())
  app.use((req, _res, next) => {
    // Minimal ProjectContext stand-in; the routes under test only touch db
    // (+ queueManager/broadcast for launch, + loop fields for loop mode).
    ;(req as unknown as { projectCtx: unknown }).projectCtx = {
      db,
      railJobs: opts?.railJobs ?? new Map(),
      railLoopRuns: opts?.railLoopRuns ?? new Map(),
      project: { id: 'p1', slug: 's1', provider: providers[0], providers, path: opts?.projectPath ?? '/repo', repositories: opts?.repositories },
      queueManager: opts?.queueManager,
      broadcast: opts?.broadcast ?? (() => { /* noop */ }),
      desktopDb: opts?.desktopDb,
      loopRunManager: opts?.loopRunManager,
      getTicketSpec: opts?.getTicketSpec ?? (() => undefined),
      onLoopRunFinished: opts?.onLoopRunFinished ?? (() => { /* noop */ }),
      dailyBudgetRejection: opts?.dailyBudgetRejection,
      reviewWipGate: opts?.reviewWipGate,
    }
    next()
  })
  app.use('/rails', createRailsRouter())
  return app
}

describe('rails-router PUT /:railIndex/tickets', () => {
  let db: DbInstance

  beforeEach(() => { db = initDb(':memory:') })
  afterEach(() => { db.close() })

  it('preserves a previously-set profile and mode when reassigning tickets', async () => {
    setRailTickets(db, 0, [1, 2], 'loop', 'prof-a')
    expect(getRail(db, 0).profileName).toBe('prof-a')

    const res = await request(appWith(db)).put('/rails/0/tickets').send({ ticketIds: [3, 4] })

    expect(res.status).toBe(200)
    const rail = getRail(db, 0)
    expect(rail.ticketIds).toEqual([3, 4])
    expect(rail.mode).toBe('loop') // preserved (pre-fix reset to 'implement')
    expect(rail.profileName).toBe('prof-a')    // preserved (pre-fix wiped to null)
  })

  it('folds a stored retired freestyle mode to implement when reassigning tickets (profile preserved)', async () => {
    setRailTickets(db, 0, [1, 2], 'freestyle', 'prof-a')
    const res = await request(appWith(db)).put('/rails/0/tickets').send({ ticketIds: [3, 4] })
    expect(res.status).toBe(200)
    expect(getRail(db, 0)).toMatchObject({ ticketIds: [3, 4], mode: 'implement', profileName: 'prof-a' })
  })

  it('honors explicit mode/profileName overrides in the body', async () => {
    setRailTickets(db, 1, [1], 'implement', 'old')
    const res = await request(appWith(db))
      .put('/rails/1/tickets')
      .send({ ticketIds: [9], mode: 'loop', profileName: 'new' })
    expect(res.status).toBe(200)
    const rail = getRail(db, 1)
    expect(rail.mode).toBe('loop')
    expect(rail.profileName).toBe('new')
  })

  it.each(['batch-implement', 'batch'])('normalizes the removed %s mode to implement', async (mode) => {
    setRailTickets(db, 1, [1], 'freestyle', 'old')
    const res = await request(appWith(db)).put('/rails/1/tickets').send({ ticketIds: [9], mode })
    expect(res.status).toBe(200)
    expect(res.body.rail.mode).toBe('implement')
    expect(getRail(db, 1).mode).toBe('implement')
  })

  it.each(['ultracode', 'freestyle'])('accepts the retired %s mode (old Companion builds) and stores implement', async (mode) => {
    setRailTickets(db, 1, [1], 'implement', 'old')
    const res = await request(appWith(db)).put('/rails/1/tickets').send({ ticketIds: [9], mode })
    expect(res.status).toBe(200)
    expect(res.body.rail.mode).toBe('implement')
    expect(getRail(db, 1).mode).toBe('implement')
  })

  it('normalizes a stored legacy batch mode to implement when preserving it', async () => {
    setRailTickets(db, 0, [1], 'batch-implement')
    const res = await request(appWith(db)).put('/rails/0/tickets').send({ ticketIds: [2] })
    expect(res.status).toBe(200)
    expect(getRail(db, 0).mode).toBe('implement')
  })

  it.each(['nonsense', 42, ''])('400s an invalid mode (%s) without touching the rail', async (mode) => {
    setRailTickets(db, 1, [1], 'loop', 'old')
    const res = await request(appWith(db)).put('/rails/1/tickets').send({ ticketIds: [9], mode })
    expect(res.status).toBe(400)
    expect(getRail(db, 1)).toMatchObject({ ticketIds: [1], mode: 'loop' })
  })

  it('lets an explicit null profileName clear the stored profile', async () => {
    setRailTickets(db, 0, [1], 'implement', 'prof-a')
    const res = await request(appWith(db))
      .put('/rails/0/tickets')
      .send({ ticketIds: [2], profileName: null })
    expect(res.status).toBe(200)
    expect(getRail(db, 0).profileName).toBeNull()
  })

  it('rejects an invalid rail index', async () => {
    const res = await request(appWith(db)).put('/rails/abc/tickets').send({ ticketIds: [1] })
    expect(res.status).toBe(400)
  })

  it('rejects ticketIds that are not an array of numbers', async () => {
    const res = await request(appWith(db)).put('/rails/0/tickets').send({ ticketIds: ['x'] })
    expect(res.status).toBe(400)
  })

  it('preserves a previously-set ai engine when reassigning tickets', async () => {
    setRailTickets(db, 0, [1], 'implement', null, 'codex')
    expect(getRail(db, 0).aiEngine).toBe('codex')
    const res = await request(appWith(db, { providers: ['claude', 'codex'] }))
      .put('/rails/0/tickets').send({ ticketIds: [3] })
    expect(res.status).toBe(200)
    expect(getRail(db, 0).aiEngine).toBe('codex')
  })
})

describe('rails-router PUT /:railIndex/name', () => {
  let db: DbInstance
  beforeEach(() => { db = initDb(':memory:') })
  afterEach(() => { db.close() })

  it('sets a rail name (even with no tickets assigned)', async () => {
    const res = await request(appWith(db)).put('/rails/0/name').send({ name: 'Backend' })
    expect(res.status).toBe(200)
    expect(res.body.rail.name).toBe('Backend')
    expect(getRail(db, 0).name).toBe('Backend')
  })

  it('clears the name when null', async () => {
    await request(appWith(db)).put('/rails/0/name').send({ name: 'X' })
    const res = await request(appWith(db)).put('/rails/0/name').send({ name: null })
    expect(res.status).toBe(200)
    expect(getRail(db, 0).name).toBeNull()
  })

  it('rejects a body without name', async () => {
    const res = await request(appWith(db)).put('/rails/0/name').send({})
    expect(res.status).toBe(400)
  })

  it('rejects a non-string, non-null name', async () => {
    const res = await request(appWith(db)).put('/rails/0/name').send({ name: 42 })
    expect(res.status).toBe(400)
  })

  it('rejects an over-long name', async () => {
    const res = await request(appWith(db)).put('/rails/0/name').send({ name: 'x'.repeat(61) })
    expect(res.status).toBe(400)
  })

  it('rejects an invalid rail index', async () => {
    const res = await request(appWith(db)).put('/rails/-1/name').send({ name: 'X' })
    expect(res.status).toBe(400)
  })
})

describe('rails-router rail.updated broadcasts', () => {
  let db: DbInstance
  beforeEach(() => { db = initDb(':memory:') })
  afterEach(() => { db.close() })

  type RailUpdated = { type: string; railIndex: number; changed: string; ticketIds: number[]; name: string | null; aiEngine: string | null }
  const lastRailUpdated = (calls: unknown[][]): RailUpdated | undefined =>
    [...calls].reverse().map((c) => c[0] as RailUpdated).find((m) => m?.type === 'rail.updated')

  it('broadcasts changed:tickets with the new ticketIds on a tickets PUT', async () => {
    const broadcast = vi.fn()
    const res = await request(appWith(db, { broadcast })).put('/rails/0/tickets').send({ ticketIds: [1, 2] })
    expect(res.status).toBe(200)
    const msg = lastRailUpdated(broadcast.mock.calls)
    expect(msg).toBeDefined()
    expect(msg!.changed).toBe('tickets')
    expect(msg!.railIndex).toBe(0)
    expect(msg!.ticketIds).toEqual([1, 2])
  })

  it('broadcasts changed:name and carries the current ticketIds (so receivers do not drop them)', async () => {
    setRailTickets(db, 1, [7, 8])
    const broadcast = vi.fn()
    const res = await request(appWith(db, { broadcast })).put('/rails/1/name').send({ name: 'Bugfixes' })
    expect(res.status).toBe(200)
    const msg = lastRailUpdated(broadcast.mock.calls)
    expect(msg!.changed).toBe('name')
    expect(msg!.name).toBe('Bugfixes')
    // The snapshot still carries the rail's tickets — critical so a rename never
    // looks like an empty-rail update to the desktop merge.
    expect(msg!.ticketIds).toEqual([7, 8])
  })

  it('a tickets-change broadcast preserves the previously-set name', async () => {
    await request(appWith(db)).put('/rails/2/name').send({ name: 'Named' })
    const broadcast = vi.fn()
    await request(appWith(db, { broadcast })).put('/rails/2/tickets').send({ ticketIds: [3] })
    const msg = lastRailUpdated(broadcast.mock.calls)
    expect(msg!.changed).toBe('tickets')
    expect(msg!.name).toBe('Named')
  })

  it('broadcasts changed:engine on an engine PUT', async () => {
    setRailTickets(db, 0, [1])
    const broadcast = vi.fn()
    await request(appWith(db, { providers: ['claude', 'codex'], broadcast }))
      .put('/rails/0/engine').send({ aiEngine: 'codex' })
    const msg = lastRailUpdated(broadcast.mock.calls)
    expect(msg!.changed).toBe('engine')
    expect(msg!.aiEngine ?? null).toBe('codex')
  })
})

describe('rails-router PUT /:railIndex/engine', () => {
  let db: DbInstance
  beforeEach(() => { db = initDb(':memory:') })
  afterEach(() => { db.close() })

  it('sets the AI engine for a rail', async () => {
    setRailTickets(db, 0, [1])
    const res = await request(appWith(db, { providers: ['claude', 'codex'] }))
      .put('/rails/0/engine').send({ aiEngine: 'codex' })
    expect(res.status).toBe(200)
    expect(getRail(db, 0).aiEngine).toBe('codex')
  })

  it('clears the engine when aiEngine is null', async () => {
    setRailTickets(db, 0, [1], 'implement', null, 'codex')
    const res = await request(appWith(db, { providers: ['claude', 'codex'] }))
      .put('/rails/0/engine').send({ aiEngine: null })
    expect(res.status).toBe(200)
    expect(getRail(db, 0).aiEngine).toBeNull()
  })

  it('rejects an engine not installed for the project', async () => {
    setRailTickets(db, 0, [1])
    const res = await request(appWith(db, { providers: ['claude'] }))
      .put('/rails/0/engine').send({ aiEngine: 'codex' })
    expect(res.status).toBe(400)
  })

  it('rejects a body without aiEngine', async () => {
    const res = await request(appWith(db, { providers: ['claude', 'codex'] }))
      .put('/rails/0/engine').send({})
    expect(res.status).toBe(400)
  })

  it('accepts the `roles` sentinel (hybrid-role-engines: per-role engines, no override)', async () => {
    setRailTickets(db, 0, [1])
    const res = await request(appWith(db, { providers: ['claude', 'codex'] }))
      .put('/rails/0/engine').send({ aiEngine: 'roles' })
    expect(res.status).toBe(200)
    expect(getRail(db, 0).aiEngine).toBe('roles')
  })

  it('rejects an invalid rail index', async () => {
    const res = await request(appWith(db)).put('/rails/-1/engine').send({ aiEngine: 'claude' })
    expect(res.status).toBe(400)
  })
})

// Loops are pinned OFF here: with Loops enabled (the default) a bare-mode launch
// now derives its factory loop and routes through the loop engine (see the
// "bare mode derives its factory loop" suite) — these tests keep guarding the
// loops-off legacy QueueManager path, where the engine plumbing must survive.
describe('rails-router POST /:railIndex/launch with aiEngine (loops off — legacy QueueManager path)', () => {
  let db: DbInstance
  const savedLoops = process.env.SPECRAILS_LOOPS_SECTION
  beforeEach(() => {
    db = initDb(':memory:')
    process.env.SPECRAILS_LOOPS_SECTION = 'false'
  })
  afterEach(() => {
    db.close()
    if (savedLoops === undefined) delete process.env.SPECRAILS_LOOPS_SECTION
    else process.env.SPECRAILS_LOOPS_SECTION = savedLoops
  })

  it('passes the explicit aiEngine through to enqueue as provider', async () => {
    setRailTickets(db, 0, [1, 2])
    const enqueue = vi.fn().mockReturnValue({ id: 'job-1', queuePosition: 0 })
    const res = await request(appWith(db, { providers: ['claude', 'codex'], queueManager: { enqueue } }))
      .post('/rails/0/launch').send({ mode: 'implement', aiEngine: 'codex' })
    expect(res.status).toBe(202)
    expect(enqueue).toHaveBeenCalledTimes(1)
    const opts = enqueue.mock.calls[0][2] as { provider?: string; profileName?: unknown }
    expect(opts.provider).toBe('codex')
    // Codex has no profiles → forced legacy (null) profile.
    expect(opts.profileName).toBeNull()
  })

  it('falls back to the stored rail engine when the body omits aiEngine', async () => {
    setRailTickets(db, 1, [3], 'implement', null, 'codex')
    const enqueue = vi.fn().mockReturnValue({ id: 'job-2', queuePosition: 0 })
    const res = await request(appWith(db, { providers: ['claude', 'codex'], queueManager: { enqueue } }))
      .post('/rails/1/launch').send({ mode: 'implement' })
    expect(res.status).toBe(202)
    expect((enqueue.mock.calls[0][2] as { provider?: string }).provider).toBe('codex')
  })

  it('rejects an aiEngine not installed for the project', async () => {
    setRailTickets(db, 0, [1])
    const enqueue = vi.fn()
    const res = await request(appWith(db, { providers: ['claude'], queueManager: { enqueue } }))
      .post('/rails/0/launch').send({ mode: 'implement', aiEngine: 'codex' })
    expect(res.status).toBe(400)
    expect(enqueue).not.toHaveBeenCalled()
  })

  it('omits provider (legacy path) when no engine is requested or stored', async () => {
    setRailTickets(db, 0, [1])
    const enqueue = vi.fn().mockReturnValue({ id: 'job-3', queuePosition: 0 })
    const res = await request(appWith(db, { providers: ['claude'], queueManager: { enqueue } }))
      .post('/rails/0/launch').send({ mode: 'implement' })
    expect(res.status).toBe(202)
    expect((enqueue.mock.calls[0][2] as { provider?: string }).provider).toBeUndefined()
  })
})

// Freestyle and Quick SDD stopped being built-ins (they are gallery loops). A launch
// that still names the retired mode or ids is refused explicitly — with loops on
// AND off — and nothing is enqueued, allocated or started.
describe.each([['loops off', 'false'], ['loops on', 'true']])('rails-router POST /:railIndex/launch retired Freestyle / Quick SDD (%s)', (_label, loops) => {
  let db: DbInstance
  const savedLoops = process.env.SPECRAILS_LOOPS_SECTION
  beforeEach(() => {
    db = initDb(':memory:')
    process.env.SPECRAILS_LOOPS_SECTION = loops
  })
  afterEach(() => {
    db.close()
    if (savedLoops === undefined) delete process.env.SPECRAILS_LOOPS_SECTION
    else process.env.SPECRAILS_LOOPS_SECTION = savedLoops
  })

  it.each(['freestyle', 'ultracode'])('refuses mode "%s" with builtin_loop_retired and enqueues nothing', async (mode) => {
    setRailTickets(db, 0, [5, 7])
    const enqueue = vi.fn()
    const res = await request(appWith(db, { providers: ['claude'], queueManager: { enqueue } }))
      .post('/rails/0/launch').send({ mode })
    expect(res.status).toBe(400)
    expect(res.body).toMatchObject({ error: 'builtin_loop_retired', mode: 'freestyle', replacement: 'factory:implement' })
    expect(res.body.detail).toMatch(/loop gallery/)
    expect(enqueue).not.toHaveBeenCalled()
  })

  it.each(['factory:freestyle', 'factory:sdd-quick-openspec', 'factory:openspec', 'factory:revision'])('refuses the retired loop id %s (any mode)', async (loopId) => {
    setRailTickets(db, 0, [5])
    const enqueue = vi.fn()
    for (const body of [{ loopId }, { loopId, mode: 'loop' }, { loopId, mode: 'implement' }]) {
      const res = await request(appWith(db, { providers: ['claude'], queueManager: { enqueue } })).post('/rails/0/launch').send(body)
      expect(res.status, JSON.stringify(body)).toBe(400)
      expect(res.body).toMatchObject({ error: 'builtin_loop_retired', loopId, replacement: 'factory:implement' })
    }
    expect(enqueue).not.toHaveBeenCalled()
  })

  it('refuses it before engine validation (a roles engine or an unsupported provider cannot mask the answer)', async () => {
    setRailTickets(db, 0, [1], 'implement', null, 'roles')
    const enqueue = vi.fn()
    const res = await request(appWith(db, { providers: ['claude', 'codex'], queueManager: { enqueue } })).post('/rails/0/launch').send({ mode: 'freestyle', aiEngine: 'codex', model: 'gpt-5' })
    expect(res.body.error).toBe('builtin_loop_retired')
    expect(enqueue).not.toHaveBeenCalled()
  })

  it('still launches Implement and rejects an unknown mode', async () => {
    setRailTickets(db, 0, [1])
    const enqueue = vi.fn().mockReturnValue({ id: 'job-1', queuePosition: 0 })
    const app = appWith(db, { queueManager: { enqueue } })
    expect((await request(app).post('/rails/0/launch').send({ mode: 'bogus' })).status).toBe(400)
    if (loops === 'false') expect((await request(app).post('/rails/0/launch').send({ mode: 'implement' })).status).toBe(202)
  })
})

describe('rails-router POST /:railIndex/stop (M19)', () => {
  let db: DbInstance
  beforeEach(() => { db = initDb(':memory:') })
  afterEach(() => { db.close() })

  function appWithRailJobs(railJobs: Map<string, unknown>, cancel: ReturnType<typeof vi.fn>) {
    const app = express()
    app.use(express.json())
    app.use((req, _res, next) => {
      ;(req as unknown as { projectCtx: unknown }).projectCtx = {
        db, railJobs, railLoopRuns: new Map(),
        project: { id: 'p1', slug: 's1', provider: 'claude', providers: ['claude'], path: '/repo' },
        queueManager: { cancel },
        broadcast: () => {},
      }
      next()
    })
    app.use('/rails', createRailsRouter())
    return app
  }

  it('cancels ALL jobs of the rail, not just the first', async () => {
    // Freestyle rail registered 3 jobs under railIndex 0 (+ one for another rail).
    const railJobs = new Map<string, unknown>([
      ['job-a', { railIndex: 0, mode: 'freestyle', ticketIds: [1] }],
      ['job-b', { railIndex: 0, mode: 'freestyle', ticketIds: [2] }],
      ['job-c', { railIndex: 0, mode: 'freestyle', ticketIds: [3] }],
      ['other', { railIndex: 1, mode: 'freestyle', ticketIds: [9] }],
    ])
    const cancel = vi.fn().mockReturnValue('canceled')

    const res = await request(appWithRailJobs(railJobs, cancel)).post('/rails/0/stop').send({})

    expect(res.status).toBe(200)
    expect(cancel).toHaveBeenCalledTimes(3)
    expect(res.body.jobIds).toEqual(['job-a', 'job-b', 'job-c'])
    // All rail-0 entries removed; the other rail's entry is untouched.
    expect(railJobs.has('job-a')).toBe(false)
    expect(railJobs.has('job-b')).toBe(false)
    expect(railJobs.has('job-c')).toBe(false)
    expect(railJobs.has('other')).toBe(true)
  })

  it('still clears stale entries when cancel throws (unrecoverable-rail fix)', async () => {
    const railJobs = new Map<string, unknown>([
      ['stale', { railIndex: 0, mode: 'freestyle', ticketIds: [1] }],
    ])
    const cancel = vi.fn().mockImplementation(() => { throw new Error('already terminal') })

    const res = await request(appWithRailJobs(railJobs, cancel)).post('/rails/0/stop').send({})

    expect(res.status).toBe(200)
    expect(railJobs.has('stale')).toBe(false) // cleaned up despite the throw
  })

  it('releases a loop-run entry the engine no longer owns (orphan-reconciled while alive) so the tickets are not pinned in flight', async () => {
    const railLoopRuns = new Map<string, unknown>([['ghost-run', { railIndex: 0, ticketIds: [1] }]])
    const app = express()
    app.use(express.json())
    app.use((req, _res, next) => {
      ;(req as unknown as { projectCtx: unknown }).projectCtx = {
        db, railJobs: new Map(), railLoopRuns,
        project: { id: 'p1', slug: 's1', provider: 'claude', providers: ['claude'], path: '/repo' },
        queueManager: { cancel: vi.fn() }, loopRunManager: { cancel: vi.fn() },
        broadcast: () => {},
      }
      next()
    })
    app.use('/rails', createRailsRouter())
    // No loop_runs row at all (the engine never wrote it / it was swept): terminal from the rail's point of view.
    const res = await request(app).post('/rails/0/stop').send({})
    expect(res.status).toBe(200)
    expect(res.body.loopRunIds).toEqual(['ghost-run'])
    expect(railLoopRuns.has('ghost-run')).toBe(false)
  })

  it('404s when the rail has no jobs', async () => {
    const res = await request(appWithRailJobs(new Map(), vi.fn())).post('/rails/0/stop').send({})
    expect(res.status).toBe(404)
  })
})

// Loops pinned OFF: these pin what the LEGACY QueueManager enqueue receives —
// with loops on a bare-mode launch never reaches enqueue (factory-loop derivation).
describe('rails-router POST /:railIndex/launch interactive flag (implement, loops off — QueueManager fallback path)', () => {
  let db: DbInstance
  const saved = process.env.SPECRAILS_INTERACTIVE_JOBS
  const savedLoops = process.env.SPECRAILS_LOOPS_SECTION
  beforeEach(() => {
    db = initDb(':memory:')
    setRailTickets(db, 0, [1], 'implement')
    delete process.env.SPECRAILS_INTERACTIVE_JOBS
    process.env.SPECRAILS_LOOPS_SECTION = 'false'
  })
  afterEach(() => {
    if (saved === undefined) delete process.env.SPECRAILS_INTERACTIVE_JOBS
    else process.env.SPECRAILS_INTERACTIVE_JOBS = saved
    if (savedLoops === undefined) delete process.env.SPECRAILS_LOOPS_SECTION
    else process.env.SPECRAILS_LOOPS_SECTION = savedLoops
  })

  function launch(body: Record<string, unknown>, enqueue = vi.fn(() => ({ id: 'j1', queuePosition: 0 }))) {
    const app = appWith(db, { queueManager: { enqueue } })
    return { app, enqueue }
  }

  it('passes no explicit interactive flag — QueueManager’s spawn-time default covers it', async () => {
    const { app, enqueue } = launch({})
    const res = await request(app).post('/rails/0/launch').send({ mode: 'implement' })
    expect(res.status).toBe(202)
    const opts = enqueue.mock.calls[0]?.[2] as Record<string, unknown>
    // The interactive-by-default flip moved the decision to QueueManager's
    // spawn-time gate (kill-switch + persistent-stdin capability) — the launch
    // no longer forwards a flag, so the default also survives a restart.
    expect(opts.interactive).toBeUndefined()
  })

  it('ignores the interactive body param (wire compat)', async () => {
    const { app, enqueue } = launch({})
    const res = await request(app).post('/rails/0/launch').send({ mode: 'implement', interactive: true })
    // No 400 anymore: the param is accepted-and-ignored; the launch proceeds.
    expect(res.status).toBe(202)
    const opts = enqueue.mock.calls[0]?.[2] as Record<string, unknown>
    expect(opts.interactive).toBeUndefined()
  })

  it('omits interactive when the feature flag is off', async () => {
    process.env.SPECRAILS_INTERACTIVE_JOBS = 'false'
    const { app, enqueue } = launch({})
    const res = await request(app).post('/rails/0/launch').send({ mode: 'implement', interactive: true })
    expect(res.status).toBe(202)
    const opts = enqueue.mock.calls[0]?.[2] as Record<string, unknown>
    expect(opts.interactive).toBeUndefined()
  })
})

describe('rails-router loop mode', () => {
  let db: DbInstance
  let desktopDb: DbInstance

  function publishableGraph(): LoopGraph {
    return {
      nodes: [
        { id: 's', type: 'start', position: { x: 0, y: 0 } },
        // Spec-driven by default ({{spec.title}}) so it is rail-eligible (a rail
        // feeds the spec). graphWithPrompt() overrides this for scope-specific tests.
        { id: 'ai', type: 'ai-step', position: { x: 0, y: 1 }, data: { prompt: 'Implement {{spec.title}}' } },
        { id: 'e', type: 'end', position: { x: 0, y: 2 } },
      ],
      edges: [
        { id: 'e1', source: 's', target: 'ai' },
        { id: 'e2', source: 'ai', target: 'e' },
      ],
      config: { maxIterations: 5, timeoutMinutes: 20 },
    }
  }

  beforeEach(() => {
    db = initDb(':memory:')
    desktopDb = initDesktopDb(':memory:')
    setRailTickets(db, 0, [7], 'loop')
  })
  afterEach(() => { db.close(); desktopDb.close() })

  function publishedLoop(): string {
    const loop = createLoop(desktopDb, { id: 'loop-1', name: 'Ship', graph: publishableGraph() })
    publishLoop(desktopDb, loop.id)
    return loop.id
  }

  function graphWithPrompt(prompt: string): LoopGraph {
    const g = publishableGraph()
    const ai = g.nodes.find((n) => n.type === 'ai-step')!
    ai.data = { prompt }
    return g
  }

  it('launches a loop run per ticket and tracks it in railLoopRuns', async () => {
    const loopId = publishedLoop()
    const railLoopRuns = new Map<string, { railIndex: number; ticketIds: number[] }>()
    const run = vi.fn().mockResolvedValue({ runId: 'rid', outcome: 'success', iterations: 1, totalCostUsd: 0 })
    const app = appWith(db, {
      desktopDb,
      railLoopRuns,
      loopRunManager: { run, cancel: vi.fn() },
      getTicketSpec: () => ({ title: 'T', description: 'D' }),
    })
    const res = await request(app).post('/rails/0/launch').send({ mode: 'loop', loopId, reasoning_effort: 'high' })
    expect(res.status).toBe(202)
    expect(res.body.loopRunIds).toHaveLength(1)
    expect(run).toHaveBeenCalledTimes(1)
    const runArg = run.mock.calls[0][0] as Record<string, unknown>
    expect(runArg.loopId).toBe(loopId)
    expect(runArg.effort).toBe('high')
    expect((runArg.spec as { title: string }).title).toBe('T')
    expect(railLoopRuns.size).toBe(1)
  })

  describe('editable built-ins', () => {
    const env = { loadCapabilities: async () => ({}), freestyleAvailable: () => true }
    function launchApp(run: ReturnType<typeof vi.fn>, assertEngineSupport?: ReturnType<typeof vi.fn>) {
      return appWith(db, {
        desktopDb,
        loopRunManager: { run, cancel: vi.fn(), ...(assertEngineSupport ? { assertEngineSupport } : {}) },
        getTicketSpec: () => ({ title: 'T', description: 'D' }),
      })
    }
    function withMaxIterations(graph: LoopGraph, maxIterations: number): LoopGraph {
      return { ...structuredClone(graph), config: { ...graph.config, maxIterations } }
    }

    it('launches the edited published graph of factory:implement, and keeps it while a newer edit is Draft', async () => {
      await ensureBuiltinLoops(desktopDb, env)
      const seeded = getLoop(desktopDb, 'factory:implement')!
      updateLoop(desktopDb, seeded.id, { graph: withMaxIterations(seeded.graph, 2), name: 'Team Implement' })
      publishLoop(desktopDb, seeded.id)
      const run = vi.fn().mockResolvedValue({ runId: 'r', outcome: 'success', iterations: 1, totalCostUsd: 0 })
      const first = await request(launchApp(run)).post('/rails/0/launch').send({ loopId: 'factory:implement' })
      expect(first.status).toBe(202)
      expect(first.body.mode).toBe('implement')
      expect(run.mock.calls[0][0]).toMatchObject({ loopId: 'factory:implement', loopName: 'Team Implement' })
      expect((run.mock.calls[0][0] as { graph: LoopGraph }).graph.config.maxIterations).toBe(2)
      // A Draft edit never reaches rails until it is published.
      updateLoop(desktopDb, seeded.id, { graph: withMaxIterations(seeded.graph, 9) })
      await request(launchApp(run)).post('/rails/0/launch').send({ loopId: 'factory:implement' })
      expect((run.mock.calls[1][0] as { graph: LoopGraph }).graph.config.maxIterations).toBe(2)
    })

    it('uses the code default for an unedited built-in row', async () => {
      await ensureBuiltinLoops(desktopDb, env)
      const run = vi.fn().mockResolvedValue({ runId: 'r', outcome: 'success', iterations: 1, totalCostUsd: 0 })
      await request(launchApp(run)).post('/rails/0/launch').send({ loopId: 'factory:implement' })
      expect((run.mock.calls[0][0] as { graph: LoopGraph }).graph).toEqual(getFactoryLoop('factory:implement', (await probeCoreCapabilities()).capabilities)!.graph)
    })

    it('checks engine support for an edited built-in before allocating runs', async () => {
      await ensureBuiltinLoops(desktopDb, env)
      const seeded = getLoop(desktopDb, 'factory:implement')!
      updateLoop(desktopDb, seeded.id, { graph: withMaxIterations(seeded.graph, 2) })
      publishLoop(desktopDb, seeded.id)
      const run = vi.fn()
      const assertEngineSupport = vi.fn(async () => { throw new Error('legacy_engine_unavailable: Convert this loop to Core first.') })
      const res = await request(launchApp(run, assertEngineSupport)).post('/rails/0/launch').send({ loopId: 'factory:implement' })
      expect(res.status).toBe(409)
      expect(res.body).toEqual({ error: 'legacy_engine_unavailable', loopId: 'factory:implement', detail: 'Convert this loop to Core first.' })
      expect(run).not.toHaveBeenCalled()
    })
  })

  it('refuses a legacy loop with 409 before allocating runs when the active Core lacks engine 1', async () => {
    const loopId = publishedLoop()
    const run = vi.fn()
    const assertEngineSupport = vi.fn(async () => { throw new Error('legacy_engine_unavailable: Convert this loop to Core first.') })
    const app = appWith(db, { desktopDb, loopRunManager: { run, cancel: vi.fn(), assertEngineSupport }, getTicketSpec: () => ({ title: 'T', description: 'D' }) })
    const res = await request(app).post('/rails/0/launch').send({ mode: 'loop', loopId })
    expect(res.status).toBe(409)
    expect(res.body).toEqual({ error: 'legacy_engine_unavailable', loopId, detail: 'Convert this loop to Core first.' })
    expect(run).not.toHaveBeenCalled()
  })

  it('rejects launching an unpublished loop (400)', async () => {
    createLoop(desktopDb, { id: 'draft-1', name: 'Draft', graph: publishableGraph() }) // not published
    const app = appWith(db, { desktopDb, loopRunManager: { run: vi.fn(), cancel: vi.fn() } })
    const res = await request(app).post('/rails/0/launch').send({ mode: 'loop', loopId: 'draft-1' })
    expect(res.status).toBe(400)
  })

  it('404s when the loop does not exist', async () => {
    const app = appWith(db, { desktopDb, loopRunManager: { run: vi.fn(), cancel: vi.fn() } })
    const res = await request(app).post('/rails/0/launch').send({ mode: 'loop', loopId: 'ghost' })
    expect(res.status).toBe(404)
  })

  it('rejects launching a standalone (spec-less) loop on a rail (400)', async () => {
    // No {{spec.*}} and no ticket command → standalone; belongs on the Loops page Run.
    const loop = createLoop(desktopDb, { id: 'standalone-1', name: 'Lint repo', graph: graphWithPrompt('Lint the whole repo until clean') })
    publishLoop(desktopDb, loop.id)
    const run = vi.fn()
    const app = appWith(db, { desktopDb, loopRunManager: { run, cancel: vi.fn() } })
    const res = await request(app).post('/rails/0/launch').send({ mode: 'loop', loopId: 'standalone-1' })
    expect(res.status).toBe(400)
    expect(res.body.error).toMatch(/standalone/i)
    expect(run).not.toHaveBeenCalled()
  })

  it('rejects an invalid reasoning_effort (400)', async () => {
    const loopId = publishedLoop()
    const app = appWith(db, { desktopDb, loopRunManager: { run: vi.fn(), cancel: vi.fn() } })
    const res = await request(app).post('/rails/0/launch').send({ mode: 'loop', loopId, reasoning_effort: 'turbo' })
    expect(res.status).toBe(400)
  })

  it('rejects Kimi effort when the selected loop model is not K3', async () => {
    const loopId = publishedLoop()
    const run = vi.fn()
    const app = appWith(db, {
      desktopDb,
      providers: ['kimi'],
      loopRunManager: { run, cancel: vi.fn() },
    })
    const res = await request(app).post('/rails/0/launch').send({
      mode: 'loop',
      loopId,
      model: 'kimi-for-coding',
      reasoning_effort: 'high',
    })
    expect(res.status).toBe(400)
    expect(res.body.allowed).toEqual([])
    expect(run).not.toHaveBeenCalled()
  })

  it('preserves an exact custom Kimi alias for a rail loop and omits effort', async () => {
    const loopId = publishedLoop()
    const customAlias = 'moonshot-team/private-coder:v2'
    const run = vi.fn().mockResolvedValue({
      runId: 'kimi-custom-run',
      outcome: 'success',
      iterations: 1,
      totalCostUsd: null,
    })
    const app = appWith(db, {
      desktopDb,
      providers: ['kimi'],
      loopRunManager: { run, cancel: vi.fn() },
    })
    const res = await request(app).post('/rails/0/launch').send({
      mode: 'loop',
      loopId,
      model: customAlias,
    })

    expect(res.status).toBe(202)
    expect(run).toHaveBeenCalledTimes(1)
    expect(run.mock.calls[0][0]).toMatchObject({
      provider: 'kimi',
      model: customAlias,
      effort: undefined,
    })
  })

  it('rejects effort and unsafe flag-like values for a custom Kimi rail-loop alias', async () => {
    const loopId = publishedLoop()
    const customAlias = 'moonshot-team/private-coder:v2'

    const effortRun = vi.fn()
    const withEffort = await request(appWith(db, {
      desktopDb,
      providers: ['kimi'],
      loopRunManager: { run: effortRun, cancel: vi.fn() },
    })).post('/rails/0/launch').send({
      mode: 'loop',
      loopId,
      model: customAlias,
      reasoning_effort: 'max',
    })
    expect(withEffort.status).toBe(400)
    expect(withEffort.body.allowed).toEqual([])
    expect(effortRun).not.toHaveBeenCalled()

    const unsafeRun = vi.fn()
    const unsafe = await request(appWith(db, {
      desktopDb,
      providers: ['kimi'],
      loopRunManager: { run: unsafeRun, cancel: vi.fn() },
    })).post('/rails/0/launch').send({
      mode: 'loop',
      loopId,
      model: '--yolo',
    })
    expect(unsafe.status).toBe(400)
    expect(unsafeRun).not.toHaveBeenCalled()
  })

  it('requires a loopId for loop mode (400)', async () => {
    const app = appWith(db, { desktopDb, loopRunManager: { run: vi.fn(), cancel: vi.fn() } })
    const res = await request(app).post('/rails/0/launch').send({ mode: 'loop' })
    expect(res.status).toBe(400)
  })

  it.each([undefined, 'quick-change'])('a Quick SDD copy added from the gallery accepts a spec without addenda or PR (change=%s)', async (changeName) => {
    setRailTickets(db, 0, [1], 'loop')
    createLoop(desktopDb, { id: 'gallery-quick-sdd', name: 'SDD Quick (OpenSpec)', graph: getLoopTemplate(QUICK_SDD_TEMPLATE_ID)!.graph })
    publishLoop(desktopDb, 'gallery-quick-sdd')
    const run = vi.fn().mockResolvedValue({ runId: 'r-sdd', outcome: 'success', iterations: 1, totalCostUsd: 0 })
    const app = appWith(db, {
      desktopDb,
      providers: ['claude'],
      loopRunManager: { run, cancel: vi.fn() },
      getTicketSpec: (id: number) => ({ id, title: 'T', description: 'D', metadata: { openspecChangeName: changeName } }),
    })

    const res = await request(app).post('/rails/0/launch').send({ mode: 'loop', loopId: 'gallery-quick-sdd' })

    expect(res.status, JSON.stringify(res.body)).toBe(202)
    expect(res.body.mode).toBe('loop')
    expect(run).toHaveBeenCalledTimes(1)
    const req = run.mock.calls[0][0] as { loopId: string; spec: { ticketIds: number[]; metadata?: { openspecChangeName?: string } } }
    expect(req.loopId).toBe('gallery-quick-sdd')
    expect(req.spec.ticketIds).toEqual([1])
    expect(req.spec.metadata?.openspecChangeName).toBe(changeName)
  })

  it.each([false, true])('honors the chosen profile and orchestrator on loop launches (isolated=%s)', async (isolated) => {
    setRailTickets(db, 0, [1], 'implement', 'premium')
    const resolve = vi.spyOn(profileManager, 'resolveProfile').mockReturnValue({
      name: 'premium',
      profile: {
        schemaVersion: 1, name: 'premium', orchestrator: { model: 'opus' },
        agents: [{ id: 'sr-architect' }, { id: 'sr-developer' }, { id: 'sr-reviewer' }],
        routing: [{ default: true, agent: 'sr-developer' }],
      },
    })
    try {
      if (isolated) mockRepoStatus.mockResolvedValue('ok')
      mockLaunchIsolated.mockResolvedValue(['isolated-run'])
      const run = vi.fn().mockResolvedValue({ runId: 'run', outcome: 'success', iterations: 1, totalCostUsd: 0 })
      const app = appWith(db, { desktopDb, loopRunManager: { run, cancel: vi.fn() } })
      const result = await request(app).post('/rails/0/launch').send({ loopId: 'factory:implement' })
      expect(result.status).toBe(202)
      expect(isolated ? mockLaunchIsolated : run).toHaveBeenCalledWith(expect.objectContaining({
        profileName: 'premium', model: 'opus',
      }))
    } finally { resolve.mockRestore() }
  })

  it('rejects a missing named loop profile before spawning or allocating a worktree', async () => {
    setRailTickets(db, 0, [1], 'implement', 'missing')
    const resolve = vi.spyOn(profileManager, 'resolveProfile').mockImplementation(() => { throw new Error('Profile missing') })
    const run = vi.fn()
    try {
      const result = await request(appWith(db, { desktopDb, loopRunManager: { run, cancel: vi.fn() } }))
        .post('/rails/0/launch').send({ loopId: 'factory:implement' })
      expect(result.status).toBe(400)
      expect(result.body.error).toBe('invalid_profile')
      expect(run).not.toHaveBeenCalled()
      expect(mockLaunchIsolated).not.toHaveBeenCalled()
    } finally { resolve.mockRestore() }
  })

  it('a factory loop runs through the loop engine (autonomous fix-loop), deriving its mode', async () => {
    setRailTickets(db, 0, [1, 2], 'loop')
    const enqueue = vi.fn()
    const run = vi.fn().mockResolvedValue({ runId: 'r', outcome: 'success', iterations: 1, totalCostUsd: 0 })
    const app = appWith(db, {
      desktopDb,
      providers: ['claude'],
      queueManager: { enqueue },
      loopRunManager: { run, cancel: vi.fn() },
      getTicketSpec: (id: number) => ({ id, title: 'T', description: 'D' }),
    })
    const res = await request(app).post('/rails/0/launch').send({ loopId: 'factory:implement' })
    expect(res.status).toBe(202)
    expect(res.body.mode).toBe('implement') // derived for back-compat (rails.mode column)
    expect(run).toHaveBeenCalledTimes(1) // loop engine; implement is all-scope → ONE run
    expect(enqueue).not.toHaveBeenCalled() // NOT the QueueManager path
    expect((run.mock.calls[0][0] as { spec: { ticketIds: number[] } }).spec.ticketIds).toEqual([1, 2])
    expect(run.mock.calls[0][0].spec.tickets).toEqual([
      { id: 1, title: 'T', description: 'D' },
      { id: 2, title: 'T', description: 'D' },
    ])
  })

  it('inherits the mission engine for loop agents without an explicit provider', async () => {
    const graph = coreFactoryGraph('implement', true)
    createLoop(desktopDb, { id: 'inherited-agents', name: 'Inherited agents', graph })
    publishLoop(desktopDb, 'inherited-agents')
    const run = vi.fn().mockResolvedValue({ runId: 'r', outcome: 'success', iterations: 1, totalCostUsd: 0 })
    const app = appWith(db, { desktopDb, providers: ['claude', 'codex'], loopRunManager: { run, cancel: vi.fn() }, getTicketSpec: () => ({ title: 'T', description: 'D' }) })
    const selection = { provider: 'codex', model: 'gpt-6.1-sol', effort: 'medium' }
    const res = await request(app).post('/rails/0/launch').send({ loopId: 'inherited-agents', runtimeProviderOverride: selection })
    expect(res.status, JSON.stringify(res.body)).toBe(202)
    expect(run.mock.calls[0][0]).toMatchObject({ provider: 'codex', model: 'gpt-6.1-sol', effort: 'medium', runtimeProviderOverride: selection, graph })
  })

  it('launches loop-owned agents independently of project providers and stale rail presets', async () => {
    const graph = coreFactoryGraph('implement', true)
    graph.config.agents!.agents.developer = { provider: 'codex', model: 'gpt-5.4' }
    createLoop(desktopDb, { id: 'shared-agents', name: 'Shared agents', graph })
    publishLoop(desktopDb, 'shared-agents')
    const run = vi.fn().mockResolvedValue({ runId: 'r', outcome: 'success', iterations: 1, totalCostUsd: 0 })
    const app = appWith(db, { desktopDb, providers: ['claude'], loopRunManager: { run, cancel: vi.fn() }, getTicketSpec: () => ({ title: 'T', description: 'D' }) })
    const res = await request(app).post('/rails/0/launch').send({ loopId: 'shared-agents', aiEngine: 'stale-provider', model: 'stale-model', profileName: 'stale-profile', runtimeProviderOverride: { provider: 'claude', model: 'haiku' } })
    expect(res.status, JSON.stringify(res.body)).toBe(202)
    expect(run.mock.calls[0][0]).toMatchObject({ provider: 'codex', model: 'gpt-5.4', graph })
    expect(run.mock.calls[0][0].runtimeProviderOverride).toBeUndefined()
  })

  it('[spec:milestone-launch-chain/strict-selection-respects-loop-engine-ownership] rejects a milestone engine that conflicts with a loop-owned engine before spawning', async () => {
    const graph = coreFactoryGraph('implement', true)
    graph.config.agents!.agents.developer = { provider: 'codex', model: 'gpt-6.1-sol' }
    createLoop(desktopDb, { id: 'fixed-engine', name: 'Fixed engine', graph })
    publishLoop(desktopDb, 'fixed-engine')
    const run = vi.fn()
    const app = appWith(db, { desktopDb, providers: ['claude', 'codex'], loopRunManager: { run, cancel: vi.fn() }, getTicketSpec: () => ({ title: 'T', description: 'D' }) })
    const res = await request(app).post('/rails/0/launch').send({ loopId: 'fixed-engine', aiEngine: 'claude', model: 'sonnet', reasoning_effort: 'high', requireEngineSelection: true })
    expect(res.status).toBe(409)
    expect(res.body.error).toBe('loop_engine_conflict')
    expect(run).not.toHaveBeenCalled()
  })

  it('[spec:milestone-launch-chain/strict-selection-respects-loop-engine-ownership] executes a strict milestone choice through the ordinary loop launch path', async () => {
    const loopId = publishedLoop()
    const run = vi.fn().mockResolvedValue({ runId: 'r', outcome: 'success', iterations: 1, totalCostUsd: 0 })
    const app = appWith(db, { desktopDb, providers: ['claude', 'codex'], loopRunManager: { run, cancel: vi.fn() }, getTicketSpec: () => ({ title: 'T', description: 'D' }) })
    const res = await request(app).post('/rails/0/launch').send({ mode: 'loop', loopId, aiEngine: 'codex', model: 'gpt-6.1-sol', reasoning_effort: 'high', requireEngineSelection: true })
    expect(res.status, JSON.stringify(res.body)).toBe(202)
    expect(run.mock.calls[0][0]).toMatchObject({ provider: 'codex', model: 'gpt-6.1-sol', effort: 'high', runtimeProviderOverride: { provider: 'codex', model: 'gpt-6.1-sol', effort: 'high' } })
  })

  it('[spec:milestone-launch-chain/frozen-milestone-execution-choice] keeps explicit provider-default effort when global effort changes between rails', async () => {
    const loopId = publishedLoop()
    const run = vi.fn().mockResolvedValue({ runId: 'r', outcome: 'success', iterations: 1, totalCostUsd: 0 })
    const app = appWith(db, { desktopDb, providers: ['claude', 'codex'], loopRunManager: { run, cancel: vi.fn() }, getTicketSpec: () => ({ title: 'T', description: 'D' }) })
    for (const pipelineEffort of ['high', 'low']) {
      applyAgentDefaultsPatch(desktopDb, { providers: { codex: { custom: true, pipelineModel: 'gpt-6.1-sol', pipelineEffort } } })
      const res = await request(app).post('/rails/0/launch').send({ mode: 'loop', loopId, aiEngine: 'codex', model: 'gpt-6.1-sol', reasoning_effort: null, requireEngineSelection: true })
      expect(res.status, JSON.stringify(res.body)).toBe(202)
      expect(run.mock.lastCall![0].effort).toBeUndefined()
      expect(run.mock.lastCall![0].runtimeProviderOverride).toEqual({ provider: 'codex', model: 'gpt-6.1-sol' })
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('records a Settings default effort as a preference, never as the launch choice', async () => {
    const loopId = publishedLoop()
    const run = vi.fn().mockResolvedValue({ runId: 'r', outcome: 'success', iterations: 1, totalCostUsd: 0 })
    const app = appWith(db, { desktopDb, providers: ['claude', 'codex'], loopRunManager: { run, cancel: vi.fn() }, getTicketSpec: () => ({ title: 'T', description: 'D' }) })
    applyAgentDefaultsPatch(desktopDb, { providers: { codex: { custom: true, pipelineModel: 'gpt-6.1-sol', pipelineEffort: 'high' } } })
    const res = await request(app).post('/rails/0/launch').send({ mode: 'loop', loopId, aiEngine: 'codex', model: 'gpt-6.1-sol' })
    expect(res.status, JSON.stringify(res.body)).toBe(202)
    const launched = run.mock.lastCall![0]
    // The run asks for the default; the override stays the person's own choice (engine and model).
    expect(launched.effort).toBe('high')
    expect(launched.runtimeProviderOverride).toEqual({ provider: 'codex', model: 'gpt-6.1-sol' })
    expect(launched.launchConfig.effortResolution).toEqual({ requested: 'high', source: 'settings-default', onUnconfirmed: 'provider-default' })
    // A Relaunch replays launchConfig as its request: the default must not come back as an explicit, must-confirm choice.
    expect(launched.launchConfig).not.toHaveProperty('reasoning_effort', 'high')
    expect(JSON.parse(JSON.stringify(launched.launchConfig))).not.toHaveProperty('reasoning_effort')
    expect(launched.launchConfig.runtimeProviderOverride).toEqual({ provider: 'codex', model: 'gpt-6.1-sol' })
  })

  it('records an explicit launch effort as a choice the provider must confirm', async () => {
    const loopId = publishedLoop()
    const run = vi.fn().mockResolvedValue({ runId: 'r', outcome: 'success', iterations: 1, totalCostUsd: 0 })
    const app = appWith(db, { desktopDb, providers: ['claude', 'codex'], loopRunManager: { run, cancel: vi.fn() }, getTicketSpec: () => ({ title: 'T', description: 'D' }) })
    applyAgentDefaultsPatch(desktopDb, { providers: { codex: { custom: true, pipelineModel: 'gpt-6.1-sol', pipelineEffort: 'high' } } })
    const res = await request(app).post('/rails/0/launch').send({ mode: 'loop', loopId, aiEngine: 'codex', model: 'gpt-6.1-sol', reasoning_effort: 'low' })
    expect(res.status, JSON.stringify(res.body)).toBe(202)
    const launched = run.mock.lastCall![0]
    expect(launched.effort).toBe('low')
    expect(launched.runtimeProviderOverride).toEqual({ provider: 'codex', model: 'gpt-6.1-sol', effort: 'low' })
    expect(launched.launchConfig).toMatchObject({ reasoning_effort: 'low', effortResolution: { requested: 'low', source: 'launch', onUnconfirmed: 'refuse' } })
  })

  it('never writes a Settings default into the fallback Decider engine of a roles launch as a bare level', async () => {
    const graph = publishableGraph()
    graph.nodes.push({ id: 'd', type: 'decider', position: { x: 0, y: 3 }, data: { goal: 'tests pass' } })
    graph.edges = [{ id: 'e1', source: 's', target: 'ai' }, { id: 'e2', source: 'ai', target: 'd' }, { id: 'e3', source: 'd', target: 'ai' }, { id: 'e4', source: 'd', target: 'e' }]
    const loopId = createLoop(desktopDb, { id: 'loop-decider', name: 'Until green', graph }).id
    publishLoop(desktopDb, loopId)
    const run = vi.fn().mockResolvedValue({ runId: 'r', outcome: 'success', iterations: 1, totalCostUsd: 0 })
    const app = appWith(db, { desktopDb, providers: ['claude', 'codex'], loopRunManager: { run, cancel: vi.fn() }, getTicketSpec: () => ({ title: 'T', description: 'D' }) })
    applyAgentDefaultsPatch(desktopDb, { providers: { claude: { custom: true, pipelineModel: 'sonnet', pipelineEffort: 'high' } } })
    const res = await request(app).post('/rails/0/launch').send({ mode: 'loop', loopId, aiEngine: 'roles' })
    expect(res.status, JSON.stringify(res.body)).toBe(202)
    const launched = run.mock.lastCall![0]
    expect(launched.launchConfig.effortResolution).toMatchObject({ requested: 'high', source: 'settings-default' })
    // The project stores no Decider engine: the fallback is the launch engine, marked to follow the launch's
    // effort decision. An unmarked 'high' here would be a must-confirm effort on the Decider's binding.
    expect(launched.deciderEngine).toEqual({ provider: launched.provider, model: launched.model, takesLaunchEffort: true })
    // An explicit launch effort is the fallback engine's own level, as before.
    const explicit = await request(app).post('/rails/0/launch').send({ mode: 'loop', loopId, aiEngine: 'roles', reasoning_effort: 'low' })
    expect(explicit.status, JSON.stringify(explicit.body)).toBe(202)
    expect(run.mock.lastCall![0].deciderEngine).toEqual({ provider: launched.provider, model: launched.model, effort: 'low' })
  })

  it('records no effort resolution when neither the launch nor Settings names one', async () => {
    const loopId = publishedLoop()
    const run = vi.fn().mockResolvedValue({ runId: 'r', outcome: 'success', iterations: 1, totalCostUsd: 0 })
    const app = appWith(db, { desktopDb, providers: ['claude', 'codex'], loopRunManager: { run, cancel: vi.fn() }, getTicketSpec: () => ({ title: 'T', description: 'D' }) })
    const res = await request(app).post('/rails/0/launch').send({ mode: 'loop', loopId, aiEngine: 'codex', model: 'gpt-6.1-sol' })
    expect(res.status, JSON.stringify(res.body)).toBe(202)
    expect(run.mock.lastCall![0].effort).toBeUndefined()
    expect(run.mock.lastCall![0].launchConfig).not.toHaveProperty('effortResolution')
  })

  it('falls back to the QueueManager mode when Loops are disabled', async () => {
    process.env.SPECRAILS_LOOPS_SECTION = 'false'
    setRailTickets(db, 0, [1, 2], 'loop')
    const enqueue = vi.fn().mockReturnValue({ id: 'job-x', queuePosition: 0 })
    const run = vi.fn()
    const app = appWith(db, { desktopDb, providers: ['claude'], queueManager: { enqueue }, loopRunManager: { run, cancel: vi.fn() } })
    const res = await request(app).post('/rails/0/launch').send({ loopId: 'factory:implement' })
    expect(res.status).toBe(202)
    expect(enqueue).toHaveBeenCalledTimes(1) // legacy QueueManager path
    expect(run).not.toHaveBeenCalled()
    delete process.env.SPECRAILS_LOOPS_SECTION
  })

  it('an all-scope custom loop launches ONE run over all the rail tickets', async () => {
    setRailTickets(db, 0, [3, 4], 'loop')
    const loop = createLoop(desktopDb, { id: 'all-loop', name: 'All', graph: graphWithPrompt('{{cmd:implement}}') })
    publishLoop(desktopDb, loop.id)
    const run = vi.fn().mockResolvedValue({ runId: 'r', outcome: 'success', iterations: 1, totalCostUsd: 0 })
    const app = appWith(db, {
      desktopDb,
      providers: ['claude'],
      loopRunManager: { run, cancel: vi.fn() },
      getTicketSpec: (id: number) => ({ id, title: 'T', description: 'D' }),
    })
    const res = await request(app).post('/rails/0/launch').send({ mode: 'loop', loopId: 'all-loop' })
    expect(res.status).toBe(202)
    expect(res.body.loopRunIds).toHaveLength(1)
    expect(run).toHaveBeenCalledTimes(1)
    expect((run.mock.calls[0][0] as { spec: { ticketIds: number[] } }).spec.ticketIds).toEqual([3, 4])
  })

  it.each([true, false])('gates a {{cmd:freestyle}} loop on the rail provider capability (codex freestyle=%s)', async (capable) => {
    const { getAdapter } = await import('../../../providers/registry')
    const capabilities = getAdapter('codex').capabilities
    capabilities.freestyle = capable
    try {
      setRailTickets(db, 0, [5], 'loop')
      const loop = createLoop(desktopDb, { id: 'freestyle-loop', name: 'U', graph: graphWithPrompt('{{cmd:freestyle}}') })
      publishLoop(desktopDb, loop.id)
      const run = vi.fn().mockResolvedValue({ status: 'completed' })
      const app = appWith(db, {
        desktopDb,
        providers: ['claude', 'codex'],
        loopRunManager: { run, cancel: vi.fn() },
        getTicketSpec: () => ({ title: 'T', description: 'D' }),
      })
      const res = await request(app).post('/rails/0/launch').send({ mode: 'loop', loopId: 'freestyle-loop', aiEngine: 'codex' })
      expect(res.status).toBe(capable ? 202 : 400)
      if (capable) expect(run).toHaveBeenCalledWith(expect.objectContaining({ provider: 'codex' }))
      else expect(run).not.toHaveBeenCalled()
    } finally { capabilities.freestyle = true }
  })

  it('rejects an invalid model for a custom loop launch with 400 and the provider allow-list', async () => {
    const loopId = publishedLoop()
    const run = vi.fn()
    const app = appWith(db, { desktopDb, loopRunManager: { run, cancel: vi.fn() } })
    const res = await request(app)
      .post('/rails/0/launch')
      .send({ mode: 'loop', loopId, model: 'not-a-real-model' })
    expect(res.status).toBe(400)
    expect(res.body.allowed).toBeDefined()
    expect(run).not.toHaveBeenCalled()
  })

  it('stop cancels an active loop run and broadcasts loop.run_stopped', async () => {
    const railLoopRuns = new Map([['rid-1', { railIndex: 0, ticketIds: [7] }]])
    const cancel = vi.fn()
    const broadcast = vi.fn()
    const app = appWith(db, { railLoopRuns, loopRunManager: { run: vi.fn(), cancel }, broadcast })
    const res = await request(app).post('/rails/0/stop').send({})
    expect(res.status).toBe(200)
    expect(cancel).toHaveBeenCalledWith('rid-1')
    expect(broadcast.mock.calls.some(([m]) => (m as { type: string }).type === 'loop.run_stopped')).toBe(true)
  })
})

describe('rails-router source-bound Relaunch', () => {
  let db: DbInstance, desktopDb: DbInstance, projectPath: string
  const savedLoops = process.env.SPECRAILS_LOOPS_SECTION
  const savedPr = process.env.SPECRAILS_RAIL_DELIVER_PR

  beforeEach(() => {
    db = initDb(':memory:'); desktopDb = initDesktopDb(':memory:')
    projectPath = fs.mkdtempSync(path.join(os.tmpdir(), 'rail-relaunch-'))
    delete process.env.SPECRAILS_LOOPS_SECTION; delete process.env.SPECRAILS_RAIL_DELIVER_PR
    mockRepoStatus.mockResolvedValue('ok')
    mockLaunchIsolated.mockResolvedValue(['new-run'])
    vi.spyOn(defaultGitRunner, 'run').mockResolvedValue({ code: 0, stdout: 'a'.repeat(40), stderr: '' })
  })
  afterEach(() => {
    openProjectProcessAdmission('p1'); vi.restoreAllMocks()
    db.close(); desktopDb.close(); fs.rmSync(projectPath, { recursive: true, force: true })
    if (savedLoops === undefined) delete process.env.SPECRAILS_LOOPS_SECTION; else process.env.SPECRAILS_LOOPS_SECTION = savedLoops
    if (savedPr === undefined) delete process.env.SPECRAILS_RAIL_DELIVER_PR; else process.env.SPECRAILS_RAIL_DELIVER_PR = savedPr
  })
  const relaunchApp = (options: Parameters<typeof appWith>[1] = {}) => appWith(db, {
    desktopDb, projectPath, providers: ['claude', 'codex'],
    loopRunManager: { run: vi.fn(() => new Promise<never>(() => {})), cancel: vi.fn() },
    getTicketSpec: id => ({ title: `Spec ${id}`, description: 'Fix the problem' }), ...options,
  })
  const failure = (options: Partial<CreatePrDeliveryInput> = {}) => {
    const row = createPrDelivery(db, { railIndex: 0, railKey: '0-quick', ticketIds: [4], baseBranch: 'main',
      loopId: 'factory:implement', loopName: 'Quick', originSurface: 'agent-chat', originConversationId: 'mission-1', ...options })
    transitionDecision(db, row.id, 'building', 'implementation_failed', { implementationOutcome: 'failed', deliveryOutcome: 'blocked', statusCode: 'implementation_failed' })
    return row
  }

  const multiRepositoryFailure = (workspaceSelection?: Record<string, string[]>) => {
    const repositories: ProjectRepository[] = ['backend', 'frontend'].map((id, index) => {
      const repositoryPath = path.join(projectPath, id)
      fs.mkdirSync(repositoryPath)
      return { id, projectId: 'p1', name: id, path: repositoryPath, isPrimary: index === 0,
        kind: 'git', integrationBranch: 'main', addedAt: '2026-10-05T00:00:00Z' }
    })
    const row = failure(workspaceSelection === undefined ? {} : {
      launchConfig: { mode: 'loop', loopId: 'factory:implement', workspaceSelection },
    })
    transitionDecision(db, row.id, 'implementation_failed', 'implementation_failed', {
      executionManifest: { version: 1, groupId: row.id, projectId: 'p1', primaryRepositoryId: 'backend',
        artifactRepositoryId: 'backend', selectedRepositoryIds: repositories.map(repository => repository.id),
        repositories: repositories.map(repository => ({ repositoryId: repository.id, name: repository.name,
          sourcePath: repository.path, gitCommonDir: path.join(repository.path, '.git'), baseBranch: 'main',
          baseSha: 'a'.repeat(40), worktreePath: path.join(projectPath, 'old-worktrees', repository.id),
          branch: 'fix/old', worktreeId: repository.id,
        })),
      },
    })
    const app = relaunchApp({ repositories, getTicketSpec: id => ({ title: `Spec ${id}`, description: 'Fix both repositories',
      repositoryIds: repositories.map(repository => repository.id) }) })
    return { row, app }
  }

  it('relaunches a failed multi-repository delivery using registered workspace defaults', async () => {
    const { row, app } = multiRepositoryFailure()
    const response = await request(app).post('/rails/0/relaunch').send({ sourceId: row.id })
    expect(response.status, JSON.stringify(response.body)).toBe(202)
    expect(mockLaunchIsolated).toHaveBeenCalledOnce()
    expect(mockLaunchIsolated).toHaveBeenCalledWith(expect.objectContaining({ repositoryIds: ['backend', 'frontend'],
      workspaceSelection: undefined, ticketIds: [4], retryOfDelivery: { deliveryId: row.id, decision: 'implementation_failed' },
    }))
    expect(getRail(db, 0).ticketIds).toEqual([4])
  })

  it.each([
    { selection: { backend: [] }, error: 'Select at least one code workspace per repository' },
    { selection: { backend: ['../unregistered'] }, error: 'Select only registered code workspace paths' },
  ])('rejects invalid saved workspace selection $selection without restoring or launching specs', async ({ selection, error }) => {
    const { row, app } = multiRepositoryFailure(selection)
    const response = await request(app).post('/rails/0/relaunch').send({ sourceId: row.id })
    expect(response.status, JSON.stringify(response.body)).toBe(400)
    expect(response.body.error).toBe(error)
    expect(getRail(db, 0).ticketIds).toEqual([])
    expect(getPrDelivery(db, row.id)?.decision).toBe('implementation_failed')
    expect(mockLaunchIsolated).not.toHaveBeenCalled()
  })

  it('restores released specs and the recorded workflow, replacing an undelivered failed generation', async () => {
    const row = failure()
    expect(getRail(db, 0).ticketIds).toEqual([])
    const response = await request(relaunchApp()).post('/rails/0/relaunch').send({ sourceId: row.id })
    expect(response.status, JSON.stringify(response.body)).toBe(202)
    expect(mockLaunchIsolated).toHaveBeenCalledWith(expect.objectContaining({ ticketIds: [4], loopId: 'factory:implement',
      baseBranch: 'main', originConversationId: 'mission-1', retryOfDelivery: { deliveryId: row.id, decision: 'implementation_failed' } }))
    expect(getRail(db, 0).ticketIds).toEqual([4])
  })

  it('retries a preparation failure atomically without discarding its source before allocation', async () => {
    const row = failure()
    transitionDecision(db, row.id, 'implementation_failed', 'pr_failed', { statusCode: 'delivery_failed' })
    const response = await request(relaunchApp()).post('/rails/0/relaunch').send({ sourceId: row.id })
    expect(response.status, JSON.stringify(response.body)).toBe(202)
    expect(getPrDelivery(db, row.id)?.decision).toBe('pr_failed') // mocked launch did not supersede
    expect(mockLaunchIsolated).toHaveBeenCalledWith(expect.objectContaining({ retryOfDelivery: { deliveryId: row.id, decision: 'pr_failed' } }))
  })

  it('keeps trailing-slash and case-insensitive routes bound to the original source', async () => {
    const row = failure()
    const response = await request(relaunchApp()).post('/rails/0/RELAUNCH/').send({ sourceId: row.id })
    expect(response.status, JSON.stringify(response.body)).toBe(202)
    expect(mockLaunchIsolated).toHaveBeenCalledWith(expect.objectContaining({ loopId: 'factory:implement', ticketIds: [4] }))
  })

  it('does not treat an unchanged sibling as delivered work that blocks retrying a failed batch', async () => {
    const row = failure({ ticketIds: [4, 5] })
    transitionDecision(db, row.id, 'implementation_failed', 'implementation_failed', { branches: [
      { ticketId: 4, branch: 'fix/no-change', succeeded: true, finalSha: 'a'.repeat(40), changed: false, implementationOutcome: 'succeeded', deliveryOutcome: 'no_changes' },
      { ticketId: 5, branch: 'fix/failed', succeeded: false, implementationOutcome: 'failed', deliveryOutcome: 'blocked' },
    ] })
    const response = await request(relaunchApp()).post('/rails/0/relaunch').send({ sourceId: row.id })
    expect(response.status, JSON.stringify(response.body)).toBe(202)
    expect(mockLaunchIsolated).toHaveBeenCalledWith(expect.objectContaining({ ticketIds: [4, 5], retryOfDelivery: { deliveryId: row.id, decision: 'implementation_failed' } }))
  })

  it('preserves saved custom workflow, engine, model, effort, explicit profile opt-out and target options', async () => {
    const custom = createLoop(desktopDb, { id: 'custom-relaunch', name: 'My workflow', graph: {
      nodes: [{ id: 's', type: 'start', position: { x: 0, y: 0 } }, { id: 'ai', type: 'ai-step', position: { x: 0, y: 1 }, data: { prompt: 'Fix {{spec.title}}' } }, { id: 'e', type: 'end', position: { x: 0, y: 2 } }],
      edges: [{ id: 'a', source: 's', target: 'ai' }, { id: 'b', source: 'ai', target: 'e' }], config: { maxIterations: 2, timeoutMinutes: 5 },
    } })
    publishLoop(desktopDb, custom.id)
    const row = failure({ loopId: custom.id, launchConfig: { mode: 'loop', loopId: custom.id, aiEngine: 'codex', model: 'gpt-6.1-sol', reasoning_effort: 'high', profileName: null, baseBranch: 'main', targetPrNumber: 51 } })
    setRailTickets(db, 0, [4], 'implement', 'unrelated-profile', 'claude')
    const response = await request(relaunchApp()).post('/rails/0/relaunch').send({ sourceId: row.id, loopId: 'factory:implement', aiEngine: 'claude' })
    expect(response.status, JSON.stringify(response.body)).toBe(202)
    expect(mockLaunchIsolated).toHaveBeenCalledWith(expect.objectContaining({ loopId: custom.id, provider: 'codex', model: 'gpt-6.1-sol', effort: 'high', profileName: null, explicitPrTarget: { prNumber: 51 } }))
    expect(mockLaunchIsolated.mock.calls[0][0].launchConfig).toMatchObject({ targetPrNumber: 51 })
  })

  it('rejects a reused rail without overwriting or launching its current specs', async () => {
    const row = failure()
    setRailTickets(db, 0, [99], 'freestyle', 'keep', 'codex')
    const response = await request(relaunchApp()).post('/rails/0/relaunch').send({ sourceId: row.id })
    expect(response.status).toBe(409); expect(response.body.error).toBe('relaunch_rail_changed')
    expect(getRail(db, 0)).toMatchObject({ ticketIds: [99], mode: 'freestyle', profileName: 'keep', aiEngine: 'codex' })
    expect(mockLaunchIsolated).not.toHaveBeenCalled()
  })

  it('refuses slot edits that arrive during the asynchronous repository preflight', async () => {
    const row = failure()
    mockRepoStatus.mockImplementationOnce(async () => {
      setRailTickets(db, 0, [99], 'freestyle')
      return 'ok'
    })
    const response = await request(relaunchApp()).post('/rails/0/relaunch').send({ sourceId: row.id })
    expect(response.status).toBe(409); expect(response.body.error).toBe('relaunch_rail_changed')
    expect(getRail(db, 0).ticketIds).toEqual([99]); expect(mockLaunchIsolated).not.toHaveBeenCalled()
  })

  it('rejects repeating an already admitted source and creates only one replacement', async () => {
    const row = failure()
    mockLaunchIsolated.mockImplementationOnce(async (input) => {
      createPrDeliveryGeneration(db, { railIndex: 0, railKey: '0-quick', loopId: input.loopId,
        loopName: input.loopName, ticketIds: input.ticketIds, baseBranch: 'main', originSurface: 'agent-chat' },
      { id: row.id, decision: 'implementation_failed' })
      return ['new-run']
    })
    const app = relaunchApp()
    expect((await request(app).post('/rails/0/relaunch').send({ sourceId: row.id })).status).toBe(202)
    const response = await request(app).post('/rails/0/relaunch').send({ sourceId: row.id })
    expect(response.status).toBe(409); expect(response.body.error).toBe('relaunch_source_stale')
    expect(mockLaunchIsolated).toHaveBeenCalledTimes(1)
    expect(db.prepare('SELECT count(*) AS n FROM rail_pr_deliveries').get()).toEqual({ n: 2 })
  })

  it('rejects missing specs and unknown sources without restoring assignments', async () => {
    const row = failure()
    const response = await request(relaunchApp({ getTicketSpec: () => undefined })).post('/rails/0/relaunch').send({ sourceId: row.id })
    expect(response.body.error).toBe('relaunch_specs_unavailable')
    expect((await request(relaunchApp()).post('/rails/0/relaunch').send({ sourceId: 'unknown' })).body.error).toBe('relaunch_source_missing')
    expect(getRail(db, 0).ticketIds).toEqual([])
    expect(mockLaunchIsolated).not.toHaveBeenCalled()
  })

  it('refuses stale generations and delivered work without closing either', async () => {
    const old = failure()
    transitionDecision(db, old.id, 'implementation_failed', 'superseded')
    const current = failure()
    expect((await request(relaunchApp()).post('/rails/0/relaunch').send({ sourceId: old.id })).body.error).toBe('relaunch_source_stale')
    transitionDecision(db, current.id, 'implementation_failed', 'implementation_failed', { branch: 'fix/current', prUrl: 'https://github.com/o/r/pull/1', prNumber: 1, prState: 'pr-created', deliverySha: 'a'.repeat(40) })
    expect((await request(relaunchApp()).post('/rails/0/relaunch').send({ sourceId: current.id })).body.error).toBe('relaunch_requires_recovery')
    expect(getPrDelivery(db, current.id)?.decision).toBe('implementation_failed')
    expect(mockLaunchIsolated).not.toHaveBeenCalled()
  })

  it('reports fresh retry allocation errors honestly instead of calling them PR continuation errors', async () => {
    const row = failure()
    mockLaunchIsolated.mockRejectedValue(new Error('worktree allocation refused'))
    const response = await request(relaunchApp()).post('/rails/0/relaunch').send({ sourceId: row.id })
    expect(response.status).toBe(409)
    expect(response.body).toMatchObject({ error: 'isolation_failed', detail: 'worktree allocation refused' })
    expect(getPrDelivery(db, row.id)?.decision).toBe('implementation_failed')
  })

  it('refuses a shared-cwd fallback for an originally isolated attempt', async () => {
    const row = failure()
    mockRepoStatus.mockResolvedValue('no-git')
    const run = vi.fn()
    const response = await request(relaunchApp({ loopRunManager: { run, cancel: vi.fn() } })).post('/rails/0/relaunch').send({ sourceId: row.id })
    expect(response.status).toBe(400)
    expect(response.body.error).toBe('base_branch_requires_isolation')
    expect(run).not.toHaveBeenCalled(); expect(mockLaunchIsolated).not.toHaveBeenCalled()
    expect(getRail(db, 0).ticketIds).toEqual([])
  })

  it('relaunches a historical shared run from its recorded workflow and specs after release', async () => {
    createLoopRun(db, { id: 'old-run', projectId: 'p1', railIndex: 0, loopId: 'factory:implement', loopName: 'Implement', ticketIds: [4], ticketId: 4, provider: 'claude', model: 'sonnet', iterationLimit: 1, startedAt: '2026-10-03T08:00:00Z' })
    db.prepare("UPDATE loop_runs SET status='completed',final_outcome='failed' WHERE id=?").run('old-run')
    const response = await request(relaunchApp()).post('/rails/0/relaunch').send({ sourceId: 'run:old-run', originConversationId: 'mission-1', originSurface: 'agent-chat' })
    expect(response.status, JSON.stringify(response.body)).toBe(202)
    expect(mockLaunchIsolated).toHaveBeenCalledWith(expect.objectContaining({ ticketIds: [4], loopId: 'factory:implement', provider: 'claude' }))
  })

  it.each(['factory:freestyle', 'factory:sdd-quick-openspec'])('refuses to relaunch a historical run recorded on the retired built-in %s, launching nothing', async (loopId) => {
    createLoopRun(db, { id: 'old-run', projectId: 'p1', railIndex: 0, loopId, loopName: 'Retired', ticketIds: [4], ticketId: 4, provider: 'claude', model: 'sonnet', iterationLimit: 1, startedAt: '2026-10-03T08:00:00Z' })
    db.prepare("UPDATE loop_runs SET status='completed',final_outcome='failed' WHERE id=?").run('old-run')
    const response = await request(relaunchApp()).post('/rails/0/relaunch').send({ sourceId: 'run:old-run' })
    expect(response.status).toBe(400)
    expect(response.body).toMatchObject({ error: 'builtin_loop_retired', loopId, replacement: 'factory:implement' })
    expect(mockLaunchIsolated).not.toHaveBeenCalled()
  })

  it('blocks unavailable recorded workflows and disabled loops instead of choosing Implement', async () => {
    const row = failure({ loopId: null })
    expect((await request(relaunchApp()).post('/rails/0/relaunch').send({ sourceId: row.id })).body.error).toBe('relaunch_config_unavailable')
    process.env.SPECRAILS_LOOPS_SECTION = 'false'
    const enqueue = vi.fn()
    const response = await request(relaunchApp({ queueManager: { enqueue } })).post('/rails/0/relaunch').send({ sourceId: row.id })
    expect(response.status).toBe(409); expect(response.body.error).toBe('relaunch_workflow_unavailable')
    expect(enqueue).not.toHaveBeenCalled(); expect(mockLaunchIsolated).not.toHaveBeenCalled()
  })
})

describe('rails-router GET / — activeLoopRuns enrichment (mirror labelling)', () => {
  let db: DbInstance
  beforeEach(() => { db = initDb(':memory:') })

  it('enriches each active loop run with loop identity + resolved provider/model + iteration', async () => {
    createLoopRun(db, {
      id: 'run-1', projectId: 'p1', loopId: 'factory:implement', loopName: 'Implement',
      railIndex: 2, ticketId: 7, provider: 'codex', model: 'gpt-5.5', iterationLimit: 12,
      startedAt: new Date(1000).toISOString(),
    })
    const railLoopRuns = new Map([['run-1', { railIndex: 2, ticketIds: [7] }]])
    const app = appWith(db, { railLoopRuns })
    const res = await request(app).get('/rails')
    expect(res.status).toBe(200)
    expect(res.body.activeLoopRuns['2']).toMatchObject({
      loopRunId: 'run-1', loopId: 'factory:implement', loopName: 'Implement',
      provider: 'codex', model: 'gpt-5.5', iteration: 0,
    })
  })

  it('falls back to a bare loopRunId when the loop_runs row is missing', async () => {
    const railLoopRuns = new Map([['ghost', { railIndex: 0, ticketIds: [] }]])
    const res = await request(appWith(db, { railLoopRuns })).get('/rails')
    expect(res.body.activeLoopRuns['0']).toEqual({ loopRunId: 'ghost', steps: 0, lines: 0 })
  })

  it('surfaces a DB running run NOT tracked in-memory (survives a server restart)', async () => {
    createLoopRun(db, {
      id: 'run-db', projectId: 'p1', loopId: 'loop-x', loopName: 'X',
      railIndex: 1, ticketId: 5, provider: 'claude', model: 'sonnet', iterationLimit: 10,
      startedAt: new Date(2000).toISOString(),
    })
    // railLoopRuns EMPTY (as right after a server restart) — the run must still
    // appear, sourced from the DB (status='running').
    const res = await request(appWith(db, { railLoopRuns: new Map() })).get('/rails')
    expect(res.body.activeLoopRuns['1']).toMatchObject({ loopRunId: 'run-db', loopId: 'loop-x', steps: 0, lines: 0 })
    expect(res.body.activeLoopRuns['1'].startedAt).toBeTruthy()
  })

  it('says a run is held (a question) and how long it already was, so the rail card stops its clock (bench5)', async () => {
    createLoopRun(db, {
      id: 'run-q', projectId: 'p1', loopId: 'factory:implement', loopName: 'Implement',
      railIndex: 0, ticketId: 1, provider: 'claude', model: 'haiku', iterationLimit: 12,
      startedAt: new Date(3000).toISOString(),
    })
    db.prepare("UPDATE loop_runs SET status = 'paused', held_ms = 4547, runtime_status_json = ? WHERE id = 'run-q'")
      .run(JSON.stringify({ pendingInterrupts: [{ kind: 'question', nodePath: 'fixer' }] }))
    const res = await request(appWith(db, { railLoopRuns: new Map() })).get('/rails')
    expect(res.body.activeLoopRuns['0']).toMatchObject({ loopRunId: 'run-q', heldMs: 4547, hold: { kind: 'question' } })
  })

  it('leaves a working run without hold or held time', async () => {
    createLoopRun(db, {
      id: 'run-w', projectId: 'p1', loopId: 'factory:implement', loopName: 'Implement',
      railIndex: 0, ticketId: 1, provider: 'claude', model: 'haiku', iterationLimit: 12,
      startedAt: new Date(3000).toISOString(),
    })
    const res = await request(appWith(db, { railLoopRuns: new Map() })).get('/rails')
    expect(res.body.activeLoopRuns['0']).not.toHaveProperty('hold')
    expect(res.body.activeLoopRuns['0']).not.toHaveProperty('heldMs')
  })
})

describe('rails-router POST /:railIndex/launch — ask-first PR delivery (safe-pr-review-flow)', () => {
  let db: DbInstance
  let desktopDb: DbInstance
  const ORIG_PR = process.env.SPECRAILS_RAIL_DELIVER_PR

  beforeEach(() => {
    db = initDb(':memory:')
    desktopDb = initDesktopDb(':memory:')
    setRailTickets(db, 0, [1, 2], 'loop')
    delete process.env.SPECRAILS_RAIL_DELIVER_PR // default-on
  })
  afterEach(() => {
    openProjectProcessAdmission('p1')
    db.close(); desktopDb.close()
    if (ORIG_PR === undefined) delete process.env.SPECRAILS_RAIL_DELIVER_PR
    else process.env.SPECRAILS_RAIL_DELIVER_PR = ORIG_PR
  })

  const mkDelivery = (extra: Partial<CreatePrDeliveryInput> = {}) =>
    createPrDelivery(db, {
      railIndex: 0, loopId: 'factory:implement', railKey: '0-factory:implement',
      ticketIds: [1, 2], baseBranch: 'main', loopName: 'Implement',
      originSurface: 'dashboard', ...extra,
    })

  const launchApp = (opts: Parameters<typeof appWith>[1] = {}) =>
    appWith(db, {
      desktopDb,
      loopRunManager: { run: vi.fn().mockResolvedValue({ runId: 'r', outcome: 'success', iterations: 1, totalCostUsd: 0 }), cancel: vi.fn() },
      getTicketSpec: () => ({ title: 'T', description: 'D' }),
      ...opts,
    })

  it('rejects launch admission while startup recovery still owns the project', async () => {
    beginProjectProcessQuiescence('p1')

    const res = await request(launchApp()).post('/rails/0/launch').send({ loopId: 'factory:implement' })

    expect(res.status).toBe(409)
    expect(res.body).toEqual({ error: 'project_recovery_in_progress' })
    expect(mockLaunchIsolated).not.toHaveBeenCalled()
    expect(mockRepoStatus).not.toHaveBeenCalled()
  })

  it('409 pr_decision_pending when the slot has an unresolved delivery (before any git probe)', async () => {
    const row = mkDelivery()
    const res = await request(launchApp()).post('/rails/0/launch').send({ loopId: 'factory:implement' })
    expect(res.status).toBe(409)
    expect(res.body).toMatchObject({ error: 'pr_decision_pending', prDeliveryId: row.id, railIndex: 0,
      detail: expect.stringMatching(/^Rail 1 has a delivery waiting for your review/),
      action: 'Review that delivery first (create its PR, approve or discard it), or launch these specs on another rail.' })
    expect(mockLaunchIsolated).not.toHaveBeenCalled()
    expect(mockRepoStatus).not.toHaveBeenCalled() // the guard sits before the probe
  })

  it('allows relaunch when the active delivery is a published PR covering the rail tickets', async () => {
    const row = mkDelivery()
    transitionDecision(db, row.id, 'building', 'on_review', {
      branches: [
        { ticketId: 1, branch: 'feat/open-pr', succeeded: true },
        { ticketId: 2, branch: 'feat/open-pr', succeeded: true },
      ],
      worktreeIds: [],
    })
    transitionDecision(db, row.id, 'on_review', 'pr_draft', {
      branch: 'feat/open-pr',
      prUrl: 'https://github.com/o/r/pull/521',
      prNumber: 521,
      prState: 'pr-created',
      deliverySha: 'a'.repeat(40),
    })
    transitionDecision(db, row.id, 'pr_draft', 'pr_ready')
    mockRepoStatus.mockResolvedValue('ok')
    mockLaunchIsolated.mockResolvedValue(['run-cont'])

    const res = await request(launchApp()).post('/rails/0/launch').send({ loopId: 'factory:implement' })

    expect(res.status).toBe(202)
    expect(res.body).toMatchObject({ loopRunIds: ['run-cont'], isolated: true })
    expect(mockLaunchIsolated).toHaveBeenCalledTimes(1)
    expect(mockLaunchIsolated).toHaveBeenCalledWith(expect.objectContaining({
      requiredPrContinuation: expect.objectContaining({
        deliveryId: row.id,
        decision: 'pr_ready',
        branch: 'feat/open-pr',
        prUrl: 'https://github.com/o/r/pull/521',
        prNumber: 521,
      }),
    }))
  })

  it('still blocks an active PR delivery that does not cover every ticket on the rail', async () => {
    const row = mkDelivery({ ticketIds: [1] })
    transitionDecision(db, row.id, 'building', 'on_review', {
      branches: [{ ticketId: 1, branch: 'feat/partial-pr', succeeded: true }],
      worktreeIds: [],
    })
    transitionDecision(db, row.id, 'on_review', 'pr_draft', {
      branch: 'feat/partial-pr',
      prUrl: 'https://github.com/o/r/pull/522',
      prNumber: 522,
      prState: 'pr-created',
    })
    transitionDecision(db, row.id, 'pr_draft', 'pr_ready')

    const res = await request(launchApp()).post('/rails/0/launch').send({ loopId: 'factory:implement' })

    expect(res.status).toBe(409)
    expect(res.body).toMatchObject({ error: 'pr_decision_pending', prDeliveryId: row.id })
    expect(mockLaunchIsolated).not.toHaveBeenCalled()
    expect(mockRepoStatus).not.toHaveBeenCalled()
  })

  it('does not orphan omitted tickets by continuing only a subset of an active PR delivery', async () => {
    const row = mkDelivery({ ticketIds: [1, 2] })
    transitionDecision(db, row.id, 'building', 'on_review', {
      branches: [
        { ticketId: 1, branch: 'feat/shared-pr', succeeded: true },
        { ticketId: 2, branch: 'feat/shared-pr', succeeded: true },
      ],
      worktreeIds: [],
    })
    transitionDecision(db, row.id, 'on_review', 'pr_draft', {
      branch: 'feat/shared-pr', prUrl: 'https://github.com/o/r/pull/523',
      prNumber: 523, prState: 'pr-created',
    })
    setRailTickets(db, 0, [1], 'loop')

    const res = await request(launchApp()).post('/rails/0/launch').send({ loopId: 'factory:implement' })

    expect(res.status).toBe(409)
    expect(res.body).toMatchObject({ error: 'pr_decision_pending', prDeliveryId: row.id })
    expect(mockLaunchIsolated).not.toHaveBeenCalled()
    expect(mockRepoStatus).not.toHaveBeenCalled()
  })

  it('a TERMINAL delivery on the slot does not block relaunch', async () => {
    const row = mkDelivery()
    transitionDecision(db, row.id, 'building', 'discarded')
    mockRepoStatus.mockResolvedValue('ok')
    mockLaunchIsolated.mockResolvedValue(['run-1'])
    const res = await request(launchApp()).post('/rails/0/launch').send({ loopId: 'factory:implement' })
    expect(res.status).toBe(202)
    expect(res.body).toMatchObject({ loopRunIds: ['run-1'], isolated: true })
  })

  it('threads originSurface/originConversationId into launchIsolatedRail', async () => {
    mockRepoStatus.mockResolvedValue('ok')
    mockLaunchIsolated.mockResolvedValue(['run-1'])
    const res = await request(launchApp()).post('/rails/0/launch')
      .send({ loopId: 'factory:implement', originSurface: 'agent-chat', originConversationId: 'conv-42' })
    expect(res.status).toBe(202)
    expect(mockLaunchIsolated).toHaveBeenCalledWith(expect.objectContaining({
      railIndex: 0, scope: 'all',
      originSurface: 'agent-chat', originConversationId: 'conv-42',
    }))
  })

  it('defaults origin to dashboard / null when the body omits the fields', async () => {
    mockRepoStatus.mockResolvedValue('ok')
    mockLaunchIsolated.mockResolvedValue(['run-1'])
    await request(launchApp()).post('/rails/0/launch').send({ loopId: 'factory:implement' })
    expect(mockLaunchIsolated).toHaveBeenCalledWith(expect.objectContaining({
      originSurface: 'dashboard', originConversationId: null,
    }))
  })

  it('refuses to launch in the active repository after worktree allocation fails', async () => {
    mockRepoStatus.mockResolvedValue('ok')
    mockLaunchIsolated.mockRejectedValue(new Error('git worktree add failed for feat/x: boom'))
    const run = vi.fn()
    const res = await request(launchApp({ loopRunManager: { run } })).post('/rails/0/launch').send({ loopId: 'factory:implement' })
    expect(res.status).toBe(409)
    expect(res.body.error).toBe('isolation_failed')
    expect(res.body.detail).toContain('git worktree add failed')
    expect(res.body.isolated).toBeUndefined()
    expect(run).not.toHaveBeenCalled()
  })

  it('409 repository_has_no_commits (not the raw Git error) when a repository to isolate has no commits', async () => {
    mockRepoStatus.mockResolvedValue('ok')
    mockLaunchIsolated.mockRejectedValue(new RepositoryHasNoCommitsError('/repo'))
    const run = vi.fn()
    const res = await request(launchApp({ loopRunManager: { run } })).post('/rails/0/launch').send({ loopId: 'factory:implement' })
    expect(res.status).toBe(409)
    expect(res.body).toEqual({
      error: 'repository_has_no_commits',
      detail: 'This repository has no commits yet. Make an initial commit so Specrails can create an isolated worktree.',
    })
    expect(run).not.toHaveBeenCalled()
  })

  it('refuses shared-cwd fallback when an existing PR continuation cannot get a verified worktree', async () => {
    const existing = mkDelivery()
    transitionDecision(db, existing.id, 'building', 'on_review', {
      branches: [
        { ticketId: 1, branch: 'feat/open-pr', succeeded: true },
        { ticketId: 2, branch: 'feat/open-pr', succeeded: true },
      ],
      worktreeIds: [],
    })
    transitionDecision(db, existing.id, 'on_review', 'pr_draft', {
      branch: 'feat/open-pr',
      prUrl: 'https://github.com/o/r/pull/521',
      prNumber: 521,
      prState: 'pr-created',
      deliverySha: 'a'.repeat(40),
    })
    transitionDecision(db, existing.id, 'pr_draft', 'pr_ready')
    mockRepoStatus.mockResolvedValue('ok')
    mockLaunchIsolated.mockRejectedValue(new PrContinuationIsolationError(
      'cannot allocate a verified worktree for PR branch feat/open-pr: already checked out',
    ))
    const run = vi.fn()

    const res = await request(launchApp({
      loopRunManager: { run, cancel: vi.fn() },
    })).post('/rails/0/launch').send({ loopId: 'factory:implement' })

    expect(res.status).toBe(409)
    expect(res.body).toMatchObject({
      error: 'pr_continuation_isolation_required',
      detail: expect.stringContaining('already checked out'),
      action: expect.stringContaining('dedicated git worktree'),
    })
    expect(run).not.toHaveBeenCalled()
    expect(mockExecRun).not.toHaveBeenCalled()
    expect(getPrDelivery(db, existing.id)?.decision).toBe('pr_ready')
  })

  it('refuses an existing PR continuation before launch when the repo cannot isolate it', async () => {
    const existing = mkDelivery()
    transitionDecision(db, existing.id, 'building', 'on_review', {
      branches: [{ ticketId: 1, branch: 'feat/open-pr', succeeded: true }, { ticketId: 2, branch: 'feat/open-pr', succeeded: true }],
      worktreeIds: [],
    })
    transitionDecision(db, existing.id, 'on_review', 'pr_draft', {
      branch: 'feat/open-pr', prUrl: 'https://github.com/o/r/pull/521', prNumber: 521, prState: 'pr-created',
      deliverySha: 'a'.repeat(40),
    })
    transitionDecision(db, existing.id, 'pr_draft', 'pr_ready')
    mockRepoStatus.mockResolvedValue('no-commits')
    const run = vi.fn()

    const res = await request(launchApp({ loopRunManager: { run, cancel: vi.fn() } }))
      .post('/rails/0/launch').send({ loopId: 'factory:implement' })

    expect(res.status).toBe(409)
    expect(res.body).toMatchObject({
      error: 'pr_continuation_isolation_required',
      detail: expect.stringContaining('no-commits'),
    })
    expect(mockLaunchIsolated).not.toHaveBeenCalled()
    expect(run).not.toHaveBeenCalled()
  })

  it('does not bypass the continuation guard when the worktree kill-switch is off', async () => {
    const existing = mkDelivery()
    transitionDecision(db, existing.id, 'building', 'on_review', {
      branches: [{ ticketId: 1, branch: 'feat/open-pr', succeeded: true }, { ticketId: 2, branch: 'feat/open-pr', succeeded: true }],
      worktreeIds: [],
    })
    transitionDecision(db, existing.id, 'on_review', 'pr_draft', {
      branch: 'feat/open-pr', prUrl: 'https://github.com/o/r/pull/521', prNumber: 521, prState: 'pr-created',
      deliverySha: 'a'.repeat(40),
    })
    transitionDecision(db, existing.id, 'pr_draft', 'pr_ready')
    const saved = process.env.SPECRAILS_RAIL_WORKTREES
    process.env.SPECRAILS_RAIL_WORKTREES = '0'
    try {
      const run = vi.fn()
      const res = await request(launchApp({ loopRunManager: { run, cancel: vi.fn() } }))
        .post('/rails/0/launch').send({ loopId: 'factory:implement' })

      expect(res.status).toBe(409)
      expect(res.body).toMatchObject({
        error: 'pr_continuation_isolation_required',
        detail: expect.stringContaining('isolation is disabled'),
      })
      expect(mockRepoStatus).not.toHaveBeenCalled()
      expect(mockLaunchIsolated).not.toHaveBeenCalled()
      expect(run).not.toHaveBeenCalled()
    } finally {
      if (saved === undefined) delete process.env.SPECRAILS_RAIL_WORKTREES
      else process.env.SPECRAILS_RAIL_WORKTREES = saved
    }
  })

  it('400 on a malformed originConversationId (charset / length / type / empty)', async () => {
    for (const bad of ['not valid!', 'x'.repeat(65), 42, '']) {
      const res = await request(launchApp()).post('/rails/0/launch')
        .send({ loopId: 'factory:implement', originConversationId: bad })
      expect(res.status).toBe(400)
    }
    expect(mockLaunchIsolated).not.toHaveBeenCalled()
  })

  it('400 on an unknown originSurface', async () => {
    const res = await request(launchApp()).post('/rails/0/launch')
      .send({ loopId: 'factory:implement', originSurface: 'mobile' })
    expect(res.status).toBe(400)
    expect(mockLaunchIsolated).not.toHaveBeenCalled()
  })

  it('origin fields are accepted (and ignored) on the loops-off legacy QueueManager path', async () => {
    // Loops pinned off for this one test: with loops on, a bare mode derives its
    // factory loop and never reaches the QueueManager branch under test here.
    const savedLoops = process.env.SPECRAILS_LOOPS_SECTION
    process.env.SPECRAILS_LOOPS_SECTION = 'false'
    try {
      const enqueue = vi.fn().mockReturnValue({ id: 'job-1', queuePosition: 0 })
      const res = await request(appWith(db, { queueManager: { enqueue } }))
        .post('/rails/0/launch')
        .send({ mode: 'implement', originSurface: 'agent-chat', originConversationId: 'conv-1' })
      expect(res.status).toBe(202)
      expect(enqueue).toHaveBeenCalledTimes(1)
    } finally {
      if (savedLoops === undefined) delete process.env.SPECRAILS_LOOPS_SECTION
      else process.env.SPECRAILS_LOOPS_SECTION = savedLoops
    }
  })

  it('kill-switch off: a pending delivery does NOT block (legacy shared-cwd launch, no isolation)', async () => {
    process.env.SPECRAILS_RAIL_DELIVER_PR = 'off'
    mkDelivery()
    const run = vi.fn().mockResolvedValue({ runId: 'r', outcome: 'success', iterations: 1, totalCostUsd: 0 })
    const res = await request(launchApp({ loopRunManager: { run, cancel: vi.fn() } }))
      .post('/rails/0/launch').send({ loopId: 'factory:implement' })
    expect(res.status).toBe(202)
    expect(run).toHaveBeenCalledTimes(1) // scope=all isolation is off with the flag → shared cwd
    expect(mockLaunchIsolated).not.toHaveBeenCalled()
  })
})

describe('rails-router POST /:railIndex/launch — explicit target PR (deliver-rail-into-existing-pr)', () => {
  let db: DbInstance
  let desktopDb: DbInstance
  const ORIG_PR = process.env.SPECRAILS_RAIL_DELIVER_PR

  beforeEach(() => {
    db = initDb(':memory:')
    desktopDb = initDesktopDb(':memory:')
    setRailTickets(db, 0, [1, 2], 'loop')
    delete process.env.SPECRAILS_RAIL_DELIVER_PR // default-on
  })
  afterEach(() => {
    db.close(); desktopDb.close()
    if (ORIG_PR === undefined) delete process.env.SPECRAILS_RAIL_DELIVER_PR
    else process.env.SPECRAILS_RAIL_DELIVER_PR = ORIG_PR
  })

  const launchApp = (opts: Parameters<typeof appWith>[1] = {}) =>
    appWith(db, {
      desktopDb,
      loopRunManager: { run: vi.fn().mockResolvedValue({ runId: 'r', outcome: 'success', iterations: 1, totalCostUsd: 0 }), cancel: vi.fn() },
      getTicketSpec: () => ({ title: 'T', description: 'D' }),
      ...opts,
    })

  it.each([
    ['a string', 'abc'],
    ['a float', 1.5],
    ['zero', 0],
    ['negative', -3],
    ['out of bounds', 2_000_000_000],
  ])('400 invalid_target_pr when targetPrNumber is %s', async (_label, value) => {
    const res = await request(launchApp()).post('/rails/0/launch')
      .send({ loopId: 'factory:implement', targetPrNumber: value })
    expect(res.status).toBe(400)
    expect(res.body.error).toBe('invalid_target_pr')
    expect(mockLaunchIsolated).not.toHaveBeenCalled()
  })

  it('400 target_pr_requires_pr_mode when PR delivery is switched off', async () => {
    process.env.SPECRAILS_RAIL_DELIVER_PR = '0'
    const res = await request(launchApp()).post('/rails/0/launch')
      .send({ loopId: 'factory:implement', targetPrNumber: 151 })
    expect(res.status).toBe(400)
    expect(res.body.error).toBe('target_pr_requires_pr_mode')
    expect(mockLaunchIsolated).not.toHaveBeenCalled()
  })

  it('400 target_pr_requires_pr_mode when worktree isolation is unavailable — never a silent fresh launch', async () => {
    mockRepoStatus.mockResolvedValue('no-git')
    const res = await request(launchApp()).post('/rails/0/launch')
      .send({ loopId: 'factory:implement', targetPrNumber: 151 })
    expect(res.status).toBe(400)
    expect(res.body.error).toBe('target_pr_requires_pr_mode')
    expect(res.body.detail).toMatch(/no-git/)
    expect(mockLaunchIsolated).not.toHaveBeenCalled()
  })

  it('threads explicitPrTarget into the isolated launch', async () => {
    mockRepoStatus.mockResolvedValue('ok')
    mockLaunchIsolated.mockResolvedValue(['run-explicit'])
    const res = await request(launchApp()).post('/rails/0/launch')
      .send({ loopId: 'factory:implement', targetPrNumber: 151 })
    expect(res.status).toBe(202)
    expect(mockLaunchIsolated).toHaveBeenCalledWith(expect.objectContaining({
      explicitPrTarget: { prNumber: 151 },
    }))
  })

  it.each([
    ['target_pr_not_found', 404],
    ['target_pr_not_open', 409],
    ['target_pr_fork', 409],
    ['target_pr_invalid', 409],
    ['target_pr_unfetchable', 409],
  ] as const)('maps ExplicitPrTargetError %s to %d without falling back to shared cwd', async (code, status) => {
    mockRepoStatus.mockResolvedValue('ok')
    mockLaunchIsolated.mockRejectedValue(new ExplicitPrTargetError(code, `boom: ${code}`))
    const res = await request(launchApp()).post('/rails/0/launch')
      .send({ loopId: 'factory:implement', targetPrNumber: 151 })
    expect(res.status).toBe(status)
    expect(res.body).toEqual({ error: code, detail: `boom: ${code}` })
  })

  it('409 pr_decision_pending when the slot has an undecided delivery for a DIFFERENT PR', async () => {
    const row = createPrDelivery(db, {
      railIndex: 0, loopId: 'factory:implement', railKey: '0-factory:implement',
      ticketIds: [1, 2], baseBranch: 'main', loopName: 'Implement', originSurface: 'dashboard',
    })
    transitionDecision(db, row.id, 'building', 'on_review', {
      branches: [
        { ticketId: 1, branch: 'feat/open-pr', succeeded: true },
        { ticketId: 2, branch: 'feat/open-pr', succeeded: true },
      ],
      worktreeIds: [],
    })
    transitionDecision(db, row.id, 'on_review', 'pr_draft', {
      branch: 'feat/open-pr', prUrl: 'https://github.com/o/r/pull/521', prNumber: 521,
      prState: 'pr-created', deliverySha: 'a'.repeat(40),
    })
    transitionDecision(db, row.id, 'pr_draft', 'pr_ready')

    const res = await request(launchApp()).post('/rails/0/launch')
      .send({ loopId: 'factory:implement', targetPrNumber: 151 })
    expect(res.status).toBe(409)
    expect(res.body).toMatchObject({ error: 'pr_decision_pending', prDeliveryId: row.id })
    expect(mockLaunchIsolated).not.toHaveBeenCalled()
  })

  it('SAME PR as the continuable delivery proceeds via the continuation contract, not explicitPrTarget', async () => {
    const row = createPrDelivery(db, {
      railIndex: 0, loopId: 'factory:implement', railKey: '0-factory:implement',
      ticketIds: [1, 2], baseBranch: 'main', loopName: 'Implement', originSurface: 'dashboard',
    })
    transitionDecision(db, row.id, 'building', 'on_review', {
      branches: [
        { ticketId: 1, branch: 'feat/open-pr', succeeded: true },
        { ticketId: 2, branch: 'feat/open-pr', succeeded: true },
      ],
      worktreeIds: [],
    })
    transitionDecision(db, row.id, 'on_review', 'pr_draft', {
      branch: 'feat/open-pr', prUrl: 'https://github.com/o/r/pull/521', prNumber: 521,
      prState: 'pr-created', deliverySha: 'a'.repeat(40),
    })
    transitionDecision(db, row.id, 'pr_draft', 'pr_ready')
    mockRepoStatus.mockResolvedValue('ok')
    mockLaunchIsolated.mockResolvedValue(['run-cont'])

    const res = await request(launchApp()).post('/rails/0/launch')
      .send({ loopId: 'factory:implement', targetPrNumber: 521 })
    expect(res.status).toBe(202)
    const call = mockLaunchIsolated.mock.calls[0][0]
    expect(call.requiredPrContinuation).toMatchObject({ prNumber: 521 })
    expect(call.explicitPrTarget).toBeUndefined()
  })

  // ── PR review follow-up (pr-follow-up-fixes) ──────────────────────────────
  const FOLLOW_UP = {
    comments: [
      { path: 'lib/api.ts', body: 'POST /lesson-content omits Idempotency-Key; send a stable key per pair.' },
      { path: 'lib/promoteRun.ts', body: 'Ambiguous post-write failures must be unknown/unobservable, not failed.' },
    ],
    scope: { excludedChanges: ['Lesson selection UI'], verification: ['Distinct keys across pairs'] },
    openspecChangeName: 'fix-selected-pr-comments',
  }

  it('freezes a valid followUp and hands it to the isolated launch with an id + content hash; the spec is never edited', async () => {
    mockRepoStatus.mockResolvedValue('ok')
    mockLaunchIsolated.mockResolvedValue(['run-fu'])
    const getTicketSpec = vi.fn(() => ({ title: 'T', description: 'D' }))
    const res = await request(launchApp({ getTicketSpec })).post('/rails/0/launch')
      .send({ loopId: 'factory:implement', targetPrNumber: 51, followUp: FOLLOW_UP })
    expect(res.status, JSON.stringify(res.body)).toBe(202)
    expect(res.body.followUp).toMatchObject({ version: 1 })
    expect(res.body.followUp.id).toEqual(expect.any(String))
    expect(res.body.followUp.hash).toHaveLength(64)
    const call = mockLaunchIsolated.mock.calls[0][0] as { followUp?: { id: string; hash: string; comments: Array<{ id: string; body: string }>; openspecChangeName: string | null }; explicitPrTarget?: { prNumber: number } }
    expect(call.followUp).toMatchObject({ id: res.body.followUp.id, hash: res.body.followUp.hash, openspecChangeName: 'fix-selected-pr-comments' })
    expect(call.followUp!.comments.map((c) => c.id)).toEqual(['c1', 'c2'])
    expect(call.explicitPrTarget).toEqual({ prNumber: 51 })
    // The launch reads the spec for its snapshot only; nothing writes it back.
    expect(getTicketSpec.mock.calls.every((c) => c.length <= 1)).toBe(true)
  })

  it('400 invalid_follow_up names the field, and 400 follow_up_requires_target without a PR to follow up on', async () => {
    mockRepoStatus.mockResolvedValue('ok')
    let res = await request(launchApp()).post('/rails/0/launch')
      .send({ loopId: 'factory:implement', targetPrNumber: 51, followUp: { comments: [] } })
    expect(res.status).toBe(400)
    expect(res.body).toMatchObject({ error: 'invalid_follow_up', code: 'comments_required' })
    res = await request(launchApp()).post('/rails/0/launch')
      .send({ loopId: 'factory:implement', followUp: FOLLOW_UP })
    expect(res.status).toBe(400)
    expect(res.body.error).toBe('follow_up_requires_target')
    expect(mockLaunchIsolated).not.toHaveBeenCalled()
  })
})

describe('rails-router POST /:railIndex/launch — spec addenda + preparation-failure relaunch (spec-addenda)', () => {
  let db: DbInstance
  let desktopDb: DbInstance
  let projDir: string
  const ORIG_PR = process.env.SPECRAILS_RAIL_DELIVER_PR
  const ORIG_LOOPS = process.env.SPECRAILS_LOOPS_SECTION

  const seedAddenda = () => {
    const storePath = path.join(projDir, '.specrails', 'local-tickets.json')
    fs.mkdirSync(path.dirname(storePath), { recursive: true })
    mutateStore(storePath, (s) => {
      const now = '2026-09-21T10:00:00.000Z'
      s.tickets['1'] = {
        id: 1, title: 'Promote tab', description: 'never edited', status: 'todo', priority: 'medium', labels: [],
        assignee: null, prerequisites: [], metadata: {}, origin_conversation_id: null, is_epic: false,
        parent_epic_id: null, execution_order: null, short_summary: null, created_at: now, updated_at: now,
        created_by: 'test', source: 'manual',
        addenda: [{ ...buildSpecAddendum({ kind: 'review-feedback', title: 'Idempotency', body: 'Send an Idempotency-Key.' }, { createdBy: 'user', now }), id: 'a1' }],
      }
      s.next_id = 2
    })
    return storePath
  }
  const addendumState = (storePath: string) => readSpecAddenda(readStore(storePath).tickets['1'].addenda)[0]

  beforeEach(() => {
    db = initDb(':memory:')
    desktopDb = initDesktopDb(':memory:')
    projDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rails-addenda-'))
    setRailTickets(db, 0, [1], 'loop')
    delete process.env.SPECRAILS_RAIL_DELIVER_PR
    delete process.env.SPECRAILS_LOOPS_SECTION
  })
  afterEach(() => {
    openProjectProcessAdmission('p1')
    db.close(); desktopDb.close()
    fs.rmSync(projDir, { recursive: true, force: true })
    if (ORIG_PR === undefined) delete process.env.SPECRAILS_RAIL_DELIVER_PR; else process.env.SPECRAILS_RAIL_DELIVER_PR = ORIG_PR
    if (ORIG_LOOPS === undefined) delete process.env.SPECRAILS_LOOPS_SECTION; else process.env.SPECRAILS_LOOPS_SECTION = ORIG_LOOPS
  })

  const preparationFailure = () => {
    const row = createPrDelivery(db, {
      railIndex: 0, loopId: 'factory:implement', railKey: '0-factory:implement',
      ticketIds: [1], baseBranch: 'main', loopName: 'Implement', originSurface: 'dashboard',
    })
    transitionDecision(db, row.id, 'building', 'pr_failed', {
      implementationOutcome: 'failed', deliveryOutcome: 'blocked', statusCode: 'delivery_failed',
      statusDetail: "git worktree add failed: 'feat/x' is already used by worktree at '/elsewhere'",
    })
    return row
  }

  it('a relaunch closes a preparation-failure delivery in place and proceeds (no pr_decision_pending dead end)', async () => {
    const row = preparationFailure()
    mockRepoStatus.mockResolvedValue('ok')
    mockLaunchIsolated.mockResolvedValue(['run-2'])
    const broadcast = vi.fn()
    const res = await request(appWith(db, { desktopDb, broadcast, loopRunManager: { run: vi.fn(), cancel: vi.fn() }, getTicketSpec: () => ({ title: 'T', description: 'D' }) }))
      .post('/rails/0/launch').send({ loopId: 'factory:implement' })
    expect(res.status, JSON.stringify(res.body)).toBe(202)
    expect(getPrDelivery(db, row.id)?.decision).toBe('discarded')
    expect(getPrDelivery(db, row.id)?.status_code).toBe('discarded')
    expect(broadcast).toHaveBeenCalledWith(expect.objectContaining({ type: 'rail.pr_state' }))
    expect(mockLaunchIsolated).toHaveBeenCalledTimes(1)
  })

  it('a revision naming a preparation-failure delivery is refused with a precise reason and the row is left alone', async () => {
    const row = preparationFailure()
    mockRepoStatus.mockResolvedValue('ok')
    const res = await request(appWith(db, { desktopDb, loopRunManager: { run: vi.fn(), cancel: vi.fn() } }))
      .post('/rails/0/launch').send({ loopId: 'factory:implement', revisionOfDeliveryId: row.id, revisionNote: 'try again' })
    expect(res.status).toBe(409)
    expect(res.body).toMatchObject({ error: 'invalid_revision_target', prDeliveryId: row.id })
    expect(res.body.detail).toContain('nothing to revise')
    expect(getPrDelivery(db, row.id)?.decision).toBe('pr_failed')
    expect(mockLaunchIsolated).not.toHaveBeenCalled()
  })

  it('a real undecided delivery still answers pr_decision_pending (the auto-close is preparation-failure only)', async () => {
    const row = createPrDelivery(db, {
      railIndex: 0, loopId: 'factory:implement', railKey: '0-factory:implement',
      ticketIds: [1], baseBranch: 'main', loopName: 'Implement', originSurface: 'dashboard',
    })
    transitionDecision(db, row.id, 'building', 'pr_failed', {
      implementationOutcome: 'failed', deliveryOutcome: 'blocked', statusCode: 'delivery_failed',
      branches: [{ ticketId: 1, branch: 'feat/x', worktreeId: 'wt', succeeded: true, changed: true, finalSha: 'a'.repeat(40) } as never],
    })
    const res = await request(appWith(db, { desktopDb, loopRunManager: { run: vi.fn(), cancel: vi.fn() } }))
      .post('/rails/0/launch').send({ loopId: 'factory:implement' })
    expect(res.status).toBe(409)
    expect(res.body).toMatchObject({ error: 'pr_decision_pending', prDeliveryId: row.id })
  })

  it('shared-cwd loop launch claims the open addenda for the run and briefs the engine with them', async () => {
    const storePath = seedAddenda()
    mockRepoStatus.mockResolvedValue('no-git')
    const run = vi.fn(() => new Promise<never>(() => { /* stays running */ }))
    const broadcast = vi.fn()
    const res = await request(appWith(db, { desktopDb, broadcast, projectPath: projDir, loopRunManager: { run, cancel: vi.fn() }, getTicketSpec: () => ({ title: 'Promote tab', description: 'never edited' }) }))
      .post('/rails/0/launch').send({ loopId: 'factory:implement' })
    expect(res.status, JSON.stringify(res.body)).toBe(202)
    const req = run.mock.calls[0][0] as { runId: string; addenda?: { ids: string[]; briefing: string } }
    expect(req.addenda?.ids).toEqual(['a1'])
    expect(req.addenda?.briefing).toContain('## SPEC ADDENDA (authoritative for this run)')
    expect(req.addenda?.briefing).toContain('#### [a1] Review feedback — Idempotency')
    expect(addendumState(storePath)).toMatchObject({ status: 'in_flight', run_id: req.runId })
    expect(readStore(storePath).tickets['1'].description).toBe('never edited')
    expect(broadcast).toHaveBeenCalledWith(expect.objectContaining({ type: 'ticket_updated', projectId: 'p1' }))
  })

  it.each([
    { loopId: 'factory:implement' }, { mode: 'implement' }, {},
  ])('continues a same-spec pending delivery with addenda using the selected workflow, Implement by default (%j)', async (selection) => {
    seedAddenda()
    const row = createPrDelivery(db, { railIndex: 0, loopId: 'factory:implement', railKey: '0-factory:implement', ticketIds: [1], baseBranch: 'main', loopName: 'Implement', originSurface: 'dashboard' })
    transitionDecision(db, row.id, 'building', 'on_review', { branches: [{ ticketId: 1, branch: 'feat/x', succeeded: true, finalSha: 'a'.repeat(40) }] })
    mockRepoStatus.mockResolvedValue('ok')
    mockLaunchIsolated.mockResolvedValue(['next-run'])
    const res = await request(appWith(db, { desktopDb, projectPath: projDir, loopRunManager: { run: vi.fn(), cancel: vi.fn() } }))
      .post('/rails/0/launch').send(selection)
    expect(res.status, JSON.stringify(res.body)).toBe(202)
    expect(mockLaunchIsolated).toHaveBeenCalledWith(expect.objectContaining({ loopId: 'factory:implement', revision: expect.objectContaining({ ofDeliveryId: row.id, note: expect.stringContaining('[a1] Idempotency') }) }))
    // A local review has no published PR yet: never pass a null PR target.
    expect(mockLaunchIsolated.mock.calls[0][0].requiredPrContinuation).toBeUndefined()
  })

  it('retries open addenda from an undelivered failed generation without revision semantics', async () => {
    seedAddenda()
    const row = createPrDelivery(db, { railIndex: 0, loopId: 'factory:implement', railKey: '0-factory:implement', ticketIds: [1], baseBranch: 'main', loopName: 'Implement', originSurface: 'dashboard' })
    transitionDecision(db, row.id, 'building', 'implementation_failed', {
      branches: [{ ticketId: 1, branch: 'feat/failed', succeeded: false, finalSha: 'a'.repeat(40), implementationOutcome: 'failed', deliveryOutcome: 'blocked' }],
      implementationOutcome: 'failed', deliveryOutcome: 'blocked', statusCode: 'implementation_failed',
    })
    mockRepoStatus.mockResolvedValue('ok')
    mockLaunchIsolated.mockResolvedValue(['retry-run'])
    const res = await request(appWith(db, { desktopDb, projectPath: projDir, loopRunManager: { run: vi.fn(), cancel: vi.fn() } }))
      .post('/rails/0/launch').send({ loopId: 'factory:implement' })
    expect(res.status, JSON.stringify(res.body)).toBe(202)
    expect(mockLaunchIsolated.mock.calls[0][0]).toMatchObject({ retryOfDelivery: { deliveryId: row.id, decision: 'implementation_failed' } })
    expect(mockLaunchIsolated.mock.calls[0][0].revision).toBeUndefined()
    expect(mockLaunchIsolated.mock.calls[0][0].requiredPrContinuation).toBeUndefined()
    expect(addendumState(path.join(projDir, '.specrails', 'local-tickets.json')).status).toBe('open') // actual launch owns the claim
  })

  it('addenda cannot continue a different delivery spec set', async () => {
    seedAddenda()
    const row = createPrDelivery(db, { railIndex: 0, loopId: 'factory:implement', railKey: '0-factory:implement', ticketIds: [2], baseBranch: 'main', loopName: 'Implement', originSurface: 'dashboard' })
    transitionDecision(db, row.id, 'building', 'on_review')
    const res = await request(appWith(db, { desktopDb, projectPath: projDir, loopRunManager: { run: vi.fn(), cancel: vi.fn() } }))
      .post('/rails/0/launch').send({ loopId: 'factory:implement' })
    expect(res.status).toBe(409)
    expect(res.body.error).toBe('pr_decision_pending')
    expect(mockLaunchIsolated).not.toHaveBeenCalled()
  })

  it('legacy QueueManager launch (loops off) claims the addenda under the job id at enqueue', async () => {
    process.env.SPECRAILS_LOOPS_SECTION = 'false'
    const storePath = seedAddenda()
    const enqueue = vi.fn(() => ({ id: 'job-9' }))
    const res = await request(appWith(db, { desktopDb, projectPath: projDir, queueManager: { enqueue } }))
      .post('/rails/0/launch').send({ mode: 'implement' })
    expect(res.status, JSON.stringify(res.body)).toBe(202)
    expect(enqueue).toHaveBeenCalledTimes(1)
    expect(addendumState(storePath)).toMatchObject({ status: 'in_flight', run_id: 'job-9' })
  })
})

describe('rails-router GET /:railIndex/pr-candidates', () => {
  let db: DbInstance
  let desktopDb: DbInstance

  beforeEach(() => {
    db = initDb(':memory:')
    desktopDb = initDesktopDb(':memory:')
    setRailTickets(db, 0, [112], 'loop')
  })
  afterEach(() => { db.close(); desktopDb.close() })

  it('returns matched-first display candidates with fork flags', async () => {
    mockExecRun.mockImplementation(async (_cmd: string, args: string[]) => {
      if (args[1] === 'list') {
        return {
          code: 0,
          stdout: JSON.stringify([
            { number: 7, title: 'Other', headRefName: 'feat/x', baseRefName: 'main', url: 'https://github.com/e/r/pull/7', isDraft: false, isCrossRepository: false, state: 'OPEN' },
            { number: 151, title: 'Skills', headRefName: 'feat/skills', baseRefName: 'develop', url: 'https://github.com/e/r/pull/151', isDraft: true, isCrossRepository: false, state: 'OPEN' },
          ]),
          stderr: '',
        }
      }
      return { code: 1, stdout: '', stderr: '' }
    })
    const app = appWith(db, {
      desktopDb,
      getTicketSpec: () => ({ title: 'extend PR #151', description: 'see PR #151', status: 'todo' }),
    })
    const res = await request(app).get('/rails/0/pr-candidates')
    expect(res.status).toBe(200)
    expect(res.body.candidates.map((c: { number: number }) => c.number)).toEqual([151, 7])
  })

  it('400 on an out-of-range rail index', async () => {
    const res = await request(appWith(db, { desktopDb })).get('/rails/99/pr-candidates')
    expect(res.status).toBe(400)
  })
})

// The behavioral fix under test: with Loops enabled (the DEFAULT), a bare legacy
// mode from ANY launch door (MCP tools, mobile, direct REST — no loopId) derives
// its factory loop and routes through the loop engine, so worktree isolation and
// the ask-first PR flow apply identically to the dashboard (which always sends
// factory:<mode>). Pre-fix, an agent-launched bare implement fell into the bare
// QueueManager branch: shared cwd, SPECRAILS_GIT_AUTO=false injected, no
// rail_pr_deliveries row — stranded uncommitted work in the user's repo.
describe('rails-router POST /:railIndex/launch — bare mode derives its factory loop (loops on, default)', () => {
  let db: DbInstance
  let desktopDb: DbInstance
  const savedLoops = process.env.SPECRAILS_LOOPS_SECTION
  const savedPr = process.env.SPECRAILS_RAIL_DELIVER_PR

  beforeEach(() => {
    db = initDb(':memory:')
    desktopDb = initDesktopDb(':memory:')
    delete process.env.SPECRAILS_LOOPS_SECTION   // loops ON (default)
    delete process.env.SPECRAILS_RAIL_DELIVER_PR // PR delivery ON (default)
  })
  afterEach(() => {
    db.close(); desktopDb.close()
    if (savedLoops === undefined) delete process.env.SPECRAILS_LOOPS_SECTION
    else process.env.SPECRAILS_LOOPS_SECTION = savedLoops
    if (savedPr === undefined) delete process.env.SPECRAILS_RAIL_DELIVER_PR
    else process.env.SPECRAILS_RAIL_DELIVER_PR = savedPr
  })

  const loopApp = (enqueue = vi.fn()) =>
    appWith(db, {
      desktopDb,
      queueManager: { enqueue },
      loopRunManager: { run: vi.fn().mockResolvedValue({ runId: 'r', outcome: 'success', iterations: 1, totalCostUsd: 0 }), cancel: vi.fn() },
      getTicketSpec: () => ({ title: 'T', description: 'D' }),
    })

  it('bare implement derives factory:implement and launches ISOLATED through the loop branch', async () => {
    setRailTickets(db, 0, [1, 2])
    mockRepoStatus.mockResolvedValue('ok')
    mockLaunchIsolated.mockResolvedValue(['run-1'])
    const enqueue = vi.fn()
    const res = await request(loopApp(enqueue)).post('/rails/0/launch').send({ mode: 'implement' })
    expect(res.status).toBe(202)
    expect(res.body).toMatchObject({ loopRunIds: ['run-1'], mode: 'implement', isolated: true })
    expect(mockLaunchIsolated).toHaveBeenCalledWith(expect.objectContaining({
      loopId: 'factory:implement', scope: 'all', ticketIds: [1, 2],
    }))
    expect(enqueue).not.toHaveBeenCalled() // NOT the bare QueueManager branch
  })

  it('bare freestyle no longer derives a factory loop: it is refused and nothing launches', async () => {
    setRailTickets(db, 0, [5])
    mockRepoStatus.mockResolvedValue('ok')
    const enqueue = vi.fn()
    const res = await request(loopApp(enqueue)).post('/rails/0/launch').send({ mode: 'freestyle' })
    expect(res.status).toBe(400)
    expect(res.body).toMatchObject({ error: 'builtin_loop_retired', replacement: 'factory:implement' })
    expect(mockLaunchIsolated).not.toHaveBeenCalled()
    expect(enqueue).not.toHaveBeenCalled()
  })

  it('a Freestyle copy added from the gallery launches as a custom loop, one isolated run per ticket', async () => {
    setRailTickets(db, 0, [5, 6], 'loop')
    createLoop(desktopDb, { id: 'gallery-freestyle', name: 'Freestyle', graph: getLoopTemplate(FREESTYLE_TEMPLATE_ID)!.graph })
    publishLoop(desktopDb, 'gallery-freestyle')
    mockRepoStatus.mockResolvedValue('ok')
    mockLaunchIsolated.mockResolvedValue(['run-a', 'run-b'])
    const res = await request(loopApp(vi.fn())).post('/rails/0/launch').send({ mode: 'loop', loopId: 'gallery-freestyle' })
    expect(res.status, JSON.stringify(res.body)).toBe(202)
    expect(mockLaunchIsolated).toHaveBeenCalledWith(expect.objectContaining({ loopId: 'gallery-freestyle', scope: 'per-ticket', ticketIds: [5, 6] }))
  })

  it('an explicit custom loopId is honored — never overridden by the derivation', async () => {
    setRailTickets(db, 0, [7], 'loop')
    const loop = createLoop(desktopDb, {
      id: 'custom-1', name: 'Mine',
      graph: {
        nodes: [
          { id: 's', type: 'start', position: { x: 0, y: 0 } },
          { id: 'ai', type: 'ai-step', position: { x: 0, y: 1 }, data: { prompt: 'Implement {{spec.title}}' } },
          { id: 'e', type: 'end', position: { x: 0, y: 2 } },
        ],
        edges: [
          { id: 'e1', source: 's', target: 'ai' },
          { id: 'e2', source: 'ai', target: 'e' },
        ],
        config: { maxIterations: 5, timeoutMinutes: 20 },
      },
    })
    publishLoop(desktopDb, loop.id)
    mockRepoStatus.mockResolvedValue('ok')
    mockLaunchIsolated.mockResolvedValue(['run-c'])
    const res = await request(loopApp()).post('/rails/0/launch').send({ mode: 'loop', loopId: 'custom-1' })
    expect(res.status).toBe(202)
    expect(mockLaunchIsolated).toHaveBeenCalledWith(expect.objectContaining({ loopId: 'custom-1' }))
  })

  it('mode=loop without a loopId is still 400 (no factory loop to fall back to)', async () => {
    setRailTickets(db, 0, [1], 'loop')
    const res = await request(loopApp()).post('/rails/0/launch').send({ mode: 'loop' })
    expect(res.status).toBe(400)
    expect(mockLaunchIsolated).not.toHaveBeenCalled()
  })
})

describe('rails-router GET / — prDeliveries enrichment (ask-first PR decisions)', () => {
  let db: DbInstance
  beforeEach(() => { db = initDb(':memory:') })
  afterEach(() => { db.close() })

  const mk = (id: string, railIndex: number, extra: Partial<CreatePrDeliveryInput> = {}) =>
    createPrDelivery(db, {
      id, railIndex, loopId: 'l', railKey: `${railIndex}-l`, ticketIds: [1],
      baseBranch: 'main', loopName: 'L', originSurface: 'dashboard', ...extra,
    })

  it('returns ACTIVE deliveries keyed by railIndex as camelCase snapshots; terminal rows excluded', async () => {
    mk('d0', 0)
    mk('d1', 1, { ticketIds: [2, 3], baseBranch: 'develop', originSurface: 'agent-chat', originConversationId: 'conv-9' })
    transitionDecision(db, 'd1', 'building', 'on_review', {
      branches: [{ ticketId: 2, branch: 'b2', succeeded: true }], worktreeIds: ['w1'],
    })
    mk('d2', 2)
    transitionDecision(db, 'd2', 'building', 'discarded')

    const res = await request(appWith(db)).get('/rails')
    expect(res.status).toBe(200)
    expect(res.body.prDeliveries['0']).toMatchObject({ id: 'd0', decision: 'building', ticketIds: [1], baseBranch: 'main' })
    expect(res.body.prDeliveries['1']).toMatchObject({
      id: 'd1', decision: 'on_review', ticketIds: [2, 3], baseBranch: 'develop',
      branches: [{ ticketId: 2, branch: 'b2', succeeded: true }], worktreeIds: ['w1'],
      originSurface: 'agent-chat', originConversationId: 'conv-9',
    })
    expect(res.body.prDeliveries['2']).toBeUndefined() // terminal → not surfaced
  })

  it('keeps the NEWEST active delivery when a slot has several rows', async () => {
    mk('older', 0)
    transitionDecision(db, 'older', 'building', 'superseded')
    mk('newer', 0)
    const res = await request(appWith(db)).get('/rails')
    expect(res.body.prDeliveries['0'].id).toBe('newer')
  })

  it('is an empty object when no deliveries exist', async () => {
    const res = await request(appWith(db)).get('/rails')
    expect(res.body.prDeliveries).toEqual({})
  })
})

describe('rails-router POST /pr-decision', () => {
  let db: DbInstance
  beforeEach(() => { db = initDb(':memory:'); mockExecRun.mockReset() })
  afterEach(() => { openProjectProcessAdmission('p1'); db.close() })

  const url = 'https://github.com/o/r/pull/7'
  const deliverySha = 'a'.repeat(40)

  function prLifecycle(isDraft: boolean): string {
    return JSON.stringify({
      state: 'OPEN', isDraft, headRefName: 'sr/s1/ticket-1', baseRefName: 'main',
      isCrossRepository: false,
      headRefOid: deliverySha, mergeCommit: null, commits: [{ oid: deliverySha }],
    })
  }

  /** A delivery row parked at pr_draft with a live PR URL (approve-ready). */
  function mkDraft(): string {
    const row = createPrDelivery(db, {
      railIndex: 0, loopId: 'l', railKey: '0-l', ticketIds: [1],
      baseBranch: 'main', loopName: 'L', originSurface: 'dashboard',
    })
    transitionDecision(db, row.id, 'building', 'on_review', {
      branches: [{ ticketId: 1, branch: 'sr/s1/ticket-1', succeeded: true }], worktreeIds: [],
    })
    transitionDecision(db, row.id, 'on_review', 'pr_draft', {
      branch: 'sr/s1/ticket-1', prUrl: url, prNumber: 7, prState: 'pr-created',
      deliverySha,
    })
    return row.id
  }

  it('the legacy /pr-review route is GONE (404)', async () => {
    const res = await request(appWith(db)).post('/rails/pr-review').send({ prUrl: url, action: 'ready' })
    expect(res.status).toBe(404)
  })

  it('rejects decisions while startup recovery owns the repository', async () => {
    const id = mkDraft()
    beginProjectProcessQuiescence('p1')

    const res = await request(appWith(db)).post('/rails/pr-decision')
      .send({ prDeliveryId: id, action: 'publish', expectedDecision: 'pr_draft' })

    expect(res.status).toBe(409)
    expect(res.body).toEqual({ error: 'project_recovery_in_progress' })
    expect(mockExecRun).not.toHaveBeenCalled()
    expect(getPrDelivery(db, id)?.decision).toBe('pr_draft')
  })

  it('400 when prDeliveryId is missing or not a string', async () => {
    for (const bad of [{}, { prDeliveryId: 42 }, { prDeliveryId: '' }]) {
      const res = await request(appWith(db)).post('/rails/pr-decision')
        .send({ ...bad, action: 'publish', expectedDecision: 'pr_draft' })
      expect(res.status).toBe(400)
    }
  })

  it('400 on an invalid action (incl. the retired ready/approve values)', async () => {
    for (const action of ['ready', 'merge', 'approve', 42, null, undefined]) {
      const res = await request(appWith(db)).post('/rails/pr-decision')
        .send({ prDeliveryId: 'd1', action, expectedDecision: 'pr_draft' })
      expect(res.status).toBe(400)
    }
  })

  it('400 when expectedDecision is missing', async () => {
    const res = await request(appWith(db)).post('/rails/pr-decision')
      .send({ prDeliveryId: 'd1', action: 'publish' })
    expect(res.status).toBe(400)
  })

  it('run-only cards (run:<id>) accept ONLY dismiss, need conversationId, and resolve through the agent-chat manager', async () => {
    const { setAgentChatManager } = await import('../../missions/runtime/agent-chat-registry')
    const dismissRunCard = vi.fn((conv: string, id: string) => conv === 'conv-1' && id === 'run:r1')
    setAgentChatManager({ dismissRunCard } as never)
    try {
      const post = (body: Record<string, unknown>) => request(appWith(db)).post('/rails/pr-decision').send(body)
      expect((await post({ prDeliveryId: 'run:r1', action: 'create-pr', expectedDecision: 'implementation_failed' })).body.error).toBe('run_card_dismiss_only')
      expect((await post({ prDeliveryId: 'run:r1', action: 'dismiss', expectedDecision: 'implementation_failed' })).status).toBe(400)
      expect((await post({ prDeliveryId: 'run:zz', action: 'dismiss', expectedDecision: 'implementation_failed', conversationId: 'conv-1' })).status).toBe(404)
      const ok = await post({ prDeliveryId: 'run:r1', action: 'dismiss', expectedDecision: 'implementation_failed', conversationId: 'conv-1' })
      expect(ok.status).toBe(200)
      expect(ok.body).toMatchObject({ ok: true, decision: 'discarded' })
      expect(dismissRunCard).toHaveBeenCalledWith('conv-1', 'run:r1')
      expect(mockExecRun).not.toHaveBeenCalled()
    } finally {
      setAgentChatManager(null)
    }
  })

  it('404 on an unknown prDeliveryId', async () => {
    const res = await request(appWith(db)).post('/rails/pr-decision')
      .send({ prDeliveryId: 'ghost', action: 'publish', expectedDecision: 'pr_draft' })
    expect(res.status).toBe(404)
  })

  it('409 stale_decision with the current decision when expectedDecision mismatches', async () => {
    const id = mkDraft()
    const res = await request(appWith(db)).post('/rails/pr-decision')
      .send({ prDeliveryId: id, action: 'create-pr', expectedDecision: 'on_review' })
    expect(res.status).toBe(409)
    expect(res.body).toMatchObject({ error: 'stale_decision', current: 'pr_draft' })
    expect(res.body.snapshot).toMatchObject({ id, decision: 'pr_draft' })
    expect(mockExecRun).not.toHaveBeenCalled()
  })

  it('409 stale_decision + illegal_action for an action the state machine forbids', async () => {
    const id = mkDraft() // pr_draft WITH a prUrl → create-pr is not legal
    const res = await request(appWith(db)).post('/rails/pr-decision')
      .send({ prDeliveryId: id, action: 'create-pr', expectedDecision: 'pr_draft' })
    expect(res.status).toBe(409)
    expect(res.body).toMatchObject({ error: 'stale_decision', current: 'pr_draft', reason: 'illegal_action' })
    expect(res.body.snapshot).toMatchObject({ id, decision: 'pr_draft' })
  })

  it('publish → runs gh pr ready, transitions to pr_ready and broadcasts rail.pr_state', async () => {
    const id = mkDraft()
    let viewCount = 0
    mockExecRun.mockImplementation(async (_cmd: string, args: string[]) => {
      if (args[1] === 'view') {
        viewCount++
        return { code: 0, stdout: prLifecycle(viewCount === 1), stderr: '' }
      }
      return { code: 0, stdout: '', stderr: '' }
    })
    const broadcast = vi.fn()
    const res = await request(appWith(db, { broadcast })).post('/rails/pr-decision')
      .send({ prDeliveryId: id, action: 'publish', expectedDecision: 'pr_draft' })
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ ok: true, decision: 'pr_ready', prUrl: url })
    expect(res.body.snapshot).toMatchObject({ id, decision: 'pr_ready', deliveryOutcome: 'delivered' })
    expect(mockExecRun).toHaveBeenCalledWith('gh', ['pr', 'ready', url], '/repo')
    expect(getPrDelivery(db, id)?.decision).toBe('pr_ready')
    const msg = broadcast.mock.calls.map((c) => c[0] as { type: string; decision?: string })
      .find((m) => m.type === 'rail.pr_state')
    expect(msg).toMatchObject({ decision: 'pr_ready', prDeliveryId: id, projectId: 'p1' })
    // A PR published (or created) from the card is offered the CI watch too:
    // Intent → Spec stops at review, so its PR is never born at run settle.
    expect(refreshPrCiOfferMock).toHaveBeenCalledWith(expect.objectContaining({ db }), id)
  })

  it('502 gh_failed (no transition) when gh fails', async () => {
    const id = mkDraft()
    mockExecRun.mockResolvedValue({ code: 1, stdout: '', stderr: 'gh: not authenticated' })
    const res = await request(appWith(db)).post('/rails/pr-decision')
      .send({ prDeliveryId: id, action: 'publish', expectedDecision: 'pr_draft' })
    expect(res.status).toBe(502)
    expect(res.body.error).toBe('gh_failed')
    expect(res.body.detail).toContain('not authenticated')
    expect(getPrDelivery(db, id)?.decision).toBe('pr_draft')
  })
})

// ── Dynamic rails: POST / (create) + DELETE /:railIndex ───────────────────────

describe('rails-router POST / (create rail)', () => {
  let db: DbInstance
  beforeEach(() => { db = initDb(':memory:') })
  afterEach(() => { db.close() })

  it('creates the next rail and broadcasts rail.updated for it', async () => {
    const broadcast = vi.fn()
    const res = await request(appWith(db, { broadcast })).post('/rails').send({})
    expect(res.status).toBe(201)
    expect(res.body.rail).toMatchObject({ railIndex: 3, ticketIds: [], mode: 'implement' })
    const msg = broadcast.mock.calls.map((c) => c[0] as { type: string; railIndex?: number })
      .find((m) => m.type === 'rail.updated')
    expect(msg).toMatchObject({ railIndex: 3, projectId: 'p1' })
    // Listed by GET /rails from now on.
    const list = await request(appWith(db)).get('/rails')
    expect(list.body.rails.map((r: { railIndex: number }) => r.railIndex)).toEqual([0, 1, 2, 3])
  })

  it('accepts an optional initial name', async () => {
    const res = await request(appWith(db)).post('/rails').send({ name: 'Backend' })
    expect(res.status).toBe(201)
    expect(res.body.rail.name).toBe('Backend')
  })

  it('rejects a non-string name and an over-long name', async () => {
    expect((await request(appWith(db)).post('/rails').send({ name: 42 })).status).toBe(400)
    expect((await request(appWith(db)).post('/rails').send({ name: 'x'.repeat(61) })).status).toBe(400)
  })

  it('enforces the MAX_RAILS cap with rail_limit_reached', async () => {
    const app = appWith(db)
    // 3 base rails exist; create up to the cap of 12 → 9 more succeed.
    for (let i = 0; i < 9; i++) {
      expect((await request(app).post('/rails').send({})).status).toBe(201)
    }
    const res = await request(app).post('/rails').send({})
    expect(res.status).toBe(400)
    expect(res.body).toEqual({ error: 'rail_limit_reached', maxRails: 12 })
  })
})

describe('rails-router DELETE /:railIndex', () => {
  let db: DbInstance
  beforeEach(() => { db = initDb(':memory:') })
  afterEach(() => { db.close() })

  it('deletes an empty idle rail and broadcasts rail.removed', async () => {
    await request(appWith(db)).post('/rails').send({}) // rail 3
    const broadcast = vi.fn()
    const res = await request(appWith(db, { broadcast })).delete('/rails/3')
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ ok: true, railIndex: 3 })
    expect(broadcast.mock.calls.map((c) => c[0] as { type: string; railIndex?: number }))
      .toContainEqual({ type: 'rail.removed', projectId: 'p1', railIndex: 3 })
    const list = await request(appWith(db)).get('/rails')
    expect(list.body.rails.map((r: { railIndex: number }) => r.railIndex)).toEqual([0, 1, 2])
  })

  it('base rails are deletable too (empty + idle), but never the last one', async () => {
    expect((await request(appWith(db)).delete('/rails/0')).status).toBe(200)
    expect((await request(appWith(db)).delete('/rails/1')).status).toBe(200)
    const res = await request(appWith(db)).delete('/rails/2')
    expect(res.status).toBe(400)
    expect(res.body.error).toBe('cannot_delete_last_rail')
  })

  it('404 on an unknown rail, 400 out of range', async () => {
    expect((await request(appWith(db)).delete('/rails/7')).status).toBe(404)
    expect((await request(appWith(db)).delete('/rails/12')).status).toBe(400)
    expect((await request(appWith(db)).delete('/rails/-1')).status).toBe(400)
  })

  it('atomically releases ticket assignments when deleting a non-empty rail', async () => {
    setRailTickets(db, 1, [5])
    const res = await request(appWith(db)).delete('/rails/1')
    expect(res.status).toBe(200)
    expect(getRail(db, 1).ticketIds).toEqual([])
    expect((await request(appWith(db)).get('/rails')).body.rails.map((r: { railIndex: number }) => r.railIndex))
      .toEqual([0, 2])
  })

  it('validates the last-rail guard before releasing its tickets', async () => {
    expect((await request(appWith(db)).delete('/rails/0')).status).toBe(200)
    expect((await request(appWith(db)).delete('/rails/1')).status).toBe(200)
    setRailTickets(db, 2, [5, 6])

    const res = await request(appWith(db)).delete('/rails/2')

    expect(res.status).toBe(400)
    expect(res.body.error).toBe('cannot_delete_last_rail')
    expect(getRail(db, 2).ticketIds).toEqual([5, 6])
  })

  it('409 rail_active when the rail has an active loop run', async () => {
    const railLoopRuns = new Map([['run-1', { railIndex: 1, ticketIds: [5] }]])
    const res = await request(appWith(db, { railLoopRuns })).delete('/rails/1')
    expect(res.status).toBe(409)
    expect(res.body.error).toBe('rail_active')
  })

  it('409 pr_decision_pending when the slot has an undecided delivery', async () => {
    const row = createPrDelivery(db, {
      railIndex: 1, loopId: 'factory:implement', railKey: '1-factory:implement',
      ticketIds: [5], baseBranch: 'main', loopName: 'Implement',
      originSurface: 'dashboard', originConversationId: null,
    } as CreatePrDeliveryInput)
    const res = await request(appWith(db)).delete('/rails/1')
    expect(res.status).toBe(409)
    expect(res.body).toMatchObject({ error: 'pr_decision_pending', prDeliveryId: row.id })
  })
})

describe('rails-router launch — concurrent-launch ticket guard', () => {
  let db: DbInstance
  const savedLoops = process.env.SPECRAILS_LOOPS_SECTION
  beforeEach(() => {
    db = initDb(':memory:')
    process.env.SPECRAILS_LOOPS_SECTION = 'false'
  })
  afterEach(() => {
    db.close()
    if (savedLoops === undefined) delete process.env.SPECRAILS_LOOPS_SECTION
    else process.env.SPECRAILS_LOOPS_SECTION = savedLoops
  })

  it('400 rail_ticket_cap_exceeded when the rail carries more than 3 specs', async () => {
    setRailTickets(db, 0, [1, 2, 3, 4])
    const enqueue = vi.fn()
    const res = await request(appWith(db, { queueManager: { enqueue } }))
      .post('/rails/0/launch').send({ mode: 'implement' })
    expect(res.status).toBe(400)
    expect(res.body).toEqual({ error: 'rail_ticket_cap_exceeded', max: 3, ticketCount: 4 })
    expect(enqueue).not.toHaveBeenCalled()
  })

  it('launches a rail with exactly 3 specs (cap is inclusive)', async () => {
    setRailTickets(db, 0, [1, 2, 3])
    const enqueue = vi.fn().mockReturnValue({ id: 'job-cap', queuePosition: 0 })
    const res = await request(appWith(db, { queueManager: { enqueue } }))
      .post('/rails/0/launch').send({ mode: 'implement' })
    expect(res.status).not.toBe(400)
  })

  it.each(['batch-implement', 'batch'])('legacy path: the removed %s mode launches one aggregate implement job', async (mode) => {
    setRailTickets(db, 0, [1, 2, 3])
    const enqueue = vi.fn().mockReturnValue({ id: 'job-alias', queuePosition: 0 })
    const res = await request(appWith(db, { queueManager: { enqueue } }))
      .post('/rails/0/launch').send({ mode })
    expect(res.status).toBe(202)
    expect(res.body.mode).toBe('implement')
    expect(enqueue).toHaveBeenCalledOnce()
    expect(enqueue.mock.calls[0][0]).toBe('/specrails:implement #1 #2 #3 --yes')
  })

  it('legacy path: the pre-rename ultracode mode is refused like freestyle (retired), enqueuing nothing', async () => {
    setRailTickets(db, 0, [5])
    const enqueue = vi.fn().mockReturnValue({ id: 'job-uc', queuePosition: 0 })
    const res = await request(appWith(db, { queueManager: { enqueue } }))
      .post('/rails/0/launch').send({ mode: 'ultracode' })
    expect(res.status).toBe(400)
    expect(res.body.error).toBe('builtin_loop_retired')
    expect(enqueue).not.toHaveBeenCalled()
  })

  it('400s an unknown launch mode', async () => {
    setRailTickets(db, 0, [1])
    const enqueue = vi.fn()
    const res = await request(appWith(db, { queueManager: { enqueue } })).post('/rails/0/launch').send({ mode: 'parallel-waves' })
    expect(res.status).toBe(400)
    expect(res.body.error).toBe('mode must be "implement" or "loop"')
    expect(enqueue).not.toHaveBeenCalled()
  })

  it('409 tickets_in_flight when a rail ticket is already worked by an active loop run', async () => {
    setRailTickets(db, 0, [1, 2])
    const enqueue = vi.fn()
    // Ticket 2 is in-flight on ANOTHER rail — launching rail 0 would spawn a
    // second concurrent writer on the same per-ticket worktree.
    const railLoopRuns = new Map([['run-9', { railIndex: 1, ticketIds: [2] }]])
    const res = await request(appWith(db, { queueManager: { enqueue }, railLoopRuns }))
      .post('/rails/0/launch').send({ mode: 'implement' })
    expect(res.status).toBe(409)
    expect(res.body).toEqual({ error: 'tickets_in_flight', ticketIds: [2] })
    expect(enqueue).not.toHaveBeenCalled()
  })

  it('launches normally when no ticket overlaps an active run', async () => {
    setRailTickets(db, 0, [1])
    const enqueue = vi.fn().mockReturnValue({ id: 'job-1', queuePosition: 0 })
    const railLoopRuns = new Map([['run-9', { railIndex: 1, ticketIds: [2] }]])
    const res = await request(appWith(db, { queueManager: { enqueue }, railLoopRuns }))
      .post('/rails/0/launch').send({ mode: 'implement' })
    expect(res.status).toBe(202)
  })

  it('rejects an out-of-range rail index on launch (MAX_RAILS cap)', async () => {
    const res = await request(appWith(db)).post('/rails/12/launch').send({ mode: 'implement' })
    expect(res.status).toBe(400)
  })
})

describe('rails-router POST /pr-checkout generation guard', () => {
  let db: DbInstance

  beforeEach(() => { db = initDb(':memory:') })
  afterEach(() => { db.close() })

  function checkoutDelivery(input: { id: string; deliveryOutcome: 'blocked' | 'delivered'; deliverySha: string | null }) {
    const delivery = createPrDelivery(db, {
      id: input.id, railIndex: 0, loopId: 'factory:implement',
      railKey: '0-factory:implement', ticketIds: [1], baseBranch: 'main',
      loopName: 'Implement', originSurface: 'dashboard',
    })
    transitionDecision(db, delivery.id, 'building', 'on_review', {
      branch: 'feat/review', implementationOutcome: 'succeeded',
      deliveryOutcome: 'ready', statusCode: 'ready_for_review',
      deliverySha: input.deliverySha,
    })
    transitionDecision(db, delivery.id, 'on_review', 'pr_ready', {
      prUrl: 'https://github.com/o/r/pull/1', prNumber: 1, prState: 'pr-created',
      deliveryOutcome: input.deliveryOutcome,
      statusCode: input.deliveryOutcome === 'blocked' ? 'settlement_interrupted' : 'pr_ready',
    })
    return delivery
  }

  it.each([
    ['blocked delivery', 'blocked', 'a'.repeat(40)],
    ['delivery without a verified SHA', 'delivered', null],
  ] as const)('rejects a %s before repository inspection or mutation', async (_label, deliveryOutcome, deliverySha) => {
    const delivery = checkoutDelivery({ id: `checkout-${deliveryOutcome}-${deliverySha ? 'sha' : 'no-sha'}`, deliveryOutcome, deliverySha })

    const res = await request(appWith(db)).post('/rails/pr-checkout').send({
      prDeliveryId: delivery.id,
    })

    expect(res.status).toBe(409)
    expect(res.body).toMatchObject({ error: 'checkout_not_deliverable' })
    expect(mockGetProjectGitInfo).not.toHaveBeenCalled()
    expect(mockReleaseRailWorktrees).not.toHaveBeenCalled()
    expect(mockCheckoutProjectReviewBranch).not.toHaveBeenCalled()
  })

  it('lets Git preserve compatible tracked edits during checkout instead of rejecting every dirty repo', async () => {
    const delivery = checkoutDelivery({ id: 'checkout-dirty', deliveryOutcome: 'delivered', deliverySha: 'b'.repeat(40) })
    mockInspectProjectCheckoutCleanliness.mockResolvedValueOnce({ ok: true, clean: false })

    const res = await request(appWith(db)).post('/rails/pr-checkout').send({
      prDeliveryId: delivery.id,
    })

    expect(res.status).toBe(200)
    expect(mockInspectProjectCheckoutCleanliness).toHaveBeenCalledOnce()
    expect(mockReleaseRailWorktrees).toHaveBeenCalledOnce()
    expect(mockCheckoutProjectReviewBranch).toHaveBeenCalledWith('/repo', 'feat/review', 'b'.repeat(40))
  })

  it('fails closed when main-checkout cleanliness cannot be proved', async () => {
    const delivery = checkoutDelivery({ id: 'checkout-status-unknown', deliveryOutcome: 'delivered', deliverySha: 'c'.repeat(40) })
    mockInspectProjectCheckoutCleanliness.mockResolvedValueOnce({
      ok: false,
      detail: 'Working tree cleanliness could not be verified: status timed out',
    })

    const res = await request(appWith(db)).post('/rails/pr-checkout').send({ prDeliveryId: delivery.id })

    expect(res.status).toBe(409)
    expect(res.body).toEqual({
      error: 'checkout_safety_unknown',
      detail: 'Working tree cleanliness could not be verified: status timed out',
    })
    expect(mockGetProjectGitInfo).not.toHaveBeenCalled()
    expect(mockReleaseRailWorktrees).not.toHaveBeenCalled()
    expect(mockCheckoutProjectReviewBranch).not.toHaveBeenCalled()
  })

  it('clears stale cleanup_incomplete evidence after a warning-free release', async () => {
    const deliverySha = 'f'.repeat(40)
    const delivery = checkoutDelivery({ id: 'checkout-clears-stale', deliveryOutcome: 'delivered', deliverySha })
    // Earlier failed release attempts persisted a warning + cleanup_incomplete.
    transitionDecision(db, delivery.id, 'pr_ready', 'pr_ready', {
      cleanupWarnings: ['worktree /wt/old: preserved because the worktree contains changes made after settlement'],
      statusCode: 'cleanup_incomplete',
    })
    mockReleaseRailWorktrees.mockResolvedValueOnce([])
    mockCheckoutProjectReviewBranch.mockResolvedValueOnce({ ok: true })

    const res = await request(appWith(db)).post('/rails/pr-checkout').send({ prDeliveryId: delivery.id })

    expect(res.status).toBe(200)
    const row = getPrDelivery(db, delivery.id)!
    expect(JSON.parse(row.cleanup_warnings)).toEqual([])
    expect(row.status_code).toBeNull()
  })

  it('checks out an assembled branch even when another unit worktree must be preserved, and persists the warning', async () => {
    const deliverySha = 'f'.repeat(40)
    const delivery = checkoutDelivery({ id: 'checkout-preserved-unit', deliveryOutcome: 'delivered', deliverySha })
    const warning = 'worktree /wt/another-unit: preserved because it contains changes made after settlement'
    mockReleaseRailWorktrees.mockResolvedValueOnce([warning])

    const res = await request(appWith(db)).post('/rails/pr-checkout').send({ prDeliveryId: delivery.id })

    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ branch: 'feat/review', cleanupWarnings: [warning] })
    expect(mockCheckoutProjectReviewBranch).toHaveBeenCalledWith('/repo', 'feat/review', deliverySha)
    const row = getPrDelivery(db, delivery.id)!
    expect(row.status_code).toBe('cleanup_incomplete')
    expect(JSON.parse(row.cleanup_warnings)).toEqual([warning])
  })

  it('checks out the single verified local unit before any PR has been created', async () => {
    const delivery = createPrDelivery(db, {
      id: 'checkout-local-only', railIndex: 0, loopId: 'factory:implement', railKey: '0-factory:implement',
      ticketIds: [1], baseBranch: 'main', loopName: 'Implement', originSurface: 'agent-chat',
    })
    transitionDecision(db, delivery.id, 'building', 'on_review', {
      implementationOutcome: 'succeeded', deliveryOutcome: 'ready',
      branches: [{ ticketId: 1, branch: 'feat/local-result', succeeded: true, finalSha: 'c'.repeat(40), changed: true }],
    })

    const res = await request(appWith(db)).post('/rails/pr-checkout').send({ prDeliveryId: delivery.id })

    expect(res.status).toBe(200)
    expect(res.body.branch).toBe('feat/local-result')
    expect(mockCheckoutProjectReviewBranch).toHaveBeenCalledWith('/repo', 'feat/local-result', 'c'.repeat(40))
    expect(getPrDelivery(db, delivery.id)?.pr_url).toBeNull()
  })

  it('does not expose only the successful part of an unassembled partial batch as the full checkout', async () => {
    const delivery = createPrDelivery(db, {
      id: 'checkout-partial-batch', railIndex: 0, loopId: 'factory:implement', railKey: '0-factory:implement',
      ticketIds: [1, 2], baseBranch: 'main', loopName: 'Implement', originSurface: 'agent-chat',
    })
    transitionDecision(db, delivery.id, 'building', 'on_review', {
      implementationOutcome: 'partially_succeeded', deliveryOutcome: 'partial',
      branches: [
        { ticketId: 1, branch: 'feat/first', succeeded: true, finalSha: 'c'.repeat(40), changed: true },
        { ticketId: 2, branch: 'feat/second', succeeded: false, implementationOutcome: 'failed' },
      ],
    })
    const res = await request(appWith(db)).post('/rails/pr-checkout').send({ prDeliveryId: delivery.id })
    expect(res.status).toBe(409)
    expect(res.body.error).toBe('checkout_not_deliverable')
    expect(mockReleaseRailWorktrees).not.toHaveBeenCalled()
    expect(mockCheckoutProjectReviewBranch).not.toHaveBeenCalled()
  })

  it('passes the immutable delivery SHA to checkout and relays a divergent-ref refusal', async () => {
    const deliverySha = 'e'.repeat(40)
    const delivery = checkoutDelivery({ id: 'checkout-divergent-ref', deliveryOutcome: 'delivered', deliverySha })
    mockCheckoutProjectReviewBranch.mockResolvedValueOnce({
      ok: false,
      error: 'Local branch points to another commit. It was preserved and not checked out.',
    })

    const res = await request(appWith(db)).post('/rails/pr-checkout').send({ prDeliveryId: delivery.id })

    expect(res.status).toBe(409)
    expect(res.body).toEqual({
      error: 'checkout_failed',
      detail: 'Local branch points to another commit. It was preserved and not checked out.',
    })
    expect(mockCheckoutProjectReviewBranch).toHaveBeenCalledWith('/repo', 'feat/review', deliverySha)
  })

  it('uses the current attached branch after waiting for the repository lock', async () => {
    const delivery = checkoutDelivery({ id: 'checkout-queued', deliveryOutcome: 'delivered', deliverySha: 'd'.repeat(40) })
    let releaseBlocker!: () => void
    let blockerEntered!: () => void
    const blockerGate = new Promise<void>((resolve) => { releaseBlocker = resolve })
    const entered = new Promise<void>((resolve) => { blockerEntered = resolve })
    const blocker = withRepoLock('/repo', async () => {
      blockerEntered()
      await blockerGate
    })
    await entered

    const pendingResponse = request(appWith(db)).post('/rails/pr-checkout')
      .send({ prDeliveryId: delivery.id })
      .then((response) => response)
    await new Promise<void>((resolve) => setImmediate(resolve))
    transitionDecision(db, delivery.id, 'pr_ready', 'pr_ready', {
      branch: 'feat/current-review',
      prUrl: 'https://github.com/o/r/pull/2',
      prNumber: 2,
      prState: 'pr-created',
      deliveryOutcome: 'delivered',
      deliverySha: 'd'.repeat(40),
    })
    releaseBlocker()
    await blocker

    const res = await pendingResponse

    expect(res.status).toBe(200)
    expect(mockCheckoutProjectReviewBranch).toHaveBeenCalledWith(
      '/repo',
      'feat/current-review',
      'd'.repeat(40),
    )
    expect(mockCheckoutProjectReviewBranch).not.toHaveBeenCalledWith(
      '/repo',
      'feat/review',
      expect.anything(),
    )
  })

  it('rejects checkout for superseded generation A after generation B becomes active', async () => {
    const generationA = createPrDelivery(db, {
      id: 'generation-a', railIndex: 0, loopId: 'factory:implement',
      railKey: '0-factory:implement', ticketIds: [1], baseBranch: 'main',
      loopName: 'Implement', originSurface: 'dashboard',
    })
    transitionDecision(db, generationA.id, 'building', 'on_review', {
      branch: 'feat/generation-a', implementationOutcome: 'succeeded',
      deliveryOutcome: 'ready', statusCode: 'ready_for_review',
      deliverySha: 'a'.repeat(40),
    })
    transitionDecision(db, generationA.id, 'on_review', 'pr_ready', {
      prUrl: 'https://github.com/o/r/pull/1', prNumber: 1, prState: 'pr-created',
      deliveryOutcome: 'delivered', statusCode: 'pr_ready',
    })
    transitionDecision(db, generationA.id, 'pr_ready', 'superseded')
    createPrDelivery(db, {
      id: 'generation-b', railIndex: 0, loopId: 'factory:implement',
      railKey: '0-factory:implement', ticketIds: [1], baseBranch: 'main',
      loopName: 'Implement', originSurface: 'dashboard', supersedesDeliveryId: generationA.id,
    })

    const res = await request(appWith(db)).post('/rails/pr-checkout').send({
      prDeliveryId: generationA.id,
    })

    expect(res.status).toBe(409)
    expect(res.body).toEqual({
      error: 'stale_decision', current: 'building', currentPrDeliveryId: 'generation-b',
    })
  })
})

describe('rails-router GET /pr-deliveries/:id/packet', () => {
  let db: DbInstance
  const ORIG_FLAG = process.env.SPECRAILS_REVIEW_PACKET
  beforeEach(() => {
    db = initDb(':memory:')
    mockExecRun.mockReset()
    delete process.env.SPECRAILS_REVIEW_PACKET // default-on
  })
  afterEach(() => {
    if (ORIG_FLAG === undefined) delete process.env.SPECRAILS_REVIEW_PACKET
    else process.env.SPECRAILS_REVIEW_PACKET = ORIG_FLAG
    db.close()
  })

  /** A delivery parked at on_review with durable units + launch snapshot. */
  function mkOnReview(): string {
    const row = createPrDelivery(db, {
      railIndex: 0, loopId: 'factory:implement', railKey: '0-factory:implement', ticketIds: [1],
      baseBranch: 'main', loopName: 'Implement', originSurface: 'dashboard',
      specSnapshot: [{ ticketId: 1, title: 'Add login', description: 'No login today.\n\nAdd a form.', labels: ['auth'] }],
    })
    transitionDecision(db, row.id, 'building', 'on_review', {
      branches: [{ ticketId: 1, branch: 'feat/1-login', succeeded: true, runId: 'run-1', implementationOutcome: 'succeeded', deliveryOutcome: 'ready' }],
      runIds: ['run-1'],
      implementationOutcome: 'succeeded',
      deliveryOutcome: 'ready',
      statusCode: 'ready_for_review',
      settleEvidence: {
        schemaVersion: 1, harvest: 'ok', harvestedAt: '2026-07-27T12:00:00.000Z',
        units: [{ ticketId: 1, runId: 'run-1', sentinel: 'pass', sentinelDetail: null, verifyTail: 'VERIFICATION: PASS', confidence: null }],
      },
    })
    return row.id
  }

  function ghAvailable(): void {
    mockExecRun.mockImplementation(async (cmd: string, args: string[]) => {
      if (cmd === 'git' && args[0] === 'remote') return { code: 0, stdout: 'origin\n', stderr: '' }
      if (cmd === 'gh') return { code: 0, stdout: 'gho_x', stderr: '' }
      return { code: 1, stdout: '', stderr: 'unexpected' }
    })
  }

  it('returns the composed packet, the pre-resolved Accept ladder and the authoritative snapshot', async () => {
    const id = mkOnReview()
    ghAvailable()
    const res = await request(appWith(db)).get(`/rails/pr-deliveries/${id}/packet`)
    expect(res.status).toBe(200)
    expect(res.body.packet).toMatchObject({
      schemaVersion: 1, prDeliveryId: id, variant: 'success', decision: 'on_review',
      headlineCode: 'headline.success', baseBranch: 'main', loopName: 'Implement',
    })
    expect(res.body.packet.sections[0]).toMatchObject({ ticketId: 1, title: 'Add login' })
    expect(res.body.acceptCapability).toMatchObject({ target: 'create-pr', irreversible: false })
    expect(res.body.snapshot).toMatchObject({ id, decision: 'on_review' })
  })

  it('resolves Accept to the irreversible local path when the repo has no remote', async () => {
    const id = mkOnReview()
    mockExecRun.mockImplementation(async () => ({ code: 0, stdout: '', stderr: '' }))
    const res = await request(appWith(db)).get(`/rails/pr-deliveries/${id}/packet`)
    expect(res.body.acceptCapability).toMatchObject({
      target: 'merge-local', hasRemote: false, irreversible: true, reasonCode: 'no-remote',
    })
  })

  it('never spends a model call composing (read-only route)', async () => {
    const id = mkOnReview()
    ghAvailable()
    await request(appWith(db)).get(`/rails/pr-deliveries/${id}/packet`)
    expect(db.prepare('SELECT COUNT(*) AS n FROM ai_invocations').get()).toEqual({ n: 0 })
  })

  it('404s an unknown delivery', async () => {
    const res = await request(appWith(db)).get('/rails/pr-deliveries/nope/packet')
    expect(res.status).toBe(404)
  })

  it('404s entirely when the feature flag is off (existing strip keeps working)', async () => {
    const id = mkOnReview()
    process.env.SPECRAILS_REVIEW_PACKET = 'false'
    const res = await request(appWith(db)).get(`/rails/pr-deliveries/${id}/packet`)
    expect(res.status).toBe(404)
  })

  it('still composes for a still-building delivery (no evidence yet)', async () => {
    const row = createPrDelivery(db, {
      railIndex: 1, loopId: 'l', railKey: '1-l', ticketIds: [2],
      baseBranch: 'main', loopName: 'L', originSurface: 'dashboard',
    })
    ghAvailable()
    const res = await request(appWith(db)).get(`/rails/pr-deliveries/${row.id}/packet`)
    expect(res.status).toBe(200)
    expect(res.body.packet.decision).toBe('building')
    expect(res.body.packet.evidenceUnavailable).toBe(true)
  })
})

describe('rails-router launch — revision of an undecided delivery', () => {
  let db: DbInstance
  beforeEach(() => {
    db = initDb(':memory:')
    mockExecRun.mockReset()
    mockRepoStatus.mockReset().mockResolvedValue('ok')
    mockLaunchIsolated.mockReset().mockResolvedValue(['run-new'])
    delete process.env.SPECRAILS_RAIL_DELIVER_PR
  })
  afterEach(() => { openProjectProcessAdmission('p1'); db.close() })

  /** A rail carrying tickets 1+2 whose delivery sits at on_review, undecided. */
  function mkOnReviewRail(ticketIds = [1, 2]): string {
    setRailTickets(db, 0, ticketIds)
    const row = createPrDelivery(db, {
      railIndex: 0, loopId: 'factory:implement', railKey: '0-factory:implement',
      ticketIds, baseBranch: 'main', loopName: 'Implement', originSurface: 'dashboard',
    })
    transitionDecision(db, row.id, 'building', 'on_review', {
      branches: ticketIds.map((id) => ({ ticketId: id, branch: `feat/${id}`, succeeded: true, finalSha: 'a'.repeat(40) })),
      implementationOutcome: 'succeeded', deliveryOutcome: 'ready', statusCode: 'ready_for_review',
    })
    return row.id
  }

  const launch = (body: Record<string, unknown>) =>
    request(appWith(db, { loopRunManager: { run: vi.fn(), cancel: vi.fn() }, desktopDb: initDesktopDb(':memory:') }))
      .post('/rails/0/launch').send(body)

  it('accepts a revision naming the active delivery with the full spec set', async () => {
    const id = mkOnReviewRail()
    const res = await launch({ revisionOfDeliveryId: id, revisionNote: 'make the button blue' })
    expect(res.status).toBe(202)
    expect(mockLaunchIsolated).toHaveBeenCalledWith(
      expect.objectContaining({
        revision: { ofDeliveryId: id, decision: 'on_review', note: 'make the button blue' },
      }),
    )
  })

  it('runs Implement for delivery changes by default, whatever the rail mode is', async () => {
    const id = mkOnReviewRail()
    setRailTickets(db, 0, [1, 2], 'implement') // rail mode would normally imply the full pipeline
    const res = await launch({ revisionOfDeliveryId: id, revisionNote: 'blue button' })
    expect(res.status).toBe(202)
    const call = mockLaunchIsolated.mock.calls[0][0] as { loopId: string; loopGraph: { nodes: Array<{ type: string; data?: { prompt?: string } }> } }
    expect(call.loopId).toBe('factory:implement')
    expect(call.loopGraph).toEqual(getFactoryLoop('factory:implement', (await probeCoreCapabilities()).capabilities)!.graph)
  })

  it('honors explicit Implement for delivery change requests', async () => {
    const id = mkOnReviewRail()
    const res = await launch({ revisionOfDeliveryId: id, revisionNote: 'x', loopId: 'factory:implement' })
    expect(res.status).toBe(202)
    expect(mockLaunchIsolated.mock.calls[0][0].loopId).toBe('factory:implement')
  })

  it('revises a delivery that released its rail on the delivery\'s frozen spec set (a local delivery ready for review)', async () => {
    const id = mkOnReviewRail([1, 2])
    // The real Core flow frees the slot once the delivery waits for review.
    setRailTickets(db, 0, [])
    const res = await launch({ revisionOfDeliveryId: id, revisionNote: 'make the badge blue' })
    expect(res.status).toBe(202)
    expect(mockLaunchIsolated).toHaveBeenCalledWith(expect.objectContaining({
      ticketIds: [1, 2],
      revision: { ofDeliveryId: id, decision: 'on_review', note: 'make the badge blue' },
    }))
    // The rail owns the revised specs again while the revision runs.
    expect(getRail(db, 0).ticketIds).toEqual([1, 2])
  })

  it('still refuses an empty-rail launch that names another delivery, or none', async () => {
    mkOnReviewRail([1, 2])
    setRailTickets(db, 0, [])
    expect((await launch({ revisionOfDeliveryId: 'some-other-id', revisionNote: 'x' })).status).toBe(400)
    expect((await launch({})).status).toBe(400)
    expect(mockLaunchIsolated).not.toHaveBeenCalled()
  })

  it('still 409s an ordinary launch while the delivery is undecided', async () => {
    mkOnReviewRail()
    const res = await launch({})
    expect(res.status).toBe(409)
    expect(res.body.error).toBe('pr_decision_pending')
  })

  it('rejects a revision naming a DIFFERENT delivery', async () => {
    mkOnReviewRail()
    const res = await launch({ revisionOfDeliveryId: 'some-other-id', revisionNote: 'tweak' })
    expect(res.status).toBe(409)
    expect(res.body.error).toBe('invalid_revision_target')
    expect(mockLaunchIsolated).not.toHaveBeenCalled()
  })

  it('rejects a revision covering only part of the delivery', async () => {
    const id = mkOnReviewRail([1, 2])
    // The rail is narrowed to one of the two covered specs.
    setRailTickets(db, 0, [1])
    const res = await launch({ revisionOfDeliveryId: id, revisionNote: 'tweak' })
    expect(res.status).toBe(409)
    expect(res.body.error).toBe('invalid_revision_target')
  })

  it('requires a note describing the change', async () => {
    const id = mkOnReviewRail()
    for (const note of [undefined, '', '   ']) {
      const res = await launch({ revisionOfDeliveryId: id, ...(note === undefined ? {} : { revisionNote: note }) })
      expect(res.status).toBe(400)
      expect(res.body.error).toBe('revision_note_required')
    }
  })

  it('refuses a saved Revision loop id: the alias is retired with Quick SDD', async () => {
    setRailTickets(db, 0, [1])
    const res = await launch({ loopId: 'factory:revision' })
    expect(res.status).toBe(400)
    expect(res.body).toMatchObject({ error: 'builtin_loop_retired', loopId: 'factory:revision' })
    expect(mockLaunchIsolated).not.toHaveBeenCalled()
  })

  it('refuses the revision loop id even for a real revision', async () => {
    const id = mkOnReviewRail()
    const res = await launch({ loopId: 'factory:revision', revisionOfDeliveryId: id, revisionNote: 'blue' })
    expect(res.status).toBe(400)
    expect(res.body.error).toBe('builtin_loop_retired')
  })

  it('kill switch off ⇒ byte-identical legacy guard (revision params ignored)', async () => {
    const id = mkOnReviewRail()
    process.env.SPECRAILS_DELIVERY_REVISIONS = 'false'
    try {
      const res = await launch({ revisionOfDeliveryId: id, revisionNote: 'make the button blue' })
      expect(res.status).toBe(409)
      expect(res.body.error).toBe('pr_decision_pending')
      expect(mockLaunchIsolated).not.toHaveBeenCalled()
    } finally {
      delete process.env.SPECRAILS_DELIVERY_REVISIONS
    }
  })

  it('rejects a malformed delivery id before touching the delivery', async () => {
    mkOnReviewRail()
    const res = await launch({ revisionOfDeliveryId: 'bad id!', revisionNote: 'tweak' })
    expect(res.status).toBe(400)
    expect(res.body.error).toBe('invalid_revision_target')
  })
})

describe('prDeliveryRevisionAllowed', () => {
  const snap = (over: Record<string, unknown> = {}) => ({
    id: 'del-1', decision: 'on_review', ticketIds: [1, 2], branches: [{ ticketId: 1, branch: 'feat/1', succeeded: true, finalSha: 'a'.repeat(40) }], ...over,
  }) as unknown as PrDeliverySnapshot

  it('allows the rail\'s active delivery with an exact ticket-set match', () => {
    expect(prDeliveryRevisionAllowed(snap(), 'del-1', [1, 2])).toBe(true)
    expect(prDeliveryRevisionAllowed(snap(), 'del-1', [2, 1])).toBe(true)
  })

  it('refuses a different id', () => {
    expect(prDeliveryRevisionAllowed(snap(), 'other', [1, 2])).toBe(false)
  })

  it('refuses a subset or a superset', () => {
    expect(prDeliveryRevisionAllowed(snap(), 'del-1', [1])).toBe(false)
    expect(prDeliveryRevisionAllowed(snap(), 'del-1', [1, 2, 3])).toBe(false)
  })

  it('refuses an empty ticket set', () => {
    expect(prDeliveryRevisionAllowed(snap(), 'del-1', [])).toBe(false)
  })

  it('refuses a terminal generation (history is not revisable)', () => {
    for (const decision of ['merged', 'discarded', 'superseded', 'completed']) {
      expect(prDeliveryRevisionAllowed(snap({ decision }), 'del-1', [1, 2])).toBe(false)
    }
  })

  it('rejects undelivered failed work, even when an old checkout or partial commit exists', () => {
    expect(prDeliveryRevisionAllowed(snap({ decision: 'implementation_failed', branches: [] }), 'del-1', [1, 2])).toBe(false)
    expect(prDeliveryRevisionAllowed(snap({ decision: 'pr_failed', branches: [{ branch: 'feat/failed', succeeded: false, finalSha: 'a'.repeat(40), implementationOutcome: 'failed', deliveryOutcome: 'blocked' }] }), 'del-1', [1, 2])).toBe(false)
    expect(prDeliveryRevisionAllowed(snap({ decision: 'implementation_failed', branch: 'feat/partial', deliverySha: 'a'.repeat(40), implementationOutcome: 'failed', deliveryOutcome: 'blocked', branches: [] }), 'del-1', [1, 2])).toBe(false)
    expect(prDeliveryRevisionAllowed(snap({ decision: 'pr_failed', branch: 'feat/published', deliverySha: 'a'.repeat(40), prUrl: 'https://github.com/org/repo/pull/1', prState: 'pr-created', implementationOutcome: 'failed', deliveryOutcome: 'blocked', branches: [] }), 'del-1', [1, 2])).toBe(true)
  })

  it('allows every non-terminal decision, including a PR already created', () => {
    for (const decision of ['on_review', 'pr_draft', 'pr_ready', 'no_changes', 'pr_failed', 'implementation_failed']) {
      expect(prDeliveryRevisionAllowed(snap({ decision }), 'del-1', [1, 2])).toBe(true)
    }
  })
})

// ─── baseBranch (premium-milestone-progress: stacked chunk launches) ─────────
describe('POST /rails/:i/launch — baseBranch', () => {
  let db: DbInstance
  let desktopDb: DbInstance
  beforeEach(() => {
    db = initDb(':memory:')
    desktopDb = initDesktopDb(':memory:')
    setRailTickets(db, 0, [1, 2], 'loop')
  })
  afterEach(() => { openProjectProcessAdmission('p1'); db.close(); desktopDb.close() })
  const launchApp = () => appWith(db, {
    desktopDb,
    loopRunManager: { run: vi.fn().mockResolvedValue({ runId: 'r', outcome: 'success', iterations: 1, totalCostUsd: 0 }), cancel: vi.fn() },
    getTicketSpec: () => ({ title: 'T', description: 'D' }),
  })

  it('rejects a malformed branch name before touching git', async () => {
    mockRepoStatus.mockResolvedValue('ok')
    const res = await request(launchApp()).post('/rails/0/launch').send({ loopId: 'factory:implement', baseBranch: 'bad name' })
    expect(res.status).toBe(400)
    expect(res.body.error).toBe('invalid_base_branch')
    expect(mockLaunchIsolated).not.toHaveBeenCalled()
  })

  it('rejects a branch that does not resolve locally', async () => {
    mockRepoStatus.mockResolvedValue('ok')
    const spy = vi.spyOn(defaultGitRunner, 'run').mockResolvedValue({ code: 128, stdout: '', stderr: 'fatal' })
    try {
      const res = await request(launchApp()).post('/rails/0/launch').send({ loopId: 'factory:implement', baseBranch: 'feat/missing' })
      expect(res.status).toBe(400)
      expect(res.body.error).toBe('invalid_base_branch')
      expect(spy).toHaveBeenCalledWith(['rev-parse', '--verify', '--quiet', 'refs/heads/feat/missing'], '/repo')
      expect(mockLaunchIsolated).not.toHaveBeenCalled()
    } finally { spy.mockRestore() }
  })

  it('threads a resolvable base branch into launchIsolatedRail', async () => {
    mockRepoStatus.mockResolvedValue('ok')
    mockLaunchIsolated.mockResolvedValue(['run-1'])
    const spy = vi.spyOn(defaultGitRunner, 'run').mockResolvedValue({ code: 0, stdout: 'abc\n', stderr: '' })
    try {
      const res = await request(launchApp()).post('/rails/0/launch').send({ loopId: 'factory:implement', baseBranch: 'feat/1-implement-3-tickets' })
      expect(res.status).toBe(202)
      expect(mockLaunchIsolated).toHaveBeenCalledWith(expect.objectContaining({ baseBranch: 'feat/1-implement-3-tickets' }))
    } finally { spy.mockRestore() }
  })

  it.each([{ loopId: 'factory:batch' }, { mode: 'batch-implement' }, { mode: 'batch' }])('runs the removed Batch input %o as the Implement factory loop', async (body) => {
    mockRepoStatus.mockResolvedValue('ok')
    mockLaunchIsolated.mockResolvedValue(['run-1'])
    const res = await request(launchApp()).post('/rails/0/launch').send(body)
    expect(res.status).toBe(202)
    expect(mockLaunchIsolated).toHaveBeenCalledWith(expect.objectContaining({ loopId: 'factory:implement' }))
  })

  it('a launch without baseBranch passes none (byte-identical legacy)', async () => {
    mockRepoStatus.mockResolvedValue('ok')
    mockLaunchIsolated.mockResolvedValue(['run-1'])
    await request(launchApp()).post('/rails/0/launch').send({ loopId: 'factory:implement' })
    const call = mockLaunchIsolated.mock.calls[0][0] as Record<string, unknown>
    expect('baseBranch' in call).toBe(false)
  })

  it('requires isolation: an unavailable worktree setup refuses rather than silently launching shared', async () => {
    mockRepoStatus.mockResolvedValue('no-commits')
    const res = await request(launchApp()).post('/rails/0/launch').send({ loopId: 'factory:implement', baseBranch: 'feat/x' })
    expect(res.status).toBe(400)
    expect(res.body.error).toBe('base_branch_requires_isolation')
    expect(mockLaunchIsolated).not.toHaveBeenCalled()
  })
})

// ── mission-rail-cards: shared-cwd run card + rail availability ───────────────
import { setAgentChatManager } from '../../missions/runtime/agent-chat-registry'
import type { AgentChatManager } from '../../missions/runtime/agent-chat-manager'

describe('rails-router mission run cards (shared-cwd launches, loops on)', () => {
  let db: DbInstance
  let desktopDb: DbInstance
  const saved = process.env.SPECRAILS_LOOPS_SECTION
  beforeEach(() => {
    db = initDb(':memory:')
    desktopDb = initDesktopDb(':memory:')
    delete process.env.SPECRAILS_LOOPS_SECTION
  })
  afterEach(() => {
    setAgentChatManager(null)
    db.close(); desktopDb.close()
    if (saved === undefined) delete process.env.SPECRAILS_LOOPS_SECTION; else process.env.SPECRAILS_LOOPS_SECTION = saved
  })

  const fakeAgentChat = () => {
    const postPrDecisionCard = vi.fn()
    const updatePrDecisionCard = vi.fn()
    const postRunFailureRow = vi.fn().mockReturnValue('row')
    const startSystemTurn = vi.fn().mockResolvedValue('started')
    setAgentChatManager({ postPrDecisionCard, updatePrDecisionCard, postRunFailureRow, startSystemTurn } as unknown as AgentChatManager)
    return { postPrDecisionCard, updatePrDecisionCard, postRunFailureRow, startSystemTurn }
  }

  it('a tagged no-git launch posts a run card at launch and settles it as completed (no delivery phase)', async () => {
    const m = fakeAgentChat()
    setRailTickets(db, 0, [1, 2], 'implement')
    const railLoopRuns = new Map<string, { railIndex: number; ticketIds: number[]; originConversationId?: string }>()
    const run = vi.fn().mockImplementation(async (req: { runId: string }) => ({ runId: req.runId, outcome: 'success', iterations: 1, totalCostUsd: 0 }))
    const app = appWith(db, { desktopDb, railLoopRuns, loopRunManager: { run, cancel: vi.fn() }, getTicketSpec: (id: number) => ({ id, title: `T${id}`, description: 'D' }) })
    const res = await request(app).post('/rails/0/launch').send({ loopId: 'factory:implement', originConversationId: 'conv-1', originSurface: 'agent-chat' })
    expect(res.status).toBe(202)
    expect(res.body.isolationUnavailable).toBe('no-git')
    expect(res.body.runIds).toEqual(res.body.loopRunIds)
    const runId = res.body.loopRunIds[0] as string
    expect(m.postPrDecisionCard).toHaveBeenCalledWith('conv-1', expect.objectContaining({
      prDeliveryId: `run:${runId}`, hasDelivery: false, phase: 'running', decision: 'building', railIndex: 0, ticketIds: [1, 2], runIds: [runId], projectId: 'p1',
    }))
    await vi.waitFor(() => expect(m.updatePrDecisionCard).toHaveBeenCalled())
    expect(m.updatePrDecisionCard).toHaveBeenLastCalledWith('conv-1', expect.objectContaining({ prDeliveryId: `run:${runId}`, decision: 'completed', phase: 'settled', hasDelivery: false }))
    expect(m.postRunFailureRow).not.toHaveBeenCalled()
    expect(m.startSystemTurn).not.toHaveBeenCalled()
  })

  it('a tagged no-git launch that fails fires the failure trigger (card + row + briefing turn)', async () => {
    const m = fakeAgentChat()
    setRailTickets(db, 1, [5], 'implement')
    const run = vi.fn().mockImplementation(async (req: { runId: string }) => ({ runId: req.runId, outcome: 'failed', stallReason: 'provider_limit', iterations: 1, totalCostUsd: 0 }))
    const app = appWith(db, { desktopDb, loopRunManager: { run, cancel: vi.fn() }, getTicketSpec: (id: number) => ({ id, title: `T${id}`, description: 'D' }) })
    const res = await request(app).post('/rails/1/launch').send({ loopId: 'factory:implement', originConversationId: 'conv-2', originSurface: 'agent-chat' })
    expect(res.status).toBe(202)
    const runId = res.body.loopRunIds[0] as string
    await vi.waitFor(() => expect(m.startSystemTurn).toHaveBeenCalledTimes(1))
    expect(m.updatePrDecisionCard).toHaveBeenLastCalledWith('conv-2', expect.objectContaining({
      prDeliveryId: `run:${runId}`, decision: 'implementation_failed', runtime: expect.objectContaining({ failure: expect.objectContaining({ code: 'provider_limit' }) }),
    }))
    expect(m.postRunFailureRow).toHaveBeenCalledWith('conv-2', expect.objectContaining({ runId, railIndex: 1, code: 'provider_limit', ticketIds: [5] }))
    expect(m.startSystemTurn.mock.calls[0][1]).toContain('#5 — T5')
    expect(m.startSystemTurn.mock.calls[0][1]).toContain('usage or rate limit')
  })

  it('an engine crash (rejected run promise) also reaches the trigger with the error detail', async () => {
    const m = fakeAgentChat()
    setRailTickets(db, 0, [1], 'implement')
    const run = vi.fn().mockRejectedValue(new Error('spawn ENOENT'))
    const app = appWith(db, { desktopDb, loopRunManager: { run, cancel: vi.fn() } })
    const res = await request(app).post('/rails/0/launch').send({ loopId: 'factory:implement', originConversationId: 'conv-3' })
    expect(res.status).toBe(202)
    await vi.waitFor(() => expect(m.postRunFailureRow).toHaveBeenCalled())
    expect(m.postRunFailureRow.mock.calls[0][1]).toMatchObject({ code: 'implementation_failed', detail: 'spawn ENOENT' })
  })

  it('an untagged (dashboard) no-git launch posts nothing to any mission', async () => {
    const m = fakeAgentChat()
    setRailTickets(db, 0, [1], 'implement')
    const run = vi.fn().mockImplementation(async (req: { runId: string }) => ({ runId: req.runId, outcome: 'failed', iterations: 1, totalCostUsd: 0 }))
    const app = appWith(db, { desktopDb, loopRunManager: { run, cancel: vi.fn() } })
    expect((await request(app).post('/rails/0/launch').send({ loopId: 'factory:implement' })).status).toBe(202)
    await new Promise((r) => setTimeout(r, 30))
    expect(m.postPrDecisionCard).not.toHaveBeenCalled()
    expect(m.updatePrDecisionCard).not.toHaveBeenCalled()
    expect(m.startSystemTurn).not.toHaveBeenCalled()
  })

  it('records the origin conversation on the in-memory rail run meta', async () => {
    fakeAgentChat()
    setRailTickets(db, 0, [1], 'implement')
    const railLoopRuns = new Map<string, { railIndex: number; ticketIds: number[]; originConversationId?: string }>()
    const run = vi.fn().mockReturnValue(new Promise(() => { /* never settles */ }))
    const app = appWith(db, { desktopDb, railLoopRuns, loopRunManager: { run, cancel: vi.fn() } })
    const res = await request(app).post('/rails/0/launch').send({ loopId: 'factory:implement', originConversationId: 'conv-9' })
    expect(res.status).toBe(202)
    expect(railLoopRuns.get(res.body.loopRunIds[0])).toMatchObject({ railIndex: 0, originConversationId: 'conv-9' })
  })
})

describe('rails-router GET / — availability (mission-rail-cards)', () => {
  let db: DbInstance
  beforeEach(() => { db = initDb(':memory:') })
  afterEach(() => { db.close() })

  it('free / busy / pending_decision per rail', async () => {
    setRailTickets(db, 1, [1], 'implement')
    createLoopRun(db, { id: 'run-1', projectId: 'p1', loopId: 'factory:implement', loopName: 'Implement', railIndex: 1, ticketId: 1, provider: 'claude', model: 'opus', iterationLimit: 3, startedAt: new Date().toISOString() })
    const railLoopRuns = new Map([['run-1', { railIndex: 1, ticketIds: [1] }]])
    createPrDelivery(db, { railIndex: 2, railKey: '2-factory:implement', ticketIds: [3], baseBranch: 'main', loopName: 'Implement', originSurface: 'dashboard', originConversationId: null } as never)
    const res = await request(appWith(db, { railLoopRuns })).get('/rails')
    expect(res.status).toBe(200)
    const byIndex = Object.fromEntries(res.body.rails.map((r: { railIndex: number; availability: string }) => [r.railIndex, r.availability]))
    expect(byIndex).toEqual({ 0: 'free', 1: 'busy', 2: 'pending_decision' })
  })
})

describe('rails-router launch — daily budget guard (rail-loop-budget-guard)', () => {
  let db: DbInstance, desktopDb: DbInstance, projectPath: string
  const savedLoops = process.env.SPECRAILS_LOOPS_SECTION
  const savedPr = process.env.SPECRAILS_RAIL_DELIVER_PR
  const rejection = {
    error: 'daily_budget_exceeded', scope: 'desktop', budgetUsd: 10, spentUsd: 12.5,
    resetsAt: '2026-10-22T00:00:00.000Z', detail: 'over', action: 'raise it',
  }
  const loopGraph = (): LoopGraph => ({
    nodes: [
      { id: 's', type: 'start', position: { x: 0, y: 0 } },
      { id: 'ai', type: 'ai-step', position: { x: 0, y: 1 }, data: { prompt: 'Implement {{spec.title}}' } },
      { id: 'e', type: 'end', position: { x: 0, y: 2 } },
    ],
    edges: [{ id: 'e1', source: 's', target: 'ai' }, { id: 'e2', source: 'ai', target: 'e' }],
    config: { maxIterations: 5, timeoutMinutes: 20 },
  })

  beforeEach(() => {
    db = initDb(':memory:'); desktopDb = initDesktopDb(':memory:')
    projectPath = fs.mkdtempSync(path.join(os.tmpdir(), 'rail-budget-'))
    delete process.env.SPECRAILS_LOOPS_SECTION; delete process.env.SPECRAILS_RAIL_DELIVER_PR
  })
  afterEach(() => {
    vi.restoreAllMocks()
    db.close(); desktopDb.close(); fs.rmSync(projectPath, { recursive: true, force: true })
    if (savedLoops === undefined) delete process.env.SPECRAILS_LOOPS_SECTION; else process.env.SPECRAILS_LOOPS_SECTION = savedLoops
    if (savedPr === undefined) delete process.env.SPECRAILS_RAIL_DELIVER_PR; else process.env.SPECRAILS_RAIL_DELIVER_PR = savedPr
  })

  it('409s a loop launch with the budget detail and spawns nothing', async () => {
    const loop = createLoop(desktopDb, { id: 'loop-b', name: 'Ship', graph: loopGraph() })
    publishLoop(desktopDb, loop.id)
    setRailTickets(db, 0, [7], 'loop')
    const run = vi.fn(), railLoopRuns = new Map<string, { railIndex: number; ticketIds: number[] }>()
    const gate = vi.fn(() => rejection)
    const res = await request(appWith(db, { desktopDb, railLoopRuns, loopRunManager: { run, cancel: vi.fn() },
      getTicketSpec: () => ({ title: 'T', description: 'D' }), dailyBudgetRejection: gate }))
      .post('/rails/0/launch').send({ mode: 'loop', loopId: loop.id })
    expect(res.status).toBe(409)
    expect(res.body).toEqual(rejection)
    expect(gate).toHaveBeenCalledTimes(1)
    expect(run).not.toHaveBeenCalled(); expect(mockLaunchIsolated).not.toHaveBeenCalled()
    expect(railLoopRuns.size).toBe(0)
    expect(db.prepare('SELECT count(*) AS n FROM loop_runs').get()).toEqual({ n: 0 })
  })

  it('launches unchanged when no budget is exhausted (gate returns null) or no gate is bound', async () => {
    const loop = createLoop(desktopDb, { id: 'loop-ok', name: 'Ship', graph: loopGraph() })
    publishLoop(desktopDb, loop.id)
    setRailTickets(db, 0, [7], 'loop')
    const run = vi.fn().mockResolvedValue({ runId: 'rid', outcome: 'success', iterations: 1, totalCostUsd: 0 })
    const gate = vi.fn(() => null)
    const ok = await request(appWith(db, { desktopDb, loopRunManager: { run, cancel: vi.fn() },
      getTicketSpec: () => ({ title: 'T', description: 'D' }), dailyBudgetRejection: gate }))
      .post('/rails/0/launch').send({ mode: 'loop', loopId: loop.id })
    expect(ok.status).toBe(202)
    expect(gate).toHaveBeenCalledTimes(1)
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('409s a source-bound relaunch before resolving or allocating anything', async () => {
    mockRepoStatus.mockResolvedValue('ok')
    mockLaunchIsolated.mockResolvedValue(['new-run'])
    const row = createPrDelivery(db, { railIndex: 0, railKey: '0-quick', ticketIds: [4], baseBranch: 'main',
      loopId: 'factory:implement', loopName: 'Quick', originSurface: 'agent-chat', originConversationId: 'mission-1' })
    transitionDecision(db, row.id, 'building', 'implementation_failed', { implementationOutcome: 'failed', deliveryOutcome: 'blocked', statusCode: 'implementation_failed' })
    const res = await request(appWith(db, { desktopDb, projectPath, loopRunManager: { run: vi.fn(), cancel: vi.fn() },
      getTicketSpec: id => ({ title: `Spec ${id}`, description: 'Fix' }), dailyBudgetRejection: () => rejection }))
      .post('/rails/0/relaunch').send({ sourceId: row.id })
    expect(res.status).toBe(409)
    expect(res.body.error).toBe('daily_budget_exceeded')
    expect(mockLaunchIsolated).not.toHaveBeenCalled()
    expect(getPrDelivery(db, row.id)?.decision).toBe('implementation_failed')
  })

  it('409s the legacy QueueManager launch too (loops off) without enqueueing', async () => {
    process.env.SPECRAILS_LOOPS_SECTION = 'false'
    setRailTickets(db, 0, [1])
    const enqueue = vi.fn()
    const res = await request(appWith(db, { queueManager: { enqueue }, dailyBudgetRejection: () => rejection }))
      .post('/rails/0/launch').send({ mode: 'implement' })
    expect(res.status).toBe(409)
    expect(res.body).toMatchObject({ error: 'daily_budget_exceeded', scope: 'desktop', budgetUsd: 10, spentUsd: 12.5 })
    expect(enqueue).not.toHaveBeenCalled()
  })
})

describe('rails-router launch — review WIP limit (review-wip-limit)', () => {
  let db: DbInstance, desktopDb: DbInstance
  let limit: number | null
  beforeEach(() => {
    db = initDb(':memory:'); desktopDb = initDesktopDb(':memory:')
    limit = 2
    mockExecRun.mockReset()
    mockRepoStatus.mockReset().mockResolvedValue('ok')
    mockLaunchIsolated.mockReset().mockResolvedValue(['run-new'])
    delete process.env.SPECRAILS_RAIL_DELIVER_PR
  })
  afterEach(() => { openProjectProcessAdmission('p1'); db.close(); desktopDb.close() })

  function delivery(railIndex: number, ticketIds: number[], decision: 'building' | 'on_review' | 'implementation_failed' = 'on_review'): string {
    setRailTickets(db, railIndex, ticketIds)
    const row = createPrDelivery(db, {
      railIndex, loopId: 'factory:implement', railKey: `${railIndex}-factory:implement`,
      ticketIds, baseBranch: 'main', loopName: 'Implement', originSurface: 'dashboard',
    })
    if (decision === 'on_review') {
      transitionDecision(db, row.id, 'building', 'on_review', {
        branches: ticketIds.map((id) => ({ ticketId: id, branch: `feat/${id}`, succeeded: true, finalSha: 'a'.repeat(40) })),
        implementationOutcome: 'succeeded', deliveryOutcome: 'ready', statusCode: 'ready_for_review',
      })
    } else if (decision === 'implementation_failed') {
      transitionDecision(db, row.id, 'building', 'implementation_failed', { implementationOutcome: 'failed', deliveryOutcome: 'blocked', statusCode: 'implementation_failed' })
    }
    return row.id
  }

  const app = () => appWith(db, {
    loopRunManager: { run: vi.fn(), cancel: vi.fn() }, desktopDb,
    getTicketSpec: (id) => ({ title: `Spec ${id}`, description: 'Fix' }),
    reviewWipGate: createReviewWipGate({ db, readLimit: () => limit }),
  })

  it('409s a new delivery at the limit with the pending list, spawning nothing; deciding one frees the slot', async () => {
    const first = delivery(1, [11])
    delivery(2, [12, 13])
    setRailTickets(db, 0, [1])
    const refused = await request(app()).post('/rails/0/launch').send({})
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({ error: 'review_wip_limit_reached', limit: 2 })
    expect(refused.body.pending.map((p: { railIndex: number; ticketIds: number[] }) => [p.railIndex, p.ticketIds])).toEqual([[1, [11]], [2, [12, 13]]])
    expect(refused.body.pending[0]).toEqual({ deliveryId: first, railIndex: 1, ticketIds: [11], since: expect.stringMatching(/Z$/) })
    expect(mockLaunchIsolated).not.toHaveBeenCalled()

    transitionDecision(db, first, 'on_review', 'discarded', { statusCode: 'discarded' })
    const admitted = await request(app()).post('/rails/0/launch').send({})
    expect(admitted.status).toBe(202)
    expect(mockLaunchIsolated).toHaveBeenCalledTimes(1)
  })

  it('counts running (building) deliveries and ignores failed ones', async () => {
    delivery(1, [11], 'building')
    delivery(2, [12], 'implementation_failed')
    limit = 1
    setRailTickets(db, 0, [1])
    const res = await request(app()).post('/rails/0/launch').send({})
    expect(res.status).toBe(409)
    expect(res.body.pending).toHaveLength(1)
    limit = 2
    expect((await request(app()).post('/rails/0/launch').send({})).status).toBe(202)
  })

  it('lets a revision of an undecided delivery through at the limit (continuation adds no review work)', async () => {
    const id = delivery(0, [1, 2])
    delivery(1, [11])
    const res = await request(app()).post('/rails/0/launch').send({ revisionOfDeliveryId: id, revisionNote: 'make it blue' })
    expect(res.status).toBe(202)
    expect(mockLaunchIsolated).toHaveBeenCalledWith(expect.objectContaining({ revision: expect.objectContaining({ ofDeliveryId: id }) }))
  })

  it('lets a Relaunch of a recorded delivery through the gate at the limit', async () => {
    delivery(1, [11])
    delivery(2, [12])
    const failed = delivery(0, [4], 'implementation_failed')
    const res = await request(app()).post('/rails/0/relaunch').send({ sourceId: failed })
    expect(res.body.error).not.toBe('review_wip_limit_reached')
  })

  it('a launch on a rail that still owns an undecided delivery is never counted as new work', async () => {
    delivery(0, [1])
    delivery(1, [11])
    const res = await request(app()).post('/rails/0/launch').send({})
    // Not a review WIP refusal: the rail's own pending decision answers first.
    expect(res.status).toBe(409)
    expect(res.body.error).toBe('pr_decision_pending')
  })

  it('launches unchanged without a limit', async () => {
    limit = null
    delivery(1, [11]); delivery(2, [12]); delivery(3, [13])
    setRailTickets(db, 0, [1])
    expect((await request(app()).post('/rails/0/launch').send({})).status).toBe(202)
  })

  it('holds a slot for an in-flight launch so parallel launches cannot overshoot', async () => {
    limit = 1
    setRailTickets(db, 0, [1]); setRailTickets(db, 1, [2])
    let finish!: (ids: string[]) => void
    mockLaunchIsolated.mockImplementationOnce(() => new Promise<string[]>((resolve) => { finish = resolve }))
    const server = app()
    const firstLaunch = request(server).post('/rails/0/launch').send({}).then((r) => r)
    await vi.waitFor(() => expect(mockLaunchIsolated).toHaveBeenCalledTimes(1))
    const second = await request(server).post('/rails/1/launch').send({})
    expect(second.status).toBe(409)
    expect(second.body.error).toBe('review_wip_limit_reached')
    finish(['run-a'])
    expect((await firstLaunch).status).toBe(202)
    // The answered launch released its reservation (it wrote no row in this stub).
    expect((await request(server).post('/rails/1/launch').send({})).status).toBe(202)
  })

  it('GET /rails reports the limit and the pending deliveries', async () => {
    delivery(1, [11])
    const res = await request(app()).get('/rails')
    expect(res.body.reviewWip).toMatchObject({ limit: 2, reached: false, pending: [{ railIndex: 1, ticketIds: [11] }] })
  })
})

describe('rails-router GET / — optional paging (limit + cursor)', () => {
  let db: DbInstance
  beforeEach(() => { db = initDb(':memory:') })

  it('keeps the default response unpaged and pages with an opaque cursor when limit is passed', async () => {
    const { createRail, getRails } = await import('./rails-store')
    while (getRails(db).length < 5) createRail(db, null)
    const railJobs = new Map([['job-a', { railIndex: 0, mode: 'implement' }], ['job-b', { railIndex: 3, mode: 'implement' }]])
    const app = appWith(db, { railJobs })
    const all = await request(app).get('/rails')
    expect(all.body.rails).toHaveLength(5)
    expect(all.body).not.toHaveProperty('nextCursor')
    expect(all.body).not.toHaveProperty('total')

    const first = await request(app).get('/rails?limit=2')
    expect(first.status).toBe(200)
    expect(first.body.rails.map((rail: { railIndex: number }) => rail.railIndex)).toEqual([0, 1])
    expect(first.body).toMatchObject({ total: 5, offset: 0, limit: 2, nextOffset: 2 })
    expect(Object.keys(first.body.activeJobs)).toEqual(['0'])
    const second = await request(app).get(`/rails?limit=2&cursor=${first.body.nextCursor}`)
    expect(second.body.rails.map((rail: { railIndex: number }) => rail.railIndex)).toEqual([2, 3])
    expect(Object.keys(second.body.activeJobs)).toEqual(['3'])
    const last = await request(app).get(`/rails?limit=2&cursor=${second.body.nextCursor}`)
    expect(last.body.rails).toHaveLength(1)
    expect(last.body.nextCursor).toBeNull()
  })

  it('rejects a malformed cursor with 400 invalid_cursor', async () => {
    const res = await request(appWith(db, {})).get('/rails?limit=2&cursor=not-a-cursor')
    expect(res.status).toBe(400)
    expect(res.body.error).toBe('invalid_cursor')
  })
})
