// These fixtures exercise the CLI/MCP fallback; native protocols have dedicated integration suites.
vi.mock('./providers/live-session', () => ({ nativeLiveSessionRunner: () => undefined }))

import { describe, it, expect, beforeEach, vi } from 'vitest'
import express from 'express'
import { initDesktopDb, setDesktopSetting, type DbInstance } from './desktop-db'
import { appendEvent, createJob, initDb } from './db'
import {
  normalizeLevel,
  nextLevel,
  levelForTierName,
  tierNameForLevel,
  levelAllowsTier,
  levelFromHeader,
  tierNeedsApproval,
  AGENT_TIER_HEADER,
  AGENT_TIER_ENV,
  AGENT_CAPABILITY_HEADER,
  AGENT_CAPABILITY_FILE_ENV,
} from './modules/missions/runtime/agent-tier'
import {
  archiveAgentConversation,
  softDeleteAgentConversation,
  restoreAgentConversation,
  createAgentConversation,
  missionDefaultTierLevel,
  setMissionDefaultTierLevel,
  getAgentConversation,
  listAgentConversations,
  updateAgentConversation,
  deleteAgentConversation,
  addAgentMessage,
  listAgentMessages,
} from './modules/agents/runtime/agent-store'
import { buildSpecrailsMcpEntry, buildAgentMcpArgs, resolveBridgeScript, resolveNodeCommand, mergeSpecrailsIntoWorkspaceMcp, prepareAgentMcp } from './agent-mcp-config'
import {
  ensureAgentCwd,
  ensureAgentConversationCwd,
  agentCwdPath,
  agentConversationCwdPath,
  removeAgentCwd,
} from './modules/missions/runtime/agent-cwd-manager'
import { registerTieredTool, setActiveProject, getActiveProject, type McpToolContext, type McpToolSpec, type ToolHandlerExtra } from './mcp/tools/types'
import { AGENT_PROJECT_HEADER } from './modules/missions/runtime/agent-tier'
import { MobileEventBus } from './mobile/mobile-event-bus'
import type { ProjectRegistry } from './project-registry'
import { _resetAgentCapabilitiesForTest, mintAgentCapability } from './mcp/agent-capability'
import fs from 'fs'
import { getAgentInput } from './modules/missions/runtime/agent-input-store'
import os from 'os'

// ── agent-tier (pure ladder) ──────────────────────────────────────────────────
describe('agent-tier', () => {
  it('normalizeLevel clamps numbers, names and junk', () => {
    expect(normalizeLevel(2)).toBe(2)
    expect(normalizeLevel('3')).toBe(3)
    expect(normalizeLevel('operate')).toBe(2)
    expect(normalizeLevel(9)).toBe(0)
    expect(normalizeLevel('nonsense')).toBe(0)
    expect(normalizeLevel(undefined)).toBe(0)
  })

  it('nextLevel cycles 0→1→2→3→0', () => {
    expect([nextLevel(0), nextLevel(1), nextLevel(2), nextLevel(3)]).toEqual([1, 2, 3, 0])
  })

  it('name ↔ level round-trips', () => {
    expect(levelForTierName('autonomous')).toBe(3)
    expect(levelForTierName('bogus')).toBeNull()
    expect(tierNameForLevel(0)).toBe('observe')
  })

  it('levelAllowsTier is cumulative', () => {
    expect(levelAllowsTier(0, 'read')).toBe(true)
    expect(levelAllowsTier(0, 'write')).toBe(false)
    expect(levelAllowsTier(1, 'write')).toBe(true)
    expect(levelAllowsTier(1, 'ai-spawn')).toBe(false)
    expect(levelAllowsTier(2, 'ai-spawn')).toBe(true)
    expect(levelAllowsTier(2, 'destructive')).toBe(false)
    expect(levelAllowsTier(3, 'destructive')).toBe(true)
  })

  it('levelFromHeader parses names, numbers and rejects junk', () => {
    expect(levelFromHeader('operate')).toBe(2)
    expect(levelFromHeader('2')).toBe(2)
    expect(levelFromHeader(['edit'])).toBe(1)
    expect(levelFromHeader(undefined)).toBeNull()
    expect(levelFromHeader('')).toBeNull()
    expect(levelFromHeader('nope')).toBeNull()
    expect(levelFromHeader('7')).toBeNull()
  })

  it('tierNeedsApproval flags cost + destructive', () => {
    expect(tierNeedsApproval('read')).toBe(false)
    expect(tierNeedsApproval('write')).toBe(false)
    expect(tierNeedsApproval('ai-spawn')).toBe(true)
    expect(tierNeedsApproval('destructive')).toBe(true)
  })

  it('header/env constant names are stable', () => {
    expect(AGENT_TIER_HEADER).toBe('x-specrails-agent-tier')
    expect(AGENT_TIER_ENV).toBe('SPECRAILS_AGENT_TIER')
    expect(AGENT_CAPABILITY_HEADER).toBe('x-specrails-agent-capability')
    expect(AGENT_CAPABILITY_FILE_ENV).toBe('SPECRAILS_AGENT_CAPABILITY_FILE')
  })
})

// ── agent-store (app-global persistence) ──────────────────────────────────────
describe('agent-store', () => {
  let db: DbInstance
  beforeEach(() => {
    db = initDesktopDb(':memory:')
  })

  it('creates, lists, gets, patches and deletes conversations', () => {
    const c = createAgentConversation(db, { provider: 'claude', pinnedProjectId: 'p1', tierLevel: 2 })
    expect(c.provider).toBe('claude')
    expect(c.pinned_project_id).toBe('p1')
    expect(c.tier_level).toBe(2)
    expect(getAgentConversation(db, c.id)?.id).toBe(c.id)
    expect(listAgentConversations(db).map((x) => x.id)).toContain(c.id)
    expect(c.archivedAt).toBeNull()
    expect(c).not.toHaveProperty('archived_at')

    const patched = updateAgentConversation(db, c.id, { title: 'Hi', session_id: 's1', tier_level: 3 })
    expect(patched?.title).toBe('Hi')
    expect(patched?.session_id).toBe('s1')
    expect(patched?.tier_level).toBe(3)

    deleteAgentConversation(db, c.id)
    expect(getAgentConversation(db, c.id)).toBeUndefined()
  })

  it('only soft deletes archived missions and Undo retains archive state', () => {
    const c = createAgentConversation(db)
    expect(softDeleteAgentConversation(db, c.id)).toBe(false)
    archiveAgentConversation(db, c.id, new Date('2026-01-01T00:00:00.000Z'))
    expect(softDeleteAgentConversation(db, c.id)).toBe(true)
    expect(restoreAgentConversation(db, c.id)?.archivedAt).toBe('2026-01-01T00:00:00.000Z')
  })

  it('defaults a bare conversation to claude at the person\'s default level (autonomous until they choose)', () => {
    const c = createAgentConversation(db)
    expect(c.provider).toBe('claude')
    expect(c.tier_level).toBe(3)
    expect(c.pinned_project_id).toBeNull()
    setMissionDefaultTierLevel(db, 0)
    expect(missionDefaultTierLevel(db)).toBe(0)
    expect(createAgentConversation(db).tier_level).toBe(0)
  })

  it('adds + lists messages in order and cascade-deletes', () => {
    const c = createAgentConversation(db)
    addAgentMessage(db, { conversationId: c.id, role: 'user', content: 'hello' })
    addAgentMessage(db, { conversationId: c.id, role: 'assistant', content: 'world' })
    const msgs = listAgentMessages(db, c.id)
    expect(msgs.map((m) => m.content)).toEqual(['hello', 'world'])
    deleteAgentConversation(db, c.id)
    expect(listAgentMessages(db, c.id)).toEqual([])
  })
})

