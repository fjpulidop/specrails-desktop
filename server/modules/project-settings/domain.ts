import { isValidBranchName } from '../../shared/git-branch-name'
import { SessionRenewalSettingsError, parseSessionRenewalSetting, type SessionRenewalOverride } from '../../shared/session-renewal-settings'
import { ExecutionSlotsValidationError, parseExecutionSlotsSetting, type ExecutionSlotClassSetting } from '../../shared/execution-slots'

export type { SessionRenewalOverride } from '../../shared/session-renewal-settings'
export type { ExecutionSlotClassSetting } from '../../shared/execution-slots'

export interface ProjectSettings {
  /** Designated integration branch the checkout of every Spec is cut from and its
   *  pull request targets. Empty string = auto-resolve (repo default → HEAD) via
   *  `resolveIntegrationBranch`. */
  integrationBranch: string
  /** Environment variable names to explicitly pass through to this project's agent
   *  processes and Spec checkouts. Values are read from the server process env at
   *  spawn time and are never stored in SQLite. */
  worktreeEnvPassthrough: string[]
  /** This project's agents may use sub-agents (on unless the person turned it off). */
  allowSubagents: boolean
  /** Who runs sub-agents. null = the mission agent's own provider (native, its defaults). */
  subagentRuntime: SubagentRuntimeSetting | null
  /** Environment given to this project's agent processes. `inherit` (default)
   *  forwards the Desktop environment as before; `minimal` forwards only an
   *  allowlist, the passthrough names and the provider's own auth/config names. */
  agentEnvMode: AgentEnvMode
  /** Days the agent actions audit log keeps rows (1-3650, default 30). */
  agentAuditRetentionDays: number
  /** Copy this project's gitignored environment files (`.env`, `.env.local`,
   *  `.env.<name>`) from each repository root into every Spec checkout, so tests
   *  that need them can run. Off by default: the agent building there can read them.
   *  Never committed (only gitignored files are copied) and never shown. */
  worktreeEnvFiles: boolean
  /** Which of the person's own user-level MCP servers and connectors this project's
   *  missions load: `app` (default) = the app's "Connectors in
   *  missions" list as before; `only` = just the named ones (an empty list loads none). */
  agentMcpServers: AgentMcpServersSetting
  /** Automatic session renewal of this project's agent sessions (advanced; null = the app value
   *  decides): only the keys it changes (mode, atPercent, atTokens). */
  sessionRenewal: SessionRenewalOverride | null
  /** Execution slot classes of this project (advanced; [] = off, the default).
   *  Applied only when the active Core advertises `slots`; see server/modules/execution-slots. */
  executionSlots: ExecutionSlotClassSetting[]
}

/** Strict session-renewal check (shared rules), mapped to the settings error. */
export function parseProjectSessionRenewal(value: unknown): SessionRenewalOverride | null {
  try {
    return parseSessionRenewalSetting(value)
  } catch (error) {
    if (error instanceof SessionRenewalSettingsError) throw new SettingsValidationError(error.message)
    throw error
  }
}

/** Strict execution-slot classes check (shared rules), mapped to the settings error. */
function parseProjectExecutionSlots(value: unknown): ExecutionSlotClassSetting[] {
  try {
    return parseExecutionSlotsSetting(value)
  } catch (error) {
    if (error instanceof ExecutionSlotsValidationError) throw new SettingsValidationError(error.message)
    throw error
  }
}

export type AgentMcpServersSetting = { mode: 'app' } | { mode: 'only'; names: string[] }
export const DEFAULT_AGENT_MCP_SERVERS: AgentMcpServersSetting = { mode: 'app' }
const MCP_SERVER_NAMES_MAX = 64
const MCP_SERVER_NAME_MAX = 128

/** Strict shape check: `{ mode: 'app' }` or `{ mode: 'only', names }` (names deduped and sorted). */
export function parseAgentMcpServersSetting(value: unknown): AgentMcpServersSetting {
  const input = value as Record<string, unknown> | null
  if (value === null) return DEFAULT_AGENT_MCP_SERVERS
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new SettingsValidationError('agentMcpServers must be an object')
  if (input.mode === 'app') return DEFAULT_AGENT_MCP_SERVERS
  if (input.mode !== 'only') throw new SettingsValidationError("agentMcpServers.mode must be 'app' or 'only'")
  if (!Array.isArray(input.names)) throw new SettingsValidationError('agentMcpServers.names must be a list of server names')
  const names = [...new Set(input.names.map((name) => {
    if (typeof name !== 'string' || !name.trim() || name.length > MCP_SERVER_NAME_MAX) throw new SettingsValidationError('agentMcpServers.names must be non-empty names')
    return name.trim()
  }))].sort()
  if (names.length > MCP_SERVER_NAMES_MAX) throw new SettingsValidationError(`agentMcpServers.names can list at most ${MCP_SERVER_NAMES_MAX} servers`)
  return { mode: 'only', names }
}

export type AgentEnvMode = 'inherit' | 'minimal'

function parseAgentEnvMode(value: unknown): AgentEnvMode {
  if (value === 'inherit' || value === 'minimal') return value
  throw new SettingsValidationError("agentEnvMode must be 'inherit' or 'minimal'")
}

export const DEFAULT_AGENT_AUDIT_RETENTION_DAYS = 30
const MAX_AGENT_AUDIT_RETENTION_DAYS = 3650

