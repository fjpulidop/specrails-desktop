/**
 * Delegation use cases (imperative shell around the pure state machine).
 *
 * A step is serialized on its own key and a parent's scheduling on the parent's
 * key, so a run that settles twice (its promise and its broadcast), a stop that
 * races a settlement or two pumps of one parent change nothing twice. Every
 * state change is saved before the next external effect and announced through
 * `events.changed` (the WebSocket broadcast the event journal records, which is
 * what `specrails_wait` blocks on).
 */
import {
  DelegationError, OPEN_STEP_STATES, TERMINAL_STEP_STATES, canApply, needsStatus, normalizeStepInput, parentId, phaseOfNode, stepView, stepsToStart, transition,
  type DelegateStepInput, type DelegatedStep, type IntegrationOutcome, type IntegrationStrategy, type ParentRef, type StepError, type StepEvent,
  type StepResult, type StepView,
} from './domain'
import type { DelegationPorts, ParentWorkspace, StepRunStatus } from './ports'

const RUN_STATES = new Set(['running', 'verifying', 'budget_exhausted'])

/** The verification an end node of `factory:delegated-step` stands for (kept in step with the recipe's ends). */
const VERIFICATION_BY_END: Record<string, StepResult['verification']> = {
  done: 'passed', 'done-after-fix': 'passed_after_fix', 'verification-failed': 'failed', 'verification-blocked': 'blocked', reported: 'not_run', 'work-blocked': 'not_run',
  // A spec sync (`factory:spec-sync`) verifies nothing: the hand-off does.
  synced: 'not_run', 'sync-failed': 'not_run',
  // A pre-hand-off (`factory:pre-hand-off`): its end is what the hand-off checks said.
  ready: 'passed', 'checks-failed': 'failed', 'checks-blocked': 'blocked',
}

const message = (error: unknown) => error instanceof Error ? error.message : String(error)

