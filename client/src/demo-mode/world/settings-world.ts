/** What the person has set in each of the demo's projects: its checks, its instructions and its other settings. */
import { AGENTS } from './computer-world'
import type { Route } from './demo-server'
import { projectWorld, type projectWorld as Projects } from './project-world'

type Values = Record<string, unknown>
interface Checks { verification: Values[]; setup: Values[] }

const DEFAULTS: Values = {
  integrationBranch: 'main', worktreeEnvPassthrough: [], allowSubagents: true, subagentRuntime: null, agentEnvMode: 'inherit',
  agentAuditRetentionDays: 30, worktreeEnvFiles: false, agentMcpServers: { mode: 'app' }, sessionRenewal: null, executionSlots: [],
}
const settings = new Map<string, Values>()
const checks = new Map<string, Checks>()
const instructions = new Map<string, { text: string; at: string }>()

export const settingsWorld = {
  reset(): void { settings.clear(); checks.clear(); instructions.clear() },
  settings: (id: string): Values => ({ ...DEFAULTS, ...settings.get(id) }),
  change(id: string, patch: Values): { ok: true; settings: Values } { settings.set(id, { ...settings.get(id), ...patch }); return { ok: true, settings: settingsWorld.settings(id) } },
  /** The checks of a project: its tests and its types, until the person writes others. */
  checks(id: string, projects: typeof Projects) {
    const repositoryId = projects.repositories(id).primaryRepositoryId
    const own = checks.get(id) ?? { verification: [{ label: 'Tests', command: 'npm', args: ['test'], repositoryId }, { label: 'Types', command: 'npm', args: ['run', 'typecheck'], repositoryId }], setup: [{ command: 'npm', args: ['ci'], repositoryId }] }
    return { configured: true, runtimeAvailable: true, config: own }
  },
  setChecks(id: string, body: Values, projects: typeof Projects) {
    checks.set(id, { verification: (body.verification as Values[]) ?? [], setup: (body.setup as Values[]) ?? settingsWorld.checks(id, projects).config.setup })
    return settingsWorld.checks(id, projects)
  },
  instructions(id: string) {
    const own = instructions.get(id)
    return { instructions: own?.text ?? '', updatedAt: own?.at ?? null, file: '~/.specrails/projects/instructions.md', max: 8_000, global: '', effective: own?.text ? 'project' : 'none' }
  },
  setInstructions(id: string, text: string) { instructions.set(id, { text, at: new Date().toISOString() }); return settingsWorld.instructions(id) },
}

/** The names an agent of the project gets with the minimal environment: those of the system, and its provider's own. */
const SHARED_NAMES = ['HOME', 'LANG', 'PATH', 'SHELL', 'TERM', 'TMPDIR', 'USER'], PROVIDER_NAMES: Record<string, string[]> = { claude: ['ANTHROPIC_*', 'CLAUDE_*'], codex: ['CODEX_*', 'OPENAI_*'] }
const namesOf = (id: string): string[] => (settingsWorld.settings(id).worktreeEnvPassthrough as string[] | undefined) ?? []
/** No variable of the visitor's is read: the ones they name are not on this computer. */
const passthrough = (id: string) => {
  const checkedAt = new Date().toISOString()
  return { loginShellRecovery: true, timeoutMs: 5_000, checking: false, names: namesOf(id).map(name => ({ name, status: 'not-defined', shell: 'zsh', checkedAt })) }
}
const project = '/api/projects/([^/]+)'
export const settingsRoutes: Route[] = [
  ['GET', `${project}/integration-branch`, ([id]) => { const configured = settingsWorld.settings(id!).integrationBranch as string | null; return { configured, branch: configured || 'main', source: configured ? 'project' : 'detected' } }],
  ['GET', `${project}/env-passthrough/status`, ([id]) => passthrough(id!)],
  ['POST', `${project}/env-passthrough/recheck`, ([id]) => passthrough(id!)],
  ['GET', `${project}/agent-env/status`, ([id]) => ({
    mode: settingsWorld.settings(id!).agentEnvMode, names: SHARED_NAMES, passthrough: namesOf(id!), providers: AGENTS.map(agent => ({ id: agent.id, displayName: agent.displayName, patterns: PROVIDER_NAMES[agent.id] ?? [], names: [] })),
  })],
  // Nobody has looked for the rules of its repositories yet.
  ['GET', `${project}/rules`, () => ({ supported: true, running: false, state: 'missing' })],
  ['GET', `${project}/agent-runtime/verification-suggestions`, ([id]) => {
    const { repositories } = projectWorld.repositories(id!)
    return { repositories: repositories.map(item => ({ id: item.id, name: item.name })), suggestions: repositories.flatMap(({ id: repositoryId }) => [['test'], ['run', 'typecheck']].map(args => ({ repositoryId, command: 'npm', args, reason: 'package.json' }))) }
  }],
]
