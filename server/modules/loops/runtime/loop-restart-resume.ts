/**
 * Runs an app restart interrupted continue by themselves, once (app setting
 * "Continue runs after a restart", on by default).
 *
 * After startup recovery a Core workflow run that was executing is retained
 * `paused` (reason `restart`). Until now it waited for the person's Resume. It now
 * resumes through that same door when nothing about it needs a person:
 *
 * - it was executing (not waiting, not paused by the person, not held by a budget
 *   or a usage limit: those keep their own rules);
 * - Core reports no open question, approval or gate;
 * - no write step was cut mid-flight. Re-running an interrupted write is the
 *   person's call until Core can continue a write by itself, so such a run keeps
 *   waiting and says why.
 *
 * Bounded three ways: one automatic resume per run per restart, recorded durably
 * (`restart_auto_resume:<runId>`) and as a run event; a run interrupted again
 * within `REPEAT_WINDOW_MS` of an automatic resume is not resumed a second time
 * (something about it stops the app, and the person decides); and no run is ever
 * resumed by itself more than `RESTART_AUTO_RESUME_LIMIT` times in all. The native
 * shell relaunches a server that dies, so restarts are not always a person's act:
 * without the total cap a run that brings the server down after more than five
 * minutes of work would be resumed, and billed, on every relaunch.
 */
import { appendEvent, type DbInstance } from '../../../db'
import type { WsMessage } from '../../../types'
import { initialEventSeq } from './loop-run-launch'

/** Run event recorded when a restart-paused run continues by itself (`{ boot, attempt, note? }`). */
export const RESTART_AUTO_RESUME_EVENT = 'run-restart-auto-resume'
/** A second interruption this soon after an automatic resume asks the person. */
export const REPEAT_WINDOW_MS = 5 * 60_000
/** Automatic restart resumes one run may get in all, whatever the time between them. */
export const RESTART_AUTO_RESUME_LIMIT = 3

const PREFIX = 'restart_auto_resume:'

export interface RestartAutoResumeRecord {
  /** The server process that resumed it (its boot time, ISO). */
  boot: string
  at: string
  /** Automatic restart resumes of this run so far. */
  attempts: number
}

export function readRestartAutoResume(db: DbInstance, runId: string): RestartAutoResumeRecord | null {
  const row = db.prepare('SELECT value FROM queue_state WHERE key = ?').get(PREFIX + runId) as { value: string } | undefined
  if (!row) return null
  try {
    const parsed = JSON.parse(row.value) as Partial<RestartAutoResumeRecord> | null
    if (!parsed || typeof parsed.boot !== 'string' || typeof parsed.at !== 'string' || !Number.isFinite(Date.parse(parsed.at))) return null
    return { boot: parsed.boot, at: parsed.at, attempts: Number.isSafeInteger(parsed.attempts) && parsed.attempts! > 0 ? parsed.attempts! : 1 }
  } catch { return null }
}

export function saveRestartAutoResume(db: DbInstance, runId: string, record: RestartAutoResumeRecord): void {
  db.prepare('INSERT OR REPLACE INTO queue_state (key, value) VALUES (?, ?)').run(PREFIX + runId, JSON.stringify(record))
}

/** Drop the records of runs that are no longer active (settled, deleted). */
export function sweepRestartAutoResumes(db: DbInstance): number {
  let changes = 0
  for (const prefix of [PREFIX, WAIT_PREFIX]) changes += db.prepare(`DELETE FROM queue_state WHERE key LIKE '${prefix}%'
    AND substr(key, ${prefix.length + 1}) NOT IN (SELECT id FROM loop_runs WHERE status IN ('running','paused'))`).run().changes
  return changes
}

/**
 * Why a run the restart left paused was NOT continued by Specrails itself, for the reasons a person
 * (or an agent acting for them) must know before pressing Resume. It travels with the run's hold as
 * a structured code (`RunHold.code`), so no surface has to read it out of a log line:
 *
 * - `disabled`: the setting "Continue runs after a restart" is off; nothing was judged.
 * - `interrupted_write`: a step was changing files when the app stopped. Running it again is the person's call.
 * - `repeated_interruption`: the app stopped again right after this run continued by itself.
 * - `resume_cap`: the run already continued by itself `RESTART_AUTO_RESUME_LIMIT` times.
 * - `status_unavailable`: Core's state could not be read, so nothing was decided.
 * - `resume_failed`: Specrails tried to continue it and the resume was refused.
 */
