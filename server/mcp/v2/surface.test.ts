import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../../auth', () => ({ loadOrGenerateToken: () => 'v2-surface-test-token-no-filesystem-access' }))
import express from 'express'
import http from 'http'
import type { AddressInfo } from 'net'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { addProject, getProject, initDesktopDb, listProjects } from '../../desktop-db'
import type { DbInstance } from '../../db'
import type { ProjectRegistry } from '../../project-registry'
import { McpServerManager } from '../mcp-server'
import { createHarness, call } from './__fixtures__/harness'
import { registerV2Surface, V2_INSTRUCTIONS, v2Catalog } from './index'

// One catalog: an external client gets the v2 tools and the instructions, nothing else
// (no hidden v1 aliases); an in-app session also gets its own `specrails_mission`.

const V2_NAMES = v2Catalog().tools.map((tool) => tool.name)
const CATALOG = ['specrails_overview', 'specrails_inbox', 'specrails_wait', 'specrails_projects', 'specrails_specs', 'specrails_missions', 'specrails_insights', 'specrails_settings', 'specrails_providers', 'specrails_integrations', 'specrails_system']

describe('McpServerManager', () => {
  let db: DbInstance
  let manager: McpServerManager
  let server: http.Server
  let url: URL
  let client: Client | null = null

  beforeEach(async () => {
    db = initDesktopDb(':memory:')
    addProject(db, { id: 'p1', slug: 'shop-api', name: 'Shop API', path: '/tmp/v2-surface-shop' })
    const registry = { desktopDb: db, listContexts: () => [], listProjects: () => listProjects(db), getProjectRow: (id: string) => getProject(db, id), getContext: () => undefined } as unknown as ProjectRegistry
    // An executed call reaches the app API on desktopPort: point it at this test's own server (it serves only /api/mcp).
    manager = new McpServerManager({ registry, broadcast: () => {}, desktopPort: 0 })
    const app = express()
    app.use('/api/mcp', express.json({ limit: '4mb' }), (req, res) => { void manager.handleHttp(req, res) })
    server = http.createServer(app)
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    url = new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/mcp`)
    ;(manager as unknown as { _ctx: { desktopPort: number } })._ctx.desktopPort = (server.address() as AddressInfo).port
  })

  afterEach(async () => {
    await client?.close()
    client = null
    await manager.stop()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })

  const connect = async () => {
    client = new Client({ name: 'v2-surface', version: '1' })
    await client.connect(new StreamableHTTPClientTransport(url))
    return client
  }

  it('serves the one catalog and the instructions; retired tools are unknown', async () => {
    const c = await connect()
    expect((await c.listTools()).tools.map((tool) => tool.name)).toEqual(CATALOG)
    expect(V2_NAMES).toEqual(CATALOG)
    expect(c.getInstructions()).toBe(V2_INSTRUCTIONS)
    expect(manager.status().toolCount).toBe(CATALOG.length)
    for (const name of ['specrails_guide', 'specrails_select_project', 'specrails_runs', 'specrails_rails', 'specrails_blueprint', 'specrails_deliveries', 'specrails_jobs']) {
      const answer = await c.callTool({ name, arguments: {} }) as { isError?: boolean }
      expect(answer.isError, name).toBe(true)
    }
    // An action a tool does not define is refused, never routed to an old handler.
    const board = await c.callTool({ name: 'specrails_specs', arguments: { action: 'board', project: 'shop-api' } }) as { isError?: boolean; content: Array<{ text: string }> }
    expect(board.isError).toBe(true)
    expect(board.content[0].text).not.toMatch(/deprecated/)
  })

  it('a confirmation survives a reconnect of the same client (headless resume), never another client', async () => {
    const open = async (name: string) => {
      const c = new Client({ name, version: '1' })
      await c.connect(new StreamableHTTPClientTransport(url))
      return c
    }
    const unregister = { action: 'unregister', project: 'shop-api' }
    const turn1 = await open('claude-code')
    const preview = await turn1.callTool({ name: 'specrails_projects', arguments: unregister }) as { structuredContent: Record<string, any> }
    expect(preview.structuredContent.error.code).toBe('confirmation_required')
    const token = preview.structuredContent.error.confirmToken as string
    await turn1.close()

    // Another client cannot use it.
    const other = await open('codex-mcp-client')
    const refused = await other.callTool({ name: 'specrails_projects', arguments: { ...unregister, confirm: token } }) as { structuredContent: Record<string, any> }
    expect(refused.structuredContent.error).toMatchObject({ code: 'confirmation_required', reason: 'mismatch' })
    await other.close()

    // The same client's next connection (the person said yes) gets past the confirmation; the call itself
    // then reaches the app API (this test's own server, which answers 404).
    client = await open('claude-code')
    const confirmed = await client.callTool({ name: 'specrails_projects', arguments: { ...unregister, confirm: token } }) as { structuredContent: Record<string, any> }
    expect(confirmed.structuredContent.error?.code).not.toBe('confirmation_required')
    expect(confirmed.structuredContent.error?.reason).toBeUndefined()
  })

  it('a truncated confirm token is reported as incomplete, not as another session', async () => {
    const c = await connect()
    const unregister = { action: 'unregister', project: 'shop-api' }
    const preview = await c.callTool({ name: 'specrails_projects', arguments: unregister }) as { structuredContent: Record<string, any> }
    const cut = String(preview.structuredContent.error.confirmToken).split('.').slice(0, 4).join('.')
    const result = await c.callTool({ name: 'specrails_projects', arguments: { ...unregister, confirm: cut } }) as { structuredContent: Record<string, any> }
    expect(result.structuredContent.error).toMatchObject({ code: 'confirmation_required', reason: 'malformed' })
    expect(result.structuredContent.error.message).toMatch(/incomplete or altered/)
  })

  it('phase 2: every advertised v2 action has a handler (no stub answers not_implemented)', () => {
    const stubs = v2Catalog().tools.flatMap((tool) => Object.entries(tool.actions).filter(([, spec]) => !spec.handler).map(([action]) => `${tool.name}(${action})`))
    expect(stubs).toEqual([])
  })
})

describe('in-app sessions', () => {
  it('list the first-party mission tool next to the catalog', async () => {
    const harness = createHarness()
    const { toolCount: count, dispose } = registerV2Surface(harness.server, harness.ctx, { inApp: true })
    const client = await harness.connect()
    const names = (await client.listTools()).tools.map((tool) => tool.name)
    expect(new Set(names)).toEqual(new Set([...V2_NAMES, 'specrails_mission']))
    expect(names).toHaveLength(CATALOG.length + 1)
    expect(count).toBe(CATALOG.length + 1)
    dispose()
    await client.close()
  })
})
