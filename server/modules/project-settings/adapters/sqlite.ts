import type { DbInstance } from '../../../db/types'
import { DEFAULT_AGENT_MCP_SERVERS, parseAgentMcpServersSetting, parseProjectAgentRoles, parseProjectSessionRenewal, type SessionRenewalOverride, type AgentMcpServersSetting, type AgentRolesSetting, DEFAULT_AGENT_AUDIT_RETENTION_DAYS, DEFAULT_MOBILE_GRADLE_PROPERTIES, parseMobileGradlePropertiesSetting, type MobileGradlePropertiesSetting, DEFAULT_FREESTYLE_PRE_PROMPT, normalizeWorktreeEnvPassthrough, parseAgentAuditRetentionDays, parseReviewWipLimit, parseSubagentRuntimeSetting, type ProjectSettings, type SubagentRuntimeSetting } from '../domain'
import type { ProjectSettingsRepository } from '../ports'
import { readExecutionSlotsSetting } from '../../../shared/execution-slots'

function parseWorktreeEnvPassthrough(raw: string | undefined): string[] {
  if (!raw) return []
  try {
    return normalizeWorktreeEnvPassthrough(JSON.parse(raw))
  } catch {
    return []
  }
}

/** A stored value that no longer parses (hand-edited, older shape) reads as "same as the mission agent". */
function readAgentAuditRetentionDays(raw: string | undefined): number {
  if (!raw) return DEFAULT_AGENT_AUDIT_RETENTION_DAYS
  try { return parseAgentAuditRetentionDays(Number(raw)) } catch { return DEFAULT_AGENT_AUDIT_RETENTION_DAYS }
}

function readMobileGradleProperties(raw: string | undefined): MobileGradlePropertiesSetting {
  if (!raw) return DEFAULT_MOBILE_GRADLE_PROPERTIES
  try { return parseMobileGradlePropertiesSetting(JSON.parse(raw)) } catch { return DEFAULT_MOBILE_GRADLE_PROPERTIES }
}

function readSubagentRuntime(raw: string | undefined): SubagentRuntimeSetting | null {
  if (!raw) return null
  try { return parseSubagentRuntimeSetting(JSON.parse(raw)) } catch { return null }
}

/** A stored value that no longer parses reads as the default (the app decides). */
function readAgentRoles(raw: string | undefined): AgentRolesSetting | null {
  if (!raw) return null
  try { return parseProjectAgentRoles(JSON.parse(raw)) } catch { return null }
}

/** A stored override that no longer parses reads as "the app decides". */
function readSessionRenewal(raw: string | undefined): SessionRenewalOverride | null {
  if (!raw) return null
  try { return parseProjectSessionRenewal(JSON.parse(raw)) } catch { return null }
}

function readAgentMcpServers(raw: string | undefined): AgentMcpServersSetting {
  if (!raw) return DEFAULT_AGENT_MCP_SERVERS
  try { return parseAgentMcpServersSetting(JSON.parse(raw)) } catch { return DEFAULT_AGENT_MCP_SERVERS }
}

/** A stored limit that no longer parses reads as "no limit" (fail-open). */
function readReviewWipLimit(raw: string | undefined): number | null {
  if (!raw) return null
  try { return parseReviewWipLimit(Number(raw)) } catch { return null }
}

