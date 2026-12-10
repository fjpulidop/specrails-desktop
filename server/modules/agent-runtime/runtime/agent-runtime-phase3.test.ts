import { describe, expect, it, vi } from 'vitest'
import { applyPhase3RuntimeSwitches, applyResilienceSwitches, BASELINE_CHARACTERIZATION_FAILED, RESILIENCE_SWITCHES, runtimeErrorText } from './agent-runtime-bridge'
import type { RuntimeConfig } from './agent-runtime-settings'
import { corePhase3Capabilities, phase3CapabilitiesFrom } from './core-capabilities'

vi.mock('./agent-runtime-loader', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./agent-runtime-loader')>()),
  loadCoreAgentRuntime: vi.fn(async () => ({ api: { capabilities: { specTrace: 1, baselineOnTouch: 1, rulesInventory: 0 } } })),
}))
import { loadCoreAgentRuntime } from './agent-runtime-loader'

const base = (): RuntimeConfig => ({ schemaVersion: 1, enabled: true, providers: [], agents: {} as RuntimeConfig['agents'], verification: [] })

describe('resilience switches (loops phase 1)', () => {
  it('sends each switch only to a Core that announces the capability of the same name', () => {
    const all = base()
    applyResilienceSwitches(all, { launchRetry: 1, structuredReemit: 1, toolIdleWindow: 1 })
    expect(all.resilience).toEqual({ launchRetry: true, structuredReemit: true, toolIdleWindow: true })
    expect(RESILIENCE_SWITCHES).toEqual(['launchRetry', 'structuredReemit', 'toolIdleWindow'])
    const some = base()
    applyResilienceSwitches(some, { launchRetry: 1, structuredReemit: 0 })
    expect(some.resilience).toEqual({ launchRetry: true })
  })

  it('sends no resilience key at all to a Core released before it (the pinned Core rejects unknown config keys)', () => {
    for (const capabilities of [undefined, {}, { hostBlockers: 1, verificationSummary: 1, questionOptions: 1 }]) {
      const config = base()
      applyResilienceSwitches(config, capabilities)
      expect('resilience' in config).toBe(false)
      // A stale key from a stored configuration never reaches such a Core either.
      const stale: RuntimeConfig = { ...base(), resilience: { launchRetry: true } }
      applyResilienceSwitches(stale, capabilities)
      expect('resilience' in stale).toBe(false)
    }
  })
})

describe('phase-3 runtime switches (contract 5.7)', () => {
  it('forwards baselineOnTouch only when Core announces it and the project enabled it', () => {
    const on = base()
    applyPhase3RuntimeSwitches(on, { baselineOnTouch: 1 }, { baselineOnTouch: true })
    expect(on.baselineOnTouch).toBe(true)
    const off = base()
    applyPhase3RuntimeSwitches(off, { baselineOnTouch: 1 }, { baselineOnTouch: false })
    expect('baselineOnTouch' in off).toBe(false)
    const older = { ...base(), baselineOnTouch: true }
    applyPhase3RuntimeSwitches(older, {}, { baselineOnTouch: true })
    expect('baselineOnTouch' in older).toBe(false)
  })

  it('strips architect.clarifications for a Core without the capability, keeping other architect keys', () => {
    const mixed: RuntimeConfig = { ...base(), architect: { onLowConfidence: 'proceed', clarifications: 'always-proceed' } }
    applyPhase3RuntimeSwitches(mixed, {}, undefined)
    expect(mixed.architect).toEqual({ onLowConfidence: 'proceed' })
    const only: RuntimeConfig = { ...base(), architect: { clarifications: 'always-proceed' } }
    applyPhase3RuntimeSwitches(only, {}, undefined)
    expect('architect' in only).toBe(false)
    const supported: RuntimeConfig = { ...base(), architect: { clarifications: 'always-proceed' } }
    applyPhase3RuntimeSwitches(supported, { architectClarifications: 1 }, undefined)
    expect(supported.architect).toEqual({ clarifications: 'always-proceed' })
  })

  it('spells out the baseline blocker and passes other errors through', () => {
    expect(runtimeErrorText({ code: BASELINE_CHARACTERIZATION_FAILED, message: 'search.test.ts failed' })).toMatch(/^Baseline blocked: .* Core: search\.test\.ts failed$/)
    expect(runtimeErrorText({ code: BASELINE_CHARACTERIZATION_FAILED })).not.toContain('Core:')
    expect(runtimeErrorText({ code: 'other', message: 'plain' })).toBe('plain')
    expect(runtimeErrorText(undefined)).toBeUndefined()
  })
})

describe('phase-3 Core capabilities', () => {
  it('projects the runtime api map and reads nothing as unsupported', async () => {
    expect(phase3CapabilitiesFrom({ architectClarifications: 1, specTrace: 2, baselineOnTouch: '1' })).toEqual({ architectClarifications: true, specTrace: false, baselineOnTouch: false, rulesInventory: false })
    expect(phase3CapabilitiesFrom(undefined)).toEqual({ architectClarifications: false, specTrace: false, baselineOnTouch: false, rulesInventory: false })
    expect(await corePhase3Capabilities()).toEqual({ architectClarifications: false, specTrace: true, baselineOnTouch: true, rulesInventory: false })
    vi.mocked(loadCoreAgentRuntime).mockRejectedValueOnce(new Error('no core'))
    expect(await corePhase3Capabilities()).toEqual({ architectClarifications: false, specTrace: false, baselineOnTouch: false, rulesInventory: false })
  })
})
