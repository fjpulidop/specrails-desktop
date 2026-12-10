import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createJob, getJobEvents, initDb, type DbInstance } from '../../../db'
import { createLoopRun } from './loop-runs-store'
import {
  REPEAT_WINDOW_MS, RESTART_AUTO_RESUME_EVENT, RESTART_AUTO_RESUME_LIMIT, RESTART_AUTO_RESUME_LINE, RESTART_WAIT_CODES, clearRestartResumeWait, planRestartResume, readRestartAutoResume, readRestartResumeOfHold,
  readRestartResumeWait, recordRestartResumeDecision, restartWaitLine, saveRestartAutoResume, saveRestartResumeWait, sweepRestartAutoResumes, writeRestartResumeHistory, type RestartResumeFacts, type RestartResumeWait,
} from './loop-restart-resume'

const BOOT = '2026-12-09T10:00:00.000Z#1'
const NOW = Date.parse('2026-12-09T10:00:05.000Z')

/** A run that was executing a read or control step when the app stopped. */
const facts = (over: Partial<RestartResumeFacts> = {}): RestartResumeFacts => ({
  enabled: true, boot: BOOT, nowMs: NOW,
  run: { status: 'paused', restartReason: 'restart', engineVersion: 2 },
  statusBeforeRestart: 'running', neverReachedCore: false, userPaused: false, limitPaused: false, budgetHeld: false,
  core: { status: 'running', pendingInterruptKinds: [], recoverableSteps: 0 },
  previous: null, ...over,
})

