import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DelegatedStep } from '../domain'
import { PARENT, closeHarnesses, delegationHarness as harness } from './fixtures'

afterEach(closeHarnesses)

const delegate = (h: ReturnType<typeof harness>, input: Record<string, unknown> = {}) => h.service.delegate(PARENT, { step: 'Add export', brief: 'Add a CSV export.', ...input })

describe('delegated steps: run and integrate', () => {
  it('prepares, runs, verifies and integrates a step at a safe point', async () => {
    const h = harness()
    const queued = await delegate(h, { budgetUsd: 1.5 })
    expect(queued.state).toBe('queued')
    await h.service.idle()
    let step = h.service.get(queued.id)
    expect(step).toMatchObject({ state: 'running', baseSha: 'base-1', branch: `sr/p/step-${queued.id}`, worktreePath: `/wt/${queued.id}`, budgetUsd: 1.5 })
    expect(h.launched).toEqual([step.runId])
    h.service.observe({ type: 'event', jobId: step.runId, event_type: 'loop_step', payload: JSON.stringify({ nodePath: 'check', title: 'check' }) })
    await h.service.idle()
    expect(h.service.get(queued.id).state).toBe('verifying')
    await h.finish(step.runId!, 'success')
    await h.service.idle()
    step = h.service.get(queued.id)
    expect(step).toMatchObject({ state: 'integrated', resultSha: `result-of-sr/p/step-${queued.id}`, summary: 'Built it', costUsd: 0.42, branch: null, worktreePath: null })
    expect(step.result).toMatchObject({ verification: 'passed', diffstat: { files: 1 }, costByRole: { builder: 0.3, verifier: 0.12 } })
    expect(step.integration).toMatchObject({ outcome: 'clean', strategy: 'auto', files: ['src/a.ts'] })
    expect(h.ports.git.integrate).toHaveBeenCalledWith(expect.objectContaining({ parentWorktree: '/intent', baseSha: 'base-1', resultSha: step.resultSha }))
    expect(h.events.map((event) => event.state)).toEqual(expect.arrayContaining(['queued', 'preparing', 'running', 'verifying', 'ready', 'integrating', 'integrated']))
    expect(h.service.view(step)).toMatchObject({ settled: true, attention: null })
    // Settled once (the session renewal re-checks on it), not on the save that follows in the same state.
    expect(h.settled).toEqual([{ id: queued.id, state: 'integrated' }])
  })

  it('runs at most maxConcurrentSteps of one parent at once and starts the next when one settles', async () => {
    const h = harness({ settings: { maxConcurrentSteps: 2 } })
    const steps = []
    for (let n = 0; n < 3; n++) steps.push(await delegate(h, { step: `Step ${n}` }))
    await h.service.idle()
    expect(steps.map((step) => h.service.get(step.id).state)).toEqual(['running', 'running', 'queued'])
    expect(h.service.view(h.service.get(steps[2]!.id)).next).toBe('starts when a step slot frees')
    await h.finish(h.service.get(steps[0]!.id).runId!, 'success')
    await h.service.idle()
    expect(h.service.get(steps[2]!.id).state).toBe('running')
  })

  it('starts a step only after the steps it needs are integrated', async () => {
    const h = harness()
    const first = await delegate(h)
    const second = await delegate(h, { step: 'Then the docs', needs: [first.id] })
    await h.service.idle()
    expect(h.service.get(second.id).state).toBe('queued')
    await h.finish(h.service.get(first.id).runId!, 'success')
    await h.service.idle()
    expect(h.service.get(first.id).state).toBe('integrated')
    expect(h.service.get(second.id).state).toBe('running')
    await expect(delegate(h, { needs: ['nope'] })).rejects.toMatchObject({ code: 'unknown_need' })
  })

  it('defers integration until the safe point, then integrates', async () => {
    const h = harness()
    h.setSafe({ safe: false, waitingFor: 'subagents' })
    const queued = await delegate(h)
    await h.service.idle()
    await h.finish(h.service.get(queued.id).runId!, 'success')
    await h.service.idle()
    let step = h.service.get(queued.id)
    expect(step).toMatchObject({ state: 'ready', integration: { outcome: 'deferred', waitingFor: 'subagents' } })
    expect(h.service.view(step)).toMatchObject({ settled: false, next: 'integrates when no sub-agent is running' })
    h.setSafe({ safe: true })
    await h.service.onSafePoint('c1')
    await h.service.idle()
    step = h.service.get(queued.id)
    expect(step.state).toBe('integrated')
  })

  it('never forces a conflict: the step stops in conflicts until a strategy integrates it', async () => {
    const h = harness()
    h.integrations.push({ outcome: 'conflicts', files: ['src/a.ts'], conflicts: ['src/a.ts'], method: 'merge-tree' })
    const queued = await delegate(h)
    await h.service.idle()
    await h.finish(h.service.get(queued.id).runId!, 'success')
    await h.service.idle()
    let step = h.service.get(queued.id)
    expect(step).toMatchObject({ state: 'conflicts', integration: { conflicts: ['src/a.ts'] } })
    expect(h.service.view(step)).toMatchObject({ settled: true, attention: 'review' })
    expect(h.ports.worktrees.release).not.toHaveBeenCalledWith(expect.objectContaining({ deleteBranch: true }))
    h.integrations.push({ outcome: 'theirs', files: ['src/a.ts'], method: 'merge-tree' })
    step = await h.service.integrate(queued.id, 'theirs')
    expect(step).toMatchObject({ state: 'integrated', integration: { outcome: 'theirs', strategy: 'theirs', requested: true } })
  })

  it('manual integration waits for step_integrate and is settled meanwhile', async () => {
    const h = harness()
    const queued = await delegate(h, { integrate: 'manual' })
    await h.service.idle()
    await h.finish(h.service.get(queued.id).runId!, 'success')
    await h.service.idle()
    expect(h.service.view(h.service.get(queued.id))).toMatchObject({ state: 'ready', settled: true, attention: 'review' })
    expect(h.ports.git.integrate).not.toHaveBeenCalled()
    expect((await h.service.integrate(queued.id)).state).toBe('integrated')
  })
})

