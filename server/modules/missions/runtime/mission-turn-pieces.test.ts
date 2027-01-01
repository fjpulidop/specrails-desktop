// What a turn leaves in its mission, from Core's journal to the messages and the windows: through the real mission
// manager, its Core sessions and the app's database. Only Core's own process is simulated.
import { EventEmitter } from 'events'
import os from 'os'
import { Readable } from 'stream'
import express from 'express'
import request from 'supertest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('child_process', () => ({ spawn: vi.fn(), execSync: vi.fn(), execFileSync: vi.fn(), execFile: vi.fn() }))
vi.mock('tree-kill', () => ({ default: vi.fn() }))
vi.mock('../../../binary-probe', async (original) => ({ ...await original<object>(), binaryOnPathAsync: vi.fn(async () => true) }))
vi.mock('./agent-cwd-manager', () => ({ ensureAgentCwd: () => '/tmp/agent-cwd-test', ensureAgentConversationCwd: (id: string) => `/tmp/agent-cwd-test/conversations/${id}` }))
vi.mock('../../../agent-mcp-config', () => ({ prepareAgentMcp: vi.fn(() => ({ extraArgs: [], env: {} })), prepareAgentMcpSpec: vi.fn(() => []), removeAgentCapabilityFile: vi.fn() }))
vi.mock('../../../attachment-manager', () => ({ attachmentManager: { getClaudeArgsAgent: vi.fn(async () => ({ textBlocks: [], imagePaths: [] })), deleteAllAgent: vi.fn(async () => {}), importAgentGeneratedImage: vi.fn((_id: string, path: string) => ({ id: `att:${path}` })) }, USER_ATTACHMENT_SYSTEM_NOTE: '' }))

import { spawn as mockSpawn } from 'child_process'
import { binaryOnPathAsync } from '../../../binary-probe'
import type { DbInstance } from '../../../db'
import { initDesktopDb } from '../../../desktop-db'
import { _resetAgentCapabilitiesForTest, revokeAgentCapability } from '../../../mcp/agent-capability'
import '../../../providers'
import { getAdapter } from '../../../providers/registry'
import { SessionRequestError, type InitializeResult, type SessionEvent, type SessionEventEnvelope, type SessionHostClient } from '../../agent-sessions'
import { SessionHostRegistry } from '../../agent-sessions/runtime/session-host-registry'
import { createAgentConversation, listAgentMessages } from '../../agents/runtime/agent-store'
import { bindQuotaStore } from '../../provider-quota/runtime/quota-reports'
import { createQuotaStore, realTimers } from '../../provider-quota/runtime/quota-store'
import { AgentChatManager } from './agent-chat-manager'
import { createAgentChatRouter } from './agent-chat-router'
import { getSessionCursor } from './agent-session-store'
import { lastTurnFailure } from './last-turn-failure'
import { MissionCoreSessions } from './mission-core-sessions'

const usage = { inputTokens: 100, outputTokens: 10, cacheReadTokens: null, cacheWriteTokens: null, totalTokens: null, costUsd: 0.02, costEstimated: false, model: 'haiku' }
const nothing = { inputTokens: null, outputTokens: null, cacheReadTokens: null, cacheWriteTokens: null, totalTokens: null, costUsd: null, costEstimated: false, model: null }
type Body = SessionEvent extends infer Event ? Event extends SessionEvent ? Omit<Event, 'at'> : never : never

/** Core, with a provider that says and does only what each test tells it. */
class FakeCore implements SessionHostClient {
  initialize = {
    protocolVersion: 1, scope: 'global', runtime: {}, capabilities: { sessions: 1 },
    drivers: [{ id: 'claude', displayName: 'Claude Code', capabilities: { resident: true, nativeInputQueue: true, subagents: 'supported', autonomousContinuation: true, steer: true, toolFiltering: true } }],
  } as unknown as InitializeResult
  requests: Array<{ method: string; params: Record<string, unknown> }> = []
  /** What the provider does with an input, after its turn has begun. */
  script: (turnId: string, inputId: string) => Body[] = () => []
  /** Whether a stop ends the turn. */
  stops = true
  /** Whether a turn begins as soon as its input is given; else when `begin` says it. */
  starts = true
  begin: () => void = () => {}
  open: { sessionId: string; turnId: string } | null = null
  private events = new Set<(envelope: SessionEventEnvelope) => void>()

  constructor(readonly journals = new Map<string, SessionEventEnvelope[]>()) {}

  async request<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    this.requests.push({ method, params })
    const sessionId = String((params.resume as { sessionId?: string } | undefined)?.sessionId ?? params.sessionId ?? '')
    const journal = this.journals.get(sessionId)
    if (method === 'session.open') {
      if (params.resume && !journal) throw new SessionRequestError('Unknown session', { code: 'session_not_found', retryable: false })
      if (!params.resume) this.journals.set(sessionId, [])
      return { sessionId, snapshot: { lastSeq: this.journals.get(sessionId)!.length } } as T
    }
    if (method === 'session.events' || method === 'session.snapshot') {
      if (!journal) throw new SessionRequestError('Unknown session', { code: 'session_not_found', retryable: false })
      return (method === 'session.events' ? { events: journal.filter(({ seq }) => seq > Number(params.afterSeq)), hasMore: false } : { lastSeq: journal.length, status: 'open', phase: this.open ? 'turn' : 'idle', openTurn: this.open && { turnId: this.open.turnId, inputIds: [] }, inputs: {} }) as T
    }
    if (method === 'session.interrupt' && this.open && this.stops) {
      const { turnId } = this.open
      this.open = null
      setImmediate(() => this.emit(sessionId, [{ type: 'turn.completed', turnId, status: 'stopped', text: '', usage }, { type: 'session.phase', phase: 'idle' }]))
    }
    if (method === 'session.send') {
      const { inputId, text, delivery } = params.input as { inputId: string; text: string; delivery: 'queue' | 'steer' | 'interrupt' }
      this.emit(sessionId, [{ type: 'input.accepted', inputId, delivery, text }])
      if (delivery === 'interrupt' && this.open) {
        const { turnId } = this.open
        const all = journal!.map(({ event }) => event.type === 'turn.output' && event.turnId === turnId ? event.delta : '').join('')
        this.emit(sessionId, [{ type: 'turn.completed', turnId, status: 'interrupted', text: all, usage }])
      }
      if (delivery !== 'steer') {
        const turnId = `t${1 + journal!.filter(({ event }) => event.type === 'turn.started').length}`
        this.begin = () => {
          this.open = { sessionId, turnId }
          this.emit(sessionId, [{ type: 'input.state', inputId, state: 'started' }, { type: 'session.phase', phase: 'turn' }, { type: 'turn.started', turnId, origin: 'user', inputIds: [inputId] }, ...this.script(turnId, inputId)])
        }
        if (this.starts) setImmediate(this.begin)
      }
      return { inputId, state: 'accepted' } as T
    }
    return {} as T
  }
  emit(sessionId: string, bodies: Body[]): void {
    const journal = this.journals.get(sessionId)!
    for (const body of bodies) {
      const envelope = { sessionId, seq: journal.length + 1, event: { ...body, at: new Date().toISOString() } as SessionEvent }
      journal.push(envelope)
      for (const listener of this.events) listener(envelope)
    }
  }
  onEvent(listener: (envelope: SessionEventEnvelope) => void) { this.events.add(listener); return () => { this.events.delete(listener) } }
  onLagged() { return () => {} }
  onClose() { return () => {} }
  async close() {}
}

