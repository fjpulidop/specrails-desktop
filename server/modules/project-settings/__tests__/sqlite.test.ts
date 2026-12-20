import { afterEach, describe, expect, it } from 'vitest'
import { initDb, type DbInstance } from '../../../db'
import { createProjectSettingsService } from '..'
import { createSqliteProjectSettingsRepository } from '../adapters/sqlite'

const databases: DbInstance[] = []
function setup() {
  const db = initDb(':memory:')
  databases.push(db)
  return { db, service: createProjectSettingsService(createSqliteProjectSettingsRepository(db)) }
}
afterEach(() => { for (const db of databases.splice(0)) db.close() })

describe('SQLite settings repository contract', () => {
  it('returns normalized persisted values and keeps projects isolated', () => {
    const first = setup(), second = setup()
    const updated = first.service.updateSettings({ integrationBranch: ' develop ', agentAuditRetentionDays: 7 })
    expect(updated.integrationBranch).toBe('develop')
    expect(updated.agentAuditRetentionDays).toBe(7)
    expect(first.service.getSettings()).toEqual(updated)
    expect(second.service.getSettings().integrationBranch).toBe('')
    expect(second.service.getSettings().agentAuditRetentionDays).toBe(30)
  })

  it('rolls back the entire patch if a later write fails', () => {
    const { db, service } = setup()
    const before = service.getSettings()
    // integrationBranch and allowSubagents are written before the retention row.
    db.exec(`CREATE TRIGGER reject_retention BEFORE INSERT ON queue_state
      WHEN NEW.key = 'config.agent_audit_retention_days'
      BEGIN SELECT RAISE(ABORT, 'simulated storage failure'); END`)
    expect(() => service.updateSettings({ integrationBranch: 'develop', allowSubagents: false, agentAuditRetentionDays: 7 }))
      .toThrow('simulated storage failure')
    expect(service.getSettings()).toEqual(before)
  })
})

describe('allowSubagents persistence', () => {
  it('defaults to on, persists per project and records an explicit opt-out', () => {
    const first = setup(), second = setup()
    expect(first.service.getSettings().allowSubagents).toBe(true)
    expect(first.service.updateSettings({ allowSubagents: false }).allowSubagents).toBe(false)
    expect(second.service.getSettings().allowSubagents).toBe(true)
    expect(first.db.prepare("SELECT value FROM queue_state WHERE key = 'config.allow_subagents'").get()).toEqual({ value: 'false' })
    expect(first.service.updateSettings({ allowSubagents: true }).allowSubagents).toBe(true)
  })
})

describe('subagentRuntime persistence', () => {
  it('stores the choice, clears it with null and reads a corrupt value as unset', () => {
    const { db, service } = setup()
    expect(service.getSettings().subagentRuntime).toBeNull()
    expect(service.updateSettings({ subagentRuntime: { provider: 'codex', model: 'gpt-5.6-terra', effort: 'low' } }).subagentRuntime).toEqual({ provider: 'codex', model: 'gpt-5.6-terra', effort: 'low' })
    service.updateSettings({ subagentRuntime: null })
    expect(db.prepare("SELECT 1 FROM queue_state WHERE key = 'config.subagent_runtime'").get()).toBeUndefined()
    db.prepare("INSERT INTO queue_state (key, value) VALUES ('config.subagent_runtime', '{bad')").run()
    expect(service.getSettings().subagentRuntime).toBeNull()
  })
})

describe('agentEnvMode persistence', () => {
  it('defaults to inherit, stores only the minimal opt-in and reads unknown values as inherit', () => {
    const { db, service } = setup()
    expect(service.getSettings().agentEnvMode).toBe('inherit')
    expect(service.updateSettings({ agentEnvMode: 'minimal' }).agentEnvMode).toBe('minimal')
    service.updateSettings({ agentEnvMode: 'inherit' })
    expect(db.prepare("SELECT 1 FROM queue_state WHERE key = 'config.agent_env_mode'").get()).toBeUndefined()
    db.prepare("INSERT INTO queue_state (key, value) VALUES ('config.agent_env_mode', 'bogus')").run()
    expect(service.getSettings().agentEnvMode).toBe('inherit')
  })
})

