import { afterEach, describe, expect, it, vi } from 'vitest'

import { SessionRequestError, type SessionEvent, type SessionEventEnvelope, type SessionHostClient, type TurnFailure } from '../../agent-sessions'
import type { LiveInputSink, LiveSessionHooks } from '../../../providers/live-session-types'
import type { AdapterEvent } from '../../../providers/types'
import { CORE_CONTEXT_USAGE_EVENT, createCoreSessionRunner, sessionPolicyFor, type TurnHandle } from './core-session-runner'

const at = '2026-10-07T10:00:00.000Z'
const tick = async () => { for (let index = 0; index < 6; index++) await new Promise((resolve) => setImmediate(resolve)) }
const usage = { inputTokens: 100, outputTokens: 20, cacheReadTokens: 5, cacheWriteTokens: null, totalTokens: null, costUsd: 0.012, costEstimated: false, model: 'haiku' }
type SessionEventBody<Event = SessionEvent> = Event extends SessionEvent ? Omit<Event, 'at'> : never

/** Minimal Core host: one session, scripted turn behaviour, real seq/journal semantics. */
class FakeCore implements SessionHostClient {
  closed = false
  exists = false
  requests: Array<{ method: string; params: Record<string, unknown> }> = []
  journal: SessionEventEnvelope[] = []
  /** What the provider does with an accepted input. */
  onInput: (inputId: string, delivery: string) => SessionEventBody[] = (inputId) => [
    { type: 'input.state', inputId, state: 'started' },
    { type: 'turn.started', turnId: 't1', origin: 'user', inputIds: [inputId] },
    { type: 'session.provider-ref', providerSessionRef: 'prov-1' },
    { type: 'turn.output', turnId: 't1', channel: 'text', delta: 'Hel' },
    { type: 'turn.tool', turnId: 't1', toolUseId: 'tool-1', name: 'Read', phase: 'started', input: { file: 'a' } },
    { type: 'turn.tool', turnId: 't1', toolUseId: 'tool-1', name: 'Read', phase: 'completed', output: 'ok' },
    { type: 'turn.output', turnId: 't1', channel: 'text', delta: 'lo' },
    { type: 'turn.completed', turnId: 't1', status: 'completed', text: 'Hello', usage },
  ]
  dropLive: number[] = []
  private events = new Set<(envelope: SessionEventEnvelope) => void>()
  private lags = new Set<(sessionId: string, deliveredSeq: number) => void>()
  private closes = new Set<(reason: string) => void>()

  async request<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    this.requests.push({ method, params })
    if (this.closed) throw new SessionRequestError('closed', { code: 'host_unavailable', retryable: true })
    switch (method) {
      case 'session.open':
        if (params.resume) {
          if (!this.exists) throw new SessionRequestError('Unknown session', { code: 'session_not_found', retryable: false })
          return { sessionId: 'conv-1', snapshot: { lastSeq: this.journal.length } } as T
        }
        this.exists = true
        this.push([{ type: 'session.opened', driver: String(params.driver), model: String(params.model), resumed: false, providerSessionRef: null }])
        return { sessionId: 'conv-1', snapshot: { lastSeq: this.journal.length } } as T
      case 'session.send': {
        const input = params.input as { inputId: string; delivery: string; text: string }
        this.push([{ type: 'input.accepted', inputId: input.inputId, delivery: input.delivery as 'queue', text: input.text }])
        setImmediate(() => this.push(this.onInput(input.inputId, input.delivery)))
        return { inputId: input.inputId, state: 'accepted' } as T
      }
      case 'session.events': {
        const rest = this.journal.filter((envelope) => envelope.seq > Number(params.afterSeq))
        return { events: rest, hasMore: false } as T
      }
      default:
        return {} as T
    }
  }

  push(bodies: SessionEventBody[]) {
    let dropped = false
    for (const body of bodies) {
      const envelope = { sessionId: 'conv-1', seq: this.journal.length + 1, event: { ...body, at } as SessionEvent }
      this.journal.push(envelope)
      if (this.dropLive.includes(envelope.seq)) { dropped = true; continue }
      for (const listener of this.events) listener(envelope)
    }
    // Like Core's host: discarded notifications are announced with session.lagged.
    if (dropped) for (const listener of this.lags) listener('conv-1', 0)
  }
  onEvent(listener: (envelope: SessionEventEnvelope) => void) { this.events.add(listener); return () => { this.events.delete(listener) } }
  onLagged(listener: (sessionId: string, deliveredSeq: number) => void) { this.lags.add(listener); return () => { this.lags.delete(listener) } }
  onClose(listener: (reason: string) => void) { if (this.closed) { listener('closed'); return () => {} } this.closes.add(listener); return () => { this.closes.delete(listener) } }
  async close() { this.closed = true; for (const listener of this.closes) listener('closed') }
}

/** Core defers updates while a background agent holds the existing prompt. */
class BusyCore extends FakeCore {
  override async request<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    if (method === 'session.open' && params.resume) {
      const resumed = await super.request<{ snapshot: { lastSeq: number } }>(method, params)
      return { ...resumed, snapshot: { ...resumed.snapshot, phase: 'background', systemPrompt: '' } } as T
    }
    if (method === 'session.update') {
      this.requests.push({ method, params })
      this.push([{ type: 'session.updated', changes: { systemPrompt: params.systemPrompt }, outcome: 'deferred' }])
      return { outcome: 'deferred' } as T
    }
    return super.request<T>(method, params)
  }
}

function hooks(overrides: Partial<LiveSessionHooks> = {}) {
  const events: AdapterEvent[] = []
  let sink: LiveInputSink | undefined
  let accepted = 0
  const value = {
    adapter: { id: 'claude' } as LiveSessionHooks['adapter'],
    cwd: '/tmp/agent',
    buildOpts: { prompt: 'say hello', model: 'haiku', systemPrompt: 'OPERATOR', sessionId: undefined, reasoning_effort: 'low' },
    onEvent: (event: AdapterEvent) => events.push(event),
    onInputReady: (ready: LiveInputSink) => { sink = ready },
    onInitialInputAccepted: () => { accepted += 1 },
    ...overrides,
  } as LiveSessionHooks
  return { value, events, sink: () => sink, accepted: () => accepted }
}

const context = (client: FakeCore, extra: Partial<Parameters<typeof createCoreSessionRunner>[0]> = {}) => ({
  sessionId: 'conv-1',
  client,
  driver: 'claude',
  policy: { subagents: 'enabled' as const, permissions: 'bypass' as const },
  mcpServers: [{ name: 'specrails', command: 'node', args: ['bridge.js'], env: { SPECRAILS_AGENT_CAPABILITY_FILE: '/x' } }],
  ...extra,
})

