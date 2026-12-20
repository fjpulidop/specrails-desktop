import type { DbInstance } from '../../../db/types'
import { DEFAULT_AGENT_MCP_SERVERS, parseAgentMcpServersSetting, type AgentMcpServersSetting, DEFAULT_AGENT_AUDIT_RETENTION_DAYS, normalizeWorktreeEnvPassthrough, parseAgentAuditRetentionDays, parseSubagentRuntimeSetting, type ProjectSettings, type SubagentRuntimeSetting } from '../domain'
import type { ProjectSettingsRepository } from '../ports'
import { readExecutionSlotsSetting } from '../../../shared/execution-slots'
import { readSessionRenewalSetting } from '../../../shared/session-renewal-settings'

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

function readSubagentRuntime(raw: string | undefined): SubagentRuntimeSetting | null {
  if (!raw) return null
  try { return parseSubagentRuntimeSetting(JSON.parse(raw)) } catch { return null }
}

function readAgentMcpServers(raw: string | undefined): AgentMcpServersSetting {
  if (!raw) return DEFAULT_AGENT_MCP_SERVERS
  try { return parseAgentMcpServersSetting(JSON.parse(raw)) } catch { return DEFAULT_AGENT_MCP_SERVERS }
}

export function getProjectSettings(db: DbInstance): ProjectSettings {
  // Read the settings as one snapshot instead of preparing separate queries. Rows an earlier
  // version wrote for settings that are gone stay in the table, unread.
  const rows = db.prepare(`
    SELECT key, value FROM queue_state WHERE key IN (
      'config.integration_branch', 'config.worktree_env_passthrough',
      'config.allow_subagents', 'config.subagent_runtime',
      'config.agent_env_mode',
      'config.agent_audit_retention_days',
      'config.worktree_env_files',
      'config.agent_mcp_servers', 'config.session_renewal',
      'config.execution_slots'
    )
  `).all() as Array<{ key: string; value: string }>
  const settings = new Map(rows.map(row => [row.key, row]))
  const integrationBranchRow = settings.get('config.integration_branch')
  const worktreeEnvPassthroughRow = settings.get('config.worktree_env_passthrough')
  return {
    integrationBranch: integrationBranchRow?.value ?? '',
    worktreeEnvPassthrough: parseWorktreeEnvPassthrough(worktreeEnvPassthroughRow?.value),
    // Sub-agents default on: only an explicit opt-out disables them.
    allowSubagents: settings.get('config.allow_subagents')?.value !== 'false',
    subagentRuntime: readSubagentRuntime(settings.get('config.subagent_runtime')?.value),
    // Anything other than the explicit opt-in reads as the default.
    agentEnvMode: settings.get('config.agent_env_mode')?.value === 'minimal' ? 'minimal' : 'inherit',
    agentAuditRetentionDays: readAgentAuditRetentionDays(settings.get('config.agent_audit_retention_days')?.value),
    worktreeEnvFiles: settings.get('config.worktree_env_files')?.value === 'true',
    agentMcpServers: readAgentMcpServers(settings.get('config.agent_mcp_servers')?.value),
    sessionRenewal: readSessionRenewalSetting(settings.get('config.session_renewal')?.value),
    // A stored list that no longer parses reads as "no classes" (never blocks work).
    executionSlots: readExecutionSlotsSetting(settings.get('config.execution_slots')?.value),
  }
}

export function updateProjectSettings(db: DbInstance, patch: Partial<ProjectSettings>): void {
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
  // Opt-in: the row exists only while the setting is on.
  if (patch.worktreeEnvFiles !== undefined) {
    if (patch.worktreeEnvFiles) db.prepare(`INSERT OR REPLACE INTO queue_state (key, value) VALUES ('config.worktree_env_files', 'true')`).run()
    else db.prepare(`DELETE FROM queue_state WHERE key = 'config.worktree_env_files'`).run()
  }
  // Defaults to "the app decides": no row.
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
