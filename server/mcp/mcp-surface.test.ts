import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../auth', () => ({ loadOrGenerateToken: () => 'surface-test-token-no-filesystem-access' }))
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { ResourceUpdatedNotificationSchema, type CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { addProject, getProject, initDesktopDb, listProjects, type DbInstance } from '../desktop-db'
import type { ProjectContext, ProjectRegistry } from '../project-registry'
import { MobileEventBus } from '../mobile/mobile-event-bus'
import type { WsMessage } from '../types'
import type { McpToolContext } from './tools/types'
import { registerResources, registerResourceSubscriptions, resourceUrisFor } from './resources'

// MCP resources (guide, projects, status, board, missions) and their subscriptions. The three
// views are the catalog's own reads: here a fake catalog read stands in for them.

let db: DbInstance
let bus: MobileEventBus
let client: Client
let dispose: () => void
let projectId: string
let reads: Array<{ tool: string; args: Record<string, unknown> }>

/** What the catalog would answer: an envelope per tool and action. */
async function catalogRead(tool: string, args: Record<string, unknown>): Promise<CallToolResult> {
  reads.push({ tool, args })
  const data = tool === 'specrails_overview' && args.action === 'app' ? { needsYou: 1, building: 2 }
    : tool === 'specrails_overview' ? { project: args.project, specs: { building: 1 }, chains: [] }
      : tool === 'specrails_missions' && args.ref === 'mission:c1' ? { ref: 'mission:c1', title: 'Mission one' }
        : null
  const structuredContent = data ? { v: 2, ok: true, summary: `${tool} ok`, data } : { v: 2, ok: false, summary: 'not found', error: { code: 'not_found', message: 'No such mission.' } }
  return { content: [], structuredContent }
}

beforeEach(async () => {
  reads = []
  db = initDesktopDb(':memory:')
  addProject(db, { id: 'proj-a', slug: 'proj-a', name: 'Project A', path: '/tmp/surface-a', db_path: ':memory:' } as never)
  projectId = listProjects(db)[0].id
  const project = getProject(db, projectId)!
  const pc = { project } as ProjectContext
  const registry = {
    desktopDb: db, listContexts: () => [pc], listProjects: () => listProjects(db),
    getProjectRow: (id: string) => getProject(db, id), getContext: (id: string) => (id === projectId ? pc : undefined),
  } as unknown as ProjectRegistry
  bus = new MobileEventBus()
  const ctx: McpToolContext = { registry, desktopDb: db, broadcast: () => {}, eventBus: bus, desktopPort: 4299, sessionState: { activeProjectId: null } }
  const server = new McpServer({ name: 'surface', version: '1' }, { capabilities: { resources: { subscribe: true, listChanged: true } } })
  registerResources(server, ctx, catalogRead)
  dispose = registerResourceSubscriptions(server, ctx, { debounceMs: 20 })
  const [serverSide, clientSide] = InMemoryTransport.createLinkedPair()
  await server.connect(serverSide)
  client = new Client({ name: 'surface-client', version: '1' })
  await client.connect(clientSide)
})

afterEach(async () => {
  dispose()
  await client.close()
})

describe('MCP resources', () => {
  it('lists the static resources and one board per project, and advertises subscriptions', async () => {
    const { resources } = await client.listResources()
    expect(resources.map((resource) => resource.uri)).toEqual(expect.arrayContaining([
      'specrails://guide', 'specrails://projects', 'specrails://status', `specrails://projects/${projectId}/board`,
    ]))
    const { resourceTemplates } = await client.listResourceTemplates()
    const templates = resourceTemplates.map((template) => template.uriTemplate)
    expect(templates).toEqual(expect.arrayContaining(['specrails://missions/{conversationId}', 'specrails://projects/{projectId}/board']))
    expect(templates.some((template) => template.includes('jobs'))).toBe(false)
    expect(client.getServerCapabilities()?.resources).toMatchObject({ subscribe: true })
  })

  it('reads the guide, status, a board, a project and a mission through the catalog reads', async () => {
    const guide = String((await client.readResource({ uri: 'specrails://guide' })).contents[0].text)
    expect(guide).toContain('Spec')
    const status = JSON.parse(String((await client.readResource({ uri: 'specrails://status' })).contents[0].text))
    expect(status).toMatchObject({ summary: 'specrails_overview ok', needsYou: 1, building: 2 })
    const board = JSON.parse(String((await client.readResource({ uri: `specrails://projects/${projectId}/board` })).contents[0].text))
    expect(board).toMatchObject({ project: 'proj-a', specs: { building: 1 } })
    expect(reads).toEqual(expect.arrayContaining([{ tool: 'specrails_overview', args: { action: 'app' } }, { tool: 'specrails_overview', args: { action: 'project', project: 'proj-a' } }]))
    const project = JSON.parse(String((await client.readResource({ uri: `specrails://projects/${projectId}` })).contents[0].text))
    expect(project).toMatchObject({ id: projectId })
    await expect(client.readResource({ uri: 'specrails://projects/missing' })).rejects.toThrow(/Unknown projectId/)
    const mission = JSON.parse(String((await client.readResource({ uri: 'specrails://missions/c1' })).contents[0].text))
    expect(mission).toMatchObject({ title: 'Mission one' })
    await expect(client.readResource({ uri: 'specrails://missions/c2' })).rejects.toThrow(/No such mission/)
  })

  it('notifies a subscriber once per burst of matching app events, and stops after unsubscribe', async () => {
    const updates: string[] = []
    client.setNotificationHandler(ResourceUpdatedNotificationSchema, (notification) => { updates.push(notification.params.uri) })
    await client.subscribeResource({ uri: 'specrails://status' })
    await client.subscribeResource({ uri: `specrails://projects/${projectId}/board` })
    for (let i = 0; i < 5; i++) bus.publish({ type: 'spec_record_updated', projectId } as unknown as WsMessage)
    bus.publish({ type: 'log', projectId, line: 'noise' } as unknown as WsMessage)
    bus.publish({ type: 'ticket_updated', projectId } as unknown as WsMessage)
    await vi.waitFor(() => expect(updates.sort()).toEqual([`specrails://projects/${projectId}/board`, 'specrails://status']))
    await client.unsubscribeResource({ uri: 'specrails://status' })
    bus.publish({ type: 'spec_chain_updated', projectId } as unknown as WsMessage)
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(updates).toHaveLength(3)
    expect(updates.filter((uri) => uri === 'specrails://status')).toHaveLength(1)
  })
})

describe('resourceUrisFor', () => {
  it('maps app events to the resources they change and ignores stream noise', () => {
    expect(resourceUrisFor({ type: 'spec_record_updated', projectId: 'p' } as unknown as WsMessage))
      .toEqual(['specrails://status', 'specrails://projects/p/board'])
    expect(resourceUrisFor({ type: 'spec_chain_updated', projectId: 'p' } as unknown as WsMessage))
      .toEqual(['specrails://status', 'specrails://projects/p/board'])
    expect(resourceUrisFor({ type: 'agent_done', conversationId: 'c' } as unknown as WsMessage)).toEqual(['specrails://status', 'specrails://missions/c'])
    // The cloud profiles: the board of every project of this computer that is in one.
    expect(resourceUrisFor({ type: 'desktop.cloud', cloud: { projects: [{ projectId: 'p' }, { projectId: null }, { projectId: 'q' }] } } as unknown as WsMessage))
      .toEqual(['specrails://status', 'specrails://projects/p/board', 'specrails://projects/q/board'])
    expect(resourceUrisFor({ type: 'agent_tool', conversationId: 'c' } as unknown as WsMessage)).toEqual(['specrails://missions/c'])
    for (const type of ['agent_stream', 'agent_message', 'agent_message_withdrawn']) expect(resourceUrisFor({ type, conversationId: 'c' } as unknown as WsMessage)).toEqual([])
    expect(resourceUrisFor({ type: 'log', jobId: 'j' } as unknown as WsMessage)).toEqual([])
    expect(resourceUrisFor({ type: 'rail.job_completed', projectId: 'p', jobId: 'j' } as unknown as WsMessage)).toEqual([])
  })
})
