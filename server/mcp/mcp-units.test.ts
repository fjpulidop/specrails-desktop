import { describe, it, expect, beforeEach, vi } from 'vitest'
import { errorMessage, payloadOf } from './tools/__fixtures__/envelope'
import fs from 'fs'
import type { Request, Response } from 'express'
vi.mock('../transient-children', () => ({
  startBackgroundProcess: vi.fn(),
  killBackgroundProcess: vi.fn(),
  killOwnedBackgroundProcess: vi.fn(),
  getBackgroundProcessLogs: vi.fn(),
  getBackgroundProcess: vi.fn(),
  listBackgroundProcesses: vi.fn(),
}))
import { initDesktopDb, getDesktopSetting, setDesktopSetting, type DbInstance } from '../desktop-db'
import type { ProjectRegistry, ProjectContext } from '../project-registry'
import { MobileEventBus } from '../mobile/mobile-event-bus'
import type { WsMessage } from '../types'
import {
  loadOrGenerateMcpToken,
  regenerateMcpToken,
  requireMcpAuth,
  _resetMcpTokenForTest,
} from './mcp-token'
import { isMcpEnabled, isTierEnabled, tierLabel, tierRefusalMessage, TIER_SETTING_KEY } from './mcp-tiers'
import { backgroundTool } from './tools/background'
import type { McpToolContext, McpToolSpec } from './tools/types'
import { registerTieredTool, getActiveProject, type ToolHandlerExtra } from './tools/types'
import { AGENT_CAPABILITY_HEADER, AGENT_PROJECT_HEADER, AGENT_TIER_HEADER, AGENT_CONVERSATION_HEADER } from '../modules/missions/runtime/agent-tier'
import { _resetAgentCapabilitiesForTest, mintAgentCapability, revokeAgentCapability } from './agent-capability'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { startBackgroundProcess, killOwnedBackgroundProcess, getBackgroundProcessLogs, getBackgroundProcess, listBackgroundProcesses } from '../transient-children'

function makeRegistry(db: DbInstance, contexts: Partial<ProjectContext>[] = []): ProjectRegistry {
  const ctxs = contexts as ProjectContext[]
  return {
    desktopDb: db,
    listContexts: () => ctxs,
    listProjects: () => ctxs.map((ctx) => ctx.project),
    getProjectRow: (id: string) => ctxs.find((ctx) => ctx.project?.id === id)?.project,
    getContext: (id: string) => ctxs.find((c) => c.project?.id === id),
    getContextByPath: (p: string) => ctxs.find((c) => c.project?.path === p),
    removeProject: () => undefined,
  } as unknown as ProjectRegistry
}

function makeCtx(db: DbInstance, contexts: Partial<ProjectContext>[] = []): McpToolContext {
  return { registry: makeRegistry(db, contexts), desktopDb: db, broadcast: () => {}, eventBus: new MobileEventBus(), desktopPort: 4200 }
}

describe('mcp-token', () => {
  beforeEach(() => _resetMcpTokenForTest())

  it('generates a >=32 char token and caches it', () => {
    const t1 = loadOrGenerateMcpToken()
    expect(t1.length).toBeGreaterThanOrEqual(32)
    expect(loadOrGenerateMcpToken()).toBe(t1)
  })

  it('regenerate produces a different token', () => {
    const t1 = loadOrGenerateMcpToken()
    const t2 = regenerateMcpToken()
    expect(t2).not.toBe(t1)
    expect(loadOrGenerateMcpToken()).toBe(t2)
  })

  it('keeps the previous live credential if regeneration cannot persist the new token', () => {
    const previous = loadOrGenerateMcpToken()
    const rename = vi.spyOn(fs, 'renameSync').mockImplementation(() => { throw new Error('disk unavailable') })
    try {
      expect(() => regenerateMcpToken()).toThrow('disk unavailable')
      expect(loadOrGenerateMcpToken()).toBe(previous)
    } finally { rename.mockRestore() }
  })

  it('requireMcpAuth accepts the valid Bearer token', () => {
    const token = loadOrGenerateMcpToken()
    const next = vi.fn()
    const res = mockRes()
    requireMcpAuth({ headers: { authorization: `Bearer ${token}` } } as unknown as Request, res.res, next)
    expect(next).toHaveBeenCalled()
    expect(res.status).not.toHaveBeenCalled()
  })

  it('requireMcpAuth accepts the X-Desktop-Token header', () => {
    const token = loadOrGenerateMcpToken()
    const next = vi.fn()
    requireMcpAuth({ headers: { 'x-desktop-token': token } } as unknown as Request, mockRes().res, next)
    expect(next).toHaveBeenCalled()
  })

  it('requireMcpAuth 401s on a missing/invalid token', () => {
    const next = vi.fn()
    const res = mockRes()
    requireMcpAuth({ headers: {} } as unknown as Request, res.res, next)
    expect(next).not.toHaveBeenCalled()
    expect(res.status).toHaveBeenCalledWith(401)
  })
})

