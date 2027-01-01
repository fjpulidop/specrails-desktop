import { describe, expect, it, vi } from 'vitest'
import type { ProjectionOp, ProjectionSink, PumpListener } from '../../agent-sessions'
import { readOnlyPolicy, runAgentOnce, type AgentSessionHost } from './agent-run'
import { HarnessFailure } from './harness-failure'

const usage = { costUsd: 0.05, tokens: { input: 10, output: 5 } } as never
const closedOp = (over: Record<string, unknown> = {}): ProjectionOp => ({ kind: 'turn.closed', turnId: 't1', origin: 'user', status: 'completed', text: '{"summary":"ok","findings":[]}', error: null, failure: null, usage, context: null, ...over } as unknown as ProjectionOp)

/** A session host that answers a sent prompt with `ops` once the session is tracked. `on`: the request it says them at. */
function fakeHost(ops: ProjectionOp[] | (() => ProjectionOp[]) = [closedOp()], over: { failOn?: string; acquire?: () => never; on?: string } = {}) {
  const calls: Array<{ method: string; params: Record<string, unknown> }> = []
  let listener: PumpListener | undefined, sink: ProjectionSink | undefined
  const host: AgentSessionHost = {
    acquire: vi.fn(async () => { over.acquire?.(); return { onEvent: () => () => {}, onLagged: () => () => {}, onClose: () => () => {}, close: async () => {},
      request: async (method: string, params: Record<string, unknown> = {}) => {
        calls.push({ method, params })
        if (method === over.failOn) throw new Error(`${method} refused`)
        if (method === (over.on ?? 'session.send')) setTimeout(() => { const emitted = typeof ops === 'function' ? ops() : ops; if (emitted.length) { sink!.apply('s', 3, emitted); listener!('s', emitted, {} as never) } }, 5)
        return {} as never
      } } }),
    track: vi.fn(async (_scope, _id, givenSink, givenListener) => { sink = givenSink; listener = givenListener }),
    untrack: vi.fn(),
  }
  return { host, calls }
}
const request = (over: Record<string, unknown> = {}) => ({ scope: 'proj', sessionId: 'review:7:1', driver: 'claude', model: 'opus', effort: 'high', cwd: '/work/app', systemPrompt: 'You review.', prompt: 'The Spec…', policy: readOnlyPolicy({ capabilities: { toolFiltering: true } } as never), ...over })

