import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./types', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./types')>()
  return { ...actual, apiCall: vi.fn(async () => ({ ok: true })) }
})

import { appTools } from './app-settings'
import { apiCall } from './types'
import type { McpToolContext } from './types'

describe('specrails_settings runtime_providers.* actions', () => {
  const tool = appTools()[0]
  const ctx = {} as McpToolContext
  beforeEach(() => vi.mocked(apiCall).mockClear())

  it('declares tiers: list/test read, save write', () => {
    const tier = tool.tier as (args: Record<string, unknown>) => string
    expect(tier({ action: 'runtime_providers.list' })).toBe('read')
    expect(tier({ action: 'runtime_providers.test' })).toBe('read')
    expect(tier({ action: 'runtime_providers.save' })).toBe('write')
    expect(tier({ action: 'set' })).toBe('write')
  })

  it('list → GET /runtime-providers', async () => {
    await tool.handler(ctx, { action: 'runtime_providers.list' })
    expect(apiCall).toHaveBeenCalledWith(ctx, 'GET', '/runtime-providers')
  })

  it('test → POST /runtime-providers/test with the draft (apiKeyEnv optional)', async () => {
    await tool.handler(ctx, { action: 'runtime_providers.test', baseUrl: 'http://h/v1', apiKeyEnv: 'K' })
    expect(apiCall).toHaveBeenCalledWith(ctx, 'POST', '/runtime-providers/test', { baseUrl: 'http://h/v1', apiKeyEnv: 'K' })
    await tool.handler(ctx, { action: 'runtime_providers.test', baseUrl: 'http://h/v1', apiKeyEnv: '' })
    expect(apiCall).toHaveBeenLastCalledWith(ctx, 'POST', '/runtime-providers/test', { baseUrl: 'http://h/v1' })
    await expect(tool.handler(ctx, { action: 'runtime_providers.test' })).rejects.toThrow('requires baseUrl')
  })

  it('save → PUT /runtime-providers with the full list', async () => {
    const providers = [{ id: 'claude', kind: 'cli', cli: 'claude' }, { id: 'local', kind: 'openai-compatible', baseUrl: 'http://h/v1' }]
    await tool.handler(ctx, { action: 'runtime_providers.save', providers })
    expect(apiCall).toHaveBeenCalledWith(ctx, 'PUT', '/runtime-providers', { providers })
    await expect(tool.handler(ctx, { action: 'runtime_providers.save', providers: [] })).rejects.toThrow('non-empty providers list')
  })
})

describe('specrails_settings get — sub-agents (read-only)', () => {
  it('reports the app-wide setting and, with projectId, the project setting', async () => {
    const { initDesktopDb, setDesktopSetting } = await import('../../desktop-db')
    const desktopDb = initDesktopDb(':memory:')
    setDesktopSetting(desktopDb, 'agent_allow_subagents', 'true')
    setDesktopSetting(desktopDb, 'agent_subagent_runtime', JSON.stringify({ provider: 'claude', model: 'sonnet', effort: null }))
    const tool = appTools()[0]
    const ctx = { desktopDb } as unknown as McpToolContext
    vi.mocked(apiCall).mockResolvedValueOnce({ allowSubagents: false, subagentRuntime: { provider: 'codex', model: 'gpt-5.6-luna', effort: 'low' } })
    const result = await tool.handler(ctx, { action: 'get', projectId: 'p 1' }) as Record<string, unknown>
    expect(result).toMatchObject({
      allowSubagentsWithoutProject: true, projectAllowSubagents: false,
      subagentRuntimeWithoutProject: { provider: 'claude', model: 'sonnet', effort: null },
      projectSubagentRuntime: { provider: 'codex', model: 'gpt-5.6-luna', effort: 'low' },
    })
    expect(apiCall).toHaveBeenCalledWith(ctx, 'GET', '/projects/p%201/settings')
    expect(await tool.handler(ctx, { action: 'get' })).not.toHaveProperty('projectAllowSubagents')
    // Not writable: `set` has no such field.
    await expect(tool.handler(ctx, { action: 'set', allowSubagents: true })).rejects.toThrow('set requires at least one field')
    await expect(tool.handler(ctx, { action: 'set', subagentRuntime: null })).rejects.toThrow('set requires at least one field')
  })
})