describe('mcp-tiers', () => {
  let db: DbInstance
  beforeEach(() => {
    db = initDesktopDb(':memory:')
    vi.mocked(startBackgroundProcess).mockReset()
    vi.mocked(killOwnedBackgroundProcess).mockReset()
  })

  it('mcp enabled by default; only an explicit false disables it', () => {
    expect(isMcpEnabled(db)).toBe(true)
    setDesktopSetting(db, 'mcp_enabled', 'false')
    expect(isMcpEnabled(db)).toBe(false)
    setDesktopSetting(db, 'mcp_enabled', 'true')
    expect(isMcpEnabled(db)).toBe(true)
  })

  it('every tier is on by default; read is fixed, the rest opt out via an explicit false', () => {
    expect(isTierEnabled(db, 'read')).toBe(true)
    expect(isTierEnabled(db, 'write')).toBe(true)
    expect(isTierEnabled(db, 'ai-spawn')).toBe(true)
    expect(isTierEnabled(db, 'destructive')).toBe(true)
    setDesktopSetting(db, TIER_SETTING_KEY.write, 'false')
    expect(isTierEnabled(db, 'write')).toBe(false)
    setDesktopSetting(db, TIER_SETTING_KEY.write, 'true')
    expect(isTierEnabled(db, 'write')).toBe(true)
    // A garbage value never disables — only the literal 'false' does.
    setDesktopSetting(db, TIER_SETTING_KEY.destructive, 'off')
    expect(isTierEnabled(db, 'destructive')).toBe(true)
  })

  it('labels + refusal messages name the tier', () => {
    expect(tierLabel('destructive')).toBe('Destructive')
    expect(tierRefusalMessage('ai-spawn')).toContain('AI-spawn')
    expect(tierRefusalMessage('write')).toContain('Settings ▸ MCP')
  })
})

