import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { registerTieredTool, type McpToolContext } from '../tools/types'
import { createCatalog, registerV2Tool, type V2Callback, type V2Catalog } from './core/registry'
import { V2ToolError, failure, toCallToolResult, type TextMode } from './core/envelope'
import { V2_TOOLS } from './tools'
import { missionTools } from './tools/mission'
import { registerWaitNotifications } from './tools/wait'

export { V2_INSTRUCTIONS, V2_IN_APP_INSTRUCTIONS } from './instructions'

let catalog: V2Catalog | null = null

/** The catalog (its tools and their policy lookup), built once. */
export function v2Catalog(): V2Catalog {
  catalog ??= createCatalog(V2_TOOLS)
  return catalog
}

/**
 * Tools an in-app session leaves to Claude Code tool search while the rest
 * load up front (a mission is about Specrails): provider settings are rarely
 * needed in a conversation, and one deferred Specrails tool keeps tool search
 * on, so a connector that appears mid-session arrives as a deferred name rather
 * than a prompt rewrite.
 */
export const DEFERRED_IN_APP_V2_TOOLS: ReadonlySet<string> = new Set(['specrails_providers'])

export interface V2SurfaceOptions {
  inApp: boolean
  /** In-app: Specrails launches the sub-agents of this mission, so its own tool offers what is for them. */
  delegates?: boolean
  textMode?: TextMode
  /** The session's resource subscriptions (resources.ts); journal rows notify through them. */
  resources?: { notify(uri: string): void }
}

export interface V2Surface {
  /** Tools advertised in `tools/list`. */
  toolCount: number
  /** Calls a tool in process through its registered callback (the full pipeline: tiers, confirmation, envelope, size guard). */
  call: (tool: string, args: Record<string, unknown>) => Promise<CallToolResult>
  /** Stops the session's journal notifications (call on session close). */
  dispose: () => void
}

/**
 * Registers the catalog on a session's server: every tool (advertised),
 * `ctx.v2.dispatch` through the registered callbacks, and the journal
 * notifications (`notifications/message` for what needs the person,
 * `resources/updated` for subscribed resources). A first-party mission turn
 * also gets `specrails_mission`, the agent's own tool. Register before `connect`.
 */
export function registerV2Surface(server: McpServer, ctx: McpToolContext, options: V2SurfaceOptions): V2Surface {
  const built = v2Catalog()
  const own = options.inApp ? missionTools({ delegates: options.delegates }) : []
  const callbacks = new Map<string, V2Callback>()
  const dispatch: NonNullable<Parameters<typeof registerV2Tool>[3]['dispatch']> = async (call, extra) => {
    const callback = callbacks.get(call.tool)
    if (!callback) return toCallToolResult(failure(new V2ToolError('invalid_input', `Unknown tool ${call.tool}.`), call.tool))
    return callback(call.args, extra)
  }
  for (const def of built.tools) {
    callbacks.set(def.name, registerV2Tool(server, ctx, def, { catalog: built, own, textMode: options.textMode, dispatch, ...(options.inApp ? { alwaysLoad: !DEFERRED_IN_APP_V2_TOOLS.has(def.name) } : {}) }))
  }
  for (const spec of own) registerTieredTool(server, ctx, spec, { alwaysLoad: true })
  let dispose = () => {}
  try {
    dispose = registerWaitNotifications(server, ctx, options.resources ? { resources: options.resources } : {})
  } catch { /* the journal is optional: wait answers from what it can read when it is unavailable */ }
  return { toolCount: built.tools.length + own.length, dispose, call: (tool, args) => dispatch({ tool, args }) }
}
