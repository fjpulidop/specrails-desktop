import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createJob, initDb, type DbInstance } from './db'
import { AUTO_CONTINUE_RUNS_KEY, initDesktopDb, setDesktopSetting } from './desktop-db'
import { CONTINUATION_EVENT, inPlaceContinuationPayload, readContinuationIntent, recordContinuationIntent } from './modules/loops/runtime/continuation-intents'
import { createLoopRun } from './modules/loops/runtime/loop-runs-store'
import { recordRunContinuation } from './modules/loops/runtime/run-attempts'
import { serializeDiagnosis, type FailureDiagnosis } from './modules/recovery'
import { createAutoContinuation } from './project-context-auto-continue'
import type { ProjectContext } from './project-registry'

let db: DbInstance, desktopDb: DbInstance
const tasks: FailureDiagnosis = { kind: 'incomplete_tasks', confidence: 'high', phase: 'tasks', rounds: null, resetAt: null, detail: 'unfinished', resumablePhase: null, blocker: null, incompleteTasks: ['5.2 Visual review'], source: 'desktop' }

function run(id: string, outcome: string, diagnosis: FailureDiagnosis | null, forkOf?: string) {
  createLoopRun(db, { id, projectId: 'p1', loopId: 'factory:implement', loopName: 'Implement', railIndex: 0, ticketIds: [14], iterationLimit: 1, startedAt: new Date().toISOString() })
  createJob(db, { id, command: 'loop:factory:implement #14', owner: 'loop', started_at: new Date().toISOString() })
  db.prepare("UPDATE loop_runs SET engine_version = 2, status = 'completed', final_outcome = ?, failure_diagnosis = ?, fork_of = ? WHERE id = ?").run(outcome, diagnosis ? serializeDiagnosis(diagnosis) : null, forkOf ?? null, id)
}

function coordinator(continueRun = vi.fn(async () => ({ status: 201, body: { loopRunId: 'fork-1' } }))) {
  const context = { db, loopRunManager: { isDisposed: () => false } } as unknown as ProjectContext
  return { continueRun, auto: createAutoContinuation({ context: () => context, desktopDb, continueRun, wait: async () => {}, delays: { firstMs: 0, retryMs: 0, attempts: 3 } }) }
}

