/** What the person has set in each of the demo's projects: its checks, its instructions and its other settings. */
import type { projectWorld as Projects } from './project-world'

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
