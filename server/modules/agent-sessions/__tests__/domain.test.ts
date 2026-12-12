import { describe, expect, it } from 'vitest'

import { DEFAULT_SUPERVISION, INITIAL_HOST_STATE, acceptsSessions, canTransition, onDemand, onFailure, onReady, onRestartDue, onRetry, onStop } from '../domain/host-state'
import { PROJECTION_SNAPSHOT_VERSION, initialProjection, liveSubagentCount, reduceEnvelope, restorableProjection, type ProjectionOp, type ProjectionState } from '../domain/projection'
import { KNOWN_EVENT_TYPES, OPTIONAL_EVENT_TYPES, checkSessionContract, hostSupportsFlowSessions, hostSupportsFreshProvider, type SessionEvent, type Usage } from '../domain/protocol'
import { resolveSubagentPolicy, resolveSubagentRuntime } from '../domain/subagent-policy'

const usage = (costUsd: number | null): Usage => ({ inputTokens: null, outputTokens: 10, cacheReadTokens: null, cacheWriteTokens: null, totalTokens: null, costUsd, costEstimated: false, model: 'm' })
const at = '2026-10-07T10:00:00.000Z'

function run(events: Array<Omit<SessionEvent, 'at'>>, from: ProjectionState = initialProjection('s1')) {
  let state = from
  const ops: ProjectionOp[] = []
  events.forEach((event, index) => {
    const result = reduceEnvelope(state, { sessionId: 's1', seq: state.lastSeq + 1, event: { ...event, at } as SessionEvent })
    if (result.status !== 'applied') throw new Error(`unexpected ${result.status} at ${index}`)
    state = result.state
    ops.push(...result.ops)
  })
  return { state, ops }
}

/** Shape of Core's recorded Claude background run (claude-bg-complete). */
const backgroundRun: Array<Omit<SessionEvent, 'at'>> = [
  { type: 'session.opened', driver: 'claude', model: 'haiku', resumed: false, providerSessionRef: null },
  { type: 'input.accepted', inputId: 'u1', delivery: 'queue', text: 'go' },
  { type: 'session.process', state: 'started', generation: 1 },
  { type: 'input.state', inputId: 'u1', state: 'started' },
  { type: 'session.phase', phase: 'turn' },
  { type: 'turn.started', turnId: 't1', origin: 'user', inputIds: ['u1'] },
  { type: 'subagent.started', subagentId: 'a1', parentId: null, kind: 'background', agentType: 'general-purpose', description: 'Run bash' },
  { type: 'turn.output', turnId: 't1', channel: 'text', delta: 'LAUNCHED' },
  { type: 'turn.completed', turnId: 't1', status: 'completed', text: 'LAUNCHED', usage: usage(0.027) },
  { type: 'input.state', inputId: 'u1', state: 'completed', turnId: 't1' },
  { type: 'session.phase', phase: 'background' },
  { type: 'subagents.settled', settled: false, live: 1 },
  { type: 'subagent.phase', subagentId: 'a1', phase: 'idle' },
  { type: 'session.phase', phase: 'turn' },
  { type: 'turn.started', turnId: 't2', origin: 'subagent', inputIds: [], trigger: { subagentIds: ['a1'] } },
  { type: 'turn.completed', turnId: 't2', status: 'completed', text: 'waiting', usage: usage(0.041) },
  { type: 'subagent.started', subagentId: 'a1', parentId: null, kind: 'background', description: 'Run bash' },
  { type: 'subagent.output', subagentId: 'a1', channel: 'text', delta: 'SUBDONE' },
  { type: 'subagent.result', subagentId: 'a1', summary: 'SUBDONE' },
  { type: 'subagent.phase', subagentId: 'a1', phase: 'idle' },
  { type: 'subagents.settled', settled: true, live: 0 },
  { type: 'session.phase', phase: 'idle' },
]