export const RESTART_WAIT_CODES = ['disabled', 'interrupted_write', 'repeated_interruption', 'resume_cap', 'status_unavailable', 'resume_failed'] as const
export type RestartWaitCode = typeof RESTART_WAIT_CODES[number]
export const isRestartWaitCode = (value: unknown): value is RestartWaitCode => (RESTART_WAIT_CODES as readonly unknown[]).includes(value)

const WAIT_PREFIX = 'restart_resume_wait:'

export interface RestartResumeWaitRecord {
  code: RestartWaitCode
  /** The server process that decided it (its boot id). */
  boot: string
  at: string
}

export function readRestartResumeWait(db: DbInstance, runId: string): RestartResumeWaitRecord | null {
  const row = db.prepare('SELECT value FROM queue_state WHERE key = ?').get(WAIT_PREFIX + runId) as { value: string } | undefined
  if (!row) return null
  try {
    const parsed = JSON.parse(row.value) as Partial<RestartResumeWaitRecord> | null
    if (!parsed || !isRestartWaitCode(parsed.code) || typeof parsed.boot !== 'string' || typeof parsed.at !== 'string' || !Number.isFinite(Date.parse(parsed.at))) return null
    return { code: parsed.code, boot: parsed.boot, at: parsed.at }
  } catch { return null }
}

export function saveRestartResumeWait(db: DbInstance, runId: string, record: RestartResumeWaitRecord): void {
  db.prepare('INSERT OR REPLACE INTO queue_state (key, value) VALUES (?, ?)').run(WAIT_PREFIX + runId, JSON.stringify(record))
}

export function clearRestartResumeWait(db: DbInstance, runId: string): void {
  db.prepare('DELETE FROM queue_state WHERE key = ?').run(WAIT_PREFIX + runId)
}

/**
 * Record what startup decided for one run. A reason a person must know is kept with the run; any
 * other decision (it resumes, or it waits for something that has its own hold) clears an older
 * one. `already_resumed` is the same decision seen again by the same process: nothing changes.
 * Never throws: the decision itself stands whether or not it could be recorded.
 */
export function recordRestartResumeDecision(db: DbInstance, runId: string, plan: RestartResumePlan, boot: string, at: string): void {
  try {
    if (plan.action === 'wait' && plan.reason === 'already_resumed') return
    if (plan.action === 'wait' && isRestartWaitCode(plan.reason)) saveRestartResumeWait(db, runId, { code: plan.reason, boot, at })
    else clearRestartResumeWait(db, runId)
  } catch { /* the hold then reads as a plain restart pause */ }
}

/** What the hold of a restart-paused run says about the automatic resume: why it waits, and how often it already continued by itself. */
export interface RestartResumeFactsOfHold { code: RestartWaitCode | null; attempts: number; limit: number; last: string | null }

export function readRestartResumeOfHold(db: DbInstance, runId: string): RestartResumeFactsOfHold | null {
  try {
    const wait = readRestartResumeWait(db, runId), resumed = readRestartAutoResume(db, runId)
    if (!wait && !resumed) return null
    return { code: wait?.code ?? null, attempts: resumed?.attempts ?? 0, limit: RESTART_AUTO_RESUME_LIMIT, last: resumed?.at ?? null }
  } catch { return null }
}

export type RestartResumeWait =
  /** The setting is off. */
  | 'disabled'
  /** Not a Core workflow run retained by this restart. */
  | 'not_restart_paused'
  /** It was not executing when the app stopped (it waited for something). */
  | 'was_not_running'
  | 'user_paused'
  /** A usage-limit pause: resumes at the reset by its own schedule. */
  | 'limit_pause'
  /** Held by a budget: answered by the person or by the day's reset. */
  | 'budget_hold'
  /** A question, approval or gate is open. */
  | 'waiting_for_person'
  /** A host task is pending: startup re-dispatches it by itself. */
  | 'host_task'
  /** Core's state could not be read. */
  | 'status_unavailable'
  /** Core does not report it as cut off (finished, failed, cancelled). */
  | 'not_interrupted'
  /** A write step was cut mid-flight: running it again is the person's call. */
  | 'interrupted_write'
  /** Already resumed by this server process. */
  | 'already_resumed'
  /** Interrupted again right after an automatic resume. */
  | 'repeated_interruption'
  /** Already resumed by itself `RESTART_AUTO_RESUME_LIMIT` times. */
  | 'resume_cap'

