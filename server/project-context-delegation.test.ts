import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'

const planCalls = vi.hoisted(() => [] as Array<{ conversationId: string; step: unknown }>)
vi.mock('./modules/missions/runtime/mission-plan', async (load) => ({
  ...(await load<typeof import('./modules/missions/runtime/mission-plan')>()),
  delegatedStepChanged: (conversationId: string, step: unknown) => { planCalls.push({ conversationId, step }); if (conversationId === 'boom') throw new Error('plan') },
}))

import { SPEC_SYNC_MIN_INTERVAL_MS, carryDerivationRecords, createSpecSync, notifyPlanOfStep, orchestratorSafePoint, openDelegatedSteps, recheckRenewalOnSettled, type OrchestratorActivity, type SpecSyncDeps, type SpecSyncStatus } from './project-context-delegation'
import type { DelegatedStep } from './modules/delegation'
import { specHealthOf } from './modules/loops/runtime/loop-spec-sync-recipe'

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

describe('the living spec of an Intent', () => {
  const NOW = Date.parse('2026-12-14T10:00:00Z')
  const sync = (id: string, state: DelegatedStep['state'], minutesAgo = 10, runId: string | null = `run-${id}`) =>
    ({ id, role: 'scribe', state, runId, createdAt: new Date(NOW - minutesAgo * 60_000).toISOString(), updatedAt: new Date(NOW).toISOString(), finishedAt: state === 'integrated' ? new Date(NOW - 60_000).toISOString() : null }) as DelegatedStep
  const derivation = { baseSha: 'b'.repeat(40), changeId: null, since: '2026-12-14T08:00:00Z' }
  const HEALTH = specHealthOf({
    derive: { change: 'dunes', adopted: false, derivation: { files: 4, explained: 4, unexplainedFiles: [], decisions: 2, decisionsAccounted: 2, unaccountedDecisions: [], requirementsAdded: 2, requirementsModified: 0 } },
    trace: { requirements: { touched: 2, tagged: 1, untested: [{ id: 'route/gates', name: 'Gates' }] }, counts: { unknownTagsChanged: 0 } },
  })!
  function make(over: Partial<SpecSyncDeps> & { list?: DelegatedStep[] } = {}) {
    const list = over.list ?? []
    const announced: Array<{ flowId: string; status: SpecSyncStatus }> = []
    const deps: SpecSyncDeps = {
      slug: 'game',
      parent: () => ({ active: true, derivation, conversationId: 'c1' }),
      scribeOn: () => true,
      steps: () => list,
      supported: async () => true,
      changedFiles: async () => 12,
      delegate: vi.fn(async () => { const step = sync('new', 'queued', 0, null); list.push(step); return step }),
      health: vi.fn(async () => HEALTH),
      intentOf: (conversationId) => (conversationId === 'c1' ? 'f1' : null),
      announce: (flowId, _conversationId, status) => { announced.push({ flowId, status }) },
      now: () => NOW,
      ...over,
    }
    return { service: createSpecSync(deps), deps, announced, list }
  }

  it('starts a sync when a turn ends: the scribe is on, the Intent built something and none is open', async () => {
    const { service, deps, announced } = make()
    expect(await service.sync('f1', { automatic: true })).toEqual({ started: true, step: 'step:game/new' })
    expect(deps.delegate).toHaveBeenCalledWith('f1')
    await vi.waitFor(() => expect(announced.at(-1)?.status.state).toBe('syncing'))
  })

  it('an automatic sync never starts with the scribe off, too soon after the last one, with one open or with nothing built', async () => {
    expect(await make({ scribeOn: () => false }).service.sync('f1', { automatic: true })).toEqual({ started: false, reason: 'scribe_off' })
    const recent = make({ list: [sync('a', 'integrated', (SPEC_SYNC_MIN_INTERVAL_MS / 60_000) - 1)] })
    expect(await recent.service.sync('f1', { automatic: true })).toEqual({ started: false, reason: 'too_soon', step: 'step:game/a' })
    expect(recent.deps.delegate).not.toHaveBeenCalled()
    expect(await make({ list: [sync('a', 'running', 1)] }).service.sync('f1', { automatic: true })).toEqual({ started: false, reason: 'already_syncing', step: 'step:game/a' })
    expect(await make({ changedFiles: async () => 0 }).service.sync('f1', { automatic: true })).toEqual({ started: false, reason: 'nothing_built' })
    // After the interval it starts again.
    const later = make({ list: [sync('a', 'integrated', (SPEC_SYNC_MIN_INTERVAL_MS / 60_000) + 1)] })
    expect((await later.service.sync('f1', { automatic: true })).started).toBe(true)
  })

  it('an automatic sync does not start while the tree is exactly as the last sync left it; a request still does', async () => {
    let tree = 'tree-1'
    const fingerprint = vi.fn(async () => tree)
    const done = make({ list: [sync('a', 'integrated', 30)], fingerprint })
    // Unknown until a sync settles in this process: it starts.
    expect((await done.service.sync('f1', { automatic: true })).started).toBe(true)
    done.list.splice(1)
    await done.service.status('f1', { settled: true })
    expect(await done.service.sync('f1', { automatic: true })).toEqual({ started: false, reason: 'unchanged', step: 'step:game/a' })
    expect((await done.service.sync('f1')).started).toBe(true)
    done.list.splice(1)
    // The session wrote something: the next turn end syncs again.
    tree = 'tree-2'
    expect((await done.service.sync('f1', { automatic: true })).started).toBe(true)
    // A tree that cannot be read never holds a sync back.
    const blind = make({ list: [sync('a', 'integrated', 30)], fingerprint: vi.fn(async () => { throw new Error('git') }) })
    await blind.service.status('f1', { settled: true })
    expect((await blind.service.sync('f1', { automatic: true })).started).toBe(true)
  })

  it('a sync the person or the agent asks for starts with the scribe off and right after another, never beside an open one', async () => {
    const asked = make({ scribeOn: () => false, changedFiles: async () => 0, list: [sync('a', 'integrated', 0)] })
    expect((await asked.service.sync('f1')).started).toBe(true)
    expect(await make({ list: [sync('a', 'verifying', 0)] }).service.sync('f1')).toMatchObject({ started: false, reason: 'already_syncing' })
  })

  it('refuses what it cannot keep: an Intent that is not active, one across several repositories, a Core without the record', async () => {
    expect(await make({ parent: () => null }).service.sync('f1')).toEqual({ started: false, reason: 'intent_not_active' })
    expect(await make({ parent: () => ({ active: false, derivation, conversationId: 'c1' }) }).service.sync('f1')).toEqual({ started: false, reason: 'intent_not_active' })
    expect(await make({ parent: () => ({ active: true, conversationId: 'c1' }) }).service.sync('f1')).toEqual({ started: false, reason: 'multi_repository' })
    expect(await make({ supported: async () => false }).service.sync('f1')).toEqual({ started: false, reason: 'core_unsupported' })
  })

  it('reports where the spec stands and what the last finished sync left, reading a settled run once', async () => {
    expect(await make().service.status('f1')).toEqual({ enabled: true, state: 'never', step: null, syncedAt: null, health: null })
    const done = make({ list: [sync('a', 'integrated', 20)] })
    const status = await done.service.status('f1')
    expect(status).toMatchObject({ state: 'current', step: { ref: 'step:game/a', state: 'integrated' }, health: { change: 'dunes', requirements: { touched: 2, tagged: 1, untested: [{ id: 'route/gates' }] } } })
    expect(status.syncedAt).toBe(new Date(NOW - 60_000).toISOString())
    await done.service.status('f1')
    expect(done.deps.health).toHaveBeenCalledTimes(1)
    // A new sync in flight: the health shown is still the last finished one's.
    done.list.push(sync('b', 'running', 0))
    expect(await done.service.status('f1')).toMatchObject({ state: 'syncing', step: { ref: 'step:game/b' }, health: { change: 'dunes' } })
  })

  it('a sync given up for the hand-off leaves the spec current; one that failed says so; an unreadable run is read again later', async () => {
    expect((await make({ list: [sync('a', 'integrated', 20), sync('b', 'cancelled', 5)] }).service.status('f1')).state).toBe('current')
    expect((await make({ list: [sync('a', 'failed', 5)] }).service.status('f1')).state).toBe('failed')
    expect((await make({ list: [sync('a', 'cancelled', 5)] }).service.status('f1')).state).toBe('failed')
    const health = vi.fn().mockRejectedValueOnce(new Error('starting')).mockResolvedValue(HEALTH)
    const flaky = make({ list: [sync('a', 'integrated', 20)], health })
    expect((await flaky.service.status('f1')).health).toBeNull()
    expect((await flaky.service.status('f1')).health).not.toBeNull()
    // One that never reads is given up after three tries, not asked on every read.
    const dead = make({ list: [sync('a', 'integrated', 20)], health: vi.fn(async () => null) })
    for (let n = 0; n < 6; n++) await dead.service.status('f1')
    expect(dead.deps.health).toHaveBeenCalledTimes(3)
  })

  it('gives the agent\'s turn one line on what the spec still misses, never blocking a turn to read it', async () => {
    const { service } = make({ list: [sync('a', 'integrated', 20)] })
    // Not read yet: this turn gets nothing, and the read starts for the next one.
    expect(service.note('c1')).toBeNull()
    await vi.waitFor(() => expect(service.note('c1')).toContain('1 requirement with no tagged test (route/gates)'))
    expect(service.note('other-mission')).toBeNull()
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