describe('projection of a long session', () => {
  const envelopes = backgroundRun.map((event, index) => ({ sessionId: 's1', seq: index + 1, event: { ...event, at } as SessionEvent }))

  it('in place, it reaches the same state and operations as the pure reducer', () => {
    const pure = run(backgroundRun)
    let state = initialProjection('s1')
    const ops: ProjectionOp[] = []
    for (const envelope of envelopes) {
      const result = reduceEnvelope(state, envelope, { inPlace: true })
      if (result.status !== 'applied') throw new Error(result.status)
      state = result.state
      ops.push(...result.ops)
    }
    expect(state).toEqual(pure.state)
    expect(ops).toEqual(pure.ops)
  })

  it('in place, a sub-agent update does not copy the map, and revert puts it back', () => {
    const { state } = run(backgroundRun.slice(0, 7))
    const map = state.subagents
    const before = { ...map }
    const result = reduceEnvelope(state, { sessionId: 's1', seq: 8, event: { type: 'subagent.phase', subagentId: 'a1', phase: 'failed', reason: 'boom', at } as SessionEvent }, { inPlace: true })
    if (result.status !== 'applied') throw new Error(result.status)
    expect(result.state.subagents).toBe(map)
    expect(map.a1?.phase).toBe('failed')
    result.revert?.()
    expect(map).toEqual(before)
    const fresh = reduceEnvelope(state, { sessionId: 's1', seq: 8, event: { type: 'subagent.started', subagentId: 'b1', parentId: null, kind: 'foreground', description: 'x', at } as SessionEvent }, { inPlace: true })
    if (fresh.status !== 'applied') throw new Error(fresh.status)
    fresh.revert?.()
    expect('b1' in map).toBe(false)
  })

  it('a saved state stands in for the replay only when it is of this version, this session and committed', () => {
    const { state } = run(backgroundRun)
    const saved = JSON.parse(JSON.stringify({ version: PROJECTION_SNAPSHOT_VERSION, state }))
    expect(restorableProjection(saved, 's1', state.lastSeq)).toEqual(state)
    expect(restorableProjection(saved, 's1', state.lastSeq - 1)).toBeNull() // ahead of the cursor
    expect(restorableProjection({ ...saved, version: PROJECTION_SNAPSHOT_VERSION + 1 }, 's1', 100)).toBeNull()
    expect(restorableProjection(saved, 'other', 100)).toBeNull()
    expect(restorableProjection({ ...saved, state: { ...state, subagents: [] } }, 's1', 100)).toBeNull()
    expect(restorableProjection(null, 's1', 100)).toBeNull()
  })
})