describe('one agent, one task, one answer', () => {
  it('opens its own session, sends the prompt, returns the answer and closes', async () => {
    const seen: ProjectionOp[] = []
    const { host, calls } = fakeHost()
    const result = await runAgentOnce(host, request({ onOps: (ops: ProjectionOp[]) => seen.push(...ops) }))
    expect(result).toEqual({ status: 'completed', text: '{"summary":"ok","findings":[]}', error: null, usage, context: null })
    expect(calls.map(call => call.method)).toEqual(['session.open', 'session.send', 'session.close'])
    expect(calls[0]!.params).toMatchObject({ sessionId: 'review:7:1', driver: 'claude', model: 'opus', effort: 'high', cwd: '/work/app', systemPrompt: 'You review.', policy: { subagents: 'disabled', permissions: 'bypass', tools: { mode: 'read-only' } } })
    expect(calls[1]!.params).toMatchObject({ sessionId: 'review:7:1', input: { text: 'The Spec…', delivery: 'queue' } })
    expect(host.untrack).toHaveBeenCalledWith('proj', 'review:7:1')
    expect(seen).toHaveLength(1)
  })

  it('only looks: tools that read when they can be filtered, a read-only sandbox otherwise, and never sub-agents or connectors', () => {
    expect(readOnlyPolicy({ capabilities: { toolFiltering: true } } as never)).toEqual({ subagents: 'disabled', mcp: { servers: [], inheritUserScope: false }, permissions: 'bypass', tools: { mode: 'read-only' } })
    expect(readOnlyPolicy({ capabilities: { toolFiltering: false } } as never)).toEqual({ subagents: 'disabled', mcp: { servers: [], inheritUserScope: false }, permissions: 'read-only' })
    expect(readOnlyPolicy(undefined).permissions).toBe('read-only')
  })

  it('takes a turn that did not complete, or a session that ended first, as a failure of Specrails', async () => {
    const failed = fakeHost([closedOp({ status: 'failed', text: '', error: 'provider overloaded' })])
    await expect(runAgentOnce(failed.host, request())).rejects.toThrow(/turn ended as failed: provider overloaded/)
    expect(failed.calls.map(call => call.method)).toEqual(['session.open', 'session.send', 'session.interrupt', 'session.close'])
    const gone = fakeHost([{ kind: 'session.closed', reason: 'host_restart' } as ProjectionOp])
    await expect(runAgentOnce(gone.host, request())).rejects.toBeInstanceOf(HarnessFailure)
    const refused = fakeHost([], { failOn: 'session.open' })
    await expect(runAgentOnce(refused.host, request())).rejects.toThrow(/could not be run: session.open refused/)
    expect(refused.calls.map(call => call.method)).toEqual(['session.open'])
    const down = fakeHost([], { acquire: () => { throw new Error('host exited') } })
    await expect(runAgentOnce(down.host, request())).rejects.toThrow(/session host is not available/)
  })

  it('says what was not there when that passes, and nothing when nobody knows it', async () => {
    const needs = (op: ProjectionOp) => runAgentOnce(fakeHost([op]).host, request()).then(() => 'answered', (error: HarnessFailure) => error.needs)
    const spent = "You've hit your usage limit · resets 3pm"
    expect(await needs(closedOp({ status: 'failed', error: spent }))).toEqual({ of: 'claude', why: 'quota', said: spent })
    expect(await needs(closedOp({ status: 'failed', error: 'No answer', failure: { kind: 'provider_unavailable', network: true } }))).toMatchObject({ why: 'network' })
    expect(await needs({ kind: 'session.closed', reason: 'host_restart' } as ProjectionOp)).toMatchObject({ why: 'provider' })
    expect(await needs(closedOp({ status: 'failed', error: 'The model does not exist' }))).toBeUndefined()
  })

  it('says what it spent though it gives no answer: a turn that fails, and one that is cut or takes too long, as it closes', async () => {
    const spent = vi.fn(), cut = new AbortController()
    await expect(runAgentOnce(fakeHost([closedOp({ status: 'failed', error: 'provider overloaded' })]).host, request({ onUnanswered: spent }))).rejects.toThrow('overloaded')
    expect(spent.mock.calls).toMatchObject([[{ usage }]])
    const asItCloses = () => fakeHost([closedOp({ status: 'interrupted' })], { on: 'session.interrupt' }).host
    await expect(runAgentOnce(asItCloses(), request({ onUnanswered: spent, timeoutMs: 20 }))).rejects.toThrow(/did not answer/)
    const run = runAgentOnce(asItCloses(), request({ onUnanswered: spent, signal: cut.signal }))
    setTimeout(() => cut.abort(), 10)
    await expect(run).rejects.toThrow('cancelled')
    expect(spent).toHaveBeenCalledTimes(3)
    // One that answers says it with its answer, and one that is refused has spent nothing.
    await runAgentOnce(fakeHost().host, request({ onUnanswered: spent }))
    await expect(runAgentOnce(fakeHost([closedOp({ status: 'failed', error: 'Login expired', usage: { costUsd: null, inputTokens: 0, outputTokens: null } })]).host, request({ onUnanswered: spent }))).rejects.toThrow('Login expired')
    expect(spent).toHaveBeenCalledTimes(3)
  })

  it('stops waiting at its limit, and when it is cancelled', async () => {
    const silent = fakeHost([])
    await expect(runAgentOnce(silent.host, request({ timeoutMs: 20 }))).rejects.toThrow(/did not answer/)
    expect(silent.calls.map(call => call.method)).toEqual(['session.open', 'session.send', 'session.interrupt', 'session.close'])
    const controller = new AbortController()
    const waiting = fakeHost([])
    const run = runAgentOnce(waiting.host, request({ signal: controller.signal }))
    setTimeout(() => controller.abort(), 10)
    await expect(run).rejects.toThrow('cancelled')
    expect(waiting.calls.at(-1)!.method).toBe('session.close')
  })
})
