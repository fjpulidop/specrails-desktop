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
import { passingFailure, type PassingFailure } from '../../../turn-failure'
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
  /** It ended without an answer, cut or failed: what it had already spent, when its driver says it. */
  onUnanswered?: (spent: AgentRunSpent) => void
}
/** What a run used, and how full its context was at its end: the size of its longest request. */
export interface AgentRunSpent { usage: Usage; context: ContextUsage | null }
interface AgentRunResult extends AgentRunSpent { status: string; text: string; error: string | null }

const AGENT_RUN_TIMEOUT_MS = 20 * 60_000
/** How long an agent that gives no answer has to say what it spent. */
const SPENT_GRACE_MS = 3_000
/** One that was refused before it began says its figures too, all of them empty. */
const isSpent = ({ costUsd, inputTokens, outputTokens }: Usage): boolean => !!(costUsd || inputTokens || outputTokens)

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
  /** Its engine was not there: the same run can be done later. Without `why`, nobody knows that it passes. */
  const failed = (message: string, why: PassingFailure | null, { cause, said = message }: { cause?: unknown; said?: string } = {}): HarnessFailure => new HarnessFailure(message, cause, why ? { of: request.driver, why, said } : undefined)
  let client: SessionHostClient
  try { client = await host.acquire(scope) } catch (error) { throw failed(`The agent session host is not available: ${error instanceof Error ? error.message : String(error)}`, 'engine', { cause: error }) }
  let cursor = 0
  let spent = undefined as AgentRunSpent | undefined, told: () => void = () => {}
  let settle: (op: Extract<ProjectionOp, { kind: 'turn.closed' }>) => void = () => {}
  let abandon: (error: Error) => void = () => {}
  const closed = new Promise<Extract<ProjectionOp, { kind: 'turn.closed' }>>((resolve, reject) => { settle = resolve; abandon = reject })
  closed.catch(() => undefined)
  const sink: ProjectionSink = { cursor: () => cursor, apply: (_id, seq) => { cursor = Math.max(cursor, seq) } }
  const listener: PumpListener = (_id, ops) => {
    request.onOps?.(ops)
    for (const op of ops) {
      if (op.kind === 'turn.closed') { spent = { usage: op.usage, context: op.context }; settle(op); told() }
      else if (op.kind === 'session.closed') abandon(failed(`The agent's session closed before it answered (${op.reason}).`, 'provider'))
      else if (op.kind === 'process.ended' && op.state === 'exited') abandon(failed(`The agent's process ended before it answered${op.reason ? ` (${op.reason})` : ''}.`, 'provider'))
    }
  }
  const timeoutMs = request.timeoutMs ?? AGENT_RUN_TIMEOUT_MS
  const timer = setTimeout(() => abandon(failed(`The agent did not answer in ${Math.round(timeoutMs / 60_000)} minutes.`, 'provider')), timeoutMs)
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
    if (turn.status !== 'completed') throw failed(`The agent's turn ended as ${turn.status}${turn.error ? `: ${turn.error}` : '.'}`, passingFailure(turn), { said: turn.error ?? undefined })
    return { status: turn.status, text: turn.text, error: turn.error, usage: turn.usage, context: turn.context }
  } catch (error) {
    if (opened) {
      // One that is still at it says what it spent as it closes.
      const isTold = spent || !request.onUnanswered ? undefined : new Promise<void>(resolve => { told = resolve; setTimeout(resolve, SPENT_GRACE_MS).unref?.() })
      await client.request('session.interrupt', { sessionId }).catch(() => undefined)
      await isTold
      if (spent && isSpent(spent.usage)) request.onUnanswered?.(spent)
    }
    if (error instanceof HarnessFailure || request.signal?.aborted) throw error
    const said = error instanceof Error ? error.message : String(error)
    throw failed(`The agent could not be run: ${said}`, passingFailure({ error: said, code: (error as { code?: string }).code }), { cause: error, said })
  } finally {
    clearTimeout(timer)
    request.signal?.removeEventListener('abort', onAbort)
    host.untrack(scope, sessionId)
    if (opened) await client.request('session.close', { sessionId, reason: 'run_finished' }).catch(() => undefined)
  }
}
