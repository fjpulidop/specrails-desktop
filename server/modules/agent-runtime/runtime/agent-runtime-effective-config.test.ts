import { expect, it, describe } from 'vitest'
import { bindWorkflowRoleDefaults, bindWorkflowRoleSelections, resolveEffectiveRuntimeConfig } from './agent-runtime-effective-config'
import type { RuntimeConfig } from './agent-runtime-settings'
const config: RuntimeConfig = { schemaVersion: 1, enabled: true, providers: [{ id: 'claude', kind: 'cli', cli: 'claude' }, { id: 'codex', kind: 'cli', cli: 'codex' }], agents: {
  architect: { provider: 'claude', model: 'architect', effort: 'medium' }, developer: { provider: 'codex', model: 'developer', effort: 'low', escalation: { model: 'rescue', effort: 'high' } }, reviewer: { provider: 'claude', model: 'reviewer' },
}, verification: [{ repositoryId: 'front', key: 'test', label: 'Test', command: 'npm', args: ['test'], cwd: 'app', env: { CI: 'true' }, timeoutMs: 42, policy: { reuse: 'never' } }, { repositoryId: 'back', command: 'npm', args: ['test'] }] }
it('binds a workflow decider only when requested, using the effective review engine without its OpenSpec policy', () => {
  const { config: effective } = resolveEffectiveRuntimeConfig(config, { repositoryIds: ['front'], source: 'project-role', providerOverride: { provider: 'codex', model: 'chosen' } })
  expect(bindWorkflowRoleDefaults(effective, { roles: ['developer'] })).toEqual({})
  expect(effective.roles).toBeUndefined()
  expect(bindWorkflowRoleDefaults(effective, { roles: ['loop-decider'] })).toEqual({ 'loop-decider': 'inherited-reviewer-engine' })
  expect(effective.roles?.['loop-decider']).toMatchObject({ provider: 'codex', model: 'chosen', access: 'read', artifacts: 'none' })
  expect(effective.roles?.['loop-decider']).not.toHaveProperty('openspecSkill')
  expect(config.roles).toBeUndefined()
})
it('preserves an explicit decision engine and rejects incompatible policy before execution', () => {
  const effective = structuredClone(config)
  effective.roles = { 'loop-decider': { provider: 'codex', model: 'custom', access: 'read', artifacts: 'none', prompt: 'Check every criterion.' } }
  expect(bindWorkflowRoleDefaults(effective, { roles: ['loop-decider'] })).toEqual({ 'loop-decider': 'project-role' })
  expect(effective.roles['loop-decider'].model).toBe('custom')
  effective.roles['loop-decider'].access = 'write'
  expect(() => bindWorkflowRoleDefaults(effective, { roles: ['loop-decider'] })).toThrow('requires read access')
})
it('binds a declared launch decision engine without changing project roles or caller descriptors', () => {
  const effective = structuredClone(config)
  const selections = { 'converted-decider': { provider: 'codex', model: 'chosen-decider', access: 'read' as const, artifacts: 'none' as const } }
  expect(bindWorkflowRoleSelections(effective, { roles: ['converted-decider'] }, selections)).toEqual({ 'converted-decider': 'explicit-workflow-selection' })
  expect(effective.roles?.['converted-decider']).toEqual(selections['converted-decider'])
  selections['converted-decider'].model = 'later-edit'
  expect(effective.roles?.['converted-decider'].model).toBe('chosen-decider')
  expect(effective.agents).toEqual(config.agents)
  expect(config.roles).toBeUndefined()
})

it.each(['undeclared', 'reviewer', 'constructor', 'Bad/id'])('rejects invalid role selection %s before applying other selections', id => {
  const effective = structuredClone(config), before = structuredClone(effective)
  const role = { provider: 'claude', access: 'read' as const, artifacts: 'none' as const }
  expect(() => bindWorkflowRoleSelections(effective, { roles: ['valid', ...(id === 'undeclared' ? [] : [id])] }, { valid: role, [id]: role })).toThrow('declared custom roles')
  expect(effective).toEqual(before)
})

