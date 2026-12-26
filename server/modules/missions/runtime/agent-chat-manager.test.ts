import { buildOperatorSystemPrompt } from './agent-operator-prompt'
// These fixtures exercise the CLI/MCP fallback; native protocols have dedicated integration suites.
vi.mock('../../../providers/live-session', () => ({ nativeLiveSessionRunner: () => undefined }))

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { EventEmitter } from 'events'
import { Readable } from 'stream'

// Mock child_process before importing anything that spawns. On POSIX the
// spawnCli wrapper calls child_process.spawn directly, so this intercepts the
// real CLI launch (mirrors chat-manager.test.ts).
vi.mock('child_process', () => ({
  spawn: vi.fn(),
  execSync: vi.fn(),
  execFileSync: vi.fn(),
  execFile: vi.fn(),
}))

vi.mock('tree-kill', () => ({ default: vi.fn() }))

// The agent turn's peripheral wiring (cwd materialisation and MCP config) is
// stubbed so cost-accounting tests touch no real filesystem / ~/.specrails.
const agentCwdMocks = vi.hoisted(() => ({
  ensureGlobal: vi.fn(() => '/tmp/agent-cwd-test'),
  ensureConversation: vi.fn((conversationId: string) => `/tmp/agent-cwd-test/conversations/${conversationId}`),
  ensureProject: vi.fn((projectId: string, _prompt?: string) => `/tmp/agent-cwd-test/projects/${projectId}`),
}))
vi.mock('./agent-cwd-manager', () => ({
  ensureAgentCwd: agentCwdMocks.ensureGlobal,
  ensureAgentConversationCwd: agentCwdMocks.ensureConversation,
  ensureAgentProjectCwd: agentCwdMocks.ensureProject,
}))
const agentMcpMocks = vi.hoisted(() => ({
  prepare: vi.fn((_opts: unknown) => ({ extraArgs: [] as string[], env: {} })),
  removeCapabilityFile: vi.fn(),
}))
vi.mock('../../../agent-mcp-config', () => ({
  prepareAgentMcp: agentMcpMocks.prepare,
  removeAgentCapabilityFile: agentMcpMocks.removeCapabilityFile,
}))
vi.mock('../../../attachment-manager', () => ({
  attachmentManager: { getClaudeArgsAgent: vi.fn(async () => ({ textBlocks: [], imagePaths: [] })), getAgentMeta: vi.fn(() => null) },
  USER_ATTACHMENT_SYSTEM_NOTE: 'note',
}))

import { spawn as mockSpawn } from 'child_process'
import treeKill from 'tree-kill'
import { attachmentManager } from '../../../attachment-manager'
import { AgentChatManager, sanitizeAgentTitle } from './agent-chat-manager'
import { MissionCoreSessions } from './mission-core-sessions'
import { bindTurnNews } from './turn-news'
import { bindQuotaStore } from '../../provider-quota/runtime/quota-reports'
import { createQuotaStore, realTimers } from '../../provider-quota/runtime/quota-store'
import type { SessionHostRegistry } from '../../agent-sessions/runtime/session-host-registry'
import { addProject, initDesktopDb, setMissionAgentInstructions } from '../../../desktop-db'
import fs from 'node:fs'
import os from 'node:os'
import nodePath from 'node:path'
import { getAdapter } from '../../../providers'
import {
  archiveAgentConversation,
  unarchiveAgentConversation,
  createAgentConversation,
  copyAgentHistory,
  getAgentConversation,
  updateAgentConversation,
  addAgentMessage,
  listAgentMessages,
  setAgentConversationContextUsage,
} from '../../agents/runtime/agent-store'
import type { DbInstance } from '../../../db'
import type { WsMessage } from '../../../types'
import { _resetAgentCapabilitiesForTest, verifyAgentCapability } from '../../../mcp/agent-capability'
import { getAgentInput } from './agent-input-store'
import { ensureSessionCursor, getSessionCursor, setResidentState } from './agent-session-store'

beforeEach(() => {
  vi.spyOn(process, 'kill').mockImplementation(() => true)
})

afterEach(() => {
  vi.restoreAllMocks()
})

function createMockChildProcess(): any {
  const child = new EventEmitter() as any
  child.stdout = new Readable({ read() {} })
  child.stderr = new Readable({ read() {} })
  child.pid = 51000
  child.kill = vi.fn()
  return child
}

// Configures the NEXT spawn to stream `lines` then close with `code`.
function primeTurn(lines: string[], code = 0): void {
  ;(mockSpawn as unknown as ReturnType<typeof vi.fn>).mockImplementationOnce(() => {
    const child = createMockChildProcess()
    setImmediate(() => {
      for (const l of lines) child.stdout.push(l + '\n')
      child.stdout.push(null)
      setImmediate(() => child.emit('close', code))
    })
    return child
  })
}

function assistantLine(text: string, usage?: Record<string, number>, model = 'claude-sonnet-4'): string {
  return JSON.stringify({
    type: 'assistant',
    message: { id: 'm1', model, content: [{ type: 'text', text }], ...(usage ? { usage } : {}) },
  })
}

function resultLine(fields: Record<string, unknown>): string {
  return JSON.stringify({ type: 'result', ...fields })
}

function broadcastsOfType(broadcast: ReturnType<typeof vi.fn<(msg: WsMessage) => void>>, type: string) {
  return broadcast.mock.calls
    .map((args) => args[0] as unknown as Record<string, unknown>)
    .filter((m) => m.type === type)
}

describe('AgentChatManager context snapshot on an in-place renewal', () => {
  it('clears the conversation\'s snapshot when the mission\'s own session renews in place, never for an Intent\'s', () => {
    const db = initDesktopDb(':memory:')
    const broadcast = vi.fn<(msg: WsMessage) => void>()
    const mgr = new AgentChatManager(broadcast, db, 4200)
    let observer: { onFreshProvider?: (conversationId: string, coreSessionId: string, outcome: 'applied' | 'superseded' | 'dropped') => void } = {}
    mgr.setCoreSessions({ setObserver: (o: typeof observer) => { observer = o } } as any)
    const conversation = createAgentConversation(db, { provider: 'claude', model: 'opus' })
    const snapshot = { provider: 'claude', model: 'claude-opus-5-5', usedTokens: 800_000, windowTokens: 1_000_000, percent: 80, source: 'response' as const, measuredAt: '2026-12-13T10:00:00.000Z' }
    const stored = () => getAgentConversation(db, conversation.id)?.contextUsage ?? null

    setAgentConversationContextUsage(db, conversation.id, snapshot)
    observer.onFreshProvider?.(conversation.id, 'flow:f1:g2', 'applied')
    expect(stored()).toMatchObject({ usedTokens: 800_000 })
    observer.onFreshProvider?.(conversation.id, conversation.id, 'superseded')
    expect(stored()).toMatchObject({ usedTokens: 800_000 })
    observer.onFreshProvider?.(conversation.id, conversation.id, 'applied')
    expect(stored()).toBeNull()
    expect(broadcast).toHaveBeenCalledWith(expect.objectContaining({ type: 'agent_context_usage', conversationId: conversation.id, contextUsage: null }))
    mgr.dispose?.()
  })
})

