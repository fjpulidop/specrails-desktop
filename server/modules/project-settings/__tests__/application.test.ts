import { describe, expect, it, vi } from 'vitest'
import { createProjectSettingsService, SettingsValidationError, type ProjectSettings, type ProjectSettingsRepository } from '..'

const initial: ProjectSettings = {
  integrationBranch: '', worktreeEnvPassthrough: [], allowSubagents: false, subagentRuntime: null,
  agentEnvMode: 'inherit',
  agentAuditRetentionDays: 30,
  worktreeEnvFiles: false,
  agentMcpServers: { mode: 'app' },
  sessionRenewal: null,
  executionSlots: [],
}
function setup() {
  const repository: ProjectSettingsRepository = {
    read: vi.fn(() => initial),
    update: vi.fn(patch => ({ ...initial, ...patch })),
  }
  return { repository, service: createProjectSettingsService(repository) }
}

describe('project settings use cases (no database or HTTP)', () => {
  it('reads through its project-bound port', () => {
    const { service, repository } = setup()
    expect(service.getSettings()).toEqual(initial)
    expect(repository.read).toHaveBeenCalledOnce()
  })

  it('normalizes names and excludes unknown and removed fields from writes', () => {
    const { service, repository } = setup()
    service.updateSettings({ worktreeEnvPassthrough: [' TOKEN ', 'TOKEN', ''], integrationBranch: 'main',
      prePrompt: 'hello', orchestratorModel: 'opus', pipelineTelemetryEnabled: false, other: 'ignored' })
    expect(repository.update).toHaveBeenCalledExactlyOnceWith({ worktreeEnvPassthrough: ['TOKEN'], integrationBranch: 'main' })
  })

  it.each([
    [{ worktreeEnvPassthrough: 'TOKEN' }, 'must be an array'],
    [{ worktreeEnvPassthrough: [7] }, 'entries must be strings'],
    [{ worktreeEnvPassthrough: ['TOKEN=secret'] }, 'invalid environment variable name'],
    [{ worktreeEnvPassthrough: ['A'.repeat(129)] }, 'too long'],
    [{ worktreeEnvPassthrough: Array.from({ length: 65 }, (_, i) => `VAR_${i}`) }, 'at most 64'],
    [{ integrationBranch: 7 }, 'integrationBranch must be a string'],
    [{ integrationBranch: '--upload-pack=x' }, 'not a valid branch name'],
    [{ allowSubagents: 'yes' }, 'allowSubagents must be a boolean'],
    [{ agentAuditRetentionDays: 0 }, 'agentAuditRetentionDays must be an integer'],
    [{ agentEnvMode: 'strict' }, 'agentEnvMode'],
  ])('validates the whole patch before any write: %j', (invalid, message) => {
    const { service, repository } = setup()
    const action = () => service.updateSettings({ worktreeEnvFiles: true, ...invalid })
    expect(action).toThrow(SettingsValidationError)
    expect(action).toThrow(message)
    expect(repository.update).not.toHaveBeenCalled()
  })

  it('preserves empty patches and empty branch clearing', () => {
    const { service, repository } = setup()
    service.updateSettings(undefined)
    expect(repository.update).toHaveBeenLastCalledWith({})
    service.updateSettings({ integrationBranch: ' ', allowSubagents: false })
    expect(repository.update).toHaveBeenLastCalledWith({ integrationBranch: ' ', allowSubagents: false })
  })

  it('returns persisted normalization rather than echoing raw input', () => {
    const repository: ProjectSettingsRepository = { read: () => initial, update: () => ({ ...initial, integrationBranch: 'main' }) }
    expect(createProjectSettingsService(repository).updateSettings({ integrationBranch: ' main ' }).integrationBranch).toBe('main')
  })

  it('does not misclassify persistence errors as input errors', () => {
    const failure = new Error('disk full')
    const repository: ProjectSettingsRepository = { read: () => initial, update: () => { throw failure } }
    expect(() => createProjectSettingsService(repository).updateSettings({})).toThrow(failure)
  })
})

describe('allowSubagents', () => {
  it('accepts booleans only and passes them through', () => {
    const { service, repository } = setup()
    service.updateSettings({ allowSubagents: true })
    expect(repository.update).toHaveBeenCalledExactlyOnceWith({ allowSubagents: true })
    expect(() => service.updateSettings({ allowSubagents: 'yes' })).toThrow(SettingsValidationError)
    expect(() => service.updateSettings({ allowSubagents: 1 })).toThrow('allowSubagents must be a boolean')
  })
})

describe('subagentRuntime', () => {
  it('validates the provider, model and effort, and accepts null to clear', () => {
    const { service, repository } = setup()
    service.updateSettings({ subagentRuntime: { provider: 'claude', model: ' sonnet ', effort: null } })
    expect(repository.update).toHaveBeenLastCalledWith({ subagentRuntime: { provider: 'claude', model: 'sonnet', effort: null } })
    service.updateSettings({ subagentRuntime: null })
    expect(repository.update).toHaveBeenLastCalledWith({ subagentRuntime: null })
    for (const bad of [{ provider: 'Claude!', model: 'x' }, { provider: 'claude', model: '' }, { provider: 'claude', model: 'x', effort: 5 }, 'claude']) {
      expect(() => service.updateSettings({ subagentRuntime: bad })).toThrow(SettingsValidationError)
    }
  })
})

describe('agentEnvMode', () => {
  it('accepts inherit and minimal and rejects anything else before writing', () => {
    const { service, repository } = setup()
    service.updateSettings({ agentEnvMode: 'minimal' })
    expect(repository.update).toHaveBeenLastCalledWith({ agentEnvMode: 'minimal' })
    service.updateSettings({ agentEnvMode: 'inherit' })
    expect(repository.update).toHaveBeenLastCalledWith({ agentEnvMode: 'inherit' })
    vi.mocked(repository.update).mockClear()
    for (const bad of ['strict', '', null, true, 1]) {
      expect(() => service.updateSettings({ agentEnvMode: bad })).toThrow(SettingsValidationError)
    }
    expect(repository.update).not.toHaveBeenCalled()
  })
})

describe('agentAuditRetentionDays', () => {
  it('accepts whole days within 1-3650 and rejects anything else before writing', () => {
    const { service, repository } = setup()
    service.updateSettings({ agentAuditRetentionDays: 90 })
    expect(repository.update).toHaveBeenCalledExactlyOnceWith({ agentAuditRetentionDays: 90 })
    for (const value of [0, -1, 3651, 1.5, '30', null]) {
      expect(() => service.updateSettings({ agentAuditRetentionDays: value })).toThrow(SettingsValidationError)
    }
    expect(repository.update).toHaveBeenCalledOnce()
  })
})

describe('worktreeEnvFiles', () => {
  it('accepts strict booleans and rejects anything else', () => {
    const { service, repository } = setup()
    service.updateSettings({ worktreeEnvFiles: true })
    expect(repository.update).toHaveBeenLastCalledWith({ worktreeEnvFiles: true })
    expect(() => service.updateSettings({ worktreeEnvFiles: 'on' })).toThrow('worktreeEnvFiles must be a boolean')
  })
})