describe('what startup does with a run the restart left paused', () => {
  it('resumes a run that was executing and needs nobody', () => {
    expect(planRestartResume(facts())).toEqual({ action: 'resume', attempt: 1 })
    expect(planRestartResume(facts({ core: { status: 'paused', pendingInterruptKinds: [], recoverableSteps: 0 } }))).toEqual({ action: 'resume', attempt: 1 })
    expect(planRestartResume(facts({ core: { status: 'interrupted', pendingInterruptKinds: [], recoverableSteps: 0 } }))).toEqual({ action: 'resume', attempt: 1 })
  })

  it('starts a run that only waited for capacity, without asking Core', () => {
    expect(planRestartResume(facts({ neverReachedCore: true, core: null }))).toEqual({ action: 'resume', attempt: 1 })
  })

  it.each([
    ['the setting is off', { enabled: false }, 'disabled'],
    ['the run is gone', { run: null }, 'not_restart_paused'],
    ['the run already moved on', { run: { status: 'running', restartReason: null, engineVersion: 2 } }, 'not_restart_paused'],
    ['the run settled', { run: { status: 'completed', restartReason: 'restart', engineVersion: 2 } }, 'not_restart_paused'],
    ['a legacy run', { run: { status: 'paused', restartReason: 'restart', engineVersion: 1 } }, 'not_restart_paused'],
    ['it was waiting before the restart', { statusBeforeRestart: 'paused' }, 'was_not_running'],
    ['the person paused it', { userPaused: true }, 'user_paused'],
    ['a usage limit holds it', { limitPaused: true }, 'limit_pause'],
    ['a budget holds it', { budgetHeld: true }, 'budget_hold'],
    ['a question is open', { core: { status: 'paused', pendingInterruptKinds: ['question'], recoverableSteps: 0 } }, 'waiting_for_person'],
    ['an approval is open', { core: { status: 'paused', pendingInterruptKinds: ['host-task', 'approval'], recoverableSteps: 0 } }, 'waiting_for_person'],
    ['a gate is open', { core: { status: 'paused', pendingInterruptKinds: ['gate'], recoverableSteps: 0 } }, 'waiting_for_person'],
    ['a host task is pending', { core: { status: 'paused', pendingInterruptKinds: ['host-task'], recoverableSteps: 0 } }, 'host_task'],
    ['Core could not be read', { core: { status: 'unavailable', pendingInterruptKinds: [], recoverableSteps: 0 } }, 'status_unavailable'],
    ['there is no probe', { core: null }, 'status_unavailable'],
    ['Core reports it failed', { core: { status: 'failed', pendingInterruptKinds: [], recoverableSteps: 0 } }, 'not_interrupted'],
    ['Core reports it cancelled', { core: { status: 'cancelled', pendingInterruptKinds: [], recoverableSteps: 0 } }, 'not_interrupted'],
    ['Core reports it succeeded', { core: { status: 'succeeded', pendingInterruptKinds: [], recoverableSteps: 0 } }, 'not_interrupted'],
    ['a write step was cut', { core: { status: 'interrupted', pendingInterruptKinds: [], recoverableSteps: 1 } }, 'interrupted_write'],
    ['this process already resumed it', { previous: { boot: BOOT, at: new Date(NOW - 60 * 60_000).toISOString(), attempts: 1 } }, 'already_resumed'],
    ['it stopped again right after an automatic resume', { previous: { boot: 'earlier#9', at: new Date(NOW - 60_000).toISOString(), attempts: 1 } }, 'repeated_interruption'],
    ['it stopped again exactly at the window', { previous: { boot: 'earlier#9', at: new Date(NOW - REPEAT_WINDOW_MS).toISOString(), attempts: 1 } }, 'repeated_interruption'],
  ] as Array<[string, Partial<RestartResumeFacts>, string]>)('waits for the person when %s', (_name, over, reason) => {
    expect(planRestartResume(facts(over))).toEqual({ action: 'wait', reason })
  })

  it('never resumes for the person even with the setting on and everything else clear', () => {
    // The person's pause and an open question win over every other fact.
    expect(planRestartResume(facts({ userPaused: true, neverReachedCore: true })).action).toBe('wait')
    expect(planRestartResume(facts({ core: { status: 'running', pendingInterruptKinds: ['question'], recoverableSteps: 0 } })).action).toBe('wait')
  })

  it('resumes again after a later restart once the earlier resume is well behind', () => {
    const previous = { boot: 'earlier#9', at: new Date(NOW - REPEAT_WINDOW_MS - 1).toISOString(), attempts: 2 }
    expect(planRestartResume(facts({ previous }))).toEqual({ action: 'resume', attempt: 3 })
  })

  it('never resumes one run by itself more than the total cap, however long ago the last resume was', () => {
    // The native shell relaunches a server that dies: a run that brings it down after more than
    // five minutes of work would otherwise be resumed, and billed, on every relaunch.
    const long = new Date(NOW - 24 * 60 * 60_000).toISOString()
    expect(planRestartResume(facts({ previous: { boot: 'earlier#9', at: long, attempts: RESTART_AUTO_RESUME_LIMIT - 1 } }))).toEqual({ action: 'resume', attempt: RESTART_AUTO_RESUME_LIMIT })
    expect(planRestartResume(facts({ previous: { boot: 'earlier#9', at: long, attempts: RESTART_AUTO_RESUME_LIMIT } }))).toEqual({ action: 'wait', reason: 'resume_cap' })
    expect(planRestartResume(facts({ previous: { boot: 'earlier#9', at: long, attempts: RESTART_AUTO_RESUME_LIMIT + 4 } }))).toEqual({ action: 'wait', reason: 'resume_cap' })
    expect(RESTART_AUTO_RESUME_LIMIT).toBe(3)
    // The person is told, and their own Resume is untouched by the cap.
    expect(restartWaitLine('resume_cap')).toContain(`already continued by itself after ${RESTART_AUTO_RESUME_LIMIT} restarts`)
    expect(restartWaitLine('resume_cap')).toContain('Resume continues it')
  })

  it('says why only for the reasons the person can act on', () => {
    expect(restartWaitLine('interrupted_write')).toContain('Resume continues from it')
    expect(restartWaitLine('repeated_interruption')).toContain('stopped again')
    for (const reason of ['disabled', 'user_paused', 'limit_pause', 'budget_hold', 'waiting_for_person', 'host_task', 'was_not_running', 'already_resumed', 'status_unavailable', 'not_interrupted', 'not_restart_paused'] as const) {
      expect(restartWaitLine(reason)).toBeNull()
    }
  })
})

