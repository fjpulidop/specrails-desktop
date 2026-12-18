import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'

const planCalls = vi.hoisted(() => [] as Array<{ conversationId: string; step: unknown }>)
vi.mock('./modules/missions/runtime/mission-plan', async (load) => ({
  ...(await load<typeof import('./modules/missions/runtime/mission-plan')>()),
  delegatedStepChanged: (conversationId: string, step: unknown) => { planCalls.push({ conversationId, step }); if (conversationId === 'boom') throw new Error('plan') },
}))

import { RUN_TITLE_MAX, delegatedStepRunName, CHECKPOINT_MIN_FILES, CHECKPOINT_MIN_INTERVAL_MS, CHECKPOINT_MIN_LINES, CHECKPOINT_STEP, carryDerivationRecords, createSpecSync, integrateAcrossRepositories, stepExecutionManifest, type StepCompanion, notifyPlanOfStep, orchestratorSafePoint, openDelegatedSteps, recheckRenewalOnSettled, type OrchestratorActivity, type SpecSyncDeps, type SpecSyncStatus } from './project-context-delegation'
import type { DelegatedStep } from './modules/delegation'
import { preHandOffChecksOf, specHealthOf } from './modules/loops/runtime/loop-spec-sync-recipe'

const activity = (live: { turn?: boolean; backgroundTurn?: boolean; liveSubagents?: number }, session: string | null = 'flow:f1:g2'): OrchestratorActivity => ({
  renewalSession: () => (session ? { coreSessionId: session } : null),
  renewalLiveWork: vi.fn(() => ({ turn: false, backgroundTurn: false, liveSubagents: 0, ...live })),
})
const never = () => false

describe('delegated steps and the orchestrator\'s session', () => {
  it('integrates on the CURRENT session only: a renewed session\'s old cursor never holds a step back', () => {
    const current = activity({})
    // The fallback (every cursor of the conversation) would still show the closed session busy.
    const staleCursor = () => ({ residentPhase: 'turn', liveSubagents: 0 })
    expect(orchestratorSafePoint('c1', false, current, staleCursor, never)).toEqual({ safe: true })
    expect(current.renewalLiveWork).toHaveBeenCalledWith('c1', 'flow:f1:g2')
  })

  it('waits for live sub-agents and a working orchestrator, unless it waits in specrails_wait or asked itself', () => {
    expect(orchestratorSafePoint('c1', true, activity({ liveSubagents: 1 }), () => null, never)).toEqual({ safe: false, waitingFor: 'subagents' })
    expect(orchestratorSafePoint('c1', false, activity({ turn: true }), () => null, never)).toEqual({ safe: false, waitingFor: 'orchestrator' })
    expect(orchestratorSafePoint('c1', false, activity({ backgroundTurn: true }), () => null, never)).toEqual({ safe: false, waitingFor: 'orchestrator' })
    expect(orchestratorSafePoint('c1', false, activity({ turn: true }), () => null, (id) => id === 'c1')).toEqual({ safe: true })
    expect(orchestratorSafePoint('c1', true, activity({ turn: true }), () => null, never)).toEqual({ safe: true })
    // Without the mission manager: the projection of every cursor.
    expect(orchestratorSafePoint('c1', false, null, () => ({ residentPhase: 'idle', liveSubagents: 0 }), never)).toEqual({ safe: true })
    expect(orchestratorSafePoint('c1', false, activity({}, null), () => ({ residentPhase: 'turn', liveSubagents: 0 }), never)).toEqual({ safe: false, waitingFor: 'orchestrator' })
  })

  it('a settled step re-checks its mission\'s pending session renewal', () => {
    const renewal = { recheck: vi.fn() }
    recheckRenewalOnSettled({ conversationId: 'c1' }, renewal)
    expect(renewal.recheck).toHaveBeenCalledWith('c1', 'step-settled')
    recheckRenewalOnSettled({ conversationId: null }, renewal)
    recheckRenewalOnSettled({ conversationId: 'c1' }, null)
    renewal.recheck.mockImplementationOnce(() => { throw new Error('disposed') })
    expect(() => recheckRenewalOnSettled({ conversationId: 'c1' }, renewal)).not.toThrow()
    expect(renewal.recheck).toHaveBeenCalledTimes(2)
  })

  it('lists an Intent\'s open steps for a session handoff', () => {
    const step = (id: string, state: DelegatedStep['state']) => ({ id, planStep: `Step ${id}`, state }) as DelegatedStep
    const list = vi.fn(() => [step('a', 'running'), step('b', 'integrated'), step('c', 'budget_exhausted')])
    const ctx = { project: { slug: 'shop' }, delegation: { list } } as never
    expect(openDelegatedSteps(ctx, 'f1')).toEqual([{ ref: 'step:shop/a', step: 'Step a', state: 'running' }, { ref: 'step:shop/c', step: 'Step c', state: 'budget_exhausted' }])
    expect(list).toHaveBeenCalledWith({ parent: { kind: 'intent', flowId: 'f1' } })
    expect(openDelegatedSteps(undefined, 'f1')).toEqual([])
  })

  it('a step\'s state change reaches its mission\'s plan (Specrails overlay) with its ref; no mission, nothing; never throws', () => {
    planCalls.length = 0
    notifyPlanOfStep({ id: 'd1', conversationId: 'c1', planStep: '[step 2] Postures', state: 'running' }, 'app', '2026-12-12T10:00:00Z')
    expect(planCalls).toEqual([{ conversationId: 'c1', step: { id: 'd1', step: '[step 2] Postures', state: 'running', at: '2026-12-12T10:00:00Z', ref: 'step:app/d1' } }])
    notifyPlanOfStep({ id: 'd2', conversationId: null, planStep: 'x', state: 'running' }, 'app')
    expect(planCalls).toHaveLength(1)
    expect(() => notifyPlanOfStep({ id: 'd3', conversationId: 'boom', planStep: 'x', state: 'failed' }, 'app')).not.toThrow()
  })
})

