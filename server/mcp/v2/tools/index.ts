import type { V2ToolDef } from '../core/registry'
import { overviewTool } from './overview'
import { inboxTool } from './inbox'
import { waitTool } from './wait'
import { projectsTool } from './projects'
import { specsTool } from './specs'
import { missionsTool } from './missions'
import { insightsTool } from './insights'
import { settingsTool } from './settings'
import { providersTool } from './providers'
import { integrationsTool } from './integrations'
import { systemTool } from './system'

/**
 * The catalog, in the order a client lists it. Each tool owns its own file;
 * adding one is a design change (the size test counts them). A mission agent
 * also gets `specrails_mission`, registered apart for in-app sessions only.
 */
export const V2_TOOLS: readonly V2ToolDef[] = [
  overviewTool, inboxTool, waitTool, projectsTool, specsTool,
  missionsTool, insightsTool, settingsTool, providersTool, integrationsTool, systemTool,
]