describe('a provider session that never had a turn', () => {
  const never = { providerSessionRef: 'thread-1', turnCount: 0, process: { generation: 1, alive: false } }
  /** What the session is told before the message, when it is taken up again as `snapshot` says it is. */
  const told = async (snapshot: Record<string, unknown>, extra: Partial<Parameters<typeof createCoreSessionRunner>[0]> = {}) => {
    const core = new class extends FakeCore {
      override async request<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
        const answer = await super.request<{ snapshot?: object }>(method, params)
        return (method === 'session.open' ? { ...answer, snapshot: { ...answer.snapshot, ...snapshot } } : answer) as T
      }
    }()
    core.exists = true
    const result = await createCoreSessionRunner(context(core, { driver: 'codex', freshProvider: true, ...extra }))(hooks().value)
    expect(result).toMatchObject({ code: 0 })
    expect(core.requests.filter(({ method }) => /^session\.(?:update|send)$/.test(method)).map(({ method }) => method)).toEqual(['session.update', 'session.send'])
    return core.requests.find(({ method }) => method === 'session.update')!.params.providerSession
  }

  it('is not gone on in once its program has ended: Codex does not have that thread any more', async () => {
    expect(await told(never)).toBe('fresh')
  })

  it.each([
    ['it had one', { ...never, turnCount: 3 }, {}],
    ['its program still runs', { ...never, process: { generation: 1, alive: true } }, {}],
    ['there is none yet', { ...never, providerSessionRef: null }, {}],
    ['the mission had it from before', never, { legacyProviderSessionRef: 'thread-1' }],
    ['Core cannot give a new one', never, { freshProvider: false }],
  ])('is kept when %s', async (_when, snapshot, extra) => {
    expect(await told(snapshot, extra)).toBeUndefined()
  })
})

describe('sessionPolicyFor (prompt caching)', () => {
  it('lists the MCP servers in one order, Specrails first, whatever order their sources gave', () => {
    const servers = [{ name: 'linear', command: 'npx' }, { name: 'specrails', command: 'node' }, { name: 'Figma', url: 'https://figma.example/mcp' }, { name: 'github', command: 'npx' }]
    const policy = (list: typeof servers) => JSON.stringify(sessionPolicyFor({ policy: { subagents: 'disabled', mcp: { inheritUserScope: true } }, mcpServers: list }))
    expect(policy([...servers].reverse())).toBe(policy(servers))
    expect(JSON.parse(policy(servers)).mcp.servers.map((server: { name: string }) => server.name)).toEqual(['specrails', 'Figma', 'github', 'linear'])
    // The context keeps its own list untouched.
    expect(servers[0]!.name).toBe('linear')
  })
})