describe('surface-neutral projection', () => {
  it('turns a background run into turns, continuation turns and one re-entrant sub-agent', () => {
    const { state, ops } = run(backgroundRun)
    expect(ops.filter((op) => op.kind === 'turn.opened').map((op) => op.kind === 'turn.opened' && [op.origin, op.triggeredBy])).toEqual([['user', []], ['subagent', ['a1']]])
    const closed = ops.filter((op): op is Extract<ProjectionOp, { kind: 'turn.closed' }> => op.kind === 'turn.closed')
    expect(closed.map((op) => [op.origin, op.text, op.usage.costUsd])).toEqual([['user', 'LAUNCHED', 0.027], ['subagent', 'waiting', 0.041]])
    expect(state.subagents.a1).toMatchObject({ phase: 'idle', restarts: 1, resultSummary: 'SUBDONE', launchedInTurnId: 't1' })
    expect(ops.filter((op) => op.kind === 'input.state').map((op) => op.kind === 'input.state' && op.state)).toEqual(['accepted', 'started', 'completed'])
    expect(state).toMatchObject({ phase: 'idle', liveSubagents: 0, processAlive: true, openTurn: null })
    expect(liveSubagentCount(state)).toBe(0)
  })

  it('ignores duplicates, reports gaps and skips unknown event types from newer Cores', () => {
    const { state } = run(backgroundRun.slice(0, 3))
    expect(reduceEnvelope(state, { sessionId: 's1', seq: 2, event: { type: 'session.phase', phase: 'turn', at } }).status).toBe('duplicate')
    expect(reduceEnvelope(state, { sessionId: 's1', seq: 9, event: { type: 'session.phase', phase: 'turn', at } })).toMatchObject({ status: 'gap', expected: 4 })
    const future = reduceEnvelope(state, { sessionId: 's1', seq: 4, event: { type: 'session.hologram', at } as unknown as SessionEvent })
    expect(future).toMatchObject({ status: 'applied', ops: [] })
    expect(future.state.lastSeq).toBe(4)
    expect(() => reduceEnvelope(state, { sessionId: 'other', seq: 4, event: { type: 'session.phase', phase: 'turn', at } })).toThrow()
  })

  it('surfaces warnings and truncation as notices, never info diagnostics', () => {
    const { ops } = run([
      { type: 'provider.diagnostic', level: 'info', code: 'provider_version', message: '2.1' },
      { type: 'provider.diagnostic', level: 'warning', code: 'illegal_transition', message: 'x' },
      { type: 'output.truncated', scope: { turnId: 't' }, droppedEvents: 2, droppedBytes: 10 },
    ])
    expect(ops.map((op) => op.kind === 'notice' && op.code)).toEqual(['illegal_transition', 'output_truncated'])
  })
})

describe('usage-limit reports (contract 5.14)', () => {
  it('projects provider.rate-limit with the session driver, and older Cores stay compatible', () => {
    const rateLimit = { status: 'rejected', rateLimitType: 'five_hour', resetsAt: '2026-11-18T14:00:00.000Z', utilization: 1, windows: {}, overage: null }
    const { ops } = run([
      { type: 'session.opened', driver: 'claude', model: 'm', resumed: false, providerSessionRef: null },
      { type: 'provider.rate-limit', rateLimit },
    ] as never)
    expect(ops.filter((op) => op.kind === 'rate-limit')).toEqual([{ kind: 'rate-limit', driver: 'claude', rateLimit, at }])
    expect(OPTIONAL_EVENT_TYPES).toContain('provider.rate-limit')
  })
})

