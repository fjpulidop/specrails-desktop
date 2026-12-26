import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import express from 'express'
import http from 'http'
import type { AddressInfo } from 'net'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { addProject, getProject, listProjects, initDesktopDb, setDesktopSetting, type DbInstance } from '../desktop-db'
import type { ProjectRegistry } from '../project-registry'
import { McpServerManager } from './mcp-server'
import { V2_INSTRUCTIONS, V2_IN_APP_INSTRUCTIONS, v2Catalog } from './v2'
import { AGENT_CAPABILITY_HEADER, AGENT_TIER_HEADER } from '../modules/missions/runtime/agent-tier'
import { _resetAgentCapabilitiesForTest, mintAgentCapability, revokeAgentCapability, stopAgentCapability } from './agent-capability'
import { RecoveringHttpTransport, authenticatedFetch } from '../../mcp-bridge/src/http-transport'
import { connectBridge } from '../../mcp-bridge/src/bridge'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { registerAgentSteering, notifyAgentSteering } from '../modules/missions/runtime/agent-steering'
import { setAgentChatManager } from '../modules/missions/runtime/agent-chat-registry'
import type { AgentChatManager } from '../modules/missions/runtime/agent-chat-manager'

// A minimal ProjectRegistry stub: the MCP core only needs desktopDb + the
// project lookup methods. No real projects are required for these tests.
function makeRegistry(db: DbInstance): ProjectRegistry {
  return {
    desktopDb: db,
    listContexts: () => [],
    listProjects: () => listProjects(db),
    getProjectRow: (id: string) => getProject(db, id),
    getContext: () => undefined,
    getContextByPath: () => undefined,
    removeProject: () => undefined,
  } as unknown as ProjectRegistry
}

async function startMcp(manager: McpServerManager): Promise<{ server: http.Server; url: URL }> {
  const app = express()
  app.use('/api/mcp', express.json({ limit: '4mb' }), (req, res) => {
    void manager.handleHttp(req, res)
  })
  const server = http.createServer(app)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return { server, url: new URL(`http://127.0.0.1:${port}/api/mcp`) }
}

async function connectClient(url: URL): Promise<Client> {
  const client = new Client({ name: 'test-client', version: '1.0.0' })
  await client.connect(new StreamableHTTPClientTransport(url))
  return client
}

