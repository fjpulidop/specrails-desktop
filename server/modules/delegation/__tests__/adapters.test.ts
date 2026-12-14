import express from 'express'
import request from 'supertest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { initDb } from '../../../db'
import { initDesktopDb } from '../../../desktop-db'
import { registerDelegationHttp } from '../adapters/http'
import { enterOrchestratorWait, isOrchestratorWaiting, onOrchestratorWait } from '../adapters/orchestrator-waits'
import { readStepRunStatus } from '../adapters/run-status'
import { delegationSettingsSources, readDelegationSettings, writeDelegationSettings } from '../adapters/settings'
import { createSqliteDelegatedStepStore, delegatedStepOfRun } from '../adapters/sqlite'
import { DelegationError } from '../domain'
import type { DelegationService } from '../application'
import { makeStep } from './fixtures'

const closers: Array<() => void> = []
afterEach(() => { for (const close of closers.splice(0)) close() })

describe('delegation settings (app-wide, zero-config)', () => {
  it('reads defaults, stores only what differs, and refuses bad values', () => {
    const db = initDesktopDb(':memory:')
    closers.push(() => db.close())
    expect(readDelegationSettings(db)).toEqual({ maxConcurrentSteps: 3, defaultBudgetUsd: null, autoIntegrate: true, preHandOffCheck: true, preHandOffReview: false })
    expect(writeDelegationSettings(db, { maxConcurrentSteps: 5, defaultBudgetUsd: 2.5 })).toEqual({ maxConcurrentSteps: 5, defaultBudgetUsd: 2.5, autoIntegrate: true, preHandOffCheck: true, preHandOffReview: false })
    expect(delegationSettingsSources(db)).toEqual({ maxConcurrentSteps: 'app', defaultBudgetUsd: 'app', autoIntegrate: 'default', preHandOffCheck: 'default', preHandOffReview: 'default' })
    writeDelegationSettings(db, { maxConcurrentSteps: 3 })
    expect(delegationSettingsSources(db).maxConcurrentSteps).toBe('default')
    expect(() => writeDelegationSettings(db, { maxConcurrentSteps: 50 })).toThrow(DelegationError)
  })
})

describe('step store and run status', () => {
  it('round-trips a step and finds it by its run', () => {
    const db = initDb(':memory:')
    closers.push(() => db.close())
    const store = createSqliteDelegatedStepStore(db)
    const step = makeStep({ id: 'a', runId: 'run-a', files: ['x.ts'], verify: { kind: 'commands', commands: ['npm test'] }, needs: [] })
    store.insert(step)
    store.save({ ...step, state: 'conflicts', integration: { outcome: 'conflicts', strategy: 'auto', files: ['x.ts'], conflicts: ['x.ts'], at: step.createdAt } })
    expect(store.get('a')).toMatchObject({ state: 'conflicts', files: ['x.ts'], verify: { kind: 'commands', commands: ['npm test'] }, integration: { conflicts: ['x.ts'] } })
    expect(store.findByRun('run-a')?.id).toBe('a')
    expect(delegatedStepOfRun(db, 'run-a')).toEqual({ id: 'a', planStep: 'Add export', state: 'conflicts' })
    expect(store.listOpen()).toEqual([])
    expect(store.listByConversation('c1')).toHaveLength(1)
    // Every role reads back as stored; a value this version does not know reads as the builder.
    for (const role of ['builder', 'verifier', 'runner', 'scribe', 'preflight'] as const) { store.insert(makeStep({ id: `r-${role}`, role })); expect(store.get(`r-${role}`)?.role).toBe(role) }
    store.insert(makeStep({ id: 'r-old' }))
    db.prepare('UPDATE delegated_steps SET role = ? WHERE id = ?').run('conductor', 'r-old')
    expect(store.get('r-old')?.role).toBe('builder')
  })

  it('reads the run end, its summary and the cost of each role turn', () => {
    const db = initDb(':memory:')
    closers.push(() => db.close())
    db.prepare(`INSERT INTO loop_runs (id, project_id, loop_id, status, final_outcome, end_node_id, runtime_status_json, total_cost_usd, started_at)
      VALUES ('r1', 'p', 'factory:delegated-step', 'completed', 'success', 'done-after-fix', ?, 0.9, '2026-12-12T10:00:00Z')`).run(JSON.stringify({ completion: { reasons: ['Step done and verified after one fix round: fixed'] } }))
    db.prepare("INSERT INTO jobs (id, command, started_at) VALUES ('r1', 'loop', '2026-12-12T10:00:00Z')").run()
    const usage = (seq: number, node: string, cost: number | null) => db.prepare("INSERT INTO events (job_id, seq, event_type, payload) VALUES ('r1', ?, 'runtime-efficiency-event', ?)")
      .run(seq, JSON.stringify({ kind: 'role-context', nodePath: node, payload: { usage: { costUsd: cost } } }))
    usage(1, 'work', 0.5); usage(2, 'check', 0.1); usage(3, 'fix', 0.2); usage(4, 'check', 0.1)
    const status = readStepRunStatus(db, 'r1', { budgetHeld: () => true })
    expect(status).toEqual({ status: 'completed', outcome: 'success', endNode: 'done-after-fix', summary: 'Step done and verified after one fix round: fixed', costUsd: 0.9,
      costByRole: { builder: 0.7, verifier: 0.2 }, budgetHeld: false })
    expect(readStepRunStatus(db, 'missing')).toBeNull()
  })
})