export function createDelegationService(ports: DelegationPorts) {
  const { store } = ports
  const locks = new Map<string, Promise<unknown>>()
  /** runId → step id of runs this process tracks (rebuilt by `reconcile`). */
  const runSteps = new Map<string, string>()
  /** runId → when the run started waiting for a machine slot (ms). */
  const slotWaits = new Map<string, number>()
  const warn = (text: string) => (ports.log ?? console).warn(`[delegation] ${text}`)

  function serialized<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prior = locks.get(key) ?? Promise.resolve()
    const run = prior.then(fn, fn)
    const tail = run.catch(() => undefined)
    locks.set(key, tail)
    void tail.then(() => { if (locks.get(key) === tail) locks.delete(key) })
    return run
  }

  const parentKey = (parent: ParentRef) => `parent:${parent.kind}:${parentId(parent)}`
  const stepKey = (id: string) => `step:${id}`

  function load(id: string): DelegatedStep {
    const step = store.get(id)
    if (!step) throw new DelegationError('not_found', `There is no delegated step ${id}`, 404)
    return step
  }

  function save(step: DelegatedStep): DelegatedStep {
    store.save(step)
    try { ports.events.changed(step, store.listByParent(step.parent)) } catch (error) { warn(`announce ${step.id}: ${message(error)}`) }
    return step
  }

  const apply = (step: DelegatedStep, event: StepEvent): DelegatedStep => {
    const next = save(transition(step, event, ports.clock.now()))
    // Settled now (not again on a later save in the same state): e.g. a pending session renewal re-checks.
    if (!TERMINAL_STEP_STATES.has(step.state) && TERMINAL_STEP_STATES.has(next.state)) {
      try { ports.events.settled?.(next) } catch (error) { warn(`settled ${next.id}: ${message(error)}`) }
    }
    return next
  }

  async function release(step: DelegatedStep, deleteBranch: boolean): Promise<void> {
    if (!step.worktreePath && !(deleteBranch && step.branch)) return
    try { await ports.worktrees.release({ step, parent: ports.parents.resolve(step.parent), deleteBranch }) } catch (error) { warn(`release ${step.id}: ${message(error)}`) }
  }

  // ── Delegate and schedule ──────────────────────────────────────────────────

  async function delegate(parentRef: ParentRef, raw: DelegateStepInput): Promise<DelegatedStep> {
    const input = normalizeStepInput(raw, ports.settings())
    const parent = ports.parents.resolve(parentRef)
    if (!parent || !parent.active) throw new DelegationError('parent_not_active', 'Steps can be delegated only from an active Intent session (or a running run).')
    const availability = await ports.runner.available()
    if (!availability.available) throw new DelegationError('feature_unavailable', availability.reason ?? 'The selected Specrails Core cannot run delegated steps; update Core.')
    const siblings = store.listByParent(parentRef)
    const unknown = input.needs.filter((need) => !siblings.some((sibling) => sibling.id === need))
    if (unknown.length) throw new DelegationError('unknown_need', `needs names steps this parent never delegated: ${unknown.join(', ')}`, 400)
    const now = ports.clock.now()
    const step: DelegatedStep = {
      id: ports.ids(), parent: parentRef, conversationId: parent.conversationId, ...input,
      baseSha: null, branch: null, worktreePath: null, runId: null, state: 'queued', resultSha: null, result: null, integration: null,
      summary: null, costUsd: null, slotWaitS: 0, error: null, attempt: 1, createdAt: now, updatedAt: now, startedAt: null, finishedAt: null,
    }
    store.insert(step)
    save(step)
    void pump(parentRef)
    return step
  }

  /** Starts what the parent has room for; fails steps whose needs can never integrate. */
  function pump(parentRef: ParentRef): Promise<void> {
    return serialized(parentKey(parentRef), async () => {
      let steps = store.listByParent(parentRef)
      for (const step of steps.filter((candidate) => candidate.state === 'queued')) {
        const needs = needsStatus(step, steps)
        if (!needs.ready && 'dead' in needs) {
          apply(step, { type: 'run_failed', error: { code: 'need_not_integrated', message: `The steps it needs did not integrate (${needs.dead.join(', ')}); nothing was spent. Retry them, or retry this step without them.`, spent: false } })
        }
      }
      const parent = ports.parents.resolve(parentRef)
      // A paused parent keeps its queued steps (pausing an Intent stops them anyway).
      if (!parent || !parent.active) return
      steps = store.listByParent(parentRef)
      for (const step of stepsToStart(steps, ports.settings().maxConcurrentSteps)) {
        const preparing = apply(step, { type: 'prepare' })
        void start(preparing.id, parent)
      }
    })
  }

  /** Snapshot → worktree → run. Anything failing before the launch has spent nothing. */
  function start(id: string, parent: ParentWorkspace): Promise<void> {
    return serialized(stepKey(id), async () => {
      let step = load(id)
      if (step.state !== 'preparing') return
      let created: { worktreePath: string; branch: string } | null = null
      try {
        const { sha: baseSha } = await ports.git.snapshot({ worktreePath: parent.worktreePath, provider: parent.provider, repositoryId: parent.repositoryId })
        created = await ports.worktrees.create({ step, parent, baseSha })
        const runId = ports.ids()
        step = apply(load(id), { type: 'prepared', baseSha, branch: created.branch, worktreePath: created.worktreePath, runId })
        runSteps.set(runId, id)
        await ports.runner.launch({ step, parent, worktreePath: created.worktreePath, branch: created.branch, runId })
      } catch (error) {
        const current = load(id)
        // A launch the engine refused never persisted a run: nothing was spent either.
        const launched = current.runId ? ports.runner.status(current.runId) : null
        if (canApply(current, 'run_failed')) {
          step = apply(current, { type: 'run_failed', error: { code: 'preparation_failed', message: `The step could not start: ${message(error)}`, spent: launched !== null && launched.status !== 'unknown' } })
        }
        if (created || current.worktreePath) {
          await release({ ...step, worktreePath: created?.worktreePath ?? current.worktreePath, branch: created?.branch ?? current.branch }, true)
          save({ ...load(id), worktreePath: null, branch: null })
        }
      }
    }).finally(() => { void pump(parent.parent) })
  }

  // ── Run settlement ─────────────────────────────────────────────────────────

  function stepOfRun(runId: string): DelegatedStep | null {
    const id = runSteps.get(runId)
    const step = id ? store.get(id) : store.findByRun(runId)
    if (step?.runId === runId) runSteps.set(runId, step.id)
    return step?.runId === runId ? step : null
  }

  /** The run ended (its promise, its broadcast or a restart found it ended): idempotent. */
  function onRunSettled(runId: string, outcome: string, detail?: string): Promise<DelegatedStep | null> {
    const found = stepOfRun(runId)
    if (!found) return Promise.resolve(null)
    return serialized(stepKey(found.id), () => settleRun(load(found.id), outcome, detail)).finally(() => { runSteps.delete(runId); slotWaits.delete(runId) })
  }

  async function settleRun(step: DelegatedStep, outcome: string, detail?: string): Promise<DelegatedStep> {
    if (step.state === 'cancelled') {
      await release(step, true)
      return step.worktreePath || step.branch ? save({ ...step, worktreePath: null, branch: null }) : step
    }
    if (!RUN_STATES.has(step.state)) return step
    const status: StepRunStatus | null = step.runId ? ports.runner.status(step.runId) : null
    const parent = ports.parents.resolve(step.parent)
    const endNode = status?.endNode ?? null
    let committed: Awaited<ReturnType<typeof ports.git.commitResult>> | null = null
    let commitError: string | null = null
    if (step.worktreePath && step.branch && step.baseSha) {
      try {
        committed = await ports.git.commitResult({ worktreePath: step.worktreePath, branch: step.branch, baseSha: step.baseSha, provider: parent?.provider ?? 'claude', repositoryId: parent?.repositoryId ?? null, message: `Specrails delegated step: ${step.planStep}` })
      } catch (error) { commitError = message(error) }
    }
    const result: StepResult = {
      verification: endNode ? VERIFICATION_BY_END[endNode] ?? null : null,
      files: committed?.files ?? [], diffstat: committed?.diffstat ?? { files: 0, additions: 0, deletions: 0 },
      costByRole: status?.costByRole ?? {}, endNode,
    }
    const summary = status?.summary ?? detail ?? null
    const costUsd = status?.costUsd ?? null
    if (outcome === 'success' && committed) {
      step = apply(step, { type: 'run_succeeded', resultSha: committed.sha, summary, result, costUsd })
      await release(step, false)
      step = save({ ...step, worktreePath: null })
      if (step.integrate === 'auto') void integrateWhenSafe(step.id)
    } else {
      const error: StepError = outcome === 'success'
        ? { code: 'commit_failed', message: `The step finished but its result could not be committed: ${commitError ?? 'unknown error'}`, spent: true }
        : { code: endNode && endNode !== 'failed' ? endNode : outcome === 'stopped' ? 'run_stopped' : 'run_failed', message: summary ?? `The step's run ended ${outcome}.`, spent: status !== null && status.status !== 'unknown' }
      const keepsWork = !!committed && committed.files.length > 0
      step = apply(step, { type: 'run_failed', error, resultSha: committed?.sha ?? null, summary, result, costUsd })
      // Verification kept failing: the branch keeps the work for a look or a retry.
      await release(step, !keepsWork)
      step = save({ ...step, worktreePath: null, ...(keepsWork ? {} : { branch: null }) })
    }
    void pump(step.parent)
    return step
  }

  // ── Integration ────────────────────────────────────────────────────────────

  async function doIntegrate(step: DelegatedStep, strategy: IntegrationStrategy, requested: boolean): Promise<DelegatedStep> {
    if (step.state === 'integrated') return step
    if (!['ready', 'conflicts', 'integrating'].includes(step.state)) throw new DelegationError('step_not_ready', `A ${step.state.replace('_', ' ')} step has nothing to integrate yet`)
    if (!step.resultSha || !step.baseSha) throw new DelegationError('step_not_ready', 'The step has no result to integrate')
    const parent = ports.parents.resolve(step.parent)
    if (!parent) throw new DelegationError('parent_gone', 'The step\'s parent no longer exists; its branch keeps the work', 409)
    const at = ports.clock.now()
    const safe = ports.safePoint.check({ parent, requested })
    if (!safe.safe) {
      const integration: IntegrationOutcome = { outcome: 'deferred', strategy, files: [], waitingFor: safe.waitingFor, ...(requested ? { requested: true } : {}), at }
      return apply(step, { type: 'integration_deferred', integration })
    }
    step = apply(step, { type: 'integrate' })
    try {
      const out = await ports.git.integrate({ parentWorktree: parent.worktreePath, provider: parent.provider, repositoryId: parent.repositoryId, baseSha: step.baseSha!, resultSha: step.resultSha!, strategy })
      const integration: IntegrationOutcome = { ...out, strategy, ...(requested ? { requested: true } : {}), at: ports.clock.now() }
      if (out.outcome === 'conflicts') return apply(step, { type: 'conflicts', integration })
      step = apply(step, { type: 'integrated', integration })
      await release(step, true)
      return save({ ...step, branch: null })
    } catch (error) {
      return apply(step, { type: 'integration_failed', error: { code: 'integration_failed', message: `Integration failed and nothing was forced: ${message(error)}`, spent: true } })
    } finally {
      void pump(step.parent)
    }
  }

  /** The orchestrator's `step_integrate`: now when it is safe, else at the next safe point. */
  function integrate(id: string, strategy: IntegrationStrategy = 'auto'): Promise<DelegatedStep> {
    return serialized(stepKey(id), () => doIntegrate(load(id), strategy, true))
  }

  /** The automatic integration of a ready step (or one the orchestrator asked for and that waited). */
  function integrateWhenSafe(id: string): Promise<DelegatedStep | null> {
    return serialized(stepKey(id), async () => {
      const step = load(id)
      const pending = step.integration?.outcome === 'deferred' && step.integration.requested === true
      if (!(step.state === 'ready' && step.integrate === 'auto') && !(pending && (step.state === 'ready' || step.state === 'conflicts'))) return step
      return doIntegrate(step, pending ? step.integration!.strategy : 'auto', pending)
    }).catch((error) => { warn(`integrate ${id}: ${message(error)}`); return null })
  }

  /** The orchestrator reached a safe point (its turn ended, or it waits): integrate what waited for it. */
  async function onSafePoint(conversationId: string): Promise<void> {
    const waiting = store.listByConversation(conversationId).filter((step) => step.state === 'ready'
      || (step.state === 'conflicts' && step.integration?.outcome === 'deferred' && step.integration.requested === true))
    for (const step of waiting) await integrateWhenSafe(step.id)
  }

  // ── Retry and stop ─────────────────────────────────────────────────────────

  function retry(id: string, options: { budgetUsd?: number | null } = {}): Promise<DelegatedStep> {
    return serialized(stepKey(id), async () => {
      let step = load(id)
      const budget = options.budgetUsd ?? null
      if (budget !== null && (!Number.isFinite(budget) || budget <= 0 || budget > 1000)) throw new DelegationError('invalid_input', 'budgetUsd must be above 0 and at most 1000', 400)
      // A budget hold continues the same run with a raised cap.
      if (step.state === 'budget_exhausted' && step.runId) {
        const raised = budget ?? (step.budgetUsd !== null ? Math.min(1000, Math.round(step.budgetUsd * 200) / 100) : null)
        if (raised !== null) {
          const resumed = ports.runner.resumeBudget(step.runId, raised)
          if (resumed === 'resumed') return save({ ...transition(step, { type: 'budget_resumed' }, ports.clock.now()), budgetUsd: raised })
          if (resumed === 'over_budget') throw new DelegationError('over_budget', 'The run is still over a project or app-wide budget; raise that budget first', 409)
        }
        if (ports.runner.status(step.runId)?.status === 'paused') throw new DelegationError('budget_required', 'Pass budgetUsd: the step\'s run holds on its budget and continues with a larger one', 400)
      }
      if (!canApply(step, 'retry')) throw new DelegationError('illegal_transition', `A ${step.state.replace('_', ' ')} step cannot be retried`)
      const parent = ports.parents.resolve(step.parent)
      if (!parent || !parent.active) throw new DelegationError('parent_not_active', 'Its parent is no longer active')
      if (step.runId && RUN_STATES.has(step.state)) ports.runner.stop(step.runId)
      await release(step, true)
      step = save({ ...transition(step, { type: 'retry' }, ports.clock.now()), ...(budget !== null ? { budgetUsd: budget } : {}) })
      void pump(step.parent)
      return step
    })
  }

  function stop(id: string): Promise<DelegatedStep> {
    return serialized(stepKey(id), async () => {
      let step = load(id)
      if (step.state === 'cancelled' || step.state === 'integrated') return step
      const runActive = !!step.runId && RUN_STATES.has(step.state)
      step = apply(step, { type: 'cancel' })
      // A running step's worktree goes when its run has stopped (settlement); the rest go now.
      if (runActive) ports.runner.stop(step.runId!)
      else {
        await release(step, true)
        step = save({ ...step, worktreePath: null, branch: null })
      }
      void pump(step.parent)
      return step
    })
  }

  /** The parent pauses or ends: every open step stops (conflicts and failures keep their branches). */
  async function stopForParent(parent: ParentRef, only?: (step: DelegatedStep) => boolean): Promise<number> {
    const open = store.listByParent(parent).filter((step) => OPEN_STEP_STATES.has(step.state) && (!only || only(step)))
    for (const step of open) {
      try { await stop(step.id) } catch (error) { warn(`stop ${step.id}: ${message(error)}`) }
    }
    return open.length
  }

  function hasOpenSteps(parent: ParentRef, only?: (step: DelegatedStep) => boolean): boolean {
    return store.listByParent(parent).some((step) => OPEN_STEP_STATES.has(step.state) && (!only || only(step)))
  }

  // ── Run events (the project's broadcasts) ──────────────────────────────────

  /** Feeds run transitions to the steps: verifying, budget holds, slot waits and the end. */
  function observe(msg: Record<string, unknown>): void {
    const type = msg.type
    if (type === 'event') {
      // Log stream: only the step markers of runs this process tracks.
      if (msg.event_type !== 'loop_step' || typeof msg.jobId !== 'string' || !runSteps.has(msg.jobId)) return
      let node: string | null = null
      try { const payload = typeof msg.payload === 'string' ? JSON.parse(msg.payload) as Record<string, unknown> : msg.payload as Record<string, unknown>; node = typeof payload?.nodePath === 'string' ? payload.nodePath : typeof payload?.title === 'string' ? payload.title : null } catch { node = null }
      const phase = phaseOfNode(node)
      if (phase) void onPhase(msg.jobId, phase)
      return
    }
    if (typeof type !== 'string' || !type.startsWith('loop.run_') || typeof msg.loopRunId !== 'string') return
    const runId = msg.loopRunId
    if (!runSteps.has(runId) && !stepOfRun(runId)) return
    switch (type) {
      case 'loop.run_queued':
        if (!slotWaits.has(runId)) slotWaits.set(runId, ports.clock.ms())
        return
      case 'loop.run_resumed':
        void onResumed(runId)
        return
      case 'loop.run_paused':
        if (msg.pauseKind === 'budget_paused' || (msg.budget && typeof msg.budget === 'object')) void onRunEvent(runId, 'budget_hold')
        return
      case 'loop.run_completed':
        void onRunSettled(runId, typeof msg.status === 'string' ? msg.status : 'failed')
        return
      case 'loop.run_stopped':
        void onRunSettled(runId, 'stopped')
        return
    }
  }

  function onRunEvent(runId: string, type: 'budget_hold' | 'budget_resumed' | 'verifying' | 'fixing'): Promise<void> {
    const found = stepOfRun(runId)
    if (!found) return Promise.resolve()
    return serialized(stepKey(found.id), async () => {
      const step = load(found.id)
      if (canApply(step, type) && step.state !== (type === 'budget_hold' ? 'budget_exhausted' : type === 'verifying' ? 'verifying' : 'running')) apply(step, { type })
    }).catch((error) => warn(`${type} ${runId}: ${message(error)}`))
  }

  const onPhase = (runId: string, phase: 'verifying' | 'running') => onRunEvent(runId, phase === 'verifying' ? 'verifying' : 'fixing')

  async function onResumed(runId: string): Promise<void> {
    const since = slotWaits.get(runId)
    const found = stepOfRun(runId)
    if (!found) return
    if (since !== undefined) {
      slotWaits.delete(runId)
      await serialized(stepKey(found.id), async () => { apply(load(found.id), { type: 'slot_wait', seconds: (ports.clock.ms() - since) / 1000 }) }).catch(() => undefined)
    }
    const step = store.get(found.id)
    if (step?.state === 'budget_exhausted') await onRunEvent(runId, 'budget_resumed')
  }

  // ── Restart ────────────────────────────────────────────────────────────────

  /**
   * After startup recovery: a step being prepared failed (nothing spent); a run
   * that ended while Desktop was down settles now; a running one is tracked
   * again (loop recovery continues it); an integration that was cut short runs
   * again (idempotent: what was applied answers `already_merged`).
   */
  async function reconcile(): Promise<{ steps: number }> {
    const open = store.listOpen()
    const parents = new Map<string, ParentRef>()
    for (const step of open) {
      parents.set(parentKey(step.parent), step.parent)
      if (step.runId) runSteps.set(step.runId, step.id)
      try {
        if (step.state === 'preparing') {
          await serialized(stepKey(step.id), async () => {
            const current = apply(load(step.id), { type: 'run_failed', error: { code: 'interrupted', message: 'Specrails restarted while the step was being prepared; nothing was spent. Retry it.', spent: false } })
            await release(current, true)
            save({ ...current, worktreePath: null, branch: null })
          })
        } else if (RUN_STATES.has(step.state) && step.runId) {
          const status = ports.runner.status(step.runId)
          if (!status || status.status === 'unknown') {
            await serialized(stepKey(step.id), async () => {
              const current = apply(load(step.id), { type: 'run_failed', error: { code: 'interrupted', message: 'The step\'s run is gone after a restart. Retry it.', spent: status !== null } })
              await release(current, true)
            })
          } else if (status.status === 'completed') {
            await onRunSettled(step.runId, status.outcome ?? 'failed')
          } else if (status.budgetHeld) {
            await onRunEvent(step.runId, 'budget_hold')
          }
        } else if (step.state === 'integrating') {
          await serialized(stepKey(step.id), () => doIntegrate(load(step.id), step.integration?.strategy ?? 'auto', step.integration?.requested === true))
        } else if (step.state === 'ready') {
          await integrateWhenSafe(step.id)
        }
      } catch (error) {
        warn(`reconcile ${step.id}: ${message(error)}`)
      }
    }
    for (const parent of parents.values()) await pump(parent)
    return { steps: open.length }
  }

  // ── Reading ────────────────────────────────────────────────────────────────

  function view(step: DelegatedStep): StepView {
    return stepView(step, store.listByParent(step.parent))
  }

  function list(filter: { parent?: ParentRef; conversationId?: string }): DelegatedStep[] {
    if (filter.parent) return store.listByParent(filter.parent)
    if (filter.conversationId) return store.listByConversation(filter.conversationId)
    return store.listOpen()
  }

  return {
    delegate,
    get: (id: string) => load(id),
    find: (id: string) => store.get(id),
    findByRun: (runId: string) => store.findByRun(runId),
    list,
    view,
    integrate,
    retry,
    stop,
    stopForParent,
    hasOpenSteps,
    onRunSettled,
    onSafePoint,
    observe,
    reconcile,
    /** Settles once every queued operation has finished (tests, shutdown). */
    idle: async () => { while (locks.size) await Promise.all([...locks.values()]) },
  }
}

export type DelegationService = ReturnType<typeof createDelegationService>