describe('delegated steps: failures', () => {
  it('a preparation failure spends nothing and launches nothing', async () => {
    const h = harness()
    vi.mocked(h.ports.git.snapshot).mockRejectedValueOnce(new Error('index locked'))
    const queued = await delegate(h)
    await h.service.idle()
    expect(h.service.get(queued.id)).toMatchObject({ state: 'failed', error: { code: 'preparation_failed', spent: false } })
    expect(h.launched).toEqual([])
  })

  it('verification that keeps failing keeps the branch with the work', async () => {
    const h = harness()
    const queued = await delegate(h)
    await h.service.idle()
    await h.finish(h.service.get(queued.id).runId!, 'failed', { endNode: 'verification-failed', summary: 'The step\'s checks still fail after 1 fix round(s): x' })
    await h.service.idle()
    const step = h.service.get(queued.id)
    expect(step).toMatchObject({ state: 'failed', error: { code: 'verification-failed', spent: true }, branch: `sr/p/step-${queued.id}`, resultSha: `result-of-sr/p/step-${queued.id}` })
    expect(step.result?.verification).toBe('failed')
    expect(h.ports.worktrees.release).toHaveBeenLastCalledWith(expect.objectContaining({ deleteBranch: false }))
    // Retry starts a fresh attempt on a fresh snapshot.
    const retried = await h.service.retry(queued.id)
    expect(retried).toMatchObject({ state: 'queued', attempt: 2, branch: null })
    await h.service.idle()
    expect(h.service.get(queued.id)).toMatchObject({ state: 'running', attempt: 2 })
  })

  it('holds on its budget, settles a wait, and continues with a larger budget', async () => {
    const h = harness()
    const queued = await delegate(h, { budgetUsd: 1 })
    await h.service.idle()
    const runId = h.service.get(queued.id).runId!
    h.service.observe({ type: 'loop.run_paused', projectId: 'p', loopRunId: runId, pauseKind: 'budget_paused', budget: { scope: 'project', period: 'run', budgetUsd: 1, spentUsd: 1.02 } })
    await h.service.idle()
    let step = h.service.get(queued.id)
    expect(step).toMatchObject({ state: 'budget_exhausted', error: { code: 'budget_exhausted' } })
    expect(h.service.view(step)).toMatchObject({ settled: true, attention: 'budget' })
    step = await h.service.retry(queued.id, { budgetUsd: 3 })
    expect(h.ports.runner.resumeBudget).toHaveBeenCalledWith(runId, 3)
    expect(step).toMatchObject({ state: 'running', budgetUsd: 3, error: null, runId })
  })

  it('counts the time a run waited for a machine slot', async () => {
    const h = harness()
    const queued = await delegate(h)
    await h.service.idle()
    const runId = h.service.get(queued.id).runId!
    h.service.observe({ type: 'loop.run_queued', projectId: 'p', loopRunId: runId, waitingFor: 'run_slots' })
    await h.service.idle()
    await delegate(h) // moves the clock
    await h.service.idle()
    h.service.observe({ type: 'loop.run_resumed', projectId: 'p', loopRunId: runId })
    await h.service.idle()
    expect(h.service.get(queued.id).slotWaitS).toBeGreaterThan(0)
  })
})

