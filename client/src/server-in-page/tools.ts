/**
 * The MCP v2 tools in a page, as `McpServerManager.callForDevice` runs them for a paired phone. What they ask
 * the app's API and the databases is answered by the page (`client/vite.server-in-page.ts` says by which file).
 */
import type { DbInstance } from '../../../server/db'
import type { ProjectRow } from '../../../server/desktop-db'
import type { ProjectRegistry } from '../../../server/project-registry'
import { getMobileEventBus } from '../../../server/mobile/mobile-event-bus'
import type { MobileMcpCall } from '../../../server/mobile/mobile-mcp'
import { phoneSession } from '../../../server/mcp/phone-session'
import type { McpToolContext } from '../../../server/mcp/tools/types'
import { createCatalog, v2ToolCallback, type V2Catalog, type V2ToolDef } from '../../../server/mcp/v2/core/registry'

/** Of one call: where the page answers what that one asks of the app's API, and its databases. */
export type CallPlace = Partial<Pick<McpToolContext, 'desktopPort' | 'desktopDb'>>
export interface PageTools { call: (tool: string, args: Record<string, unknown>, place?: CallPlace) => ReturnType<MobileMcpCall>; catalog: V2Catalog }
export function toolsInThePage({ tools, phone, db, projects }: { tools: readonly V2ToolDef[]; phone: string; db?: DbInstance; projects: () => ProjectRow[] }): PageTools {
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
  const catalog = createCatalog(tools)
  const call: PageTools['call'] = (name, args, place = {}) => {
    const tool = tools.find(one => one.name === name)
    if (!tool) throw new Error(`Unknown tool ${name}`)
    return v2ToolCallback({ ...context, ...place }, tool, { catalog, textMode: 'structured', dispatch: next => call(next.tool, next.args, place) })(args)
  }
  return { call, catalog }
}
