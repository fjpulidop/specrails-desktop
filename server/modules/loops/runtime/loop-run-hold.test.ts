import { describe, it, expect, beforeEach } from 'vitest'
import { initDb, createJob, appendEvent, type DbInstance } from '../../../db'
import { createLoopRun, pauseLoopRun } from './loop-runs-store'
import { saveLimitPause } from './loop-limit-pauses'
import { deriveRunHold, readRunHold, readRunHolds, runHoldsSql, type RunHoldFacts } from './loop-run-hold'
import { RESTART_AUTO_RESUME_LIMIT, saveRestartAutoResume, saveRestartResumeWait } from './loop-restart-resume'

const facts = (over: Partial<RunHoldFacts> = {}): RunHoldFacts => ({
  loopStatus: 'paused', restartReason: null, checkpoint: null, retainedLimit: null, live: null,
  restartPending: false, lastActivityAt: '2026-11-19T14:51:45.000Z', ...over,
})

// The checkpoint startup recovery writes for a run the restart cut off mid developer step.
const RESTART_CHECKPOINT = {
  coreStatus: 'running', status: 'interrupted', lease: { active: false }, pendingInterrupts: [],
  recoverableSteps: [{ attemptId: 'a3e7afe4', nodePath: 'developer', scopeId: 'root' }],
}
const LIMIT = { providerId: 'claude', resumeAt: '2026-11-19T18:00:00.000Z', autoResume: true, message: 'limit', pausedAt: '2026-11-19T15:00:00.000Z', switchable: false }

describe('deriveRunHold', () => {
  it('a run paused by an app restart is a restart hold of the step that was working, since its last event', () => {
    expect(deriveRunHold(facts({ restartReason: 'restart', checkpoint: RESTART_CHECKPOINT })))
      .toEqual({ kind: 'restart', step: 'developer', since: '2026-11-19T14:51:45.000Z' })
  })

  it('a restart hold says why Specrails did not continue the run by itself, and how often it already did', () => {
    const resume = { code: 'interrupted_write' as const, attempts: 1, limit: 3, last: '2026-11-19T14:00:00.000Z' }
    expect(deriveRunHold(facts({ restartReason: 'restart', checkpoint: RESTART_CHECKPOINT, restartResume: resume })))
      .toEqual({ kind: 'restart', step: 'developer', since: '2026-11-19T14:51:45.000Z', code: 'interrupted_write', restartResume: { attempts: 1, limit: 3, last: '2026-11-19T14:00:00.000Z' } })
    // Resumes on record and no reason: the count travels, no code is invented.
    const counted = deriveRunHold(facts({ restartReason: 'restart', restartResume: { code: null, attempts: 2, limit: 3, last: null } }))!
    expect(counted).toMatchObject({ kind: 'restart', restartResume: { attempts: 2, limit: 3, last: null } })
    expect(counted).not.toHaveProperty('code')
    // The reason belongs to the restart hold only: a question, a usage limit or the person's pause keep their own.
    expect(deriveRunHold(facts({ restartReason: 'restart', restartResume: resume, checkpoint: { pendingInterrupts: [{ kind: 'question', nodePath: 'architect' }] } }))).not.toHaveProperty('code')
    expect(deriveRunHold(facts({ restartReason: 'restart', restartResume: resume, retainedLimit: LIMIT }))).not.toHaveProperty('restartResume')
    expect(deriveRunHold(facts({ restartReason: 'user_paused', restartResume: resume }))).not.toHaveProperty('code')
  })

  it('a run startup recovery has not reconciled yet reads as paused by the restart at once', () => {
    expect(deriveRunHold(facts({ loopStatus: 'running', restartPending: true }))?.kind).toBe('restart')
    // Without the startup mark a running row is genuinely working.
    expect(deriveRunHold(facts({ loopStatus: 'running' }))).toBeNull()
  })

  it('an interrupted write outside a restart is its own hold', () => {
    expect(deriveRunHold(facts({ checkpoint: { status: 'interrupted', recoverableSteps: [{ attemptId: 'x', nodePath: 'fixer', scopeId: 'root' }] } })))
      .toMatchObject({ kind: 'interrupted', step: 'fixer' })
  })

  it('a usage limit (live or retained over a restart) waits for its reset', () => {
    expect(deriveRunHold(facts({ live: { budget: false, limit: LIMIT, pending: [] } })))
      .toMatchObject({ kind: 'provider_limit', since: LIMIT.pausedAt, resumeAt: LIMIT.resumeAt })
    expect(deriveRunHold(facts({ restartReason: 'restart', retainedLimit: LIMIT, checkpoint: RESTART_CHECKPOINT })))
      .toMatchObject({ kind: 'provider_limit' })
  })

  it('the budget cap and a question are their own holds', () => {
    expect(deriveRunHold(facts({ restartReason: 'budget_paused' }))?.kind).toBe('budget')
    expect(deriveRunHold(facts({ live: { budget: true, limit: null, pending: [] } }))?.kind).toBe('budget')
    expect(deriveRunHold(facts({ live: { budget: false, limit: null, pending: [{ kind: 'question' }] } }))?.kind).toBe('question')
    expect(deriveRunHold(facts({ live: { budget: false, limit: null, pending: [{ kind: 'approval' }] } }))?.kind).toBe('approval')
    // A question retained over a restart is still a question, not a restart.
    expect(deriveRunHold(facts({ restartReason: 'restart', checkpoint: { pendingInterrupts: [{ kind: 'question', nodePath: 'architect' }] } })))
      .toMatchObject({ kind: 'question', step: 'architect' })
  })

  it('a host task is the host working, never a hold', () => {
    expect(deriveRunHold(facts({ loopStatus: 'running', checkpoint: { pendingInterrupts: [{ kind: 'host-task' }] } }))).toBeNull()
  })
})