/** Strict integer day count; values outside 1-3650 are rejected. */
export function parseAgentAuditRetentionDays(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > MAX_AGENT_AUDIT_RETENTION_DAYS) {
    throw new SettingsValidationError(`agentAuditRetentionDays must be an integer between 1 and ${MAX_AGENT_AUDIT_RETENTION_DAYS}`)
  }
  return value
}

/** A provider, model and effort chosen for sub-agents (see core-agent-sessions-host D9). */
export interface SubagentRuntimeSetting {
  provider: string
  model: string
  effort: string | null
}

const PROVIDER_ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/

/** Strict shape check shared by project and app settings; null clears the choice. */
export function parseSubagentRuntimeSetting(value: unknown): SubagentRuntimeSetting | null {
  if (value === null) return null
  const input = value as Record<string, unknown>
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new SettingsValidationError('subagentRuntime must be an object or null')
  if (typeof input.provider !== 'string' || !PROVIDER_ID_RE.test(input.provider)) throw new SettingsValidationError('subagentRuntime.provider must be a provider id')
  if (typeof input.model !== 'string' || !input.model.trim() || input.model.length > 200) throw new SettingsValidationError('subagentRuntime.model must be a model name')
  if (input.effort !== undefined && input.effort !== null && (typeof input.effort !== 'string' || !input.effort.trim() || input.effort.length > 50)) throw new SettingsValidationError('subagentRuntime.effort must be an effort level or null')
  return { provider: input.provider, model: input.model.trim(), effort: typeof input.effort === 'string' ? input.effort.trim() : null }
}

export const WORKTREE_ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/
const WORKTREE_ENV_MAX_NAMES = 64
const WORKTREE_ENV_MAX_NAME_LENGTH = 128

export function normalizeWorktreeEnvPassthrough(value: unknown): string[] {
  if (!Array.isArray(value)) throw new Error('worktreeEnvPassthrough must be an array of environment variable names')
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of value) {
    if (typeof raw !== 'string') throw new Error('worktreeEnvPassthrough entries must be strings')
    const name = raw.trim()
    if (!name) continue
    if (name.length > WORKTREE_ENV_MAX_NAME_LENGTH) throw new Error(`environment variable name is too long: ${name.slice(0, 24)}...`)
    if (!WORKTREE_ENV_NAME_RE.test(name)) throw new Error(`invalid environment variable name: ${name}`)
    if (seen.has(name)) continue
    seen.add(name)
    out.push(name)
    if (out.length > WORKTREE_ENV_MAX_NAMES) throw new Error(`worktreeEnvPassthrough can contain at most ${WORKTREE_ENV_MAX_NAMES} names`)
  }
  return out
}

/** What a write may change: any of the settings, each on its own. */
export type ProjectSettingsPatch = Partial<ProjectSettings>

export class SettingsValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SettingsValidationError'
  }
}

/** Preserve the existing PATCH contract, including boolean coercion and ignored
 * unknown fields. Validate the whole input before the repository can write. */
export function parseProjectSettingsPatch(input: unknown): ProjectSettingsPatch {
  const values = (input ?? {}) as Record<string, unknown>
  const patch: ProjectSettingsPatch = {}
  if (values.worktreeEnvPassthrough !== undefined) {
    try {
      patch.worktreeEnvPassthrough = normalizeWorktreeEnvPassthrough(values.worktreeEnvPassthrough)
    } catch (error) {
      throw new SettingsValidationError(error instanceof Error ? error.message : 'invalid worktreeEnvPassthrough')
    }
  }
  if (values.agentEnvMode !== undefined) patch.agentEnvMode = parseAgentEnvMode(values.agentEnvMode)
  if (values.subagentRuntime !== undefined) patch.subagentRuntime = parseSubagentRuntimeSetting(values.subagentRuntime)
  if (values.allowSubagents !== undefined) {
    if (typeof values.allowSubagents !== 'boolean') throw new SettingsValidationError('allowSubagents must be a boolean')
    patch.allowSubagents = values.allowSubagents
  }
  if (values.worktreeEnvFiles !== undefined) {
    if (typeof values.worktreeEnvFiles !== 'boolean') throw new SettingsValidationError('worktreeEnvFiles must be a boolean')
    patch.worktreeEnvFiles = values.worktreeEnvFiles
  }
  if (values.agentMcpServers !== undefined) patch.agentMcpServers = parseAgentMcpServersSetting(values.agentMcpServers)
  if (values.sessionRenewal !== undefined) patch.sessionRenewal = parseProjectSessionRenewal(values.sessionRenewal)
  if (values.executionSlots !== undefined) patch.executionSlots = parseProjectExecutionSlots(values.executionSlots)
  if (values.agentAuditRetentionDays !== undefined) patch.agentAuditRetentionDays = parseAgentAuditRetentionDays(values.agentAuditRetentionDays)
  if (values.integrationBranch !== undefined) {
    const branch = values.integrationBranch
    if (typeof branch !== 'string') throw new SettingsValidationError('integrationBranch must be a string')
    if (branch.trim() !== '' && !isValidBranchName(branch)) {
      throw new SettingsValidationError('integrationBranch is not a valid branch name')
    }
    patch.integrationBranch = branch
  }
  return patch
}
