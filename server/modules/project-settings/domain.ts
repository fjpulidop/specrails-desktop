import { isValidBranchName } from '../../shared/git-branch-name'
import { RoleSettingsValidationError, parseAgentRolesSetting, type AgentRolesSetting } from '../../shared/agent-role-settings'
import { SessionRenewalSettingsError, parseSessionRenewalSetting, type SessionRenewalOverride } from '../../shared/session-renewal-settings'
import { ExecutionSlotsValidationError, parseExecutionSlotsSetting, type ExecutionSlotClassSetting } from '../../shared/execution-slots'

export type { AgentRolesSetting } from '../../shared/agent-role-settings'
export type { SessionRenewalOverride } from '../../shared/session-renewal-settings'
export type { ExecutionSlotClassSetting } from '../../shared/execution-slots'

/**
 * Default pre-prompt used by provider-capable Freestyle rails when the project
 * has no per-project override. Freestyle skips the OpenSpec pipeline entirely:
 * it hands the selected autonomous provider the spec text plus this instruction and lets it work
 * autonomously end-to-end.
 */
export const DEFAULT_FREESTYLE_PRE_PROMPT = [
  'You are operating in FREESTYLE: fully autonomous, end-to-end implementation.',
  'Implement the following spec COMPLETELY in this repository. You have full access to the codebase and tools.',
  'Work independently until the feature is done: write the code, the tests, update docs as needed, and make sure everything builds and the test suite passes.',
  'Do NOT follow any structured architect/developer/reviewer pipeline — use your own judgement and the repo conventions.',
  'Never ask for confirmation; there is no human to answer. Choose the recommended option and proceed.',
  'Run every command in the FOREGROUND and wait for it to finish — never background a command (no run_in_background, no trailing `&`): your reply ends the step and anything still running is killed with its output lost.',
].join('\n')

export interface ProjectSettings {
  pipelineTelemetryEnabled: boolean
  orchestratorModel: string
  /** True when the project stored an explicit orchestrator model (vs the
   *  built-in 'sonnet' fallback) — lets the global Specrails Agents defaults
   *  layer slot in below a real user choice but above the hardcoded default. */
  orchestratorModelExplicit: boolean
  prePrompt: string
  /** Per-project Freestyle pre-prompt override. Empty string = use
   *  DEFAULT_FREESTYLE_PRE_PROMPT at spawn time. */
  freestylePrePrompt: string
  /** Designated integration branch that mutating loops branch worktrees from and
   *  target draft PRs at. Empty string = auto-resolve (repo default → HEAD) via
   *  `resolveIntegrationBranch`. */
  integrationBranch: string
  /** Environment variable names to explicitly pass through to project jobs and
   *  isolated loop worktrees. Values are read from the server process env at
   *  spawn time and are never stored in SQLite. */
  worktreeEnvPassthrough: string[]
  /** Conversational agents of this project (missions, explore, refinements) may
   *  use sub-agents. Off by default; Implement pipelines are never affected. */
  allowSubagents: boolean
  /** Who runs sub-agents. null = the mission agent's own provider (native, its defaults). */
  subagentRuntime: SubagentRuntimeSetting | null
  /** The user dismissed the "run the reviewer on a different model family"
   *  suggestion for this project. Off by default; purely advisory UI state. */
  reviewerFamilySuggestionDismissed: boolean
  /** Review WIP limit: how many deliveries may wait for review at once
   *  (building, on review, or an open app PR). null = no limit (default). */
  reviewWipLimit: number | null
  /** Environment given to this project's agent processes. `inherit` (default)
   *  forwards the Desktop environment as before; `minimal` forwards only an
   *  allowlist, the passthrough names and the provider's own auth/config names. */
  agentEnvMode: AgentEnvMode
  /** The properties file Test in Mobile Device passes to an Android Gradle build as project properties:
   *  `auto` (default) the flavor's tracked `properties/<flavor>.properties`, a file of the repository, or none. */
  mobileGradleProperties: MobileGradlePropertiesSetting
  /** Days the agent actions audit log keeps rows (1-3650, default 30). */
  agentAuditRetentionDays: number
  /** Post the architect's clarifications (questions when a run pauses, or the
   *  assumptions it proceeded on) as a comment on the linked Jira issue, and
   *  record a Jira reply as a `clarification` addendum. Off by default. */
  jiraPostClarifications: boolean
  /** Baseline on touch: a change that reaches code no capability describes
   *  first adds characterization tests and a minimal as-built spec (Core
   *  `baselineOnTouch: 1`). Off by default; forwarded to Core only when the
   *  active Core announces the capability. */
  baselineOnTouch: boolean
  /** Copy this project's gitignored environment files (`.env`, `.env.local`,
   *  `.env.<name>`) from each repository root into every run worktree, so tests
   *  that need them can run. Off by default: agents in the run can read them.
   *  Never committed (only gitignored files are copied) and never shown. */
  worktreeEnvFiles: boolean
  /** Session helper roles of this project (advanced; null = the app routing decides).
   *  A mission's own override wins over it (server/modules/agent-roles). */
  agentRoles: AgentRolesSetting | null
  /** Which of the person's own user-level MCP servers and connectors this project's
   *  missions and Intent sessions load: `app` (default) = the app's "Connectors in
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
export function parseProjectExecutionSlots(value: unknown): ExecutionSlotClassSetting[] {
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

/** Strict helper-roles check (shared rules), mapped to the settings error. */
export function parseProjectAgentRoles(value: unknown): AgentRolesSetting | null {
  try {
    return parseAgentRolesSetting(value)
  } catch (error) {
    if (error instanceof RoleSettingsValidationError) throw new SettingsValidationError(`agentRoles: ${error.message}`)
    throw error
  }
}

/** Upper bound for the review WIP limit; larger values are a typo, not a policy. */
export const REVIEW_WIP_LIMIT_MAX = 100

/** An integer from 1 to REVIEW_WIP_LIMIT_MAX, or null to remove the limit. */
export function parseReviewWipLimit(value: unknown): number | null {
  if (value === null) return null
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > REVIEW_WIP_LIMIT_MAX) {
    throw new SettingsValidationError(`reviewWipLimit must be an integer from 1 to ${REVIEW_WIP_LIMIT_MAX}, or null for no limit`)
  }
  return value
}

