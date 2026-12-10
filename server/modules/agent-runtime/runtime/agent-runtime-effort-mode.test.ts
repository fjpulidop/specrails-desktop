import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { applyEffortModeGate, coreSupportsEffortPreference, forCoreRuntime, loadLoopRuntimeConfig, validateAgentRuntimeConfig, validateRuntimeProviderOverride, type RuntimeConfig } from './agent-runtime-settings'
import { validateRequestedRoleEfforts, RoleEffortUnconfirmedError, type CoreAgentRuntimeModule } from './agent-runtime-loader'
import { runtimeEfficiencyEventLine } from './agent-runtime-events'
import { acceptedRouteOverrides, applyRouteOverrides, recordAcceptedRouteOverride } from './agent-runtime-route-overrides'
import { defaultLoopAgents } from '../../loops/runtime/loop-agents'

// Effort mode (Core capability `effortPreference`, contract 5.20) on the Desktop side of the
// contract: the field is validated, travels with the effort it qualifies, is sent only to a Core
// that advertises the capability, and a preference is never probed or refused at launch.
const providers = [{ id: 'claude', kind: 'cli' as const, cli: 'claude' as const }, { id: 'codex', kind: 'cli' as const, cli: 'codex' as const }]
const config = (agents: Partial<RuntimeConfig['agents']> = {}, extra: Partial<RuntimeConfig> = {}): RuntimeConfig => ({
  schemaVersion: 1, enabled: true, providers, verification: [],
  agents: { architect: { provider: 'codex', model: 'gpt' }, developer: { provider: 'codex', model: 'gpt' }, reviewer: { provider: 'codex', model: 'gpt' }, ...agents }, ...extra,
})
const scratch: string[] = []
afterEach(() => { vi.restoreAllMocks(); for (const directory of scratch.splice(0)) fs.rmSync(directory, { recursive: true, force: true }) })

describe('the contract field', () => {
  it('reads the capability from the running Core', () => {
    expect(coreSupportsEffortPreference({ effortPreference: 1 })).toBe(true)
    for (const capabilities of [undefined, {}, { effortPreference: 0 }, { routeOverrides: 1 }]) expect(coreSupportsEffortPreference(capabilities)).toBe(false)
  })

  it('accepts the mode on an override only with an effort, and only the two known values', () => {
    expect(validateRuntimeProviderOverride({ provider: 'codex', effort: 'high', effortMode: 'preference' })).toEqual({ provider: 'codex', effort: 'high', effortMode: 'preference' })
    expect(validateRuntimeProviderOverride({ provider: 'codex', effort: 'high', effortMode: 'required' })).toMatchObject({ effortMode: 'required' })
    // Unchanged: an override without the field (every client and stored launch of today).
    expect(validateRuntimeProviderOverride({ provider: 'codex', model: 'gpt', effort: 'high' })).toEqual({ provider: 'codex', model: 'gpt', effort: 'high' })
    expect(() => validateRuntimeProviderOverride({ provider: 'codex', effort: 'high', effortMode: 'sometimes' })).toThrow('effort mode')
    expect(() => validateRuntimeProviderOverride({ provider: 'codex', effortMode: 'preference' })).toThrow('effort mode')
  })

  it('accepts the mode in a role configuration only where it qualifies an effort', () => {
    expect(validateAgentRuntimeConfig(config({ developer: { provider: 'codex', model: 'gpt', effort: 'high', effortMode: 'preference' } })).agents.developer).toEqual({ provider: 'codex', model: 'gpt', effort: 'high', effortMode: 'preference' })
    expect(validateAgentRuntimeConfig(config({}, { fixer: { provider: 'codex', model: 'gpt', effort: 'high', effortMode: 'preference' } })).fixer).toMatchObject({ effortMode: 'preference' })
    expect(() => validateAgentRuntimeConfig(config({ developer: { provider: 'codex', model: 'gpt', effortMode: 'preference' } }))).toThrow('effortMode requires an effort')
    expect(() => validateAgentRuntimeConfig(config({ developer: { provider: 'codex', model: 'gpt', effort: 'high', effortMode: 'sometimes' as never } }))).toThrow()
  })

  it("a loop's inherit roles take the launch effort with its mark; a role's own effort keeps its own", () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'effort-mode-')); scratch.push(home)
    vi.spyOn(os, 'homedir').mockImplementation(() => home)
    const recipe = defaultLoopAgents()
    recipe.agents.reviewer = { ...recipe.agents.reviewer, effort: 'low' }
    const loop = loadLoopRuntimeConfig(path.join(home, 'missing.json'), recipe, { provider: 'claude', model: 'opus', effort: 'high', effortMode: 'preference' })
    expect(loop.agents.architect).toMatchObject({ provider: 'claude', model: 'opus', effort: 'high', effortMode: 'preference' })
    expect(loop.agents.reviewer).toMatchObject({ provider: 'claude', effort: 'low' })
    expect(loop.agents.reviewer.effortMode).toBeUndefined()
    // A role that sets its own escalation effort chose it: the preferred default is not laid under it,
    // so no preference mark can turn that choice into one Core would skip confirming.
    const escalating = defaultLoopAgents()
    escalating.agents.developer = { ...escalating.agents.developer, model: 'sonnet', escalation: { model: 'opus', effort: 'max' } }
    const mixed = loadLoopRuntimeConfig(path.join(home, 'missing.json'), escalating, { provider: 'claude', model: 'sonnet', effort: 'high', effortMode: 'preference' })
    expect(mixed.agents.developer).toMatchObject({ provider: 'claude', escalation: { model: 'opus', effort: 'max' } })
    expect(mixed.agents.developer.effort).toBeUndefined()
    expect(mixed.agents.developer.effortMode).toBeUndefined()
    expect(mixed.agents.architect).toMatchObject({ effort: 'high', effortMode: 'preference' })
    // An explicit launch effort is still laid under such a role, unmarked (both levels must confirm).
    const explicitUnder = loadLoopRuntimeConfig(path.join(home, 'missing.json'), escalating, { provider: 'claude', model: 'sonnet', effort: 'high' })
    expect(explicitUnder.agents.developer).toMatchObject({ effort: 'high', escalation: { model: 'opus', effort: 'max' } })
    expect(explicitUnder.agents.developer.effortMode).toBeUndefined()
    // An explicit launch effort stays unmarked.
    const explicit = loadLoopRuntimeConfig(path.join(home, 'missing.json'), defaultLoopAgents(), { provider: 'claude', model: 'opus', effort: 'high' })
    expect(explicit.agents.architect.effort).toBe('high')
    expect(JSON.stringify(explicit)).not.toContain('effortMode')
  })
})