describe('orchestrator waits', () => {
  it('marks a conversation as waiting while a wait is open and tells listeners', () => {
    const seen: string[] = []
    const off = onOrchestratorWait((id) => seen.push(id))
    const leaveA = enterOrchestratorWait('c1')
    const leaveB = enterOrchestratorWait('c1')
    expect(isOrchestratorWaiting('c1')).toBe(true)
    leaveA(); leaveA()
    expect(isOrchestratorWaiting('c1')).toBe(true)
    leaveB()
    expect(isOrchestratorWaiting('c1')).toBe(false)
    off()
    enterOrchestratorWait('c2')()
    expect(seen).toEqual(['c1', 'c1'])
  })
})

describe('delegation routes', () => {
  function app(service: Partial<DelegationService> | undefined) {
    const server = express()
    server.use(express.json())
    const router = express.Router()
    registerDelegationHttp(router, () => service as DelegationService | undefined)
    server.use('/api/projects', router)
    return server
  }

  it('lists a mission\'s steps and runs the actions through the use cases', async () => {
    const step = makeStep({ id: 'a' })
    const service = {
      list: vi.fn(() => [step]), get: vi.fn(() => step), view: vi.fn((value) => ({ id: value.id, state: value.state })),
      integrate: vi.fn(async () => step), retry: vi.fn(async () => step), stop: vi.fn(async () => step),
    }
    const server = app(service)
    expect((await request(server).get('/api/projects/p/delegated-steps?conversationId=c1')).body).toEqual({ steps: [{ id: 'a', state: 'queued' }] })
    expect(service.list).toHaveBeenCalledWith({ conversationId: 'c1' })
    expect((await request(server).get('/api/projects/p/delegated-steps?parentKind=intent&parentId=f1')).status).toBe(200)
    expect(service.list).toHaveBeenLastCalledWith({ parent: { kind: 'intent', flowId: 'f1' } })
    expect((await request(server).post('/api/projects/p/delegated-steps/a/integrate').send({ strategy: 'markers' })).status).toBe(200)
    expect(service.integrate).toHaveBeenCalledWith('a', 'markers')
    expect((await request(server).post('/api/projects/p/delegated-steps/a/integrate').send({ strategy: 'force' })).status).toBe(400)
    await request(server).post('/api/projects/p/delegated-steps/a/retry').send({ budgetUsd: 4 })
    expect(service.retry).toHaveBeenCalledWith('a', { budgetUsd: 4 })
    service.stop.mockRejectedValueOnce(new DelegationError('not_found', 'There is no delegated step a', 404))
    expect((await request(server).post('/api/projects/p/delegated-steps/a/stop')).body).toEqual({ error: 'not_found', detail: 'There is no delegated step a' })
    expect((await request(app(undefined)).get('/api/projects/p/delegated-steps')).status).toBe(409)
  })
})