describe('session contract check', () => {
  const block = { version: 1, protocolVersions: [1], capability: 'sessions', cliOperation: 'host', eventTypes: [...KNOWN_EVENT_TYPES] }

  it('accepts the contract Core publishes and tolerates newer event types', () => {
    expect(checkSessionContract(block)).toEqual({ compatible: true, protocolVersion: 1, unknownEventTypes: [], missingEventTypes: [], flowSessions: false, freshProvider: false, reasons: [] })
    expect(checkSessionContract({ ...block, protocolVersions: [1, 2], eventTypes: [...KNOWN_EVENT_TYPES, 'session.new'] })).toMatchObject({ compatible: true, protocolVersion: 1, unknownEventTypes: ['session.new'] })
  })

  it('knows turn.image without requiring it, so Cores released before it stay compatible', () => {
    expect(OPTIONAL_EVENT_TYPES).toContain('turn.image')
    expect(KNOWN_EVENT_TYPES).not.toContain('turn.image')
    expect(checkSessionContract(block)).toMatchObject({ compatible: true, missingEventTypes: [] })
    expect(checkSessionContract({ ...block, eventTypes: [...KNOWN_EVENT_TYPES, 'turn.image'] })).toMatchObject({ compatible: true, unknownEventTypes: [] })
  })

  it('projects a generated image of a turn by path', () => {
    const { ops } = run([
      { type: 'turn.started', turnId: 't1', origin: 'subagent', inputIds: [] },
      { type: 'turn.image', turnId: 't1', imageId: 'img-1', path: '/tmp/a.png', mimeType: 'image/png', prompt: 'Earth' },
      { type: 'turn.image', turnId: 't1', imageId: 'img-2', path: '/tmp/b.png', mimeType: 'image/png' },
    ])
    expect(ops.filter((op) => op.kind === 'turn.image')).toEqual([
      { kind: 'turn.image', turnId: 't1', imageId: 'img-1', path: '/tmp/a.png', mimeType: 'image/png', prompt: 'Earth' },
      { kind: 'turn.image', turnId: 't1', imageId: 'img-2', path: '/tmp/b.png', mimeType: 'image/png', prompt: null },
    ])
  })

  it('detects Intent sessions additively (contract 5.3: capabilities + interrupt delivery)', () => {
    const flow = { ...block, capabilities: ['sessions', 'delegation', 'flowSessions'], deliveries: ['queue', 'steer', 'interrupt'] }
    expect(checkSessionContract(flow)).toMatchObject({ compatible: true, flowSessions: true })
    expect(checkSessionContract({ ...flow, deliveries: ['queue', 'steer'] })).toMatchObject({ compatible: true, flowSessions: false })
    expect(checkSessionContract({ ...flow, capabilities: ['sessions'] }).flowSessions).toBe(false)
    expect(hostSupportsFlowSessions({ capabilities: { sessions: 1, flowSessions: 1 } })).toBe(true)
    expect(hostSupportsFlowSessions({ capabilities: { sessions: 1 } })).toBe(false)
    expect(hostSupportsFlowSessions(undefined)).toBe(false)
  })

  it('detects the fresh provider session additively (contract 5.24: sessionFreshProvider), gated strictly on the capability', () => {
    const fresh = { ...block, capabilities: ['sessions', 'delegation', 'flowSessions', 'sessionBackgroundLimits', 'sessionFreshProvider'], deliveries: ['queue', 'steer', 'interrupt'] }
    expect(checkSessionContract(fresh)).toMatchObject({ compatible: true, flowSessions: true, freshProvider: true })
    // A 5.23 Core: compatible, no fresh provider sessions.
    expect(checkSessionContract({ ...fresh, capabilities: ['sessions', 'delegation', 'flowSessions', 'sessionBackgroundLimits'] })).toMatchObject({ compatible: true, freshProvider: false })
    expect(hostSupportsFreshProvider({ capabilities: { sessions: 1, sessionFreshProvider: 1 } })).toBe(true)
    expect(hostSupportsFreshProvider({ capabilities: { sessions: 1, flowSessions: 1, sessionBackgroundLimits: 1 } })).toBe(false)
    expect(hostSupportsFreshProvider({ capabilities: { sessions: 1, sessionFreshProvider: 0 } })).toBe(false)
    expect(hostSupportsFreshProvider(null)).toBe(false)
    // Core 5.24 declares `notice.seed` (its seed reached an input): known, never required.
    expect(checkSessionContract({ ...fresh, eventTypes: [...KNOWN_EVENT_TYPES, 'notice.seed'] })).toMatchObject({ compatible: true, unknownEventTypes: [] })
    expect(KNOWN_EVENT_TYPES).not.toContain('notice.seed')
    expect(OPTIONAL_EVENT_TYPES).toContain('notice.seed')
  })

  it('projects a fresh provider session\'s seed delivery (notice.seed) for diagnostics', () => {
    const { ops } = run([{ type: 'notice.seed', inputId: 'in-1', chars: 3072 }])
    expect(ops).toEqual([{ kind: 'seed.delivered', inputId: 'in-1', chars: 3072, at: expect.any(String) }])
  })

  it('rejects missing blocks, protocol mismatches and dropped event types', () => {
    expect(checkSessionContract(undefined).compatible).toBe(false)
    expect(checkSessionContract({ ...block, protocolVersions: [2] })).toMatchObject({ compatible: false, protocolVersion: null })
    expect(checkSessionContract({ ...block, eventTypes: KNOWN_EVENT_TYPES.filter((type) => type !== 'turn.completed') })).toMatchObject({ compatible: false, missingEventTypes: ['turn.completed'] })
    expect(checkSessionContract({ ...block, cliOperation: 'serve' }).compatible).toBe(false)
  })
})

