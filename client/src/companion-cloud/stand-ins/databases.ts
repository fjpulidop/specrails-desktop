/** What the server reads from its databases, read from the documents of the profiles. */
import type { ProjectRow } from '../../../../server/desktop-db'
import { TIER_SETTING_KEY } from '../../../../server/mcp/mcp-tiers'
import { theDesk } from '../desk/desk'

const readOnly = (): never => { throw new Error('Nothing is written here') }
/**
 * The settings of the app are of each computer: here everything is as it comes, but for what an MCP client may do. All that is not
 * reading is turned off, so that the tools themselves refuse it, whoever calls them.
 */
export const getDesktopSetting = (_db: unknown, key: string): string | undefined => Object.values<string>(TIER_SETTING_KEY).includes(key) ? 'false' : undefined
/** Only which language the last call was in, which the next one says again. */
export const setDesktopSetting = (): void => undefined
export const listProjects = (): ProjectRow[] => theDesk().projects.all().map(({ row }) => row)
export const getProject = (_db: unknown, id: string): ProjectRow | undefined => theDesk().projects.get(id)?.row
export const getAgentConversation = (_db: unknown, id: string) => theDesk().missions.get(id) ?? null
export const createAgentConversation = readOnly
export const findMcpLogMission = (): null => null
export const findAgentSystemMessages = (): never[] => []
/** Every project of its profiles. */
export const getAllowedProjects = (): null => null
