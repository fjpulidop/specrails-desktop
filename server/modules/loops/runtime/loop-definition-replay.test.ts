import { readFileSync } from 'node:fs'
import { beforeEach, expect, it } from 'vitest'
import { createJob, getJobEvents, initDb, type DbInstance } from '../../../db'
import { createDefinitionEventProjection } from './loop-definition-events'
import { createReplayedLineFilter } from './loop-definition-execution'
import { createLoopRun, getLoopRun, isCommittedCoreEvent, saveDefinitionRun } from './loop-runs-store'
import type { LoopRunRequest } from './loop-run-manager'

// Core's recorded stream of one run that paused and resumed: the resumed process
// emits the original events again before the new ones.
const runId = 'recorded-core-v2'
const events = readFileSync(new URL('./__fixtures__/core-v2-events.jsonl', import.meta.url), 'utf8').trim().split('\n').map(line => JSON.parse(line) as Record<string, unknown>)
const metadata = JSON.parse(readFileSync(new URL('./__fixtures__/core-v2-events.meta.json', import.meta.url), 'utf8')) as { pausedEventCount: number }

let db: DbInstance
let sequence: number
beforeEach(() => {
  db = initDb(':memory:')
  sequence = 0
  createLoopRun(db, { id: runId, projectId: 'p1', loopId: 'fixture', iterationLimit: 30, startedAt: '2026-09-26T20:00:00Z' })
  createJob(db, { id: runId, command: 'loop: fixture', owner: 'loop', started_at: '2026-09-26T20:00:00Z' })
  saveDefinitionRun(db, runId, { request: { runId, projectId: 'p1', loopId: 'fixture', cwd: '/fixture', provider: 'fixture', model: 'fixture', graph: { nodes: [], edges: [], config: { maxIterations: 30, timeoutMinutes: 0 } } } as LoopRunRequest })
})

/** The line the runtime bridge prints for a workflow event (agent-runtime-bridge.ts). */
function bridgeLine(event: Record<string, unknown>): string | null {
  if (event.type !== 'workflow-event') return null
  const payload = event.event as { type?: string; stepId?: string; outcome?: string }
  const kind = payload.type === 'step_succeeded' && payload.outcome === 'fail' ? 'verification_failed' : payload.type
  return kind ? `[runtime] ${kind}${payload.stepId ? ': ' + payload.stepId : ''}\n` : null
}

/** One Core process wired as `runDefinitionEngine` wires it: observe, project, then the bridge's line. */
function coreProcess(stream: Array<Record<string, unknown>>, filter: ReturnType<typeof createReplayedLineFilter> | null): string[] {
  const written: string[] = []
  const project = createDefinitionEventProjection({ db, runId, projectId: 'p1', ticketIds: [1], nextSequence: () => ++sequence, broadcast: () => {} })
  filter?.beginInvocation(getLoopRun(db, runId)?.core_event_cursor ?? 0)
  for (const event of stream) {
    filter?.observe(event)
    project(event)
    const line = bridgeLine(event)
    if (line && (filter ? filter.admit(line) : true)) written.push(line)
  }
  return written
}

const workflowIds = (stream: Array<Record<string, unknown>>) => stream.filter(event => event.type === 'workflow-event').map(event => (event.event as { id: string }).id)

it('a resumed process writes the line of every new event once and of no replayed event', () => {
  const firstProcess = events.slice(0, metadata.pausedEventCount), resumedProcess = events.slice(metadata.pausedEventCount)
  const replayed = workflowIds(resumedProcess).filter(id => workflowIds(firstProcess).includes(id))
  // The fixture is a real replay: without one this test would prove nothing.
  expect(replayed.length).toBeGreaterThan(0)

  const filter = createReplayedLineFilter(eventId => isCommittedCoreEvent(db, runId, eventId))
  const first = coreProcess(firstProcess, filter)
  expect(first).toHaveLength(workflowIds(firstProcess).length)
  const resumed = coreProcess(resumedProcess, filter)
  expect(resumed).toHaveLength(workflowIds(resumedProcess).length - replayed.length)
  expect(filter.dropped()).toBe(replayed.length)

  // Every distinct Core event has exactly one line and one stored row: nothing real was lost.
  const distinct = new Set(workflowIds(events))
  expect(first.length + resumed.length).toBe(distinct.size)
  expect(getJobEvents(db, runId).filter(event => event.event_type === 'workflow-event')).toHaveLength(distinct.size)

  // The behaviour this replaces: every resume wrote the earlier lines again.
  db = initDb(':memory:')
  sequence = 0
  createLoopRun(db, { id: runId, projectId: 'p1', loopId: 'fixture', iterationLimit: 30, startedAt: '2026-09-26T20:00:00Z' })
  createJob(db, { id: runId, command: 'loop: fixture', owner: 'loop', started_at: '2026-09-26T20:00:00Z' })
  expect(coreProcess(firstProcess, null).length + coreProcess(resumedProcess, null).length).toBe(distinct.size + replayed.length)
})

it('never drops the line of an event that was not committed, whatever its sequence', () => {
  const committed = new Set(['run:1'])
  const filter = createReplayedLineFilter(eventId => committed.has(eventId))
  const event = (sequence: number, type = 'step_started', extra: Record<string, unknown> = {}) => ({ type: 'workflow-event', event: { id: `run:${sequence}`, sequence, type, ...extra } })
  filter.beginInvocation(5)
  // At or below the cursor but absent from the store (its first delivery failed): a real event.
  expect(filter.observe(event(2))).toBe(false)
  expect(filter.admit('[runtime] step_started: developer\n')).toBe(true)
  // Above the cursor: new, even if something with that id were stored.
  committed.add('run:9')
  expect(filter.observe(event(9))).toBe(false)
  expect(filter.admit('[runtime] step_started\n')).toBe(true)
  // A committed event at or below the cursor: only its own line goes, once.
  expect(filter.observe(event(1))).toBe(true)
  expect(filter.admit('agent says: [runtime] step_started\n')).toBe(true)
  expect(filter.admit('[runtime] step_started: architect\n', 'stderr')).toBe(true)
  expect(filter.admit('[runtime] step_started: architect\n')).toBe(false)
  expect(filter.admit('[runtime] step_started: architect\n')).toBe(true)
  // The next event clears a pending replay; other event types never arm one.
  filter.observe(event(1))
  filter.observe({ type: 'agent-event', event: { kind: 'text', text: '[runtime] step_started' } })
  expect(filter.admit('[runtime] step_started\n')).toBe(true)
  // A failed check keeps the bridge's wording.
  committed.add('run:3')
  expect(filter.observe(event(3, 'step_succeeded', { outcome: 'fail' }))).toBe(true)
  expect(filter.admit('[runtime] step_succeeded\n')).toBe(true)
  filter.observe(event(3, 'step_succeeded', { outcome: 'fail' }))
  expect(filter.admit('[runtime] verification_failed: verify\n')).toBe(false)
  // A first invocation has no committed cursor: nothing is a replay.
  filter.beginInvocation(0)
  expect(filter.observe(event(1))).toBe(false)
  expect(filter.dropped()).toBe(2)
})