// ── agent-mcp-config (bridge wiring, no token inlined) ─────────────────────────
describe('agent-mcp-config', () => {
  it('resolves the bundled bridge script + a node command', () => {
    expect(resolveBridgeScript()).toContain('specrails-mcp.js')
    expect(typeof resolveNodeCommand()).toBe('string')
  })

  const capability = 'c'.repeat(43)

  it('builds an external specrails entry carrying only the port', () => {
    const entry = buildSpecrailsMcpEntry({ port: 4321 })
    expect(entry).not.toBeNull()
    expect(entry!.args[0]).toContain('specrails-mcp.js')
    expect(entry!.env.SPECRAILS_MCP_PORT).toBe('4321')
    expect(entry!.env).not.toHaveProperty(AGENT_CAPABILITY_FILE_ENV)
  })

  it('writes a --mcp-config file using a capability file, not context headers', () => {
    const args = buildAgentMcpArgs({ conversationId: 'conv-1', port: 4200, capability })
    expect(args[0]).toBe('--mcp-config')
    const file = args[1]
    const json = JSON.parse(fs.readFileSync(file, 'utf-8'))
    expect(json.mcpServers.specrails.args[0]).toContain('specrails-mcp.js')
    expect(json.mcpServers.specrails.env.SPECRAILS_AGENT_CAPABILITY_FILE).toContain('mcp.capability')
    expect(json.mcpServers.specrails.env).not.toHaveProperty('SPECRAILS_AGENT_TIER')
    expect(JSON.stringify(json)).not.toContain(capability)
  })

  it('rejects an unsafe conversation id', () => {
    expect(() => buildAgentMcpArgs({ conversationId: '../evil', port: 4200, capability })).toThrow(/unsafe/)
    expect(() => buildAgentMcpArgs({ conversationId: 'x'.repeat(65), port: 4200, capability })).toThrow(/unsafe/)
  })

  it('prepareAgentMcp is provider-aware: claude → --mcp-config', () => {
    const w = prepareAgentMcp({ adapterId: 'claude', conversationId: 'c-claude', cwd: os.tmpdir(), port: 4200, capability })
    expect(w.extraArgs[0]).toBe('--mcp-config')
    expect(w.env).toEqual({})
  })

  it('prepareAgentMcp: codex → inline -c overrides (no CODEX_HOME, auth intact)', () => {
    const w = prepareAgentMcp({ adapterId: 'codex', conversationId: 'c-codex', cwd: os.tmpdir(), port: 4242, capability })
    expect(w.env).toEqual({}) // no CODEX_HOME override
    const joined = w.extraArgs.join(' ')
    expect(w.extraArgs.filter((a) => a === '-c').length).toBeGreaterThanOrEqual(3)
    expect(joined).toContain('mcp_servers.specrails.command=')
    expect(joined).toContain('mcp_servers.specrails.args=')
    expect(joined).toContain('specrails-mcp.js')
    expect(joined).toContain('mcp_servers.specrails.env.SPECRAILS_MCP_PORT="4242"')
    expect(joined).toContain('SPECRAILS_AGENT_CAPABILITY_FILE')
    expect(joined).not.toContain(capability)
  })

  it('prepareAgentMcp: gemini → writes native project settings in the cwd', () => {
    const cwd = fs.mkdtempSync(`${os.tmpdir()}/agent-gem-`)
    const w = prepareAgentMcp({ adapterId: 'gemini', conversationId: 'c-gem', cwd, port: 4200, capability })
    expect(w.extraArgs).toEqual([])
    const json = JSON.parse(fs.readFileSync(`${cwd}/.gemini/settings.json`, 'utf-8'))
    expect(json.mcpServers.specrails.args[0]).toContain('specrails-mcp.js')
  })

  it('Part A: merges specrails into Kimi project mcp.json without replacing other servers', () => {
    const ws = fs.mkdtempSync(`${os.tmpdir()}/agent-kimi-ws-`)
    fs.mkdirSync(`${ws}/.kimi-code`, { recursive: true })
    fs.writeFileSync(
      `${ws}/.kimi-code/mcp.json`,
      JSON.stringify({ mcpServers: { serena: { command: 'uvx' } }, other: 1 }),
    )
    expect(mergeSpecrailsIntoWorkspaceMcp(ws, 4242, 'kimi')).toBe(true)
    const json = JSON.parse(fs.readFileSync(`${ws}/.kimi-code/mcp.json`, 'utf-8'))
    expect(json.mcpServers.serena).toEqual({ command: 'uvx' })
    expect(json.mcpServers.specrails.env.SPECRAILS_MCP_PORT).toBe('4242')
    expect(json.other).toBe(1)
    expect(JSON.stringify(json)).not.toMatch(/mcp\.token|Bearer/i)
  })

  it('Part A: merges specrails into a workspace .mcp.json, preserving others, no token', () => {
    const ws = fs.mkdtempSync(`${os.tmpdir()}/agent-ws-`)
    fs.writeFileSync(`${ws}/.mcp.json`, JSON.stringify({ mcpServers: { serena: { command: 'uvx' } }, other: 1 }))
    expect(mergeSpecrailsIntoWorkspaceMcp(ws, 4242)).toBe(true)
    const json = JSON.parse(fs.readFileSync(`${ws}/.mcp.json`, 'utf-8'))
    expect(json.mcpServers.serena).toEqual({ command: 'uvx' }) // preserved
    expect(json.mcpServers.specrails.env.SPECRAILS_MCP_PORT).toBe('4242')
    expect(json.other).toBe(1) // top-level preserved
    expect(JSON.stringify(json)).not.toMatch(/mcp\.token|Bearer/i)
    // idempotent + recovers from a corrupt file
    fs.writeFileSync(`${ws}/.mcp.json`, 'not json{')
    expect(mergeSpecrailsIntoWorkspaceMcp(ws, 4242)).toBe(true)
    expect(JSON.parse(fs.readFileSync(`${ws}/.mcp.json`, 'utf-8')).mcpServers.specrails).toBeTruthy()
  })
})

// ── agent-cwd-manager ─────────────────────────────────────────────────────────
describe('agent-cwd-manager', () => {
  it('materializes operator instruction files and cleans up', () => {
    const dir = ensureAgentCwd()
    expect(dir).toBe(agentCwdPath())
    for (const f of ['CLAUDE.md', 'AGENTS.md', 'GEMINI.md']) {
      expect(fs.existsSync(`${dir}/${f}`)).toBe(true)
    }
    expect(fs.readFileSync(`${dir}/CLAUDE.md`, 'utf-8')).toMatch(/operator/i)

    // A pre-fix Gemini turn may have left cwd-discovered MCP config in the
    // shared directory. Re-materialising the global Claude/Codex cwd removes
    // those app-generated files so they cannot load a live foreign capability.
    fs.writeFileSync(`${dir}/.mcp.json`, '{}')
    fs.mkdirSync(`${dir}/.gemini`, { recursive: true })
    fs.writeFileSync(`${dir}/.gemini/settings.json`, '{}')
    ensureAgentCwd()
    expect(fs.existsSync(`${dir}/.mcp.json`)).toBe(false)
    expect(fs.existsSync(`${dir}/.gemini/settings.json`)).toBe(false)

    removeAgentCwd()
    expect(fs.existsSync(dir)).toBe(false)
  })

  it('materializes distinct provider-state cwd trees per conversation', () => {
    const first = ensureAgentConversationCwd('conversation-a')
    const second = ensureAgentConversationCwd('conversation-b')
    expect(first).toBe(agentConversationCwdPath('conversation-a'))
    expect(second).toBe(agentConversationCwdPath('conversation-b'))
    expect(first).not.toBe(second)
    expect(fs.readFileSync(`${first}/GEMINI.md`, 'utf-8')).toMatch(/operator/i)
    expect(fs.readFileSync(`${second}/GEMINI.md`, 'utf-8')).toMatch(/operator/i)
    expect(() => ensureAgentConversationCwd('../escape')).toThrow(/unsafe/)
    removeAgentCwd()
  })
})

