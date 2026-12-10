import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createJob, getJobEvents, initDb, type DbInstance } from './db'
import { initDesktopDb } from './desktop-db'
import { saveBudgetHold, saveRetainedBudgetPause } from './modules/loops/runtime/loop-budget-pauses'
import { saveLimitPause } from './modules/loops/runtime/loop-limit-pauses'
import { RESTART_AUTO_RESUME_EVENT, readRestartAutoResume, readRestartResumeWait, saveRestartAutoResume, saveRestartResumeWait } from './modules/loops/runtime/loop-restart-resume'
import { readRunHold } from './modules/loops/runtime/loop-run-hold'
import { createLoopRun, getLoopRun, type DefinitionCheckpoint, type LoopRunRow } from './modules/loops/runtime/loop-runs-store'
import { saveUserPause } from './modules/loops/runtime/loop-user-pauses'
import { setPowerController } from './modules/power'
import type { PowerController } from './modules/power'
import { setResumeRunsAfterRestart } from './modules/power/settings'
import type { ProjectContext } from './project-registry'

const { resumeRunsInterruptedByRestart } = await import('./project-context-recovery')

const BOOT = '2026-12-09T10:00:00.000Z#77'
const NOW = Date.parse('2026-12-09T10:00:05.000Z')

let db: DbInstance
let desktopDb: DbInstance
let broadcast: ReturnType<typeof vi.fn>
let resume: ReturnType<typeof vi.fn>
let holds: string[]
let released: string[]

/** A Core run as the dead process left it (`before`), then retained by startup recovery as paused (restart). */
function interrupted(id: string, before: 'running' | 'paused' = 'running'): LoopRunRow {
  createJob(db, { id, command: 'loop:implement', started_at: '2026-12-09T09:00:00Z', owner: 'loop' })
  createLoopRun(db, { id, projectId: 'p1', loopId: 'implement', ticketIds: [], provider: 'codex', model: 'gpt', iterationLimit: 3, startedAt: '2026-12-09T09:00:00Z' })
  db.prepare('UPDATE loop_runs SET engine_version=2, status=? WHERE id=?').run(before, id)
  const orphan = getLoopRun(db, id)!
  db.prepare("UPDATE loop_runs SET status='paused', restart_reason='restart' WHERE id=?").run(id)
  return orphan
}

const state = (over: Partial<DefinitionCheckpoint> = {}): DefinitionCheckpoint => ({ status: 'interrupted', coreStatus: 'running', pendingInterrupts: [], recoverableSteps: [], ...over })
const context = (): ProjectContext => ({ db, desktopDb, broadcast, project: { id: 'p1', slug: 'demo' } } as unknown as ProjectContext)
const run = (orphans: LoopRunRow[], states: Record<string, DefinitionCheckpoint>, isCurrent = () => true) =>
  resumeRunsInterruptedByRestart(context(), db, isCurrent, 'demo', orphans, new Map(Object.entries(states)), { boot: BOOT, now: () => NOW, resume: resume as never })
const logLines = (id: string) => getJobEvents(db, id).filter((event) => event.event_type === 'log').map((event) => JSON.parse(event.payload).line as string)