export function getProjectSettings(db: DbInstance): ProjectSettings {
  // Read the settings as one snapshot instead of preparing separate queries.
  const rows = db.prepare(`
    SELECT key, value FROM queue_state WHERE key IN (
      'config.pipeline_telemetry_enabled', 'config.orchestrator_model',
      'config.pre_prompt', 'config.freestyle_pre_prompt',
      'config.integration_branch', 'config.worktree_env_passthrough',
      'config.allow_subagents', 'config.subagent_runtime',
      'config.reviewer_family_suggestion_dismissed',
      'config.review_wip_limit',
      'config.agent_env_mode',
      'config.agent_audit_retention_days',
      'config.jira_post_clarifications', 'config.baseline_on_touch',
      'config.worktree_env_files', 'config.mobile_gradle_properties',
      'config.agent_roles', 'config.agent_mcp_servers', 'config.session_renewal',
      'config.execution_slots'
    )
  `).all() as Array<{ key: string; value: string }>
  const settings = new Map(rows.map(row => [row.key, row]))
  const telemetryRow = settings.get('config.pipeline_telemetry_enabled')
  const modelRow = settings.get('config.orchestrator_model')
  const prePromptRow = settings.get('config.pre_prompt')
  const freestylePrePromptRow = settings.get('config.freestyle_pre_prompt')
  const integrationBranchRow = settings.get('config.integration_branch')
  const worktreeEnvPassthroughRow = settings.get('config.worktree_env_passthrough')
  return {
    pipelineTelemetryEnabled: telemetryRow?.value !== 'false',
    orchestratorModel: modelRow?.value ?? 'sonnet',
    orchestratorModelExplicit: modelRow?.value !== undefined,
    prePrompt: prePromptRow?.value ?? '',
    freestylePrePrompt: freestylePrePromptRow?.value ?? '',
    integrationBranch: integrationBranchRow?.value ?? '',
    worktreeEnvPassthrough: parseWorktreeEnvPassthrough(worktreeEnvPassthroughRow?.value),
    // Sub-agents default on: only an explicit opt-out disables them.
    allowSubagents: settings.get('config.allow_subagents')?.value !== 'false',
    subagentRuntime: readSubagentRuntime(settings.get('config.subagent_runtime')?.value),
    reviewerFamilySuggestionDismissed: settings.get('config.reviewer_family_suggestion_dismissed')?.value === 'true',
    reviewWipLimit: readReviewWipLimit(settings.get('config.review_wip_limit')?.value),
    // Anything other than the explicit opt-in reads as the default.
    agentEnvMode: settings.get('config.agent_env_mode')?.value === 'minimal' ? 'minimal' : 'inherit',
    mobileGradleProperties: readMobileGradleProperties(settings.get('config.mobile_gradle_properties')?.value),
    agentAuditRetentionDays: readAgentAuditRetentionDays(settings.get('config.agent_audit_retention_days')?.value),
    jiraPostClarifications: settings.get('config.jira_post_clarifications')?.value === 'true',
    baselineOnTouch: settings.get('config.baseline_on_touch')?.value === 'true',
    worktreeEnvFiles: settings.get('config.worktree_env_files')?.value === 'true',
    agentRoles: readAgentRoles(settings.get('config.agent_roles')?.value),
    agentMcpServers: readAgentMcpServers(settings.get('config.agent_mcp_servers')?.value),
    sessionRenewal: readSessionRenewal(settings.get('config.session_renewal')?.value),
    // A stored list that no longer parses reads as "no classes" (never blocks work).
    executionSlots: readExecutionSlotsSetting(settings.get('config.execution_slots')?.value),
  }
}

/** Resolve the effective Freestyle pre-prompt: the per-project override when
 *  set, otherwise the built-in default. */
export function getFreestylePrePrompt(db: DbInstance): string {
  const override = getProjectSettings(db).freestylePrePrompt.trim()
  return override || DEFAULT_FREESTYLE_PRE_PROMPT
}

