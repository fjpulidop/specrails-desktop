import { describe, expect, it, vi } from 'vitest'
import { createRulesInventoryRuns } from './rules-inventory-runs'

const project = { id: 'p1', slug: 'rules', path: '/repo' }
const ok = { ok: true, exitCode: 0, output: 'done' }

describe('rules inventory runs', () => {
  it('runs and records the run', async () => {
    const run = vi.fn(async () => ok)
    const runs = createRulesInventoryRuns({ run, now: () => 't1' })
    await expect(runs.run(project, 'manual')).resolves.toEqual(ok)
    expect(run).toHaveBeenCalledWith(project)
    expect(runs.lastRun('p1')).toEqual({ trigger: 'manual', ok: true, exitCode: 0, output: null, at: 't1' })
  })

  it('never overlaps a run in flight and keeps a failure for the panel without throwing', async () => {
    let release!: () => void
    const runs = createRulesInventoryRuns({ run: () => new Promise((resolve) => { release = () => resolve({ ok: false, exitCode: 3, output: 'x'.repeat(5000) }) }) })
    const manual = runs.run(project, 'manual')
    expect(runs.isRunning('p1')).toBe(true)
    await expect(runs.run(project, 'manual')).resolves.toBeNull()
    release()
    await manual
    expect(runs.isRunning('p1')).toBe(false)
    expect(runs.lastRun('p1')).toMatchObject({ ok: false, exitCode: 3 })
    expect(runs.lastRun('p1')!.output!.length).toBe(2000)
    const failing = createRulesInventoryRuns({ run: async () => { throw new Error('Core is unavailable') } })
    await expect(failing.run(project, 'manual')).resolves.toMatchObject({ ok: false })
    expect(failing.lastRun('p1')).toMatchObject({ trigger: 'manual', ok: false, output: 'Core is unavailable' })
    runs.forget('p1')
    expect(runs.lastRun('p1')).toBeNull()
  })
})