beforeEach(() => {
  db = initDb(':memory:')
  desktopDb = initDesktopDb(':memory:')
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

describe('automatic continuation', () => {
  it('continues a run that left tasks unfinished once, and says so in its history', async () => {
    run('run-14', 'failed', tasks)
    const { auto, continueRun } = coordinator()
    expect(await auto.settle('run-14')).toBe('continued')
    expect(continueRun).toHaveBeenCalledWith(expect.anything(), 'run-14', 'continue', { automatic: true })
    const line = db.prepare("SELECT payload FROM events WHERE job_id = 'run-14' AND event_type = 'log'").get() as { payload: string }
    expect(JSON.parse(line.payload).line).toMatch(/^Specrails continued automatically: approved tasks were left unfinished/)
  })

  it('waits out the run\'s own settlement before continuing', async () => {
    run('run-14', 'failed', tasks)
    const continueRun = vi.fn()
      .mockResolvedValueOnce({ status: 409, body: { error: 'runtime_fork_rejected', detail: 'runtime_settlement_pending: Finish original settlement before forking' } })
      .mockResolvedValueOnce({ status: 201, body: { loopRunId: 'fork-1' } })
    const { auto } = coordinator(continueRun)
    expect(await auto.settle('run-14')).toBe('continued')
    expect(continueRun).toHaveBeenCalledTimes(2)
  })

  it('declines with the setting off, for a stop, for a second time in the chain and for a repeated failure', async () => {
    run('run-14', 'failed', tasks)
    setDesktopSetting(desktopDb, AUTO_CONTINUE_RUNS_KEY, 'false')
    const { auto, continueRun } = coordinator()
    expect(await auto.settle('run-14')).toBe('declined')
    setDesktopSetting(desktopDb, AUTO_CONTINUE_RUNS_KEY, 'true')

    run('stopped', 'stopped', null)
    expect(await auto.settle('stopped')).toBe('declined')

    run('fork-a', 'failed', { ...tasks, detail: 'other words' }, 'run-14')
    recordRunContinuation(db, { runId: 'fork-a', sourceRunId: 'run-14', remedy: 'continue', mode: 'fork', fromStep: 'developer', cause: 'incomplete_tasks', guidance: null, automatic: true })
    expect(await auto.settle('fork-a')).toBe('declined')

    run('fork-b', 'failed', tasks, 'run-14')
    expect(await auto.settle('fork-b')).toBe('declined')
    expect(continueRun).not.toHaveBeenCalled()
  })

  it('waits out a provider outage before continuing, and says when it will (the 2026-11-19 routing outage)', async () => {
    const outage: FailureDiagnosis = { ...tasks, kind: 'provider_unavailable', phase: 'architect', incompleteTasks: null, resumablePhase: 'architect', detail: "The provider's service was unavailable for a moment (codex: workspace routing discovery failed); nothing about the work is wrong, and continuing re-runs the same step." }
    run('run-7', 'failed', outage)
    const waits: number[] = []
    const continueRun = vi.fn(async () => ({ status: 201, body: { loopRunId: 'fork-7' } }))
    const context = { db, loopRunManager: { isDisposed: () => false } } as unknown as ProjectContext
    const auto = createAutoContinuation({ context: () => context, desktopDb, continueRun, wait: async (ms) => { waits.push(ms) }, delays: { firstMs: 0, retryMs: 0, attempts: 3 } })
    expect(await auto.settle('run-7')).toBe('continued')
    expect(waits).toContain(120_000)
    expect(continueRun).toHaveBeenCalledTimes(1)
    const lines = (db.prepare("SELECT payload FROM events WHERE job_id = 'run-7' AND event_type = 'log' ORDER BY seq").all() as { payload: string }[]).map(row => JSON.parse(row.payload).line)
    expect(lines[0]).toBe("The provider's service was unavailable. Specrails continues this run automatically in 2 min; Continue does it now.")
    expect(lines[1]).toMatch(/^Specrails continued automatically: the provider's service was unavailable/)
  })

  it('does not continue after the outage wait when the person already continued it', async () => {
    const outage: FailureDiagnosis = { ...tasks, kind: 'provider_unavailable', incompleteTasks: null }
    run('run-8', 'failed', outage)
    const continueRun = vi.fn(async () => ({ status: 201, body: { loopRunId: 'fork-8' } }))
    const context = { db, loopRunManager: { isDisposed: () => false } } as unknown as ProjectContext
    const auto = createAutoContinuation({ context: () => context, desktopDb, continueRun, delays: { firstMs: 0, retryMs: 0, attempts: 3 },
      // The person pressed Continue during the wait: the source run now has a successor.
      wait: async (ms) => { if (ms === 120_000) db.prepare("INSERT INTO definition_fork_operations (project_id, source_run_id, request_id, child_run_id, request_json, adopted) VALUES ('p1', 'run-8', 'person', 'fork-person', '{}', 1)").run() } })
    expect(await auto.settle('run-8')).toBe('declined')
    expect(continueRun).not.toHaveBeenCalled()
  })

  it('never continues a credential blocker', async () => {
    run('run-1', 'failed', { ...tasks, kind: 'environment', incompleteTasks: null, blocker: { kind: 'credential', reason: 'npm returned 401', command: 'npm', args: ['ci'], cwd: '.', requiredAction: 'Log in to the registry' } })
    const { auto, continueRun } = coordinator()
    expect(await auto.settle('run-1')).toBe('declined')
    expect(continueRun).not.toHaveBeenCalled()
  })

  it('observes failed completions only, once per run', async () => {
    run('run-14', 'failed', tasks)
    const settled = vi.fn(async () => ({ status: 201, body: {} }))
    const { auto } = coordinator(settled)
    auto.observe({ type: 'loop.run_completed', projectId: 'p1', loopRunId: 'run-14', railIndex: 0, status: 'success', ticketIds: [] } as never)
    auto.observe({ type: 'loop.run_completed', projectId: 'p1', loopRunId: 'run-14', railIndex: 0, status: 'failed', ticketIds: [] } as never)
    auto.observe({ type: 'loop.run_completed', projectId: 'p1', loopRunId: 'run-14', railIndex: 0, status: 'failed', ticketIds: [] } as never)
    await vi.waitFor(() => expect(settled).toHaveBeenCalledTimes(1))
  })

  it('gives up on an error that is not about timing', async () => {
    run('run-14', 'failed', tasks)
    const { auto } = coordinator(vi.fn(async () => ({ status: 409, body: { error: 'remedy_not_applicable' } })))
    expect(await auto.settle('run-14')).toBe('failed')
  })

  it('never extends a spent budget by itself: the person grants the next round', async () => {
    run('run-3', 'failed', { ...tasks, kind: 'blocked', phase: 'correction-exhausted', incompleteTasks: null, detail: 'Automatic corrections ran out. The reviewer still asks for: x' })
    const { auto, continueRun } = coordinator()
    expect(await auto.settle('run-3')).toBe('declined')
    expect(continueRun).not.toHaveBeenCalled()
    expect(readContinuationIntent(db, 'run-3')).toMatchObject({ state: 'declined', reason: 'budget_spent' })
  })

  it('counts a step the run already re-ran in place as the chain\'s automatic continuation', async () => {
    const idle: FailureDiagnosis = { ...tasks, kind: 'tool_inactivity', phase: 'review', incompleteTasks: null, detail: 'Agent produced no output for 900000 ms (idle timeout)', code: 'idle_timeout', actor: 'host', retryable: true }
    run('run-5', 'failed', idle)
    db.prepare("INSERT INTO events (job_id, seq, event_type, source, payload) VALUES ('run-5', 1, ?, 'stdout', ?)").run(CONTINUATION_EVENT, JSON.stringify(inPlaceContinuationPayload({ code: 'idle_timeout', nodeId: 'review' })))
    const { auto, continueRun } = coordinator()
    expect(await auto.settle('run-5')).toBe('declined')
    expect(continueRun).not.toHaveBeenCalled()
    expect(readContinuationIntent(db, 'run-5')).toMatchObject({ state: 'declined', reason: 'already_continued' })
    // The same typed cause with nothing spent goes on from its step.
    run('run-6', 'failed', idle)
    db.prepare("UPDATE loop_runs SET ticket_ids_json = '[15]', lineage_id = 'run-6', attempt_number = 1 WHERE id = 'run-6'").run()
    expect(await auto.settle('run-6')).toBe('continued')
    expect(continueRun).toHaveBeenCalledTimes(1)
  })
})

describe('the continuation intent survives the process', () => {
  const context = () => ({ db, loopRunManager: { isDisposed: () => false } } as unknown as ProjectContext)
  const failedNow = (id: string, agoMs = 1_000) => db.prepare('UPDATE loop_runs SET finished_at = ? WHERE id = ?').run(new Date(Date.now() - agoMs).toISOString(), id)

  it('records the intent the moment the run fails, before anything waits, and closes it with the outcome', async () => {
    run('run-14', 'failed', tasks)
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    const continueRun = vi.fn(async () => { await gate; return { status: 201, body: { loopRunId: 'fork-1' } } })
    const auto = createAutoContinuation({ context, desktopDb, continueRun, wait: async () => {}, delays: { firstMs: 0, retryMs: 0, attempts: 3 }, replayAfterMs: null })
    auto.observe({ type: 'loop.run_completed', projectId: 'p1', loopRunId: 'run-14', railIndex: 0, status: 'failed', ticketIds: [] } as never)
    // Synchronously on record: anything asked right now (the Intent's automatic return) sees it pending.
    expect(readContinuationIntent(db, 'run-14')).toMatchObject({ state: 'pending' })
    release()
    await vi.waitFor(() => expect(readContinuationIntent(db, 'run-14')).toMatchObject({ state: 'continued', reason: 'unfinished_tasks', targetRunId: 'fork-1' }))
  })

  it('a restart replays the intent an earlier process left pending, and only that', async () => {
    // The app stopped during the outage wait: the run is failed, its intent pending, nothing in memory.
    const outage: FailureDiagnosis = { ...tasks, kind: 'provider_unavailable', phase: 'derive', incompleteTasks: null, resumablePhase: 'derive', detail: "The provider's service was unavailable for a moment (codex: stream disconnected before completion)" }
    run('interrupted', 'failed', outage); failedNow('interrupted', 90_000)
    recordContinuationIntent(db, 'interrupted', { state: 'pending' })
    run('decided', 'failed', tasks); failedNow('decided')
    db.prepare("UPDATE loop_runs SET ticket_ids_json = '[15]', lineage_id = 'decided', attempt_number = 1 WHERE id = 'decided'").run()
    recordContinuationIntent(db, 'decided', { state: 'declined', reason: 'person_must_resolve' })
    const waits: number[] = []
    const continueRun = vi.fn(async () => ({ status: 201, body: { loopRunId: 'fork-9' } }))
    const auto = createAutoContinuation({ context, desktopDb, continueRun, wait: async (ms) => { waits.push(ms) }, delays: { firstMs: 0, retryMs: 0, attempts: 3 }, replayAfterMs: null })
    expect(await auto.replay()).toBe(1)
    await vi.waitFor(() => expect(continueRun).toHaveBeenCalledTimes(1))
    expect(continueRun).toHaveBeenCalledWith(expect.anything(), 'interrupted', 'continue', { automatic: true })
    // The outage wait counts from the failure: 90 s of the 2 min had already passed before the restart.
    expect(waits.filter((ms) => ms > 1_000)).toHaveLength(1)
    expect(waits.find((ms) => ms > 1_000)!).toBeLessThanOrEqual(31_000)
    await vi.waitFor(() => expect(readContinuationIntent(db, 'interrupted')).toMatchObject({ state: 'continued' }))
    // Nothing is replayed twice.
    expect(await auto.replay()).toBe(0)
  })

  it('replays by itself shortly after the project loads', async () => {
    run('owed', 'failed', tasks); failedNow('owed')
    recordContinuationIntent(db, 'owed', { state: 'pending' })
    const continueRun = vi.fn(async () => ({ status: 201, body: { loopRunId: 'fork-2' } }))
    createAutoContinuation({ context, desktopDb, continueRun, wait: async () => {}, delays: { firstMs: 0, retryMs: 0, attempts: 3 }, replayAfterMs: 5 })
    await vi.waitFor(() => expect(continueRun).toHaveBeenCalledWith(expect.anything(), 'owed', 'continue', { automatic: true }))
  })

  it('leaves the intent pending when the project goes away mid-decision, so the next process decides', async () => {
    run('run-14', 'failed', tasks); failedNow('run-14')
    let disposed = false
    const live = { db, loopRunManager: { isDisposed: () => disposed } } as unknown as ProjectContext
    const continueRun = vi.fn(async () => { disposed = true; return { status: 409, body: { error: 'runtime_settlement_pending' } } })
    const auto = createAutoContinuation({ context: () => live, desktopDb, continueRun, wait: async () => {}, delays: { firstMs: 0, retryMs: 0, attempts: 3 }, replayAfterMs: null })
    expect(await auto.settle('run-14')).toBe('declined')
    expect(readContinuationIntent(db, 'run-14')).toMatchObject({ state: 'pending' })
    // The next process finds it.
    disposed = false
    const next = createAutoContinuation({ context: () => live, desktopDb, continueRun: vi.fn(async () => ({ status: 201, body: { loopRunId: 'fork-3' } })), wait: async () => {}, delays: { firstMs: 0, retryMs: 0, attempts: 3 }, replayAfterMs: null })
    expect(await next.replay()).toBe(1)
    await vi.waitFor(() => expect(readContinuationIntent(db, 'run-14')).toMatchObject({ state: 'continued', targetRunId: 'fork-3' }))
  })
})

describe('event-driven scheduling', () => {
  it('starts deciding at once and retries on the next settlement event instead of a fixed wait', async () => {
    run('run-14', 'failed', tasks)
    const context = { db, loopRunManager: { isDisposed: () => false } } as unknown as ProjectContext
    const continueRun = vi.fn()
      .mockResolvedValueOnce({ status: 409, body: { error: 'runtime_fork_rejected', detail: 'runtime_settlement_pending: Finish original settlement before forking' } })
      .mockResolvedValueOnce({ status: 201, body: { loopRunId: 'fork-1' } })
    // The retry step never elapses in this test: only an event can wake the retry.
    const waited: number[] = []
    const auto = createAutoContinuation({ context: () => context, desktopDb, continueRun, wait: (ms) => { waited.push(ms); return new Promise<void>(() => {}) }, replayAfterMs: null })
    auto.observe({ type: 'loop.run_completed', projectId: 'p1', loopRunId: 'run-14', railIndex: 0, status: 'failed', ticketIds: [] } as never)
    // No first wait: the first attempt is made right away.
    await vi.waitFor(() => expect(continueRun).toHaveBeenCalledTimes(1))
    expect(waited).toEqual([5_000])
    // The delivery's settlement finishes and says so: the continuation tries again immediately.
    auto.observe({ type: 'rail.pr_state', projectId: 'p1' } as never)
    await vi.waitFor(() => expect(continueRun).toHaveBeenCalledTimes(2))
    await vi.waitFor(() => expect(readContinuationIntent(db, 'run-14')).toMatchObject({ state: 'continued' }))
  })

  it('records why it gave up when the settlement never finishes, within its bounded retries', async () => {
    run('run-14', 'failed', tasks)
    const context = { db, loopRunManager: { isDisposed: () => false } } as unknown as ProjectContext
    const continueRun = vi.fn(async () => ({ status: 409, body: { error: 'runtime_settlement_pending' } }))
    const auto = createAutoContinuation({ context: () => context, desktopDb, continueRun, wait: async () => {}, delays: { firstMs: 0, retryMs: 0, attempts: 3 }, replayAfterMs: null })
    expect(await auto.settle('run-14')).toBe('failed')
    expect(continueRun).toHaveBeenCalledTimes(3)
    expect(readContinuationIntent(db, 'run-14')).toMatchObject({ state: 'failed', reason: 'settlement_never_finished' })
  })
})