describe('tool handlers', () => {
  let db: DbInstance
  beforeEach(() => {
    db = initDesktopDb(':memory:')
  })

  it('paginates durable background history with live apps first and refuses recovered PID stops', async () => {
    const t = backgroundTool()
    const ctx = { ...makeCtx(db, [{ project: { id: 'p1', name: 'One', path: '/tmp/one' } as ProjectContext['project'] }]),
      firstPartyAgent: true, originConversationId: 'c-origin' }
    const base = { pid: 123, command: 'npm run dev', cwd: '/tmp/one', chatId: 'c-origin', projectId: 'p1' }
    const recovered = { ...base, processId: 'disconnected', startedAt: 20, status: 'interrupted' as const, recoveredAt: 40 }
    vi.mocked(listBackgroundProcesses).mockReturnValue([
      { ...base, processId: 'recent-failure', startedAt: 30, status: 'failed' },
      recovered,
      { ...base, pid: 124, processId: 'still-running', startedAt: 10, status: 'running' },
    ])
    const first = await t.handler(ctx, { action: 'list', projectId: 'p1', limit: 2 }) as { processes: Array<{ processId: string }> }
    expect(first).toMatchObject({ total: 3, offset: 0, limit: 2, hasMore: true, specrailsApi: { host: '127.0.0.1', port: 4200 } })
    expect(first.processes.map(p => p.processId)).toEqual(['still-running', 'recent-failure'])
    const next = await t.handler(ctx, { action: 'list', projectId: 'p1', limit: 2, offset: 2 }) as { processes: Array<{ processId: string }> }
    expect(next.processes.map(p => p.processId)).toEqual(['disconnected'])
    expect(next).toMatchObject({ hasMore: false })
    vi.mocked(getBackgroundProcess).mockReturnValue(recovered)
    const signalsBefore = vi.mocked(killOwnedBackgroundProcess).mock.calls.length
    await expect(t.handler(ctx, { action: 'kill', projectId: 'p1', pid: 123, processId: 'disconnected' })).rejects.toThrow(/current OS state is unknown/)
    expect(killOwnedBackgroundProcess).toHaveBeenCalledTimes(signalsBefore)
  })

  it('background actions validate ownership, cwd, tier, and broadcasts', async () => {
    const t = backgroundTool()
    const tierFn = t.tier as (a: Record<string, unknown>) => string
    expect(tierFn({ action: 'start' })).toBe('destructive')
    expect(tierFn({ action: 'kill' })).toBe('destructive')

    const broadcast = vi.fn()
    const ctx = {
      ...makeCtx(db, [{ project: { id: 'p1', name: 'One', path: '/tmp/one' } as ProjectContext['project'] }]),
      broadcast,
    }
    // A live in-app call outside a build reaches the handler only after the registry verified the person's yes.
    const originCtx = { ...ctx, originConversationId: 'c-origin', firstPartyAgent: true, agentMode: 'live' as const, personConfirmed: true }
    vi.mocked(startBackgroundProcess).mockImplementation((command: string, cwd: string, chatId: string, projectId: string, hooks: any) => {
      const proc = {
        pid: 123,
        processId: 'exec-123',
        command,
        cwd,
        startedAt: 10,
        status: 'running',
        chatId,
        projectId,
      }
      hooks.onStarted(proc)
      return proc
    })
    vi.mocked(killOwnedBackgroundProcess).mockReturnValue(true)
    vi.mocked(getBackgroundProcess).mockReturnValue({ pid: 123, processId: 'exec-123', command: 'npm run dev', cwd: '/tmp/one', startedAt: 10, status: 'running', chatId: 'c-origin', projectId: 'p1' })
    vi.mocked(getBackgroundProcessLogs).mockReturnValue({
      process: {
        pid: 123,
        processId: 'exec-123',
        command: 'npm run dev',
        cwd: '/tmp/one',
        startedAt: 10,
        status: 'failed',
        chatId: 'c-origin',
        projectId: 'p1',
        exitCode: 1,
      },
      lines: [
        { sequence: 1, at: 11, source: 'stdout', line: 'starting' },
        { sequence: 2, at: 12, source: 'stderr', line: 'error: missing script dev' },
      ],
      truncated: false,
      droppedLines: 0,
      maxLines: 500,
      maxLineChars: 1000,
      retentionMs: 600000,
      nextSequence: 2,
    })

    await expect(async () => t.handler(ctx, { action: 'start', projectId: 'p1', command: 'npm run dev', chatId: 'c1' })).rejects.toThrow(/confirmed/)
    await expect(async () => t.handler(ctx, { action: 'start', projectId: 'p1', command: 'npm run dev', chatId: 'spoofed', confirmed: true })).rejects.toThrow(/authenticated/)
    await expect(async () => t.handler(ctx, {
      action: 'start',
      projectId: 'p1',
      command: 'npm run dev',
      chatId: 'c1',
      cwd: '../outside',
      confirmed: true,
    })).rejects.toThrow(/authenticated/)
    await expect(async () => t.handler(originCtx, {
      action: 'start',
      projectId: 'p1',
      command: 'npm run dev',
      cwd: '../outside',
      confirmed: true,
    })).rejects.toThrow(/cwd/)
    // Without that yes (a call the build's exception admitted, but the build stopped meanwhile) nothing starts.
    await expect(async () => t.handler({ ...originCtx, personConfirmed: undefined }, {
      action: 'start', projectId: 'p1', command: 'npm run dev', cwd: '.', confirmed: true,
    })).rejects.toThrow(/no longer being built/)

    const startedFromOrigin = await t.handler(originCtx, {
      action: 'start',
      projectId: 'p1',
      command: 'npm run dev',
      cwd: '.',
      confirmed: true,
    }) as { process: { chatId: string } }
    expect(startedFromOrigin.process.chatId).toBe('c-origin')

    const started = await t.handler(originCtx, {
      action: 'start',
      projectId: 'p1',
      command: 'npm run dev',
      chatId: 'caller-cannot-override',
      cwd: '.',
      confirmed: true,
    }) as { process: { pid: number; cwd: string } }

    expect(started.process).toMatchObject({ pid: 123, cwd: '/tmp/one' })
    expect(broadcast).toHaveBeenCalledWith(expect.objectContaining({
      type: 'background_process.started',
      projectId: 'p1',
      process: expect.objectContaining({ pid: 123, chatId: 'c-origin' }),
    }))

    await expect(async () => t.handler(ctx, { action: 'kill', projectId: 'p1', pid: 123, chatId: 'spoofed' })).rejects.toThrow(/authenticated/)
    await expect(async () => t.handler(originCtx, { action: 'kill', projectId: 'p1' })).rejects.toThrow(/pid/)
    const killed = await t.handler(originCtx, { action: 'kill', projectId: 'p1', pid: 123 }) as { ok: boolean }
    expect(killed.ok).toBe(true)
    expect(killOwnedBackgroundProcess).toHaveBeenCalledWith(123, { projectId: 'p1', chatId: 'c-origin' })

    // Read-only discovery still uses the authenticated mission, not a supplied chat.
    vi.mocked(listBackgroundProcesses).mockReturnValue([])
    const discovered = await t.handler(originCtx, { action: 'list', projectId: 'p1', chatId: 'foreign' })
    expect(discovered).toMatchObject({ processes: [], total: 0, limit: 50, offset: 0, hasMore: false })
    expect(listBackgroundProcesses).toHaveBeenCalledWith({ projectId: 'p1', chatId: 'c-origin', includeFinished: true })
    expect(tierFn({ action: 'list' })).toBe('read')
    const calls = vi.mocked(killOwnedBackgroundProcess).mock.calls.length
    await expect(t.handler(originCtx, { action: 'kill', projectId: 'p1', pid: 123, processId: 'stale' })).rejects.toThrow(/registered execution/)
    expect(killOwnedBackgroundProcess).toHaveBeenCalledTimes(calls)

    expect(tierFn({ action: 'logs' })).toBe('read')
    const logs = await t.handler(originCtx, {
      action: 'logs', projectId: 'p1', pid: 123, chatId: 'caller-cannot-override', limit: 20,
    }) as {
      ok: boolean
      lines: Array<{ source: string; line: string }>
    }
    expect(logs.ok).toBe(true)
    expect(logs.lines).toEqual([
      expect.objectContaining({ source: 'stdout', line: 'starting' }),
      expect.objectContaining({ source: 'stderr', line: 'error: missing script dev' }),
    ])
    expect(getBackgroundProcessLogs).toHaveBeenCalledWith(123, {
      projectId: 'p1',
      chatId: 'c-origin',
      limit: 20,
    })
    vi.mocked(getBackgroundProcessLogs).mockReturnValueOnce(null)
    await expect(async () => t.handler(originCtx, { action: 'logs', projectId: 'p1', pid: 404 })).rejects.toThrow(/expired/)
  })
})