describe('host supervision policy', () => {
  it('starts on demand and becomes ready', () => {
    const demanded = onDemand(INITIAL_HOST_STATE)
    expect(demanded.decision).toEqual({ action: 'start' })
    expect(onDemand(demanded.state).decision).toEqual({ action: 'none' })
    expect(onReady(demanded.state).status).toBe('ready')
  })

  it('restarts with exponential backoff and degrades after repeated failures in the window', () => {
    let state = onReady(onDemand(INITIAL_HOST_STATE).state)
    const delays: number[] = []
    for (let index = 0; index < DEFAULT_SUPERVISION.maxFailures - 1; index++) {
      const failed = onFailure(state, 1_000 * index)
      expect(failed.decision.action).toBe('restart')
      if (failed.decision.action === 'restart') delays.push(failed.decision.delayMs)
      state = onReady(onRestartDue(failed.state).state)
    }
    expect(delays).toEqual([500, 1_000, 2_000, 4_000])
    const degraded = onFailure(state, 10_000)
    expect(degraded.decision.action).toBe('degrade')
    expect(acceptsSessions(degraded.state)).toBe(false)
    const retried = onRetry(degraded.state)
    expect(retried).toMatchObject({ decision: { action: 'start' }, state: { status: 'starting', failures: [] } })
  })

  it('forgets failures outside the window and caps the delay', () => {
    const state = { status: 'ready' as const, failures: [0, 1, 2, 3] }
    const later = onFailure(state, DEFAULT_SUPERVISION.failureWindowMs + 10)
    expect(later.decision).toEqual({ action: 'restart', delayMs: 500 })
    const capped = onFailure({ status: 'ready', failures: [] }, 0, { ...DEFAULT_SUPERVISION, baseDelayMs: 40_000 })
    expect(capped.decision).toEqual({ action: 'restart', delayMs: DEFAULT_SUPERVISION.maxDelayMs })
  })

  it('stops terminally and rejects illegal transitions', () => {
    const stopped = onStop(onReady(onDemand(INITIAL_HOST_STATE).state))
    expect(stopped.status).toBe('stopped')
    expect(onFailure(stopped, 0).decision).toEqual({ action: 'none' })
    expect(canTransition('stopped', 'starting')).toBe(false)
    expect(() => onReady(INITIAL_HOST_STATE)).toThrow(/absent → ready/)
  })
})

describe('Core sessions availability', () => {
  it('defaults to auto (capability-gated) and still honours an explicit off', async () => {
    const { parseCoreSessionsFlag } = await import('../domain/availability')
    expect([undefined, '', 'nonsense'].map((value) => parseCoreSessionsFlag(value))).toEqual(['auto', 'auto', 'auto'])
    expect(['off', '0', 'false', ' OFF '].map((value) => parseCoreSessionsFlag(value))).toEqual(['off', 'off', 'off', 'off'])
    expect([' AUTO ', 'on', '1', 'true'].map((value) => parseCoreSessionsFlag(value))).toEqual(['auto', 'on', 'on', 'on'])
  })

  it('enables sessions only when allowed, advertised and contract-compatible', async () => {
    const { resolveCoreSessionsAvailability } = await import('../domain/availability')
    expect(resolveCoreSessionsAvailability('off', { sessions: 1 }).enabled).toBe(false)
    expect(resolveCoreSessionsAvailability('auto', { engineV2: 1 })).toMatchObject({ enabled: false, reason: expect.stringContaining('does not advertise') })
    expect(resolveCoreSessionsAvailability('on', null).enabled).toBe(false)
    expect(resolveCoreSessionsAvailability('auto', { sessions: 1 }, false)).toMatchObject({ enabled: false, reason: expect.stringContaining('not compatible') })
    expect(resolveCoreSessionsAvailability('auto', { sessions: 1 })).toEqual({ enabled: true, flag: 'auto', reason: 'Core sessions available' })
  })

  it('offers Intent only with sessions, flowSessions and deriveChange', async () => {
    const { resolveCoreSessionsAvailability, resolveFlowAvailability } = await import('../domain/availability')
    const on = resolveCoreSessionsAvailability('auto', { sessions: 1 })
    expect(resolveFlowAvailability(on, { sessions: 1, flowSessions: 1, deriveChange: 1 })).toEqual({ available: true, reason: 'Intent is available', missing: [] })
    expect(resolveFlowAvailability(on, { sessions: 1, flowSessions: 1 })).toMatchObject({ available: false, missing: ['deriveChange'], reason: expect.stringContaining('deriveChange') })
    expect(resolveFlowAvailability(on, { sessions: 1 })).toMatchObject({ missing: ['flowSessions', 'deriveChange'] })
    const off = resolveCoreSessionsAvailability('off', { sessions: 1 })
    expect(resolveFlowAvailability(off, { flowSessions: 1, deriveChange: 1 })).toMatchObject({ available: false, missing: ['sessions'], reason: expect.stringContaining('Core agent sessions') })
    expect(resolveFlowAvailability(on, null).available).toBe(false)
  })
})