describe('delegated steps: parent lifecycle and restart', () => {
  it('stops only the steps a filter names: a hand-off gives up its spec sync and keeps the rest', async () => {
    const h = harness({ settings: { maxConcurrentSteps: 3 } })
    const work = await delegate(h)
    const sync = await h.service.delegate(PARENT, { role: 'scribe' })
    await h.service.idle()
    const scribe = (step: DelegatedStep) => step.role === 'scribe'
    expect(h.service.hasOpenSteps(PARENT, scribe)).toBe(true)
    expect(await h.service.stopForParent(PARENT, scribe)).toBe(1)
    await h.service.idle()
    expect(h.service.get(sync.id).state).toBe('cancelled')
    expect(h.service.get(work.id).state).toBe('running')
    expect(h.service.hasOpenSteps(PARENT, scribe)).toBe(false)
    expect(h.service.hasOpenSteps(PARENT)).toBe(true)
  })

  it('a spec sync that ends synced integrates with no verification of its own; one that cannot derive fails', async () => {
    const h = harness()
    const sync = await h.service.delegate(PARENT, { role: 'scribe' })
    await h.service.idle()
    await h.finish(h.service.get(sync.id).runId!, 'success', { endNode: 'synced' })
    await h.service.idle()
    expect(h.service.get(sync.id)).toMatchObject({ state: 'integrated', planStep: 'Spec sync', result: { verification: 'not_run' } })
    const failed = await h.service.delegate(PARENT, { role: 'scribe' })
    await h.service.idle()
    await h.finish(h.service.get(failed.id).runId!, 'failed', { endNode: 'sync-failed', summary: 'The change could not be derived.' })
    await h.service.idle()
    expect(h.service.get(failed.id)).toMatchObject({ state: 'failed', result: { verification: 'not_run' } })
    // A pre-hand-off: its run succeeds whatever the checks said, and its end is their verdict.
    for (const [endNode, verification] of [['ready', 'passed'], ['checks-failed', 'failed'], ['checks-blocked', 'blocked']] as const) {
      const pre = await h.service.delegate(PARENT, { role: 'preflight' })
      await h.service.idle()
      await h.finish(h.service.get(pre.id).runId!, 'success', { endNode })
      await h.service.idle()
      expect(h.service.get(pre.id), endNode).toMatchObject({ state: 'integrated', planStep: 'Pre-hand-off check', result: { verification } })
    }
  })

  it('refuses steps of a parent that is not active and stops every open step with it', async () => {
    const h = harness({ settings: { maxConcurrentSteps: 1 } })
    const running = await delegate(h)
    const queued = await delegate(h)
    await h.service.idle()
    expect(h.service.hasOpenSteps(PARENT)).toBe(true)
    expect(await h.service.stopForParent(PARENT)).toBe(2)
    await h.service.idle()
    expect(h.service.get(running.id).state).toBe('cancelled')
    expect(h.service.get(queued.id).state).toBe('cancelled')
    expect(h.ports.runner.stop).toHaveBeenCalledWith(h.service.get(running.id).runId)
    expect(h.service.hasOpenSteps(PARENT)).toBe(false)
    expect(h.settled.map((entry) => entry.state)).toEqual(['cancelled', 'cancelled'])
    // The cancelled run settles later as stopped: its worktree goes then.
    await h.service.onRunSettled(h.service.get(running.id).runId!, 'stopped')
    expect(h.ports.worktrees.release).toHaveBeenCalledWith(expect.objectContaining({ deleteBranch: true }))
    h.parent.active = false
    await expect(delegate(h)).rejects.toMatchObject({ code: 'parent_not_active' })
  })

  it('reconciles after a restart: preparation failed, an ended run settles, a cut integration runs again', async () => {
    const first = harness()
    const store = first.ports.store
    const base = { parent: PARENT, conversationId: 'c1', planStep: 'x', brief: 'y', role: 'builder' as const, files: [], verify: { kind: 'verifier' as const }, budgetUsd: null, needs: [], integrate: 'auto' as const,
      result: null, integration: null, summary: null, costUsd: null, slotWaitS: 0, error: null, attempt: 1, createdAt: '2026-12-12T09:00:00.000Z', updatedAt: '2026-12-12T09:00:00.000Z', startedAt: null, finishedAt: null }
    const rows: DelegatedStep[] = [
      { ...base, id: 'prep', state: 'preparing', baseSha: null, branch: null, worktreePath: null, runId: null, resultSha: null },
      { ...base, id: 'ran', state: 'running', baseSha: 'b1', branch: 'sr/p/step-ran', worktreePath: '/wt/ran', runId: 'run-ran', resultSha: null },
      { ...base, id: 'cut', state: 'integrating', baseSha: 'b2', branch: 'sr/p/step-cut', worktreePath: null, runId: 'run-cut', resultSha: 'r2' },
      { ...base, id: 'live', state: 'running', baseSha: 'b3', branch: 'sr/p/step-live', worktreePath: '/wt/live', runId: 'run-live', resultSha: null },
    ]
    for (const row of rows) store.insert(row)
    // A new process on the same database: one run ended while Desktop was down, one is still going.
    const h = harness({ db: first.db })
    h.statuses.set('run-ran', { status: 'completed', outcome: 'success', endNode: 'done', summary: 'ok', costUsd: 1, costByRole: {}, budgetHeld: false })
    h.statuses.set('run-live', { status: 'running', outcome: null, endNode: null, summary: null, costUsd: null, costByRole: {}, budgetHeld: false })
    h.integrations.push({ outcome: 'clean', files: ['a'], method: 'merge-tree' }, { outcome: 'already_merged', files: [], method: 'merge-tree' })
    await h.service.reconcile()
    await h.service.idle()
    expect(h.service.get('prep')).toMatchObject({ state: 'failed', error: { code: 'interrupted', spent: false } })
    expect(h.service.get('ran').state).toBe('integrated')
    expect(h.service.get('cut')).toMatchObject({ state: 'integrated' })
    expect(h.service.get('live').state).toBe('running')
    // The tracked run's end still arrives on the bus after the restart.
    h.statuses.set('run-live', { status: 'completed', outcome: 'failed', endNode: 'failed', summary: 'boom', costUsd: 0.2, costByRole: {}, budgetHeld: false })
    h.service.observe({ type: 'loop.run_completed', projectId: 'p', loopRunId: 'run-live', status: 'failed' })
    await h.service.idle()
    expect(h.service.get('live')).toMatchObject({ state: 'failed', error: { code: 'run_failed', message: 'boom', spent: true } })
  })
})