async function waitFor(condition: () => boolean): Promise<void> {
  const start = Date.now()
  while (!condition()) { if (Date.now() - start > 3000) throw new Error('waitFor timed out'); await new Promise((resolve) => setTimeout(resolve, 5)) }
}

const says = (turnId: string, delta: string): Body => ({ type: 'turn.output', turnId, channel: 'text', delta })
const reads = (turnId: string, toolUseId: string, file: string): Body[] => [
  { type: 'turn.tool', turnId, toolUseId, name: 'Read', phase: 'started', input: { file_path: file } },
  { type: 'turn.tool', turnId, toolUseId, name: 'Read', phase: 'completed', output: 'ok' },
]
const ends = (turnId: string, text = '', status: 'completed' | 'failed' | 'stopped' = 'completed', extra: Record<string, unknown> = {}): Body[] => [{ type: 'turn.completed', turnId, status, text, usage, ...extra }, { type: 'session.phase', phase: 'idle' }]

describe('the messages of a turn', () => {
  let db: DbInstance, core: FakeCore, manager: AgentChatManager, told: Array<Record<string, unknown>>, mission: string

  const start = (): void => {
    manager = new AgentChatManager((message) => told.push(message as unknown as Record<string, unknown>), db, 4200, null)
    const registry = new SessionHostRegistry({ launcher: { launch: async () => core }, clock: { now: () => Date.now(), after: (ms, callback) => { const timer = setTimeout(callback, ms); return { cancel: () => clearTimeout(timer) } } } })
    manager.setCoreSessions(new MissionCoreSessions({
      db, registry, port: 4200, broadcast: (message) => told.push(message), adapterFor: getAdapter, availability: async () => ({ enabled: true, flag: 'auto', reason: 'test' }),
      projectKey: () => null, revokeCapability: revokeAgentCapability, subagentPolicy: () => 'enabled',
    }))
  }
  const rows = () => listAgentMessages(db, mission).map(({ role, content }) => {
    const card = role === 'system' ? JSON.parse(content) as Record<string, any> : null
    return card ? [card.kind, card.kind === 'turn-work' ? card.did.map((did: { do: string; n: number }) => `${did.do} ${did.n}`).join(', ') : `${card.status} ${card.code}`] : [role, content]
  })
  const heard = (type: string) => told.filter((message) => message.type === type)
  /** What is written next is not of the same millisecond, which has no order. */
  const later = () => new Promise((resolve) => setTimeout(resolve, 20))
  const spent = () => db.prepare('SELECT id, status, tokens_in FROM agent_invocations WHERE conversation_id = ? ORDER BY rowid').all(mission) as Array<{ id: string; status: string; tokens_in: number }>
  const ask = async (text: string, script: FakeCore['script']): Promise<void> => { core.script = script; await manager.sendMessage(mission, text); await waitFor(() => !manager.isBusy(mission)) }

  beforeEach(() => {
    vi.mocked(binaryOnPathAsync).mockResolvedValue(true)
    _resetAgentCapabilitiesForTest()
    vi.stubEnv('SPECRAILS_MISSION_SUPERVISOR_MS', '0')
    vi.spyOn(console, 'log').mockImplementation(() => {}); vi.spyOn(console, 'warn').mockImplementation(() => {})
    // The title is written by a child of its own: it ends at once.
    vi.mocked(mockSpawn).mockImplementation((() => {
      const child = Object.assign(new EventEmitter(), { stdout: new Readable({ read() {} }), stderr: new Readable({ read() {} }), pid: 1, kill: vi.fn() })
      setImmediate(() => { child.stdout.push(null); child.stderr.push(null); child.emit('close', 0) })
      return child
    }) as never)
    db = initDesktopDb(':memory:'); core = new FakeCore(); told = []
    mission = createAgentConversation(db, { title: 'Bookings', provider: 'claude', model: 'haiku' }).id
    start()
  })
  afterEach(async () => { await manager.shutdown(); db.close(); vi.unstubAllEnvs(); vi.restoreAllMocks() })

  it('are each thing the agent said, with the work it did between them, told as they happen and before the end of the turn', async () => {
    await ask('Check the rules', (turn) => [
      says(turn, 'I start with '), says(turn, 'the notes.'), ...reads(turn, 'a', 'notes.md'), ...reads(turn, 'b', 'prices.md'),
      says(turn, 'The notes give the hours.'), ...ends(turn, 'I start with the notes.The notes give the hours.'),
    ])
    expect(rows()).toEqual([['user', 'Check the rules'], ['assistant', 'I start with the notes.'], ['turn-work', 'read 2'], ['assistant', 'The notes give the hours.']])
    const [, first, work, last] = listAgentMessages(db, mission)
    expect(heard('agent_stream').map(({ messageId, offset, delta, origin }) => [messageId, offset, delta, origin])).toEqual([
      [first!.id, 0, 'I start with ', 'user'], [first!.id, 13, 'the notes.', 'user'], [last!.id, 0, 'The notes give the hours.', 'user'],
    ])
    expect(heard('agent_tool').map(({ workId, do: kind, tool, input }) => [workId, kind, tool, input])).toEqual([[work!.id, 'read', 'Read', '{"file_path":"notes.md"}'], [work!.id, 'read', 'Read', '{"file_path":"prices.md"}']])
    expect(heard('agent_tool_result').at(-1)).toMatchObject({ workId: work!.id, output: 'ok', work: { calls: 2, running: 0, endedAt: null } })
    expect(heard('agent_message').map(({ message }) => (message as { id: string }).id)).toEqual([first!.id, work!.id, last!.id])
    expect(heard('agent_done')).toEqual([expect.objectContaining({ messageId: last!.id, fullText: 'I start with the notes.\n\nThe notes give the hours.', coreTurnId: 't1' })])
    const order = told.map(({ type }) => type)
    expect(order.lastIndexOf('agent_message')).toBeLessThan(order.indexOf('agent_done'))
    expect(spent()).toHaveLength(1)
  })

  it('say that a call is coming before what it is on; looking for its own tools is not work', async () => {
    const coming = (turnId: string, toolUseId: string, name: string): Body => ({ type: 'turn.tool-input', turnId, toolUseId, name })
    await ask('Check the rules', (turn) => [
      coming(turn, 's', 'ToolSearch'), { type: 'turn.tool', turnId: turn, toolUseId: 's', name: 'ToolSearch', phase: 'started', input: { query: 'calendar' } }, { type: 'turn.tool', turnId: turn, toolUseId: 's', name: 'ToolSearch', phase: 'completed', output: 'ok' },
      coming(turn, 'a', 'Read'), ...reads(turn, 'a', 'notes.md'), says(turn, 'They hold.'), ...ends(turn),
    ])
    expect(rows()).toEqual([['user', 'Check the rules'], ['turn-work', 'read 1'], ['assistant', 'They hold.']])
    expect(heard('agent_tool').map(({ toolId, do: kind }) => [toolId, kind])).toEqual([['a', undefined], ['a', 'read']])
  })

  it('of a message sent in the middle: what the agent was saying is not cut, and what it says once it has read it is another thing', async () => {
    core.script = (turn) => [says(turn, 'I will use ')]
    const turn = manager.sendMessage(mission, 'Pick a colour')
    await waitFor(() => heard('agent_stream').length === 1)
    await later()
    await manager.sendMessage(mission, 'Not red', { deliveryMode: 'steer', queueId: 'q-2' })
    await waitFor(() => heard('agent_steered').length === 1)
    const steer = (core.requests.filter(({ method }) => method === 'session.send').at(-1)!.params.input as { inputId: string }).inputId
    core.emit(mission, [says('t1', 'a warm one.'), { type: 'input.state', inputId: steer, state: 'started', turnId: 't1' }, says('t1', 'Blue, then.'), ...ends('t1', 'Blue, then.')])
    await turn
    await waitFor(() => !manager.isBusy(mission))
    expect(rows()).toEqual([['user', 'Pick a colour'], ['assistant', 'I will use a warm one.'], ['user', 'Not red'], ['assistant', 'Blue, then.']])
    expect(heard('agent_steered')[0]).not.toHaveProperty('assistantSegment')
    expect(heard('agent_done')[0]).toMatchObject({ fullText: 'I will use a warm one.\n\nBlue, then.' })
  })

  it('go on being told to whoever opens the mission in the middle: what is open, and no more', async () => {
    core.script = (turn) => [says(turn, 'I look at the hours.'), { type: 'turn.tool', turnId: turn, toolUseId: 'a', name: 'Bash', phase: 'started', input: { command: 'npm test' } }]
    const turn = manager.sendMessage(mission, 'Check the hours')
    await waitFor(() => heard('agent_tool').length === 1)
    const work = heard('agent_tool')[0]!.workId
    expect(rows()).toEqual([['user', 'Check the hours'], ['assistant', 'I look at the hours.']])
    const live = { turn: { id: 't1', origin: 'user', piece: { kind: 'work', id: work, work: { calls: 1, running: 1 }, now: { toolId: 'a', tool: 'Bash', do: 'run', input: '{"command":"npm test"}' } } } }
    expect(manager.conversationLive(mission)).toMatchObject({ isStreaming: true, streamingText: '', tool: 'Bash', background: null, ...live })
    expect(manager.activeTurns().turns).toEqual([expect.objectContaining({ conversationId: mission, streamingText: '', turn: expect.objectContaining({ id: 't1' }) })])
    core.emit(mission, [{ type: 'turn.tool', turnId: 't1', toolUseId: 'a', name: 'Bash', phase: 'completed', output: 'ok' }, says('t1', 'They are ')])
    await waitFor(() => heard('agent_stream').length === 2)
    expect(manager.conversationLive(mission)).toMatchObject({ streamingText: 'They are ', turn: { piece: { kind: 'said', id: heard('agent_stream')[1]!.messageId } } })
    core.emit(mission, [says('t1', 'right.'), ...ends('t1')])
    await turn
    await waitFor(() => !manager.isBusy(mission))
    expect(manager.conversationLive(mission)).toMatchObject({ isStreaming: false, streamingText: '', turn: null })
    expect(manager.activeTurns().turns).toEqual([])
    expect(listAgentMessages(db, mission).map(({ id }) => id)).toEqual(expect.arrayContaining([work, heard('agent_stream')[1]!.messageId]))
  })

  it('open their work, while it is done and after it, with the commands and what came back of them', async () => {
    core.script = (turn) => [{ type: 'turn.tool', turnId: turn, toolUseId: 'a', name: 'Bash', phase: 'started', input: { command: 'npm test' } }]
    const turn = manager.sendMessage(mission, 'Run the tests')
    await waitFor(() => heard('agent_tool').length === 1)
    const work = heard('agent_tool')[0]!.workId as string
    expect(await manager.workCalls(mission, work)).toEqual([expect.objectContaining({ id: 'a', tool: 'Bash', input: '{"command":"npm test"}' })])
    core.emit(mission, [{ type: 'turn.tool', turnId: 't1', toolUseId: 'a', name: 'Bash', phase: 'completed', output: '12 passed' }, says('t1', 'All pass.'), ...ends('t1')])
    await turn
    await waitFor(() => !manager.isBusy(mission))
    expect(await manager.workCalls(mission, work)).toEqual([expect.objectContaining({ id: 'a', output: '12 passed' })])
    expect(await manager.workCalls(mission, 'nothing')).toBeNull()
    // Where the journal of its session is not, there is nothing to open.
    db.prepare('DELETE FROM agent_session_cursors').run()
    expect(await manager.workCalls(mission, work)).toBeNull()
  })

  it('with a generated image: it is a thing said of its own, in its place', async () => {
    await ask('Draw the shop', (turn) => [says(turn, 'Here it is.'), { type: 'turn.image', turnId: turn, imageId: 'i1', path: '/g/shop.png', mimeType: 'image/png' }, says(turn, 'Shall I change it?'), ...ends(turn)])
    expect(listAgentMessages(db, mission).slice(1).map(({ content, attachment_ids }) => [content, attachment_ids])).toEqual([['Here it is.', []], ['', ['att:/g/shop.png']], ['Shall I change it?', []]])
  })

  describe('that does not end by itself', () => {
    it('stopped by the person: what it had said stays, and that it was stopped', async () => {
      core.script = (turn) => [says(turn, 'I begin with the ')]
      const turn = manager.sendMessage(mission, 'Write the guide')
      await waitFor(() => heard('agent_stream').length === 1)
      expect(manager.abort(mission)).toBe(true)
      expect(await manager.howItStops(mission, 5_000)).toBe('stopped')
      await turn
      await waitFor(() => !manager.isBusy(mission))
      expect(rows()).toEqual([['user', 'Write the guide'], ['assistant', 'I begin with the'], ['turn-end', 'stopped stopped']])
      expect(heard('agent_error')).toEqual([])
      expect(spent()).toEqual([expect.objectContaining({ status: 'aborted', tokens_in: 100 })])
    })

    it.each([
      ['its program tells the agent why, as an error', "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file)."],
      ['its program says nothing of it', null],
    ])('stopped in the middle of its work: nothing of it failed, and it counts no line that may not be there (%s)', async (_how, words) => {
      const begins = (turnId: string, toolUseId: string, name: string, input: unknown): Body => ({ type: 'turn.tool', turnId, toolUseId, name, phase: 'started', input })
      core.script = (turn) => [begins(turn, 'a', 'Bash', { command: 'npm test' }), begins(turn, 'b', 'Write', { file_path: '/shop/hours.md', content: 'nine to six\n' })]
      core.stops = false
      const turn = manager.sendMessage(mission, 'Write the opening hours')
      await waitFor(() => heard('agent_tool').length === 2)
      const work = heard('agent_tool')[0]!.workId as string
      manager.abort(mission)
      core.emit(mission, [...(words === null ? [] : ['a', 'b'].map((toolUseId): Body => ({ type: 'turn.tool', turnId: 't1', toolUseId, name: toolUseId === 'a' ? 'Bash' : 'Write', phase: 'completed', output: words, isError: true }))), ...ends('t1', '', 'stopped')])
      await turn
      await waitFor(() => !manager.isBusy(mission))
      expect(rows()).toEqual([['user', 'Write the opening hours'], ['turn-work', 'run 1, edit 1'], ['turn-end', 'stopped stopped']])
      expect(JSON.parse(listAgentMessages(db, mission)[1]!.content)).toMatchObject({ calls: 2, running: 0, failed: 0, asked: 0, did: [{ do: 'run', n: 1 }, { do: 'edit', n: 1 }] })
      expect(JSON.parse(listAgentMessages(db, mission)[1]!.content).did[1]).toEqual({ do: 'edit', n: 1 })
      const told = [...heard('agent_tool_result'), ...(await manager.workCalls(mission, work))!]
      expect(told.filter(({ isError, output }) => isError || output)).toEqual([])
    })

    it('stopped right after it was sent, before Core begins it: it ends as it begins, and says nothing', async () => {
      core.starts = false
      const turn = manager.sendMessage(mission, 'Write the guide')
      await waitFor(() => core.requests.some(({ method }) => method === 'session.send'))
      expect(manager.abort(mission)).toBe(true)
      expect([await manager.howItStops(mission, 10), manager.isBusy(mission)]).toEqual(['stopping', true])
      const how = manager.howItStops(mission, 5_000)
      core.begin()
      await turn
      expect(await how).toBe('stopped')
      await waitFor(() => !manager.isBusy(mission))
      expect(rows()).toEqual([['user', 'Write the guide'], ['turn-end', 'stopped stopped']])
      expect(heard('agent_error')).toEqual([])
      expect(spent()).toEqual([expect.objectContaining({ id: `core-turn:${mission}:t1`, status: 'aborted' })])
    })

    it('stopped before Core begins it, with something added to it meanwhile: that is not said to the agent either', async () => {
      core.starts = false
      const turn = manager.sendMessage(mission, 'Write the guide')
      await waitFor(() => core.requests.some(({ method }) => method === 'session.send'))
      await manager.sendMessage(mission, 'With the opening hours', { deliveryMode: 'steer', queueId: 'q-2' })
      manager.abort(mission)
      core.begin()
      await turn
      await waitFor(() => !manager.isBusy(mission))
      expect(core.requests.filter(({ method }) => method === 'session.send')).toHaveLength(1)
      expect(rows()).toEqual([['user', 'Write the guide'], ['user', 'With the opening hours'], ['turn-end', 'stopped stopped']])
      expect(heard('agent_queue_cleared')).toEqual([expect.objectContaining({ messages: [expect.objectContaining({ content: 'With the opening hours', delivery_status: 'cancelled' })] })])
    })

    it('stopped before Core begins it, and something else written while it stops: that is answered, in a turn of its own', async () => {
      core.starts = false
      const turn = manager.sendMessage(mission, 'Write the guide')
      await waitFor(() => core.requests.some(({ method }) => method === 'session.send'))
      manager.abort(mission)
      const next = manager.sendMessage(mission, 'Only the opening hours', { deliveryMode: 'steer', queueId: 'q-2' })
      core.begin()
      core.starts = true
      core.script = (id) => [says(id, 'From nine to six.'), ...ends(id)]
      await Promise.all([turn, next])
      await waitFor(() => !manager.isBusy(mission))
      expect(rows()).toEqual([['user', 'Write the guide'], ['turn-end', 'stopped stopped'], ['user', 'Only the opening hours'], ['assistant', 'From nine to six.']])
    })

    it.each([
      ['after', 'the next one goes on in that session, and does not say it again', true],
      ['before', 'the next one says it', false],
    ])('the first of a mission, stopped %s its provider was given it: %s', async (_when, _then, isGiven) => {
      core.starts = false
      const sent = () => core.requests.flatMap(({ method, params }) => (method === 'session.send' ? [params.input as { inputId: string; text: string }] : []))
      const turn = manager.sendMessage(mission, 'Write the guide')
      await waitFor(() => sent().length === 1)
      manager.abort(mission)
      if (isGiven) { core.emit(mission, [{ type: 'session.provider-ref', providerSessionRef: 'theirs' }]); core.begin() } else core.emit(mission, [{ type: 'input.state', inputId: sent()[0]!.inputId, state: 'interrupted' }])
      await turn
      await waitFor(() => !manager.isBusy(mission))
      core.starts = true
      await ask('And the opening hours?', (id) => [says(id, 'From nine to six.'), ...ends(id)])
      expect(sent()[1]!.text).toContain('And the opening hours?')
      expect(sent()[1]!.text.includes('Write the guide')).toBe(!isGiven)
      expect(rows()).toEqual([['user', 'Write the guide'], ['turn-end', 'stopped stopped'], ['user', 'And the opening hours?'], ['assistant', 'From nine to six.']])
    })

    describe('stopped, and Core does not confirm it', () => {
      const asked = [['user', 'Write the guide'], ['assistant', 'I begin with the'], ['turn-end', 'failed stop_unconfirmed']]
      beforeEach(async () => {
        core.stops = false
        core.script = (turn) => [says(turn, 'I begin with the ')]
        const turn = manager.sendMessage(mission, 'Write the guide')
        await waitFor(() => heard('agent_stream').length === 1)
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
        let how: Promise<string>
        try { manager.abort(mission, { by: 'budget' }); how = manager.howItStops(mission, 45_000); await vi.advanceTimersByTimeAsync(60_000) } finally { vi.useRealTimers() }
        expect(await how).toBe('unconfirmed')
        await turn
        await waitFor(() => !manager.isBusy(mission))
      })

      it('says that, and not that it was stopped', () => {
        expect([rows(), spent()]).toEqual([asked, []])
        expect(heard('agent_error')).toEqual([expect.objectContaining({ code: 'stop_unconfirmed', stored: true })])
      })

      it.each([
        ['stopped', {}, 'stopped budget'],
        ['failed', { error: 'The model is overloaded' }, 'failed other'],
      ] as const)('and says how it ended when Core does (%s), in the same place', async (status, extra, end) => {
        const row = listAgentMessages(db, mission).at(-1)!.id
        core.emit(mission, ends('t1', '', status as 'failed', extra))
        await waitFor(() => spent().length === 1)
        expect(rows()).toEqual([asked[0], asked[1], ['turn-end', end]])
        expect(listAgentMessages(db, mission).at(-1)!.id).toBe(row)
        expect(heard('agent_system_row').at(-1)).toMatchObject({ messageId: row, status, code: end.split(' ')[1] })
      })

      it('and goes on saying it of a turn that went on to its end', async () => {
        core.emit(mission, [says('t1', 'opening hours'), ...ends('t1', '', 'completed')])
        await waitFor(() => spent().length === 1)
        expect(rows()).toEqual([asked[0], ['assistant', 'I begin with the opening hours'], asked[2]])
        expect(spent()).toEqual([expect.objectContaining({ id: `core-turn:${mission}:t1`, tokens_in: 100 })])
      })
    })

    it('stopped with something in it that it had not read, which begins nothing: it is one end, of the turn that was seen', async () => {
      core.script = (turn) => [says(turn, 'I begin with the ')]
      const turn = manager.sendMessage(mission, 'Write the guide')
      await waitFor(() => heard('agent_stream').length === 1)
      await later()
      await manager.sendMessage(mission, 'and the prices', { deliveryMode: 'steer', queueId: 'q-2' })
      await waitFor(() => core.requests.filter(({ method }) => method === 'session.send').length === 2)
      const late = (core.requests.filter(({ method }) => method === 'session.send')[1]!.params.input as { inputId: string }).inputId
      manager.abort(mission)
      await waitFor(() => core.journals.get(mission)!.some(({ event }) => event.type === 'turn.completed'))
      core.open = { sessionId: mission, turnId: 't2' }
      core.emit(mission, [{ type: 'input.state', inputId: late, state: 'started' }, { type: 'session.phase', phase: 'turn' }, { type: 'turn.started', turnId: 't2', origin: 'user', inputIds: [late] }])
      await turn
      await waitFor(() => !manager.isBusy(mission))
      expect(rows()).toEqual([['user', 'Write the guide'], ['assistant', 'I begin with the'], ['user', 'and the prices'], ['turn-end', 'stopped stopped']])
      expect(JSON.parse(listAgentMessages(db, mission).at(-1)!.content)).toMatchObject({ turnId: 't1' })
    })

    it('stopped when the next message had cut another one and has said nothing: what that one said is there once', async () => {
      core.script = (turn) => turn === 't1' ? [says(turn, 'I will use red.')] : []
      const turn = manager.sendMessage(mission, 'Pick a colour')
      await waitFor(() => heard('agent_stream').length === 1)
      await later()
      await manager.sendMessage(mission, 'Not red', { deliveryMode: 'steer', interrupt: true, queueId: 'q-2' })
      await waitFor(() => core.open?.turnId === 't2')
      manager.abort(mission)
      await turn
      await waitFor(() => !manager.isBusy(mission))
      expect(rows()).toEqual([['user', 'Pick a colour'], ['assistant', 'I will use red.'], ['user', 'Not red'], ['turn-end', 'stopped stopped']])
    })

    describe.each([
      ['a rule of the rail', 'budget', () => manager.abort(mission, { by: 'budget' })],
      ['another computer, which goes on with the mission', 'other_computer', () => manager.missionLost(mission)],
    ])('cut by %s', (_who, code, cut) => {
      it('says so, and not that the person stopped it', async () => {
        core.script = (turn) => [says(turn, 'I build the calendar')]
        const turn = manager.sendMessage(mission, 'Build it')
        await waitFor(() => heard('agent_stream').length === 1)
        cut()
        await turn
        await waitFor(() => !manager.isBusy(mission))
        expect(rows().slice(1)).toEqual([['assistant', 'I build the calendar'], ['turn-end', `stopped ${code}`]])
      })

      it('says so also of a turn that the agent ran on its own', async () => {
        await ask('Build it', (turn) => [says(turn, 'It is built.'), ...ends(turn, 'It is built.')])
        core.emit(mission, [{ type: 'turn.started', turnId: 'own-1', origin: 'subagent', inputIds: [] }, says('own-1', 'The tests')])
        core.open = { sessionId: mission, turnId: 'own-1' }
        await waitFor(() => manager.isBusy(mission))
        cut()
        expect(await manager.howItStops(mission, 5_000)).toBe('stopped')
        await waitFor(() => !manager.isBusy(mission))
        expect(rows().slice(2)).toEqual([['assistant', 'The tests'], ['turn-end', `stopped ${code}`]])
      })
    })

    it('stopped when Core had just closed it, with all that it had to say: it is one more that ended by itself', async () => {
      core.script = (turn) => [says(turn, 'The guide is ready.')]
      const turn = manager.sendMessage(mission, 'Write the guide')
      await waitFor(() => heard('agent_stream').length === 1)
      core.emit(mission, ends('t1', 'The guide is ready.'))
      manager.abort(mission)
      expect(await manager.howItStops(mission, 5_000)).toBe('over')
      await turn
      await waitFor(() => !manager.isBusy(mission))
      expect([rows(), spent()]).toEqual([[['user', 'Write the guide'], ['assistant', 'The guide is ready.']], [expect.objectContaining({ status: 'success' })]])
      expect(heard('agent_done')).toEqual([expect.objectContaining({ fullText: 'The guide is ready.' })])
    })

    it('cut by the next message of the person: each turn is counted with what it cost, once, and nothing says that it was stopped', async () => {
      core.script = (turn) => turn === 't1' ? [says(turn, 'I will use red.')] : [says(turn, 'Blue, then.'), ...ends(turn)]
      const turn = manager.sendMessage(mission, 'Pick a colour')
      await waitFor(() => heard('agent_stream').length === 1)
      await later()
      await manager.sendMessage(mission, 'Not red', { deliveryMode: 'steer', interrupt: true, queueId: 'q-2' })
      await turn
      await waitFor(() => !manager.isBusy(mission))
      const both = [
        [['user', 'Pick a colour'], ['assistant', 'I will use red.'], ['user', 'Not red'], ['assistant', 'Blue, then.']],
        [expect.objectContaining({ id: `core-turn:${mission}:t1`, status: 'aborted', tokens_in: 100 }), expect.objectContaining({ id: `core-turn:${mission}:t2`, status: 'success', tokens_in: 100 })],
      ]
      expect([rows(), spent()]).toEqual(both)
      await manager.rebuildSessionProjection(mission)
      expect([rows(), spent()]).toEqual(both)
    })

    it('stopped: the time that it says counts from what they wrote, as the one they were watching', async () => {
      core.script = (turn) => [says(turn, 'I will use red.')]
      const turn = manager.sendMessage(mission, 'Pick a colour')
      await waitFor(() => heard('agent_stream').length === 1)
      const watched = manager.conversationLive(mission).startedAt!, began = core.journals.get(mission)!.find(({ event }) => event.type === 'turn.started')!.event.at
      expect(Date.parse(watched)).toBeLessThan(Date.parse(began))
      manager.abort(mission)
      await turn
      await waitFor(() => !manager.isBusy(mission))
      expect(JSON.parse(listAgentMessages(db, mission).at(-1)!.content)).toMatchObject({ kind: 'turn-end', turnId: 't1', startedAt: watched })
    })

    it('stopped after the next message had cut another one: the time that it says is its own', async () => {
      core.script = (turn) => [says(turn, 'I will use '), ...(turn === 't1' ? [says(turn, 'red.')] : [])]
      const turn = manager.sendMessage(mission, 'Pick a colour')
      await waitFor(() => heard('agent_stream').length === 2)
      await later()
      await manager.sendMessage(mission, 'Not red', { deliveryMode: 'steer', interrupt: true, queueId: 'q-2' })
      await waitFor(() => heard('agent_stream').length === 3)
      const watched = manager.conversationLive(mission).startedAt
      manager.abort(mission)
      await turn
      await waitFor(() => !manager.isBusy(mission))
      expect(rows().at(-1)).toEqual(['turn-end', 'stopped stopped'])
      const began = core.journals.get(mission)!.find(({ event }) => event.type === 'turn.started' && event.turnId === 't2')!.event.at
      expect(JSON.parse(listAgentMessages(db, mission).at(-1)!.content)).toMatchObject({ turnId: 't2', startedAt: began })
      expect(watched).toBe(began)
    })

    it.each([
      ['The model is overloaded', 'other', 'The model is overloaded'],
      ['No provider activity before the inactivity limit (600 s)', 'provider_inactivity', undefined],
      ['A tool call produced no provider activity before the tool inactivity limit (1800 s)', 'tool_inactivity', undefined],
    ])('failed (%s): it says so in the conversation, and the window adds nothing of its own', async (error, code, detail) => {
      await ask('Write the guide', (turn) => [says(turn, 'I begin'), ...ends(turn, '', 'failed', { error })])
      expect(rows()).toEqual([['user', 'Write the guide'], ['assistant', 'I begin'], ['turn-end', `failed ${code}`]])
      expect(JSON.parse(listAgentMessages(db, mission).at(-1)!.content).detail).toBe(detail)
      expect(heard('agent_error')).toEqual([expect.objectContaining({ error, stored: true })])
      expect(heard('agent_system_row').map(({ kind }) => kind)).toEqual(['turn-end'])
    })

    describe('failed, with what the provider said last', () => {
      const OVERLOADED = 'API Error: 529 Overloaded. This is a server-side issue, usually temporary — try again in a moment.'
      const LOST = 'API Error: Connection refused — a firewall or proxy may be blocking it (ECONNREFUSED)'
      const told = () => JSON.parse(listAgentMessages(db, mission).at(-1)!.content) as Record<string, unknown>

      it('as Core types it, in the conversation and to whoever is looking', async () => {
        await ask('Write the guide', (turn) => [says(turn, 'I begin'), ...ends(turn, 'I begin', 'failed', { error: 'Provider process exited (code 1)', failure: { kind: 'signed_out', said: 'Not logged in · Please run /login' } })])
        expect(rows()).toEqual([['user', 'Write the guide'], ['assistant', 'I begin'], ['turn-end', 'failed signed_out']])
        expect(told()).toMatchObject({ provider: 'claude', detail: 'Not logged in · Please run /login' })
        expect(heard('agent_error')).toEqual([expect.objectContaining({ code: 'signed_out', provider: 'claude', error: 'Not logged in · Please run /login', stored: true })])
      })

      it('and never as said by the agent, when Core gives it so too', async () => {
        await ask('Write the guide', (turn) => [says(turn, OVERLOADED.slice(0, 6)), says(turn, OVERLOADED.slice(6)), ...ends(turn, OVERLOADED, 'failed', { error: OVERLOADED, failure: { kind: 'provider_unavailable', network: false } })])
        expect(rows()).toEqual([['user', 'Write the guide'], ['turn-end', 'failed service_down']])
        expect(told().detail).toBe(OVERLOADED)
        expect(heard('agent_message_withdrawn')).toEqual([expect.objectContaining({ conversationId: mission, turnId: 't1', origin: 'user', messageId: heard('agent_stream')[0]!.messageId })])
        // Right after something that the agent did say, which stays.
        await ask('Go on', (turn) => [says(turn, 'I begin with the hours.'), says(turn, `\n\n${OVERLOADED}`), ...ends(turn, OVERLOADED, 'failed', { error: OVERLOADED })])
        expect(rows().slice(2)).toEqual([['user', 'Go on'], ['assistant', 'I begin with the hours.'], ['turn-end', 'failed service_down']])
      })

      it('for the network: its own card says it, and nothing else does', async () => {
        manager.setNetworkProbe(async () => 'down')
        await ask('Write the guide', (turn) => [says(turn, LOST), ...ends(turn, LOST, 'failed', { error: LOST, failure: { kind: 'provider_unavailable', network: true } })])
        expect(rows()).toEqual([['user', 'Write the guide'], ['mission-network-wait', 'lost undefined']])
        expect(told().reason).toBe(LOST)
        expect(heard('agent_error')).toEqual([expect.objectContaining({ code: 'no_network', provider: 'claude', error: LOST, card: true })])
      })

      describe('while the limit of the provider is known to be used up', () => {
        const store = () => createQuotaStore({ timers: realTimers })
        let quota: ReturnType<typeof store>
        beforeEach(() => { quota = store(); bindQuotaStore(quota) })
        afterEach(() => { bindQuotaStore(null); quota.dispose() })

        it('for that limit: its own card says it, also in words that only Core knows', async () => {
          const said = "API Error: Request rejected (429) · This request would exceed your organization's rate limit of 50 requests per minute."
          await ask('Write the guide', (turn) => [says(turn, said), ...ends(turn, said, 'failed', { error: said, failure: { kind: 'limit' } })])
          expect(rows()).toEqual([['user', 'Write the guide'], ['usage-limit', 'undefined undefined']])
          expect(told()).toMatchObject({ provider: 'claude', message: said })
          expect(heard('agent_error')).toEqual([expect.objectContaining({ code: 'limit', provider: 'claude', card: true })])
          expect(quota.view('claude')?.level).toBe('rejected')
        })

        it('for something else that Core knows: it is not taken for the limit', async () => {
          await ask('Write the guide', (turn) => ends(turn, '', 'failed', { error: "You've hit your session limit", failure: { kind: 'limit' } }))
          await ask('And now?', (turn) => ends(turn, '', 'failed', { error: 'Login expired', failure: { kind: 'signed_out' } }))
          expect(rows().slice(2)).toEqual([['user', 'And now?'], ['turn-end', 'failed signed_out']])
        })
      })

      it.each([
        ['there: it does not start', true, undefined, 'not_started', undefined],
        ['not there', false, undefined, 'not_installed', undefined],
        ['there, and says why it does not start', false, { kind: 'not_started', said: "error: unknown option '--made-up'" }, 'not_started', "error: unknown option '--made-up'"],
      ] as const)('before the turn could begin, with the program of the provider %s', async (_how, isThere, failure, code, detail) => {
        vi.mocked(binaryOnPathAsync).mockResolvedValue(isThere)
        core.starts = false
        const turn = manager.sendMessage(mission, 'Write the guide')
        await waitFor(() => core.requests.some(({ method }) => method === 'session.send'))
        const { inputId } = core.requests.find(({ method }) => method === 'session.send')!.params.input as { inputId: string }
        core.emit(mission, [{ type: 'input.state', inputId, state: 'interrupted', reason: 'crashed', ...(failure ? { failure } : {}) }])
        await turn
        await waitFor(() => !manager.isBusy(mission))
        expect(rows()).toEqual([['user', 'Write the guide'], ['turn-end', `failed ${code}`]])
        expect(told()).toMatchObject({ provider: 'claude' })
        expect(told().detail).toBe(detail)
      })

      it('without its secrets, nor where the home of the person is', async () => {
        const error = `Incorrect API key provided: sk-ant-api03-abcdefghijklmnopqrstuvwxyz012345, read from ${os.homedir()}/.made-up/auth.json`
        await ask('Write the guide', (turn) => ends(turn, '', 'failed', { error }))
        const clean = 'Incorrect API key provided: ***, read from ~/.made-up/auth.json'
        expect([told().detail, heard('agent_error')[0]!.error]).toEqual([clean, clean])
      })
    })

    it('never begun: that its program could not be started, and not a word of Core', async () => {
      const send = core.request.bind(core)
      core.request = (async (method: string, params: Record<string, unknown> = {}) => {
        if (method !== 'session.send') return send(method, params)
        // As Core tells it when the provider's process has gone.
        core.emit(mission, [{ type: 'input.state', inputId: (params.input as { inputId: string }).inputId, state: 'interrupted', reason: 'delivery_failed' }])
        throw new SessionRequestError('Could not deliver input: Claude input is closed', { code: 'internal', retryable: false })
      }) as typeof core.request
      await ask('Write the guide', () => [])
      expect(rows()).toEqual([['user', 'Write the guide'], ['turn-end', 'failed not_started']])
      expect(JSON.parse(listAgentMessages(db, mission).at(-1)!.content)).not.toHaveProperty('detail')
      expect(JSON.stringify([rows(), heard('agent_error')])).not.toContain('delivery_failed')
      expect(lastTurnFailure(db, mission, '')).toEqual({ code: 'notStarted', said: '' })
    })

    it.each([
      ['its provider asks for a session', { error: 'Invalid API key · Please run /login' }, { code: 'signin', said: 'Invalid API key · Please run /login' }],
      ['the same, in words that only Core knows', { error: 'Session needed', failure: { kind: 'signed_out' } }, { code: 'signin', said: 'Session needed' }],
      ['its program is not here', { error: 'Provider process exited (code 127)', failure: { kind: 'not_installed' } }, { code: 'notStarted', said: '' }],
      ['its program ends in the middle', { error: 'Provider process exited (code 1)', failure: { kind: 'exited', said: 'Out of memory' } }, { code: 'failed', said: 'Out of memory' }],
      ['it says anything else', { error: 'The model does not exist' }, { code: 'failed', said: 'The model does not exist' }],
      ['nothing was said', { error: 'No provider activity before the inactivity limit (600 s)' }, { code: 'silent', said: '' }],
      ['a tool of its work took too long', { error: 'A tool call produced no provider activity before the tool inactivity limit (1800 s)' }, null],
      ['it is the network, which is waited for', { error: 'Connection error.', failure: { kind: 'provider_unavailable', network: true } }, null],
    ])('is known by why to whoever has to go on without the person: %s', async (_what, extra, failure) => {
      manager.setNetworkProbe(async () => 'down')
      await ask('Write the guide', (turn) => ends(turn, '', 'failed', extra))
      expect(lastTurnFailure(db, mission, '')).toEqual(failure)
      // What came before the moment that is asked about is not of it.
      expect(lastTurnFailure(db, mission, '9999')).toBeNull()
    })

    it('is forgotten with the next one that ends well', async () => {
      await ask('Write the guide', (turn) => ends(turn, '', 'failed', { error: 'The model does not exist' }))
      expect(lastTurnFailure(db, mission, '')).not.toBeNull()
      await ask('And now?', (turn) => [says(turn, 'Written.'), ...ends(turn)])
      expect(lastTurnFailure(db, mission, '')).toBeNull()
    })

    it('without a word: that there was no answer', async () => {
      await ask('Write the guide', (turn) => ends(turn))
      expect([rows(), spent()]).toEqual([[['user', 'Write the guide'], ['turn-end', 'failed no_answer']], [expect.objectContaining({ status: 'failed', tokens_in: 100 })]])
    })

    it('one that the agent ran on its own: only when it failed or was stopped', async () => {
      await ask('Go', (turn) => [says(turn, 'Done.'), ...ends(turn)])
      core.emit(mission, [{ type: 'turn.started', turnId: 'own-1', origin: 'subagent', inputIds: [] }, says('own-1', 'The tests '), ...ends('own-1', '', 'failed', { error: 'The model is overloaded' })])
      await waitFor(() => rows().at(-1)![0] === 'turn-end')
      expect(rows().slice(2)).toEqual([['assistant', 'The tests'], ['turn-end', 'failed other']])
      core.emit(mission, [{ type: 'turn.started', turnId: 'own-2', origin: 'subagent', inputIds: [] }, says('own-2', 'They pass.'), ...ends('own-2')])
      await waitFor(() => heard('agent_turn_done').length === 2)
      expect(rows().slice(4)).toEqual([['assistant', 'They pass.']])
      core.emit(mission, [{ type: 'turn.started', turnId: 'own-4', origin: 'subagent', inputIds: [] }, ...ends('own-4', '', 'failed', { error: 'Login expired', failure: { kind: 'signed_out' } })])
      await waitFor(() => rows().at(-1)![0] === 'turn-end')
      expect(rows().slice(5)).toEqual([['turn-end', 'failed signed_out']])
      expect(spent()).toHaveLength(4)
      // Core ends by itself one that has worked for too long with nobody there: the person has not stopped it.
      const error = 'Stopped at the background time limit after the grace period'
      core.emit(mission, [{ type: 'turn.started', turnId: 'own-3', origin: 'subagent', inputIds: [] }, says('own-3', 'I go on'), { type: 'turn.completed', turnId: 'own-3', status: 'stopped', text: '', usage, error }])
      await waitFor(() => rows().length === 8)
      expect(rows().at(-1)).toEqual(['turn-end', 'stopped other'])
      expect(JSON.parse(listAgentMessages(db, mission).at(-1)!.content).detail).toBe(error)
    })
  })

  describe('after a restart', () => {
    /** The app falls: Core ends with it and, when it starts again, closes by itself what was running. */
    const falls = async (closing: (turnId: string) => Body[]): Promise<void> => {
      const { open, journals } = core
      core.onEvent = () => () => {}
      await manager.shutdown()
      core = new FakeCore(journals)
      if (open) core.emit(open.sessionId, closing(open.turnId))
      told.length = 0
    }
    const interrupted = (turnId: string): Body[] => [{ type: 'turn.completed', turnId, status: 'interrupted', text: '', usage: nothing }, { type: 'session.phase', phase: 'idle' }]

    it('what the agent was saying is there, at its time, and that Specrails was closed on it: once, and nothing is counted that Core did not measure', async () => {
      core.script = (turn) => [says(turn, 'I look at it.'), ...reads(turn, 'a', 'a.ts'), says(turn, 'The rule is ')]
      void manager.sendMessage(mission, 'Why does it fail?')
      await waitFor(() => heard('agent_stream').length === 2)
      const open = heard('agent_stream')[1]!
      await falls(interrupted)
      expect(rows()).toEqual([['user', 'Why does it fail?'], ['assistant', 'I look at it.'], ['turn-work', 'read 1']])
      start()
      await waitFor(() => rows().some(([kind]) => kind === 'turn-end'))
      const whole = [['user', 'Why does it fail?'], ['assistant', 'I look at it.'], ['turn-work', 'read 1'], ['assistant', 'The rule is'], ['turn-end', 'interrupted closed']]
      expect(rows()).toEqual(whole)
      const row = listAgentMessages(db, mission)[3]!
      expect(row.id).toBe(open.messageId)
      expect(Date.parse(`${row.created_at.replace(' ', 'T')}Z`)).toBe(Date.parse(String(open.startedAt)))
      expect([spent(), heard('agent_turn_done'), manager.conversationLive(mission)]).toEqual([[], [], expect.objectContaining({ isStreaming: false, turn: null, background: null })])
      // Another restart finds nothing left to say.
      await falls(() => [])
      start()
      await new Promise((resolve) => setTimeout(resolve, 60))
      expect(rows()).toEqual(whole)
    })

    it('whoever reads the mission as soon as the app is back gets it whole', async () => {
      core.script = (turn) => [says(turn, 'I look at it.'), ...reads(turn, 'a', 'a.ts'), says(turn, 'The rule is ')]
      void manager.sendMessage(mission, 'Why does it fail?')
      await waitFor(() => heard('agent_stream').length === 2)
      await falls(interrupted)
      start()
      const { body } = await request(express().use(createAgentChatRouter({ manager, desktopDb: db }))).get(`/conversations/${mission}`)
      expect(body.messages.map(({ role, content }: { role: string; content: string }) => (role === 'system' ? JSON.parse(content).kind : content)))
        .toEqual(['Why does it fail?', 'I look at it.', 'turn-work', 'The rule is', 'turn-end'])
    })

    it('a turn that ended while nobody was looking is there whole, with what it cost', async () => {
      core.script = (turn) => [says(turn, 'I look at it.')]
      void manager.sendMessage(mission, 'Why does it fail?')
      await waitFor(() => heard('agent_stream').length === 1)
      await falls((turnId) => [...reads(turnId, 'a', 'a.ts'), says(turnId, 'It is the rule.'), ...ends(turnId)])
      start()
      await waitFor(() => rows().length === 4)
      expect(rows()).toEqual([['user', 'Why does it fail?'], ['assistant', 'I look at it.'], ['turn-work', 'read 1'], ['assistant', 'It is the rule.']])
      await waitFor(() => spent().length === 1)
      expect(spent()).toEqual([expect.objectContaining({ id: `core-turn:${mission}:t1`, status: 'success', tokens_in: 100 })])
    })

    it.each([
      ['while the next one ran', true],
      ['before anybody heard that it was cut', false],
    ])('of a turn that the next message had cut, what it cost is counted, and only the next one says that Specrails was closed: %s', async (_when, isHeard) => {
      core.script = (turn) => turn === 't1' ? [says(turn, 'I will use red.')] : [says(turn, 'Blue, ')]
      void manager.sendMessage(mission, 'Pick a colour')
      await waitFor(() => heard('agent_stream').length === 1)
      await later()
      if (isHeard) {
        void manager.sendMessage(mission, 'Not red', { deliveryMode: 'steer', interrupt: true, queueId: 'q-2' })
        await waitFor(() => heard('agent_stream').length === 2)
        await falls(interrupted)
      } else {
        await falls((turnId) => [
          { type: 'input.accepted', inputId: 'i2', delivery: 'interrupt', text: 'Not red' }, { type: 'turn.completed', turnId, status: 'interrupted', text: 'I will use red.', usage },
          { type: 'turn.started', turnId: 't2', origin: 'user', inputIds: ['i2'] }, says('t2', 'Blue, '), ...interrupted('t2'),
        ])
      }
      start()
      await waitFor(() => rows().at(-1)![0] === 'turn-end')
      expect(rows().filter(([role]) => role !== 'user')).toEqual([['assistant', 'I will use red.'], ['assistant', 'Blue,'], ['turn-end', 'interrupted closed']])
      expect(spent()).toEqual([expect.objectContaining({ id: `core-turn:${mission}:t1`, status: 'aborted', tokens_in: 100 })])
    })

    it('one in use on another computer, or in the trash, is left alone', async () => {
      core.script = (turn) => [says(turn, 'I look at it.')]
      void manager.sendMessage(mission, 'Why does it fail?')
      await waitFor(() => heard('agent_stream').length === 1)
      await falls(interrupted)
      db.prepare("UPDATE agent_conversations SET deleted_at = datetime('now') WHERE id = ?").run(mission)
      start()
      await new Promise((resolve) => setTimeout(resolve, 60))
      expect([rows(), core.requests]).toEqual([[['user', 'Why does it fail?']], []])
    })
  })

  describe('read again from the journal', () => {
    it('are the same ones, with the same ids, and nothing is counted twice', async () => {
      await ask('Check it', (turn) => [says(turn, 'I look.'), ...reads(turn, 'a', 'a.ts'), { type: 'turn.image', turnId: turn, imageId: 'i1', path: '/g/a.png', mimeType: 'image/png' }, says(turn, 'Fine.'), ...ends(turn)])
      core.emit(mission, [{ type: 'turn.started', turnId: 'own-1', origin: 'subagent', inputIds: [] }, says('own-1', 'All good.'), ...ends('own-1')])
      await waitFor(() => heard('agent_turn_done').length === 1)
      const before = [listAgentMessages(db, mission), spent()]
      expect(spent()).toHaveLength(2)
      await manager.rebuildSessionProjection(mission)
      expect([listAgentMessages(db, mission), spent()]).toEqual(before)
    })

    it('those of before, one for each whole turn, are left as they are', async () => {
      await ask('Check it', (turn) => [says(turn, 'I look.'), ...reads(turn, 'a', 'a.ts'), says(turn, 'Fine.'), ...ends(turn)])
      // As an older version wrote it: one row, in whole seconds.
      db.prepare("DELETE FROM agent_messages WHERE conversation_id = ? AND role <> 'user'").run(mission)
      db.prepare("UPDATE agent_messages SET created_at = datetime('now')").run()
      db.prepare("INSERT INTO agent_messages (id, conversation_id, role, content, core_turn_id) VALUES ('old', ?, 'assistant', 'I look.\n\nFine.', 't1')").run(mission)
      db.prepare('UPDATE agent_session_cursors SET transcript_seq = last_seq').run()
      await manager.rebuildSessionProjection(mission)
      const old = [['user', 'Check it'], ['assistant', 'I look.\n\nFine.']]
      expect([rows(), spent()]).toEqual([old, [expect.anything()]])
      await ask('And now?', (turn) => [says(turn, 'Still fine.'), ...ends(turn)])
      expect(rows()).toEqual([...old, ['user', 'And now?'], ['assistant', 'Still fine.']])
    })

    it('what an older version counted in one, a turn and the one that the next message had cut, is not counted again', async () => {
      core.script = (turn) => turn === 't1' ? [says(turn, 'I will use red.')] : [says(turn, 'Blue, then.'), ...ends(turn)]
      const turn = manager.sendMessage(mission, 'Pick a colour')
      await waitFor(() => heard('agent_stream').length === 1)
      await later()
      await manager.sendMessage(mission, 'Not red', { deliveryMode: 'steer', interrupt: true, queueId: 'q-2' })
      await turn
      await waitFor(() => !manager.isBusy(mission))
      db.prepare("DELETE FROM agent_messages WHERE core_turn_id = 't1'").run()
      db.prepare('DELETE FROM agent_invocations WHERE id = ?').run(`core-turn:${mission}:t1`)
      db.prepare("UPDATE agent_invocations SET id = 'old', tokens_in = 200").run()
      db.prepare('UPDATE agent_session_cursors SET transcript_seq = last_seq').run()
      await manager.rebuildSessionProjection(mission)
      expect(spent()).toEqual([expect.objectContaining({ id: 'old', tokens_in: 200 })])
    })

    it('a mission that comes back to this computer does not get beside its messages what its session had said', async () => {
      await ask('Check it', (turn) => [says(turn, 'I look.'), ...ends(turn)])
      // Deleted here and brought back: its rows came with it, its cursor did not.
      db.prepare('DELETE FROM agent_session_cursors').run()
      db.prepare("UPDATE agent_messages SET id = 'came-' || rowid WHERE conversation_id = ? AND role = 'assistant'").run(mission)
      await manager.shutdown()
      core = new FakeCore(core.journals)
      start()
      await ask('And now?', (turn) => [says(turn, 'Still fine.'), ...ends(turn)])
      expect(rows()).toEqual([['user', 'Check it'], ['assistant', 'I look.'], ['user', 'And now?'], ['assistant', 'Still fine.']])
      expect(getSessionCursor(db, mission)!.transcriptSeq).toBeGreaterThan(0)
    })
  })
})
