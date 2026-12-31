/** What the server reads from its databases, read from the demo's world instead. */
import type { DbInstance } from '../../../../../server/db'
import type { ProjectRow } from '../../../../../server/desktop-db'
import { missionWorld } from '../../world/mission-world'
import { projectWorld } from '../../world/project-world'

const settings = new Map<string, string>()
export const getDesktopSetting = (_db: unknown, key: string): string | undefined => settings.get(key)
export const setDesktopSetting = (_db: unknown, key: string, value: string): void => { settings.set(key, value) }
export const forgetSettings = (): void => settings.clear()
export const listProjects = (): ProjectRow[] => projectWorld.list().map(project => ({ ...project, providers: project.providers ?? [project.provider] })) as unknown as ProjectRow[]
export const getProject = (_db: unknown, id: string): ProjectRow | undefined => listProjects().find(project => project.id === id)

export const getAgentConversation = (_db: unknown, id: string) => missionWorld.get(id) ?? null
export const createAgentConversation = (_db: unknown, input: { title?: string | null; pinnedProjectId?: string | null }) => missionWorld.open(input.title ?? null, { projectId: input.pinnedProjectId ?? null })
export const findMcpLogMission = (): null => null
export const findAgentSystemMessages = (): never[] => []

/** Outgoing webhooks are set on the computer: the phone reads none. */
export const WEBHOOK_EVENTS: readonly string[] = []

/** One phone, paired with every project. */
export const getAllowedProjects = (): null => null

/** The few queries the server's code writes itself: a project's missions, newest first. Any other finds nothing. */
export const demoDb = {
  prepare: (sql: string) => ({
    all: (...values: unknown[]) => /FROM agent_conversations WHERE pinned_project_id = \?/.test(sql)
      ? missionWorld.list().filter(mission => mission.pinned_project_id === values[0] && !mission.archivedAt).slice(0, Number(values[1])).map(({ id }) => ({ id }))
      : [],
    get: () => undefined,
    run: () => ({ changes: 0 }),
  }),
} as unknown as DbInstance