describe('AgentChatManager cost accounting (HIGH-3)', () => {
  let db: DbInstance
  let broadcast: ReturnType<typeof vi.fn<(msg: WsMessage) => void>>
  let mgr: AgentChatManager

  beforeEach(() => {
    vi.clearAllMocks()
    _resetAgentCapabilitiesForTest()
    db = initDesktopDb(':memory:')
    broadcast = vi.fn()
    mgr = new AgentChatManager(broadcast, db, 4200)
  })

  it('[spec:mission-resources/server-recording-persists-bounded-mission-history] filters live desktop and Core turns by pinned project for resource recording', () => {
    const first = createAgentConversation(db, { pinnedProjectId: 'p1' })
    const second = createAgentConversation(db, { pinnedProjectId: 'p2' })
    const unpinned = createAgentConversation(db)
    const core = createAgentConversation(db, { pinnedProjectId: 'p1' })
    const active = (mgr as any)._active as Map<string, unknown>
    active.set(first.id, { pid: 10 })
    active.set(second.id, { pid: 11 })
    active.set(unpinned.id, { pid: 12 })
    mgr.setCoreSessions({ activeConversationIds: () => [core.id, first.id] } as any)
    expect(mgr.activeConversationIds('p1')).toEqual([first.id, core.id])
    expect(mgr.activeConversationIds('p2')).toEqual([second.id])
    expect(mgr.activeConversationIds('missing')).toEqual([])
    expect(mgr.activeConversationIds()).toHaveLength(4)
    updateAgentConversation(db, first.id, { pinned_project_id: 'p2' })
    expect(mgr.activeConversationIds('p1')).toEqual([core.id])
    expect(mgr.activeConversationIds('p2')).toEqual([first.id, second.id])
  })

  function rows() {
    return db.prepare('SELECT * FROM agent_invocations ORDER BY started_at ASC').all() as Array<Record<string, unknown>>
  }

  it('[spec:agent-attachments/attachment-fold-into-the-turn] seeds copied fork attachments into a fresh session without reattaching them to the new user message', async () => {
    const source = createAgentConversation(db)
    const historical = addAgentMessage(db, { conversationId: source.id, role: 'user', content: 'Earlier requirement', attachmentIds: ['old-file'] })
    const interrupted = addAgentMessage(db, { conversationId: source.id, role: 'user', content: 'Unfinished', attachmentIds: ['undelivered-file'] })
    // A picture that the agent showed by its path is in the project: it is not sent to it again.
    const shown = addAgentMessage(db, { conversationId: source.id, role: 'assistant', content: '![Now](docs/now.png)', attachmentIds: ['shown-file'] })
    vi.mocked(attachmentManager.getAgentMeta).mockImplementation((_id, file) => file === 'shown-file' ? { writtenAs: 'docs/now.png' } as ReturnType<typeof attachmentManager.getAgentMeta> : null)
    const fork = createAgentConversation(db, { forkSource: { conversationId: source.id, messageId: historical.id, title: 'Original' } })
    updateAgentConversation(db, fork.id, { title: 'Fork' })
    copyAgentHistory(db, fork.id, [historical, { ...interrupted, delivery_status: 'interrupted' }, shown])
    vi.mocked(attachmentManager.getClaudeArgsAgent).mockResolvedValueOnce({ textBlocks: ['copied file contents'], imagePaths: [] })
    primeTurn([assistantLine('Understood'), resultLine({ session_id: 'fork-native-session' })])
    await mgr.sendMessage(fork.id, 'Selected text')
    expect(attachmentManager.getClaudeArgsAgent).toHaveBeenCalledExactlyOnceWith(fork.id, ['old-file'])
    const args = vi.mocked(mockSpawn).mock.calls[0][1] as string[]
    const prompt = args[args.indexOf('-p') + 1]
    expect(prompt).toContain('Earlier requirement')
    expect(prompt).toContain('copied file contents')
    expect(prompt).not.toContain('Unfinished')
    expect(listAgentMessages(db, fork.id).find(message => message.content === 'Selected text')?.attachment_ids).toEqual([])
    vi.mocked(attachmentManager.getClaudeArgsAgent).mockClear()
    primeTurn([assistantLine('Continued'), resultLine({ session_id: 'fork-native-session' })])
    await mgr.sendMessage(fork.id, 'Next question')
    expect(attachmentManager.getClaudeArgsAgent).not.toHaveBeenCalled()
  })

  it('[provider-quota] a usage-limit refusal leaves a usage-limit row with the reset, observes the quota, and the person can schedule one continue', async () => {
    const conv = createAgentConversation(db)
    const store = createQuotaStore({ timers: realTimers })
    bindQuotaStore(store)
    try {
      const reset = Math.floor(Date.now() / 1000) + 7_200
      primeTurn([
        JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: reset, rateLimitType: 'five_hour', unifiedWindows: { five_hour: { utilization: 1, resetsAt: reset } } } }),
        resultLine({ subtype: 'success', is_error: true, result: "You've hit your session limit · resets 3am (Europe/Madrid)", session_id: 's' }),
      ], 1)
      await mgr.sendMessage(conv.id, 'Go on')
      const resumeAt = new Date(reset * 1000).toISOString()
      const row = listAgentMessages(db, conv.id).filter((m) => m.role === 'system').map((m) => JSON.parse(m.content)).find((c) => c.kind === 'usage-limit')
      // The typed report (streamed in the turn) names the exact reset; the prose is only a fallback.
      expect(row).toMatchObject({ kind: 'usage-limit', provider: 'claude', resumeAt })
      expect(broadcastsOfType(broadcast, 'agent_system_row').some((m) => m.kind === 'usage-limit')).toBe(true)
      expect(broadcastsOfType(broadcast, 'agent_error').at(-1)).toMatchObject({ code: 'limit', provider: 'claude', card: true })
      expect(store.view('claude')).toMatchObject({ level: 'rejected', rejectedUntil: resumeAt })
      // Offered, never automatic: nothing is scheduled until the person asks.
      expect(mgr.limitContinueAt(conv.id)).toBeNull()
      expect(mgr.scheduleLimitContinue(conv.id, resumeAt)).toEqual({ at: resumeAt })
      expect(mgr.limitContinueAt(conv.id)).toBe(resumeAt)
      expect(mgr.scheduleLimitContinue(conv.id, null)).toEqual({ at: null })
      expect(mgr.limitContinueAt(conv.id)).toBeNull()
    } finally {
      bindQuotaStore(null)
      store.dispose()
    }
  })

  it('says when a mission starts working and when it is really free: a client that re-reads it then sees what it was told', async () => {
    const conv = createAgentConversation(db)
    const seen: Array<{ live: unknown; streaming: boolean }> = []
    broadcast.mockImplementation((msg) => {
      if ((msg as { type: string }).type === 'agent_live') seen.push({ live: (msg as unknown as { live: unknown }).live, streaming: mgr.conversationLive(conv.id).isStreaming })
    })
    primeTurn([assistantLine('Done'), resultLine({ session_id: 's' })])
    await mgr.sendMessage(conv.id, 'Go')
    expect(seen[0]).toMatchObject({ live: true })
    expect(seen.at(-1)).toEqual({ live: false, streaming: false })
  })

  it('a decision on one of a message\'s cards reaches the other clients with the message\'s decisions', () => {
    const conv = createAgentConversation(db)
    const message = addAgentMessage(db, { conversationId: conv.id, role: 'assistant', content: 'Here is the spec.' })
    mgr.announceMessageUpdated(conv.id, message.id)
    expect(broadcastsOfType(broadcast, 'agent_message_updated')).toEqual([
      expect.objectContaining({ conversationId: conv.id, messageId: message.id, intents: message.intents ?? [] }),
    ])
  })

  it('refuses archived admission before creating input or message rows and allows it after restore', async () => {
    const conv = createAgentConversation(db)
    updateAgentConversation(db, conv.id, { title: 'Existing mission' })
    archiveAgentConversation(db, conv.id)
    expect(() => mgr.sendMessage(conv.id, 'blocked', { queueId: 'blocked' })).toThrow('Restore this archived mission before sending messages.')
    expect(getAgentInput(db, conv.id, 'blocked')).toBeUndefined()
    expect(listAgentMessages(db, conv.id)).toEqual([])
    expect(mockSpawn).not.toHaveBeenCalled()
    unarchiveAgentConversation(db, conv.id)
    primeTurn([assistantLine('Restored.'), resultLine({ session_id: 'restored-session' })])
    await mgr.sendMessage(conv.id, 'allowed', { queueId: 'allowed' })
    expect(getAgentInput(db, conv.id, 'allowed')).toBeDefined()
    expect(mockSpawn).toHaveBeenCalledOnce()
  })

  it('announces remote mission creation and direct input once, with its canonical message ID', async () => {
    const conv = createAgentConversation(db, { provider: 'claude' })
    mgr.notifyConversationCreated(conv.id)
    expect(broadcastsOfType(broadcast, 'agent_conversation_created')).toEqual([
      expect.objectContaining({ conversationId: conv.id }),
    ])
    primeTurn([assistantLine('Done.'), resultLine({ session_id: 'sync-session' })])
    await mgr.sendMessage(conv.id, 'from Companion', { queueId: 'mobile-first' })
    await mgr.sendMessage(conv.id, 'from Companion', { queueId: 'mobile-first' })
    const events = broadcastsOfType(broadcast, 'agent_input_started')
    expect(events).toHaveLength(1)
    const saved = listAgentMessages(db, conv.id).find(row => row.role === 'user')!
    expect(events[0]).toMatchObject({ conversationId: conv.id, messageId: saved.id, text: 'from Companion', queueId: 'mobile-first' })
  })

  it('reports MCP preparation failure before spawning a paid tool-less agent', async () => {
    const conv = createAgentConversation(db, { provider: 'claude' })
    agentMcpMocks.prepare.mockImplementationOnce(() => { throw new Error('MCP bridge missing') })
    await mgr.sendMessage(conv.id, 'inspect the project')
    expect(mockSpawn).not.toHaveBeenCalled()
    expect(rows()).toHaveLength(0)
    expect(broadcastsOfType(broadcast, 'agent_error')[0].error).toContain('could not prepare its MCP tools')
    expect(agentMcpMocks.removeCapabilityFile).toHaveBeenCalledWith(conv.id, expect.any(String))
  })

  it('keeps what the agent says before and after a tool call as two messages with the work between them, live and saved', async () => {
    const conv = createAgentConversation(db, { provider: 'claude' })
    primeTurn([
      assistantLine('Checking it.'),
      JSON.stringify({ type: 'assistant', message: { id: 'm2', content: [{ type: 'tool_use', id: 'x', name: 'Read', input: {} }] } }),
      assistantLine('**Cause:** a missing dependency.'),
      resultLine({ session_id: 'sess-1' }),
    ])
    await mgr.sendMessage(conv.id, 'hi')
    const rows = listAgentMessages(db, conv.id).slice(1)
    expect(rows.map(({ role, content }) => role === 'assistant' ? content : JSON.parse(content))).toEqual(['Checking it.', expect.objectContaining({ kind: 'turn-work', calls: 1, did: [{ do: 'read', n: 1 }] }), '**Cause:** a missing dependency.'])
    expect(broadcastsOfType(broadcast, 'agent_stream').map((message) => [message.messageId, message.delta])).toEqual([[rows[0]!.id, 'Checking it.'], [rows[2]!.id, '**Cause:** a missing dependency.']])
    expect(broadcastsOfType(broadcast, 'agent_done')[0]).toMatchObject({ messageId: rows[2]!.id, fullText: 'Checking it.\n\n**Cause:** a missing dependency.' })
  })

  it('records a success row with native cost (estimated=0) and broadcasts spending.invalidated for a pinned project', async () => {
    const conv = createAgentConversation(db, { provider: 'claude', pinnedProjectId: 'proj-77' })
    primeTurn([
      assistantLine('Done.', { input_tokens: 100, output_tokens: 50 }),
      resultLine({
        session_id: 'sess-1',
        total_cost_usd: 0.42,
        num_turns: 2,
        model: 'claude-sonnet-4',
        usage: { input_tokens: 100, output_tokens: 50, cache_read_input_tokens: 10, cache_creation_input_tokens: 5 },
      }),
    ])

    await mgr.sendMessage(conv.id, 'hi')

    const r = rows()
    expect(r).toHaveLength(1)
    expect(r[0].surface).toBe('agent-chat')
    expect(r[0].status).toBe('success')
    expect(r[0].project_id).toBe('proj-77')
    expect(r[0].provider).toBe('claude')
    expect(r[0].total_cost_usd).toBeCloseTo(0.42, 6)
    expect(r[0].total_cost_usd_estimated).toBe(0)
    expect(r[0].num_turns).toBe(2)
    expect(r[0].tokens_in).toBe(100)

    const inv = broadcastsOfType(broadcast, 'spending.invalidated')
    expect(inv).toHaveLength(1)
    expect(inv[0].projectId).toBe('proj-77')
  })

  it('estimates cost (estimated=1) for a turn that ends with no terminal result event', async () => {
    const conv = createAgentConversation(db, { provider: 'claude', pinnedProjectId: 'proj-9' })
    // Assistant frame carries usage but NO result event arrives (killed-style
    // exit) — extractClaudeResult reconstructs usage, finalise estimates.
    primeTurn([assistantLine('partial', { input_tokens: 1000, output_tokens: 500 })], 0)

    await mgr.sendMessage(conv.id, 'go')

    const r = rows()
    expect(r).toHaveLength(1)
    expect(r[0].total_cost_usd_estimated).toBe(1)
    expect(r[0].total_cost_usd).not.toBeNull()
    expect((r[0].total_cost_usd as number)).toBeGreaterThan(0)
  })

  it('records a Home (app-global) turn with NULL project_id and does NOT broadcast spending.invalidated', async () => {
    const conv = createAgentConversation(db, { provider: 'claude', pinnedProjectId: null })
    primeTurn([
      assistantLine('ok', { input_tokens: 20, output_tokens: 10 }),
      resultLine({ session_id: 's', total_cost_usd: 0.01, num_turns: 1, model: 'claude-sonnet-4', usage: { input_tokens: 20, output_tokens: 10 } }),
    ])

    await mgr.sendMessage(conv.id, 'home turn')

    const r = rows()
    expect(r).toHaveLength(1)
    expect(r[0].project_id).toBeNull()
    expect(r[0].status).toBe('success')
    expect(broadcastsOfType(broadcast, 'spending.invalidated')).toHaveLength(0)
  })

  it('records a failed row when the turn produces no text', async () => {
    const conv = createAgentConversation(db, { provider: 'claude', pinnedProjectId: null })
    // No assistant text, no usable output → failure branch.
    primeTurn([], 1)

    await mgr.sendMessage(conv.id, 'x')

    const r = rows()
    expect(r).toHaveLength(1)
    expect(r[0].status).toBe('failed')
    // No usage captured → cost persists NULL (matches claude's failed-row shape).
    expect(r[0].total_cost_usd).toBeNull()
  })

  it('records exactly one row per turn', async () => {
    const conv = createAgentConversation(db, { provider: 'claude', pinnedProjectId: 'proj-1' })
    primeTurn([
      assistantLine('a', { input_tokens: 5, output_tokens: 5 }),
      resultLine({ session_id: 's1', total_cost_usd: 0.1, model: 'claude-sonnet-4', usage: { input_tokens: 5, output_tokens: 5 } }),
    ])
    await mgr.sendMessage(conv.id, 'first')

    primeTurn([
      assistantLine('b', { input_tokens: 5, output_tokens: 5 }),
      resultLine({ session_id: 's2', total_cost_usd: 0.2, model: 'claude-sonnet-4', usage: { input_tokens: 5, output_tokens: 5 } }),
    ])
    await mgr.sendMessage(conv.id, 'second')

    expect(rows()).toHaveLength(2)
  })

  it('revokes the server capability and removes its file when a turn settles', async () => {
    const conv = createAgentConversation(db, { provider: 'claude', pinnedProjectId: 'proj-cap' })
    let capability = ''
    agentMcpMocks.prepare.mockImplementationOnce((raw: unknown) => {
      const opts = raw as { capability: string }
      capability = opts.capability
      expect(verifyAgentCapability(capability)).toMatchObject({
        conversationId: conv.id,
        projectId: 'proj-cap',
        mode: 'live',
      })
      return { extraArgs: [] as string[], env: {} }
    })
    primeTurn([assistantLine('done')])

    await mgr.sendMessage(conv.id, 'secure turn')

    expect(capability).not.toBe('')
    expect(verifyAgentCapability(capability)).toBeNull()
    expect(agentMcpMocks.removeCapabilityFile).toHaveBeenCalledWith(conv.id, expect.any(String))
  })

  it('applies Kimi effort only to K3 and drops stale effort for other models', async () => {
    const inherited = process.env.KIMI_MODEL_THINKING_EFFORT
    process.env.KIMI_MODEL_THINKING_EFFORT = 'max'
    try {
      const k3 = createAgentConversation(db, { provider: 'kimi', model: 'k3' })
      updateAgentConversation(db, k3.id, { title: 'Existing title', reasoning_effort: 'high' })
      primeTurn([
        JSON.stringify({ role: 'assistant', content: 'K3 answer' }),
        JSON.stringify({ role: 'meta', type: 'session.resume_hint', session_id: 'k3-session' }),
      ])
      await mgr.sendMessage(k3.id, 'think')
      const k3Env = vi.mocked(mockSpawn).mock.calls[0][2]?.env as NodeJS.ProcessEnv
      expect(k3Env.KIMI_MODEL_THINKING_EFFORT).toBe('high')

      const coding = createAgentConversation(db, {
        provider: 'kimi',
        model: 'kimi-for-coding',
      })
      updateAgentConversation(db, coding.id, {
        title: 'Existing title',
        reasoning_effort: 'high',
      })
      primeTurn([
        JSON.stringify({ role: 'assistant', content: 'Coding answer' }),
        JSON.stringify({ role: 'meta', type: 'session.resume_hint', session_id: 'coding-session' }),
      ])
      await mgr.sendMessage(coding.id, 'code')
      const codingEnv = vi.mocked(mockSpawn).mock.calls[1][2]?.env as NodeJS.ProcessEnv
      expect(codingEnv).not.toHaveProperty('KIMI_MODEL_THINKING_EFFORT')
    } finally {
      if (inherited === undefined) delete process.env.KIMI_MODEL_THINKING_EFFORT
      else process.env.KIMI_MODEL_THINKING_EFFORT = inherited
    }
  })

  it('passes a configured Kimi model alias through exactly without K3 effort', async () => {
    const alias = 'moonshot-team/private-coder:v2'
    const conv = createAgentConversation(db, { provider: 'kimi', model: alias })
    updateAgentConversation(db, conv.id, {
      title: 'Existing title',
      reasoning_effort: 'max',
    })
    primeTurn([
      JSON.stringify({ role: 'assistant', content: 'Custom model answer' }),
      JSON.stringify({
        role: 'meta',
        type: 'session.resume_hint',
        session_id: 'custom-model-session',
      }),
    ])

    await mgr.sendMessage(conv.id, 'use my configured model')

    const args = vi.mocked(mockSpawn).mock.calls[0][1] as string[]
    expect(args[args.indexOf('-m') + 1]).toBe(alias)
    const env = vi.mocked(mockSpawn).mock.calls[0][2]?.env as NodeJS.ProcessEnv
    expect(env).not.toHaveProperty('KIMI_MODEL_THINKING_EFFORT')
    expect(rows()[0].model).toBe(alias)
  })
})

