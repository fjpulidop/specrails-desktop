import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createJob, initDb, type DbInstance } from './db'
import { initDesktopDb, setDesktopSetting, RESUME_ON_DAILY_RESET_KEY } from './desktop-db'
import { saveBudgetHold } from './modules/loops/runtime/loop-budget-pauses'
import { saveLimitPause } from './modules/loops/runtime/loop-limit-pauses'
import { createLoopRun } from './modules/loops/runtime/loop-runs-store'
import { saveUserPause } from './modules/loops/runtime/loop-user-pauses'
import { getPowerController, type PowerController } from './modules/power'
import { readPowerHolders, startPowerManagement } from './power-wiring'

let db: DbInstance
let desktopDb: DbInstance

function loopRun(id: string, status: 'running' | 'paused' | 'completed') {
  createJob(db, { id, command: 'loop:implement', started_at: '2026-12-09T09:00:00Z', owner: 'loop' })
  createLoopRun(db, { id, projectId: 'p1', loopId: 'implement', ticketIds: [], provider: 'codex', model: 'gpt', iterationLimit: 3, startedAt: '2026-12-09T09:00:00Z' })
  db.prepare('UPDATE loop_runs SET engine_version=2, status=? WHERE id=?').run(status, id)
  if (status !== 'running') db.prepare("UPDATE jobs SET status='failed' WHERE id=?").run(id)
}
const limit = (autoResume: boolean, resumeAt: string | null = '2026-12-09T12:00:00Z') => ({ providerId: 'codex', resumeAt, autoResume, message: 'Usage limit reached', pausedAt: '2026-12-09T09:40:00Z', switchable: false })
const sources = (missions: string[] = []) => ({ desktopDb, projects: () => [{ slug: 'demo', db }], missionTurns: () => missions })

beforeEach(() => { db = initDb(':memory:'); desktopDb = initDesktopDb(':memory:') })
afterEach(() => { vi.restoreAllMocks() })

describe('what keeps the machine awake', () => {
  it('nothing when nothing is active', () => {
    loopRun('done', 'completed')
    loopRun('waiting', 'paused')
    expect(readPowerHolders(sources())).toEqual([])
  })

  it('a running loop run (once), a running rail job and a mission turn', () => {
    loopRun('r1', 'running')
    createJob(db, { id: 'j1', command: 'implement', started_at: '2026-12-09T09:00:00Z' })
    expect(readPowerHolders(sources(['c1'])).sort()).toEqual(['job:demo/j1', 'mission:c1', 'run:demo/r1'])
  })

  it('a run waiting for a usage-limit reset with its automatic resume on, never one the person paused or turned off', () => {
    loopRun('auto', 'paused'); saveLimitPause(db, 'auto', limit(true))
    loopRun('manual', 'paused'); saveLimitPause(db, 'manual', limit(false))
    loopRun('unknown-reset', 'paused'); saveLimitPause(db, 'unknown-reset', limit(true, null))
    loopRun('mine', 'paused'); saveLimitPause(db, 'mine', limit(true)); saveUserPause(db, 'mine', { requestId: 'q', requestedAt: '2026-12-09T09:30:00Z' })
    loopRun('settled', 'completed'); saveLimitPause(db, 'settled', limit(true))
    expect(readPowerHolders(sources())).toEqual(['resume:demo/auto'])
  })

  it('a run held by the daily budget that resumes at the reset, unless that setting is off', () => {
    loopRun('held', 'paused'); saveBudgetHold(db, 'held', { scope: 'project', resetsAt: '2026-12-10T00:00:00Z' })
    expect(readPowerHolders(sources())).toEqual(['resume:demo/held'])
    setDesktopSetting(desktopDb, RESUME_ON_DAILY_RESET_KEY, 'false')
    expect(readPowerHolders(sources())).toEqual([])
  })

  it('on battery a scheduled resume does not hold the machine awake, work that executes still does', () => {
    loopRun('auto', 'paused'); saveLimitPause(db, 'auto', limit(true))
    loopRun('held', 'paused'); saveBudgetHold(db, 'held', { scope: 'project', resetsAt: '2026-12-10T00:00:00Z' })
    loopRun('r1', 'running')
    expect(readPowerHolders({ ...sources(), powerSource: () => 'battery' })).toEqual(['run:demo/r1'])
    expect(readPowerHolders({ ...sources(), powerSource: () => 'ac' }).sort()).toEqual(['resume:demo/auto', 'resume:demo/held', 'run:demo/r1'])
    expect(readPowerHolders({ ...sources(), powerSource: () => { throw new Error('no pmset') } })).toHaveLength(3)
  })

  it('an autonomous mission that may continue on its own holds like a scheduled resume (not on battery); missions with work in flight always hold', () => {
    const missions = { ...sources(['working']), missionResumes: () => ['autonomous'] }
    expect(readPowerHolders({ ...missions, powerSource: () => 'ac' }).sort()).toEqual(['mission:working', 'resume:mission/autonomous'])
    expect(readPowerHolders({ ...missions, powerSource: () => 'battery' })).toEqual(['mission:working'])
    expect(readPowerHolders({ ...sources(), missionResumes: () => { throw new Error('not started') } })).toEqual([])
  })

  it('skips a project whose database cannot be read and a mission host that is not ready', () => {
    loopRun('r1', 'running')
    const closed = initDb(':memory:'); closed.close()
    const keys = readPowerHolders({ desktopDb, projects: () => [{ slug: 'gone', db: closed }, { slug: 'demo', db }], missionTurns: () => { throw new Error('not started') } })
    expect(keys).toEqual(['run:demo/r1'])
  })
})

describe('the process wiring', () => {
  it('binds the controller, feeds it at once and unbinds it on dispose', () => {
    loopRun('r1', 'running')
    const scopes: Array<[string, readonly string[]]> = []
    const controller = { setScope: (scope: string, keys: readonly string[]) => { scopes.push([scope, keys]) }, dispose: vi.fn() } as unknown as PowerController
    const power = startPowerManagement({ ...sources(), powerSource: () => 'ac' }, { controller })
    expect(getPowerController()).toBe(controller)
    expect(scopes).toEqual([['work', ['run:demo/r1']]])
    power.dispose()
    expect(controller.dispose).toHaveBeenCalledTimes(1)
    expect(getPowerController()).toBeNull()
  })
})