describe('the living spec and the pre-hand-off of an Intent', () => {
  const NOW = Date.parse('2026-12-14T10:00:00Z')
  const step = (id: string, role: 'scribe' | 'preflight', state: DelegatedStep['state'], minutesAgo = 10, over: Partial<DelegatedStep> = {}) =>
    ({ id, role, state, runId: `run-${id}`, costUsd: 0.4, result: null, createdAt: new Date(NOW - minutesAgo * 60_000).toISOString(), updatedAt: new Date(NOW).toISOString(),
      finishedAt: state === 'integrated' ? new Date(NOW - minutesAgo * 60_000 + 90_000).toISOString() : null, ...over }) as DelegatedStep
  const derivation = { baseSha: 'b'.repeat(40), changeId: null, since: '2026-12-14T08:00:00Z' }
  const HEALTH = specHealthOf({
    derive: { change: 'dunes', adopted: false, derivation: { files: 4, explained: 4, unexplainedFiles: [], decisions: 2, decisionsAccounted: 2, unaccountedDecisions: [], requirementsAdded: 2, requirementsModified: 0 } },
    trace: { requirements: { touched: 2, tagged: 1, untested: [{ id: 'route/gates', name: 'Gates' }] }, counts: { unknownTagsChanged: 0 } },
  })!
  const FAILED = preHandOffChecksOf('fail', { candidateHash: 'c1', summary: '1 of 2 commands failed', commands: [
    { command: 'npm', args: ['test'], exitCode: 0, durationMs: 1300 },
    { command: 'npm', args: ['run', 'test:e2e'], exitCode: 1, durationMs: 85_000, failureSummary: ['Error: element(s) not found', 'at smoke.spec.ts:512'] },
  ] })!
  function make(over: Partial<SpecSyncDeps> & { list?: DelegatedStep[] } = {}) {
    const list = over.list ?? []
    const announced: Array<{ flowId: string; status: SpecSyncStatus }> = []
    const sent: Array<{ conversationId: string; text: string }> = []
    const deps: SpecSyncDeps = {
      slug: 'game',
      parent: () => ({ active: true, derivation, conversationId: 'c1' }),
      scribeOn: () => true,
      steps: () => list,
      supported: async () => true,
      delegate: vi.fn(async (_flowId, role, name) => { const started = step(`new${list.length}`, role, 'queued', 0, { runId: null, ...(name ? { planStep: name } : {}) }); list.push(started); return started }),
      stop: vi.fn(async (id: string) => { const open = list.find((candidate) => candidate.id === id); if (open) open.state = 'cancelled' }),
      now: () => NOW,
      health: vi.fn(async (runId: string) => (runId === 'run-nohealth' ? null : HEALTH)),
      checks: vi.fn(async () => FAILED),
      announce: (flowId, _conversationId, status) => { announced.push({ flowId, status }) },
      send: async (conversationId, text) => { sent.push({ conversationId, text }) },
      ...over,
    }
    return { service: createSpecSync(deps), deps, announced, sent, list }
  }

  it('starts a pre-hand-off or a spec sync on request, each as its own role, and tells the surfaces', async () => {
    const pre = make()
    expect(await pre.service.check('f1')).toEqual({ started: true, step: 'step:game/new0' })
    expect(pre.deps.delegate).toHaveBeenCalledWith('f1', 'preflight', undefined)
    await vi.waitFor(() => expect(pre.announced.at(-1)?.status).toMatchObject({ checking: true, state: 'syncing' }))
    const only = make({ scribeOn: () => false })
    expect((await only.service.sync('f1')).started).toBe(true)
    expect(only.deps.delegate).toHaveBeenCalledWith('f1', 'scribe', undefined)
    // With the scribe off a pre-hand-off checks only: the spec is not being written.
    const plain = make({ scribeOn: () => false })
    await plain.service.check('f1')
    expect(await plain.service.status('f1')).toMatchObject({ checking: true, state: 'never', enabled: false })
  })

  it('runs one at a time, and refuses what it cannot do: an Intent that is not active, a parent that is no Intent session, a Core without it', async () => {
    expect(await make({ list: [step('a', 'scribe', 'running', 1)] }).service.check('f1')).toEqual({ started: false, reason: 'already_running', step: 'step:game/a' })
    expect(await make({ list: [step('a', 'preflight', 'verifying', 1)] }).service.sync('f1')).toEqual({ started: false, reason: 'already_running', step: 'step:game/a' })
    expect(await make({ parent: () => null }).service.check('f1')).toEqual({ started: false, reason: 'intent_not_active' })
    expect(await make({ parent: () => ({ active: false, derivation, conversationId: 'c1' }) }).service.sync('f1')).toEqual({ started: false, reason: 'intent_not_active' })
    expect(await make({ parent: () => ({ active: true, conversationId: 'c1' }) }).service.check('f1')).toEqual({ started: false, reason: 'not_an_intent' })
    const supported = vi.fn(async (kind: 'sync' | 'pre-hand-off') => kind === 'pre-hand-off')
    expect(await make({ supported }).service.sync('f1')).toEqual({ started: false, reason: 'core_unsupported' })
    expect((await make({ supported }).service.check('f1')).started).toBe(true)
  })

  describe('checkpoints: Specrails checks a long session along the way', () => {
    const size = (lines: number, files = 3) => async () => ({ lines, files })
    const on = { checkpointsOn: () => true }

    it('starts one when a turn ends and the work moved enough since the last, as a step named apart', async () => {
      const first = make({ ...on, changed: size(CHECKPOINT_MIN_LINES) })
      expect(await first.service.checkpoint('f1')).toEqual({ started: true, step: 'step:game/new0' })
      expect(first.deps.delegate).toHaveBeenCalledWith('f1', 'preflight', CHECKPOINT_STEP)
      expect((await first.service.status('f1')).history[0]).toMatchObject({ kind: 'pre-hand-off', automatic: true })
      // Many files with few lines count as well.
      expect((await make({ ...on, changed: size(10, CHECKPOINT_MIN_FILES) }).service.checkpoint('f1')).started).toBe(true)
    })

    it('does not start with the setting off, with little moved, too soon after the last one, with one open, or with the size unknown', async () => {
      expect(await make({ changed: size(5000) }).service.checkpoint('f1')).toEqual({ started: false, reason: 'checkpoints_off' })
      expect(await make({ ...on, checkpointsOn: () => false, changed: size(5000) }).service.checkpoint('f1')).toEqual({ started: false, reason: 'checkpoints_off' })
      expect(await make({ ...on, changed: size(CHECKPOINT_MIN_LINES - 1, CHECKPOINT_MIN_FILES - 1) }).service.checkpoint('f1')).toEqual({ started: false, reason: 'not_enough_change' })
      expect(await make({ ...on, changed: async () => null }).service.checkpoint('f1')).toEqual({ started: false, reason: 'not_enough_change' })
      const recent = make({ ...on, changed: size(5000), list: [step('a', 'preflight', 'integrated', CHECKPOINT_MIN_INTERVAL_MS / 60_000 - 1)] })
      expect(await recent.service.checkpoint('f1')).toEqual({ started: false, reason: 'too_soon', step: 'step:game/a' })
      expect(await make({ ...on, changed: size(5000), list: [step('a', 'scribe', 'running', 30)] }).service.checkpoint('f1')).toEqual({ started: false, reason: 'already_running', step: 'step:game/a' })
      expect(await make({ ...on, changed: size(5000), parent: () => ({ active: false, derivation, conversationId: 'c1' }) }).service.checkpoint('f1')).toEqual({ started: false, reason: 'intent_not_active' })
    })

    it('measures from the last step it saw start: the same work never checkpoints twice, more work does', async () => {
      let lines = 400
      const session = make({ ...on, changed: async () => ({ lines, files: 3 }) })
      expect((await session.service.checkpoint('f1')).started).toBe(true)
      // That one finished long ago; nothing moved since.
      session.list[0]!.state = 'integrated'
      session.list[0]!.createdAt = new Date(NOW - 60 * 60_000).toISOString()
      expect(await session.service.checkpoint('f1')).toEqual({ started: false, reason: 'not_enough_change' })
      lines = 400 + CHECKPOINT_MIN_LINES
      expect((await session.service.checkpoint('f1')).started).toBe(true)
      // A pre-hand-off somebody asked for moves the mark too.
      session.list[1]!.state = 'integrated'
      session.list[1]!.createdAt = new Date(NOW - 60 * 60_000).toISOString()
      lines += 1000
      await session.service.check('f1')
      session.list[2]!.state = 'integrated'
      session.list[2]!.createdAt = new Date(NOW - 60 * 60_000).toISOString()
      expect(await session.service.checkpoint('f1')).toEqual({ started: false, reason: 'not_enough_change' })
    })

    it('a request supersedes a checkpoint still running (it checks an older state); another request does not', async () => {
      const running = make({ ...on, changed: size(5000) })
      await running.service.checkpoint('f1')
      const asked = await running.service.check('f1')
      expect(asked).toEqual({ started: true, step: 'step:game/new1' })
      expect(running.deps.stop).toHaveBeenCalledWith('new0')
      expect(running.list.map((entry) => [entry.planStep ?? null, entry.state])).toEqual([[CHECKPOINT_STEP, 'cancelled'], [null, 'queued']])
      // The requested one stays: a second request, or a checkpoint, waits for it.
      expect(await running.service.check('f1')).toEqual({ started: false, reason: 'already_running', step: 'step:game/new1' })
      expect(await running.service.checkpoint('f1')).toMatchObject({ started: false, reason: 'already_running' })
      expect(running.deps.stop).toHaveBeenCalledTimes(1)
    })
  })

  it('reports nothing before anything ran, then the checks of the last pre-hand-off and the spec of the last step that derived it', async () => {
    expect(await make().service.status('f1')).toEqual({ enabled: true, state: 'never', step: null, syncedAt: null, health: null, checking: false, checks: null, review: null, history: [], repositories: [] })
    // A multi-repository Intent names its repositories, its own first: what its commands and files are grouped by.
    expect((await make({ repositories: () => [{ id: 'r-api', name: 'api' }, { id: 'r-web', name: 'web' }] }).service.status('f1')).repositories).toEqual([{ id: 'r-api', name: 'api' }, { id: 'r-web', name: 'web' }])
    expect((await make({ repositories: () => { throw new Error('gone') } }).service.status('f1')).repositories).toEqual([])
    const done = make({ list: [step('a', 'scribe', 'integrated', 40), step('b', 'preflight', 'integrated', 20, { result: { verification: 'failed' } as never })] })
    const status = await done.service.status('f1')
    expect(status).toMatchObject({
      state: 'current', checking: false, step: { ref: 'step:game/b', state: 'integrated' }, health: { change: 'dunes' },
      checks: { verdict: 'failed', step: 'step:game/b', current: null, commands: [{ command: 'npm test', ok: true, seconds: 1, failures: [], repositoryId: null }, { command: 'npm run test:e2e', ok: false, seconds: 85, failures: ['Error: element(s) not found', 'at smoke.spec.ts:512'], repositoryId: null }] },
    })
    expect(status.history).toEqual([
      { ref: 'step:game/b', kind: 'pre-hand-off', state: 'integrated', at: new Date(NOW - 20 * 60_000).toISOString(), seconds: 90, costUsd: 0.4, checks: 'failed', automatic: false },
      { ref: 'step:game/a', kind: 'sync', state: 'integrated', at: new Date(NOW - 40 * 60_000).toISOString(), seconds: 90, costUsd: 0.4, checks: null, automatic: false },
    ])
    // A settled run is read once.
    await done.service.status('f1')
    expect(done.deps.checks).toHaveBeenCalledTimes(1)
    expect(done.deps.health).toHaveBeenCalledTimes(1)
  })

  it('carries the review of the last pre-hand-off, of that very run, and hands its issues to the agent with the rest', async () => {
    const REVIEW = { approved: false, score: 74, summary: 'Two tests prove nothing.', issues: ['tests/a.test.js: passes even if the clock is ignored'], unrequested: [] }
    const review = vi.fn(async (runId: string) => (runId === 'run-b' ? REVIEW : null))
    const done = make({ list: [step('a', 'preflight', 'integrated', 40), step('b', 'preflight', 'integrated', 20)], review, checks: vi.fn(async () => preHandOffChecksOf('pass', { commands: [{ command: 'npm', args: ['test'], exitCode: 0 }] })) })
    expect((await done.service.status('f1')).review).toMatchObject({ approved: false, score: 74, issues: REVIEW.issues, step: 'step:game/b' })
    expect(review).toHaveBeenCalledWith('run-b')
    const notes = await done.service.notes('f1')
    expect(notes).toContain('The hand-off checks pass (1 command).')
    expect(notes).toContain("A review of the code and its tests found 1 thing the hand-off's review would reject: (1) tests/a.test.js: passes even if the clock is ignored")
    // The newest pre-hand-off had no review (a checkpoint, or untested requirements): an older one's is not shown for it.
    const none = make({ list: [step('b', 'preflight', 'integrated', 40), step('c', 'preflight', 'integrated', 20)], review })
    expect((await none.service.status('f1')).review).toBeNull()
  })

  it('a pre-hand-off that derived nothing (the scribe was off) leaves the spec as the last sync left it', async () => {
    const mixed = make({ list: [step('a', 'scribe', 'integrated', 40), step('nohealth', 'preflight', 'integrated', 20)] })
    expect(await mixed.service.status('f1')).toMatchObject({ state: 'current', health: { change: 'dunes' }, checks: { verdict: 'failed' } })
    expect(await make({ list: [step('nohealth', 'preflight', 'integrated', 20)] }).service.status('f1')).toMatchObject({ state: 'never', health: null, checks: { verdict: 'failed' } })
  })

  it('a step given up for the hand-off leaves what the last finished one said; a failed sync says so; an unreadable run is asked three times, not on every read', async () => {
    expect((await make({ list: [step('a', 'scribe', 'integrated', 20), step('b', 'scribe', 'cancelled', 5)] }).service.status('f1')).state).toBe('current')
    expect((await make({ list: [step('a', 'scribe', 'failed', 5)] }).service.status('f1')).state).toBe('failed')
    const health = vi.fn().mockRejectedValueOnce(new Error('starting')).mockResolvedValue(HEALTH)
    const flaky = make({ list: [step('a', 'scribe', 'integrated', 20)], health })
    expect((await flaky.service.status('f1')).health).toBeNull()
    expect((await flaky.service.status('f1')).health).not.toBeNull()
    const dead = make({ list: [step('a', 'scribe', 'integrated', 20)], health: vi.fn(async () => null) })
    for (let n = 0; n < 6; n++) await dead.service.status('f1')
    expect(dead.deps.health).toHaveBeenCalledTimes(3)
  })

  it('says whether the tree is still the one checked, only when asked and only when it saw that tree', async () => {
    let tree = 'tree-1'
    const fingerprint = vi.fn(async () => tree)
    const done = make({ list: [step('b', 'preflight', 'integrated', 20)], fingerprint })
    // Unknown until a step settles in this process.
    expect((await done.service.status('f1', { fresh: true })).checks?.current).toBeNull()
    await done.service.status('f1', { settled: true })
    expect((await done.service.status('f1')).checks?.current).toBeNull()
    expect((await done.service.status('f1', { fresh: true })).checks?.current).toBe(true)
    tree = 'tree-2'
    expect((await done.service.status('f1', { fresh: true })).checks?.current).toBe(false)
  })

  it('hands the agent what was found, as one message; nothing to tell, nothing sent', async () => {
    const found = make({ list: [step('b', 'preflight', 'integrated', 20)] })
    const notes = await found.service.notes('f1')
    expect(notes).toContain('The hand-off checks fail: `npm run test:e2e` fails: Error: element(s) not found | at smoke.spec.ts:512.')
    expect(notes).toContain('The spec still misses: 1 requirement with no tagged test (route/gates).')
    expect(await found.service.tellAgent('f1')).toEqual({ sent: true })
    expect(found.sent).toEqual([{ conversationId: 'c1', text: expect.stringContaining(notes!) }])
    const clean = make()
    expect(await clean.service.notes('f1')).toBeNull()
    expect(await clean.service.tellAgent('f1')).toEqual({ sent: false, reason: 'nothing_to_tell' })
    expect(await make({ parent: () => ({ active: false, derivation, conversationId: 'c1' }) }).service.tellAgent('f1')).toEqual({ sent: false, reason: 'intent_not_active' })
    // Passing checks and a complete spec still say so, briefly.
    const passed = make({ list: [step('nohealth', 'preflight', 'integrated', 5)], checks: vi.fn(async () => preHandOffChecksOf('pass', { commands: [{ command: 'npm', args: ['test'], exitCode: 0 }] })) })
    expect(await passed.service.notes('f1')).toBe('The hand-off checks pass (1 command).')
  })
})