describe('AgentChatManager what happened out of the agent\'s sight', () => {
  afterEach(() => bindTurnNews(null))
  it('goes once in the turn that begins, before what the person says', async () => {
    const db = initDesktopDb(':memory:'), mgr = new AgentChatManager(vi.fn(), db, 4200)
    const mission = createAgentConversation(db, { provider: 'claude' })
    updateAgentConversation(db, mission.id, { title: 'Existing title' })
    const news = [`On the card since your last turn: They took out C2.`, '']
    bindTurnNews(conversationId => conversationId === mission.id ? news.shift()! : 'Of another mission.')
    const prompts: string[] = []
    for (const text of ['And the date too', 'Thanks']) {
      primeTurn([assistantLine('ok'), resultLine({ session_id: 's' })])
      await mgr.sendMessage(mission.id, text)
      const args = vi.mocked(mockSpawn).mock.lastCall![1] as string[]
      prompts.push(args[args.indexOf('-p') + 1])
    }
    expect(prompts[0]).toMatch(/They took out C2\.\n\n[\s\S]*And the date too/)
    expect(prompts[1]).not.toMatch(/They took out|Of another/)
    db.close()
  })
})

describe('AgentChatManager Gemini MCP isolation', () => {
  let db: DbInstance
  let mgr: AgentChatManager

  beforeEach(() => {
    vi.clearAllMocks()
    _resetAgentCapabilitiesForTest()
    db = initDesktopDb(':memory:')
    mgr = new AgentChatManager(vi.fn(), db, 4200)
  })

  it('keeps concurrent conversations on distinct cwd/config/capability scopes', async () => {
    const first = createAgentConversation(db, {
      provider: 'gemini',
      pinnedProjectId: 'project-alpha',
    })
    const second = createAgentConversation(db, {
      provider: 'gemini',
      pinnedProjectId: 'project-beta',
    })
    const children: ReturnType<typeof createMockChildProcess>[] = []
    ;(mockSpawn as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => {
      const child = createMockChildProcess()
      children.push(child)
      return child
    })

    // Neither turn settles before both processes have spawned. This reproduces
    // the vulnerable overlap where the second prepare used to overwrite the
    // first turn's cwd-discovered Gemini settings.
    const firstTurn = mgr.sendMessage(first.id, 'alpha')
    const secondTurn = mgr.sendMessage(second.id, 'beta')
    await waitFor(() => children.length === 2 && agentMcpMocks.prepare.mock.calls.length === 2)

    const prepared = agentMcpMocks.prepare.mock.calls.map(([raw]) => raw as {
      conversationId: string
      cwd: string
      capability: string
    })
    const firstPrepared = prepared.find((opts) => opts.conversationId === first.id)!
    const secondPrepared = prepared.find((opts) => opts.conversationId === second.id)!

    expect(firstPrepared.cwd).toContain(`/conversations/${first.id}`)
    expect(secondPrepared.cwd).toContain(`/conversations/${second.id}`)
    expect(firstPrepared.cwd).not.toBe(secondPrepared.cwd)
    expect(verifyAgentCapability(firstPrepared.capability)).toMatchObject({
      conversationId: first.id,
      projectId: 'project-alpha',
      mode: 'live',
    })
    expect(verifyAgentCapability(secondPrepared.capability)).toMatchObject({
      conversationId: second.id,
      projectId: 'project-beta',
      mode: 'live',
    })
    expect(agentCwdMocks.ensureGlobal).not.toHaveBeenCalled()

    // Let both held invocations settle without producing an assistant response.
    for (const child of children) {
      child.stdout.push(null)
      child.stderr.push(null)
      child.emit('close', 1)
    }
    await Promise.all([firstTurn, secondTurn])
  })
})