describe('what reaches a Core that does not advertise effortPreference', () => {
  const mixed = () => config({
    architect: { provider: 'codex', model: 'gpt', effort: 'high', effortMode: 'preference' },
    developer: { provider: 'codex', model: 'gpt', effort: 'low', effortMode: 'required' },
    reviewer: { provider: 'codex', model: 'gpt', effortMode: 'preference', escalation: { model: 'gpt-max', effort: 'high' } },
  }, { fixer: { provider: 'codex', model: 'gpt', effortMode: 'preference', escalation: { model: 'gpt', effort: 'high' } }, roles: { auditor: { provider: 'codex', model: 'gpt', effort: 'high', effortMode: 'preference', access: 'read', artifacts: 'none' } } })

  it('neither the key nor an effort that was only a preference; an explicit effort stays', () => {
    const gated = mixed()
    expect(applyEffortModeGate(gated, { routeOverrides: 1 })).toEqual(['architect', 'reviewer', 'fixer', 'auditor'])
    expect(gated.agents.architect).toEqual({ provider: 'codex', model: 'gpt' })
    expect(gated.agents.developer).toEqual({ provider: 'codex', model: 'gpt', effort: 'low' })
    // The escalation keeps its model without the preferred effort; one that only raised the effort is gone.
    expect(gated.agents.reviewer).toEqual({ provider: 'codex', model: 'gpt', escalation: { model: 'gpt-max' } })
    expect(gated.fixer).toEqual({ provider: 'codex', model: 'gpt' })
    expect(gated.roles!.auditor).toEqual({ provider: 'codex', model: 'gpt', access: 'read', artifacts: 'none' })
    expect(JSON.stringify(gated)).not.toContain('effortMode')
    // What is left is a configuration that Core release accepts as before.
    expect(() => validateAgentRuntimeConfig(gated)).not.toThrow()
  })

  it('everything, untouched, when Core advertises the capability', () => {
    const sent = mixed()
    expect(applyEffortModeGate(sent, { effortPreference: 1 })).toEqual([])
    expect(sent).toEqual(mixed())
  })

  it('the settings check sends a Core-shaped copy and leaves the saved configuration alone', () => {
    const saved = mixed()
    // A Core with custom roles (the fixture has one) that predates the effort mode.
    const forOlder = forCoreRuntime(saved, { openRoles: 1 })
    expect(JSON.stringify(forOlder)).not.toContain('effortMode')
    expect(forOlder.agents.developer.effort).toBe('low')
    expect(saved).toEqual(mixed())
    expect(forCoreRuntime(saved, { effortPreference: 1, openRoles: 1 })).toEqual(mixed())
  })
})