describe('agentAuditRetentionDays persistence', () => {
  it('defaults to 30 days, persists per project and clears its row at the default', () => {
    const first = setup(), second = setup()
    expect(first.service.getSettings().agentAuditRetentionDays).toBe(30)
    expect(first.service.updateSettings({ agentAuditRetentionDays: 7 }).agentAuditRetentionDays).toBe(7)
    expect(first.db.prepare("SELECT value FROM queue_state WHERE key = 'config.agent_audit_retention_days'").get()).toEqual({ value: '7' })
    expect(second.service.getSettings().agentAuditRetentionDays).toBe(30)
    first.service.updateSettings({ agentAuditRetentionDays: 30 })
    expect(first.db.prepare("SELECT 1 FROM queue_state WHERE key = 'config.agent_audit_retention_days'").get()).toBeUndefined()
  })

  it('reads a corrupt stored value as the default', () => {
    const { db, service } = setup()
    db.prepare("INSERT INTO queue_state (key, value) VALUES ('config.agent_audit_retention_days', 'forever')").run()
    expect(service.getSettings().agentAuditRetentionDays).toBe(30)
  })
})

describe('environment files in runs (worktreeEnvFiles)', () => {
  it('is off by default, stored only while on and kept per project', () => {
    const a = setup(), b = setup()
    expect(a.service.getSettings().worktreeEnvFiles).toBe(false)
    expect(a.service.updateSettings({ worktreeEnvFiles: true }).worktreeEnvFiles).toBe(true)
    expect(a.db.prepare("SELECT value FROM queue_state WHERE key = 'config.worktree_env_files'").get()).toEqual({ value: 'true' })
    expect(b.service.getSettings().worktreeEnvFiles).toBe(false)
    a.service.updateSettings({ worktreeEnvFiles: false })
    expect(a.db.prepare("SELECT value FROM queue_state WHERE key = 'config.worktree_env_files'").get()).toBeUndefined()
  })
})

describe('MCP servers persistence (agent intelligence)', () => {
  it('agentMcpServers: the app list by default (no row), an explicit allow-list otherwise', () => {
    const { db, service } = setup()
    expect(service.getSettings().agentMcpServers).toEqual({ mode: 'app' })
    expect(service.updateSettings({ agentMcpServers: { mode: 'only', names: [' web-tools ', 'db', 'db'] } } as never).agentMcpServers).toEqual({ mode: 'only', names: ['db', 'web-tools'] })
    expect(service.updateSettings({ agentMcpServers: { mode: 'only', names: [] } } as never).agentMcpServers).toEqual({ mode: 'only', names: [] })
    service.updateSettings({ agentMcpServers: { mode: 'app' } } as never)
    expect(db.prepare("SELECT 1 FROM queue_state WHERE key = 'config.agent_mcp_servers'").get()).toBeUndefined()
    for (const bad of [{ mode: 'only' }, { mode: 'only', names: [''] }, { mode: 'all' }, 'only', []]) {
      expect(() => service.updateSettings({ agentMcpServers: bad } as never)).toThrow(/agentMcpServers/)
    }
  })
})

describe('session renewal override persistence (automatic session renewal)', () => {
  it('no row by default, stores only what it changes, clears with null, rejects bad shapes', () => {
    const { db, service } = setup()
    expect(service.getSettings().sessionRenewal).toBeNull()
    expect(service.updateSettings({ sessionRenewal: { atTokens: 300_000 } } as never).sessionRenewal).toEqual({ atTokens: 300_000 })
    expect(service.updateSettings({ sessionRenewal: { mode: 'off' } } as never).sessionRenewal).toEqual({ mode: 'off' })
    service.updateSettings({ sessionRenewal: null } as never)
    expect(db.prepare("SELECT 1 FROM queue_state WHERE key = 'config.session_renewal'").get()).toBeUndefined()
    for (const bad of [{ mode: 'always' }, { atPercent: 99 }, { other: 1 }, 'off']) {
      expect(() => service.updateSettings({ sessionRenewal: bad } as never)).toThrow(/sessionRenewal/)
    }
    db.prepare("INSERT INTO queue_state (key, value) VALUES ('config.session_renewal', '{\"atPercent\":2}')").run()
    expect(service.getSettings().sessionRenewal).toBeNull()
  })
})
