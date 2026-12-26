import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js'
import { SubscribeRequestSchema, UnsubscribeRequestSchema, type CallToolResult, type ReadResourceResult } from '@modelcontextprotocol/sdk/types.js'
import { fullGuide } from './v2/guide'
import type { McpToolContext } from './tools/types'
import { getProject, listProjects, type ProjectRow } from '../desktop-db'
import { getProjectRepositories } from '../project-repositories'
import { formatRef } from './v2/core/refs'
import type { WsMessage } from '../types'

/**
 * Read-only state exposed as MCP resources (never mutating, read tier):
 *
 *   specrails://guide, specrails://projects, specrails://projects/{projectId}
 *   specrails://status                     — what `specrails_overview(app)` answers
 *   specrails://projects/{projectId}/board — what `specrails_overview(project)` answers
 *   specrails://missions/{conversationId}  — what `specrails_missions(get)` answers
 *
 * The three views are the catalog's own reads (`read`), so a resource and its
 * tool never disagree. Clients may `resources/subscribe` to any of them: the
 * app's own WebSocket events that change a resource (a Spec or a chain moving,
 * the inbox, mission activity, card changes, the cloud profiles) send
 * `notifications/resources/updated`, debounced per URI.
 */

const RESOURCE_DEBOUNCE_MS = 1_000

/** Runs a catalog read in this session (the tool's own pipeline: tier, envelope, size guard). */
type CatalogRead = (tool: string, args: Record<string, unknown>) => Promise<CallToolResult>

const json = (uri: URL, value: unknown): ReadResourceResult => ({
  contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(value, null, 2) }],
})

/** A project as a resource: who it is, where it lives and its repositories. */
export function serializeProject(p: ProjectRow): Record<string, unknown> {
  return {
    id: p.id,
    slug: p.slug,
    name: p.name,
    path: p.path,
    primaryRepositoryId: getProjectRepositories(p).find(repository => repository.isPrimary)?.id,
    repositories: getProjectRepositories(p),
    provider: p.provider,
    providers: p.providers,
    addedAt: p.added_at,
    lastSeenAt: p.last_seen_at,
  }
}

/** The data of a catalog read, or its failure as an error. */
async function viewOf(read: CatalogRead, tool: string, args: Record<string, unknown>): Promise<unknown> {
  const envelope = ((await read(tool, args)).structuredContent ?? {}) as { ok?: boolean; data?: unknown; summary?: string; error?: { message?: string } }
  if (envelope.ok !== true) throw new Error(envelope.error?.message ?? envelope.summary ?? `${tool} could not be read.`)
  return { summary: envelope.summary, ...(envelope.data && typeof envelope.data === 'object' ? envelope.data as Record<string, unknown> : { data: envelope.data }) }
}

export function registerResources(server: McpServer, ctx: McpToolContext, read: CatalogRead): void {
  server.registerResource(
    'guide',
    'specrails://guide',
    { title: 'Specrails guide', description: 'How Specrails works and how to operate it through these tools.', mimeType: 'text/markdown' },
    async (uri): Promise<ReadResourceResult> => ({
      contents: [{ uri: uri.href, text: fullGuide() }],
    }),
  )

  server.registerResource(
    'projects',
    'specrails://projects',
    { title: 'Projects', description: 'All registered Specrails projects.', mimeType: 'application/json' },
    async (uri): Promise<ReadResourceResult> => json(uri, listProjects(ctx.desktopDb).map(serializeProject)),
  )

  server.registerResource(
    'status',
    'specrails://status',
    { title: 'App status', description: 'What waits for the person, what is being built, spend today (what specrails_overview(app) answers).', mimeType: 'application/json' },
    async (uri): Promise<ReadResourceResult> => json(uri, await viewOf(read, 'specrails_overview', { action: 'app' })),
  )

  server.registerResource(
    'project',
    new ResourceTemplate('specrails://projects/{projectId}', { list: undefined }),
    { title: 'Project', description: 'A single project by id.', mimeType: 'application/json' },
    async (uri, variables): Promise<ReadResourceResult> => {
      const projectId = String(variables.projectId)
      const project = getProject(ctx.desktopDb, projectId)
      if (!project) throw new Error(`Unknown projectId "${projectId}".`)
      return json(uri, serializeProject(project))
    },
  )

  server.registerResource(
    'board',
    new ResourceTemplate('specrails://projects/{projectId}/board', {
      list: async () => ({
        resources: listProjects(ctx.desktopDb).map((project) => ({
          uri: `specrails://projects/${project.id}/board`, name: `${project.name} board`, mimeType: 'application/json',
        })),
      }),
    }),
    { title: 'Project board', description: 'The Specs of a project by state, the ones being built alone and its chains (what specrails_overview(project) answers).', mimeType: 'application/json' },
    async (uri, variables): Promise<ReadResourceResult> => {
      const project = getProject(ctx.desktopDb, String(variables.projectId))
      if (!project) throw new Error(`Unknown projectId "${String(variables.projectId)}".`)
      return json(uri, await viewOf(read, 'specrails_overview', { action: 'project', project: project.slug }))
    },
  )

  server.registerResource(
    'mission',
    new ResourceTemplate('specrails://missions/{conversationId}', { list: undefined }),
    { title: 'Mission', description: 'A mission (agent conversation) with its state and latest reply.', mimeType: 'application/json' },
    async (uri, variables): Promise<ReadResourceResult> =>
      json(uri, await viewOf(read, 'specrails_missions', { action: 'get', ref: formatRef('mission', String(variables.conversationId)) })),
  )
}

