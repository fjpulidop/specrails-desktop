/** What the server reads from the computer it runs on: the demo's has its projects, and nothing running or attached. */
import { projectWorld } from '../../world/project-world'

export const getProjectRepositories = ({ id }: { id: string }) => projectWorld.repositories(id).repositories
export const resolveProjectRepository = (project: { id: string }, repositoryId?: string) => getProjectRepositories(project).find(item => repositoryId ? item.id === repositoryId : item.isPrimary) ?? null
export const loadOrGenerateToken = (): string => 'demo-token'
export const safeEqual = (a: string, b: string): boolean => a === b
export const attachmentManager = { getAgentMeta: () => null, getAgentFilePath: () => null }
export const scanWorktreeEnvRequirements = () => ({ requirements: [], files: [] })
export const agentRepositoryAccess = () => { throw new Error('The demo reaches no remote repository') }

export const startBackgroundProcess = (): never => { throw new Error('The demo starts no processes') }
export const getBackgroundProcess = (): undefined => undefined
export const getBackgroundProcessLogs = () => ({ lines: [], truncated: false })
export const listBackgroundProcesses = (): never[] => []
export const resolveBackgroundCwd = (): never => startBackgroundProcess()
export const backgroundProcessHooks = () => ({})
export const stopOwnedBackgroundProcess = (): never => startBackgroundProcess()
export const onceItSpeaks = (): never => startBackgroundProcess()
export const missionCheckout = (): null => null
export const withAppUrls = <Row>(rows: Row): Row => rows
export const mobileTests = () => null
export const getTerminalManager = () => ({ listForProject: () => [] })
/** Read-only Git, which the phone does not ask for. */
export const GIT_DIAGNOSTIC_ACTIONS: readonly string[] = []
export const isGitDiagnosticAction = (): boolean => false

export const spawnCli = startBackgroundProcess
export const treeKillSafe = startBackgroundProcess
export const windowsSpawnEnv = startBackgroundProcess
export const stripWindowsVerbatimPrefix = startBackgroundProcess
export const resolveWindowsBinary = startBackgroundProcess