describe('the derivation record of a spec sync', () => {
  it('is carried from the step worktree to the Intent\'s when each has its own state root, and only the records', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-sync-'))
    try {
      const step = path.join(root, 'step'), intent = path.join(root, 'intent')
      const records = path.join(step, '.specrails', 'pipeline', '_derivations')
      fs.mkdirSync(records, { recursive: true }); fs.mkdirSync(intent)
      fs.writeFileSync(path.join(records, 'dunes.json'), '{"schemaVersion":1}')
      fs.writeFileSync(path.join(records, 'dunes.json.x.tmp'), 'half')
      fs.mkdirSync(path.join(records, 'nested'))
      expect(carryDerivationRecords(step, intent)).toBe(1)
      const carried = path.join(intent, '.specrails', 'pipeline', '_derivations')
      expect(fs.readdirSync(carried)).toEqual(['dunes.json'])
      expect(fs.readFileSync(path.join(carried, 'dunes.json'), 'utf8')).toBe('{"schemaVersion":1}')
      // A later sync replaces it.
      fs.writeFileSync(path.join(records, 'dunes.json'), '{"schemaVersion":1,"n":2}')
      carryDerivationRecords(step, intent)
      expect(fs.readFileSync(path.join(carried, 'dunes.json'), 'utf8')).toContain('"n":2')
      // One shared state root (nothing in the worktree), the same tree, a missing tree: nothing, never a throw.
      expect(carryDerivationRecords(intent, step)).toBe(1)
      expect(carryDerivationRecords(path.join(root, 'none'), intent)).toBe(0)
      expect(carryDerivationRecords(step, step)).toBe(0)
    } finally { fs.rmSync(root, { recursive: true, force: true }) }
  })
})