describe('the durable record and the run history', () => {
  let db: DbInstance
  const run = (id: string, status = 'paused') => {
    createJob(db, { id, command: 'loop:implement', started_at: '2026-12-09T09:00:00Z', owner: 'loop' })
    createLoopRun(db, { id, projectId: 'p1', loopId: 'implement', ticketIds: [], provider: 'claude', model: 'haiku', iterationLimit: 3, startedAt: '2026-12-09T09:00:00Z' })
    db.prepare('UPDATE loop_runs SET engine_version=2, status=? WHERE id=?').run(status, id)
  }
  beforeEach(() => { db = initDb(':memory:') })

  it('round-trips a record and rejects a malformed one', () => {
    expect(readRestartAutoResume(db, 'r1')).toBeNull()
    saveRestartAutoResume(db, 'r1', { boot: BOOT, at: '2026-12-09T10:00:05.000Z', attempts: 2 })
    expect(readRestartAutoResume(db, 'r1')).toEqual({ boot: BOOT, at: '2026-12-09T10:00:05.000Z', attempts: 2 })
    db.prepare("INSERT OR REPLACE INTO queue_state (key, value) VALUES ('restart_auto_resume:r2', '{not json')").run()
    expect(readRestartAutoResume(db, 'r2')).toBeNull()
    db.prepare("INSERT OR REPLACE INTO queue_state (key, value) VALUES ('restart_auto_resume:r3', ?)").run(JSON.stringify({ boot: BOOT, at: 'never' }))
    expect(readRestartAutoResume(db, 'r3')).toBeNull()
    db.prepare("INSERT OR REPLACE INTO queue_state (key, value) VALUES ('restart_auto_resume:r4', ?)").run(JSON.stringify({ boot: BOOT, at: '2026-12-09T10:00:05.000Z', attempts: -4 }))
    expect(readRestartAutoResume(db, 'r4')?.attempts).toBe(1)
  })

  it('sweeps the records of runs that are no longer active, and only those', () => {
    run('active'); run('running', 'running'); run('done', 'completed')
    for (const id of ['active', 'running', 'done', 'deleted']) saveRestartAutoResume(db, id, { boot: BOOT, at: '2026-12-09T10:00:05.000Z', attempts: 1 })
    db.prepare("INSERT OR REPLACE INTO queue_state (key, value) VALUES ('user_pause:done', '{}')").run()
    expect(sweepRestartAutoResumes(db)).toBe(2)
    expect(readRestartAutoResume(db, 'active')).not.toBeNull()
    expect(readRestartAutoResume(db, 'running')).not.toBeNull()
    expect(readRestartAutoResume(db, 'done')).toBeNull()
    expect(readRestartAutoResume(db, 'deleted')).toBeNull()
    expect(db.prepare("SELECT 1 FROM queue_state WHERE key = 'user_pause:done'").get()).toBeDefined()
  })

  it('keeps why a run was not continued by itself as a structured record, for the reasons a person must know', () => {
    const at = '2026-12-09T10:00:05.000Z'
    expect(readRestartResumeWait(db, 'r1')).toBeNull()
    // Every reason a person can act on is a code; the log line of each of them has one.
    for (const reason of ['interrupted_write', 'repeated_interruption', 'resume_cap'] as const) expect(RESTART_WAIT_CODES).toContain(reason)
    for (const code of RESTART_WAIT_CODES) {
      recordRestartResumeDecision(db, 'r1', code === 'resume_failed' ? { action: 'wait', reason: 'status_unavailable' } : { action: 'wait', reason: code as RestartResumeWait }, BOOT, at)
      if (code === 'resume_failed') saveRestartResumeWait(db, 'r1', { code, boot: BOOT, at })
      expect(readRestartResumeWait(db, 'r1'), code).toEqual({ code, boot: BOOT, at })
    }
    // The same process seeing its own decision again changes nothing.
    recordRestartResumeDecision(db, 'r1', { action: 'wait', reason: 'already_resumed' }, BOOT, at)
    expect(readRestartResumeWait(db, 'r1')?.code).toBe('resume_failed')
    // A decision that has its own hold (a question, a usage limit, the person's pause) or a resume clears an older reason.
    for (const plan of [{ action: 'wait', reason: 'waiting_for_person' }, { action: 'wait', reason: 'limit_pause' }, { action: 'wait', reason: 'user_paused' }, { action: 'resume', attempt: 2 }] as const) {
      saveRestartResumeWait(db, 'r1', { code: 'interrupted_write', boot: BOOT, at })
      recordRestartResumeDecision(db, 'r1', plan, BOOT, at)
      expect(readRestartResumeWait(db, 'r1'), JSON.stringify(plan)).toBeNull()
    }
    // A malformed or unknown record reads as none.
    db.prepare("INSERT OR REPLACE INTO queue_state (key, value) VALUES ('restart_resume_wait:r2', '{not json')").run()
    db.prepare("INSERT OR REPLACE INTO queue_state (key, value) VALUES ('restart_resume_wait:r3', ?)").run(JSON.stringify({ code: 'because', boot: BOOT, at }))
    expect([readRestartResumeWait(db, 'r2'), readRestartResumeWait(db, 'r3')]).toEqual([null, null])
    // Recording never throws into startup.
    const broken = { prepare: () => { throw new Error('database is closed') } } as unknown as DbInstance
    expect(() => recordRestartResumeDecision(broken, 'r1', { action: 'wait', reason: 'resume_cap' }, BOOT, at)).not.toThrow()
    expect(readRestartResumeOfHold(broken, 'r1')).toBeNull()
  })

  it('reads what the hold of a restart-paused run says: the reason, the automatic resumes so far, their cap and the last one', () => {
    expect(readRestartResumeOfHold(db, 'r1')).toBeNull()
    saveRestartResumeWait(db, 'r1', { code: 'interrupted_write', boot: BOOT, at: '2026-12-09T10:00:05.000Z' })
    expect(readRestartResumeOfHold(db, 'r1')).toEqual({ code: 'interrupted_write', attempts: 0, limit: RESTART_AUTO_RESUME_LIMIT, last: null })
    saveRestartAutoResume(db, 'r1', { boot: 'earlier#1', at: '2026-12-09T09:00:00.000Z', attempts: 3 })
    saveRestartResumeWait(db, 'r1', { code: 'resume_cap', boot: BOOT, at: '2026-12-09T10:00:05.000Z' })
    expect(readRestartResumeOfHold(db, 'r1')).toEqual({ code: 'resume_cap', attempts: 3, limit: RESTART_AUTO_RESUME_LIMIT, last: '2026-12-09T09:00:00.000Z' })
    // A run that continued by itself and is paused by a later restart nothing judged yet: the count without a reason.
    clearRestartResumeWait(db, 'r1')
    expect(readRestartResumeOfHold(db, 'r1')).toEqual({ code: null, attempts: 3, limit: RESTART_AUTO_RESUME_LIMIT, last: '2026-12-09T09:00:00.000Z' })
  })

  it('sweeps the reasons of runs that are no longer active with their resume records', () => {
    run('active'); run('done', 'completed')
    for (const id of ['active', 'done', 'deleted']) saveRestartResumeWait(db, id, { code: 'resume_cap', boot: BOOT, at: '2026-12-09T10:00:05.000Z' })
    expect(sweepRestartAutoResumes(db)).toBe(2)
    expect(readRestartResumeWait(db, 'active')?.code).toBe('resume_cap')
    expect([readRestartResumeWait(db, 'done'), readRestartResumeWait(db, 'deleted')]).toEqual([null, null])
  })

  it('writes the line and the run event after the run\'s last event, and tells the live surfaces', () => {
    run('r1')
    const emit = vi.fn()
    writeRestartResumeHistory(db, emit, 'r1', RESTART_AUTO_RESUME_LINE, { boot: BOOT, attempt: 1, note: 'On battery' }, new Date('2026-12-09T10:00:05.000Z'))
    writeRestartResumeHistory(db, emit, 'r1', '\n■ waits', undefined, new Date('2026-12-09T10:00:06.000Z'))
    const events = getJobEvents(db, 'r1')
    expect(events.map((event) => event.event_type)).toEqual(['log', RESTART_AUTO_RESUME_EVENT, 'log'])
    expect(events.map((event) => event.seq)).toEqual([0, 1, 2])
    expect(JSON.parse(events[1].payload)).toEqual({ boot: BOOT, attempt: 1, note: 'On battery' })
    expect(emit).toHaveBeenCalledTimes(3)
    expect(emit).toHaveBeenCalledWith(expect.objectContaining({ type: 'event', jobId: 'r1', event_type: RESTART_AUTO_RESUME_EVENT, seq: 1 }))
  })

  it('never throws when the history cannot be written', () => {
    db.close()
    expect(() => writeRestartResumeHistory(db, vi.fn(), 'r1', 'line')).not.toThrow()
  })
})
