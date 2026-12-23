/**
 * The MCP v2 tools in a page, as `McpServerManager.callForDevice` runs them for a paired phone. What they ask
 * the app's API and the databases is answered by the page (`client/vite.server-in-page.ts` says by which file).
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { DbInstance } from '../../../server/db'
import type { ProjectRow } from '../../../server/desktop-db'
import type { ProjectRegistry } from '../../../server/project-registry'
import { getMobileEventBus } from '../../../server/mobile/mobile-event-bus'
import type { MobileMcpCall } from '../../../server/mobile/mobile-mcp'
import { phoneSession } from '../../../server/mcp/phone-session'
import type { McpToolContext } from '../../../server/mcp/tools/types'
import { createCatalog, registerV2Tool, type V2Callback, type V2Catalog, type V2ToolDef } from '../../../server/mcp/v2/core/registry'

export interface PageTools { call: (tool: string, args: Record<string, unknown>) => ReturnType<MobileMcpCall>; catalog: V2Catalog }
export function toolsInThePage({ tools, phone, db, projects }: { tools: readonly V2ToolDef[]; phone: string; db: DbInstance; projects: () => ProjectRow[] }): PageTools {
  const row = (id: string): ProjectRow | undefined => projects().find(project => project.id === id)
  const context = {
    registry: {
      listProjects: projects, getProjectRow: row,
      getContext: (id: string) => { const project = row(id); return project && { project } },
      listContexts: () => projects().map(project => ({ project })),
    } as unknown as ProjectRegistry,
    desktopDb: db, broadcast: () => undefined, eventBus: getMobileEventBus(), desktopPort: 4200,
    sessionState: phoneSession(phone),
  } as unknown as McpToolContext
  const catalog = createCatalog(tools), callbacks = new Map<string, V2Callback>()
  const call: PageTools['call'] = (tool, args) => {
    const callback = callbacks.get(tool)
    if (!callback) throw new Error(`Unknown tool ${tool}`)
    return callback(args)
  }
  const nowhere = { registerTool: () => undefined } as unknown as McpServer
  for (const tool of tools) callbacks.set(tool.name, registerV2Tool(nowhere, context, tool, { catalog, textMode: 'structured', dispatch: ({ tool: name, args }) => call(name, args) }))
  return { call, catalog }
}
