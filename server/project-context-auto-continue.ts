/**
 * Automatic continuation: when a definition run fails for a known cause that
 * more work in the same run can fix (unfinished tasks, a missing tool, a
 * transient provider error, a stall), Specrails continues it once by itself,
 * exactly like the person's Continue, and says so in the run's history.
 *
 * Bounded: one automatic continuation per run chain (a step re-run in place
 * counts), a cap per lineage, never for a cause a person must resolve
 * (credentials, policy, spend caps, usage limits, a spent budget), never for a
 * stop the person chose, never when the attempt failed exactly like the one
 * before, never when the chain keeps stopping for the same cause
 * (`repeatedStop`), and never with the setting off. The rules are
 * `autoContinueVerdict` (recovery).
 *
 * Durable: the decision is a continuation intent on the failed run
 * (`continuation-intents.ts`), written when the run fails and closed when the
 * decision is made. A restart replays the intents still pending, so an outage
 * wait or a settlement in flight is not lost with the process, and the Intent's
 * automatic return can tell a run that is about to go on from one that waits for
 * a person.
 *
 * Event-driven: the decision starts with the run's `loop.run_completed`, with
 * no fixed first wait. While the run's own settlement is still finishing, the
 * next attempt is tried again on the project's next delivery or job event, or
 * after the retry step, whichever comes first.
 */
import type { DbInstance } from './db'
import { appendEvent } from './db'
import { getAutoContinueRuns } from './desktop-db'
import { pendingContinuationRuns, readContinuationIntent, recordContinuationIntent, countInPlaceContinuations, type ContinuationIntentState } from './modules/loops/runtime/continuation-intents'
import { automaticContinuationsOf, lineageRunIds } from './modules/loops/runtime/lineage-budget'
import { getLoopRun, readDefinitionSuccessor } from './modules/loops/runtime/loop-runs-store'
import { chainHasAutomaticContinuation, readRunAttempts } from './modules/loops/runtime/run-attempts'
import { autoContinueVerdict, parseStoredDiagnosis, type AutoContinueReason } from './modules/recovery'
import { readChainAncestors, readChainResolution } from './modules/recovery/adapters/sqlite'
import type { ProjectContext } from './project-registry'
import type { WsMessage } from './types'

/** Errors that mean "not yet": the run's own settlement or lease is still finishing. */
const NOT_YET = /runtime_settlement_pending|runtime_run_active|Delivery is busy|lease_held/

export const AUTO_CONTINUE_REASON_TEXT: Record<AutoContinueReason, string> = {
  unfinished_tasks: 'approved tasks were left unfinished, so the developer runs once more with the browser and install guidance, inside the attempts this work has left',
  missing_tool: 'a tool was missing, so the next attempt installs it and goes on',
  transient_error: 'the provider failed for a moment, so the same step runs again',
  provider_unavailable: 'the provider\'s service was unavailable, so the same step ran again once the wait was over',
  stalled: 'the correction changed nothing, so host verification runs again on the same candidate; the rounds already spent stay spent',
}

/** Project events that mean a settlement moved on: a waiting continuation tries again at once. */
const SETTLEMENT_EVENTS: ReadonlySet<string> = new Set(['rail.pr_state', 'job.finalized', 'loop.run_completed'])

export interface AutoContinueDeps {
  context: () => ProjectContext | null
  desktopDb: DbInstance
  continueRun: (c: ProjectContext, runId: string, remedy: 'continue', options: { automatic: true }) => Promise<{ status: number; body: object }>
  wait?: (ms: number) => Promise<void>
  /** An optional wait before the first decision (none by default) and the retry step while the settlement is not finished. */
  delays?: { firstMs: number; retryMs: number; attempts: number }
  now?: () => number
  /** How long after the project loads the pending intents of an earlier process are replayed; null never replays by itself. */
  replayAfterMs?: number | null
}