export type RestartResumePlan = { action: 'resume'; attempt: number } | { action: 'wait'; reason: RestartResumeWait }

export interface RestartResumeFacts {
  enabled: boolean
  /** This server process (boot time, ISO). */
  boot: string
  nowMs: number
  run: { status: string; restartReason: string | null; engineVersion: number | null } | null
  /** The row's status before startup recovery touched it. */
  statusBeforeRestart: string | null
  /** It waited for capacity and never reached Core: nothing ran, it starts afresh. */
  neverReachedCore: boolean
  userPaused: boolean
  limitPaused: boolean
  budgetHeld: boolean
  /** Core's state as probed at startup; null when no probe exists. */
  core: { status: string | null; pendingInterruptKinds: string[]; recoverableSteps: number } | null
  previous: RestartAutoResumeRecord | null
}

/** Pure: what startup does with one run the restart left paused. */
export function planRestartResume(facts: RestartResumeFacts): RestartResumePlan {
  const wait = (reason: RestartResumeWait): RestartResumePlan => ({ action: 'wait', reason })
  const run = facts.run
  if (!run || run.status !== 'paused' || run.restartReason !== 'restart' || run.engineVersion !== 2) return wait('not_restart_paused')
  if (facts.userPaused) return wait('user_paused')
  if (facts.limitPaused) return wait('limit_pause')
  if (facts.budgetHeld) return wait('budget_hold')
  if (facts.statusBeforeRestart !== 'running') return wait('was_not_running')
  if (!facts.enabled) return wait('disabled')
  if (facts.previous?.boot === facts.boot) return wait('already_resumed')
  if (!facts.neverReachedCore) {
    const core = facts.core
    if (!core || !core.status || core.status === 'unavailable') return wait('status_unavailable')
    if (core.pendingInterruptKinds.some((kind) => kind !== 'host-task')) return wait('waiting_for_person')
    if (core.pendingInterruptKinds.length > 0) return wait('host_task')
    if (!['running', 'paused', 'interrupted'].includes(core.status)) return wait('not_interrupted')
    if (core.recoverableSteps > 0) return wait('interrupted_write')
  }
  if (facts.previous) {
    if (facts.previous.attempts >= RESTART_AUTO_RESUME_LIMIT) return wait('resume_cap')
    const since = facts.nowMs - Date.parse(facts.previous.at)
    if (!(since > REPEAT_WINDOW_MS)) return wait('repeated_interruption')
  }
  return { action: 'resume', attempt: (facts.previous?.attempts ?? 0) + 1 }
}

export const RESTART_AUTO_RESUME_LINE = '\n▶ The app restarted while this run was working — it continues by itself from the step the restart cut off.'

/** The line a run that keeps waiting gets, for the reasons the person can act on; null for the silent ones. */
export function restartWaitLine(reason: RestartResumeWait): string | null {
  if (reason === 'interrupted_write') return '\n■ The app restarted while a step was changing files. Running that step again is your call: Resume continues from it.'
  if (reason === 'repeated_interruption') return '\n■ The app stopped again right after this run continued by itself. It now waits for you: Resume continues it.'
  if (reason === 'resume_cap') return `\n■ This run already continued by itself after ${RESTART_AUTO_RESUME_LIMIT} restarts. It now waits for you: Resume continues it.`
  return null
}

/**
 * One history line (and the run event, on a resume) on a retained run, numbered after
 * its last persisted event, before the resumed execution numbers its own. Never throws.
 */
export function writeRestartResumeHistory(db: DbInstance, emit: (msg: WsMessage) => void, runId: string, line: string, event?: { boot: string; attempt: number; note?: string }, now = new Date()): void {
  try {
    const seq = initialEventSeq(db, runId, true)
    const at = now.toISOString()
    const payload = event ? JSON.stringify(event) : null
    db.transaction(() => {
      appendEvent(db, runId, seq, { event_type: 'log', source: 'stdout', payload: JSON.stringify({ line }) })
      if (payload) appendEvent(db, runId, seq + 1, { event_type: RESTART_AUTO_RESUME_EVENT, source: 'stdout', payload })
    })()
    emit({ type: 'log', source: 'stdout', line, timestamp: at, processId: runId } as WsMessage)
    if (payload) emit({ type: 'event', jobId: runId, event_type: RESTART_AUTO_RESUME_EVENT, source: 'stdout', payload, seq: seq + 1, timestamp: at } as WsMessage)
  } catch { /* the line is informative; the decision stands */ }
}