describe('registerTieredTool per-request active project', () => {
  type ToolCb = (args: Record<string, unknown>, extra?: ToolHandlerExtra) => Promise<{ content: Array<{ text: string }>; isError?: boolean }>
  let db: DbInstance
  let captured: ToolCb | undefined
  const fakeServer = {
    registerTool: (_name: string, _cfg: unknown, cb: ToolCb) => {
      captured = cb
    },
  } as unknown as McpServer

  beforeEach(() => {
    _resetAgentCapabilitiesForTest()
    db = initDesktopDb(':memory:')
    captured = undefined
  })

  const capabilityExtra = (mode: 'live' | 'alone', projectId: string | null, conversationId = 'conv-test'): ToolHandlerExtra => {
    const token = mintAgentCapability({ conversationId, projectId, mode })
    return { requestInfo: { headers: { [AGENT_CAPABILITY_HEADER]: token } } }
  }

  it('the capability pins the project for that call only', async () => {
    const ctx = makeCtx(db)
    registerTieredTool(fakeServer, ctx, {
      name: 'echo',
      title: 'Echo',
      description: 'echo active project',
      tier: 'read',
      inputSchema: {},
      handler: (c) => ({ active: getActiveProject(c) }),
    })
    const extra = capabilityExtra('live', 'proj-42')
    const r1 = await captured!({}, extra)
    expect(payloadOf(r1).active).toBe('proj-42')
    // A subsequent external call must not inherit the capability context.
    const r2 = await captured!({})
    expect(payloadOf(r2).active).toBeNull()
    expect(getActiveProject(ctx)).toBeNull()
  })

  it('a capability Home binding overrides sticky selection with explicit null', async () => {
    const ctx = makeCtx(db)
    registerTieredTool(fakeServer, ctx, {
      name: 'echo2',
      title: 'Echo2',
      description: 'echo active project',
      tier: 'read',
      inputSchema: {},
      handler: (c) => ({ active: getActiveProject(c) }),
    })
    ctx.sessionState = { activeProjectId: 'sticky-1' }
    try {
      const r1 = await captured!({})
      expect(payloadOf(r1).active).toBe('sticky-1')
      const extra = capabilityExtra('live', null)
      const r2 = await captured!({}, extra)
      expect(payloadOf(r2).active).toBeNull()
      // The override was per-request: sticky selection survives.
      const r3 = await captured!({})
      expect(payloadOf(r3).active).toBe('sticky-1')
    } finally {
      ctx.sessionState = { activeProjectId: null }
    }
  })

  it('mcp.activity carries the per-request project as affectedProjectId', async () => {
    const seen: Array<Record<string, unknown>> = []
    const ctx: McpToolContext = { ...makeCtx(db), broadcast: (msg) => seen.push(msg as unknown as Record<string, unknown>) }
    registerTieredTool(fakeServer, ctx, {
      name: 'mutate',
      title: 'Mutate',
      description: 'a write tool',
      tier: 'write',
      inputSchema: {},
      handler: () => ({ ok: true }),
    })
    const extra = capabilityExtra('live', 'proj-77')
    const r = await captured!({}, extra)
    expect(r.isError).toBeFalsy()
    const activity = seen.find((m) => m.type === 'mcp.activity')
    expect(activity?.affectedProjectId).toBe('proj-77')
  })

  it('ignores spoofed project/tier headers without a capability', async () => {
    const ctx = makeCtx(db)
    registerTieredTool(fakeServer, ctx, {
      name: 'echo-spoof', title: 'EchoSpoof', description: '', tier: 'read', inputSchema: {},
      handler: (c) => ({ active: getActiveProject(c), firstParty: c.firstPartyAgent }),
    })
    const r = await captured!({}, { requestInfo: { headers: {
      [AGENT_PROJECT_HEADER]: 'proj-spoofed',
      [AGENT_TIER_HEADER]: 'autonomous',
    } } })
    expect(payloadOf(r)).toEqual({ active: null })
  })
})