async function waitFor(cond: () => boolean, timeout = 1000): Promise<void> {
  const start = Date.now()
  while (!cond()) {
    if (Date.now() - start > timeout) throw new Error('waitFor timeout')
    await new Promise((r) => setImmediate(r))
  }
}

describe('AgentChatManager read-only mission policy (mission-read-only-policy)', () => {
  let db: DbInstance
  let mgr: AgentChatManager

  beforeEach(() => {
    vi.clearAllMocks()
    _resetAgentCapabilitiesForTest()
    db = initDesktopDb(':memory:')
    mgr = new AgentChatManager(vi.fn(), db, 4200)
  })

  afterEach(() => {
    delete process.env.SPECRAILS_MISSION_READ_ONLY
  })

  const MCP_ARGS = ['--mcp-config', '/tmp/agent-cwd-test/mcp.json']
  const flagValue = (args: string[], flag: string) => args[args.indexOf(flag) + 1]

  async function turnArgs(provider: string, lines: string[]): Promise<{ args: string[]; prepared: Record<string, unknown> }> {
    agentMcpMocks.prepare.mockImplementationOnce(() => ({ extraArgs: [...MCP_ARGS], env: {} }))
    const conv = createAgentConversation(db, { provider })
    updateAgentConversation(db, conv.id, { title: 'Existing title' })
    primeTurn(lines)
    await mgr.sendMessage(conv.id, 'inspect the project')
    return {
      args: vi.mocked(mockSpawn).mock.calls[0][1] as string[],
      prepared: agentMcpMocks.prepare.mock.calls[0][0] as Record<string, unknown>,
    }
  }

  it('spawns Claude with only read-only built-in tools while keeping the Specrails MCP config', async () => {
    const { args, prepared } = await turnArgs('claude', [assistantLine('ok'), resultLine({ session_id: 's' })])
    expect(flagValue(args, '--tools')).toBe('Read,Grep,Glob,Agent,WebFetch,WebSearch')
    // Plan mode makes Claude refuse state-changing MCP calls; --safe-mode unloads --mcp-config.
    expect(args).not.toContain('--permission-mode')
    expect(args).not.toContain('--safe-mode')
    expect(args).toContain('--dangerously-skip-permissions')
    expect(flagValue(args, '--mcp-config')).toBe(MCP_ARGS[1])
    expect(prepared.readOnly).toBe(true)
  })

  it('follows "Allow sub-agents" turn by turn on the legacy transport: Agent off, then on, same provider session', async () => {
    let allowed: 'enabled' | 'disabled' = 'disabled'
    // Core sessions unavailable: the turn runs on the legacy transport, with the same setting resolver.
    mgr.setCoreSessions(new MissionCoreSessions({
      db, registry: {} as SessionHostRegistry, port: 4200, broadcast: vi.fn(), adapterFor: getAdapter,
      availability: async () => ({ enabled: false, flag: 'off', reason: 'test' }), projectKey: () => null, revokeCapability: vi.fn(),
      subagentPolicy: () => allowed,
    }))
    agentMcpMocks.prepare.mockImplementation(() => ({ extraArgs: [...MCP_ARGS], env: {} }))
    const conv = createAgentConversation(db, { provider: 'claude' })
    updateAgentConversation(db, conv.id, { title: 'Existing title' })
    primeTurn([assistantLine('ok'), resultLine({ session_id: 'claude-session-1' })])
    await mgr.sendMessage(conv.id, 'first')
    await waitFor(() => !mgr.isBusy(conv.id))
    const first = vi.mocked(mockSpawn).mock.calls[0][1] as string[]
    expect(flagValue(first, '--tools')).toBe('Read,Grep,Glob,WebFetch,WebSearch')

    allowed = 'enabled'
    primeTurn([assistantLine('ok'), resultLine({ session_id: 'claude-session-1' })])
    await mgr.sendMessage(conv.id, 'second')
    await waitFor(() => vi.mocked(mockSpawn).mock.calls.length >= 2)
    const second = vi.mocked(mockSpawn).mock.calls[1][1] as string[]
    expect(flagValue(second, '--tools')).toBe('Read,Grep,Glob,Agent,WebFetch,WebSearch')
    // The conversation continues: the new process resumes the provider session.
    expect(flagValue(second, '--resume')).toBe('claude-session-1')
    agentMcpMocks.prepare.mockReset()
  })

  it('spawns Codex in its read-only sandbox with the MCP overrides intact', async () => {
    const { args, prepared } = await turnArgs('codex', [JSON.stringify({ type: 'thread.started', thread_id: 't' })])
    expect(flagValue(args, '--sandbox')).toBe('read-only')
    expect(args).toEqual(expect.arrayContaining(MCP_ARGS))
    expect(prepared.readOnly).toBe(true)
  })

  it('spawns Gemini in plan mode and asks the MCP wiring for the plan-mode MCP policy', async () => {
    const { args, prepared } = await turnArgs('gemini', [JSON.stringify({ type: 'init', session_id: 'g' })])
    expect(flagValue(args, '--approval-mode')).toBe('plan')
    expect(args).not.toContain('--yolo')
    expect(prepared.readOnly).toBe(true)
  })

  it('does not repeat the operator core in Codex, Gemini or Kimi turns (they read it from their cwd file)', async () => {
    const core = buildOperatorSystemPrompt()
    const marker = core.split('\n').find((line) => line.trim().length > 40)!
    for (const provider of ['codex', 'gemini', 'kimi'] as const) {
      const frames = { codex: { type: 'thread.started', thread_id: 't' }, gemini: { type: 'init', session_id: 'g' }, kimi: { role: 'assistant', content: 'ok' } }[provider]
      const { args } = await turnArgs(provider, [JSON.stringify(frames)])
      expect(args.join('\n')).not.toContain(marker)
    }
  })

  describe('per-project agent instructions', () => {
    let home: string
    const previousHome = process.env.SPECRAILS_REGISTRY_HOME
    beforeEach(() => {
      home = fs.mkdtempSync(nodePath.join(os.tmpdir(), 'agent-instr-chat-'))
      process.env.SPECRAILS_REGISTRY_HOME = home
      addProject(db, { id: 'p-instr', slug: 'instr', name: 'Instr', path: home })
      setMissionAgentInstructions(db, 'GLOBAL-RULE')
    })
    afterEach(() => {
      if (previousHome === undefined) delete process.env.SPECRAILS_REGISTRY_HOME
      else process.env.SPECRAILS_REGISTRY_HOME = previousHome
      fs.rmSync(home, { recursive: true, force: true })
    })
    const writeProjectFile = (text: string) => {
      const dir = nodePath.join(home, '.specrails', 'projects', 'instr')
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(nodePath.join(dir, 'agent-instructions.md'), text)
    }
    async function pinnedArgs(provider: string, lines: string[]): Promise<string[]> {
      const conv = createAgentConversation(db, { provider, pinnedProjectId: 'p-instr' })
      updateAgentConversation(db, conv.id, { title: 'Existing title' })
      primeTurn(lines)
      await mgr.sendMessage(conv.id, 'inspect the project')
      return vi.mocked(mockSpawn).mock.calls[0][1] as string[]
    }

    it('[spec:project-agent-instructions/mission-turns-apply-the-instructions] [spec:project-agent-instructions/project-instructions-replace-app-wide-ones] inherits the app-wide instructions when the project has none', async () => {
      const prompt = flagValue(await pinnedArgs('claude', [assistantLine('ok'), resultLine({ session_id: 's' })]), '--system-prompt')
      expect(prompt).toBe(buildOperatorSystemPrompt('GLOBAL-RULE'))
    })

    it('[spec:project-agent-instructions/mission-turns-apply-the-instructions] [spec:project-agent-instructions/project-instructions-replace-app-wide-ones] replaces the app-wide instructions with the project\'s own', async () => {
      writeProjectFile('PROJECT-RULE\n')
      const prompt = flagValue(await pinnedArgs('claude', [assistantLine('ok'), resultLine({ session_id: 's' })]), '--system-prompt')
      expect(prompt).toBe(buildOperatorSystemPrompt('PROJECT-RULE', 'project'))
      expect(prompt).not.toContain('GLOBAL-RULE')
      expect(agentCwdMocks.ensureProject).not.toHaveBeenCalled()
    })

    it('[spec:project-agent-instructions/mission-turns-apply-the-instructions] reads an edited file on the next turn of the same mission', async () => {
      const conv = createAgentConversation(db, { provider: 'claude', pinnedProjectId: 'p-instr' })
      updateAgentConversation(db, conv.id, { title: 'Existing title' })
      const reply = [assistantLine('ok'), resultLine({ session_id: 'same-mission' })]
      writeProjectFile('FIRST-RULE')
      primeTurn(reply)
      await mgr.sendMessage(conv.id, 'first question')
      expect(flagValue(vi.mocked(mockSpawn).mock.calls[0][1] as string[], '--system-prompt'))
        .toBe(buildOperatorSystemPrompt('FIRST-RULE', 'project'))

      writeProjectFile('EDITED-RULE')
      primeTurn(reply)
      await mgr.sendMessage(conv.id, 'follow-up question')
      const resumedArgs = vi.mocked(mockSpawn).mock.calls[1][1] as string[]
      expect(flagValue(resumedArgs, '--resume')).toBe('same-mission')
      expect(flagValue(resumedArgs, '--system-prompt')).toBe(buildOperatorSystemPrompt('EDITED-RULE', 'project'))
    })

    it('[spec:project-agent-instructions/codex-isolation-per-project] gives Codex the project\'s own cwd so projects never share its AGENTS.md', async () => {
      writeProjectFile('PROJECT-RULE')
      await pinnedArgs('codex', [JSON.stringify({ type: 'thread.started', thread_id: 't' })])
      expect(agentCwdMocks.ensureProject).toHaveBeenCalledWith('p-instr', buildOperatorSystemPrompt('PROJECT-RULE', 'project'))
      expect(agentCwdMocks.ensureGlobal).not.toHaveBeenCalled()
    })

    it('[spec:project-agent-instructions/codex-isolation-per-project] keeps Codex in the shared cwd when the project inherits', async () => {
      await pinnedArgs('codex', [JSON.stringify({ type: 'thread.started', thread_id: 't' })])
      expect(agentCwdMocks.ensureGlobal).toHaveBeenCalledWith(buildOperatorSystemPrompt('GLOBAL-RULE'))
      expect(agentCwdMocks.ensureProject).not.toHaveBeenCalled()
    })
  })

  it('keeps Kimi on its default tools because prompt mode has no native read-only boundary', async () => {
    const { args, prepared } = await turnArgs('kimi', [JSON.stringify({ role: 'assistant', content: 'ok' })])
    expect(args).toContain('-p')
    expect(prepared.readOnly).toBe(false)
  })

  it('restores the previous write-capable argv when SPECRAILS_MISSION_READ_ONLY=false', async () => {
    process.env.SPECRAILS_MISSION_READ_ONLY = 'false'
    const { args, prepared } = await turnArgs('claude', [assistantLine('ok'), resultLine({ session_id: 's' })])
    expect(flagValue(args, '--tools')).toBe('default')
    expect(args).toContain('--dangerously-skip-permissions')
    expect(prepared.readOnly).toBe(false)
  })
})