describe('readRunHolds', () => {
  let db: DbInstance
  beforeEach(() => { db = initDb(':memory:') })

  function run(id: string) {
    createLoopRun(db, { id, projectId: 'p1', loopId: 'factory:implement', loopName: 'Implement', railIndex: 0, ticketId: 15, provider: 'claude', model: 'haiku', reasoningEffort: null, iterationLimit: 1, startedAt: '2026-11-19T14:35:16.238Z' })
    createJob(db, { id, command: 'loop: Implement #15', started_at: '2026-11-19T14:35:16.238Z', provider: 'claude', owner: 'loop' })
  }

  it('reads the restart hold of a paused run whose job row still says running', () => {
    run('r1')
    appendEvent(db, 'r1', 0, { event_type: 'log', source: 'stdout', payload: '{}' })
    db.prepare("UPDATE events SET timestamp = '2026-11-19 14:51:45' WHERE job_id = 'r1'").run()
    db.prepare("UPDATE loop_runs SET status='paused', restart_reason='restart', runtime_status_json=? WHERE id='r1'").run(JSON.stringify(RESTART_CHECKPOINT))
    expect(readRunHold(db, 'r1')).toEqual({ kind: 'restart', step: 'developer', since: '2026-11-19T14:51:45.000Z' })
  })

  it('reads the last event of a run with many events by one index seek, the same as a full read', () => {
    run('long'); run('other')
    const insert = db.prepare('INSERT INTO events (job_id, seq, event_type, source, payload, timestamp) VALUES (?, ?, ?, ?, ?, ?)')
    const base = Date.parse('2026-11-19T10:00:00.000Z')
    db.transaction(() => {
      for (let seq = 0; seq < 20_000; seq++) {
        // Explicit activity times arrive out of order; both stored formats (SQLite UTC and ISO) occur.
        const at = new Date(base + ((seq * 7_919) % 20_000) * 1_000).toISOString()
        insert.run('long', seq, 'log', 'stdout', '{}', seq % 2 ? at : at.replace('T', ' ').slice(0, 19))
        insert.run('other', seq, 'log', 'stdout', '{}', '2026-11-20 09:00:00')
      }
    })()
    db.prepare("UPDATE loop_runs SET status='paused', restart_reason='user_paused' WHERE id='long'").run()
    const fullRead = (db.prepare("SELECT MAX(timestamp) AS at FROM events NOT INDEXED WHERE job_id = 'long'").get() as { at: string }).at
    expect(readRunHold(db, 'long')).toMatchObject({ kind: 'paused', byYou: true, since: new Date(`${fullRead.replace(' ', 'T')}${fullRead.includes('T') ? '' : 'Z'}`).toISOString() })
    const plan = (db.prepare(`EXPLAIN QUERY PLAN ${runHoldsSql(1)}`).all('long') as Array<{ detail: string }>).map((row) => row.detail)
    expect(plan).toContain('SEARCH e USING COVERING INDEX idx_events_job_timestamp (job_id=?)')
  })

  it('reads the recorded reason and the automatic resumes into the restart hold, and only there', () => {
    run('cut'); run('asked')
    for (const id of ['cut', 'asked']) {
      db.prepare("UPDATE loop_runs SET status='paused', restart_reason='restart' WHERE id=?").run(id)
      saveRestartResumeWait(db, id, { code: 'resume_cap', boot: 'b#1', at: '2026-11-19T15:00:00.000Z' })
      saveRestartAutoResume(db, id, { boot: 'a#1', at: '2026-11-19T14:40:00.000Z', attempts: 3 })
    }
    expect(readRunHold(db, 'cut')).toMatchObject({ kind: 'restart', code: 'resume_cap', restartResume: { attempts: 3, limit: RESTART_AUTO_RESUME_LIMIT, last: '2026-11-19T14:40:00.000Z' } })
    // A run the live process holds on a question is that question, whatever an older record says.
    const live = readRunHold(db, 'asked', { livePause: () => ({ budget: false, limit: null, pending: [{ kind: 'question' }] }) })!
    expect(live.kind).toBe('question')
    expect(live).not.toHaveProperty('code')
    // A run paused for another reason never reads the record.
    db.prepare("UPDATE loop_runs SET restart_reason='user_paused' WHERE id='asked'").run()
    expect(readRunHold(db, 'asked')).not.toHaveProperty('restartResume')
  })

  it('omits working runs and reads retained usage limits and startup-pending runs', () => {
    run('working'); run('limited'); run('booting')
    pauseLoopRun(db, 'limited', undefined, 'limit_paused')
    saveLimitPause(db, 'limited', LIMIT)
    const holds = readRunHolds(db, ['working', 'limited', 'booting', 'not-a-loop'], { restartPending: new Set(['booting']) })
    expect(holds.has('working')).toBe(false)
    expect(holds.get('limited')?.kind).toBe('provider_limit')
    expect(holds.get('booting')?.kind).toBe('restart')
    expect(holds.has('not-a-loop')).toBe(false)
  })

  it('prefers the live manager pause and survives a failing source', () => {
    run('asked')
    pauseLoopRun(db, 'asked')
    expect(readRunHold(db, 'asked', { livePause: () => ({ budget: false, limit: null, pending: [{ kind: 'question' }] }) })?.kind).toBe('question')
    expect(readRunHold(db, 'asked', { livePause: () => { throw new Error('gone') } })?.kind).toBe('paused')
  })
})