// ── registerTieredTool per-request origin conversation (safe-pr-review-flow) ──
describe('registerTieredTool per-request origin conversation', () => {
  type ToolCb = (args: Record<string, unknown>, extra?: ToolHandlerExtra) => Promise<{ content: Array<{ text: string }>; isError?: boolean }>
  let db: DbInstance
  let captured: ToolCb | undefined
  const fakeServer = {
    registerTool: (_name: string, _cfg: unknown, cb: ToolCb) => {
      captured = cb
    },
  } as unknown as McpServer

  beforeEach(() => {
    _resetAgentCapabilitiesForTest()
    db = initDesktopDb(':memory:')
    captured = undefined
    registerTieredTool(fakeServer, makeCtx(db), {
      name: 'echo-origin',
      title: 'EchoOrigin',
      description: 'echo per-call origin conversation + project pin',
      tier: 'read',
      inputSchema: {},
      handler: (c) => ({ origin: c.originConversationId, project: getActiveProject(c) }),
    })
  })

  const extraWithCapability = (conversationId: string, projectId: string | null = null): { extra: ToolHandlerExtra; token: string } => {
    const token = mintAgentCapability({ conversationId, projectId, mode: 'live' })
    return { extra: { requestInfo: { headers: { [AGENT_CAPABILITY_HEADER]: token } } }, token }
  }

  it('a capability lands its origin on the per-call context only', async () => {
    const { extra } = extraWithCapability('conv-abc-1')
    const r1 = await captured!({}, extra)
    expect(payloadOf(r1).origin).toBe('conv-abc-1')
    // A subsequent external call must not inherit it.
    const r2 = await captured!({})
    expect(payloadOf(r2).origin).toBeUndefined()
  })

  it('ignores legacy conversation/project/tier headers without capability proof', async () => {
    const r = await captured!({}, { requestInfo: { headers: {
      [AGENT_CONVERSATION_HEADER]: 'conv-spoofed',
      [AGENT_PROJECT_HEADER]: 'proj-spoofed',
      [AGENT_TIER_HEADER]: 'autonomous',
    } } })
    expect(payloadOf(r)).toEqual({ project: null })
  })

  it('derives conversation and project from the same capability binding', async () => {
    const { extra } = extraWithCapability('conv-42', 'proj-42')
    const r = await captured!({}, extra)
    const parsed = payloadOf(r)
    expect(parsed.origin).toBe('conv-42')
    expect(parsed.project).toBe('proj-42')
  })

  it('a revoked capability is rejected instead of gaining external-client permissions', async () => {
    const { extra, token } = extraWithCapability('conv-revoked', 'proj-revoked')
    revokeAgentCapability(token)
    const r = await captured!({}, extra)
    expect(r.isError).toBe(true)
    expect(errorMessage(r)).toContain('revoked')
  })
})

function mockRes(): { res: Response; status: ReturnType<typeof vi.fn> } {
  const json = vi.fn()
  const status = vi.fn(() => ({ json }))
  return { res: { status } as unknown as Response, status }
}
