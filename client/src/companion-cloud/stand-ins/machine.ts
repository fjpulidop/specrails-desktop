/** What the server reads from the computer it runs on. A phone has no folders, processes nor terminals: only a project's repositories are known, by its documents. */
import type { ProjectRepository } from '../../../../server/project-repositories'
import { pictureFile } from '../desk/picture-ids'
import { theDesk } from '../desk/desk'

const onlyOnAComputer = (): never => { throw new Error('Only a computer can do that') }
export const getProjectRepositories = ({ id }: { id: string }): ProjectRepository[] => theDesk().projects.get(id)?.repositories ?? []
export const resolveProjectRepository = (project: { id: string }, repositoryId?: string) => getProjectRepositories(project).find(({ id, isPrimary }) => repositoryId ? id === repositoryId : isPrimary) ?? null
export const loadOrGenerateToken = onlyOnAComputer
export const safeEqual = (): boolean => false
export const attachmentManager = { getAgentMeta: (_mission: string, id: string) => pictureFile(id), getAgentFilePath: () => null }
export const scanWorktreeEnvRequirements = onlyOnAComputer
export const agentRepositoryAccess = onlyOnAComputer

export const startBackgroundProcess = onlyOnAComputer
export const getBackgroundProcess = onlyOnAComputer
export const getBackgroundProcessLogs = onlyOnAComputer
export const listBackgroundProcesses = onlyOnAComputer
export const resolveBackgroundCwd = onlyOnAComputer
export const backgroundProcessHooks = () => ({})
export const stopOwnedBackgroundProcess = onlyOnAComputer
export const onceItSpeaks = onlyOnAComputer
export const missionCheckout = (): null => null
export const withAppUrls = <Row>(rows: Row): Row => rows
export const mobileTests = () => null
export const getTerminalManager = onlyOnAComputer

export const spawnCli = onlyOnAComputer
export const treeKillSafe = onlyOnAComputer
export const windowsSpawnEnv = onlyOnAComputer
export const stripWindowsVerbatimPrefix = onlyOnAComputer
export const resolveWindowsBinary = onlyOnAComputer