export function updateProjectSettings(db: DbInstance, patch: Partial<ProjectSettings>): void {
  if (patch.pipelineTelemetryEnabled !== undefined) {
    db.prepare(
      `INSERT OR REPLACE INTO queue_state (key, value) VALUES ('config.pipeline_telemetry_enabled', ?)`
    ).run(patch.pipelineTelemetryEnabled ? 'true' : 'false')
  }
  if (patch.orchestratorModel !== undefined) {
    db.prepare(
      `INSERT OR REPLACE INTO queue_state (key, value) VALUES ('config.orchestrator_model', ?)`
    ).run(patch.orchestratorModel)
  }
  if (patch.prePrompt !== undefined) {
    if (patch.prePrompt.trim() === '') {
      db.prepare(`DELETE FROM queue_state WHERE key = 'config.pre_prompt'`).run()
    } else {
      db.prepare(
        `INSERT OR REPLACE INTO queue_state (key, value) VALUES ('config.pre_prompt', ?)`
      ).run(patch.prePrompt)
    }
  }
  if (patch.freestylePrePrompt !== undefined) {
    if (patch.freestylePrePrompt.trim() === '') {
      db.prepare(`DELETE FROM queue_state WHERE key = 'config.freestyle_pre_prompt'`).run()
    } else {
      db.prepare(
        `INSERT OR REPLACE INTO queue_state (key, value) VALUES ('config.freestyle_pre_prompt', ?)`
      ).run(patch.freestylePrePrompt)
    }
  }
  if (patch.integrationBranch !== undefined) {
    if (patch.integrationBranch.trim() === '') {
      db.prepare(`DELETE FROM queue_state WHERE key = 'config.integration_branch'`).run()
    } else {
      db.prepare(
        `INSERT OR REPLACE INTO queue_state (key, value) VALUES ('config.integration_branch', ?)`
      ).run(patch.integrationBranch.trim())
    }
  }
  if (patch.allowSubagents !== undefined) {
    db.prepare(`INSERT OR REPLACE INTO queue_state (key, value) VALUES ('config.allow_subagents', ?)`).run(patch.allowSubagents ? 'true' : 'false')
  }
  if (patch.reviewerFamilySuggestionDismissed !== undefined) {
    if (patch.reviewerFamilySuggestionDismissed) db.prepare(`INSERT OR REPLACE INTO queue_state (key, value) VALUES ('config.reviewer_family_suggestion_dismissed', 'true')`).run()
    else db.prepare(`DELETE FROM queue_state WHERE key = 'config.reviewer_family_suggestion_dismissed'`).run()
  }
  // Opt-in booleans: the row exists only while the setting is on.
  for (const [key, row] of [['jiraPostClarifications', 'config.jira_post_clarifications'], ['baselineOnTouch', 'config.baseline_on_touch'], ['worktreeEnvFiles', 'config.worktree_env_files']] as const) {
    if (patch[key] === undefined) continue
    if (patch[key]) db.prepare(`INSERT OR REPLACE INTO queue_state (key, value) VALUES (?, 'true')`).run(row)
    else db.prepare(`DELETE FROM queue_state WHERE key = ?`).run(row)
  }
  // The default (automatic) has no row.
  if (patch.mobileGradleProperties !== undefined) {
    if (patch.mobileGradleProperties.mode === 'auto') db.prepare(`DELETE FROM queue_state WHERE key = 'config.mobile_gradle_properties'`).run()
    else db.prepare(`INSERT OR REPLACE INTO queue_state (key, value) VALUES ('config.mobile_gradle_properties', ?)`).run(JSON.stringify(patch.mobileGradleProperties))
  }
  // Both default to "the app decides": no row.
  if (patch.agentRoles !== undefined) {
    if (patch.agentRoles === null) db.prepare(`DELETE FROM queue_state WHERE key = 'config.agent_roles'`).run()
    else db.prepare(`INSERT OR REPLACE INTO queue_state (key, value) VALUES ('config.agent_roles', ?)`).run(JSON.stringify(patch.agentRoles))
  }
  if (patch.sessionRenewal !== undefined) {
    if (patch.sessionRenewal === null) db.prepare(`DELETE FROM queue_state WHERE key = 'config.session_renewal'`).run()
    else db.prepare(`INSERT OR REPLACE INTO queue_state (key, value) VALUES ('config.session_renewal', ?)`).run(JSON.stringify(patch.sessionRenewal))
  }
  if (patch.agentMcpServers !== undefined) {
    if (patch.agentMcpServers.mode === 'app') db.prepare(`DELETE FROM queue_state WHERE key = 'config.agent_mcp_servers'`).run()
    else db.prepare(`INSERT OR REPLACE INTO queue_state (key, value) VALUES ('config.agent_mcp_servers', ?)`).run(JSON.stringify(patch.agentMcpServers))
  }
  // Off (no classes) has no row.
  if (patch.executionSlots !== undefined) {
    if (!patch.executionSlots.length) db.prepare(`DELETE FROM queue_state WHERE key = 'config.execution_slots'`).run()
    else db.prepare(`INSERT OR REPLACE INTO queue_state (key, value) VALUES ('config.execution_slots', ?)`).run(JSON.stringify(patch.executionSlots))
  }
  if (patch.subagentRuntime !== undefined) {
    if (patch.subagentRuntime === null) db.prepare(`DELETE FROM queue_state WHERE key = 'config.subagent_runtime'`).run()
    else db.prepare(`INSERT OR REPLACE INTO queue_state (key, value) VALUES ('config.subagent_runtime', ?)`).run(JSON.stringify(patch.subagentRuntime))
  }
  if (patch.reviewWipLimit !== undefined) {
    const limit = parseReviewWipLimit(patch.reviewWipLimit)
    if (limit === null) db.prepare(`DELETE FROM queue_state WHERE key = 'config.review_wip_limit'`).run()
    else db.prepare(`INSERT OR REPLACE INTO queue_state (key, value) VALUES ('config.review_wip_limit', ?)`).run(String(limit))
  }
  if (patch.agentEnvMode !== undefined) {
    if (patch.agentEnvMode === 'minimal') db.prepare(`INSERT OR REPLACE INTO queue_state (key, value) VALUES ('config.agent_env_mode', 'minimal')`).run()
    else db.prepare(`DELETE FROM queue_state WHERE key = 'config.agent_env_mode'`).run()
  }
  if (patch.agentAuditRetentionDays !== undefined) {
    const days = parseAgentAuditRetentionDays(patch.agentAuditRetentionDays)
    if (days === DEFAULT_AGENT_AUDIT_RETENTION_DAYS) db.prepare(`DELETE FROM queue_state WHERE key = 'config.agent_audit_retention_days'`).run()
    else db.prepare(`INSERT OR REPLACE INTO queue_state (key, value) VALUES ('config.agent_audit_retention_days', ?)`).run(String(days))
  }
  if (patch.worktreeEnvPassthrough !== undefined) {
    const names = normalizeWorktreeEnvPassthrough(patch.worktreeEnvPassthrough)
    if (names.length === 0) {
      db.prepare(`DELETE FROM queue_state WHERE key = 'config.worktree_env_passthrough'`).run()
    } else {
      db.prepare(
        `INSERT OR REPLACE INTO queue_state (key, value) VALUES ('config.worktree_env_passthrough', ?)`
      ).run(JSON.stringify(names))
    }
  }
}

