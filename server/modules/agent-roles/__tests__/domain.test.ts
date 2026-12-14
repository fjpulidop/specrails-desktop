import { describe, expect, it } from 'vitest'
import { claudeAdapter } from '../../../providers/claude-adapter'
import { codexAdapter } from '../../../providers/codex-adapter'
import { AGENT_ROLES, decisionsDocument, handoffTemplate, renderRoleFiles, resolveAgentRoles, type SessionRoleSupport } from '../domain'
import { parseAgentRolesSetting, parseMissionRoleRouting, RoleSettingsValidationError } from '../../../shared/agent-role-settings'

const claude = claudeAdapter.sessionRoles as SessionRoleSupport
const codex = codexAdapter.sessionRoles as SessionRoleSupport
const claudeCatalog = claudeAdapter.modelCatalog().map((entry) => entry.value)
const codexCatalog = codexAdapter.modelCatalog().map((entry) => entry.value)

const opusXhigh = { provider: 'claude', model: 'opus', effort: 'xhigh' }
const byId = (roles: ReturnType<typeof resolveAgentRoles>) => Object.fromEntries(roles.roles.map((role) => [role.id, role]))

describe('resolveAgentRoles', () => {
  it('inherit routing (the default) keeps every helper on the mission model: nothing changes', () => {
    const resolved = resolveAgentRoles({ mission: opusXhigh, support: claude, catalog: claudeCatalog, routing: 'inherit', project: null, override: null })
    expect(resolved.differs).toBe(false)
    // The opt-in scribe is resolved like the others and stays off.
    for (const role of resolved.roles) expect(role).toMatchObject({ enabled: role.id !== 'scribe', model: 'opus', effort: 'xhigh', inherits: true, source: 'app' })
  })

  it('tiered routing: builder inherits, verifier and runner use cheaper tiers of the SAME provider', () => {
    const roles = byId(resolveAgentRoles({ mission: opusXhigh, support: claude, catalog: claudeCatalog, routing: 'tiered', project: null, override: null }))
    expect(roles.builder).toMatchObject({ model: 'opus', effort: 'xhigh', inherits: true })
    expect(roles.verifier).toMatchObject({ model: 'sonnet', effort: 'medium', inherits: false })
    expect(roles.runner).toMatchObject({ model: 'haiku', inherits: false })
  })

  it('never routes a helper up from the mission model or effort', () => {
    const haiku = byId(resolveAgentRoles({ mission: { provider: 'claude', model: 'haiku', effort: 'low' }, support: claude, catalog: claudeCatalog, routing: 'tiered', project: null, override: null }))
    expect(haiku.verifier).toMatchObject({ model: 'haiku', effort: 'low', inherits: true })
    expect(haiku.runner).toMatchObject({ model: 'haiku', inherits: true })
    // Codex balanced keeps the model and lowers only the effort, never raising a low mission effort.
    const low = byId(resolveAgentRoles({ mission: { provider: 'codex', model: 'gpt-6.2-sol', effort: 'low' }, support: codex, catalog: codexCatalog, routing: 'tiered', project: null, override: null }))
    expect(low.verifier).toMatchObject({ model: 'gpt-6.2-sol', effort: 'low', inherits: true })
    expect(low.runner).toMatchObject({ model: 'gpt-6-luna', effort: 'low' })
  })

  it('an unknown mission model keeps the helpers on it (nothing changes silently)', () => {
    const roles = byId(resolveAgentRoles({ mission: { provider: 'claude', model: 'claude-custom-alias', effort: null }, support: claude, catalog: claudeCatalog, routing: 'tiered', project: null, override: null }))
    expect(roles.runner.inherits).toBe(true)
  })

  it('resolves mission override > project setting > app routing', () => {
    const project = { verifier: { model: 'fast' }, runner: { enabled: false } }
    const fromProject = byId(resolveAgentRoles({ mission: opusXhigh, support: claude, catalog: claudeCatalog, routing: 'inherit', project, override: null }))
    expect(fromProject.verifier).toMatchObject({ model: 'haiku', source: 'project' })
    expect(fromProject.runner).toMatchObject({ enabled: false, source: 'project' })
    const fromMission = byId(resolveAgentRoles({ mission: opusXhigh, support: claude, catalog: claudeCatalog, routing: 'inherit', project, override: { roles: { verifier: { model: 'balanced', effort: 'high' } } } }))
    expect(fromMission.verifier).toMatchObject({ model: 'sonnet', effort: 'high', source: 'mission' })
    expect(fromMission.runner.source).toBe('project')
  })

  it('"use the mission model for everything" restores today\'s behaviour whatever the layers say', () => {
    const resolved = resolveAgentRoles({ mission: opusXhigh, support: claude, catalog: claudeCatalog, routing: 'tiered', project: { verifier: { model: 'fast' } }, override: { useMissionModel: true } })
    expect(resolved.useMissionModel).toBe(true)
    expect(resolved.differs).toBe(false)
    for (const role of resolved.roles) expect(role).toMatchObject({ model: 'opus', effort: 'xhigh', inherits: true, source: 'mission' })
  })

  it('accepts an explicit model only from the mission\'s own provider', () => {
    const ok = byId(resolveAgentRoles({ mission: opusXhigh, support: claude, catalog: claudeCatalog, routing: 'inherit', project: { runner: { model: 'sonnet' } }, override: null }))
    expect(ok.runner).toMatchObject({ model: 'sonnet', inherits: false })
    const foreign = byId(resolveAgentRoles({ mission: opusXhigh, support: claude, catalog: claudeCatalog, routing: 'inherit', project: { runner: { model: 'gpt-6-luna' } }, override: null }))
    expect(foreign.runner).toMatchObject({ model: 'opus', inherits: true, unavailableModel: 'gpt-6-luna' })
  })

  it('a provider without helper agents never differs (its sessions use a general sub-agent)', () => {
    const resolved = resolveAgentRoles({ mission: { provider: 'gemini', model: null, effort: null }, support: null, catalog: [], routing: 'tiered', project: null, override: null })
    expect(resolved).toMatchObject({ supported: false, differs: false })
  })
})

