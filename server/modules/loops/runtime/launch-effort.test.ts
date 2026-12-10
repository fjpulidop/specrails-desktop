import { describe, expect, it, vi } from 'vitest'
import { launchEffortFacts, launchEffortResolution, readLaunchEffortFacts, readLaunchEffortResolution, resolveCoreLaunchEffort, type LaunchEffortResolution } from './launch-effort'
import type { RuntimeConfig, RuntimeProvider } from '../../agent-runtime/runtime/agent-runtime-settings'

vi.mock('../../../providers/registry', () => ({ isLocalAdapterId: (id: string) => id.startsWith('local-') }))
vi.mock('../../../providers', () => ({ getAdapter: (id: string) => ({ defaultModel: () => `${id}-default` }), hasAdapter: () => true, isLocalAdapterId: (id: string) => id.startsWith('local-') }))

const providers: RuntimeProvider[] = [{ id: 'claude', kind: 'cli', cli: 'claude' }, { id: 'codex', kind: 'cli', cli: 'codex' }]
const project = (agents: Partial<RuntimeConfig['agents']> = {}, extra: Partial<RuntimeConfig> = {}): RuntimeConfig => ({
  schemaVersion: 1, enabled: true, providers, verification: [],
  agents: { architect: { provider: 'codex', model: 'gpt-a' }, developer: { provider: 'codex', model: 'gpt-a' }, reviewer: { provider: 'codex', model: 'gpt-a' }, ...agents },
  ...extra,
})
const fromSettings: LaunchEffortResolution = { requested: 'high', source: 'settings-default', onUnconfirmed: 'provider-default' }
/** A Core that advertises `effortPreference`; `oldCore` is the same launch against one that does not. */
const base = { provider: 'codex', model: 'gpt-a', effort: 'high' as string | undefined, loopAgents: undefined, loadProjectConfig: () => project(), loadProviders: () => providers, corePreference: true }
const oldCore = { ...base, corePreference: false }
const PREFERRED = { effort: 'high', effortMode: 'preference' }

describe('launch effort record', () => {
  it('marks only the Settings default as a preference', () => {
    expect(launchEffortResolution('high', 'settings-default')).toEqual({ requested: 'high', source: 'settings-default', onUnconfirmed: 'provider-default' })
    for (const source of ['launch', 'loop', 'role-engine'] as const) expect(launchEffortResolution('high', source)).toEqual({ requested: 'high', source, onUnconfirmed: 'refuse' })
    expect(launchEffortResolution(undefined, 'launch')).toBeUndefined()
    expect(launchEffortResolution('high', undefined)).toBeUndefined()
  })
  it('reads the frozen record back and ignores anything malformed', () => {
    expect(readLaunchEffortResolution({ effortResolution: { requested: 'high', source: 'settings-default', onUnconfirmed: 'provider-default' } })).toEqual(fromSettings)
    // The policy is derived from the source: a stored record cannot turn a launch choice into a preference.
    expect(readLaunchEffortResolution({ effortResolution: { requested: 'high', source: 'launch', onUnconfirmed: 'provider-default' } })).toMatchObject({ onUnconfirmed: 'refuse' })
    for (const launchConfig of [undefined, {}, { effortResolution: 'high' }, { effortResolution: [] }, { effortResolution: { requested: 'HIGH --flag', source: 'launch' } }, { effortResolution: { requested: 'high', source: 'someone' } }]) {
      expect(readLaunchEffortResolution(launchConfig)).toBeNull()
    }
  })
})