function historyLine(db: DbInstance, runId: string, line: string): void {
  try {
    db.transaction(() => {
      const sequence = (db.prepare('SELECT COALESCE(MAX(seq), -1) + 1 AS seq FROM events WHERE job_id=?').get(runId) as { seq: number }).seq
      appendEvent(db, runId, sequence, { event_type: 'log', source: 'stdout', payload: JSON.stringify({ line }) })
    })()
  } catch { /* the continuation record still tells the story */ }
}

export type AutoContinueOutcome = 'continued' | 'declined' | 'failed'

export function createAutoContinuation(deps: AutoContinueDeps): { observe(msg: WsMessage): void; settle(runId: string): Promise<AutoContinueOutcome>; replay(): Promise<number> } {
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((resolve) => { const timer = setTimeout(resolve, ms); timer.unref?.() }))
  const delays = deps.delays ?? { firstMs: 0, retryMs: 5_000, attempts: 24 }
  const now = deps.now ?? Date.now
  const inFlight = new Set<string>()
  const waiters = new Set<() => void>()
  /** The retry step, cut short by the project's next settlement event. */
  const untilNextEvent = async (ms: number): Promise<void> => {
    let wake: () => void = () => {}
    const nudged = new Promise<void>((resolve) => { wake = resolve })
    waiters.add(wake)
    try { await Promise.race([wait(ms), nudged]) } finally { waiters.delete(wake) }
  }
  const close = (db: DbInstance, runId: string, state: ContinuationIntentState, reason: string, targetRunId?: string): void => {
    recordContinuationIntent(db, runId, { state, reason, targetRunId: targetRunId ?? null, at: new Date(now()).toISOString() })
  }

  async function decide(runId: string): Promise<AutoContinueOutcome> {
    if (delays.firstMs > 0) await wait(delays.firstMs)
    // A provider outage waits once per settlement before continuing.
    let outageWaited = false
    for (let attempt = 0; attempt < delays.attempts; attempt++) {
      const c = deps.context()
      // The project is going away: the intent stays pending and the next process replays it.
      if (!c || c.loopRunManager.isDisposed()) return 'declined'
      const run = getLoopRun(c.db, runId)
      if (!run) return 'declined'
      if (run.engine_version !== 2 || run.status !== 'completed' || readDefinitionSuccessor(c.db, runId)) { close(c.db, runId, 'declined', 'not_applicable'); return 'declined' }
      const diagnosis = parseStoredDiagnosis(run.failure_diagnosis ?? null)
      const previous = run.fork_of ? parseStoredDiagnosis(getLoopRun(c.db, run.fork_of)?.failure_diagnosis ?? null) : null
      // The same cause twice in a row (same kind and failing checks) is never continued by itself.
      let repeated = false
      try { repeated = readChainResolution(c.db, runId)?.repeated ?? false } catch { repeated = false }
      // A step this chain already re-ran in place was its automatic continuation.
      let inPlace = 0, lineageContinuations = 0
      try { inPlace = countInPlaceContinuations(c.db, readChainAncestors(c.db, runId)) } catch { inPlace = 0 }
      try { lineageContinuations = automaticContinuationsOf(c.db, lineageRunIds(c.db, runId)) } catch { lineageContinuations = 0 }
      const verdict = autoContinueVerdict({
        enabled: getAutoContinueRuns(deps.desktopDb), outcome: run.final_outcome, diagnosis, previous,
        chainAlreadyContinued: chainHasAutomaticContinuation(c.db, runId) || inPlace > 0, repeated, lineageAutomaticContinuations: lineageContinuations,
      })
      if (!verdict.continue) {
        if (verdict.reason !== 'disabled' && verdict.reason !== 'not_failed') console.log(`[auto-continue] ${runId}: not continued (${verdict.reason})`)
        close(c.db, runId, 'declined', verdict.reason)
        return 'declined'
      }
      // A provider outage: say when the run goes on, wait, then decide again (the person may have acted).
      // The wait counts from the moment the run failed, so a restart in the middle does not start it again.
      if (verdict.delayMs && !outageWaited) {
        outageWaited = true
        const failedAt = Date.parse(run.finished_at ?? '')
        const remaining = Number.isFinite(failedAt) ? Math.max(0, Math.min(verdict.delayMs, verdict.delayMs - (now() - failedAt))) : verdict.delayMs
        if (remaining > 0) {
          historyLine(c.db, runId, `The provider's service was unavailable. Specrails continues this run automatically in ${Math.max(1, Math.round(remaining / 60_000))} min; Continue does it now.`)
          await wait(remaining)
        }
        attempt--
        continue
      }
      const outcome = await deps.continueRun(c, runId, 'continue', { automatic: true })
      const body = outcome.body as { loopRunId?: string; error?: string; detail?: string }
      if (outcome.status < 300) {
        const next = body.loopRunId ?? runId
        const position = readRunAttempts(c.db, [next]).get(next)
        historyLine(c.db, runId, `Specrails continued automatically: ${AUTO_CONTINUE_REASON_TEXT[verdict.reason]}${position ? ` (attempt ${position.attempt})` : ''}.`)
        console.log(`[auto-continue] ${runId} continued as ${next} (${verdict.reason})`)
        close(c.db, runId, 'continued', verdict.reason, next)
        return 'continued'
      }
      if (!NOT_YET.test(`${body.error ?? ''} ${body.detail ?? ''}`)) {
        console.warn(`[auto-continue] ${runId} could not continue: ${body.error ?? outcome.status} ${body.detail ?? ''}`)
        close(c.db, runId, 'failed', `${body.error ?? outcome.status}`.slice(0, 200))
        return 'failed'
      }
      await untilNextEvent(delays.retryMs)
    }
    const c = deps.context()
    if (c && !c.loopRunManager.isDisposed()) close(c.db, runId, 'failed', 'settlement_never_finished')
    return 'failed'
  }

  /** Decide one failed run: the intent is on record before anything waits. */
  async function settle(runId: string): Promise<AutoContinueOutcome> {
    const c = deps.context()
    if (c && !c.loopRunManager.isDisposed()) {
      try {
        const run = getLoopRun(c.db, runId)
        if (run && run.engine_version === 2 && run.status === 'completed' && readContinuationIntent(c.db, runId)?.state !== 'pending') recordContinuationIntent(c.db, runId, { state: 'pending', at: new Date(now()).toISOString() })
      } catch { /* the decision still runs */ }
    }
    return decide(runId)
  }

  const start = (runId: string): void => {
    if (inFlight.has(runId)) return
    inFlight.add(runId)
    void settle(runId).catch((error) => console.error('[auto-continue] failed:', runId, error)).finally(() => inFlight.delete(runId))
  }

  /** After a restart: decide the failed runs whose continuation an earlier process still owed. Returns how many it started. */
  async function replay(): Promise<number> {
    const c = deps.context()
    if (!c || c.loopRunManager.isDisposed()) return 0
    let runIds: string[] = []
    try { runIds = pendingContinuationRuns(c.db, now()) } catch (error) { console.warn(`[auto-continue] pending continuations not read: ${error instanceof Error ? error.message : String(error)}`); return 0 }
    const owed = runIds.filter((runId) => !inFlight.has(runId))
    for (const runId of owed) start(runId)
    return owed.length
  }

  if (deps.replayAfterMs !== null) {
    const timer = setTimeout(() => { void replay().catch((error) => console.error('[auto-continue] replay failed:', error)) }, deps.replayAfterMs ?? 5_000)
    timer.unref?.()
  }

  return {
    settle,
    replay,
    observe(msg: WsMessage) {
      if (SETTLEMENT_EVENTS.has(msg.type)) for (const wake of [...waiters]) wake()
      if (msg.type !== 'loop.run_completed') return
      const status = (msg as { status?: string }).status
      const runId = (msg as { loopRunId?: string }).loopRunId
      if (!runId || (status !== 'failed' && status !== 'blocked' && status !== 'stalled')) return
      start(runId)
    },
  }
}