describe('AgentChatManager AI title', () => {
  let db: DbInstance
  let broadcast: ReturnType<typeof vi.fn<(msg: WsMessage) => void>>
  let mgr: AgentChatManager

  beforeEach(() => {
    vi.clearAllMocks()
    db = initDesktopDb(':memory:')
    broadcast = vi.fn()
    mgr = new AgentChatManager(broadcast, db, 4200)
  })

  function rows() {
    return db.prepare('SELECT * FROM agent_invocations ORDER BY started_at ASC').all() as Array<Record<string, unknown>>
  }

  it('upgrades the title with an AI-generated one after the first turn', async () => {
    const conv = createAgentConversation(db, { provider: 'claude', pinnedProjectId: null })
    // Main turn (spawn #1).
    primeTurn([
      assistantLine('Sure — here is the game.', { input_tokens: 50, output_tokens: 20 }),
      resultLine({ session_id: 's', total_cost_usd: 0.05, num_turns: 1, model: 'claude-sonnet-4', usage: { input_tokens: 50, output_tokens: 20 } }),
    ])
    // Fire-and-forget AI title spawn (spawn #2).
    primeTurn([
      assistantLine('Connect Four Mini-Game', { input_tokens: 20, output_tokens: 5 }),
      resultLine({ total_cost_usd: 0.001, num_turns: 1, model: 'claude-sonnet-4', usage: { input_tokens: 20, output_tokens: 5 } }),
    ])

    await mgr.sendMessage(conv.id, 'add a connect four game')
    await waitFor(() => getAgentConversation(db, conv.id)?.title === 'Connect Four Mini-Game')

    expect(getAgentConversation(db, conv.id)?.title).toBe('Connect Four Mini-Game')
    const titleArgs = vi.mocked(mockSpawn).mock.calls[1][1] as string[]
    expect(titleArgs.slice(titleArgs.indexOf('--tools'), titleArgs.indexOf('--tools') + 2))
      .toEqual(['--tools', '__none__'])
    expect(titleArgs).not.toContain('--dangerously-skip-permissions')
    // Two billable rows: the main turn + the title spawn (LOW-1 accounting parity).
    await waitFor(() => rows().length === 2)
    expect(rows()).toHaveLength(2)
    // The title call is billed under its own surface: not a turn awaiting cost attribution.
    expect(rows().map((row) => (row as { surface: string }).surface).sort()).toEqual(['agent-chat', 'mission-title'])
    // The AI title reached the client over the same agent_title event.
    expect(broadcastsOfType(broadcast, 'agent_title').some((m) => m.title === 'Connect Four Mini-Game')).toBe(true)
  })

  it('keeps the deterministic title and skips an unsafe Kimi pure-output spawn', async () => {
    const conv = createAgentConversation(db, {
      provider: 'kimi',
      model: 'k3',
      pinnedProjectId: null,
    })
    primeTurn([
      JSON.stringify({ role: 'assistant', content: 'I can implement that flow.' }),
      JSON.stringify({
        role: 'meta',
        type: 'session.resume_hint',
        session_id: 'kimi-title-session',
      }),
    ])

    await mgr.sendMessage(conv.id, 'implement the oauth callback flow')
    await new Promise((resolve) => setImmediate(resolve))

    expect(getAgentConversation(db, conv.id)?.title).toBeTruthy()
    expect(mockSpawn).toHaveBeenCalledTimes(1)
    expect(rows()).toHaveLength(1)
  })

  it('takes the title from what the person wrote, not from what Specrails says to the agent in between', async () => {
    const conv = createAgentConversation(db, { provider: 'kimi', model: 'k3', pinnedProjectId: null })
    const title = () => getAgentConversation(db, conv.id)?.title
    const answered = () => primeTurn([
      JSON.stringify({ role: 'assistant', content: 'Done.' }),
      JSON.stringify({ role: 'meta', type: 'session.resume_hint', session_id: 'kimi-title-session' }),
    ])
    answered()
    await mgr.sendMessage(conv.id, 'add a code for the new year')
    answered()
    await mgr.startAutomaticTurn(conv.id, 'The person started the build of this Spec.', { turnKey: 'spec-live-start:p1:7:1', label: 'Specrails' })
    await waitFor(() => mockSpawn.mock.calls.length === 2 && !mgr.isBusy(conv.id))
    expect(title()).toBe('add a code for the new year')
    answered()
    await mgr.sendMessage(conv.id, 'five per cent')
    expect(title()).toBe('add a code for the new year — five per cent')
  })

  it('never clobbers a manually-renamed conversation (no title spawn fires)', async () => {
    const conv = createAgentConversation(db, { provider: 'claude', pinnedProjectId: null })
    updateAgentConversation(db, conv.id, { title: 'My Custom Name' })
    primeTurn([
      assistantLine('ok', { input_tokens: 5, output_tokens: 5 }),
      resultLine({ session_id: 's', total_cost_usd: 0.01, num_turns: 1, model: 'claude-sonnet-4', usage: { input_tokens: 5, output_tokens: 5 } }),
    ])

    await mgr.sendMessage(conv.id, 'hello')
    await new Promise((r) => setImmediate(r))

    expect(getAgentConversation(db, conv.id)?.title).toBe('My Custom Name')
    // Only the main turn spawned — the AI title gate skipped the second spawn.
    expect(mockSpawn).toHaveBeenCalledTimes(1)
    expect(rows()).toHaveLength(1)
  })

  it('does NOT fire on turns after the first', async () => {
    const conv = createAgentConversation(db, { provider: 'claude', pinnedProjectId: null })
    // Seed a prior completed exchange so this send is NOT the first turn.
    addAgentMessage(db, { conversationId: conv.id, role: 'user', content: 'old' })
    addAgentMessage(db, { conversationId: conv.id, role: 'assistant', content: 'old reply' })
    primeTurn([
      assistantLine('second reply', { input_tokens: 5, output_tokens: 5 }),
      resultLine({ session_id: 's', total_cost_usd: 0.01, num_turns: 1, model: 'claude-sonnet-4', usage: { input_tokens: 5, output_tokens: 5 } }),
    ])

    await mgr.sendMessage(conv.id, 'new')
    await new Promise((r) => setImmediate(r))

    // assistantCount === 2 → gate skips the AI title, only the main turn spawned.
    expect(mockSpawn).toHaveBeenCalledTimes(1)
    expect(rows()).toHaveLength(1)
  })

  it('shutdown suppresses a late AI-title close callback and its DB writes', async () => {
    const conv = createAgentConversation(db, { provider: 'claude', pinnedProjectId: null })
    const mainChild = createMockChildProcess()
    const titleChild = createMockChildProcess()
    titleChild.pid = 51999
    vi.mocked(mockSpawn)
      .mockReturnValueOnce(mainChild)
      .mockReturnValueOnce(titleChild)

    const turn = mgr.sendMessage(conv.id, 'build a tiny calendar')
    mainChild.stdout.push(assistantLine('Done.') + '\n')
    mainChild.stdout.push(resultLine({
      session_id: 'sess-title-shutdown',
      total_cost_usd: 0.02,
      model: 'claude-sonnet-4',
      usage: { input_tokens: 20, output_tokens: 10 },
    }) + '\n')
    mainChild.stdout.push(null)
    await new Promise<void>((resolve) => setImmediate(() => {
      mainChild.emit('close', 0)
      resolve()
    }))
    await turn
    expect(mockSpawn).toHaveBeenCalledTimes(2)
    const titleBeforeShutdown = getAgentConversation(db, conv.id)?.title
    const rowsBeforeShutdown = rows().length

    await mgr.shutdown()
    expect(vi.mocked(treeKill)).toHaveBeenCalledWith(titleChild.pid, 'SIGTERM', expect.any(Function))
    const broadcastsAtShutdown = broadcast.mock.calls.length

    titleChild.emit('error', new Error('late title error'))
    titleChild.emit('close', 0)
    await new Promise((resolve) => setImmediate(resolve))

    expect(getAgentConversation(db, conv.id)?.title).toBe(titleBeforeShutdown)
    expect(rows()).toHaveLength(rowsBeforeShutdown)
    expect(broadcast.mock.calls).toHaveLength(broadcastsAtShutdown)
  })
})