describe('effort handed to Core', () => {
  it('leaves an explicit launch choice exactly as admitted: no mode, so Core keeps refusing an unconfirmed level at launch', () => {
    const override = { provider: 'codex', model: 'gpt-a', effort: 'low' }
    for (const launch of [base, oldCore]) {
      expect(resolveCoreLaunchEffort({ ...launch, effort: 'low', providerOverride: override, resolution: { requested: 'low', source: 'launch', onUnconfirmed: 'refuse' } }))
        .toEqual({ providerOverride: override, outcome: { kind: 'explicit', requested: 'low', applied: 'low' }, line: null, stepEffort: { effort: 'low' } })
      // No record: the caller declared no source, so the level is explicit. With no override it rides the
      // compiled steps and the Decider unmarked, and the run records that it asked for it (never `none`).
      expect(resolveCoreLaunchEffort({ ...launch, providerOverride: undefined, resolution: null })).toEqual({ providerOverride: undefined, outcome: { kind: 'explicit', requested: 'high', applied: 'high' }, line: null, stepEffort: { effort: 'high' } })
      expect(resolveCoreLaunchEffort({ ...launch, effort: undefined, providerOverride: undefined, resolution: null })).toEqual({ providerOverride: undefined, outcome: { kind: 'none', requested: null, applied: null }, line: null, stepEffort: {} })
      expect(resolveCoreLaunchEffort({ ...launch, providerOverride: undefined, resolution: null, loopAgents: { agents: {} } }))
        .toMatchObject({ providerOverride: { provider: 'codex', model: 'gpt-a', effort: 'high' }, outcome: { kind: 'explicit' } })
      // A record that disagrees with an admitted explicit effort never loosens it.
      const disagreeing = resolveCoreLaunchEffort({ ...launch, providerOverride: override, resolution: fromSettings })
      expect(disagreeing).toMatchObject({ providerOverride: override, outcome: { kind: 'explicit', applied: 'low' }, stepEffort: { effort: 'low' } })
      expect(disagreeing.providerOverride).not.toHaveProperty('effortMode')
    }
  })

  it('sends the Settings default as a preference on the chosen engine override, without probing any provider', () => {
    const loadProviders = vi.fn(() => providers)
    const decision = resolveCoreLaunchEffort({ ...base, providerOverride: { provider: 'codex', model: 'gpt-a' }, resolution: fromSettings, loadProviders })
    expect(decision.providerOverride).toEqual({ provider: 'codex', model: 'gpt-a', ...PREFERRED })
    // What the roles really get is Core's decision per invocation: the launch does not claim it.
    expect(decision.outcome).toEqual({ kind: 'default-preferred', requested: 'high', applied: null })
    expect(decision.stepEffort).toEqual(PREFERRED)
    expect(decision.line).toBe("[runtime] Reasoning effort: 'high' (Settings default for codex) is requested as a preference; each role applies it when its provider confirms the level and otherwise runs at the provider default, and says so.\n")
    // The decision is synchronous and reads only settings: there is no confirmation step to fail or to repeat.
    expect(loadProviders).not.toHaveBeenCalled()
  })

  it('creates the override for a launch that chose no engine when every role runs on the launch provider', () => {
    const decision = resolveCoreLaunchEffort({ ...base, providerOverride: undefined, resolution: fromSettings })
    expect(decision.providerOverride).toEqual({ provider: 'codex', ...PREFERRED })
    expect(decision.outcome.kind).toBe('default-preferred')
    // Roles on other models of that provider carry the same preference; each call settles its own model.
    expect(resolveCoreLaunchEffort({ ...base, providerOverride: undefined, resolution: fromSettings, loadProjectConfig: () => project({ reviewer: { provider: 'codex', model: 'gpt-b' } }, { fixer: { provider: 'codex', model: 'gpt-b' } }) }).providerOverride)
      .toEqual({ provider: 'codex', ...PREFERRED })
  })

  it('does not send a default to a Core that cannot treat it as a preference, and records that it was not applied', () => {
    const admitted = { provider: 'codex', model: 'gpt-a' }
    const decision = resolveCoreLaunchEffort({ ...oldCore, providerOverride: admitted, resolution: fromSettings })
    // Exactly the launch as it was before defaults reached Core: the admitted override, no effort anywhere.
    expect(decision.providerOverride).toEqual(admitted)
    expect(decision.stepEffort).toEqual({})
    expect(decision.outcome).toEqual({ kind: 'default-not-forwarded', requested: 'high', applied: null, reason: 'core-unsupported' })
    expect(decision.line).toBe("[runtime] Reasoning effort: the Settings default 'high' for codex is not applied to this run (the installed Core cannot treat an effort as a preference; update Core to apply Settings defaults); those roles keep their own effort or the provider default.\n")
    // No engine was chosen: nothing is invented.
    expect(resolveCoreLaunchEffort({ ...oldCore, providerOverride: undefined, resolution: fromSettings }).providerOverride).toBeUndefined()
    // The settings are not even read: nothing about the default can reach or fail that launch.
    const unread = () => { throw new Error('not read for an older Core') }
    expect(resolveCoreLaunchEffort({ ...oldCore, providerOverride: admitted, resolution: fromSettings, loadProjectConfig: unread, loadProviders: unread })).toMatchObject({ providerOverride: admitted, outcome: { reason: 'core-unsupported' } })
  })

  it("yields to the project's own role effort (a closer setting than the default)", () => {
    const own = () => project({ reviewer: { provider: 'codex', model: 'gpt-a', effort: 'low' } })
    const kept = resolveCoreLaunchEffort({ ...base, providerOverride: { provider: 'codex', model: 'gpt-a' }, resolution: fromSettings, loadProjectConfig: own })
    expect(kept).toMatchObject({ providerOverride: { provider: 'codex', model: 'gpt-a' }, outcome: { kind: 'default-not-forwarded', reason: 'role-settings', applied: null }, stepEffort: {} })
    expect(kept.line).toContain("the Settings default 'high' for codex is not applied")
    expect(resolveCoreLaunchEffort({ ...base, providerOverride: undefined, resolution: fromSettings, loadProjectConfig: own })).toMatchObject({ providerOverride: undefined, outcome: { reason: 'role-settings' } })
    expect(resolveCoreLaunchEffort({ ...base, providerOverride: undefined, resolution: fromSettings, loadProjectConfig: () => project({ architect: { provider: 'codex', model: 'gpt-a', escalation: { model: 'gpt-b', effort: 'high' } } }) })).toMatchObject({ outcome: { reason: 'role-settings' } })
    // The override moves that role to another model, which drops its effort: the default then applies.
    expect(resolveCoreLaunchEffort({ ...base, providerOverride: { provider: 'codex', model: 'gpt-b' }, resolution: fromSettings, loadProjectConfig: own }))
      .toMatchObject({ providerOverride: { provider: 'codex', model: 'gpt-b', ...PREFERRED }, outcome: { kind: 'default-preferred' } })
  })

  it('never flattens per-role providers to apply a default', () => {
    const decision = resolveCoreLaunchEffort({ ...base, providerOverride: undefined, resolution: fromSettings, loadProjectConfig: () => project({ reviewer: { provider: 'claude', model: 'sonnet' } }) })
    expect(decision).toMatchObject({ providerOverride: undefined, outcome: { kind: 'default-not-forwarded', reason: 'mixed-providers' } })
  })

  it('keeps local engines and unreadable settings out of it', () => {
    expect(resolveCoreLaunchEffort({ ...base, provider: 'local-ollama', providerOverride: { provider: 'local-ollama', model: 'm' }, resolution: fromSettings }))
      .toMatchObject({ providerOverride: { provider: 'local-ollama', model: 'm' }, outcome: { reason: 'local-engine' } })
    expect(resolveCoreLaunchEffort({ ...base, providerOverride: { provider: 'codex' }, resolution: fromSettings, loadProjectConfig: () => { throw new Error('not valid JSON') } }))
      .toMatchObject({ providerOverride: { provider: 'codex' }, outcome: { reason: 'config-unavailable' } })
  })

  describe('a loop that defines its own roles', () => {
    const loopAgents = { agents: { architect: { provider: 'inherit' }, developer: { provider: 'inherit', model: 'gpt-b' }, reviewer: { provider: 'inherit', effort: 'low' } }, fixer: { provider: 'claude', model: 'sonnet' } }
    const loop = { ...base, loopAgents, loadProjectConfig: () => { throw new Error('project roles are not read for a loop with its own agents') } }
    it('carries the default to inherit roles on a local connection that declares the effort knob, and only there', () => {
      const local = (supportsReasoningEffort?: boolean): RuntimeProvider[] => [...providers, { id: 'local-ollama', kind: 'openai-compatible', baseUrl: 'http://localhost:11434/v1', ...(supportsReasoningEffort === undefined ? {} : { supportsReasoningEffort }) }]
      const launch = { ...loop, provider: 'local-ollama', model: 'qwen', providerOverride: undefined, resolution: fromSettings }
      expect(resolveCoreLaunchEffort({ ...launch, loadProviders: () => local(true) }))
        .toMatchObject({ providerOverride: { provider: 'local-ollama', model: 'qwen', ...PREFERRED }, outcome: { kind: 'default-preferred', applied: null } })
      for (const providersOf of [() => local(false), () => local(), () => providers]) {
        expect(resolveCoreLaunchEffort({ ...launch, loadProviders: providersOf }))
          .toMatchObject({ providerOverride: { provider: 'local-ollama', model: 'qwen' }, outcome: { kind: 'default-not-forwarded', reason: 'local-engine', applied: null } })
      }
    })
    it('hands the default to its inherit roles through the launch engine, as a preference', () => {
      expect(resolveCoreLaunchEffort({ ...loop, providerOverride: undefined, resolution: fromSettings })).toMatchObject({ providerOverride: { provider: 'codex', model: 'gpt-a', ...PREFERRED }, outcome: { kind: 'default-preferred' }, stepEffort: PREFERRED })
      expect(resolveCoreLaunchEffort({ ...loop, providerOverride: { provider: 'codex', model: 'gpt-c' }, resolution: fromSettings })).toMatchObject({ providerOverride: { provider: 'codex', model: 'gpt-c', ...PREFERRED } })
    })
    it('keeps the engine and sends no level to a Core without the capability', () => {
      const decision = resolveCoreLaunchEffort({ ...loop, corePreference: false, providerOverride: undefined, resolution: fromSettings })
      expect(decision).toMatchObject({ providerOverride: { provider: 'codex', model: 'gpt-a' }, outcome: { kind: 'default-not-forwarded', reason: 'core-unsupported', applied: null }, stepEffort: {} })
      expect(decision.providerOverride).not.toHaveProperty('effort')
      expect(decision.providerOverride).not.toHaveProperty('effortMode')
    })
    it('does not forward a default no role would take', () => {
      const owned = { agents: { architect: { provider: 'inherit', effort: 'low' }, developer: { provider: 'codex', model: 'gpt-a' }, reviewer: { provider: 'inherit', effort: 'medium' } } }
      expect(resolveCoreLaunchEffort({ ...loop, loopAgents: owned, providerOverride: undefined, resolution: fromSettings })).toMatchObject({ providerOverride: { provider: 'codex', model: 'gpt-a' }, outcome: { kind: 'default-not-forwarded', reason: 'role-settings' } })
      // An inherit role that sets only its escalation effort owns its effort too: one mode would cover both levels.
      const escalating = { agents: { architect: { provider: 'inherit', effort: 'low' }, developer: { provider: 'inherit', model: 'gpt-a', escalation: { model: 'gpt-b', effort: 'xhigh' } }, reviewer: { provider: 'codex', model: 'gpt-a' } } }
      const decision = resolveCoreLaunchEffort({ ...loop, loopAgents: escalating, providerOverride: undefined, resolution: fromSettings })
      expect(decision).toMatchObject({ providerOverride: { provider: 'codex', model: 'gpt-a' }, outcome: { kind: 'default-not-forwarded', reason: 'role-settings' }, stepEffort: {} })
      expect(decision.providerOverride).not.toHaveProperty('effort')
    })
  })
})