describe('CoreSessionTurnRunner', () => {
  it('opens the conversation session, maps the user turn to adapter events and reports Core usage', async () => {
    const core = new FakeCore()
    const handles: Array<TurnHandle | null> = []
    const h = hooks()
    const result = await createCoreSessionRunner(context(core, { legacyProviderSessionRef: 'legacy-claude-id', metadata: { conversationId: 'conv-1' }, onHandle: (handle) => handles.push(handle) }))(h.value)

    const open = core.requests.find((request) => request.method === 'session.open' && !request.params.resume)!
    expect(open.params).toMatchObject({ sessionId: 'conv-1', driver: 'claude', cwd: '/tmp/agent', model: 'haiku', effort: 'low', systemPrompt: 'OPERATOR', providerSessionRef: 'legacy-claude-id', metadata: { conversationId: 'conv-1' } })
    expect((open.params.policy as { mcp: { servers: unknown[]; inheritUserScope: boolean } }).mcp).toEqual({ servers: context(core).mcpServers, inheritUserScope: false })
    expect(core.requests.find((request) => request.method === 'session.send')!.params).toMatchObject({ input: { text: 'say hello', delivery: 'queue' } })
    expect(h.events.map((event) => event.kind)).toEqual(['session-started', 'text-delta', 'tool-use', 'tool-result', 'text-delta'])
    expect(h.events.filter((event) => event.kind === 'text-delta').map((event) => event.kind === 'text-delta' && event.text).join('')).toBe('Hello')
    expect(h.accepted()).toBe(1)
    expect(result).toMatchObject({ code: 0, spawnFailed: false, child: null, sessionId: 'prov-1', usage: { tokens_in: 100, tokens_out: 20, tokens_cache_read: 5, total_cost_usd: 0.012, model: 'haiku' } })
    // Core did not measure the context of this turn.
    expect(result.usage).not.toHaveProperty('prompt_range')
    expect(handles.map((handle) => handle === null ? 'cleared' : 'set')).toEqual(['set', 'cleared'])
  })

  it("gives the session its checkout's ports when the host takes them, and nothing else of the turn's environment", async () => {
    const env = { PORT: '4310', SPECRAILS_RUN_PORT: '4310', SPECRAILS_RUN_PORT_RANGE_START: '4310', SPECRAILS_RUN_PORT_RANGE_END: '4319', HOME: '/Users/someone', ANTHROPIC_API_KEY: 'never-forwarded', SPECRAILS_BROWSE: 'line\nbreak' }
    const taken = new FakeCore()
    await createCoreSessionRunner(context(taken, { sessionEnv: true }))(hooks({ env } as Partial<LiveSessionHooks>).value)
    const open = taken.requests.find((request) => request.method === 'session.open' && !request.params.resume)!
    expect(open.params.env).toEqual({ PORT: '4310', SPECRAILS_RUN_PORT: '4310', SPECRAILS_RUN_PORT_RANGE_START: '4310', SPECRAILS_RUN_PORT_RANGE_END: '4319' })
    // An older Core refuses an unknown field: it gets none.
    const older = new FakeCore()
    await createCoreSessionRunner(context(older))(hooks({ env } as Partial<LiveSessionHooks>).value)
    expect(older.requests.find((request) => request.method === 'session.open' && !request.params.resume)!.params).not.toHaveProperty('env')
  })

  it("passes Core's context measurement on to the mission", async () => {
    const core = new FakeCore()
    core.onInput = (inputId) => [
      { type: 'input.state', inputId, state: 'started' },
      { type: 'turn.started', turnId: 't1', origin: 'user', inputIds: [inputId] },
      { type: 'turn.completed', turnId: 't1', status: 'completed', text: 'Hi', usage, context: { usedTokens: 42_000, windowTokens: 200_000, model: 'claude-sonnet' } },
    ]
    const h = hooks()
    const result = await createCoreSessionRunner(context(core))(h.value)
    expect(result.code).toBe(0)
    expect(h.events).toContainEqual({ kind: 'other', type: CORE_CONTEXT_USAGE_EVENT, raw: { usedTokens: 42_000, windowTokens: 200_000, model: 'claude-sonnet' } })
  })

  it('maps an image generated in the user turn to an adapter image event', async () => {
    const core = new FakeCore()
    core.onInput = (inputId) => [
      { type: 'input.state', inputId, state: 'started' },
      { type: 'turn.started', turnId: 't1', origin: 'user', inputIds: [inputId] },
      { type: 'turn.image', turnId: 't1', imageId: 'img-1', path: '/g/earth.png', mimeType: 'image/png', prompt: 'Earth' },
      { type: 'turn.completed', turnId: 't1', status: 'completed', text: 'Here it is', usage },
    ]
    const h = hooks()
    await createCoreSessionRunner(context(core))(h.value)
    expect(h.events.filter((event) => event.kind === 'image')).toEqual([{ kind: 'image', imageId: 'img-1', path: '/g/earth.png', mimeType: 'image/png' }])
  })

  it('[spec:project-agent-instructions/mission-turns-apply-the-instructions] waits for a deferred prompt update before submitting the next turn', async () => {
    const core = new BusyCore()
    core.exists = true
    const pending = createCoreSessionRunner(context(core))(hooks().value)
    await tick()
    expect(core.requests.map(({ method }) => method)).toContain('session.update')
    expect(core.requests.map(({ method }) => method)).not.toContain('session.send')
    core.push([{ type: 'session.updated', changes: { systemPrompt: 'OPERATOR' }, outcome: 'applied' }])
    expect((await pending).code).toBe(0)
    expect(core.requests.map(({ method }) => method)).toContain('session.send')
  })

  it('[spec:project-agent-instructions/mission-turns-apply-the-instructions] can stop waiting for a deferred prompt without sending the turn', async () => {
    const core = new BusyCore()
    core.exists = true
    const handles: Array<TurnHandle | null> = []
    const pending = createCoreSessionRunner(context(core, { onHandle: (handle) => handles.push(handle) }))(hooks().value)
    await tick()
    await handles[0]!.interrupt()
    expect((await pending).code).toBeNull()
    expect(handles.at(-1)).toBeNull()
    expect(core.requests.map(({ method }) => method)).not.toContain('session.send')
  })

  it('never parks the input behind a deferred prompt: after the grace it is sent anyway, with a logged warning', async () => {
    const core = new BusyCore()
    core.exists = true
    const warnings: string[] = []
    const h = hooks()
    const result = await createCoreSessionRunner(context(core, { promptGraceMs: 10, log: (line) => warnings.push(line) }))(h.value)
    // Core never applies the prompt (a sub-agent keeps running), yet the turn ran.
    expect(result.code).toBe(0)
    expect(core.requests.map(({ method }) => method)).toContain('session.send')
    expect(warnings.join('\n')).toMatch(/deferred the system prompt[\s\S]*sending the input anyway/)
    expect(h.accepted()).toBe(1)
  })

  it.each(['superseded', 'dropped'] as const)('a deferred prompt that Core settles as %s (contract 5.23) releases the wait at once', async (outcome) => {
    const core = new BusyCore()
    core.exists = true
    const pending = createCoreSessionRunner(context(core, { promptGraceMs: 60_000 }))(hooks().value)
    await tick()
    expect(core.requests.map(({ method }) => method)).not.toContain('session.send')
    // An unrelated applied update does not release it; the pending change's terminal outcome does.
    core.push([{ type: 'session.updated', changes: { model: 'haiku' }, outcome: 'applied' }])
    await tick()
    expect(core.requests.map(({ method }) => method)).not.toContain('session.send')
    core.push([{ type: 'session.updated', changes: { systemPrompt: 'OPERATOR' }, outcome, reason: outcome === 'dropped' ? 'session_closed' : 'unchanged' }])
    expect((await pending).code).toBe(0)
    expect(core.requests.map(({ method }) => method)).toContain('session.send')
  })

  it('offers mid-turn input before any wait and delivers it inside the turn once it starts', async () => {
    const core = new BusyCore()
    core.exists = true
    core.onInput = (inputId, delivery) => delivery === 'steer' ? [] : [
      { type: 'input.state', inputId, state: 'started' },
      { type: 'turn.started', turnId: 't1', origin: 'user', inputIds: [inputId] },
    ]
    const h = hooks()
    const running = createCoreSessionRunner(context(core, { promptGraceMs: 30 }))(h.value)
    await tick()
    // Parked behind the deferred prompt: the sink exists already and is not ready yet.
    const sink = h.sink()!
    expect(sink).toBeDefined()
    expect(core.requests.map(({ method }) => method)).not.toContain('session.send')
    let ready: boolean | null = null
    void sink.ready!().then((value) => { ready = value })
    await tick()
    expect(ready).toBeNull()
    await vi.waitFor(() => expect(ready).toBe(true))
    expect(await sink.send({ id: 'q-1', text: 'and also this' })).toBe(true)
    const sends = core.requests.filter((request) => request.method === 'session.send').map((request) => request.params.input as { delivery: string })
    expect(sends.map((input) => input.delivery)).toEqual(['queue', 'steer'])
    core.push([{ type: 'turn.completed', turnId: 't1', status: 'completed', text: 'done', usage }])
    expect((await running).code).toBe(0)
    expect(await sink.ready!()).toBe(false)
  })

  it('marks the input received as soon as Core journals it, before the turn starts', async () => {
    const core = new FakeCore()
    let release!: () => void
    const held = new Promise<void>((resolve) => { release = resolve })
    core.onInput = () => []
    const h = hooks()
    const running = createCoreSessionRunner(context(core))(h.value)
    await vi.waitFor(() => expect(h.accepted()).toBe(1))
    release()
    await held
    const inputId = (core.requests.find((request) => request.method === 'session.send')!.params.input as { inputId: string }).inputId
    core.push([{ type: 'input.state', inputId, state: 'started' }, { type: 'turn.started', turnId: 't9', origin: 'user', inputIds: [inputId] }, { type: 'turn.completed', turnId: 't9', status: 'completed', text: 'ok', usage }])
    expect((await running).code).toBe(0)
  })

  it('steers by default and interrupts only an input the person marked interrupt', async () => {
    const core = new FakeCore()
    core.onInput = (inputId, delivery) => delivery === 'queue'
      ? [{ type: 'input.state', inputId, state: 'started' }, { type: 'turn.started', turnId: 't1', origin: 'user', inputIds: [inputId] }]
      : []
    const h = hooks()
    const running = createCoreSessionRunner(context(core))(h.value)
    await tick()
    await h.sink()!.send({ id: 's-1', text: 'by the way' })
    await h.sink()!.send({ id: 'i-1', text: 'stop and do this', interrupt: true })
    const deliveries = core.requests.filter((request) => request.method === 'session.send').map((request) => (request.params.input as { inputId: string; delivery: string }))
    expect(deliveries.slice(1)).toEqual([expect.objectContaining({ inputId: 's-1', delivery: 'steer' }), expect.objectContaining({ inputId: 'i-1', delivery: 'interrupt' })])
    core.push([
      { type: 'turn.completed', turnId: 't1', status: 'interrupted', text: '', usage },
      { type: 'turn.started', turnId: 't2', origin: 'user', inputIds: ['i-1'] },
      { type: 'turn.completed', turnId: 't2', status: 'completed', text: 'redone', usage },
    ])
    expect(await running).toMatchObject({ code: 0, coreTurnId: 't2' })
  })

  describe('supervisor probe and heal', () => {
    it('reports the stage and releases an input parked behind a deferred prompt', async () => {
      const core = new BusyCore()
      core.exists = true
      let handle: TurnHandle | null = null
      const running = createCoreSessionRunner(context(core, { promptGraceMs: 60_000, log: () => {}, onHandle: (value) => { if (value) handle = value } }))(hooks().value)
      await tick()
      expect(handle!.probe!()).toMatchObject({ stage: 'awaiting-prompt', coreSessionId: 'conv-1', turnId: null })
      expect(await handle!.heal!()).toBe('released')
      expect((await running).code).toBe(0)
      expect(core.requests.map(({ method }) => method)).toContain('session.send')
    })

    it('settles a turn Core already finished when its events were lost', async () => {
      const core = new FakeCore()
      core.onInput = () => []
      let handle: TurnHandle | null = null
      const running = createCoreSessionRunner(context(core, { onHandle: (value) => { if (value) handle = value } }))(hooks().value)
      await tick()
      expect(handle!.probe!().stage).toBe('accepted')
      const inputId = handle!.probe!().inputId
      const original = core.request.bind(core)
      core.request = async (method, params) => method === 'session.snapshot'
        ? { status: 'open', phase: 'idle', openTurn: null, inputs: { [inputId]: { state: 'completed' } } } as never
        : original(method, params)
      expect(await handle!.heal!()).toBe('settled')
      expect((await running).code).toBe(0)
    })

    it('leaves a turn alone while Core runs it or a turn ahead of it, and releases a stranded input', async () => {
      const core = new FakeCore()
      core.onInput = () => []
      let handle: TurnHandle | null = null
      const running = createCoreSessionRunner(context(core, { onHandle: (value) => { if (value) handle = value } }))(hooks().value)
      await tick()
      const inputId = handle!.probe!().inputId
      let snapshot: Record<string, unknown> = { status: 'open', phase: 'turn', openTurn: { turnId: 'cli', inputIds: [] }, inputs: { [inputId]: { state: 'queued' } } }
      const original = core.request.bind(core)
      core.request = async (method, params) => method === 'session.snapshot' ? snapshot as never : original(method, params)
      expect(await handle!.heal!()).toBe('running')
      snapshot = { status: 'open', phase: 'background', openTurn: null, inputs: { [inputId]: { state: 'queued' } } }
      expect(await handle!.heal!()).toBe('stranded')
      expect(await running).toMatchObject({ code: 1, errorCode: 'input_stranded' })
    })
  })

  it('[spec:project-agent-instructions/mission-turns-apply-the-instructions] waits for a deferred clear over a pending prompt', async () => {
    const core = new BusyCore()
    core.exists = true
    await core.request('session.update', { sessionId: 'conv-1', systemPrompt: 'Pending instructions' })
    const h = hooks()
    h.value.buildOpts = { ...h.value.buildOpts!, systemPrompt: '' }
    const pending = createCoreSessionRunner(context(core))(h.value)
    const sent = () => core.requests.some(({ method }) => method === 'session.send')
    await tick()
    expect(core.requests.filter(({ method }) => method === 'session.update').at(-1)?.params).toMatchObject({ systemPrompt: '' })
    expect(sent()).toBe(false)

    core.push([{ type: 'session.updated', changes: { systemPrompt: 'Pending instructions' }, outcome: 'applied' }])
    await tick()
    expect(sent()).toBe(false)
    core.push([{ type: 'session.phase', phase: 'idle' }])
    await tick()
    expect(sent()).toBe(false)

    core.push([{ type: 'session.updated', changes: { systemPrompt: '' }, outcome: 'applied' }])
    expect((await pending).code).toBe(0)
    expect(sent()).toBe(true)
  })

  it('resumes an existing session and realigns its configuration without a legacy reference', async () => {
    const core = new FakeCore()
    core.exists = true
    await createCoreSessionRunner(context(core, { legacyProviderSessionRef: 'ignored' }))(hooks().value)
    expect(core.requests.slice(0, 2).map((request) => request.method)).toEqual(['session.open', 'session.update'])
    expect(core.requests[0]!.params).toEqual({ resume: { sessionId: 'conv-1' } })
    expect(core.requests[1]!.params).toMatchObject({ sessionId: 'conv-1', model: 'haiku', effort: 'low' })
  })

  it('recovers missed live events from the journal and still completes with the authoritative text', async () => {
    const core = new FakeCore()
    core.dropLive = [5, 6, 7, 8, 9, 10]
    const h = hooks()
    const result = await createCoreSessionRunner(context(core))(h.value)
    expect(result.code).toBe(0)
    expect(h.events.filter((event) => event.kind === 'text-delta').map((event) => event.kind === 'text-delta' && event.text).join('')).toBe('Hello')
  })

  it('ignores continuation turns of the same session and other sessions', async () => {
    const core = new FakeCore()
    core.onInput = (inputId) => [
      { type: 'turn.started', turnId: 'bg', origin: 'subagent', inputIds: [] },
      { type: 'turn.output', turnId: 'bg', channel: 'text', delta: 'background' },
      { type: 'turn.completed', turnId: 'bg', status: 'completed', text: 'background', usage },
      { type: 'input.state', inputId, state: 'started' },
      { type: 'turn.started', turnId: 'mine', origin: 'user', inputIds: [inputId] },
      { type: 'turn.completed', turnId: 'mine', status: 'completed', text: 'mine', usage },
    ]
    const h = hooks()
    const result = await createCoreSessionRunner(context(core))(h.value)
    expect(result.code).toBe(0)
    expect(h.events).toEqual([{ kind: 'text-delta', text: 'mine' }])
  })

  it('steers into the open turn and refuses once it closed', async () => {
    const core = new FakeCore()
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    core.onInput = (inputId, delivery) => delivery === 'steer' ? [] : [
      { type: 'input.state', inputId, state: 'started' },
      { type: 'turn.started', turnId: 't1', origin: 'user', inputIds: [inputId] },
    ]
    const h = hooks()
    const running = createCoreSessionRunner(context(core))(h.value)
    await tick()
    let accepted = false
    expect(await h.sink()!.send({ id: 'q-1', text: 'also this' }, () => { accepted = true })).toBe(true)
    expect(accepted).toBe(true)
    expect(core.requests.find((request) => (request.params.input as { delivery?: string } | undefined)?.delivery === 'steer')!.params).toMatchObject({ input: { inputId: 'q-1', text: 'also this' } })
    core.push([{ type: 'turn.completed', turnId: 't1', status: 'completed', text: 'done', usage }])
    release()
    await gate
    await running
    expect(await h.sink()!.send({ id: 'q-2', text: 'late' })).toBe(false)
  })

  it('stops through the turn handle and reports a stopped turn as killed (code null)', async () => {
    const core = new FakeCore()
    core.onInput = (inputId) => [
      { type: 'input.state', inputId, state: 'started' },
      { type: 'turn.started', turnId: 't1', origin: 'user', inputIds: [inputId] },
    ]
    let handle: TurnHandle | null = null
    const running = createCoreSessionRunner(context(core, { onHandle: (value) => { if (value) handle = value } }))(hooks().value)
    await tick()
    await handle!.interrupt()
    expect(core.requests.some((request) => request.method === 'session.interrupt')).toBe(true)
    core.push([{ type: 'turn.completed', turnId: 't1', status: 'stopped', text: 'partial', usage }])
    expect((await running).code).toBeNull()
  })

  it('fails the turn when the host stops or the input is rejected', async () => {
    const crashing = new FakeCore()
    crashing.onInput = (inputId) => [{ type: 'input.state', inputId, state: 'started' }, { type: 'turn.started', turnId: 't1', origin: 'user', inputIds: [inputId] }]
    const running = createCoreSessionRunner(context(crashing))(hooks().value)
    await tick()
    await crashing.close()
    expect(await running).toMatchObject({ code: 1, events: [expect.objectContaining({ kind: 'error', message: expect.stringContaining('session host stopped') })] })

    const rejecting = new FakeCore()
    rejecting.onInput = (inputId) => [{ type: 'input.state', inputId, state: 'interrupted', reason: 'delivery_failed' }]
    const rejected = await createCoreSessionRunner(context(rejecting))(hooks().value)
    expect(rejected).toMatchObject({ code: 1, failure: { kind: 'not_started' } })
    expect(rejected.events.at(-1)).toMatchObject({ kind: 'error', message: expect.stringContaining('delivery_failed') })

    const refused = new FakeCore()
    refused.request = async () => { throw new SessionRequestError('Driver "claude" cannot disable sub-agents', { code: 'policy_unenforceable', retryable: false }) }
    expect(await createCoreSessionRunner(context(refused))(hooks().value)).toMatchObject({ code: 1, events: [expect.objectContaining({ message: expect.stringContaining('cannot disable') })] })
  })

  describe('says why a turn failed', () => {
    const run = (core: FakeCore) => createCoreSessionRunner(context(core))(hooks().value)
    const lost = (event: { reason: string; failure?: TurnFailure }) => {
      const core = new FakeCore()
      core.onInput = (inputId) => [{ type: 'input.state', inputId, state: 'interrupted', ...event }]
      return run(core)
    }

    it('as Core types it: the turn that failed, and the message that no turn took', async () => {
      const failure: TurnFailure = { kind: 'signed_out', said: 'Not logged in · Please run /login' }
      const core = new FakeCore()
      core.onInput = (inputId) => [{ type: 'turn.started', turnId: 't1', origin: 'user', inputIds: [inputId] }, { type: 'turn.completed', turnId: 't1', status: 'failed', text: '', error: 'Provider process exited (code 1)', failure, usage }]
      expect(await run(core)).toMatchObject({ code: 1, failure })
      expect(await lost({ reason: 'crashed', failure })).toMatchObject({ code: 1, failure })
      // Core of before contract 6.1: its program did not get to begin a turn, and no more is known.
      expect(await lost({ reason: 'crashed' })).toMatchObject({ code: 1, failure: { kind: 'not_started' } })
      expect(await lost({ reason: 'queue_full' })).not.toHaveProperty('failure')
    })

    it.each([[undefined], [{ kind: 'not_installed' } as TurnFailure]])('of a program that could not be given the message, what answers the send says it: %j', async (failure) => {
      const core = new FakeCore()
      const request = core.request.bind(core)
      core.request = async <T>(method: string, params: Record<string, unknown> = {}): Promise<T> => {
        if (method !== 'session.send') return request<T>(method, params)
        const { inputId } = params.input as { inputId: string }
        core.push([{ type: 'input.accepted', inputId, delivery: 'queue', text: '' }, { type: 'input.state', inputId, state: 'interrupted', reason: 'delivery_failed' }])
        await tick()
        throw new SessionRequestError('Could not start codex: spawn codex ENOENT', { code: 'driver_unavailable', retryable: true, detail: failure ? { failure } : undefined })
      }
      const result = await run(core)
      expect(result).toMatchObject({ code: 1, errorCode: 'driver_unavailable', events: [{ kind: 'error', message: 'Could not start codex: spawn codex ENOENT' }] })
      expect(result.failure).toEqual(failure ?? { kind: 'not_started' })
    })

    it('and settles all the same when the send is answered as if it had got there', async () => {
      const core = new FakeCore()
      const request = core.request.bind(core)
      core.onInput = () => []
      core.request = async <T>(method: string, params: Record<string, unknown> = {}): Promise<T> => {
        const answer = await request<T>(method, params)
        if (method === 'session.send') core.push([{ type: 'input.state', inputId: (params.input as { inputId: string }).inputId, state: 'interrupted', reason: 'delivery_failed' }])
        return answer
      }
      expect(await run(core)).toMatchObject({ code: 1, failure: { kind: 'not_started' }, events: [{ kind: 'error', message: 'The agent did not start this turn (delivery_failed).' }] })
    })

    it('and never as something that the agent said, also when Core gives it so', async () => {
      const error = 'API Error: 529 Overloaded.'
      const core = new FakeCore()
      core.onInput = (inputId) => [{ type: 'turn.started', turnId: 't1', origin: 'user', inputIds: [inputId] }, { type: 'turn.completed', turnId: 't1', status: 'failed', text: error, error, usage }]
      expect((await run(core)).events).toEqual([expect.objectContaining({ kind: 'error', message: error })])
    })
  })

  it('Intent: an interrupt cuts the turn and follows the correction, whose usage it reports', async () => {
    const core = new FakeCore()
    core.onInput = (inputId, delivery) => delivery === 'interrupt'
      ? [
          { type: 'turn.completed', turnId: 't1', status: 'interrupted', text: 'Start', usage },
          { type: 'input.state', inputId, state: 'started' },
          { type: 'turn.started', turnId: 't2', origin: 'user', inputIds: [inputId] },
          { type: 'turn.output', turnId: 't2', channel: 'text', delta: 'Corrected' },
          { type: 'turn.completed', turnId: 't2', status: 'completed', text: 'Corrected', usage: { ...usage, costUsd: 0.02, inputTokens: 50 } },
        ]
      : [
          { type: 'input.state', inputId, state: 'started' },
          { type: 'turn.started', turnId: 't1', origin: 'user', inputIds: [inputId] },
          { type: 'turn.output', turnId: 't1', channel: 'text', delta: 'Start' },
        ]
    const h = hooks()
    const running = createCoreSessionRunner(context(core, { sessionId: 'conv-1', inputDelivery: 'interrupt' }))(h.value)
    await tick()
    let accepted = false
    expect(await h.sink()!.send({ id: 'fix-1', text: 'use blue instead' }, () => { accepted = true })).toBe(true)
    expect(accepted).toBe(true)
    // Desktop never stops the turn first: the delivery itself cuts it.
    expect(core.requests.some((request) => request.method === 'session.interrupt')).toBe(false)
    expect(core.requests.find((request) => request.method === 'session.send' && (request.params.input as { inputId: string }).inputId === 'fix-1')!.params)
      .toMatchObject({ input: { inputId: 'fix-1', text: 'use blue instead', delivery: 'interrupt' } })
    const result = await running
    expect(result).toMatchObject({ code: 0, coreTurnId: 't2', closedTurnId: 't2', usage: { tokens_in: 50, total_cost_usd: 0.02 } })
    expect(h.events.filter((event) => event.kind === 'text-delta').map((event) => (event as { text: string }).text)).toEqual(['Start', 'Corrected'])
  })

  it('says how long the prompts of the turn that it reports were, from the context that the one before left to its own', async () => {
    const core = new FakeCore()
    const measured = (usedTokens: number) => ({ usedTokens, windowTokens: 475_000, model: 'gpt' })
    core.onInput = (inputId, delivery) => delivery === 'interrupt'
      ? [
          { type: 'turn.completed', turnId: 't1', status: 'interrupted', text: '', usage, context: measured(70_000) },
          { type: 'turn.started', turnId: 't2', origin: 'user', inputIds: [inputId] },
          { type: 'turn.completed', turnId: 't2', status: 'completed', text: 'Corrected', usage, context: measured(90_000) },
        ]
      : [{ type: 'input.state', inputId, state: 'started' }, { type: 'turn.started', turnId: 't1', origin: 'user', inputIds: [inputId] }]
    const h = hooks()
    const running = createCoreSessionRunner(context(core, { contextTokens: 40_000, inputDelivery: 'interrupt' }))(h.value)
    await tick()
    await h.sink()!.send({ id: 'fix-3', text: 'and this' })
    expect((await running).usage).toMatchObject({ tokens_in: 100, prompt_range: { first: 70_000, largest: 90_000 } })
  })

  it('Intent: a turn that finishes before the stop still hands over to the correction', async () => {
    const core = new FakeCore()
    core.onInput = (inputId, delivery) => delivery === 'interrupt'
      ? [
          { type: 'turn.completed', turnId: 't1', status: 'completed', text: 'Done early', usage },
          { type: 'turn.started', turnId: 't2', origin: 'user', inputIds: [inputId] },
          { type: 'turn.completed', turnId: 't2', status: 'completed', text: 'Then fixed', usage },
        ]
      : [{ type: 'input.state', inputId, state: 'started' }, { type: 'turn.started', turnId: 't1', origin: 'user', inputIds: [inputId] }]
    const h = hooks()
    const running = createCoreSessionRunner(context(core, { inputDelivery: 'interrupt' }))(h.value)
    await tick()
    await h.sink()!.send({ id: 'fix-2', text: 'and this' })
    expect(await running).toMatchObject({ code: 0, coreTurnId: 't2', usage: { tokens_in: 100 } })
    expect(h.events.filter((event) => event.kind === 'text-delta').map((event) => (event as { text: string }).text)).toEqual(['Done early', 'Then fixed'])
  })

  it('Intent: when the correction is not taken, what the cut turn said is still of that turn', async () => {
    const core = new FakeCore()
    core.onInput = (inputId, delivery) => delivery === 'interrupt'
      ? [{ type: 'turn.completed', turnId: 't1', status: 'interrupted', text: 'Start', usage }, { type: 'input.state', inputId, state: 'rejected', reason: 'delivery_failed' }]
      : [{ type: 'input.state', inputId, state: 'started' }, { type: 'turn.started', turnId: 't1', origin: 'user', inputIds: [inputId] }, { type: 'turn.output', turnId: 't1', channel: 'text', delta: 'Start' }]
    const h = hooks()
    const running = createCoreSessionRunner(context(core, { inputDelivery: 'interrupt' }))(h.value)
    await tick()
    await h.sink()!.send({ id: 'fix', text: 'redo' })
    expect(await running).toMatchObject({ code: 1, coreTurnId: 't1', closedTurnId: 't1' })
  })

  it('Intent: a rejected correction ends the turn with an explicit error and a failed send is never pending', async () => {
    const core = new FakeCore()
    core.onInput = (inputId, delivery) => delivery === 'interrupt'
      ? [
          { type: 'turn.completed', turnId: 't1', status: 'interrupted', text: '', usage },
          { type: 'input.state', inputId, state: 'rejected', reason: 'provider_refused' },
        ]
      : [{ type: 'input.state', inputId, state: 'started' }, { type: 'turn.started', turnId: 't1', origin: 'user', inputIds: [inputId] }]
    const h = hooks()
    const running = createCoreSessionRunner(context(core, { inputDelivery: 'interrupt' }))(h.value)
    await tick()
    await h.sink()!.send({ id: 'fix-3', text: 'nope' })
    const result = await running
    expect(result.code).toBe(1)
    expect(result.events.at(-1)).toMatchObject({ kind: 'error', message: expect.stringContaining('provider_refused') })

    const failing = new FakeCore()
    failing.onInput = (inputId) => [{ type: 'input.state', inputId, state: 'started' }, { type: 'turn.started', turnId: 't1', origin: 'user', inputIds: [inputId] }]
    const h2 = hooks()
    const run2 = createCoreSessionRunner(context(failing, { inputDelivery: 'interrupt' }))(h2.value)
    await tick()
    const original = failing.request.bind(failing)
    failing.request = async (method, params) => { if (method === 'session.send') throw new Error('host busy'); return original(method, params) }
    await expect(h2.sink()!.send({ id: 'fix-4', text: 'x' })).rejects.toThrow('host busy')
    failing.request = original
    failing.push([{ type: 'turn.completed', turnId: 't1', status: 'completed', text: 'ok', usage }])
    expect((await run2).code).toBe(0)
  })

  it('a late completion inside the grace period still wins over the forced stop', async () => {
    const core = new FakeCore()
    core.onInput = (inputId) => [
      { type: 'input.state', inputId, state: 'started' },
      { type: 'turn.started', turnId: 't1', origin: 'user', inputIds: [inputId] },
    ]
    let handle: TurnHandle | null = null
    const running = createCoreSessionRunner(context(core, { interruptGraceMs: 60_000, onHandle: (value) => { if (value) handle = value } }))(hooks().value)
    await tick()
    await handle!.interrupt()
    core.push([{ type: 'turn.completed', turnId: 't1', status: 'completed', text: 'finished anyway', usage }])
    expect(await running).toMatchObject({ code: 0, usage: { tokens_in: 100 } })
  })

  describe('a stop', () => {
    /** A Core that is told to stop: what it answers, and where it says that things are. */
    class StoppingCore extends FakeCore {
      answer: () => unknown = () => ({ turnId: null })
      snapshot: () => unknown = () => ({})
      override async request<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
        if (method === 'session.interrupt') { this.requests.push({ method, params }); return await this.answer() as T }
        if (method === 'session.snapshot') { this.requests.push({ method, params }); return await this.snapshot() as T }
        return super.request<T>(method, params)
      }
      asked(method: string) { return this.requests.filter((request) => request.method === method).length }
      ended(turnId: string, status: 'completed' | 'stopped' | 'interrupted' = 'stopped', text = '') { this.push([{ type: 'turn.completed', turnId, status, text, usage }]) }
      began(turnId: string, ...inputIds: string[]) { this.push([...inputIds.map((inputId) => ({ type: 'input.state' as const, inputId, state: 'started' as const, turnId })), { type: 'turn.started', turnId, origin: 'user', inputIds }]) }
    }
    const never = () => new Promise(() => {})
    /** A turn whose message Core has taken and has not begun. */
    const sent = async (core: FakeCore, extra: Partial<Parameters<typeof createCoreSessionRunner>[0]> = {}) => {
      let handle: TurnHandle | null = null
      const released: Array<[string, boolean]> = [], h = hooks()
      if (core instanceof StoppingCore) core.onInput = (inputId) => [{ type: 'input.state', inputId, state: 'queued' }]
      const running = createCoreSessionRunner(context(core, { ...extra, onHandle: (value) => { if (value) handle = value }, onReleased: (id, { isStopped }) => released.push([id, isStopped]) }))(h.value)
      await tick()
      return { running, h, released, stop: (options?: { keepSent?: boolean }) => handle!.interrupt(options), id: handle!.probe!().inputId }
    }
    afterEach(() => { vi.useRealTimers() })

    it('asked for before the turn has begun is asked for again when it begins, to a Core that forgets it', async () => {
      const core = new StoppingCore()
      const turn = await sent(core)
      await turn.stop()
      expect(core.asked('session.interrupt')).toBe(1)
      core.began('t1', turn.id)
      await tick()
      expect(core.asked('session.interrupt')).toBe(2)
      core.ended('t1')
      expect(await turn.running).toMatchObject({ code: null, coreTurnId: 't1', closedTurnId: 't1' })
      expect(turn.released).toEqual([])
      expect(turn.h.events).toEqual([])
    })

    it('that Core keeps is not asked for twice', async () => {
      const core = new StoppingCore()
      const turn = await sent(core)
      core.answer = () => ({ turnId: null, inputIds: [turn.id] })
      await turn.stop()
      core.began('t1', turn.id)
      await tick()
      expect(core.asked('session.interrupt')).toBe(1)
      core.ended('t1')
      expect((await turn.running).code).toBeNull()
    })

    it('of a message that the provider never got ends at once, without an error', async () => {
      const core = new StoppingCore()
      const turn = await sent(core)
      core.answer = () => { core.push([{ type: 'input.state', inputId: turn.id, state: 'interrupted', reason: 'user_stop' }]); return { turnId: null, inputIds: [turn.id] } }
      await turn.stop()
      expect(await turn.running).toMatchObject({ code: null })
      expect(turn.h.events).toEqual([])
    })

    it('of a message that could not be given to the provider either is no failure', async () => {
      const core = new StoppingCore(), request = core.request.bind(core)
      let fails!: () => void
      core.request = async <T>(method: string, params: Record<string, unknown> = {}): Promise<T> => {
        const answer = await request<T>(method, params)
        if (method !== 'session.send') return answer
        return new Promise<T>((_resolve, reject) => { fails = () => reject(new SessionRequestError('Could not deliver input: Claude input is closed', { code: 'internal', retryable: false })) })
      }
      const turn = await sent(core)
      await turn.stop()
      core.push([{ type: 'input.state', inputId: turn.id, state: 'interrupted', reason: 'delivery_failed' }])
      fails()
      expect(await turn.running).toMatchObject({ code: null })
      expect(turn.h.events).toEqual([])
    })

    it.each([
      ['that Core had heard by then is not asked for again', { turnId: 't1' }, 1],
      ['that Core heard before is asked for again', { turnId: null }, 2],
    ])('that is on its way when the turn begins and %s', async (_case, answer, times) => {
      const core = new StoppingCore()
      const turn = await sent(core)
      let say!: (value: unknown) => void
      core.answer = () => new Promise((resolve) => { say = resolve })
      const stopping = turn.stop()
      core.began('t1', turn.id)
      await tick()
      expect(core.asked('session.interrupt')).toBe(1)
      core.answer = () => ({ turnId: 't1' })
      say(answer)
      await stopping
      expect(core.asked('session.interrupt')).toBe(times)
      core.ended('t1')
      expect((await turn.running).code).toBeNull()
    })

    it("asked for while the agent works on its own cuts that, and the person's turn behind it too", async () => {
      const core = new StoppingCore()
      const turn = await sent(core)
      core.push([{ type: 'turn.started', turnId: 'own', origin: 'subagent', inputIds: [] }])
      core.answer = () => ({ turnId: 'own', inputIds: [] })
      await turn.stop()
      core.ended('own')
      core.began('t1', turn.id)
      await tick()
      expect(core.asked('session.interrupt')).toBe(2)
      core.ended('t1')
      expect(await turn.running).toMatchObject({ code: null, coreTurnId: 't1' })
    })

    it('reaches what was written into the turn and no turn had read: nothing begins after it', async () => {
      const core = new StoppingCore()
      const turn = await sent(core)
      core.began('t1', turn.id)
      await turn.h.sink()!.send({ id: 'read', text: 'and this' })
      await turn.h.sink()!.send({ id: 'late', text: 'and that' })
      await tick()
      core.push([{ type: 'input.state', inputId: 'read', state: 'started', turnId: 't1' }])
      core.answer = () => ({ turnId: 't1' })
      await turn.stop()
      // Nothing more goes in: what the person writes now waits for the next turn.
      expect(await turn.h.sink()!.send({ id: 'next', text: 'something else' })).toBe(false)
      core.answer = () => ({ turnId: null })
      core.ended('t1', 'stopped', 'half')
      core.began('t2', 'late')
      await tick()
      expect(core.asked('session.interrupt')).toBe(3)
      core.ended('t2')
      // For the person it was one turn, the one that they saw.
      expect(await turn.running).toMatchObject({ code: null, coreTurnId: 't1', closedTurnId: 't1' })
      expect(turn.released).toEqual([])
    })

    it('has nothing to wait for when the turn reads the message before it ends, or Core ends that one too', async () => {
      const reads = new StoppingCore()
      const one = await sent(reads)
      reads.began('t1', one.id)
      await one.h.sink()!.send({ id: 'm1', text: 'and this' })
      await one.stop()
      reads.push([{ type: 'input.state', inputId: 'm1', state: 'started', turnId: 't1' }])
      reads.ended('t1')
      expect(await one.running).toMatchObject({ code: null, coreTurnId: 't1' })

      const ends = new StoppingCore()
      const two = await sent(ends)
      ends.began('t1', two.id)
      await two.h.sink()!.send({ id: 'm1', text: 'and this' })
      await two.stop()
      ends.ended('t1', 'stopped', 'half')
      ends.push([{ type: 'input.state', inputId: 'm1', state: 'interrupted', reason: 'user_stop' }])
      expect(await two.running).toMatchObject({ code: null, coreTurnId: 't1', closedTurnId: 't1' })
      expect(two.h.events.filter((event) => event.kind === 'error')).toEqual([])
    })

    it('of the turn alone lets what was written after it go on', async () => {
      const core = new StoppingCore()
      const turn = await sent(core)
      core.began('t1', turn.id)
      await turn.h.sink()!.send({ id: 'late', text: 'and that' })
      await turn.stop({ keepSent: true })
      core.ended('t1')
      expect(await turn.running).toMatchObject({ code: null, coreTurnId: 't1' })
      expect(turn.released).toEqual([['late', false]])
    })

    it('that nobody confirms is told as that, and is still in force for whoever follows the message', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      const core = new StoppingCore()
      const turn = await sent(core)
      core.answer = never
      core.snapshot = never
      void turn.stop()
      await vi.advanceTimersByTimeAsync(10_000)
      let result: Awaited<typeof turn.running> | undefined
      void turn.running.then((value) => { result = value })
      await tick()
      expect(result).toBeUndefined()
      await vi.advanceTimersByTimeAsync(10_000)
      await tick()
      expect(result).toMatchObject({ code: null, errorCode: 'stop_unconfirmed' })
      expect(turn.released).toEqual([[turn.id, true]])
    })

    it('that Core heard and does not carry out is asked for again, and is not told as done while the turn goes on', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      const core = new StoppingCore()
      const turn = await sent(core)
      core.began('t1', turn.id)
      core.answer = () => ({ turnId: 't1' })
      core.snapshot = () => ({ status: 'open', openTurn: { turnId: 't1', inputIds: [turn.id] }, inputs: { [turn.id]: { state: 'started' } } })
      await turn.stop()
      await vi.advanceTimersByTimeAsync(10_000)
      await tick()
      expect(core.asked('session.interrupt')).toBe(2)
      await vi.advanceTimersByTimeAsync(10_000)
      expect(await turn.running).toMatchObject({ code: null, errorCode: 'stop_unconfirmed', coreTurnId: 't1' })
    })

    it('of a message that does not begin ends the process that has it, and the session goes on', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      const core = new StoppingCore()
      const turn = await sent(core)
      core.snapshot = () => ({ status: 'open', openTurn: null, inputs: { [turn.id]: { state: 'queued' } } })
      await turn.stop()
      const updates = core.asked('session.update')
      await vi.advanceTimersByTimeAsync(10_000)
      await tick()
      expect(core.asked('session.update')).toBe(updates + 1)
      expect(core.asked('session.close')).toBe(0)
      core.push([{ type: 'input.state', inputId: turn.id, state: 'interrupted', reason: 'config_change' }])
      const result = await turn.running
      expect(result).toMatchObject({ code: null })
      expect(result.errorCode).toBeUndefined()
    })

    it('whose end was not heard is found where Core has it', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      const core = new StoppingCore()
      const turn = await sent(core)
      core.began('t1', turn.id)
      core.answer = () => ({ turnId: 't1' })
      core.snapshot = () => ({ status: 'open', openTurn: null, inputs: { [turn.id]: { state: 'completed' } } })
      await turn.stop()
      await vi.advanceTimersByTimeAsync(10_000)
      const result = await turn.running
      expect(result).toMatchObject({ code: null, coreTurnId: 't1' })
      expect(result.errorCode).toBeUndefined()
    })
  })

  it('ends the turn when the session goes idle or background without completing it', async () => {
    for (const phase of ['idle', 'background'] as const) {
      const core = new FakeCore()
      core.onInput = (inputId) => [
        { type: 'input.state', inputId, state: 'started' },
        { type: 'turn.started', turnId: 't1', origin: 'user', inputIds: [inputId] },
        { type: 'turn.output', turnId: 't1', channel: 'text', delta: 'partial' },
        // turn.completed for t1 is lost: Core moved on.
        { type: 'session.phase', phase },
      ]
      const h = hooks()
      const result = await createCoreSessionRunner(context(core))(h.value)
      expect(result.code).toBe(0)
      expect(h.events.filter((event) => event.kind === 'text-delta').map((event) => (event as { text: string }).text)).toEqual(['partial'])
    }
  })

  it('ignores idle phases before its own input started', async () => {
    const core = new FakeCore()
    core.onInput = (inputId) => [
      { type: 'session.phase', phase: 'idle' },
      { type: 'input.state', inputId, state: 'started' },
      { type: 'turn.started', turnId: 't1', origin: 'user', inputIds: [inputId] },
      { type: 'session.phase', phase: 'turn' },
      { type: 'turn.completed', turnId: 't1', status: 'completed', text: 'mine', usage },
    ]
    const result = await createCoreSessionRunner(context(core))(hooks().value)
    expect(result).toMatchObject({ code: 0, coreTurnId: 't1', usage: { tokens_in: 100 } })
  })

  it('follows the turn Core reports on input.state and settles when the input completes', async () => {
    const core = new FakeCore()
    core.onInput = (inputId) => [
      // Folded into a continuation turn whose turn.started did not list the input.
      { type: 'turn.started', turnId: 'cont', origin: 'subagent', inputIds: [] },
      { type: 'input.state', inputId, state: 'started', turnId: 'cont' },
      { type: 'turn.output', turnId: 'cont', channel: 'text', delta: 'answer' },
      { type: 'input.state', inputId, state: 'completed', turnId: 'cont' },
    ]
    const h = hooks()
    const result = await createCoreSessionRunner(context(core))(h.value)
    expect(result).toMatchObject({ code: 0, coreTurnId: 'cont' })
    expect(h.events).toEqual([{ kind: 'text-delta', text: 'answer' }])
  })

  it('fails the turn when its session closes mid-turn, or reports a stop when one was requested', async () => {
    const core = new FakeCore()
    core.onInput = (inputId) => [
      { type: 'input.state', inputId, state: 'started' },
      { type: 'turn.started', turnId: 't1', origin: 'user', inputIds: [inputId] },
      { type: 'session.closed', reason: 'retired' },
    ]
    const result = await createCoreSessionRunner(context(core))(hooks().value)
    expect(result.code).toBe(1)
    expect(result.events.at(-1)).toMatchObject({ kind: 'error', message: expect.stringContaining('retired') })

    const stopping = new FakeCore()
    stopping.onInput = (inputId) => [{ type: 'input.state', inputId, state: 'started' }, { type: 'turn.started', turnId: 't1', origin: 'user', inputIds: [inputId] }]
    let handle: TurnHandle | null = null
    const running = createCoreSessionRunner(context(stopping, { interruptGraceMs: 60_000, onHandle: (value) => { if (value) handle = value } }))(hooks().value)
    await tick()
    await handle!.interrupt()
    stopping.push([{ type: 'session.closed', reason: 'paused' }])
    expect((await running).code).toBeNull()
  })

  it('Intent: an idle phase while a correction is pending keeps waiting for it', async () => {
    const core = new FakeCore()
    core.onInput = (inputId, delivery) => delivery === 'interrupt'
      ? [
          { type: 'turn.completed', turnId: 't1', status: 'interrupted', text: '', usage },
          { type: 'session.phase', phase: 'idle' },
          { type: 'turn.started', turnId: 't2', origin: 'user', inputIds: [inputId] },
          { type: 'turn.completed', turnId: 't2', status: 'completed', text: 'fixed', usage },
        ]
      : [{ type: 'input.state', inputId, state: 'started' }, { type: 'turn.started', turnId: 't1', origin: 'user', inputIds: [inputId] }]
    const h = hooks()
    const running = createCoreSessionRunner(context(core, { inputDelivery: 'interrupt' }))(h.value)
    await tick()
    await h.sink()!.send({ id: 'fix-5', text: 'redo' })
    expect(await running).toMatchObject({ code: 0, coreTurnId: 't2' })
  })

  it('Intent: a correction that begins as soon as the turn is cut is followed to its end', async () => {
    const core = new FakeCore()
    let cut = ''
    core.onInput = (inputId, delivery) => {
      if (delivery === 'interrupt') return [
        { type: 'turn.completed', turnId: 't1', status: 'interrupted', text: '', usage },
        { type: 'input.state', inputId: cut, state: 'completed', turnId: 't1' },
        { type: 'session.phase', phase: 'idle' },
        { type: 'input.state', inputId, state: 'started' },
        { type: 'turn.started', turnId: 't2', origin: 'user', inputIds: [inputId] },
      ]
      cut = inputId
      return [{ type: 'input.state', inputId, state: 'started' }, { type: 'turn.started', turnId: 't1', origin: 'user', inputIds: [inputId] }]
    }
    const h = hooks()
    const running = createCoreSessionRunner(context(core, { inputDelivery: 'interrupt' }))(h.value)
    await tick()
    await h.sink()!.send({ id: 'fix-6', text: 'redo' })
    await tick()
    core.push([{ type: 'turn.completed', turnId: 't2', status: 'completed', text: 'redone', usage }])
    expect(await running).toMatchObject({ code: 0, coreTurnId: 't2', closedTurnId: 't2' })
  })
})