beforeEach(() => {
  db = initDb(':memory:')
  desktopDb = initDesktopDb(':memory:')
  broadcast = vi.fn()
  resume = vi.fn(async () => ({ status: 202, body: {} }))
  holds = []; released = []
  setPowerController({
    hold: (key: string) => { holds.push(key); return () => { released.push(key) } },
    status: () => ({ note: null }),
  } as unknown as PowerController)
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => { setPowerController(null); vi.restoreAllMocks() })

describe('runs interrupted by an app restart', () => {
  it('continues a run that was executing, once, through the person\'s Resume path, and records it', async () => {
    const orphan = interrupted('r1')
    const plans = run([orphan], { r1: state() })
    expect(plans.get('r1')).toEqual({ action: 'resume', attempt: 1 })
    await vi.waitFor(() => expect(resume).toHaveBeenCalledTimes(1))
    // Never with `restartResume`: that would authorize re-running an interrupted write.
    expect(resume).toHaveBeenCalledWith(expect.anything(), 'r1', {}, { waitForStaleLease: true, automatic: true })
    expect(readRestartAutoResume(db, 'r1')).toEqual({ boot: BOOT, at: '2026-12-09T10:00:05.000Z', attempts: 1 })
    const events = getJobEvents(db, 'r1')
    expect(JSON.parse(events.find((event) => event.event_type === RESTART_AUTO_RESUME_EVENT)!.payload)).toEqual({ boot: BOOT, attempt: 1 })
    expect(logLines('r1')[0]).toContain('continues by itself')
    // Awake from the decision until the resume call returns.
    expect(holds).toEqual(['resume:demo/r1'])
    await vi.waitFor(() => expect(released).toEqual(['resume:demo/r1']))
    // Asked again in the same process (a context reload): never a second time.
    expect(run([orphan], { r1: state() }).get('r1')).toEqual({ action: 'wait', reason: 'already_resumed' })
    expect(resume).toHaveBeenCalledTimes(1)
  })

  it('starts a run that only waited for capacity', async () => {
    const orphan = interrupted('queued')
    db.prepare("INSERT INTO events (job_id, seq, event_type, source, payload) VALUES ('queued', 0, 'log', 'stdout', ?)").run(JSON.stringify({ line: '⏳ Queued (1 in line): waiting.' }))
    expect(run([orphan], {}).get('queued')).toEqual({ action: 'resume', attempt: 1 })
    await vi.waitFor(() => expect(resume).toHaveBeenCalledTimes(1))
  })

  it('carries the wakefulness note into the run when the machine cannot be kept awake', async () => {
    setPowerController({ hold: () => () => {}, status: () => ({ note: 'Specrails cannot keep this machine awake.' }) } as unknown as PowerController)
    run([interrupted('r1')], { r1: state() })
    await vi.waitFor(() => expect(resume).toHaveBeenCalled())
    expect(logLines('r1')[0]).toContain('Specrails cannot keep this machine awake.')
    expect(JSON.parse(getJobEvents(db, 'r1').find((event) => event.event_type === RESTART_AUTO_RESUME_EVENT)!.payload).note).toBe('Specrails cannot keep this machine awake.')
  })

  it('works without a bound power controller', async () => {
    setPowerController(null)
    expect(run([interrupted('r1')], { r1: state() }).get('r1')?.action).toBe('resume')
    await vi.waitFor(() => expect(resume).toHaveBeenCalled())
  })

  it.each([
    ['a run that waited for a person\'s answer', (id: string) => ({ orphan: interrupted(id), state: state({ status: 'paused', coreStatus: 'paused', pendingInterrupts: [{ id: 'q', kind: 'question', nodePath: 'ask' }] }) }), 'waiting_for_person'],
    ['a run parked before the restart', (id: string) => ({ orphan: interrupted(id, 'paused'), state: state({ coreStatus: 'paused' }) }), 'was_not_running'],
    ['a run the person paused', (id: string) => { const orphan = interrupted(id); saveUserPause(db, id, { requestId: 'q', requestedAt: '2026-12-09T09:30:00Z' }); return { orphan, state: state() } }, 'user_paused'],
    ['a run held by a usage limit', (id: string) => { const orphan = interrupted(id); saveLimitPause(db, id, { providerId: 'codex', resumeAt: '2026-12-09T12:00:00Z', autoResume: true, message: 'Usage limit reached', pausedAt: '2026-12-09T09:40:00Z', switchable: false }); return { orphan, state: state({ coreStatus: 'failed' }) } }, 'limit_pause'],
    ['a run held by its budget (retained pause)', (id: string) => { const orphan = interrupted(id); saveRetainedBudgetPause(db, id); return { orphan, state: state({ coreStatus: 'paused' }) } }, 'budget_hold'],
    ['a run held by the daily budget', (id: string) => { const orphan = interrupted(id); saveBudgetHold(db, id, { scope: 'project', resetsAt: '2026-12-10T00:00:00Z' }); return { orphan, state: state({ coreStatus: 'paused' }) } }, 'budget_hold'],
    ['a run with a pending host task', (id: string) => ({ orphan: interrupted(id), state: state({ coreStatus: 'paused', pendingInterrupts: [{ id: 'h', kind: 'host-task', nodePath: 'ci' }] }) }), 'host_task'],
    ['a run whose Core state is unreadable', (id: string) => ({ orphan: interrupted(id), state: state({ coreStatus: 'unavailable' }) }), 'status_unavailable'],
  ] as Array<[string, (id: string) => { orphan: LoopRunRow; state: DefinitionCheckpoint }, string]>)('leaves %s alone, silently', async (_name, arrange, reason) => {
    const { orphan, state: checkpoint } = arrange('r1')
    expect(run([orphan], { r1: checkpoint }).get('r1')).toEqual({ action: 'wait', reason })
    await Promise.resolve()
    expect(resume).not.toHaveBeenCalled()
    expect(readRestartAutoResume(db, 'r1')).toBeNull()
    expect(getJobEvents(db, 'r1')).toEqual([])
    expect(holds).toEqual([])
    expect(getLoopRun(db, 'r1')).toMatchObject({ status: 'paused', restart_reason: 'restart' })
  })

  it('leaves a run whose write step was cut to the person and says why in its log', async () => {
    const orphan = interrupted('r1')
    const plans = run([orphan], { r1: state({ coreStatus: 'interrupted', recoverableSteps: [{ attemptId: 'a1', nodePath: 'implement', scopeId: 's' }] }) })
    expect(plans.get('r1')).toEqual({ action: 'wait', reason: 'interrupted_write' })
    await Promise.resolve()
    expect(resume).not.toHaveBeenCalled()
    expect(logLines('r1')).toEqual([expect.stringContaining('Running that step again is your call')])
    expect(getJobEvents(db, 'r1').some((event) => event.event_type === RESTART_AUTO_RESUME_EVENT)).toBe(false)
    // The reason is a field of the run's hold, not only a line of its log.
    expect(readRestartResumeWait(db, 'r1')).toMatchObject({ code: 'interrupted_write', boot: BOOT })
    expect(readRunHold(db, 'r1')).toMatchObject({ kind: 'restart', code: 'interrupted_write', restartResume: { attempts: 0, limit: 3, last: null } })
  })

  it('asks the person when the app stopped again right after an automatic resume', async () => {
    const orphan = interrupted('r1')
    saveRestartAutoResume(db, 'r1', { boot: 'earlier#1', at: new Date(NOW - 90_000).toISOString(), attempts: 1 })
    expect(run([orphan], { r1: state() }).get('r1')).toEqual({ action: 'wait', reason: 'repeated_interruption' })
    await Promise.resolve()
    expect(resume).not.toHaveBeenCalled()
    expect(logLines('r1')).toEqual([expect.stringContaining('stopped again right after')])
    // The record of the earlier resume is kept as it was.
    expect(readRestartAutoResume(db, 'r1')?.boot).toBe('earlier#1')
    expect(readRunHold(db, 'r1')).toMatchObject({ kind: 'restart', code: 'repeated_interruption', restartResume: { attempts: 1, limit: 3, last: new Date(NOW - 90_000).toISOString() } })
  })

  it('says in the hold that the cap of automatic resumes is reached, and that the setting is off', async () => {
    const capped = interrupted('capped')
    saveRestartAutoResume(db, 'capped', { boot: 'earlier#3', at: new Date(NOW - 3_600_000).toISOString(), attempts: 3 })
    expect(run([capped], { capped: state() }).get('capped')).toEqual({ action: 'wait', reason: 'resume_cap' })
    expect(readRunHold(db, 'capped')).toMatchObject({ kind: 'restart', code: 'resume_cap', restartResume: { attempts: 3, limit: 3 } })
    setResumeRunsAfterRestart(desktopDb, false)
    const off = interrupted('off')
    run([off], { off: state() })
    expect(readRunHold(db, 'off')).toMatchObject({ kind: 'restart', code: 'disabled' })
    await Promise.resolve()
    expect(resume).not.toHaveBeenCalled()
  })

  it('a run that continues by itself carries no reason, and an older one is cleared', async () => {
    const orphan = interrupted('r1')
    saveRestartResumeWait(db, 'r1', { code: 'status_unavailable', boot: 'earlier#1', at: new Date(NOW - 3_600_000).toISOString() })
    expect(run([orphan], { r1: state() }).get('r1')).toEqual({ action: 'resume', attempt: 1 })
    expect(readRestartResumeWait(db, 'r1')).toBeNull()
    await vi.waitFor(() => expect(resume).toHaveBeenCalledTimes(1))
    // A question the restart retained has its own hold: no restart reason is recorded for it.
    const asked = interrupted('asked')
    expect(run([asked], { asked: state({ coreStatus: 'paused', pendingInterrupts: [{ id: 'q', kind: 'question', nodePath: 'architect' }] }) }).get('asked')).toEqual({ action: 'wait', reason: 'waiting_for_person' })
    expect(readRestartResumeWait(db, 'asked')).toBeNull()
  })

  it('does nothing with the setting off', async () => {
    setResumeRunsAfterRestart(desktopDb, false)
    expect(run([interrupted('r1')], { r1: state() }).get('r1')).toEqual({ action: 'wait', reason: 'disabled' })
    await Promise.resolve()
    expect(resume).not.toHaveBeenCalled()
    expect(getJobEvents(db, 'r1')).toEqual([])
  })

  it('ignores legacy-engine runs and decides each run on its own', async () => {
    const legacy = interrupted('legacy')
    db.prepare("UPDATE loop_runs SET engine_version=1 WHERE id='legacy'").run()
    const plans = run([{ ...legacy, engine_version: 1 }, interrupted('a'), interrupted('b')], {
      a: state(), b: state({ coreStatus: 'paused', pendingInterrupts: [{ id: 'q', kind: 'approval', nodePath: 'gate' }] }),
    })
    expect([...plans.keys()]).toEqual(['a', 'b'])
    await vi.waitFor(() => expect(resume).toHaveBeenCalledTimes(1))
    expect(resume.mock.calls[0][1]).toBe('a')
  })

  it('a refused resume leaves the run paused for the person, says so, and releases the hold', async () => {
    resume = vi.fn(async () => ({ status: 409, body: { error: 'restart_resume_needs_person' } }))
    run([interrupted('r1')], { r1: state() })
    await vi.waitFor(() => expect(released).toEqual(['resume:demo/r1']))
    expect(logLines('r1').at(-1)).toContain('could not continue by itself')
    expect(getLoopRun(db, 'r1')).toMatchObject({ status: 'paused', restart_reason: 'restart' })
    // Still this restart's one attempt.
    expect(readRestartAutoResume(db, 'r1')?.attempts).toBe(1)
    // And the hold says the automatic resume was tried and refused.
    expect(readRunHold(db, 'r1')).toMatchObject({ kind: 'restart', code: 'resume_failed', restartResume: { attempts: 1, limit: 3 } })
  })

  it('a resume that throws is logged and releases the hold', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    resume = vi.fn(async () => { throw new Error('boom') })
    run([interrupted('r1')], { r1: state() })
    await vi.waitFor(() => expect(released).toEqual(['resume:demo/r1']))
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('resume of r1 failed'), expect.any(Error))
  })

  it('does not resume once the project context was replaced', async () => {
    run([interrupted('r1')], { r1: state() }, () => false)
    await vi.waitFor(() => expect(released).toEqual(['resume:demo/r1']))
    expect(resume).not.toHaveBeenCalled()
  })
})
