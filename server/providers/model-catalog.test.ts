import { describe, expect, it } from 'vitest'
import { buildProviderModelCatalog } from './model-catalog'

describe('buildProviderModelCatalog', () => {
  it('describes every registered provider with its models, default and efforts', () => {
    const catalog = buildProviderModelCatalog()
    const byId = Object.fromEntries(catalog.map((c) => [c.id, c]))
    expect(byId.claude.supportsEffort).toBe(true)
    expect(byId.claude.models.some((m) => m.value === byId.claude.defaultModel)).toBe(true)
    expect(byId.claude.effortsByModel[byId.claude.defaultModel]).toContain('high')
    expect(byId.codex.supportsEffort).toBe(true)
    expect(byId.gemini.supportsEffort).toBe(false)
    expect(byId.kimi.customModelAliases).toBe(true)
    expect(byId.claude.customModelAliases).toBe(false)
    // kimi effort tiers are model-scoped: K3 has them, others do not.
    expect(byId.kimi.effortsByModel['k3']).toEqual(['low', 'high', 'max'])
    expect(byId.kimi.effortsByModel['kimi-for-coding']).toEqual([])
    // The per-agent fields of the old role pipeline are gone.
    expect(byId.claude).not.toHaveProperty('perAgentModels')
    expect(byId.claude).not.toHaveProperty('baselineAgents')
  })
})