describe('launch effort facts', () => {
  it('records what the launch handed to Core and reads it back, ignoring anything malformed', () => {
    expect(launchEffortFacts({ kind: 'default-preferred', requested: 'high', applied: null }, fromSettings))
      .toEqual({ requested: 'high', applied: null, outcome: 'default-preferred', source: 'settings-default' })
    expect(launchEffortFacts({ kind: 'default-not-forwarded', requested: 'high', applied: null, reason: 'mixed-providers' }, fromSettings)).toMatchObject({ outcome: 'default-not-forwarded', reason: 'mixed-providers' })
    expect(launchEffortFacts({ kind: 'default-not-forwarded', requested: 'high', applied: null, reason: 'core-unsupported' }, fromSettings)).toEqual({ requested: 'high', applied: null, outcome: 'default-not-forwarded', source: 'settings-default', reason: 'core-unsupported' })
    expect(launchEffortFacts({ kind: 'none', requested: null, applied: null }, null)).toEqual({ requested: null, applied: null, outcome: 'none' })
    const stored = launchEffortFacts({ kind: 'default-preferred', requested: 'high', applied: null }, fromSettings)
    expect(readLaunchEffortFacts(JSON.parse(JSON.stringify(stored)))).toEqual(stored)
    // Facts written while Desktop still probed the provider itself are still read.
    expect(readLaunchEffortFacts({ requested: 'high', applied: 'high', outcome: 'default-applied', source: 'settings-default' })).toEqual({ requested: 'high', applied: 'high', outcome: 'default-applied', source: 'settings-default' })
    expect(readLaunchEffortFacts({ requested: 'high', applied: null, outcome: 'default-unconfirmed', reason: 'codex-cli lists low' })).toEqual({ requested: 'high', applied: null, outcome: 'default-unconfirmed', reason: 'codex-cli lists low' })
    expect(readLaunchEffortFacts({ outcome: 'made-up', requested: 'high' })).toBeNull()
    expect(readLaunchEffortFacts({ outcome: 'explicit', requested: 'IGNORE ME', applied: 'high', source: 'nobody' })).toEqual({ requested: null, applied: 'high', outcome: 'explicit' })
    expect(readLaunchEffortFacts(null)).toBeNull()
  })
})
