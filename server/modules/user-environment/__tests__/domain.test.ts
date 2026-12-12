import { describe, expect, it } from 'vitest'
import {
  NAME_LIMIT,
  carriedClaudeSettings,
  claudeConflicts,
  claudeLocalScopeServers,
  claudeSettingsSummary,
  codexConfigSummary,
  codexConflicts,
  hookSummary,
  memoryImports,
  mergeCarriedSettings,
  namedCount,
  parseCarriedSettings,
  parseUserEnvironmentSetting,
  stripCarriedSettings,
  validateUserEnvironmentPatch,
  UserEnvironmentSettingError,
} from '../domain'

const POLICY_GROUP = { matcher: '*', hooks: [{ type: 'command', command: "'node' 'specrails-policy-hook-9.cjs'", timeout: 10 }] }
const USER_SETTINGS = {
  model: 'opus',
  effortLevel: 'high',
  outputStyle: 'Explanatory',
  permissions: { defaultMode: 'acceptEdits', allow: ['Bash(npm test)'], deny: ['Read(.env)'] },
  env: { ANTHROPIC_BASE_URL: 'https://gateway.example', ANTHROPIC_AUTH_TOKEN: 'sk-secret-value' },
  enabledPlugins: { 'helper@market': true, 'off@market': false },
  hooks: {
    PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: '~/.claude/hooks/rewrite.sh' }] }],
    SessionStart: [{ hooks: [{ type: 'command', command: 'echo hi' }, { type: 'command', command: 'echo again' }] }],
    Stop: [],
  },
}