export type AgentEnvMode = 'inherit' | 'minimal'

export function parseAgentEnvMode(value: unknown): AgentEnvMode {
  if (value === 'inherit' || value === 'minimal') return value
  throw new SettingsValidationError("agentEnvMode must be 'inherit' or 'minimal'")
}

export const DEFAULT_AGENT_AUDIT_RETENTION_DAYS = 30
export const MAX_AGENT_AUDIT_RETENTION_DAYS = 3650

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

export type MobileGradlePropertiesSetting = { mode: 'auto' } | { mode: 'none' } | { mode: 'file'; file: string }
export const DEFAULT_MOBILE_GRADLE_PROPERTIES: MobileGradlePropertiesSetting = { mode: 'auto' }

/** A `.properties` file inside the repository: relative, forward slashes, no `..`, nothing hidden at its start. */
export function parseMobileGradlePropertiesSetting(value: unknown): MobileGradlePropertiesSetting {
  const input = value as Record<string, unknown> | null
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new SettingsValidationError('mobileGradleProperties must be an object')
  if (input.mode === 'auto' || input.mode === 'none') return { mode: input.mode }
  if (input.mode !== 'file') throw new SettingsValidationError('mobileGradleProperties.mode must be auto, file or none')
  const file = typeof input.file === 'string' ? input.file.trim().replace(/^\.\//, '') : ''
  if (!file || file.length > 512 || file.startsWith('/') || file.startsWith('~') || /[\\\0\r\n]/.test(file) || file.split('/').some((part) => !part || part === '.' || part === '..')) {
    throw new SettingsValidationError('mobileGradleProperties.file must be a path inside the repository')
  }
  if (!file.endsWith('.properties')) throw new SettingsValidationError('mobileGradleProperties.file must be a .properties file')
  return { mode: 'file', file }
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

/** Only user-editable settings may cross the application's write boundary. */
export type ProjectSettingsPatch = Partial<Omit<ProjectSettings, 'orchestratorModelExplicit'>>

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
  if (values.pipelineTelemetryEnabled !== undefined) {
    patch.pipelineTelemetryEnabled = Boolean(values.pipelineTelemetryEnabled)
  }
  const validModels = ['sonnet', 'opus', 'haiku']
  if (values.orchestratorModel !== undefined) {
    if (typeof values.orchestratorModel !== 'string' || !validModels.includes(values.orchestratorModel)) {
      throw new SettingsValidationError(`orchestratorModel must be one of: ${validModels.join(', ')}`)
    }
    patch.orchestratorModel = values.orchestratorModel
  }
  for (const key of ['prePrompt', 'freestylePrePrompt'] as const) {
    if (values[key] !== undefined) {
      if (typeof values[key] !== 'string') throw new SettingsValidationError(`${key} must be a string`)
      patch[key] = values[key]
    }
  }
  if (values.worktreeEnvPassthrough !== undefined) {
    try {
      patch.worktreeEnvPassthrough = normalizeWorktreeEnvPassthrough(values.worktreeEnvPassthrough)
    } catch (error) {
      throw new SettingsValidationError(error instanceof Error ? error.message : 'invalid worktreeEnvPassthrough')
    }
  }
  if (values.reviewWipLimit !== undefined) patch.reviewWipLimit = parseReviewWipLimit(values.reviewWipLimit)
  if (values.agentEnvMode !== undefined) patch.agentEnvMode = parseAgentEnvMode(values.agentEnvMode)
  if (values.subagentRuntime !== undefined) patch.subagentRuntime = parseSubagentRuntimeSetting(values.subagentRuntime)
  if (values.mobileGradleProperties !== undefined) patch.mobileGradleProperties = parseMobileGradlePropertiesSetting(values.mobileGradleProperties)
  if (values.allowSubagents !== undefined) {
    if (typeof values.allowSubagents !== 'boolean') throw new SettingsValidationError('allowSubagents must be a boolean')
    patch.allowSubagents = values.allowSubagents
  }
  for (const key of ['jiraPostClarifications', 'baselineOnTouch', 'worktreeEnvFiles'] as const) {
    if (values[key] === undefined) continue
    if (typeof values[key] !== 'boolean') throw new SettingsValidationError(`${key} must be a boolean`)
    patch[key] = values[key] as boolean
  }
  if (values.reviewerFamilySuggestionDismissed !== undefined) {
    if (typeof values.reviewerFamilySuggestionDismissed !== 'boolean') throw new SettingsValidationError('reviewerFamilySuggestionDismissed must be a boolean')
    patch.reviewerFamilySuggestionDismissed = values.reviewerFamilySuggestionDismissed
  }
  if (values.agentRoles !== undefined) patch.agentRoles = parseProjectAgentRoles(values.agentRoles)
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
