/**
 * Core definition (engine 2) delegation for one loop run: wires
 * `runDefinitionLoop` to the run's events, spawn registry, execution claim,
 * human/budget pauses, Core's cooperative mid-run budget pause and the host
 * task dispatcher, then maps Core's terminal status onto the run outcome.
 */
import { createDefinitionEventProjection } from './loop-definition-events'
import { probeDefinitionRun } from './loop-definition-recovery'
import { carriesHumanDecision, runDefinitionLoop } from './loop-definition-run'
import { beginLoopRunActivity, definitionRunNeverReachedCore, endLoopRunActivity, getLoopRun, isCommittedCoreEvent, readDefinitionRun, recordDefinitionRunning, saveDefinitionRun } from './loop-runs-store'
import { awaitBudget, awaitHumanDecision, awaitProviderLimit, awaitUserPause, MAX_LIMIT_PAUSES } from './loop-run-pauses'
import { USER_PAUSE_REASON } from './loop-user-pauses'
import { mergeCoreStop, parseCoreFailure, parseCoreStop, stopAutomation, stopPolicy } from '../../recovery/domain'
import { AUTO_CONTINUATIONS_PER_LINEAGE } from '../../recovery/continuation'
import { CONTINUATION_EVENT, inPlaceContinuationPayload } from './continuation-intents'
import { automaticContinuationsOf, lineageRunIds } from './lineage-budget'
import { chainHasAutomaticContinuation } from './run-attempts'
import { classifyProviderLimit } from '../../../provider-limit'
import { resolveResetText } from '../../provider-quota/domain'
import { quotaResumeAt, reportProviderRefusal } from '../../provider-quota/runtime/quota-reports'
import type { DefinitionLoopExecutionPorts, DefinitionRuntimeResult } from './loop-definition-run'
import type { LoopRunRequest } from './loop-run-contract'

/** The provider whose account refused: the one Core names, else the one the quota store knows is refusing, else the run's own. */
function limitedProvider(req: LoopRunRequest, named?: string): string {
  if (named) return named
  const candidates = [...new Set([req.provider, ...Object.values(req.graph.config.agents ?? {}).map(agent => (agent as { provider?: unknown })?.provider).filter((id): id is string => typeof id === 'string')])]
  return candidates.find(id => quotaResumeAt(id) !== null) ?? req.provider
}
import type { LoopRunContext } from './loop-run-context'
import { acceptedRouteOverrides, type DefinitionRouteOverride } from '../../agent-runtime/runtime/agent-runtime-route-overrides'
import { rolesOnProvider, routeOverrideRequest, switchableRoleRoutes, switchedLine } from './loop-provider-switch'
import type { ProviderSwitchTarget } from './loop-run-contract'
import { AI_NODE_KINDS, invalidateNodeCostHistory } from './loop-run-turn-estimates'
import type { RunCapProjection } from './loop-run-context'

/**
 * The run's record for a Core process stopped by a signal Specrails did not
 * send (recovery EXTERNAL_STOP). Facts only: whether the run can go on is the
 * run's offers' to say when it is read (Continue needs its saved Core state,
 * which may be gone by then), never a promise written at failure time.
 */
export function unrequestedStopText(errorText: string | undefined, step: string | null): string {
  const signal = /\((SIG[A-Z]+)\)/.exec(errorText ?? '')?.[1] ?? 'a termination signal'
  return `The run's Core process received ${signal}, a stop Specrails did not request: something outside the app (a script, a terminal or the system) ended it${step ? ` during the ${step} step` : ''}. The work so far is kept.`
}

/**
 * A resumed Core process replays the run's durable events from the start. The event
 * projection already ignores an event it committed; the bridge still prints the event's
 * `[runtime] …` log line, so every resume wrote the run's earlier step lines again. This
 * filter drops exactly that line, and only for an event proven to be in the run's stored
 * events: an event that was never committed is never treated as a replay, so no real event
 * or line can be lost.
 *
 * Contract with the bridge: for one workflow event it calls `observe` (before the event is
 * projected) and then, synchronously, the log sink with that event's line.
 */