describe('AgentChatManager lifecycle shutdown', () => {
  let db: DbInstance
  let broadcast: ReturnType<typeof vi.fn<(msg: WsMessage) => void>>
  let mgr: AgentChatManager

  beforeEach(() => {
    vi.clearAllMocks()
    _resetAgentCapabilitiesForTest()
    db = initDesktopDb(':memory:')
    broadcast = vi.fn()
    mgr = new AgentChatManager(broadcast, db, 4200)
  })

  it('settles an in-flight turn, drops its queue, and blocks late auto-heal after shutdown', async () => {
    const conv = createAgentConversation(db, { provider: 'claude', pinnedProjectId: null })
    updateAgentConversation(db, conv.id, { session_id: 'stale-session' })
    const child = createMockChildProcess()
    child.pid = 51888
    vi.mocked(mockSpawn).mockImplementationOnce(() => child) // deliberately left open

    const first = mgr.sendMessage(conv.id, 'first')
    await waitFor(() => vi.mocked(mockSpawn).mock.calls.length === 1)
    await mgr.sendMessage(conv.id, 'queued', { queueId: 'q-after-shutdown' })
    expect(mgr.isBusy(conv.id)).toBe(true)

    vi.useFakeTimers()
    await mgr.shutdown()
    await mgr.shutdown() // idempotent: no duplicate signal/timer/listener ownership
    await expect(first).resolves.toBeUndefined()
    expect(vi.mocked(treeKill)).toHaveBeenCalledWith(child.pid, 'SIGTERM', expect.any(Function))
    expect(vi.mocked(treeKill)).toHaveBeenCalledTimes(1)
    expect(vi.mocked(mockSpawn).mock.calls[0][2]).toMatchObject({ detached: true })
    // Once the owned provider root exits, its escalation timer must be cancelled.
    // Reusing the PID/group later must never allow Stop to signal another process.
    child.emit('close', 1)
    await vi.advanceTimersByTimeAsync(2000)
    expect(vi.mocked(process.kill)).not.toHaveBeenCalledWith(-child.pid, 'SIGKILL')
    vi.useRealTimers()
    expect(mgr.isBusy(conv.id)).toBe(false)
    expect(mgr.editQueued(conv.id, 'q-after-shutdown', 'edited')).toBe(false)
    expect(mgr.abort(conv.id)).toBe(false)
    const broadcastsAtShutdown = broadcast.mock.calls.length

    // A no-output resume would normally trigger the fresh-session auto-heal.
    // Its late close must not spawn again or drain the queued turn.
    await new Promise((resolve) => setImmediate(resolve))
    expect(mockSpawn).toHaveBeenCalledTimes(1)
    expect(broadcast.mock.calls).toHaveLength(broadcastsAtShutdown)
    expect(listAgentMessages(db, conv.id).some((m) => m.content === 'queued')).toBe(true)
    expect(getAgentInput(db, conv.id, 'q-after-shutdown')?.status).toBe('interrupted')

    await mgr.sendMessage(conv.id, 'after shutdown')
    expect(mockSpawn).toHaveBeenCalledTimes(1)
    expect(listAgentMessages(db, conv.id).some((m) => m.content === 'after shutdown')).toBe(false)
  })
})