// ─── Explore Spec acceleration ────────────────────────────────────────────────

/**
 * Per-project last-used value for the Quick mode Contract Refine toggle in
 * the Add Spec modal. Default `false` when never set.
 */
export function getQuickContractRefineLast(db: DbInstance): boolean {
  const row = db.prepare(
    `SELECT value FROM queue_state WHERE key = 'config.add_spec_quick_contract_refine_last'`
  ).get() as { value: string } | undefined
  return row?.value === 'true'
}

export function hasQuickContractRefineLast(db: DbInstance): boolean {
  const row = db.prepare(
    `SELECT 1 FROM queue_state WHERE key = 'config.add_spec_quick_contract_refine_last'`
  ).get() as { 1: number } | undefined
  return !!row
}

export function setQuickContractRefineLast(db: DbInstance, enabled: boolean): void {
  db.prepare(
    `INSERT OR REPLACE INTO queue_state (key, value) VALUES ('config.add_spec_quick_contract_refine_last', ?)`
  ).run(enabled ? 'true' : 'false')
}

/** Retention window of the agent actions audit log (project setting). */
export function getAgentAuditRetentionDays(db: DbInstance): number {
  const row = db.prepare(`SELECT value FROM queue_state WHERE key = 'config.agent_audit_retention_days'`).get() as { value: string } | undefined
  return readAgentAuditRetentionDays(row?.value)
}

/** Bind one project's connection. No global registry or cross-project cache. */
export function createSqliteProjectSettingsRepository(db: DbInstance): ProjectSettingsRepository {
  const update = db.transaction((patch: Parameters<ProjectSettingsRepository['update']>[0]) => {
    updateProjectSettings(db, patch)
    return getProjectSettings(db)
  })
  return {
    read: () => getProjectSettings(db),
    update,
  }
}