export function createReplayedLineFilter(isCommitted: (eventId: string) => boolean) {
  // Events at or below the cursor were committed by an earlier process of this run.
  let cursor = 0
  let pendingLine: string | null = null
  let dropped = 0
  return {
    /** A Core process starts: `committedCursor` is the run's stored Core event cursor. */
    beginInvocation(committedCursor: number): void { cursor = Number.isSafeInteger(committedCursor) && committedCursor > 0 ? committedCursor : 0; pendingLine = null },
    /** Call BEFORE projecting the event. Returns whether it is a replay of a committed event. */
    observe(event: Record<string, unknown>): boolean {
      pendingLine = null
      const workflow = event.type === 'workflow-event' && event.event && typeof event.event === 'object' ? event.event as { id?: unknown; sequence?: unknown; type?: unknown; outcome?: unknown } : undefined
      if (!workflow || typeof workflow.id !== 'string' || typeof workflow.type !== 'string' || !Number.isSafeInteger(workflow.sequence)) return false
      if ((workflow.sequence as number) > cursor || !isCommitted(workflow.id)) return false
      // The bridge's own wording for this event (agent-runtime-bridge: `[runtime] <kind>…`).
      pendingLine = `[runtime] ${workflow.type === 'step_succeeded' && workflow.outcome === 'fail' ? 'verification_failed' : workflow.type}`
      return true
    },
    /** Should this log line be written? False only for the line of the replayed event just observed. */
    admit(line: string, source: 'stdout' | 'stderr' = 'stdout'): boolean {
      if (pendingLine === null || source !== 'stdout' || !line.startsWith(pendingLine)) return true
      pendingLine = null
      dropped += 1
      return false
    },
    dropped: (): number => dropped,
  }
}

/**
 * Core's typed stop of a terminal run (contract `stopRecord`): the one on the runtime result when
 * the bridge passes it, else the one Core wrote on its durable `workflow_failed` /
 * `workflow_cancelled` event. A stop Specrails itself asked for is the person's, whatever signal
 * carried it (Desktop stops a run by ending its process, which Core reports as a signal).
 */
export function terminalStopOf(result: { runtimeStatus?: string; stop?: unknown }, observed: unknown, requestedByPerson: boolean): unknown {
  const stop = result.stop ?? observed
  if (!stop || typeof stop !== 'object' || Array.isArray(stop)) return undefined
  if (result.runtimeStatus === 'cancelled' && requestedByPerson && (stop as { code?: unknown }).code === 'cancelled_by_signal') {
    return { ...stop, code: 'cancelled_by_person', actor: 'person', retryable: false }
  }
  return stop
}

/** The host switch for re-running a stopped step inside the run (wired by the composition root; absent = off). */
export interface InPlaceContinuationPort { enabled(): boolean }

/**
 * Whether a run that just failed may re-run its stopped step in place, once, before it settles:
 * Core named the stop with a code the table marks `in-place`, says the host can go on by itself
 * (`retryable`, actor `host`), and nothing durable ended the run. Pure.
 */
export function inPlaceEligible(input: { result: Pick<DefinitionRuntimeResult, 'runtimeStatus' | 'completion' | 'failure'>; stop: unknown; alreadyUsed: boolean; enabled: boolean }): { code: string; nodeId: string | null } | null {
  if (input.alreadyUsed || !input.enabled || input.result.runtimeStatus !== 'failed' || input.result.completion) return null
  const stop = parseCoreStop(mergeCoreStop(input.result.failure, input.stop))
  if (!stop || stop.actor !== 'host' || stopAutomation(stop) !== 'in-place') return null
  return { code: stop.code, nodeId: stop.nodeId }
}

