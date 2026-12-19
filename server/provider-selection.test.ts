import { afterEach, describe, it, expect } from 'vitest'
import { defaultMachineProvider, setDetectedProvidersSupplier } from './provider-selection'

// ─── defaultMachineProvider ───────────────────────────────────────────────────

describe('defaultMachineProvider', () => {
  afterEach(() => setDetectedProvidersSupplier(null))

  it('is claude while no detection snapshot exists (startup / legacy)', () => {
    expect(defaultMachineProvider()).toBe('claude')
  })

  it('follows the CLI preference order over the detected set', () => {
    setDetectedProvidersSupplier(() => ['kimi', 'codex'])
    expect(defaultMachineProvider()).toBe('codex')
    setDetectedProvidersSupplier(() => ['gemini', 'claude'])
    expect(defaultMachineProvider()).toBe('claude')
  })

  it('lands on the local engine on a local-only machine instead of an uninstalled claude', () => {
    setDetectedProvidersSupplier(() => ['lmstudio'])
    expect(defaultMachineProvider()).toBe('lmstudio')
  })

  it('never prefers a local engine over a detected CLI', () => {
    setDetectedProvidersSupplier(() => ['lmstudio', 'gemini'])
    expect(defaultMachineProvider()).toBe('gemini')
  })
})