describe('specrails_settings — per-project agent instructions', () => {
  const tool = appTools()[0]
  const view = { instructions: 'Tests first.', updatedAt: '2026-12-04T00:00:00.000Z', file: '/h/.specrails/projects/p/agent-instructions.md', max: 8000, global: 'Global', effective: 'project' }

  it('[spec:project-agent-instructions/mcp-parity] get with projectId reports them next to the inherited app-wide text', async () => {
    const { initDesktopDb } = await import('../../desktop-db')
    const ctx = { desktopDb: initDesktopDb(':memory:') } as unknown as McpToolContext
    vi.mocked(apiCall).mockClear()
    vi.mocked(apiCall).mockResolvedValueOnce({ allowSubagents: true }).mockResolvedValueOnce(view)
    const result = await tool.handler(ctx, { action: 'get', projectId: 'p1' }) as Record<string, unknown>
    expect(apiCall).toHaveBeenCalledWith(ctx, 'GET', '/projects/p1/agent-instructions')
    expect(result.projectAgentInstructions).toEqual({ instructions: 'Tests first.', effective: 'project', inheritedAppInstructions: 'Global', file: view.file, updatedAt: view.updatedAt, max: 8000 })
  })

  it('[spec:project-agent-instructions/mcp-parity] set writes them through the project route, and needs projectId', async () => {
    const ctx = {} as McpToolContext
    vi.mocked(apiCall).mockClear()
    vi.mocked(apiCall).mockResolvedValueOnce({ ...view, instructions: '', effective: 'app', updatedAt: null })
    const result = await tool.handler(ctx, { action: 'set', projectId: 'p1', projectAgentInstructions: '' }) as Record<string, unknown>
    expect(apiCall).toHaveBeenCalledWith(ctx, 'PUT', '/projects/p1/agent-instructions', { instructions: '' })
    expect(result).toMatchObject({ ok: true, changed: ['projectAgentInstructions'], projectAgentInstructions: { instructions: '', effective: 'app' } })
    await expect(tool.handler(ctx, { action: 'set', projectAgentInstructions: 'x' })).rejects.toThrow('requires projectId')
  })
  it('[spec:project-agent-instructions/mcp-parity] leaves app settings untouched when a mixed project write fails', async () => {
    const { getDesktopSetting, initDesktopDb, setDesktopSetting } = await import('../../desktop-db')
    const desktopDb = initDesktopDb(':memory:')
    const ctx = { desktopDb } as McpToolContext
    try {
      setDesktopSetting(desktopDb, 'ui_theme', 'specrails')
      setDesktopSetting(desktopDb, 'desktop_daily_budget_usd', '10')
      const args = { action: 'set', theme: 'dracula', dailyBudgetUsd: 99, projectAgentInstructions: 'new instructions' }
      await expect(tool.handler(ctx, args)).rejects.toThrow('requires projectId')
      expect(getDesktopSetting(desktopDb, 'ui_theme')).toBe('specrails')
      expect(getDesktopSetting(desktopDb, 'desktop_daily_budget_usd')).toBe('10')

      vi.mocked(apiCall).mockRejectedValueOnce(new Error('invalid_agent_instructions'))
      await expect(tool.handler(ctx, { ...args, projectId: 'p1' })).rejects.toThrow('invalid_agent_instructions')
      expect(getDesktopSetting(desktopDb, 'ui_theme')).toBe('specrails')
      expect(getDesktopSetting(desktopDb, 'desktop_daily_budget_usd')).toBe('10')
    } finally {
      desktopDb.close()
    }
  })

})