describe('user-environment domain', () => {
  it('counts hooks per event (empty events are not listed)', () => {
    expect(hookSummary(USER_SETTINGS)).toEqual({ count: 3, events: ['PreToolUse', 'SessionStart'] })
    expect(hookSummary(null)).toEqual({ count: 0, events: [] })
  })

  it('summarises Claude settings without values: env and permission rules are counted, never read', () => {
    const summary = claudeSettingsSummary(USER_SETTINGS)
    expect(summary).toEqual({
      hooks: { count: 3, events: ['PreToolUse', 'SessionStart'] },
      enabledPlugins: ['helper@market'],
      defaults: { model: 'opus', effort: 'high', permissionMode: 'acceptEdits', outputStyle: 'Explanatory' },
      permissionRules: 2,
      envCount: 2,
      disableAllHooks: false,
    })
    expect(JSON.stringify(summary)).not.toContain('sk-secret-value')
    expect(JSON.stringify(summary)).not.toContain('gateway.example')
  })

  it('names what Specrails sets on purpose (Claude)', () => {
    const conflicts = claudeConflicts({ settings: claudeSettingsSummary(USER_SETTINGS), userServers: ['docs', 'specrails'], offInSpecrails: ['tracker'], localScopeServers: ['db'], carry: false })
    expect(conflicts.map((conflict) => conflict.code)).toEqual(['carry_off', 'model', 'effort', 'permission_mode', 'permission_rules', 'output_style', 'env_not_carried', 'specrails_mcp_duplicate', 'mcp_off_in_specrails', 'local_mcp_not_loaded'])
    expect(conflicts.find((conflict) => conflict.code === 'env_not_carried')?.yours).toBe('2')
    // The bypass mode Specrails runs with is not a conflict.
    expect(claudeConflicts({ settings: claudeSettingsSummary({ permissions: { defaultMode: 'bypassPermissions' } }), userServers: [], offInSpecrails: [], localScopeServers: [], carry: true })).toEqual([])
  })

  it('reads local-scope servers of a project from ~/.claude.json', () => {
    const claudeJson = { mcpServers: { user: {} }, projects: { '/repo': { mcpServers: { db: { command: 'x' } } }, '/other': { mcpServers: { no: {} } } } }
    expect(claudeLocalScopeServers(claudeJson, ['/repo'])).toEqual(['db'])
  })

  it('summarises a Codex config.toml: servers, plugins, defaults (values of env and headers never read)', () => {
    const toml = [
      'model = "gpt-6"',
      'model_reasoning_effort = "high"  # mine',
      "approval_policy = 'on-request'",
      'sandbox_mode = "workspace-write"',
      '[mcp_servers.docs]',
      'command = "npx"',
      '[mcp_servers.docs.env]',
      'TOKEN = "secret-token"',
      '[mcp_servers."web search"]',
      'url = "https://example.test/mcp"',
      'enabled = false',
      '[plugins."helper@market"]',
      'enabled = true',
      '[plugins."quiet@market"]',
      'enabled = false',
      '[[profiles]]',
      'model = "ignored"',
    ].join('\n')
    const summary = codexConfigSummary(toml)
    expect(summary).toEqual({
      mcpServers: ['docs'],
      disabledMcpServers: ['web search'],
      plugins: ['helper@market'],
      defaults: { model: 'gpt-6', effort: 'high', approvalPolicy: 'on-request', sandboxMode: 'workspace-write' },
    })
    expect(JSON.stringify(summary)).not.toContain('secret-token')
    expect(codexConflicts({ config: summary, offInSpecrails: [] }).map((conflict) => conflict.code)).toEqual(['model', 'effort', 'approval_policy', 'sandbox_mode'])
  })

  it('lists names up to the limit, sorted and deduplicated, with the full count', () => {
    const names = Array.from({ length: NAME_LIMIT + 5 }, (_, index) => `n${String(index).padStart(3, '0')}`)
    const counted = namedCount([...names, 'n000', '', '  '])
    expect(counted.count).toBe(NAME_LIMIT + 5)
    expect(counted.names).toHaveLength(NAME_LIMIT)
    expect(counted.names[0]).toBe('n000')
  })

  it('finds memory imports outside code', () => {
    const text = ['See @RTK.md and @~/notes/style.md.', '`@not-this.md`', '```', '@nor-this.md', '```', 'email me@example.com', '@/abs/path.md', '@./rel/x.md'].join('\n')
    expect(memoryImports(text)).toEqual(['RTK.md', '~/notes/style.md', '/abs/path.md', './rel/x.md'])
  })

  describe('carried local settings', () => {
    const carried = carriedClaudeSettings(USER_SETTINGS)!

    it('carries hooks and enabled plugins only (never env or permissions)', () => {
      expect(Object.keys(carried).sort()).toEqual(['enabledPlugins', 'hooks'])
      expect(carried.enabledPlugins).toEqual({ 'helper@market': true })
      expect(carried.hooks?.Stop).toBeUndefined()
      expect(JSON.stringify(carried)).not.toContain('sk-secret-value')
      expect(carriedClaudeSettings({ ...USER_SETTINGS, disableAllHooks: true })?.hooks).toBeUndefined()
      expect(carriedClaudeSettings({ model: 'x' })).toBeNull()
    })

    it('chains the person\'s hooks beside the policy hook and strips exactly them again', () => {
      const local = { hooks: { PreToolUse: [POLICY_GROUP] }, deniedMcpServers: [{ serverName: 'x' }] }
      const merged = mergeCarriedSettings(local, carried)
      expect((merged.hooks as Record<string, unknown[]>).PreToolUse).toEqual([POLICY_GROUP, USER_SETTINGS.hooks.PreToolUse[0]])
      expect((merged.hooks as Record<string, unknown[]>).SessionStart).toEqual(USER_SETTINGS.hooks.SessionStart)
      expect(merged.enabledPlugins).toEqual({ 'helper@market': true })
      expect(merged.deniedMcpServers).toEqual(local.deniedMcpServers)
      // Idempotent: merging twice adds nothing.
      expect(mergeCarriedSettings(merged, carried)).toEqual(merged)
      expect(stripCarriedSettings(merged, carried)).toEqual(local)
    })

    it('keeps a project\'s own explicit plugin choice and its identical hook once', () => {
      const local = { enabledPlugins: { 'helper@market': false }, hooks: { PreToolUse: [USER_SETTINGS.hooks.PreToolUse[0]] } }
      const merged = mergeCarriedSettings(local, carried)
      expect(merged.enabledPlugins).toEqual({ 'helper@market': false })
      expect((merged.hooks as Record<string, unknown[]>).PreToolUse).toHaveLength(1)
    })

    it('round-trips through its stored form', () => {
      expect(parseCarriedSettings(JSON.parse(JSON.stringify(carried)))).toEqual(carried)
      expect(parseCarriedSettings('junk')).toBeNull()
    })
  })

  it('parses the app setting tolerantly and patches strictly', () => {
    expect(parseUserEnvironmentSetting(null)).toEqual({ carry: true })
    expect(parseUserEnvironmentSetting('{"carry":false}')).toEqual({ carry: false })
    expect(parseUserEnvironmentSetting('not json')).toEqual({ carry: true })
    expect(validateUserEnvironmentPatch({ carry: false })).toEqual({ carry: false })
    expect(() => validateUserEnvironmentPatch({ carry: 'no' })).toThrow(UserEnvironmentSettingError)
    expect(() => validateUserEnvironmentPatch({ carry: true, other: 1 })).toThrow(/only carry/)
  })
})
