// Per-invocation provider selection.
//
// Provider availability is a MACHINE property (see provider-detection.ts): every
// project offers every detected, non-vetoed provider. These helpers derive the
// primary provider from that detected set, with the project row's
// `provider`/`providers` columns as the legacy fallback when no detection
// snapshot exists yet (startup, unit tests).
//
// The detected set is injected via `setDetectedProvidersSupplier` so this module
// stays synchronous and unit-testable with no detection singleton import cycle.
//
// Invariant: when the effective list has length 1 the primary is that single
// provider, so single-provider machines behave exactly as before.

import type { CliProvider, ProjectRow } from './desktop-db'
import { isLocalAdapterId } from './providers/registry'

type ProviderFields = Pick<ProjectRow, 'provider' | 'providers'>

/** Fixed preference order for primary derivation when the stored primary is gone. */
const PROVIDER_PREFERENCE_ORDER: readonly CliProvider[] = ['claude', 'codex', 'gemini', 'kimi']

let _detectedSupplier: (() => string[] | null) | null = null

/**
 * Wire the app-level detection singleton in (done once at startup in index.ts).
 * A supplier returning null (no snapshot yet) falls back to project-row data.
 */
export function setDetectedProvidersSupplier(fn: (() => string[] | null) | null): void {
  _detectedSupplier = fn
}

function detectedProviders(): CliProvider[] | null {
  if (!_detectedSupplier) return null
  const list = _detectedSupplier()
  if (!Array.isArray(list) || list.length === 0) return null
  return list as CliProvider[]
}

/** Whether agents of this provider can run on this computer. While nothing was detected yet, it is not said that they cannot. */
export function isProviderUsable(id: string): boolean {
  return detectedProviders()?.includes(id) ?? true
}

/**
 * The effective provider list for a project: the detected set when available,
 * else the row's `providers`, else the primary. Never empty.
 */
function installedProviders(project: Partial<ProviderFields>): CliProvider[] {
  const detected = detectedProviders()
  if (detected) return detected
  if (Array.isArray(project.providers) && project.providers.length > 0) return project.providers
  return [project.provider ?? 'claude']
}

/**
 * Primary derivation (spec: "Primary provider is derived with stability"):
 * the stored primary while it is still available; otherwise claude if
 * available; otherwise the first available provider in the fixed preference
 * order; otherwise the stored primary (legacy, no detection snapshot).
 */
export function derivePrimaryProvider(project: Partial<ProviderFields>): CliProvider {
  const available = installedProviders(project)
  const stored = project.provider
  // A stored primary that is a LOCAL engine never wins over a detected CLI:
  // local ids are opt-in per invocation, the machine's primary stays a CLI
  // whenever one is detected (a local-only machine may still pick the local id).
  const cliAvailable = available.filter((p) => !isLocalAdapterId(p))
  if (stored && available.includes(stored) && (cliAvailable.length === 0 || !isLocalAdapterId(stored))) return stored
  for (const p of PROVIDER_PREFERENCE_ORDER) {
    if (available.includes(p)) return p
  }
  if (cliAvailable.length > 0) return cliAvailable[0]
  // Local-only machine: the first detected local engine is the primary.
  if (available.some((p) => isLocalAdapterId(p))) return available[0]
  return stored ?? available[0]
}

/**
 * The provider an APP-LEVEL surface (Agent Chat missions, the Project Builder)
 * starts a fresh conversation on when the caller names none: the machine's
 * primary per `derivePrimaryProvider` over the detected set — a local-only
 * machine therefore lands on its local engine instead of a `claude` that is
 * not installed. Falls back to `claude` while no detection snapshot exists
 * (startup, unit tests), byte-identical to the old hardcoded default.
 */
export function defaultMachineProvider(): string {
  const detected = detectedProviders()
  if (!detected) return 'claude'
  return derivePrimaryProvider({ provider: 'claude', providers: detected })
}