// ── authenticated capability at the central chokepoint ───────────────────────
describe('registerTieredTool agent capability', () => {
  let db: DbInstance
  let captured: ((args: Record<string, unknown>, extra?: ToolHandlerExtra) => Promise<{ isError?: boolean; content: { text: string }[] }>) | null
  let ctx: McpToolContext

  const fakeServer = {
    registerTool: (_name: string, _def: unknown, handler: typeof captured) => {
      captured = handler
    },
  }

  function writeSpec(): McpToolSpec {
    return {
      name: 'demo',
      title: 'Demo',
      description: 'demo',
      tier: (args) => (args.action === 'delete' ? 'destructive' : args.action === 'run' ? 'ai-spawn' : 'write'),
      hintTier: 'write',
      inputSchema: {},
      handler: () => ({ ok: true }),
    }
  }

  beforeEach(() => {
    _resetAgentCapabilitiesForTest()
    db = initDesktopDb(':memory:')
    captured = null
    ctx = { registry: {} as ProjectRegistry, desktopDb: db, broadcast: () => {}, eventBus: new MobileEventBus(), desktopPort: 4200 }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    registerTieredTool(fakeServer as any, ctx, writeSpec())
  })

  function withCapability(tierLevel: 0 | 1 | 2 | 3, projectId: string | null = null): ToolHandlerExtra {
    const token = mintAgentCapability({ conversationId: 'conv-cap', projectId, tierLevel })
    return { requestInfo: { headers: { [AGENT_CAPABILITY_HEADER]: token } } }
  }

  it('uses the server-side capability ladder in place of Settings tiers', async () => {
    // observe: a write action is refused even though Settings could allow it
    const r1 = await captured!({ action: 'create' }, withCapability(0))
    expect(r1.isError).toBe(true)
    // edit: write allowed, ai-spawn still refused
    expect((await captured!({ action: 'create' }, withCapability(1))).isError).toBeFalsy()
    expect((await captured!({ action: 'run' }, withCapability(1))).isError).toBe(true)
    // operate: ai-spawn allowed, destructive refused
    expect((await captured!({ action: 'run' }, withCapability(2))).isError).toBeFalsy()
    expect((await captured!({ action: 'delete' }, withCapability(2))).isError).toBe(true)
    // autonomous: destructive allowed
    expect((await captured!({ action: 'delete' }, withCapability(3))).isError).toBeFalsy()
  })

  it('falls back to Settings tiers when no agent capability is present', async () => {
    // Every tier is on by default → a write action is allowed out of the box.
    expect((await captured!({ action: 'create' })).isError).toBeFalsy()
    // The user opts the write tier out in Settings ▸ MCP → refused.
    setDesktopSetting(db, 'mcp_tier_write', 'false')
    expect((await captured!({ action: 'create' })).isError).toBe(true)
    setDesktopSetting(db, 'mcp_tier_write', 'true')
    expect((await captured!({ action: 'create' })).isError).toBeFalsy()
  })

  it('derives project + conversation from the capability and ignores spoofed headers', async () => {
    setActiveProject(null)
    const echo: McpToolSpec = {
      name: 'echo', title: 'Echo', description: '', tier: 'read', inputSchema: {},
      handler: (c) => ({ active: getActiveProject(c), conversation: c.originConversationId, firstParty: c.firstPartyAgent }),
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    registerTieredTool(fakeServer as any, ctx, echo)
    const trusted = withCapability(0, 'proj-bound')
    trusted.requestInfo!.headers![AGENT_PROJECT_HEADER] = 'proj-spoofed'
    const r = await captured!({}, trusted)
    expect(JSON.parse(r.content[0].text).data).toMatchObject({
      active: 'proj-bound',
      conversation: 'conv-cap',
      firstParty: true,
    })

    const spoofOnly: ToolHandlerExtra = { requestInfo: { headers: {
      [AGENT_TIER_HEADER]: 'autonomous',
      [AGENT_PROJECT_HEADER]: 'proj-spoofed',
    } } }
    const untrusted = await captured!({}, spoofOnly)
    expect(JSON.parse(untrusted.content[0].text).data).toMatchObject({ active: null })
  })

  it('legacy autonomous header cannot bypass disabled Settings tiers', async () => {
    setDesktopSetting(db, 'mcp_tier_destructive', 'false') // user opted destructive out
    const spoof: ToolHandlerExtra = { requestInfo: { headers: { [AGENT_TIER_HEADER]: 'autonomous' } } }
    expect((await captured!({ action: 'delete' }, spoof)).isError).toBe(true)
  })
})

// ── agent-chat-router (app-level REST) ────────────────────────────────────────
import { createAgentChatRouter } from './modules/missions/runtime/agent-chat-router'
import type { AgentChatManager } from './modules/missions/runtime/agent-chat-manager'

function makeApp(db: DbInstance, manager: Partial<AgentChatManager>) {
  const app = express()
  app.use(express.json())
  app.use('/api/agent', createAgentChatRouter({ manager: {
    notifyConversationCreated: vi.fn(),
    notifyTitle: vi.fn(),
    pendingMessages: () => [],
    conversationLive: () => ({ isStreaming: false, streamingText: '', startedAt: undefined }),
    sessionState: () => null,
    ...manager,
  } as AgentChatManager, desktopDb: db }))
  return app
}

async function req(
  app: express.Express,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; body: any }> {
  // Minimal in-process HTTP via supertest-free fetch against an ephemeral listen.
  const fixture = await listenOnLoopback(app)
  try {
    const res = await fetch(`${fixture.baseUrl}${path}`, {
      method,
      // Each request owns a different ephemeral server. Never pool its socket
      // for a later test whose server may reuse the same port.
      headers: { connection: 'close', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
    const text = await res.text()
    return { status: res.status, body: text ? JSON.parse(text) : null }
  } finally {
    await fixture.close()
  }
}

describe('agent-chat-router', () => {
  let db: DbInstance
  let sent: { id: string; text: string }[]
  let app: express.Express
  beforeEach(() => {
    db = initDesktopDb(':memory:')
    sent = []
    const manager: Partial<AgentChatManager> = {
      sendMessage: async (id, text) => {
        sent.push({ id, text })
      },
      abort: () => true,
      closeCoreSession: async () => {},
      isBusy: () => false,
    }
    app = makeApp(db, manager)
  })

  it('a conversation created without a provider starts on the machine primary (local-only ⇒ the local engine)', async () => {
    const { setDetectedProvidersSupplier } = await import('./provider-selection')
    const { createLocalAdapter } = await import('./providers/local-adapter')
    const { register, unregisterAdapter } = await import('./providers/registry')
    register(createLocalAdapter({ id: 'lmstudio', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:1234/v1' }), 'local')
    try {
      setDetectedProvidersSupplier(() => ['lmstudio'])
      const created = await req(app, 'POST', '/api/agent/conversations', {})
      expect(created.status).toBe(201)
      expect(created.body.conversation.provider).toBe('lmstudio')
      // The model catalog follows the same default.
      expect((await req(app, 'GET', '/api/agent/models')).body.provider).toBe('lmstudio')
      // A detected CLI still wins over the local engine.
      setDetectedProvidersSupplier(() => ['lmstudio', 'codex'])
      expect((await req(app, 'POST', '/api/agent/conversations', {})).body.conversation.provider).toBe('codex')
    } finally {
      setDetectedProvidersSupplier(null)
      unregisterAdapter('lmstudio')
    }
    // No snapshot ⇒ legacy claude.
    expect((await req(app, 'POST', '/api/agent/conversations', {})).body.conversation.provider).toBe('claude')
  })

  it('full lifecycle: create → list → get → patch → send → abort → delete', async () => {
    const created = await req(app, 'POST', '/api/agent/conversations', { provider: 'claude', tierLevel: 1 })
    expect(created.status).toBe(201)
    const id = created.body.conversation.id

    expect((await req(app, 'GET', '/api/agent/conversations')).body.conversations.length).toBe(1)

    const got = await req(app, 'GET', `/api/agent/conversations/${id}`)
    expect(got.body.conversation.id).toBe(id)
    expect(got.body.messages).toEqual([])

    const patched = await req(app, 'PATCH', `/api/agent/conversations/${id}`, { title: 'T', tierLevel: 2 })
    expect(patched.body.conversation.title).toBe('T')
    expect(patched.body.conversation.tier_level).toBe(2)

    const send = await req(app, 'POST', `/api/agent/conversations/${id}/send`, { text: 'do it', tierLevel: 3 })
    expect(send.status).toBe(202)
    expect(send.body.queued).toBe(false)
    expect(sent).toEqual([{ id, text: 'do it' }])
    // tier persisted before dispatch
    expect((await req(app, 'GET', `/api/agent/conversations/${id}`)).body.conversation.tier_level).toBe(3)

    expect((await req(app, 'POST', `/api/agent/conversations/${id}/abort`)).body.aborted).toBe(true)
    archiveAgentConversation(db, id)
    expect((await req(app, 'DELETE', `/api/agent/conversations/${id}`)).body.ok).toBe(true)
    expect((await req(app, 'GET', `/api/agent/conversations/${id}`)).status).toBe(404)
  })

  it('clears the session id AND model when the provider changes', async () => {
    const created = await req(app, 'POST', '/api/agent/conversations', { provider: 'claude', model: 'opus' })
    const id = created.body.conversation.id
    updateAgentConversation(db, id, { session_id: 'claude-session' })
    const patched = await req(app, 'PATCH', `/api/agent/conversations/${id}`, { provider: 'codex' })
    expect(patched.body.conversation.provider).toBe('codex')
    expect(patched.body.conversation.session_id).toBeNull()
    expect(patched.body.conversation.model).toBeNull() // sonnet/opus don't apply to codex
  })

  it('GET /models returns the provider catalog', async () => {
    const claude = await req(app, 'GET', '/api/agent/models?provider=claude')
    expect(claude.body.models.some((m: { value: string }) => m.value === 'sonnet')).toBe(true)
    const codex = await req(app, 'GET', '/api/agent/models?provider=codex')
    expect(codex.body.models.some((m: { value: string }) => m.value === 'gpt-6.1-sol')).toBe(true)
    const kimi = await req(app, 'GET', '/api/agent/models?provider=kimi')
    expect(kimi.body.customModelAliases).toBe(true)
    expect(kimi.body.models.some((m: { value: string }) => m.value === 'k3')).toBe(true)
  })

  it('validates an explicit model against the provider catalog', async () => {
    const c = await req(app, 'POST', '/api/agent/conversations', { provider: 'codex' })
    const id = c.body.conversation.id
    expect((await req(app, 'PATCH', `/api/agent/conversations/${id}`, { model: 'sonnet' })).status).toBe(400)
    const ok = await req(app, 'PATCH', `/api/agent/conversations/${id}`, { model: 'gpt-6.1-sol' })
    expect(ok.body.conversation.model).toBe('gpt-6.1-sol')
    expect((await req(app, 'PATCH', `/api/agent/conversations/${id}`, { model: 'gpt-5.5' })).status).toBe(400)
  })

  it('preserves safe custom Kimi aliases and rejects unsafe argv-like values', async () => {
    const alias = 'moonshot-team/private-coder:v2'
    const created = await req(app, 'POST', '/api/agent/conversations', {
      provider: 'kimi',
      model: alias,
      reasoningEffort: 'max',
    })
    expect(created.status).toBe(201)
    expect(created.body.conversation.model).toBe(alias)
    // Custom aliases do not inherit K3 effort.
    expect(created.body.conversation.reasoning_effort).toBeNull()

    const patched = await req(
      app,
      'PATCH',
      `/api/agent/conversations/${created.body.conversation.id}`,
      { model: 'registry.example/coder-v3' },
    )
    expect(patched.status).toBe(200)
    expect(patched.body.conversation.model).toBe('registry.example/coder-v3')

    for (const model of ['--yolo', 'team/model with-space', 'team/model\n--plan']) {
      expect((await req(app, 'POST', '/api/agent/conversations', {
        provider: 'kimi',
        model,
      })).status).toBe(400)
      expect((await req(
        app,
        'PATCH',
        `/api/agent/conversations/${created.body.conversation.id}`,
        { model },
      )).status).toBe(400)
    }
  })

  it('GET /models exposes per-provider reasoning-effort tiers (gemini: none)', async () => {
    const claude = await req(app, 'GET', '/api/agent/models?provider=claude')
    expect(claude.body.efforts).toEqual(['low', 'medium', 'high', 'xhigh'])
    const codex = await req(app, 'GET', '/api/agent/models?provider=codex')
    expect(codex.body.efforts).toEqual(['low', 'medium', 'high', 'xhigh', 'max', 'ultra'])
    const gemini = await req(app, 'GET', '/api/agent/models?provider=gemini')
    expect(gemini.body.efforts).toEqual([])
    const kimiK3 = await req(app, 'GET', '/api/agent/models?provider=kimi&model=k3')
    expect(kimiK3.body.efforts).toEqual(['low', 'high', 'max'])
    const kimiCoding = await req(app, 'GET', '/api/agent/models?provider=kimi&model=kimi-for-coding')
    expect(kimiCoding.body.efforts).toEqual([])
  })

  it('validates reasoningEffort against the provider catalog and clears it on provider switch', async () => {
    const c = await req(app, 'POST', '/api/agent/conversations', { provider: 'claude', reasoningEffort: 'xhigh' })
    const id = c.body.conversation.id
    expect(c.body.conversation.reasoning_effort).toBe('xhigh')
    // codex has no xhigh → invalid for the target provider on an explicit pick
    expect((await req(app, 'PATCH', `/api/agent/conversations/${id}`, { reasoningEffort: 'bogus' })).status).toBe(400)
    // provider switch clears the stale effort (xhigh is claude-only)
    const switched = await req(app, 'PATCH', `/api/agent/conversations/${id}`, { provider: 'codex' })
    expect(switched.body.conversation.reasoning_effort).toBeNull()
    // an in-catalog pick for the new provider sticks; null resets to default
    const set = await req(app, 'PATCH', `/api/agent/conversations/${id}`, { reasoningEffort: 'low' })
    expect(set.body.conversation.reasoning_effort).toBe('low')
    const reset = await req(app, 'PATCH', `/api/agent/conversations/${id}`, { reasoningEffort: null })
    expect(reset.body.conversation.reasoning_effort).toBeNull()
  })

  it('clears Kimi effort on a non-K3 model and rejects a no-op override', async () => {
    const created = await req(app, 'POST', '/api/agent/conversations', {
      provider: 'kimi',
      model: 'k3',
      reasoningEffort: 'high',
    })
    const id = created.body.conversation.id
    expect(created.body.conversation.reasoning_effort).toBe('high')

    const switched = await req(app, 'PATCH', `/api/agent/conversations/${id}`, {
      model: 'kimi-for-coding',
    })
    expect(switched.status).toBe(200)
    expect(switched.body.conversation.model).toBe('kimi-for-coding')
    expect(switched.body.conversation.reasoning_effort).toBeNull()
    expect((await req(app, 'PATCH', `/api/agent/conversations/${id}`, {
      reasoningEffort: 'high',
    })).status).toBe(400)

    const restored = await req(app, 'PATCH', `/api/agent/conversations/${id}`, {
      model: 'k3',
      reasoningEffort: 'max',
    })
    expect(restored.status).toBe(200)
    expect(restored.body.conversation.reasoning_effort).toBe('max')
  })

  it('rejects unknown provider and empty send text', async () => {
    expect((await req(app, 'POST', '/api/agent/conversations', { provider: 'bogus' })).status).toBe(400)
    const c = await req(app, 'POST', '/api/agent/conversations', {})
    expect((await req(app, 'POST', `/api/agent/conversations/${c.body.conversation.id}/send`, { text: '  ' })).status).toBe(400)
    expect((await req(app, 'POST', '/api/agent/conversations/missing/send', { text: 'x' })).status).toBe(404)
  })

  it('reports queued=true when a turn is in flight and forwards the queueId', async () => {
    const captured: unknown[] = []
    const busyManager: Partial<AgentChatManager> = {
      sendMessage: async (_id, _text, options) => {
        captured.push(options)
      },
      abort: () => true,
      closeCoreSession: async () => {},
      isBusy: () => true,
    }
    const busyApp = makeApp(db, busyManager)
    const c = await req(busyApp, 'POST', '/api/agent/conversations', {})
    const send = await req(busyApp, 'POST', `/api/agent/conversations/${c.body.conversation.id}/send`, {
      text: 'later please',
      queueId: 'q-front-1',
    })
    expect(send.status).toBe(202)
    expect(send.body.queued).toBe(true)
    expect((captured[0] as { queueId?: string }).queueId).toBe('q-front-1')
  })

  it('PATCH /queue/:queueId edits a parked message (404 unknown conv, 400 empty text, 409 once dispatched)', async () => {
    const edits: Array<[string, string, string]> = []
    let inQueue = true
    const mgr: Partial<AgentChatManager> = {
      sendMessage: async () => {},
      abort: () => true,
      closeCoreSession: async () => {},
      isBusy: () => true,
      editQueued: (id: string, queueId: string, text: string) => {
        if (!inQueue) return false
        edits.push([id, queueId, text])
        return true
      },
    }
    const qApp = makeApp(db, mgr)
    const c = await req(qApp, 'POST', '/api/agent/conversations', {})
    const id = c.body.conversation.id
    expect((await req(qApp, 'PATCH', '/api/agent/conversations/missing/queue/q-1', { text: 'x' })).status).toBe(404)
    expect((await req(qApp, 'PATCH', `/api/agent/conversations/${id}/queue/q-1`, { text: '   ' })).status).toBe(400)
    const ok = await req(qApp, 'PATCH', `/api/agent/conversations/${id}/queue/q-1`, { text: '  edited  ' })
    expect(ok.status).toBe(200)
    expect(ok.body.ok).toBe(true)
    expect(edits).toEqual([[id, 'q-1', 'edited']]) // trimmed before it reaches the manager
    // Once the drain loop consumed the slot the edit refuses with 409 — the
    // client keeps the user's text as a draft (never-lose-input).
    inQueue = false
    expect((await req(qApp, 'PATCH', `/api/agent/conversations/${id}/queue/q-1`, { text: 'late' })).status).toBe(409)
  })

  it('404s the whole surface when SPECRAILS_AGENT_CHAT=false', async () => {
    const prev = process.env.SPECRAILS_AGENT_CHAT
    process.env.SPECRAILS_AGENT_CHAT = 'false'
    try {
      expect((await req(app, 'GET', '/api/agent/conversations')).status).toBe(404)
    } finally {
      if (prev === undefined) delete process.env.SPECRAILS_AGENT_CHAT
      else process.env.SPECRAILS_AGENT_CHAT = prev
    }
  })
})

describe('mission queue action routes', () => {
  // Exercise real route handlers against a manager contract without binding a
  // socket or starting a provider. Other router tests cover HTTP middleware.
  function fixture(manager: Partial<AgentChatManager>) {
    const db = initDesktopDb(':memory:')
    const conversation = createAgentConversation(db)
    const router = createAgentChatRouter({ manager: {
      pendingMessages: () => [], isBusy: () => true, ...manager,
    } as AgentChatManager, desktopDb: db })
    const invoke = (method: string, path: string, params: Record<string, string>, body?: unknown) => {
      const layer = router.stack.find(layer => layer.route?.path === path && layer.route.methods[method])
      expect(layer).toBeDefined()
      const result = { status: 200, body: undefined as any }
      const response = {
        status(status: number) { result.status = status; return response },
        json(value: unknown) { result.body = value; return response },
      }
      layer!.route.stack.at(-1)!.handle({ params, body }, response, (error?: unknown) => { if (error) throw error })
      return result
    }
    return { db, id: conversation.id, invoke }
  }

  it.each([
    ['post', '/conversations/:id/queue/:queueId/steer', 'steerQueued'],
    ['delete', '/conversations/:id/queue/:queueId', 'removeQueued'],
  ] as const)('%s %s reports 404, success and claimed input conflicts without dispatching another message', (method, path, action) => {
    const handler = vi.fn(() => true), send = vi.fn(async () => {})
    const f = fixture({ [action]: handler, sendMessage: send })
    try {
      expect(f.invoke(method, path, { id: 'missing', queueId: 'q1' }).status).toBe(404)
      expect(handler).not.toHaveBeenCalled()
      expect(f.invoke(method, path, { id: f.id, queueId: 'q1' })).toEqual({ status: 200, body: { ok: true } })
      expect(handler).toHaveBeenCalledWith(f.id, 'q1')
      handler.mockReturnValue(false)
      expect(f.invoke(method, path, { id: f.id, queueId: 'q1' })).toEqual({ status: 409, body: { error: 'Message already dispatched' } })
      expect(send).not.toHaveBeenCalled()
    } finally { f.db.close() }
  })

  it('validates and forwards send mode while defaulting an ordinary busy send to queue', () => {
    const send = vi.fn(async () => {})
    const f = fixture({ sendMessage: send })
    try {
      const endpoint = '/conversations/:id/send', params = { id: f.id }
      for (const deliveryMode of [null, 'now', 1, {}]) {
        expect(f.invoke('post', endpoint, params, { text: 'Request.', deliveryMode }).status).toBe(400)
      }
      expect(send).not.toHaveBeenCalled()
      expect(f.invoke('post', endpoint, params, { text: 'Queued request.', queueId: 'normal' })).toMatchObject({ status: 202, body: { queued: true, deliveryMode: 'queue' } })
      const steered = f.invoke('post', endpoint, params, { text: 'Steered request.', queueId: 'urgent', deliveryMode: 'steer', attachments: { ids: ['image'] } })
      expect(steered).toMatchObject({ status: 202, body: { queued: true, deliveryMode: 'steer' } })
      expect(send).toHaveBeenLastCalledWith(f.id, 'Steered request.', expect.objectContaining({ deliveryMode: 'steer', queueId: 'urgent', attachmentIds: ['image'] }))
    } finally { f.db.close() }
  })

  it('reports the current mode from the pending entry when an original queue submission is retried after promotion', () => {
    const send = vi.fn(async () => {})
    const f = fixture({ sendMessage: send, pendingMessages: () => [{ queueId: 'promoted', text: 'Request.', deliveryMode: 'steer', timestamp: 'original', attachmentIds: [], contextRefs: [] }] })
    try {
      expect(f.invoke('post', '/conversations/:id/send', { id: f.id }, { text: 'Request.', queueId: 'promoted', deliveryMode: 'queue' })).toMatchObject({ status: 202, body: { queued: true, deliveryMode: 'steer' } })
    } finally { f.db.close() }
  })
})

// ── AgentChatManager (mock the spawn core) ────────────────────────────────────
import type { InvocationResult } from './modules/execution/runtime/spawn-lifecycle'
import type { AdapterEvent } from './providers/types'

vi.mock('./modules/execution/runtime/spawn-lifecycle', () => ({
  runAiCliInvocation: vi.fn(),
}))
import { runAiCliInvocation } from './modules/execution/runtime/spawn-lifecycle'
import { AgentChatManager as RealManager } from './modules/missions/runtime/agent-chat-manager'
import { listenOnLoopback } from './__fixtures__/loopback-test-server'

describe('AgentChatManager', () => {
  let db: DbInstance
  let events: { type: string; conversationId: string }[]
  let manager: RealManager
  beforeEach(() => {
    db = initDesktopDb(':memory:')
    events = []
    manager = new RealManager((m) => events.push(m as { type: string; conversationId: string }), db, 4200)
    vi.mocked(runAiCliInvocation).mockReset()
  })

  function fakeRun(streamEvents: AdapterEvent[], code = 0): void {
    vi.mocked(runAiCliInvocation).mockImplementation(async (hooks) => {
      hooks.onSpawn?.({ kill: () => true } as never)
      for (const ev of streamEvents) hooks.onEvent?.(ev)
      return { code, timedOut: false, spawnFailed: false, events: streamEvents, lastResultEvent: null, sessionId: null, stderrTail: '', child: null } as InvocationResult
    })
  }

  it('streams deltas, persists the assistant reply + session, emits agent_done', async () => {
    const c = createAgentConversation(db, { provider: 'claude' })
    fakeRun([
      { kind: 'text-delta', text: 'Hello ' },
      { kind: 'tool-use', name: 'specrails_specs', inputPreview: '' },
      { kind: 'text-delta', text: 'world' },
      { kind: 'session-started', sessionId: 'sess-9' },
    ])
    await manager.sendMessage(c.id, 'hi')
    const types = events.map((e) => e.type)
    expect(types).toContain('agent_stream')
    expect(types).toContain('agent_tool')
    expect(types).toContain('agent_done')
    const msgs = listAgentMessages(db, c.id)
    expect(msgs.map((m) => `${m.role}:${m.content}`)).toEqual(['user:hi', 'assistant:Hello world'])
    expect(getAgentConversation(db, c.id)?.session_id).toBe('sess-9')
  })

  it('persists and broadcasts the Claude context snapshot, and clears it when the session resets', async () => {
    const c = createAgentConversation(db, { provider: 'claude', model: 'sonnet' })
    const assistant = (usage: Record<string, number>, parent?: string) => ({
      kind: 'text-delta', text: 'ok', usage, model: 'claude-sonnet-4-5', ...(parent ? { parentToolUseId: parent } : {}),
    }) as AdapterEvent
    fakeRun([
      { kind: 'session-started', sessionId: 'sess-ctx', model: 'claude-sonnet-4-5' } as AdapterEvent,
      assistant({ input_tokens: 12, cache_creation_input_tokens: 600, cache_read_input_tokens: 18_000, output_tokens: 700 }),
      assistant({ input_tokens: 90_000 }, 'toolu_sub'),
      { kind: 'result', payload: { session_id: 'sess-ctx', modelUsage: { 'claude-sonnet-4-5': { contextWindow: 200_000 } } } },
    ])
    await manager.sendMessage(c.id, 'hi')
    const expected = { provider: 'claude', model: 'claude-sonnet-4-5', usedTokens: 18_612, windowTokens: 200_000, percent: 9, source: 'response' }
    expect(getAgentConversation(db, c.id)?.contextUsage).toMatchObject(expected)
    expect(events.find((e) => e.type === 'agent_context_usage')).toMatchObject({ conversationId: c.id, contextUsage: expected })

    events.length = 0
    fakeRun([{ kind: 'error', message: 'boom' }], 1)
    await manager.sendMessage(c.id, 'again')
    expect(getAgentConversation(db, c.id)?.contextUsage).toBeUndefined()
    expect(events.find((e) => e.type === 'agent_context_usage')).toMatchObject({ conversationId: c.id, contextUsage: null })
  })

  it('reads the Codex context snapshot from the session rollout', async () => {
    const c = createAgentConversation(db, { provider: 'codex' })
    const asked: string[] = []
    manager.setCodexRolloutReader(async (sessionId) => {
      asked.push(sessionId)
      return [
        JSON.stringify({ type: 'turn_context', payload: { model: 'gpt-5-codex' } }),
        JSON.stringify({ type: 'event_msg', payload: { type: 'token_count', info: { last_token_usage: { total_tokens: 68_000 }, model_context_window: 272_000 } } }),
      ].join('\n')
    })
    fakeRun([{ kind: 'session-started', sessionId: 'thread-1' }, { kind: 'text-delta', text: 'done' }])
    await manager.sendMessage(c.id, 'hi')
    await vi.waitFor(() => expect(getAgentConversation(db, c.id)?.contextUsage).toMatchObject({
      provider: 'codex', model: 'gpt-5-codex', usedTokens: 68_000, windowTokens: 272_000, percent: 25, source: 'session-file',
    }))
    expect(asked).toEqual(['thread-1'])
  })

  it('reads a Core-path Claude turn (no provider frames) from the session transcript, keeping the known window', async () => {
    const c = createAgentConversation(db, { provider: 'claude', model: 'sonnet' })
    // A stream-json turn first: it records the window.
    fakeRun([
      { kind: 'session-started', sessionId: 'sess-core', model: 'claude-sonnet-4-5' } as AdapterEvent,
      { kind: 'text-delta', text: 'ok', usage: { input_tokens: 10, cache_read_input_tokens: 990 } } as AdapterEvent,
      { kind: 'result', payload: { session_id: 'sess-core', modelUsage: { 'claude-sonnet-4-5': { contextWindow: 200_000 } } } },
    ])
    await manager.sendMessage(c.id, 'first')
    const asked: Array<[string, string | null]> = []
    manager.setClaudeTranscriptReader(async (sessionId, cwd) => {
      asked.push([sessionId, cwd])
      return JSON.stringify({ type: 'assistant', isSidechain: false, message: { model: 'claude-sonnet-4-5', usage: { input_tokens: 5, cache_creation_input_tokens: 1000, cache_read_input_tokens: 49_000 } } })
    })
    // A Core turn: only normalised events, provider session id from session.provider-ref.
    fakeRun([{ kind: 'session-started', sessionId: 'sess-core' }, { kind: 'text-delta', text: 'second' }])
    await manager.sendMessage(c.id, 'second')
    await vi.waitFor(() => expect(getAgentConversation(db, c.id)?.contextUsage).toMatchObject({
      provider: 'claude', usedTokens: 50_005, windowTokens: 200_000, percent: 25, source: 'session-file',
    }))
    expect(asked[0]?.[0]).toBe('sess-core')
    expect(asked[0]?.[1]).toEqual(expect.any(String))
  })

  it('expands selected context chips into rich job snapshots before invoking the provider', async () => {
    const projectDb = initDb(':memory:')
    const project = {
      id: 'p1',
      slug: 'my-project',
      name: 'MyProject',
      path: fs.mkdtempSync(`${os.tmpdir()}/agent-context-project-`),
      db_path: ':memory:',
      provider: 'claude',
      providers: ['claude'],
      added_at: '2026-07-06T10:00:00.000Z',
      last_seen_at: '2026-07-06T10:00:00.000Z',
    } as const
    const jobId = 'dc2a741e-1234-4d18-9b7a-111111111111'
    createJob(projectDb, {
      id: jobId,
      command: '/specrails:implement #42',
      started_at: '2026-07-06T10:01:00.000Z',
    })
    appendEvent(projectDb, jobId, 1, {
      event_type: 'log',
      source: 'stderr',
      payload: 'settings.json validation failed at line 12',
    })
    const registry = {
      getContext: (id: string) => id === project.id ? { project, db: projectDb } : undefined,
      getProjectRow: (id: string) => id === project.id ? project : undefined,
      listContexts: () => [{ project, db: projectDb }],
    } as unknown as ProjectRegistry
    manager = new RealManager((m) => events.push(m as { type: string; conversationId: string }), db, 4200, registry)
    let prompt = ''
    vi.mocked(runAiCliInvocation).mockImplementation(async (hooks) => {
      prompt = hooks.buildOpts.prompt
      hooks.onSpawn?.({ kill: () => true } as never)
      hooks.onEvent?.({ kind: 'text-delta', text: 'reviewed' })
      return { code: 0, timedOut: false, spawnFailed: false, events: [], lastResultEvent: null, sessionId: null, stderrTail: '', child: null } as InvocationResult
    })

    const c = createAgentConversation(db, { provider: 'claude', pinnedProjectId: project.id, tierLevel: 0 })
    await manager.sendMessage(c.id, 'analizalo y dime', {
      contextRefs: [{
        kind: 'trace',
        id: jobId,
        label: 'dc2a741e',
        token: '#dc2a741e',
        scope: { projectId: project.id, projectName: project.name },
        status: 'failed',
      }],
    })

    expect(prompt).toContain('## Resolved Specrails Context')
    expect(prompt).toContain('## Current Specrails project snapshot')
    expect(prompt).toContain('Permission level: 0 (observe)')
    expect(prompt).toContain('Provider: claude | Model:')
    expect(prompt).toContain('project.name: MyProject')
    expect(prompt).toContain('job.command: /specrails:implement #42')
    expect(prompt).toContain('job.status: running')
    expect(prompt).toContain('settings.json validation failed at line 12')
    const userMessage = listAgentMessages(db, c.id).find((m) => m.role === 'user')
    expect(userMessage?.content).toBe('analizalo y dime')
    expect(userMessage?.context_refs[0]?.id).toBe(jobId)
  })

  it('tells the agent when the person writes from their own MCP client (no app buttons to point at), and only then', async () => {
    const prompts: string[] = []
    vi.mocked(runAiCliInvocation).mockImplementation(async (hooks) => {
      prompts.push(hooks.buildOpts.prompt)
      return { code: 0, timedOut: false, spawnFailed: false, events: [], lastResultEvent: null, sessionId: null, stderrTail: '', child: null } as InvocationResult
    })
    const c = createAgentConversation(db, { provider: 'claude' })
    await manager.sendMessage(c.id, 'hand it off', { surface: 'mcp' })
    await manager.sendMessage(c.id, 'and now from the app')
    expect(prompts[0]).toContain('Surface: MCP client')
    expect(prompts[0]).toContain('never an app button')
    expect(prompts[1]).not.toContain('Surface: MCP client')
    // Desktop shows which message came through MCP (stored and announced live).
    const users = listAgentMessages(db, c.id).filter((m) => m.role === 'user')
    expect(users.map((m) => m.surface ?? null)).toEqual(['mcp', null])
  })

  it('lists the pinned project\'s execution slot classes in one line and says once how to use them, and only then', async () => {
    const calls: Array<{ prompt: string; systemPrompt?: string }> = []
    vi.mocked(runAiCliInvocation).mockImplementation(async (hooks) => {
      calls.push({ prompt: hooks.buildOpts.prompt, systemPrompt: hooks.buildOpts.systemPrompt })
      return { code: 0, timedOut: false, spawnFailed: false, events: [], lastResultEvent: null, sessionId: null, stderrTail: '', child: null } as InvocationResult
    })
    let declared = true
    const asked: Array<string | null> = []
    manager.setSlotTurnContext((projectId) => {
      asked.push(projectId)
      return declared ? { note: 'Slots: heavy=any heavy command', persona: 'Execution slots: use sr-slot for classes the note lists.' } : null
    })
    const c = createAgentConversation(db, { provider: 'claude' })
    await manager.sendMessage(c.id, 'build it')
    declared = false
    await manager.sendMessage(c.id, 'and again')
    expect(asked).toEqual([null, null])
    expect(calls[0]!.prompt).toContain(' | Slots: heavy=any heavy command')
    expect(calls[0]!.systemPrompt).toContain('Execution slots: use sr-slot for classes the note lists.')
    expect(calls[1]!.prompt).not.toContain('Slots:')
    expect(calls[1]!.systemPrompt).not.toContain('Execution slots')
    manager.setSlotTurnContext(null)
  })

  it('tells the agent the app language: the one sent, else the app setting, else nothing', async () => {
    const prompts: string[] = []
    vi.mocked(runAiCliInvocation).mockImplementation(async (hooks) => {
      prompts.push(hooks.buildOpts.prompt)
      return { code: 0, timedOut: false, spawnFailed: false, events: [], lastResultEvent: null, sessionId: null, stderrTail: '', child: null } as InvocationResult
    })
    const c = createAgentConversation(db, { provider: 'claude' })
    await manager.sendMessage(c.id, 'hola', { language: 'es-ES' })
    await manager.sendMessage(c.id, 'no language')
    setDesktopSetting(db, 'ui_language', 'fr')
    await manager.sendMessage(c.id, 'from the setting')
    await manager.sendMessage(c.id, 'unsupported', { language: 'xx' })
    expect(prompts[0]).toContain("App language: Spanish (es); reply in the language of the person's message (this one only when unclear)")
    expect(prompts[1]).not.toContain('App language')
    expect(prompts[2]).toContain('App language: French (fr)')
    expect(prompts[3]).toContain('App language: French (fr)')
  })

  it('emits agent_error when the spawn fails', async () => {
    const c = createAgentConversation(db, { provider: 'claude' })
    vi.mocked(runAiCliInvocation).mockResolvedValue({
      code: null, timedOut: false, spawnFailed: true, events: [], lastResultEvent: null, sessionId: null, stderrTail: '', child: null,
    } as InvocationResult)
    await manager.sendMessage(c.id, 'hi')
    expect(events.some((e) => e.type === 'agent_error')).toBe(true)
  })

  it('queues a second concurrent turn and drains it FIFO after the first settles', async () => {
    const c = createAgentConversation(db, { provider: 'claude' })
    let release: () => void = () => {}
    let calls = 0
    vi.mocked(runAiCliInvocation).mockImplementation((hooks) => {
      calls++
      hooks.onSpawn?.({ kill: () => true } as never)
      if (calls === 1) {
        hooks.onEvent?.({ kind: 'text-delta', text: 'first reply' })
        return new Promise<InvocationResult>((resolve) => {
          release = () =>
            resolve({ code: 0, timedOut: false, spawnFailed: false, events: [], lastResultEvent: null, sessionId: null, stderrTail: '', child: null } as InvocationResult)
        })
      }
      hooks.onEvent?.({ kind: 'text-delta', text: 'second reply' })
      return Promise.resolve({ code: 0, timedOut: false, spawnFailed: false, events: [], lastResultEvent: null, sessionId: null, stderrTail: '', child: null } as InvocationResult)
    })
    const first = manager.sendMessage(c.id, 'one')
    // Mid-flight send: never rejected, parked on the queue with its queueId.
    await manager.sendMessage(c.id, 'two', { queueId: 'q-77' })
    expect(events.some((e) => e.type === 'agent_error')).toBe(false)
    const queuedEv = events.find((e) => e.type === 'agent_queued') as { queueId?: string; position?: number } | undefined
    expect(queuedEv?.queueId).toBe('q-77')
    expect(queuedEv?.position).toBe(1)

    release()
    await first
    // Drained: dequeued event + BOTH turns persisted in FIFO order.
    const dequeuedEv = events.find((e) => e.type === 'agent_dequeued') as { queueId?: string } | undefined
    expect(dequeuedEv?.queueId).toBe('q-77')
    expect(calls).toBe(2)
    const msgs = listAgentMessages(db, c.id).map((m) => `${m.role}:${m.content}`)
    expect(msgs).toEqual(['user:one', 'assistant:first reply', 'user:two', 'assistant:second reply'])
  })

  it('abort discards the queue (agent_queue_cleared) and the queued turn never runs', async () => {
    const c = createAgentConversation(db, { provider: 'claude' })
    let release: () => void = () => {}
    let calls = 0
    vi.mocked(runAiCliInvocation).mockImplementation((hooks) => {
      calls++
      hooks.onSpawn?.({ kill: () => true } as never)
      return new Promise<InvocationResult>((resolve) => {
        release = () =>
          resolve({ code: 0, timedOut: false, spawnFailed: false, events: [], lastResultEvent: null, sessionId: null, stderrTail: '', child: null } as InvocationResult)
      })
    })
    const first = manager.sendMessage(c.id, 'one')
    await manager.sendMessage(c.id, 'two', { queueId: 'q-88' })
    expect(manager.isBusy(c.id)).toBe(true)
    manager.abort(c.id)
    expect(events.some((e) => e.type === 'agent_queue_cleared')).toBe(true)
    release()
    await first
    expect(calls).toBe(1) // the queued turn was discarded, never spawned
    expect(events.some((e) => e.type === 'agent_dequeued')).toBe(false)
    expect(listAgentMessages(db, c.id).some((m) => m.content === 'two')).toBe(true)
    expect(getAgentInput(db, c.id, 'q-88')?.status).toBe('cancelled')
  })

  it('errors on unknown conversation', async () => {
    await manager.sendMessage('nope', 'hi')
    expect(events[0]?.type).toBe('agent_error')
  })

  it('abort never resurrects the stopped prompt via the stale-session auto-heal', async () => {
    const c = createAgentConversation(db, { provider: 'claude' })
    updateAgentConversation(db, c.id, { session_id: 'live-session' }) // → canResume
    let release: () => void = () => {}
    let calls = 0
    vi.mocked(runAiCliInvocation).mockImplementation((hooks) => {
      calls++
      hooks.onSpawn?.({ kill: () => true } as never)
      // Pre-first-delta window: the child is killed before emitting anything.
      return new Promise<InvocationResult>((resolve) => {
        release = () =>
          resolve({ code: null, timedOut: false, spawnFailed: false, events: [], lastResultEvent: null, sessionId: null, stderrTail: '', child: null } as InvocationResult)
      })
    })
    const turn = manager.sendMessage(c.id, 'stop me')
    manager.abort(c.id) // user presses Stop before any text streamed
    release()
    await turn
    expect(calls).toBe(1) // NO fresh respawn of the aborted prompt
    expect(events.some((e) => e.type === 'agent_error')).toBe(false) // a stop is not an error
    expect(events.some((e) => e.type === 'agent_done')).toBe(false) // nothing streamed → nothing persisted
    expect(listAgentMessages(db, c.id).some((m) => m.role === 'assistant')).toBe(false)
  })

  it('settle never clobbers a mid-turn provider switch (config is PATCH-owned)', async () => {
    const c = createAgentConversation(db, { provider: 'claude' })
    let release: () => void = () => {}
    vi.mocked(runAiCliInvocation).mockImplementation((hooks) => {
      hooks.onSpawn?.({ kill: () => true } as never)
      hooks.onEvent?.({ kind: 'text-delta', text: 'claude reply' })
      hooks.onEvent?.({ kind: 'session-started', sessionId: 'claude-sess' })
      return new Promise<InvocationResult>((resolve) => {
        release = () =>
          resolve({ code: 0, timedOut: false, spawnFailed: false, events: [], lastResultEvent: null, sessionId: null, stderrTail: '', child: null } as InvocationResult)
      })
    })
    const turn = manager.sendMessage(c.id, 'hola')
    // Mid-turn the user switches provider — PATCH semantics: session/model reset.
    updateAgentConversation(db, c.id, { provider: 'codex', session_id: null, model: null })
    release()
    await turn
    const row = getAgentConversation(db, c.id)
    expect(row?.provider).toBe('codex') // NOT reverted to claude
    expect(row?.session_id).toBeNull() // claude session never pollutes codex state
    expect(row?.model).toBeNull()
    expect(events.some((e) => e.type === 'agent_done')).toBe(true) // reply still lands
  })

  it('auto-heals a stale/foreign session: a resume with no text retries fresh', async () => {
    const c = createAgentConversation(db, { provider: 'claude' })
    updateAgentConversation(db, c.id, { session_id: 'stale-thread' }) // → canResume
    let calls = 0
    vi.mocked(runAiCliInvocation).mockImplementation(async (hooks) => {
      calls++
      hooks.onSpawn?.({ kill: () => true } as never)
      if (calls === 1) {
        hooks.onEvent?.({ kind: 'error', message: 'no rollout found for thread id …' })
        return { code: 1, timedOut: false, spawnFailed: false, events: [], lastResultEvent: null, sessionId: null, stderrTail: '', child: null } as InvocationResult
      }
      hooks.onEvent?.({ kind: 'text-delta', text: 'fresh reply' })
      return { code: 0, timedOut: false, spawnFailed: false, events: [], lastResultEvent: null, sessionId: null, stderrTail: '', child: null } as InvocationResult
    })
    await manager.sendMessage(c.id, 'hola')
    expect(calls).toBe(2) // resume failed → retried fresh
    expect(events.some((e) => e.type === 'agent_done')).toBe(true)
    expect(listAgentMessages(db, c.id).some((m) => m.content === 'fresh reply')).toBe(true)
  })

  it('restores persisted context on a fresh provider turn without replaying history into a native resume', async () => {
    const c = createAgentConversation(db, { provider: 'claude' })
    addAgentMessage(db, { conversationId: c.id, role: 'user', content: 'Use PostgreSQL and preserve existing data.' })
    addAgentMessage(db, { conversationId: c.id, role: 'assistant', content: 'Spec #7 is ready for review.' })
    fakeRun([{ kind: 'text-delta', text: 'Understood.' }, { kind: 'session-started', sessionId: 'native-session' }])
    await manager.sendMessage(c.id, 'continue with those constraints')
    const first = vi.mocked(runAiCliInvocation).mock.calls[0][0].buildOpts.prompt
    expect(first).toContain('Persisted conversation history (fresh provider session)')
    expect(first).toContain('Use PostgreSQL and preserve existing data.')
    expect(first).toContain('do not repeat completed actions')
    expect(first.match(/continue with those constraints/g)).toHaveLength(1)
    vi.mocked(runAiCliInvocation).mockClear()
    await manager.sendMessage(c.id, 'show the current status')
    const resumed = vi.mocked(runAiCliInvocation).mock.calls[0][0]
    expect(resumed.action).toBe('chat-resume')
    expect(resumed.buildOpts.prompt).not.toContain('Persisted conversation history')
    expect(resumed.buildOpts.prompt).toContain('Current Specrails project snapshot')
  })

  it('restores previous constraints when an explicitly stale native session must start fresh', async () => {
    const c = createAgentConversation(db, { provider: 'claude' })
    addAgentMessage(db, { conversationId: c.id, role: 'user', content: 'Never remove the legacy integration.' })
    updateAgentConversation(db, c.id, { session_id: 'missing-session' })
    vi.mocked(runAiCliInvocation)
      .mockImplementationOnce(async (hooks) => {
        hooks.onSpawn?.({ kill: () => true } as never)
        hooks.onEvent?.({ kind: 'error', message: 'session missing-session not found' })
        return { code: 1, events: [], spawnFailed: false, stderrTail: '' } as InvocationResult
      })
      .mockImplementationOnce(async (hooks) => {
        hooks.onSpawn?.({ kill: () => true } as never)
        hooks.onEvent?.({ kind: 'text-delta', text: 'I retained the integration.' })
        return { code: 0, events: [], spawnFailed: false, stderrTail: '' } as InvocationResult
      })
    await manager.sendMessage(c.id, 'continue')
    const calls = vi.mocked(runAiCliInvocation).mock.calls
    expect(calls).toHaveLength(2)
    expect(calls[0][0].buildOpts.prompt).not.toContain('Never remove the legacy integration.')
    expect(calls[1][0].buildOpts.prompt).toContain('Never remove the legacy integration.')
    expect(calls[1][0].action).toBe('chat-turn')
  })

  it.each([
    { streamEvents: [] },
    { streamEvents: [{ kind: 'tool-use', name: 'specrails_rails', inputPreview: 'launch' }, { kind: 'error', message: 'session id not found' }] },
  ] as Array<{ streamEvents: AdapterEvent[] }>)('does not replay an empty resume with no stale evidence or after tool execution (%j)', async ({ streamEvents }) => {
    const c = createAgentConversation(db, { provider: 'claude' })
    updateAgentConversation(db, c.id, { session_id: 'native-session' })
    fakeRun(streamEvents, 1)
    await manager.sendMessage(c.id, 'launch the confirmed rail')
    expect(runAiCliInvocation).toHaveBeenCalledTimes(1)
    expect(events.some((event) => event.type === 'agent_error')).toBe(true)
  })

  it('editQueued rewrites a still-parked message in place and the drained turn runs the EDITED text', async () => {
    const c = createAgentConversation(db, { provider: 'claude' })
    let release: () => void = () => {}
    let calls = 0
    vi.mocked(runAiCliInvocation).mockImplementation((hooks) => {
      calls++
      hooks.onSpawn?.({ kill: () => true } as never)
      if (calls === 1) {
        hooks.onEvent?.({ kind: 'text-delta', text: 'first reply' })
        return new Promise<InvocationResult>((resolve) => {
          release = () =>
            resolve({ code: 0, timedOut: false, spawnFailed: false, events: [], lastResultEvent: null, sessionId: null, stderrTail: '', child: null } as InvocationResult)
        })
      }
      hooks.onEvent?.({ kind: 'text-delta', text: 'second reply' })
      return Promise.resolve({ code: 0, timedOut: false, spawnFailed: false, events: [], lastResultEvent: null, sessionId: null, stderrTail: '', child: null } as InvocationResult)
    })
    const first = manager.sendMessage(c.id, 'one')
    await manager.sendMessage(c.id, 'original wording', {
      queueId: 'q-9',
      contextRefs: [{ kind: 'job', id: 'job-1', label: 'Job 1', token: '#job-1' }],
    })

    // Unknown queueId / unknown conversation → false, no broadcast.
    expect(manager.editQueued(c.id, 'q-nope', 'x')).toBe(false)
    expect(manager.editQueued('missing-conv', 'q-9', 'x')).toBe(false)
    expect(events.some((e) => e.type === 'agent_queue_edited')).toBe(false)

    // Edit in place → true + agent_queue_edited so every window updates its chip.
    expect(manager.editQueued(c.id, 'q-9', 'edited wording')).toBe(true)
    const editedEv = events.find((e) => e.type === 'agent_queue_edited') as
      | { queueId?: string; text?: string; contextRefs?: Array<{ id: string }> }
      | undefined
    expect(editedEv?.queueId).toBe('q-9')
    expect(editedEv?.text).toBe('edited wording')
    expect(editedEv?.contextRefs?.[0]?.id).toBe('job-1')

    release()
    await first
    // The dequeued event and the drained turn both carry the EDITED text.
    const dequeuedEv = events.find((e) => e.type === 'agent_dequeued') as
      | { text?: string; contextRefs?: Array<{ id: string }> }
      | undefined
    expect(dequeuedEv?.text).toBe('edited wording')
    expect(dequeuedEv?.contextRefs?.[0]?.id).toBe('job-1')
    const msgs = listAgentMessages(db, c.id).map((m) => `${m.role}:${m.content}`)
    expect(msgs).toContain('user:edited wording')
    expect(msgs.some((m) => m.includes('original wording'))).toBe(false)
    // Consumed → the router's 409 branch: further edits refuse.
    expect(manager.editQueued(c.id, 'q-9', 'too late')).toBe(false)
  })
})