export async function runDefinitionEngine(ctx: LoopRunContext): Promise<void> {
  const aiNodes = new Set<string>()
  const { host, req, runId, state, continuation, exactTicketIds } = ctx
  const { logLine, emitRunEvent, takeSeq, auditTap } = ctx.events
  const { db, executors } = host
  const replayedLines = createReplayedLineFilter(eventId => isCommittedCoreEvent(db, runId, eventId))
  // Active time of this attempt: one window per Core process (never inherited from a fork source,
  // never the time the run waits between invocations). Bookkeeping only: it cannot stop a run.
  const endActivity = (): void => { try { endLoopRunActivity(db, runId, host.now(), takeSeq) } catch (error) { console.error(`[loop-run] active time not recorded for ${runId}:`, error) } }
  // rail-loop-budget-guard (mid-run): Core schedules every step inside one
  // invocation, so a budget crossed by a role's spend is enforced with
  // Core's cooperative pause (`pauseRuns`): the current step finishes, Core
  // records `paused` (reason `budget`) and exits 2, and the run parks on
  // the same resumable `budget_paused` pause. One request per invocation;
  // a Core without the capability keeps the between-invocation guard.
  let budgetPauseRequested = false, budgetPauseUnsupported = false, budgetPauseEpisode = 0, budgetCheckedCost = state.totalCost
  // Core's cooperative pause takes effect at the next node it admits, and a request is a
  // short Core process: after a turn ends, the next turn can be admitted before it lands
  // (one gpt-6-astra run went $4.89 against a $2.00 cap). While a turn runs, a request is
  // armed when this turn and the next AI step, at their expected costs (see
  // loop-run-turn-estimates), could pass the per-run cap; the pause then stops the run
  // before the next step, which is checked again with what this one really cost.
  const requestBudgetPause = (projection: RunCapProjection = {}): void => {
    if (budgetPauseRequested || budgetPauseUnsupported || !executors.pauseDefinition || host.isCancelled(runId) || host.isDisposed()) return
    const breach = host.budgetBreach(runId, projection)
    const turnsAhead = projection.inFlight ? 2 : 1
    const contextPath = breach ? readDefinitionRun(db, runId)?.metadata.contextPath : undefined
    if (!breach || !contextPath) return
    budgetPauseRequested = true
    // Unique per process too: after a restart the episode counter starts again, and Core ignores a
    // pause whose request id it already consumed (a resumed run then ran past its cap to delivery).
    const requestId = `desktop-budget-pause:${runId}:${++budgetPauseEpisode}:${Date.now().toString(36)}`
    if (turnsAhead > 1 && breach.period === 'run') {
      const next = breach.nextStep ? ` and the next step (${breach.nextStep.label}, about $${breach.nextStep.usd.toFixed(2)})` : ' and the next'
      logLine(`\n■ Per-run cap: this turn${next} could take the run past its $${breach.budgetUsd.toFixed(2)} cap. The workflow pauses after this turn, and the next turn starts only if the cap allows it.`, 'stderr')
    } else {
      logLine(`\n■ ${breach.period === 'run' ? 'Per-run cap reached mid-run' : 'Daily budget reached mid-run'} — ${breach.detail} Pausing the workflow after its current step.`, 'stderr')
    }
    void executors.pauseDefinition({ runId, contextPath, requestId, reason: 'budget' }).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error)
      if (message.startsWith('engine_unsupported')) {
        budgetPauseUnsupported = true
        logLine(`\n■ This run's Core cannot pause mid-run; the daily budget applies before its next continuation.`, 'stderr')
      } else {
        budgetPauseRequested = false
        console.error(`[loop-run] budget pause request failed for ${runId}: ${message}`)
      }
    })
  }
  // The person's Pause needs the run's retained Core to support the cooperative pause:
  // asked once per invocation chain, as soon as the run has a Core context.
  let pauseSupportProbed = false
  const probePauseSupport = (): void => {
    if (pauseSupportProbed) return
    const contextPath = readDefinitionRun(db, runId)?.metadata.contextPath
    if (!contextPath) return
    pauseSupportProbed = true
    if (!executors.pauseDefinition) { host.notePauseSupport(runId, false); return }
    if (!executors.supportsPause) { host.notePauseSupport(runId, true); return }
    void executors.supportsPause({ runId, contextPath }).then(supported => host.notePauseSupport(runId, supported), () => host.notePauseSupport(runId, false))
  }
  // The person paused the run while Desktop, not Core, held it (a host task, a budget
  // pause, an answer): Core's next resume would consume the request, so it parks here.
  const pendingUserPause = async (): Promise<'continue' | 'stop'> => {
    const requestId = host.userPauseRequest(runId)
    return requestId && !host.isCancelled(runId) && !host.isDisposed() ? awaitUserPause(ctx, requestId) : 'continue'
  }
  // The step Core was running last: an unrequested stop names it.
  let lastStep: string | null = null
  // Core's typed stop on its terminal event (contract `stopRecord`); a step starting after it makes it history.
  let observedStop: unknown
  // A provider turn starting is where the next turn's budget is checked ahead.
  const observeTurns = (event: Record<string, unknown>): void => {
    probePauseSupport()
    const workflow = event.type === 'workflow-event' ? event.event as { type?: unknown; nodePath?: unknown; stop?: unknown; payload?: { stop?: unknown } } | undefined : undefined
    if (workflow?.type === 'workflow_failed' || workflow?.type === 'workflow_cancelled') observedStop = workflow.stop ?? workflow.payload?.stop
    else if (workflow?.type === 'step_started' || workflow?.type === 'workflow_resumed') observedStop = undefined
    if (workflow?.type === 'step_started' && typeof workflow.nodePath === 'string') lastStep = workflow.nodePath
    if (event.type === 'runtime-graph' && Array.isArray(event.nodes)) {
      for (const node of event.nodes as Array<{ path?: unknown; kind?: unknown }>) if (typeof node?.path === 'string' && AI_NODE_KINDS.has(String(node.kind))) aiNodes.add(node.path)
    } else if (workflow?.type === 'step_started' && typeof workflow.nodePath === 'string' && aiNodes.has(workflow.nodePath)) {
      // A "run this step once" answer is used up by this step; the cap applies to the next one.
      host.noteAiStepStarted(runId)
      requestBudgetPause({ inFlight: workflow.nodePath })
    }
  }
  const projectEvent = createDefinitionEventProjection({ db, runId, projectId: req.projectId, ticketIds: exactTicketIds, nextSequence: takeSeq,
    broadcast: event => host.emit({ type: 'event', jobId: runId, event_type: event.eventType, source: 'stdout', payload: event.payload, seq: event.seq, timestamp: event.timestamp }),
    onProgress: (count, usage) => {
      state.stepNum = count; state.totalCost = usage.cost; state.totalTokens = usage.tokensIn + usage.tokensOut; state.totalDuration = usage.duration; state.costUncertain = usage.costUnknown; state.usageTelemetryAvailable = usage.present
      // Only new recorded spend can cross the budget: check on a cost change.
      // The project's step history now includes this turn: another run's next estimate reads it afresh.
      if (state.totalCost > budgetCheckedCost) { budgetCheckedCost = state.totalCost; invalidateNodeCostHistory(db); requestBudgetPause() }
    },
  })
  // provider-quota: Core failed on a usage limit. Pause until the reset (or a
  // person's resume) and resume the retained run; Core re-runs the refused step.
  // A run with a durable completion cannot resume, so its failure stands.
  let limitPauses = 0
  const awaitLimit = async (result: DefinitionRuntimeResult): Promise<'continue' | 'stop' | 'settle' | { routeOverrides: DefinitionRouteOverride }> => {
    const failure = parseCoreFailure(result.failure)
    const limited = failure?.kind === 'provider_limit' || (!failure && classifyProviderLimit(result.errorText) !== null)
    if (!limited || result.completion || host.isCancelled(runId) || host.isDisposed() || limitPauses >= MAX_LIMIT_PAUSES) return 'settle'
    limitPauses += 1
    // Core names the refusing CLI on its failure record (routeOverrides Cores) and in its typed message, or
    // its execution failure carries the CLI's own limit sentence ("codex execution failed (exit 1). … usage limit").
    const rawProvider = (result.failure as { provider?: unknown } | undefined)?.provider
    const named = typeof rawProvider === 'string' ? rawProvider : /\b(claude|codex|gemini|kimi) (?:usage limit reached|execution failed)\b/i.exec(result.errorText ?? '')?.[1]?.toLowerCase()
    const provider = limitedProvider(req, named)
    const words = failure?.resetAt ?? classifyProviderLimit(result.errorText)?.resetsAt ?? null
    reportProviderRefusal(provider, failure?.resetsAt ?? words)
    const resumeAt = failure?.resetsAt ?? quotaResumeAt(provider) ?? resolveResetText(words, host.now())
    const message = failure?.detail ?? classifyProviderLimit(result.errorText)?.message ?? 'The provider refused the request on its usage limit'
    const switching = await switchOffer(provider)
    const outcome = await awaitProviderLimit(ctx, { providerId: provider, resumeAt, message, switchable: switching !== null,
      ...(switching ? { switchRoles: switching.roles, switchTargets: switching.targets } : {}) })
    if (outcome.action === 'stop') return 'stop'
    if (outcome.action !== 'switch' || !switching) return 'continue'
    // Continue now on another provider (Core routeOverrides): every role that ran on the limited
    // provider moves, for the rest of this run. Switching answered the pause, so the automatic
    // resume scheduled for the old provider is gone with it.
    const choice = { provider: outcome.provider, model: outcome.model, ...(outcome.effort ? { effort: outcome.effort, ...(outcome.effortMode === 'preference' ? { effortMode: 'preference' as const } : {}) } : {}) }
    const request = routeOverrideRequest({ runId, sequence: acceptedRouteOverrides(switching.contextPath).length + 1, fromProvider: provider, roles: switching.roles, choice })
    const line = switchedLine(provider, choice)
    logLine(`\n▶ ${line}. The ${switching.roles.join(', ')} steps continue there for the rest of this run: the interrupted step starts again with a fresh session and the work already in the worktree is kept.`)
    emitRunEvent('provider_switched', { fromProvider: provider, provider: choice.provider, model: choice.model, effort: choice.effort ?? null, ...(choice.effortMode ? { effortMode: choice.effortMode } : {}), roles: switching.roles, remember: outcome.remember === true, text: line })
    // Capacity: the run's slot now counts against the new provider's slots and quota.
    try { host.options.admission?.()?.reassign?.(runId, choice.provider) } catch { /* advisory accounting */ }
    if (outcome.remember) {
      try {
        host.options.providerSwitch?.()?.remember(Object.fromEntries(switching.roles.map(role => [role, choice])))
        logLine(`  The project now routes ${switching.roles.join(', ')} to ${choice.provider}/${choice.model}${choice.effort ? ` (${choice.effort})` : ''}.`)
      } catch (error) { logLine(`  The project routes could not be updated: ${error instanceof Error ? error.message : String(error)}`, 'stderr') }
    }
    return { routeOverrides: request }
  }
  /** The roles a switch moves and where they may go; null when this run cannot switch (older Core, nothing else installed). */
  const switchOffer = async (provider: string): Promise<{ contextPath: string; roles: string[]; targets: ProviderSwitchTarget[] } | null> => {
    const contextPath = readDefinitionRun(db, runId)?.metadata.contextPath
    const port = host.options.providerSwitch?.()
    if (!contextPath || !port || !executors.supportsRouteOverrides) return null
    try {
      if (!await executors.supportsRouteOverrides({ runId, contextPath })) return null
      // Includes the built-in role an engine role runs on (the deriver runs on the architect's route).
      const roles = rolesOnProvider(switchableRoleRoutes(contextPath), provider)
      const targets = roles.length ? port.targets({ fromProvider: provider, roles }) : []
      return targets.length ? { contextPath, roles, targets } : null
    } catch (error) {
      console.error(`[loop-run] provider switch offer for ${runId} failed: ${error instanceof Error ? error.message : String(error)}`)
      return null
    }
  }
  // A retained run resumed on another provider (the switch answered after a restart): say so like a live switch.
  if (continuation?.routeOverrides) {
    const moved = continuation.routeOverrides, first = Object.values(moved.routes)[0]
    if (first?.model) {
      const choice = { provider: first.provider, model: first.model, ...(first.effort ? { effort: first.effort, ...(first.effortMode === 'preference' ? { effortMode: 'preference' as const } : {}) } : {}) }
      const line = switchedLine(moved.fromProvider ?? req.provider, choice)
      logLine(`\n▶ ${line}. The ${Object.keys(moved.routes).join(', ')} steps continue there for the rest of this run: the interrupted step starts again with a fresh session and the work already in the worktree is kept.`)
      emitRunEvent('provider_switched', { fromProvider: moved.fromProvider ?? req.provider, provider: choice.provider, model: choice.model, effort: choice.effort ?? null, ...(choice.effortMode ? { effortMode: choice.effortMode } : {}), roles: Object.keys(moved.routes), text: line })
    }
  }
  // A retained run answered while a budget is spent (the route lets the answer through): it
  // parks on the budget with the answer kept, and Core continues with it once the budget allows.
  if (continuation && carriesHumanDecision(continuation)) {
    const breach = host.budgetBreach(runId)
    if (breach && await awaitBudget(ctx, breach) === 'stop') { state.outcome = 'stopped'; return }
  }
  let activeDurationMs = continuation ? getLoopRun(db, runId)?.total_duration_ms ?? 0 : 0
  // A run that never reached Core (it waited, queued for capacity, when the app
  // stopped) has no Core context to resume: its continuation starts it afresh.
  const coreStarted = !definitionRunNeverReachedCore(db, runId)
  // The workflow's first AI step is checked against the per-run cap before Core starts it:
  // a turn already started cannot be stopped, and nothing earlier in the run predicts it.
  if (!continuation || !coreStarted) {
    const breach = host.budgetBreach(runId, { beforeStart: true })
    if (breach?.period === 'run' && await awaitBudget(ctx, breach) === 'stop') { state.outcome = 'stopped'; return }
  }
  const loopPorts: DefinitionLoopExecutionPorts = { continuation: continuation && coreStarted ? continuation : undefined, contextPath: () => readDefinitionRun(db, runId)?.metadata.contextPath,
    onPrepared: metadata => { saveDefinitionRun(db, runId, metadata) },
    invoke: input => {
      host.claimDefinition({ ...req, runId })
      // Resuming answers the stored pause: the API shows the run working from now, not after Core's first event.
      if (input.resume) { try { recordDefinitionRunning(db, runId, getLoopRun(db, runId)?.core_event_cursor ?? 0) } catch { /* the projection settles it on workflow_resumed */ } }
      replayedLines.beginInvocation(getLoopRun(db, runId)?.core_event_cursor ?? 0)
      try { beginLoopRunActivity(db, runId, host.now(), takeSeq) } catch (error) { console.error(`[loop-run] active time not recorded for ${runId}:`, error) }
      let invocation: ReturnType<NonNullable<typeof executors.runDefinition>>
      try { invocation = executors.runDefinition!(input) } catch (error) { endActivity(); throw error }
      return Promise.resolve(invocation).finally(endActivity)
    }, isCancelled: () => host.isCancelled(runId),
    remainingMs: () => req.graph.config.timeoutMinutes > 0 ? Math.max(1, req.graph.config.timeoutMinutes * 60_000 - activeDurationMs) : undefined,
    onLine: (line, source, metadata) => { if (replayedLines.admit(line, source)) logLine(line, source, metadata) },
    onRuntimeEvent: event => { replayedLines.observe(event); auditTap?.(event); projectEvent(event); observeTurns(event) }, onSpawn: child => {
      host.setActiveChild(runId, child)
      if (host.isCancelled(runId)) host.cancelResident(runId, false)
    },
    onInvocationEnd: result => {
      host.clearActiveChild(runId); budgetPauseRequested = false; if (result.runtimeStatus === 'paused') host.releaseDefinition(runId); if (result.durationMs !== undefined) { activeDurationMs = result.durationMs; state.totalDuration = result.durationMs }
      try { host.options.onDefinitionInvocationEnd?.(runId, exactTicketIds, result.runtimeStatus) } catch { /* advisory observer */ }
    }, awaitHumanDecision: (reason, pending) => awaitHumanDecision(ctx, reason, pending),
    // Machine-wide installs (Core `machineInstalls`): the host runs an approved install itself,
    // outside the run, with its output in the run log; a remembered approval never asks again.
    ...(host.options.machineInstalls?.() ? { machineInstalls: {
      autoAnswer: interrupt => host.options.machineInstalls!()!.autoAnswer(interrupt, line => logLine(line)),
      answer: (interrupt, text) => host.options.machineInstalls!()!.answer(interrupt, text, line => logLine(line)),
      lookup: async interruptId => (await probeDefinitionRun({ db, cwd: req.cwd, env: process.env }, runId)).pendingInterrupts.find(item => item.id === interruptId) ?? null,
    } } : {}),
    inlineHostTask: task => host.options.hostTasks?.()?.runsInline(task) ?? false,
    // Machine interrupts (Core `hostTasks`): Desktop performs the effect
    // itself and resumes Core with the typed result — never a person.
    resolveHostTask: async interrupt => {
      const dispatcher = host.options.hostTasks?.()
      const task = interrupt.value.task
      emitRunEvent('host_task_started', { interruptId: interrupt.id, nodePath: interrupt.nodePath, task, input: interrupt.value.input })
      if (!dispatcher) {
        logLine(`\n■ Host task ${task} cannot run on this Desktop.`, 'stderr')
        const result = { outcome: 'failed', output: { detail: `This Desktop cannot perform host task ${task}` } }
        emitRunEvent('host_task_finished', { interruptId: interrupt.id, nodePath: interrupt.nodePath, task, outcome: result.outcome })
        return { action: 'resume' as const, result }
      }
      // The worktree stays claimed while the host acts in it (Core holds no lease).
      host.claimDefinition({ ...req, runId })
      logLine(`\n▶ Host task ${task}`)
      try {
        const result = await dispatcher.dispatch({ runId, interruptId: interrupt.id, request: interrupt.value, log: line => logLine(line) })
        emitRunEvent('host_task_finished', { interruptId: interrupt.id, nodePath: interrupt.nodePath, task, outcome: result.outcome })
        logLine(`✓ Host task ${task}: ${result.outcome}`)
        return { action: 'resume' as const, result }
      } catch (error) {
        // Shutdown: startup recovery re-dispatches the persisted host task; never settle here.
        if (host.isDisposed()) return new Promise<never>(() => { /* startup recovery owns settlement */ })
        if (host.isCancelled(runId)) return { action: 'stop' as const }
        throw error
      }
    },
    // Core schedules every step inside one invocation; the only boundary
    // Desktop owns is the re-invocation after a human decision.
    beforeContinuation: async () => {
      const breach = host.budgetBreach(runId)
      if (breach && await awaitBudget(ctx, breach) === 'stop') return 'stop'
      return pendingUserPause()
    },
    // Core exited 2 on the budget pause requested above. A budget raised
    // meanwhile resumes at once; otherwise the run waits like any budget pause.
    awaitProviderLimit: awaitLimit,
    // Core exited 2 on the person's Pause (reason `requested`): the run waits for their Resume.
    awaitHostPause: async pause => {
      if (pause.reason === USER_PAUSE_REASON) return awaitUserPause(ctx, host.userPauseRequest(runId) ?? pause.requestId)
      if (pause.reason !== 'budget') throw new Error(`Core paused (${pause.reason}) without an addressable interrupt`)
      const breach = host.budgetBreach(runId)
      if (breach) {
        if (await awaitBudget(ctx, breach) === 'stop') return 'stop'
      } else logLine(`\n▶ The budget allows the next step — resuming the workflow.`)
      // Core consumed every pause request with the budget's: a Pause asked meanwhile still holds the run.
      return pendingUserPause()
    },
  }
  // A failure of Desktop's own side of the run (an unanswerable pause, an event of another run) is
  // not a failure of the work: the record names it and the step, instead of an unknown cause.
  const traversal = async (ports: DefinitionLoopExecutionPorts): Promise<DefinitionRuntimeResult> => {
    try { return await runDefinitionLoop(req, runId, ports) } catch (error) {
      if (!host.isDisposed()) {
        const message = (error instanceof Error ? error.message : String(error)).replace(/\s+/g, ' ').trim().slice(0, 600)
        state.failureText = `The run stopped on an error of the app's own run handling, not of the work: ${message}`
        state.failedStepId = lastStep ?? undefined
        state.coreFailure = { kind: 'crash', confidence: 'high', source: 'desktop', code: 'engine_error', actor: 'host', retryable: false, phase: lastStep, detail: state.failureText }
      }
      throw error
    }
  }
  let result = await traversal(loopPorts)
  // In-place continuation: a turn that was cut off or went silent (Core: retryable, actor host) runs
  // again in the SAME run, once, before the run settles as failed. No new attempt, no fork, no
  // budget touched: the step re-runs from its saved state with the work in the tree. Bounded by the
  // person's setting, one automatic continuation per attempt chain and the cap of the lineage.
  const inPlace = async (failed: DefinitionRuntimeResult): Promise<{ resume: true; recover?: string[] } | null> => {
    const port: InPlaceContinuationPort | null | undefined = host.options.inPlaceContinuation?.()
    const eligible = inPlaceEligible({ result: failed, stop: terminalStopOf(failed as { stop?: unknown }, observedStop, false), alreadyUsed: false, enabled: !!port?.enabled() })
    if (!eligible || host.isCancelled(runId) || host.isDisposed()) return null
    if (chainHasAutomaticContinuation(db, runId) || automaticContinuationsOf(db, lineageRunIds(db, runId)) >= AUTO_CONTINUATIONS_PER_LINEAGE) return null
    // A spent budget parks the run at its next boundary anyway: let it settle and be continued when it allows.
    if (host.budgetBreach(runId)) return null
    const probe = await probeDefinitionRun({ db, cwd: req.cwd, env: process.env }, runId)
    if (!probe.resumable) return null
    const recover = probe.recoverableSteps.map(step => step.attemptId)
    if (failed.errorText) logLine(failed.errorText, 'stderr')
    emitRunEvent(CONTINUATION_EVENT, inPlaceContinuationPayload({ code: eligible.code, nodeId: eligible.nodeId, at: new Date(host.now()).toISOString() }))
    logLine(`\n▶ Specrails continued automatically: ${stopPolicy(eligible.code)?.detail ?? 'the step stopped for a cause that running it again can clear.'} The ${eligible.nodeId ?? lastStep ?? 'stopped'} step runs once more in this run (no new attempt, no budget reset).`)
    return { resume: true, ...(recover.length ? { recover } : {}) }
  }
  let again: Awaited<ReturnType<typeof inPlace>> = null
  try { again = await inPlace(result) } catch (error) { console.error(`[loop-run] in-place continuation of ${runId} not started: ${error instanceof Error ? error.message : String(error)}`) }
  if (again) {
    observedStop = undefined
    result = await traversal({ ...loopPorts, continuation: again })
  }
  state.definitionCompletion = result.completion
  // Core's `failure` (failed and blocked) with the typed stop of the run filled in: the diagnosis
  // and the run's terminal facts read a code, also for an interrupted or cancelled run.
  state.coreFailure = result.runtimeStatus === 'succeeded' ? result.failure : mergeCoreStop(result.failure, terminalStopOf(result as { runtimeStatus?: string; stop?: unknown }, observedStop, host.isCancelled(runId)))
  if (result.errorText) state.failureText = result.errorText
  if (result.durationMs !== undefined) state.totalDuration = result.durationMs
  if (result.errorText) logLine(result.errorText, 'stderr')
  state.outcome = result.runtimeStatus === 'succeeded' ? 'success' : result.runtimeStatus === 'cancelled' ? 'stopped' : result.runtimeStatus === 'blocked' ? 'blocked' : 'failed'
  // Core cancelled the run on a signal nobody in Specrails sent (no Stop, no shutdown):
  // a script, a terminal or the system stopped its process. That is not the person's
  // stop: the record says what happened and the run stays continuable from its step.
  if (result.runtimeStatus === 'cancelled' && !host.isCancelled(runId) && !host.isDisposed()) {
    const text = unrequestedStopText(result.errorText, lastStep)
    state.outcome = 'failed'
    state.failureText = text
    state.failedStepId = lastStep ?? undefined
    logLine(`\n■ ${text}`, 'stderr')
  }
}