describe('renderRoleFiles', () => {
  const tiered = resolveAgentRoles({ mission: opusXhigh, support: claude, catalog: claudeCatalog, routing: 'tiered', project: { runner: { enabled: false } }, override: null })

  it('renders Claude agents with model, effort and read-only tools for non-writers', () => {
    const { files, remove } = renderRoleFiles(claude, tiered)
    expect(files.map((file) => file.rel)).toEqual(['.claude/agents/custom-sr-builder.md', '.claude/agents/custom-sr-verifier.md'])
    expect(remove).toEqual(['.claude/agents/custom-sr-runner.md', '.claude/agents/custom-sr-scribe.md'])
    const [builder, verifier] = files
    expect(builder!.content).toMatch(/^---\nname: custom-sr-builder\n/)
    expect(builder!.content).toContain('model: inherit')
    expect(builder!.content).not.toContain('disallowedTools')
    expect(verifier!.content).toContain('model: sonnet\neffort: medium\ndisallowedTools: Edit, Write, MultiEdit, NotebookEdit\n---')
    expect(verifier!.content).toContain('ONE downscaled contact sheet')
  })

  it('renders Codex custom agents as TOML (inherit = no model keys)', () => {
    const resolved = resolveAgentRoles({ mission: { provider: 'codex', model: 'gpt-6.2-sol', effort: 'high' }, support: codex, catalog: codexCatalog, routing: 'tiered', project: null, override: null })
    const { files } = renderRoleFiles(codex, resolved)
    const byRel = Object.fromEntries(files.map((file) => [file.rel, file.content]))
    expect(byRel['.codex/agents/custom-sr-builder.toml']).toContain('name = "custom-sr-builder"')
    expect(byRel['.codex/agents/custom-sr-builder.toml']).not.toContain('model =')
    expect(byRel['.codex/agents/custom-sr-verifier.toml']).toContain('model_reasoning_effort = "medium"')
    expect(byRel['.codex/agents/custom-sr-runner.toml']).toContain('model = "gpt-6-luna"\nmodel_reasoning_effort = "low"')
    expect(byRel['.codex/agents/custom-sr-runner.toml']).toMatch(/developer_instructions = '''\n[\s\S]+\n'''\n$/)
  })

  it('the scribe is opt-in: absent until a project or a mission turns it on, whatever the routing', () => {
    const scribe = (project: Parameters<typeof resolveAgentRoles>[0]['project'], override: Parameters<typeof resolveAgentRoles>[0]['override'] = null, routing: 'inherit' | 'tiered' = 'inherit') =>
      resolveAgentRoles({ mission: { provider: 'claude', model: 'opus', effort: 'high' }, support: claude, catalog: claudeCatalog, routing, project, override }).roles.find((role) => role.id === 'scribe')!
    expect(scribe(null)).toMatchObject({ name: 'custom-sr-scribe', enabled: false })
    expect(scribe(null, null, 'tiered').enabled).toBe(false)
    expect(scribe(null, { useMissionModel: true }).enabled).toBe(false)
    expect(scribe({ scribe: { enabled: true } })).toMatchObject({ enabled: true, source: 'project' })
    expect(scribe(null, { roles: { scribe: { enabled: true } } })).toMatchObject({ enabled: true, source: 'mission' })
    // A setting that only picks its model does not turn it on.
    expect(scribe({ scribe: { model: 'fast' } }).enabled).toBe(false)
    // Its file is written only while it is on, and removed otherwise; the other helpers are untouched by it.
    const off = renderRoleFiles(claude, resolveAgentRoles({ mission: { provider: 'claude', model: 'opus', effort: 'high' }, support: claude, catalog: claudeCatalog, routing: 'inherit', project: null, override: null }))
    expect(off.files.map((file) => file.rel)).toEqual(['.claude/agents/custom-sr-builder.md', '.claude/agents/custom-sr-verifier.md', '.claude/agents/custom-sr-runner.md'])
    expect(off.remove).toEqual(['.claude/agents/custom-sr-scribe.md'])
    const on = renderRoleFiles(claude, resolveAgentRoles({ mission: { provider: 'claude', model: 'opus', effort: 'high' }, support: claude, catalog: claudeCatalog, routing: 'inherit', project: { scribe: { enabled: true } }, override: null }))
    const file = on.files.find((entry) => entry.rel === '.claude/agents/custom-sr-scribe.md')!.content
    expect(file).toContain('.specrails/spec-sync.json')
    expect(file).toContain('.specrails/intent-decisions.md')
    expect(file).toContain('never edit code')
    expect(file).not.toContain('disallowedTools')
  })

  it('writes the session decisions with their ids for the scribe', () => {
    expect(decisionsDocument([{ id: 'D-001', text: 'gates do not save', at: '2026-01-01 10:00' }, { id: 'D-002', text: 'bats take turns' }])).toContain('- D-001 [2026-01-01 10:00] gates do not save\n- D-002 bats take turns\n')
    expect(decisionsDocument([])).toContain('(none recorded yet)')
  })

  it('keeps every role stack-neutral', () => {
    const text = AGENT_ROLES.map((role) => `${role.description}\n${role.instructions}`).join('\n')
    expect(text).not.toMatch(/godot|unity|unreal|xcode|gradle|npm|cargo|pytest|film|screenshot loop|bot\.gd/i)
    expect(handoffTemplate()).toContain('## Open questions')
  })
})

describe('role settings parsing', () => {
  it('accepts tiers, model ids and efforts; rejects unknown roles and fields', () => {
    expect(parseAgentRolesSetting({ verifier: { model: 'fast', effort: 'low' }, runner: { enabled: false } })).toEqual({ verifier: { model: 'fast', effort: 'low' }, runner: { enabled: false } })
    expect(parseAgentRolesSetting({ builder: {} })).toBeNull()
    expect(() => parseAgentRolesSetting({ reviewer: {} })).toThrow(RoleSettingsValidationError)
    expect(() => parseAgentRolesSetting({ builder: { provider: 'codex' } })).toThrow(/unknown fields/)
    expect(() => parseAgentRolesSetting({ builder: { model: 'bad model!' } })).toThrow(/model/)
    expect(parseMissionRoleRouting({ useMissionModel: true })).toEqual({ useMissionModel: true })
    expect(parseMissionRoleRouting({ useMissionModel: false })).toBeNull()
    expect(() => parseMissionRoleRouting({ use: true })).toThrow(/unknown fields/)
  })
})