describe('launch validation of requested efforts', () => {
  const report = (effortSupport: string, supportedEfforts: string[] | null) => vi.fn((input: unknown) => {
    const { agents, roles = {} } = input as { agents: Record<string, { provider: string; model?: string; effort?: string }>; roles?: Record<string, { provider: string; model?: string; effort?: string }> }
    return { type: 'runtime-capabilities', schemaVersion: 1, roles: Object.entries({ ...agents, ...roles }).map(([role, choice]) => ({ role, tier: 'base', provider: choice.provider, model: choice.model ?? null, requestedEffort: choice.effort ?? null, transport: 'codex-cli', continuation: 'supported', effortSupport, supportedEfforts, observedModel: false, observedEffort: false })) }
  })
  const core = (capabilities: ReturnType<typeof report>) => ({ capabilities } as unknown as CoreAgentRuntimeModule)

  it('does not probe or judge a preference: with only preferences no Core process is asked', () => {
    const capabilities = report('unknown', null)
    const preferred = { provider: 'codex', model: 'gpt', effort: 'high', effortMode: 'preference' as const }
    expect(() => validateRequestedRoleEfforts(core(capabilities), config({ architect: preferred, developer: preferred, reviewer: preferred }))).not.toThrow()
    expect(capabilities).not.toHaveBeenCalled()
  })

  it('still refuses an explicit effort the provider does not confirm, next to a preference it lets through', () => {
    const capabilities = report('unknown', null)
    const mixed = config({ architect: { provider: 'codex', model: 'gpt', effort: 'high', effortMode: 'preference' }, reviewer: { provider: 'codex', model: 'gpt', effort: 'max' } })
    let thrown: unknown
    try { validateRequestedRoleEfforts(core(capabilities), mixed) } catch (error) { thrown = error }
    expect(thrown).toBeInstanceOf(RoleEffortUnconfirmedError)
    expect(thrown).toMatchObject({ role: 'reviewer', effort: 'max', transport: 'codex-cli', message: expect.stringContaining("reviewer (base): effort 'max' is not confirmed for codex-cli") })
    expect(capabilities).toHaveBeenCalledTimes(1)
    // `required` spelled out is the same contract; a confirmed level passes.
    expect(() => validateRequestedRoleEfforts(core(report('unknown', null)), config({ reviewer: { provider: 'codex', model: 'gpt', effort: 'max', effortMode: 'required' } }))).toThrow('not confirmed')
    expect(() => validateRequestedRoleEfforts(core(report('supported', ['max'])), mixed)).not.toThrow()
  })
})

describe('what a run reports back', () => {
  it('keeps the applied effort of a provider call in the recorded efficiency event', () => {
    const event = { type: 'runtime-efficiency-event', schemaVersion: 1, eventId: 'run:7', runId: 'run', attemptId: 'a1', kind: 'role-context',
      payload: { role: 'developer', provider: 'codex', model: 'gpt', requestedEffort: 'high', appliedEffort: null, effortMode: 'preference', effortOutcome: 'provider-default', effortReason: 'unknown', privatePrompt: 'never forwarded' } }
    expect(JSON.parse(runtimeEfficiencyEventLine(JSON.stringify(event), 'run')!).payload).toEqual({ role: 'developer', provider: 'codex', model: 'gpt', requestedEffort: 'high', appliedEffort: null, effortMode: 'preference', effortOutcome: 'provider-default', effortReason: 'unknown' })
    expect(runtimeEfficiencyEventLine(JSON.stringify({ ...event, payload: { ...event.payload, appliedEffort: 7 } }), 'run')).toBeNull()
  })

  it('reads an accepted route override with its mode', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'effort-mode-')); scratch.push(directory)
    const contextPath = path.join(directory, 'desktop-context.json')
    recordAcceptedRouteOverride(contextPath, { schemaVersion: 1, requestId: 'switch-1', routes: { developer: { provider: 'claude', model: 'haiku', effort: 'low', effortMode: 'preference' }, reviewer: { provider: 'claude', effortMode: 'preference' }, fixer: { provider: 'claude', effort: 'low', effortMode: 'bogus' } } })
    const accepted = acceptedRouteOverrides(contextPath)
    expect(accepted[0]!.routes).toEqual({ developer: { provider: 'claude', model: 'haiku', effort: 'low', effortMode: 'preference' }, reviewer: { provider: 'claude' }, fixer: { provider: 'claude', effort: 'low' } })
    expect(applyRouteOverrides({ developer: { provider: 'codex', effort: 'high', maxTurns: 9 } }, accepted).developer).toEqual({ provider: 'claude', model: 'haiku', effort: 'low', effortMode: 'preference', maxTurns: 9 })
  })
})
