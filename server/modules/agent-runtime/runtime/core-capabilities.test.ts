import { describe, expect, it, vi } from 'vitest'
import { corePhase3Capabilities, phase3CapabilitiesFrom } from './core-capabilities'

vi.mock('./agent-runtime-loader', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./agent-runtime-loader')>()),
  loadCoreAgentRuntime: vi.fn(async () => ({ api: { type: 'runtime-api', apiVersion: 1, capabilities: { rulesInventory: 1, rulesInventoryProvider: 1, sessions: 1 } } })),
}))
import { loadCoreAgentRuntime } from './agent-runtime-loader'

describe('what the paired Core announces', () => {
  it('projects the runtime api map and reads anything else as not announced', async () => {
    expect(phase3CapabilitiesFrom({ rulesInventory: 1 })).toEqual({ rulesInventory: true, rulesInventoryProvider: false })
    expect(phase3CapabilitiesFrom({ rulesInventory: 1, rulesInventoryProvider: 1 })).toEqual({ rulesInventory: true, rulesInventoryProvider: true })
    // Only the exact announcement counts: another version, a string or nothing is "not announced".
    expect(phase3CapabilitiesFrom({ rulesInventory: 2 })).toEqual({ rulesInventory: false, rulesInventoryProvider: false })
    expect(phase3CapabilitiesFrom({ rulesInventory: '1' })).toEqual({ rulesInventory: false, rulesInventoryProvider: false })
    expect(phase3CapabilitiesFrom(undefined)).toEqual({ rulesInventory: false, rulesInventoryProvider: false })
    expect(phase3CapabilitiesFrom(null)).toEqual({ rulesInventory: false, rulesInventoryProvider: false })
    expect(await corePhase3Capabilities()).toEqual({ rulesInventory: true, rulesInventoryProvider: true })
    vi.mocked(loadCoreAgentRuntime).mockResolvedValueOnce({ api: { type: 'runtime-api', apiVersion: 1 } })
    expect(await corePhase3Capabilities()).toEqual({ rulesInventory: false, rulesInventoryProvider: false })
    // No Core, or one that cannot be probed, announces nothing.
    vi.mocked(loadCoreAgentRuntime).mockRejectedValueOnce(new Error('no core'))
    expect(await corePhase3Capabilities()).toEqual({ rulesInventory: false, rulesInventoryProvider: false })
  })
})