it('preserves mixed project roles and check fields without modifying input', () => {
  const before = structuredClone(config)
  const result = resolveEffectiveRuntimeConfig(config, { repositoryIds: ['front'], source: 'project-role' })
  expect(result.config.agents).toEqual(config.agents)
  expect(result.config.verification).toEqual([config.verification[0]])
  expect(config).toEqual(before)
  expect(result.origins.developer).toBe('project-role')
})
it('applies the selected launch provider to all roles and clears incompatible settings', () => {
  const result = resolveEffectiveRuntimeConfig(config, { repositoryIds: ['front'], source: 'project-role', providerOverride: { provider: 'claude', model: 'chosen' } })
  expect(result.config.agents.developer).toEqual({ provider: 'claude', model: 'chosen', effort: undefined, escalation: undefined })
  expect(result.config.agents.architect).toEqual({ provider: 'claude', model: 'chosen', effort: undefined, escalation: undefined })
  expect(result.config.agents.reviewer).toEqual({ provider: 'claude', model: 'chosen', effort: undefined, escalation: undefined })
  expect(Object.values(result.origins)).toEqual(['explicit-launch-override', 'explicit-launch-override', 'explicit-launch-override'])
  expect(result.origins.developer).toBe('explicit-launch-override')
  expect(() => resolveEffectiveRuntimeConfig(config, { repositoryIds: [], source: 'default', providerOverride: { provider: 'missing' } })).toThrow('not configured')
})


it('uses provider-local defaults when only the launch provider is selected', () => {
  const result = resolveEffectiveRuntimeConfig(config, { repositoryIds: ['front'], source: 'project-role', providerOverride: { provider: 'codex' } })
  expect(Object.values(result.config.agents).every(agent => agent.provider === 'codex')).toBe(true)
  expect(result.config.agents.architect.model).not.toBe('architect')
  expect(result.config.agents.reviewer.model).not.toBe('reviewer')
  expect(result.config.agents.architect.effort).toBeUndefined()
  expect(result.config.agents.developer).toEqual(config.agents.developer)
})

describe('fillDefaultRoleModels', () => {
  it('gives a local role the connection default so the compatibility check does not reject "provider default"', async () => {
    const { fillDefaultRoleModels } = await import('./agent-runtime-effective-config')
    const { syncLocalAdapters } = await import('../../../providers/local-adapter-registry')
    const { unregisterAdapter } = await import('../../../providers/registry')
    syncLocalAdapters([{ id: 'localbox', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:9/v1', defaultModel: 'qwen' }])
    try {
      const config = fillDefaultRoleModels({
        providers: [{ id: 'claude', kind: 'cli', cli: 'claude' }, { id: 'localbox', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:9/v1' }],
        agents: { architect: { provider: 'localbox' }, developer: { provider: 'claude' }, reviewer: { provider: 'claude', model: 'haiku' } },
      } as never)
      expect(config.agents.architect.model).toBe('qwen')
      expect(config.agents.developer.model).toBeTruthy()
      expect(config.agents.reviewer.model).toBe('haiku')
    } finally { unregisterAdapter('localbox') }
  })
})

describe('effort mode (Core effortPreference) follows the effort it qualifies', () => {
  const plain: RuntimeConfig = { ...config, agents: { architect: { provider: 'codex', model: 'gpt' }, developer: { provider: 'codex', model: 'gpt' }, reviewer: { provider: 'codex', model: 'gpt' } }, fixer: { provider: 'codex', model: 'gpt' },
    roles: { auditor: { provider: 'codex', model: 'gpt', access: 'read', artifacts: 'none' } } }
  const resolve = (input: RuntimeConfig, providerOverride: Parameters<typeof resolveEffectiveRuntimeConfig>[1]['providerOverride']) => resolveEffectiveRuntimeConfig(input, { repositoryIds: [], source: 'default', providerOverride }).config

  it('marks every role that takes a preferred launch effort: agents, fixer and custom roles', () => {
    const effective = resolve(plain, { provider: 'codex', effort: 'high', effortMode: 'preference' })
    for (const role of [...Object.values(effective.agents), effective.fixer!, effective.roles!.auditor]) expect(role).toMatchObject({ provider: 'codex', model: 'gpt', effort: 'high', effortMode: 'preference' })
  })

  it('leaves an explicit launch effort unmarked (required), also over a role that had a preferred one', () => {
    const preferring: RuntimeConfig = { ...plain, agents: { ...plain.agents, developer: { provider: 'codex', model: 'gpt', effort: 'low', effortMode: 'preference' } } }
    const effective = resolve(preferring, { provider: 'codex', effort: 'high' })
    expect(effective.agents.developer.effort).toBe('high')
    expect(effective.agents.developer.effortMode).toBeUndefined()
    expect(JSON.stringify(effective)).not.toContain('effortMode')
  })

  it("keeps a role's own effort and mode when the override leaves it alone, and drops both when it moves the role", () => {
    const preferring: RuntimeConfig = { ...plain, agents: { ...plain.agents, developer: { provider: 'codex', model: 'gpt', effort: 'low', effortMode: 'preference' } } }
    expect(resolve(preferring, { provider: 'codex' }).agents.developer).toMatchObject({ effort: 'low', effortMode: 'preference' })
    const moved = resolve(preferring, { provider: 'codex', model: 'other' }).agents.developer
    expect(moved.effort).toBeUndefined()
    expect(moved.effortMode).toBeUndefined()
  })
})