describe('a host-run step of a multi-repository Intent', () => {
  const members = [
    { id: 'r-api', name: 'api', path: '/repos/api', isPrimary: true, integrationBranch: 'main' },
    { id: 'r-web', name: 'web', path: '/repos/web', integrationBranch: null },
    { id: 'r-docs', name: 'docs', path: '/repos/docs', integrationBranch: 'trunk' },
  ]
  const companion = (repositoryId: string, over: Partial<StepCompanion> = {}): StepCompanion => ({
    repositoryId, parentWorktree: `/intent/${repositoryId}`, intentBaseSha: `intent-base-${repositoryId}`, baseSha: `snapshot-${repositoryId}`, anchorBaseSha: 'snapshot-anchor',
    branch: 'sr/shop/step-s1', worktreePath: `/steps/${repositoryId}`, ...over,
  })
  const base = { runId: 'run-1', projectId: 'p1', projectPath: '/repos/api', stepId: 's1', branch: 'sr/shop/step-s1', members }

  it('runs across every repository, each in its own step worktree, against the Intent\'s base there, one OpenSpec change each', () => {
    const manifest = stepExecutionManifest({ ...base, anchor: { repositoryId: null, intentBaseSha: 'intent-base-api', worktreePath: '/steps/api' }, companions: [companion('r-web'), companion('r-docs')] })!
    expect(manifest).toMatchObject({ version: 1, groupId: 'run-1', projectId: 'p1', primaryRepositoryId: 'r-api', artifactRepositoryId: 'r-api', selectedRepositoryIds: ['r-api', 'r-web', 'r-docs'], openSpecPerRepository: true })
    expect(manifest.repositories.map((repository) => [repository.repositoryId, repository.name, repository.sourcePath, repository.worktreePath, repository.baseSha, repository.baseBranch, repository.branch])).toEqual([
      // The anchor is the primary repository (its id is not stored on the Intent).
      ['r-api', 'api', '/repos/api', '/steps/api', 'intent-base-api', 'main', 'sr/shop/step-s1'],
      // Measured against the Intent's base in that repository, never against the snapshot the step started from.
      ['r-web', 'web', '/repos/web', '/steps/r-web', 'intent-base-r-web', '', 'sr/shop/step-s1'],
      ['r-docs', 'docs', '/repos/docs', '/steps/r-docs', 'intent-base-r-docs', 'trunk', 'sr/shop/step-s1'],
    ])
    expect(new Set(manifest.repositories.map((repository) => repository.worktreeId)).size).toBe(3)
  })

  it('an Intent that does not work in the primary repository keeps its artifacts in its own', () => {
    const manifest = stepExecutionManifest({ ...base, anchor: { repositoryId: 'r-web', intentBaseSha: 'b', worktreePath: '/steps/web' }, companions: [companion('r-docs')] })!
    expect(manifest).toMatchObject({ primaryRepositoryId: 'r-api', artifactRepositoryId: 'r-web', selectedRepositoryIds: ['r-web', 'r-docs'] })
  })

  it('one repository, or a companion that was never mounted, is an ordinary run; an unknown project layout is none', () => {
    const anchor = { repositoryId: null, intentBaseSha: 'b', worktreePath: '/steps/api' }
    expect(stepExecutionManifest({ ...base, anchor, companions: [] })).toBeNull()
    expect(stepExecutionManifest({ ...base, anchor, companions: [companion('r-web', { worktreePath: null })] })).toBeNull()
    expect(stepExecutionManifest({ ...base, members: [], anchor, companions: [companion('r-web')] })).toBeNull()
  })

  it('integrates each repository\'s result into its own working tree, after the step\'s own', async () => {
    const calls: Array<Record<string, unknown>> = []
    const integrate = vi.fn(async (input: Record<string, unknown>) => { calls.push(input); return { outcome: 'clean' as const, files: ['openspec/changes/x/design.md'], method: 'merge-tree' as const } })
    const input = { parentWorktree: '/intent/api', provider: 'claude', repositoryId: null, baseSha: 'snapshot-anchor', resultSha: 'result-anchor', strategy: 'auto' as const }
    const out = await integrateAcrossRepositories({ integrate: integrate as never }, [companion('r-web', { resultSha: 'result-web' }), companion('r-docs')], input)
    expect(calls).toEqual([
      input,
      { parentWorktree: '/intent/r-web', provider: 'claude', repositoryId: 'r-web', baseSha: 'snapshot-r-web', resultSha: 'result-web', strategy: 'auto' },
    ])
    // A repository with no committed result has nothing to integrate.
    expect(out).toMatchObject({ outcome: 'clean', files: ['openspec/changes/x/design.md', 'r-web:openspec/changes/x/design.md'] })
  })

  it('a conflict in the step\'s own repository applies nothing else; one in another repository names it', async () => {
    const own = vi.fn(async () => ({ outcome: 'conflicts' as const, files: [], conflicts: ['src/a.ts'] }))
    expect(await integrateAcrossRepositories({ integrate: own as never }, [companion('r-web', { resultSha: 'r' })], { parentWorktree: '/intent/api', provider: 'claude', baseSha: 'b', resultSha: 'r', strategy: 'auto' })).toMatchObject({ outcome: 'conflicts', conflicts: ['src/a.ts'] })
    expect(own).toHaveBeenCalledTimes(1)
    const other = vi.fn().mockResolvedValueOnce({ outcome: 'clean', files: ['a.md'] }).mockResolvedValueOnce({ outcome: 'conflicts', files: [], conflicts: ['openspec/changes/x/design.md'] })
    expect(await integrateAcrossRepositories({ integrate: other as never }, [companion('r-web', { resultSha: 'r' })], { parentWorktree: '/intent/api', provider: 'claude', baseSha: 'b', resultSha: 'r', strategy: 'auto' }))
      .toMatchObject({ outcome: 'conflicts', conflicts: ['r-web:openspec/changes/x/design.md'] })
  })
})

describe('the name of a delegated step\'s run', () => {
  it('fits what a run\'s title may hold, however long the agent named its plan step', () => {
    expect(delegatedStepRunName('[step 2] Postures')).toBe('Delegated step · [step 2] Postures')
    // Seen: a step named with a whole sentence made the engine refuse the definition, and the helper never started.
    const long = '[step 4] Generador tools/level_gen.py, pruebas golden y bot headless tools/test_level_gen.py y fixtures necesarios, sin modificar mundos originales'
    const name = delegatedStepRunName(long)
    expect(name.length).toBeLessThanOrEqual(RUN_TITLE_MAX)
    expect(name.startsWith('Delegated step · [step 4] Generador tools/level_gen.py')).toBe(true)
    expect(name.endsWith('…')).toBe(true)
    // Exactly at the limit: kept whole. Line breaks never reach a title.
    const exact = 'x'.repeat(RUN_TITLE_MAX - 'Delegated step · '.length)
    expect(delegatedStepRunName(exact)).toBe(`Delegated step · ${exact}`)
    expect(delegatedStepRunName('one\n  two')).toBe('Delegated step · one two')
  })
})