// The embedded server: one catalog (./v2) for external clients and in-app turns, the
// latter with their own `specrails_mission` too.
describe('McpServerManager (embedded MCP server)', () => {
  let db: DbInstance
  let manager: McpServerManager
  let server: http.Server
  let url: URL

  beforeEach(async () => {
    _resetAgentCapabilitiesForTest()
    db = initDesktopDb(':memory:')
    manager = new McpServerManager({ registry: makeRegistry(db), broadcast: () => {}, desktopPort: 4200 })
    const started = await startMcp(manager)
    server = started.server
    url = started.url
  })

  afterEach(async () => {
    await manager.stop()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })

  it('is enabled by default; once switched off it refuses initialize with a 404', async () => {
    expect(manager.isEnabledSetting()).toBe(true)
    setDesktopSetting(db, 'mcp_enabled', 'false')
    expect(manager.isEnabledSetting()).toBe(false)
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'initialize', id: 1, params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } }),
    })
    expect(res.status).toBe(404)
  })

  it('does not treat a spoofed agent-tier header as first-party', async () => {
    setDesktopSetting(db, 'mcp_enabled', 'false')
    expect(manager.isEnabledSetting()).toBe(false)
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        [AGENT_TIER_HEADER]: 'autonomous',
      },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'initialize', id: 1, params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } }),
    })
    expect(res.status).toBe(404)
  })

  it('serves a server-minted first-party capability when the toggle is disabled', async () => {
    setDesktopSetting(db, 'mcp_enabled', 'false')
    const capability = mintAgentCapability({ conversationId: 'conv-server', projectId: null, mode: 'live' })
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        [AGENT_CAPABILITY_HEADER]: capability,
      },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'initialize', id: 1, params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } }),
    })
    expect(res.status).not.toBe(404)
    expect(res.headers.get('mcp-session-id')).toBeTruthy()
  })

  it('rejects invalid capabilities even when external MCP has every tier enabled', async () => {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [AGENT_CAPABILITY_HEADER]: 'invalid'.repeat(8) },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }),
    })
    expect(response.status).toBe(401)
    expect(manager.status().activeSessions).toBe(0)
  })

  it('serves the catalog to in-app agents, loaded up front, whatever the external setting', async () => {
    for (const enabled of ['true', 'false']) {
      setDesktopSetting(db, 'mcp_enabled', enabled)
      const capability = mintAgentCapability({ conversationId: `conv-meta-${enabled}`, mode: 'live' })
      const inApp = new Client({ name: 'in-app', version: '1' })
      await inApp.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { [AGENT_CAPABILITY_HEADER]: capability } } }))
      const tools = (await inApp.listTools()).tools as Array<{ name: string; _meta?: Record<string, unknown> }>
      const names = tools.map((tool) => tool.name).sort()
      expect(names).toEqual([...v2Catalog().tools.map((tool) => tool.name), 'specrails_mission'].sort())
      // Every tool loads up front except the one left to tool search (it keeps tool search on).
      const deferred = tools.filter((tool) => tool._meta?.['anthropic/alwaysLoad'] !== true).map((tool) => tool.name)
      expect(deferred).toEqual(['specrails_providers'])
      expect(inApp.getInstructions()).toBe(V2_IN_APP_INSTRUCTIONS)
      await inApp.close()
    }
    // External clients: the same catalog without the mission's own tool, with the external instructions.
    setDesktopSetting(db, 'mcp_enabled', 'true')
    const external = await connectClient(url)
    const externalNames = (await external.listTools()).tools.map((tool) => tool.name)
    expect(externalNames).toEqual(v2Catalog().tools.map((tool) => tool.name))
    expect(externalNames).not.toContain('specrails_mission')
    expect(external.getInstructions()).toBe(V2_INSTRUCTIONS)
    await external.close()
  })

  it('offers the orders for sub-agents to the missions whose sub-agents Specrails launches, and to no other', async () => {
    const delegateSubagent = vi.fn(async () => ({ subagentId: 'child-1' }))
    setAgentChatManager({ delegatesSubagents: (id: string) => id === 'delegated', delegateSubagent } as unknown as AgentChatManager)
    try {
      const seen: Record<string, { tool: string; help: string; started: boolean }> = {}
      for (const conversationId of ['delegated', 'native']) {
        const client = new Client({ name: 'in-app', version: '1' })
        await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { [AGENT_CAPABILITY_HEADER]: mintAgentCapability({ conversationId, mode: 'live' }) } } }))
        const help = await client.callTool({ name: 'specrails_system', arguments: { action: 'help', options: { describe: 'specrails_mission' } } })
        const start = await client.callTool({ name: 'specrails_mission', arguments: { action: 'subagent_start', description: 'Review', instructions: 'Review api.ts' } })
        seen[conversationId] = { tool: JSON.stringify((await client.listTools()).tools.find((tool) => tool.name === 'specrails_mission')), help: JSON.stringify(help), started: start.isError !== true }
        await client.close()
      }
      for (const text of [seen.delegated!.tool, seen.delegated!.help]) expect(text).toContain('subagent_start')
      for (const text of [seen.native!.tool, seen.native!.help]) { expect(text).toContain('acknowledge_updates'); expect(text).not.toContain('subagent') }
      expect([seen.delegated!.started, seen.native!.started]).toEqual([true, false])
      expect(delegateSubagent.mock.calls.map(([conversationId]: unknown[]) => conversationId)).toEqual(['delegated'])
    } finally {
      setAgentChatManager(null)
    }
  })

  it('binds sessions to their owning turn and closes them when that capability is revoked', async () => {
    const capability = mintAgentCapability({ conversationId: 'owner', mode: 'live' })
    const other = mintAgentCapability({ conversationId: 'other', mode: 'live' })
    const transport = new StreamableHTTPClientTransport(url, { requestInit: { headers: { [AGENT_CAPABILITY_HEADER]: capability } } })
    const client = new Client({ name: 'owner', version: '1' })
    await client.connect(transport)
    const sid = transport.sessionId!
    expect(manager.status().activeSessions).toBe(1)
    for (const headers of [{}, { [AGENT_CAPABILITY_HEADER]: other }]) {
      const res = await fetch(url, { method: 'DELETE', headers: { ...headers, 'mcp-session-id': sid } })
      expect(res.status).toBe(403)
      expect(manager.status().activeSessions).toBe(1)
    }
    revokeAgentCapability(capability)
    expect(manager.status().activeSessions).toBe(0)
    const res = await fetch(url, { method: 'DELETE', headers: { 'mcp-session-id': sid } })
    expect(res.status).toBe(404)
    await client.close()
  })

  it('reports unknown sessions with protocol 404, including object prototype names', async () => {
    for (const sid of ['expired', 'constructor', '__proto__']) {
      const response = await fetch(url, { method: 'DELETE', headers: { 'mcp-session-id': sid } })
      expect(response.status).toBe(404)
    }
  })

  it('the stdio bridge recovers a lost SDK session and deletes the replacement when closed', async () => {
    const client = new Client({ name: 'bridge-client', version: '1' })
    const transport = new RecoveringHttpTransport(() => new StreamableHTTPClientTransport(url))
    await client.connect(transport)
    expect((await client.listTools()).tools.length).toBeGreaterThan(1)
    await manager.stop()
    expect(manager.status().activeSessions).toBe(0)
    expect((await client.listTools()).tools.length).toBeGreaterThan(1)
    expect(manager.status().activeSessions).toBe(1)
    await client.close()
    expect(manager.status().activeSessions).toBe(0)
  })

  describe('resident agent sessions (one bridge across turns)', () => {
    // Desktop rotates the capability file per turn; the bridge re-reads it on every request.
    function residentBridge(initial: string) {
      const file = { capability: initial }
      const transport = new RecoveringHttpTransport(() => new StreamableHTTPClientTransport(url, { fetch: authenticatedFetch(() => ({ [AGENT_CAPABILITY_HEADER]: file.capability })) }))
      const client = new Client({ name: 'resident-bridge', version: '1' })
      let closed = false
      transport.onclose = () => { closed = true }
      return { file, transport, client, closed: () => closed }
    }

    it('keeps working when the next turn writes a new capability and then revokes the old one', async () => {
      const turn1 = mintAgentCapability({ conversationId: 'resident', mode: 'live' })
      const bridge = residentBridge(turn1)
      await bridge.client.connect(bridge.transport)
      expect((await bridge.client.listTools()).tools.length).toBeGreaterThan(1)
      // prepareTurn order: rewrite the file, then revoke the previous capability.
      const turn2 = mintAgentCapability({ conversationId: 'resident', mode: 'live' })
      bridge.file.capability = turn2
      revokeAgentCapability(turn1)
      expect((await bridge.client.listTools()).tools.length).toBeGreaterThan(1)
      expect(bridge.closed()).toBe(false)
      await bridge.client.close()
    })

    it('survives the old session\'s stream ending when the next turn revokes its capability (whole bridge)', async () => {
      const turn1 = mintAgentCapability({ conversationId: 'resident', mode: 'live' })
      const file = { capability: turn1 }
      const appFacing = new RecoveringHttpTransport(() => new StreamableHTTPClientTransport(url, {
        fetch: authenticatedFetch(() => ({ [AGENT_CAPABILITY_HEADER]: file.capability })),
        reconnectionOptions: { initialReconnectionDelay: 20, maxReconnectionDelay: 50, reconnectionDelayGrowFactor: 1, maxRetries: 2 },
      }))
      const [providerSide, bridgeSide] = InMemoryTransport.createLinkedPair()
      let bridgeClosed = false
      connectBridge(bridgeSide, appFacing)
      const previousOnClose = bridgeSide.onclose
      bridgeSide.onclose = () => { bridgeClosed = true; previousOnClose?.() }
      await appFacing.start()
      await bridgeSide.start()
      const provider = new Client({ name: 'codex-like', version: '1' })
      await provider.connect(providerSide)
      expect((await provider.listTools()).tools.length).toBeGreaterThan(1)
      // Let the SDK open its standalone SSE stream for the session.
      await new Promise((resolve) => setTimeout(resolve, 100))
      // Turn 2: rotate the capability file, revoke turn 1 (its session and SSE stream end).
      file.capability = mintAgentCapability({ conversationId: 'resident', mode: 'live' })
      revokeAgentCapability(turn1)
      // The SDK retries the dead stream and gives up; the bridge must stay open.
      await new Promise((resolve) => setTimeout(resolve, 400))
      expect(bridgeClosed).toBe(false)
      expect((await provider.listTools()).tools.length).toBeGreaterThan(1)
      await provider.close()
    })

    it('connects a program that was still starting when its turn was stopped, does nothing for it, and serves its next turn', async () => {
      const turn1 = mintAgentCapability({ conversationId: 'resident', mode: 'live' })
      const bridge = residentBridge(turn1)
      stopAgentCapability(turn1)
      await bridge.client.connect(bridge.transport)
      expect((await bridge.client.listTools()).tools.map((tool) => tool.name)).toContain('specrails_mission')
      const ask = () => bridge.client.callTool({ name: 'specrails_projects', arguments: { action: 'list' } })
      const refused = await ask()
      expect(refused.isError).toBe(true)
      expect(JSON.stringify(refused.structuredContent)).toContain('unauthorized')
      bridge.file.capability = mintAgentCapability({ conversationId: 'resident', mode: 'live' })
      revokeAgentCapability(turn1)
      expect((await ask()).isError).toBeFalsy()
      await bridge.client.close()
    })

    it('ends the call that a turn was making when it was stopped', async () => {
      const turn1 = mintAgentCapability({ conversationId: 'resident', mode: 'live' })
      const bridge = residentBridge(turn1)
      await bridge.client.connect(bridge.transport)
      const from = performance.now()
      const waiting = bridge.client.callTool({ name: 'specrails_wait', arguments: { action: 'until', for: 'any', timeoutMs: 45_000 } })
      await new Promise((resolve) => setTimeout(resolve, 200))
      stopAgentCapability(turn1)
      await waiting
      expect(performance.now() - from).toBeLessThan(10_000)
      await bridge.client.close()
    })

    it('keeps working when the file changes before the old session is gone', async () => {
      const turn1 = mintAgentCapability({ conversationId: 'resident', mode: 'live' })
      const bridge = residentBridge(turn1)
      await bridge.client.connect(bridge.transport)
      await bridge.client.listTools()
      bridge.file.capability = mintAgentCapability({ conversationId: 'resident', mode: 'live' })
      // The old session still exists, bound to turn 1: the server answers 403.
      expect((await bridge.client.listTools()).tools.length).toBeGreaterThan(1)
      expect(bridge.closed()).toBe(false)
      await bridge.client.close()
    })
  })

  it('does not share the selected project across independent client sessions', async () => {
    addProject(db, { id: 'project-a', slug: 'a', name: 'A', path: '/tmp/a' })
    const first = await connectClient(url)
    const second = await connectClient(url)
    const selected = await first.callTool({ name: 'specrails_projects', arguments: { action: 'select', project: 'a' } })
    expect(selected.isError).toBeFalsy()
    const result = await second.callTool({ name: 'specrails_specs', arguments: { action: 'list' } }) as { isError?: boolean; structuredContent: Record<string, any> }
    expect(result.isError).toBe(true)
    expect(result.structuredContent.error.code).toBe('ambiguous')
    await first.close()
    await second.close()
  })

  it('resources preserve registered projects even when their runtime database is unavailable', async () => {
    addProject(db, { id: 'unavailable', slug: 'unavailable', name: 'Still registered', path: '/tmp/mcp-test' })
    const client = await connectClient(url)
    const listed = await client.readResource({ uri: 'specrails://projects' })
    expect(JSON.parse((listed.contents[0] as { text: string }).text)).toEqual([expect.objectContaining({ id: 'unavailable' })])
    const project = await client.readResource({ uri: 'specrails://projects/unavailable' })
    expect(JSON.parse((project.contents[0] as { text: string }).text)).toMatchObject({ id: 'unavailable', name: 'Still registered' })
    await client.close()
  })

  it('initializes and lists the tool catalog when enabled', async () => {
    setDesktopSetting(db, 'mcp_enabled', 'true')
    const client = await connectClient(url)
    const { tools } = await client.listTools()
    const names = tools.map((t) => t.name)
    for (const name of ['specrails_overview', 'specrails_projects', 'specrails_wait', 'specrails_specs', 'specrails_system']) expect(names).toContain(name)
    for (const name of ['specrails_guide', 'specrails_watch', 'specrails_search', 'specrails_select_project', 'specrails_runs']) expect(names).not.toContain(name)
    expect(tools.find((tool) => tool.name === 'specrails_projects')?.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true })
    expect(tools.find((tool) => tool.name === 'specrails_overview')?.annotations).toMatchObject({ readOnlyHint: true })
    await client.close()
  })

  it('returns the platform guide through specrails_system(help) (read tier, always available)', async () => {
    setDesktopSetting(db, 'mcp_enabled', 'true')
    const client = await connectClient(url)
    const index = await client.callTool({ name: 'specrails_system', arguments: { action: 'help' } }) as { isError?: boolean; structuredContent: Record<string, any> }
    expect(index.isError).toBeFalsy()
    const topics = (index.structuredContent.data.topics as Array<{ topic: string }>).map((entry) => entry.topic)
    expect(topics).toContain('chains')
    const topic = await client.callTool({ name: 'specrails_system', arguments: { action: 'help', topic: 'chains' } }) as { isError?: boolean; structuredContent: Record<string, any> }
    expect(topic.isError).toBeFalsy()
    expect(String(topic.structuredContent.data.text)).toMatch(/Spec/)
    const unknown = await client.callTool({ name: 'specrails_system', arguments: { action: 'help', topic: 'rails-and-launch' } }) as { isError?: boolean; structuredContent: Record<string, any> }
    expect(unknown.isError).toBe(true)
    expect(unknown.structuredContent.error.code).toBe('not_found')
    await client.close()
  })

  it('delivers and acknowledges mission updates across authenticated transport sessions without leaking to external clients', async () => {
    const capability = mintAgentCapability({ conversationId: 'steered-mission', mode: 'live' })
    let consumed = 0
    const image = { type: 'image' as const, data: 'aW1hZ2U=', mimeType: 'image/png' }
    const dispose = registerAgentSteering(db, capability, async () => {
      consumed++
      return { content: 'Follow-up from the mission user.', images: [image] }
    })
    const clients = [new Client({ name: 'mission-a', version: '1' }), new Client({ name: 'mission-b', version: '1' })]
    const external = await connectClient(url)
    try {
      await Promise.all(clients.map(client => client.connect(new StreamableHTTPClientTransport(url, {
        requestInit: { headers: { [AGENT_CAPABILITY_HEADER]: capability } },
      }))))
      notifyAgentSteering(db, capability)
      const replies = await Promise.all(clients.map(client => client.callTool({ name: 'specrails_system', arguments: { action: 'help' } })))
      for (const reply of replies) {
        expect(reply.isError).toBe(true)
        expect(JSON.stringify(reply)).toContain('tool_not_executed')
        expect(JSON.stringify(reply)).toContain('Follow-up from the mission user.')
        expect(reply.content).toContainEqual(image)
        expect(JSON.stringify(reply)).not.toContain(capability)
      }
      expect(consumed).toBe(1)
      const outsider = await external.callTool({ name: 'specrails_system', arguments: { action: 'help' } })
      expect(JSON.stringify(outsider)).not.toContain('Follow-up from the mission user.')
      expect((await external.callTool({ name: 'specrails_mission', arguments: { action: 'acknowledge_updates', revision: 1 } })).isError).toBe(true)
      const acknowledged = await clients[1].callTool({ name: 'specrails_mission', arguments: { action: 'acknowledge_updates', revision: 1 } })
      expect(acknowledged.isError).toBeUndefined()
      const resumed = await clients[0].callTool({ name: 'specrails_system', arguments: { action: 'help' } })
      expect(resumed.isError).toBeUndefined()
      expect(JSON.stringify(resumed)).not.toContain('Follow-up from the mission user.')
    } finally {
      dispose()
      await Promise.all([...clients, external].map(client => client.close()))
    }
  })

  it('exposes resources including the guide', async () => {
    setDesktopSetting(db, 'mcp_enabled', 'true')
    const client = await connectClient(url)
    const { resources } = await client.listResources()
    expect(resources.some((r) => r.uri === 'specrails://guide')).toBe(true)
    const read = await client.readResource({ uri: 'specrails://guide' })
    expect((read.contents[0] as { text: string }).text).toContain('Specrails')
    await client.close()
  })

  it('refuses a destructive action when the tier is disabled, naming the tier', async () => {
    setDesktopSetting(db, 'mcp_enabled', 'true')
    setDesktopSetting(db, 'mcp_tier_destructive', 'false') // user opted the destructive tier out
    const client = await connectClient(url)
    const result = await client.callTool({ name: 'specrails_projects', arguments: { action: 'unregister', project: 'x' } })
    expect(result.isError).toBe(true)
    const text = (result.content as Array<{ type: string; text: string }>)[0].text
    expect(text).toContain('Destructive')
    await client.close()
  })

  it('allows read actions regardless of other tiers', async () => {
    setDesktopSetting(db, 'mcp_enabled', 'true')
    const client = await connectClient(url)
    const result = await client.callTool({ name: 'specrails_projects', arguments: { action: 'list' } })
    expect(result.isError).toBeFalsy()
    expect(result.structuredContent).toMatchObject({ v: 2, ok: true, summary: expect.any(String) })
    await client.close()
  })

  it('advertises the envelope outputSchema and confirm/dryRun only on tools with destructive actions', async () => {
    setDesktopSetting(db, 'mcp_enabled', 'true')
    const client = await connectClient(url)
    try {
      const { tools } = await client.listTools()
      const byName = new Map(tools.map((tool) => [tool.name, tool]))
      for (const name of ['specrails_overview', 'specrails_inbox', 'specrails_missions']) expect(byName.has(name)).toBe(true)
      for (const tool of tools) expect(tool.outputSchema?.properties).toHaveProperty('summary')
      expect(byName.get('specrails_projects')?.inputSchema.properties).toHaveProperty('confirm')
      expect(byName.get('specrails_missions')?.inputSchema.properties).toHaveProperty('dryRun')
      expect(byName.get('specrails_overview')?.inputSchema.properties).not.toHaveProperty('confirm')
      expect(byName.get('specrails_wait')?.inputSchema.properties ?? {}).not.toHaveProperty('confirm')
    } finally {
      await client.close()
    }
  })

  it('asks for a confirmation on an external destructive call and previews it with dryRun', async () => {
    setDesktopSetting(db, 'mcp_enabled', 'true')
    addProject(db, { id: 'project-x', slug: 'x', name: 'X', path: '/tmp/x' })
    const client = await connectClient(url)
    try {
      const refused = await client.callTool({ name: 'specrails_projects', arguments: { action: 'unregister', project: 'x' } }) as { isError?: boolean; structuredContent: Record<string, any> }
      expect(refused.isError).toBe(true)
      expect(refused.structuredContent).toMatchObject({ v: 2, ok: false, error: { code: 'confirmation_required', confirmToken: expect.any(String) } })
      expect(refused.structuredContent.error.resend).toMatchObject({ tool: 'specrails_projects', args: { action: 'unregister', project: 'x', confirm: refused.structuredContent.error.confirmToken } })
      const preview = await client.callTool({ name: 'specrails_projects', arguments: { action: 'unregister', project: 'x', dryRun: true } }) as { structuredContent: Record<string, any> }
      expect(JSON.stringify(preview.structuredContent)).toContain('confirmToken')
    } finally {
      await client.close()
    }
  })

  it('authorizes facade actions individually for a first-party mission: live asks the person, alone refuses', async () => {
    addProject(db, { id: 'project-x', slug: 'x', name: 'X', path: '/tmp/x' })
    for (const mode of ['live', 'alone'] as const) {
      const capability = mintAgentCapability({ conversationId: `facade-${mode}`, mode })
      const client = new Client({ name: 'mission', version: '1' })
      await client.connect(new StreamableHTTPClientTransport(url, {
        requestInit: { headers: { [AGENT_CAPABILITY_HEADER]: capability } },
      }))
      try {
        const read = await client.callTool({ name: 'specrails_projects', arguments: { action: 'list' } })
        expect(read.isError).toBeFalsy()
        const mutation = await client.callTool({ name: 'specrails_projects', arguments: { action: 'unregister', project: 'x' } }) as { isError?: boolean; structuredContent: Record<string, any> }
        expect(mutation.isError).toBe(true)
        if (mode === 'live') {
          expect(mutation.structuredContent.error.code).toBe('confirmation_required')
          expect(mutation.structuredContent.error.confirmToken).toEqual(expect.any(String))
        } else {
          expect(mutation.structuredContent.error.code).toBe('unauthorized')
          expect(mutation.structuredContent.error.message).toContain('built alone')
        }
      } finally {
        await client.close()
      }
    }
  })

  it('reports status (enabled by default) with a non-zero tool count', () => {
    const status = manager.status()
    expect(status.enabled).toBe(true)
    expect(status.toolCount).toBeGreaterThan(4)
  })

  it('setEnabled(false) tears down and persists the flag', async () => {
    setDesktopSetting(db, 'mcp_enabled', 'true')
    expect(manager.isEnabledSetting()).toBe(true)
    await manager.setEnabled(false)
    expect(manager.isEnabledSetting()).toBe(false)
  })

  it('disabling external MCP preserves an independently authorized mission session', async () => {
    const capability = mintAgentCapability({ conversationId: 'in-progress', mode: 'live' })
    const mission = new Client({ name: 'mission', version: '1' })
    await mission.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { [AGENT_CAPABILITY_HEADER]: capability } } }))
    const external = await connectClient(url)
    expect(manager.status().activeSessions).toBe(2)
    await manager.setEnabled(false)
    expect(manager.status().activeSessions).toBe(1)
    expect((await mission.listTools()).tools.length).toBeGreaterThan(1)
    await mission.close()
    await external.close()
  })
})

describe('McpServerManager.callForDevice (the paired phone)', () => {
  it('runs the v2 pipeline in process and keeps one session per device', async () => {
    const db = initDesktopDb(':memory:')
    const manager = new McpServerManager({ registry: makeRegistry(db), broadcast: () => {}, desktopPort: 4200 })
    const listed = await manager.callForDevice('phone-a', 'specrails_projects', { action: 'list', lang: 'es' })
    expect(listed.structuredContent).toMatchObject({ v: 2, ok: true })
    // A tier the person turned off applies to the phone exactly as to an MCP client.
    setDesktopSetting(db, 'mcp_tier_write', 'false')
    const refused = await manager.callForDevice('phone-a', 'specrails_inbox', { action: 'snooze', ref: 'inbox:x', until: '2030-01-01T00:00:00Z' })
    expect(refused.structuredContent).toMatchObject({ v: 2, ok: false })
    expect(JSON.stringify(refused.structuredContent)).toMatch(/tier|permission|mcp_tier_write/i)
    manager.forgetDevice('phone-a')
    db.close()
  })
})