describe('sanitizeAgentTitle', () => {
  it('strips surrounding quotes', () => {
    expect(sanitizeAgentTitle('"Great Title"')).toBe('Great Title')
  })
  it('takes the first non-empty line', () => {
    expect(sanitizeAgentTitle('\n\nTitle Here\nextra prose the model leaked')).toBe('Title Here')
  })
  it('strips markdown emphasis and leading list markers', () => {
    expect(sanitizeAgentTitle('- **Bold Title**')).toBe('Bold Title')
  })
  it('collapses internal whitespace', () => {
    expect(sanitizeAgentTitle('A   B\tC')).toBe('A B C')
  })
  it('returns empty string for blank input', () => {
    expect(sanitizeAgentTitle('   \n  ')).toBe('')
  })
  it('caps length word-aware with an ellipsis', () => {
    const out = sanitizeAgentTitle('word '.repeat(30).trim())
    expect(out.length).toBeLessThanOrEqual(81)
    expect(out.endsWith('…')).toBe(true)
  })
})

describe('AgentChatManager startup reconciliation', () => {
  it('[spec:mission-archive/stale-session-state-after-a-restart] settles Core session state a previous run left live, so the mission can be archived', () => {
    const db = initDesktopDb(':memory:')
    const conv = createAgentConversation(db)
    ensureSessionCursor(db, conv.id, `flow:${conv.id}`, 'global')
    setResidentState(db, conv.id, 'turn', true, 2, `flow:${conv.id}`)

    const mgr = new AgentChatManager(vi.fn(), db, 4200)

    expect(getSessionCursor(db, conv.id, `flow:${conv.id}`)).toMatchObject({ residentPhase: 'idle', processAlive: false, liveSubagents: 0 })
    expect(mgr.sessionState(conv.id)).toMatchObject({ residentPhase: 'idle', liveSubagents: 0 })
    db.close()
  })
})
