/**
 * One agent, one task, one answer: a Core session of its own that is opened, given
 * a single prompt, awaited and closed. It shares nothing with any conversation, so
 * whoever runs in it judges with fresh eyes (the reviewer of a Spec's work).
 *
 * It goes through Core's session host like every agent Desktop runs, so it works
 * the same with every driver the host offers.
 */
import { randomUUID } from 'crypto'
import type { ContextUsage, DriverDescriptor, ProjectionOp, ProjectionSink, PumpListener, SessionHostClient, SessionPolicyInput, Usage } from '../../agent-sessions'
import { HarnessFailure } from './harness-failure'

/** The part of the session host registry this needs. */
export interface AgentSessionHost {
  acquire(scope: string): Promise<SessionHostClient & { initialize?: { drivers?: DriverDescriptor[] } }>
  track(scope: string, sessionId: string, sink: ProjectionSink, listener: PumpListener): Promise<unknown>
  untrack(scope: string, sessionId: string): void
}

interface AgentRunRequest {
  /** The host scope (a project's, or the global one). */
  scope: string
  sessionId: string
  driver: string
  model: string
  effort?: string
  cwd: string
  systemPrompt: string
  prompt: string
  policy: SessionPolicyInput
  metadata?: Record<string, unknown>
  signal?: AbortSignal
  /** How long the whole run may take. */
  timeoutMs?: number
  /** Everything the session does, as it happens: for whoever shows or meters it. */
  onOps?: (ops: ProjectionOp[]) => void
  /** It was cut (`signal`): what it had already spent, when its driver says it. */
  onCut?: (spent: AgentRunSpent) => void
}
/** What a run used, and how full its context was at its end: the size of its longest request. */
export interface AgentRunSpent { usage: Usage; context: ContextUsage | null }
interface AgentRunResult extends AgentRunSpent { status: string; text: string; error: string | null }

const AGENT_RUN_TIMEOUT_MS = 20 * 60_000
/** How long an agent that is cut has to say what it spent. */
const CUT_GRACE_MS = 3_000

/**
 * The boundary of an agent that only looks. A driver whose tools can be filtered
 * keeps its permissions and loses every tool that writes or runs; the others are
 * confined by their read-only sandbox. Either way: no sub-agents and no connectors.
 */
export function readOnlyPolicy(driver: Pick<DriverDescriptor, 'capabilities'> | undefined): SessionPolicyInput {
  const filters = driver?.capabilities.toolFiltering === true
  return { subagents: 'disabled', mcp: { servers: [], inheritUserScope: false }, ...(filters ? { permissions: 'bypass' as const, tools: { mode: 'read-only' as const } } : { permissions: 'read-only' as const }) }
}

/** Opens the session, sends the prompt, waits for the turn to end and closes it. A turn that did not complete is a failure of Specrails, not an answer. */
export async function runAgentOnce(host: AgentSessionHost, request: AgentRunRequest): Promise<AgentRunResult> {
  const { scope, sessionId } = request
  let client: SessionHostClient
  try { client = await host.acquire(scope) } catch (error) { throw new HarnessFailure(`The agent session host is not available: ${error instanceof Error ? error.message : String(error)}`, error) }
  let cursor = 0
  let ended: (spent: AgentRunSpent) => void = () => {}
  let settle: (op: Extract<ProjectionOp, { kind: 'turn.closed' }>) => void = () => {}
  let abandon: (error: Error) => void = () => {}
  const closed = new Promise<Extract<ProjectionOp, { kind: 'turn.closed' }>>((resolve, reject) => { settle = resolve; abandon = reject })
  closed.catch(() => undefined)
  const sink: ProjectionSink = { cursor: () => cursor, apply: (_id, seq) => { cursor = Math.max(cursor, seq) } }
  const listener: PumpListener = (_id, ops) => {
    request.onOps?.(ops)
    for (const op of ops) {
      if (op.kind === 'turn.closed') { settle(op); ended(op) }
      else if (op.kind === 'session.closed') abandon(new HarnessFailure(`The agent's session closed before it answered (${op.reason}).`))
      else if (op.kind === 'process.ended' && op.state === 'exited') abandon(new HarnessFailure(`The agent's process ended before it answered${op.reason ? ` (${op.reason})` : ''}.`))
    }
  }
  const timeoutMs = request.timeoutMs ?? AGENT_RUN_TIMEOUT_MS
  const timer = setTimeout(() => abandon(new HarnessFailure(`The agent did not answer in ${Math.round(timeoutMs / 60_000)} minutes.`)), timeoutMs)
  if (typeof timer.unref === 'function') timer.unref()
  const onAbort = (): void => abandon(new Error('cancelled'))
  request.signal?.addEventListener('abort', onAbort, { once: true })
  let opened = false
  try {
    if (request.signal?.aborted) throw new Error('cancelled')
    await client.request('session.open', { sessionId, driver: request.driver, cwd: request.cwd, model: request.model, ...(request.effort ? { effort: request.effort } : {}), policy: request.policy, systemPrompt: request.systemPrompt, ...(request.metadata ? { metadata: request.metadata } : {}) })
    opened = true
    await host.track(scope, sessionId, sink, listener)
    await client.request('session.send', { sessionId, input: { inputId: randomUUID(), text: request.prompt, delivery: 'queue' } })
    const turn = await closed
    if (turn.status !== 'completed') throw new HarnessFailure(`The agent's turn ended as ${turn.status}${turn.error ? `: ${turn.error}` : '.'}`)
    return { status: turn.status, text: turn.text, error: turn.error, usage: turn.usage, context: turn.context }
  } catch (error) {
    if (opened) {
      const cut = request.signal?.aborted && request.onCut ? new Promise<AgentRunSpent | undefined>(resolve => { ended = resolve; setTimeout(resolve, CUT_GRACE_MS, undefined).unref?.() }) : undefined
      await client.request('session.interrupt', { sessionId }).catch(() => undefined)
      const spent = await cut
      if (spent) request.onCut!({ usage: spent.usage, context: spent.context })
    }
    if (error instanceof HarnessFailure || request.signal?.aborted) throw error
    throw new HarnessFailure(`The agent could not be run: ${error instanceof Error ? error.message : String(error)}`, error)
  } finally {
    clearTimeout(timer)
    request.signal?.removeEventListener('abort', onAbort)
    host.untrack(scope, sessionId)
    if (opened) await client.request('session.close', { sessionId, reason: 'run_finished' }).catch(() => undefined)
  }
}
