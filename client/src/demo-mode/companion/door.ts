/**
 * The phone's way into the demo: what a paired Companion reaches on a real Desktop.
 *
 * Nothing it answers is written for the demo. A request (`rpc`) goes through the gateway's own routers,
 * which run the MCP v2 tools, which ask the app's API, which the demo's world answers; what changes
 * reaches the phone through the gateway's own fan-out. Only what the server reads from the disk or
 * from its databases is answered by `stand-ins/` (the list is `client/vite.demo-server.ts`).
 */
import './node-globals'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { ProjectRegistry } from '../../../../server/project-registry'
import { getMobileEventBus } from '../../../../server/mobile/mobile-event-bus'
import { createMobileMcpRouter } from '../../../../server/mobile/mobile-mcp'
import { createMobileMissionsRouter } from '../../../../server/mobile/mobile-missions'
import { MobileWsBridge } from '../../../../server/mobile/mobile-ws'
import { phoneSession } from '../../../../server/mcp/phone-session'
import type { McpToolContext } from '../../../../server/mcp/tools/types'
import { createCatalog, registerV2Tool, type V2Callback, type V2ToolDef } from '../../../../server/mcp/v2/core/registry'
import { inboxTool } from '../../../../server/mcp/v2/tools/inbox'
import { insightsTool } from '../../../../server/mcp/v2/tools/insights'
import { missionsTool } from '../../../../server/mcp/v2/tools/missions'
import { overviewTool } from '../../../../server/mcp/v2/tools/overview'
import { projectsTool } from '../../../../server/mcp/v2/tools/projects'
import { providersTool } from '../../../../server/mcp/v2/tools/providers'
import { settingsTool } from '../../../../server/mcp/v2/tools/settings'
import { specsTool } from '../../../../server/mcp/v2/tools/specs'
import { systemTool } from '../../../../server/mcp/v2/tools/system'
import type { WsMessage } from '../../../../server/types'
import { onBroadcast } from '../world/live'
import { missionWorld } from '../world/mission-world'
import type { OpenCompanionDoor } from './protocol'
import { demoDb, forgetSettings, getProject, listProjects } from './stand-ins/databases'
import type { PageRouter } from './stand-ins/express'

const TOOLS: readonly V2ToolDef[] = [overviewTool, inboxTool, projectsTool, specsTool, missionsTool, insightsTool, settingsTool, providersTool, systemTool]
const PHONE = 'demo-phone'

/** The MCP tools as `McpServerManager.callForDevice` runs them for a phone. */
function toolsForPhone() {
  const context = {
    registry: {
      listProjects, getProjectRow: (id: string) => getProject(undefined, id),
      getContext: (id: string) => { const project = getProject(undefined, id); return project && { project } },
      listContexts: () => listProjects().map(project => ({ project })),
    } as unknown as ProjectRegistry,
    desktopDb: demoDb, broadcast: () => undefined, eventBus: getMobileEventBus(), desktopPort: 4200,
    sessionState: phoneSession(PHONE),
  } as unknown as McpToolContext
  const catalog = createCatalog(TOOLS), callbacks = new Map<string, V2Callback>()
  const call = (tool: string, args: Record<string, unknown>) => {
    const callback = callbacks.get(tool)
    if (!callback) throw new Error(`Unknown tool ${tool}`)
    return callback(args)
  }
  const nowhere = { registerTool: () => undefined } as unknown as McpServer
  for (const tool of TOOLS) callbacks.set(tool.name, registerV2Tool(nowhere, context, tool, { catalog, textMode: 'structured', dispatch: ({ tool: name, args }) => call(name, args) }))
  return call
}

export const openCompanionDoor: OpenCompanionDoor = send => {
  forgetSettings()
  const call = toolsForPhone(), bus = getMobileEventBus()
  const routers = [createMobileMcpRouter({ db: demoDb, call: () => (_device, tool, args) => call(tool, args) }), createMobileMissionsRouter({ db: demoDb })] as unknown as PageRouter[]
  const bridge = new MobileWsBridge({ missionProjectFor: id => missionWorld.get(id)?.pinned_project_id ?? null })
  const heard = new Map<string, (data?: string) => void>()
  bridge.start()
  bridge.attach({
    readyState: 1, send: text => send(JSON.parse(text)), on: (event, listener) => { heard.set(event, listener) },
    ping: () => heard.get('pong')?.(), terminate: () => undefined, close: () => undefined,
  }, PHONE)
  const deaf = onBroadcast(message => bus.publish(message as unknown as WsMessage))

  async function answer({ id, method = 'GET', path = '', body = {} }: { id?: unknown; method?: string; path?: string; body?: unknown }): Promise<void> {
    const route = path.replace(/^\/v1/, '').split('?')[0]!
    let reply: { status: number; json: unknown } | null = null
    try {
      for (const router of routers) { reply = await router.answer(method, route, { body, mobileDevice: { id: PHONE } }); if (reply) break }
    } catch (error) {
      console.error('[demo] the phone asked for something that failed', method, path, error)
      reply = { status: 500, json: { error: 'failed' } }
    }
    send({ type: 'rpc_result', id, ...(reply ?? { status: 404, json: { error: 'Not found' } }) })
  }
  return {
    receive(frame) { if (frame.type === 'rpc') void answer(frame); else heard.get('message')?.(JSON.stringify(frame)) },
    close() { deaf(); bridge.stop() },
  }
}
