/**
 * What the paired Core announces that a Desktop surface waits for: today, the
 * project rules inventory. A Core that does not announce a capability leaves
 * its surface off.
 *
 * Any failure (no Core, an unreadable `runtime api`) reads as "nothing
 * announced". The loader is imported lazily so callers do not start a Core
 * process at module load.
 */
interface CorePhase3Capabilities {
  /** `specrails-core rules inventory` exists and writes `.specrails/rules.json`. */
  rulesInventory: boolean
  /** It classifies the rules with the provider and model it is given (`--provider`, `--model`). */
  rulesInventoryProvider: boolean
}

const NO_PHASE3_CAPABILITIES: CorePhase3Capabilities = Object.freeze({ rulesInventory: false, rulesInventoryProvider: false })

/** Pure projection of a `runtime api` capability map. */
export function phase3CapabilitiesFrom(capabilities: Record<string, unknown> | null | undefined): CorePhase3Capabilities {
  return { rulesInventory: capabilities?.rulesInventory === 1, rulesInventoryProvider: capabilities?.rulesInventoryProvider === 1 }
}

export async function corePhase3Capabilities(): Promise<CorePhase3Capabilities> {
  try {
    const { loadCoreAgentRuntime } = await import('./agent-runtime-loader')
    return phase3CapabilitiesFrom((await loadCoreAgentRuntime()).api?.capabilities as Record<string, unknown> | undefined)
  } catch {
    return { ...NO_PHASE3_CAPABILITIES }
  }
}