describe('sub-agent policy resolution', () => {
  it.each([
    [false, true, 'disabled'],
    [true, false, 'enabled'],
    [null, true, 'enabled'],
    [null, false, 'disabled'],
  ] as const)('project %s, global %s → %s', (projectAllows, globalAllows, expected) => {
    for (const surface of ['mission', 'explore', 'refinement'] as const) {
      expect(resolveSubagentPolicy({ surface, projectAllows, globalAllows })).toBe(expected)
    }
  })
})

describe('sub-agent runtime resolution (hybrid)', () => {
  const caps = (id: string, model: boolean, effort: boolean) => ({ id, displayName: id, capabilities: { resident: true, nativeInputQueue: true, subagents: 'supported' as const, subagentDisable: true, subagentModel: model, subagentEffort: effort, autonomousContinuation: true, steer: true, toolFiltering: true, usage: { costUsd: 'per-turn' as const, tokens: 'per-turn' as const } } })
  const drivers = [caps('claude', true, false), caps('codex', true, true)]
  const choice = (provider: string) => ({ provider, model: 'm', effort: 'low' })

  it('keeps native sub-agents when nothing was chosen', () => {
    expect(resolveSubagentRuntime({ choice: null, missionProvider: 'codex', drivers, delegation: true })).toEqual({ runtime: { mode: 'native' } })
  })

  it('stays native with the overrides the mission provider supports when providers match', () => {
    expect(resolveSubagentRuntime({ choice: choice('codex'), missionProvider: 'codex', drivers, delegation: true }).runtime).toEqual({ mode: 'native', model: 'm', effort: 'low' })
    expect(resolveSubagentRuntime({ choice: choice('claude'), missionProvider: 'claude', drivers, delegation: true }).runtime).toEqual({ mode: 'native', model: 'm' })
  })

  it('delegates to Core when the providers differ', () => {
    expect(resolveSubagentRuntime({ choice: choice('claude'), missionProvider: 'codex', drivers, delegation: true })).toEqual({ runtime: { mode: 'delegated', driver: 'claude', model: 'm', effort: 'low' } })
  })

  it('falls back to native and says why when the Core cannot honour the choice', () => {
    expect(resolveSubagentRuntime({ choice: choice('claude'), missionProvider: 'codex', drivers, delegation: false })).toEqual({ runtime: { mode: 'native' }, unavailable: 'delegation_unsupported' })
    expect(resolveSubagentRuntime({ choice: choice('gemini'), missionProvider: 'codex', drivers, delegation: true })).toEqual({ runtime: { mode: 'native' }, unavailable: 'driver_unavailable' })
  })
})