// ── Subscriptions ────────────────────────────────────────────────────────────

const STATUS_TYPES = new Set([
  'spec_record_updated', 'spec_chain_updated',
  'agent_done', 'agent_error', 'agent_conversation_created', 'mission.updated',
  'spending.invalidated', 'jira.outbox_changed', 'inbox.changed', 'desktop.cloud',
])
const BOARD_TYPES = new Set(['ticket_created', 'ticket_updated', 'ticket_deleted', 'spec_record_updated', 'spec_chain_updated'])
/** High-volume stream frames never notify on their own. */
const NOISE = new Set(['log', 'agent_stream', 'agent_message', 'agent_message_withdrawn'])

/** The resource URIs a broadcast WebSocket message may have changed. Pure. */
export function resourceUrisFor(msg: WsMessage): string[] {
  const type = String((msg as { type?: unknown }).type ?? '')
  if (!type || NOISE.has(type)) return []
  const fields = msg as { projectId?: unknown; conversationId?: unknown }
  const uris: string[] = []
  if (STATUS_TYPES.has(type)) uris.push('specrails://status')
  if (typeof fields.projectId === 'string' && BOARD_TYPES.has(type)) uris.push(`specrails://projects/${fields.projectId}/board`)
  // Which computer builds each Spec, and which profile a project is in, show on the board of every shared project.
  if (msg.type === 'desktop.cloud') for (const { projectId } of msg.cloud.projects) if (projectId) uris.push(`specrails://projects/${projectId}/board`)
  const conversationId = typeof fields.conversationId === 'string' ? fields.conversationId : null
  if (conversationId && (type.startsWith('agent') || type.startsWith('mission'))) uris.push(`specrails://missions/${conversationId}`)
  return uris
}

/** The session's subscriptions: call to dispose; `notify(uri)` sends a debounced update when `uri` is subscribed. */
type ResourceSubscriptions = (() => void) & { notify(uri: string): void }

/**
 * Accepts `resources/subscribe` / `unsubscribe` for this MCP session and turns
 * matching app events into debounced `notifications/resources/updated`.
 * Returns the disposer (called when the session closes); its `notify` lets
 * other sources of change (the event journal) share the same subscriptions.
 */
export function registerResourceSubscriptions(server: McpServer, ctx: McpToolContext, options: { debounceMs?: number } = {}): ResourceSubscriptions {
  const debounceMs = options.debounceMs ?? RESOURCE_DEBOUNCE_MS
  const subscribed = new Set<string>()
  const timers = new Map<string, ReturnType<typeof setTimeout>>()
  server.server.registerCapabilities({ resources: { subscribe: true, listChanged: true } })
  server.server.setRequestHandler(SubscribeRequestSchema, async (request) => {
    subscribed.add(request.params.uri)
    return {}
  })
  server.server.setRequestHandler(UnsubscribeRequestSchema, async (request) => {
    subscribed.delete(request.params.uri)
    const timer = timers.get(request.params.uri)
    if (timer) { clearTimeout(timer); timers.delete(request.params.uri) }
    return {}
  })
  let disposed = false
  const notify = (uri: string) => {
    if (disposed || !subscribed.has(uri) || timers.has(uri)) return
    const timer = setTimeout(() => {
      timers.delete(uri)
      if (!subscribed.has(uri)) return
      server.server.sendResourceUpdated({ uri }).catch(() => { /* the session may have closed */ })
    }, debounceMs)
    timer.unref?.()
    timers.set(uri, timer)
  }
  const stop = ctx.eventBus.onMessage((msg) => {
    if (!subscribed.size) return
    for (const uri of resourceUrisFor(msg)) notify(uri)
  })
  const dispose = () => {
    disposed = true
    stop()
    for (const timer of timers.values()) clearTimeout(timer)
    timers.clear()
    subscribed.clear()
  }
  return Object.assign(dispose, { notify })
}
