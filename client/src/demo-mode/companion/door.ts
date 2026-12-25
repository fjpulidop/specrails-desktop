/**
 * The phone's way into the demo: what a paired Companion reaches on a real Desktop.
 *
 * Nothing it answers is written for the demo. A request (`rpc`) goes through the gateway's own routers,
 * which run the MCP v2 tools, which ask the app's API, which the demo's world answers; what changes
 * reaches the phone through the gateway's own fan-out. Only what the server reads from the disk or
 * from its databases is answered by `stand-ins/` (the list is `client/vite.server-in-page.ts`).
 */
import '../../server-in-page/node-globals'
import { getMobileEventBus } from '../../../../server/mobile/mobile-event-bus'
import { createMobileMcpRouter } from '../../../../server/mobile/mobile-mcp'
import { createMobileMissionsRouter } from '../../../../server/mobile/mobile-missions'
import { MobileWsBridge } from '../../../../server/mobile/mobile-ws'
import type { V2ToolDef } from '../../../../server/mcp/v2/core/registry'
import { inboxTool } from '../../../../server/mcp/v2/tools/inbox'
import { insightsTool } from '../../../../server/mcp/v2/tools/insights'
import { integrationsTool } from '../../../../server/mcp/v2/tools/integrations'
import { missionsTool } from '../../../../server/mcp/v2/tools/missions'
import { overviewTool } from '../../../../server/mcp/v2/tools/overview'
import { projectsTool } from '../../../../server/mcp/v2/tools/projects'
import { providersTool } from '../../../../server/mcp/v2/tools/providers'
import { settingsTool } from '../../../../server/mcp/v2/tools/settings'
import { specsTool } from '../../../../server/mcp/v2/tools/specs'
import { systemTool } from '../../../../server/mcp/v2/tools/system'
import type { WsMessage } from '../../../../server/types'
import type { PageRouter } from '../../server-in-page/stand-ins/express'
import { toolsInThePage } from '../../server-in-page/tools'
import { onBroadcast } from '../world/live'
import { missionWorld } from '../world/mission-world'
import type { OpenCompanionDoor } from './protocol'
import { demoDb, forgetSettings, listProjects } from './stand-ins/databases'

const TOOLS: readonly V2ToolDef[] = [overviewTool, inboxTool, projectsTool, specsTool, missionsTool, insightsTool, settingsTool, providersTool, integrationsTool, systemTool]
const PHONE = 'demo-phone'

export const openCompanionDoor: OpenCompanionDoor = send => {
  forgetSettings()
  const { call } = toolsInThePage({ tools: TOOLS, phone: PHONE, db: demoDb, projects: listProjects }), bus = getMobileEventBus()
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
