#!/usr/bin/env tsx
/**
 * scripts/check-core-compat.ts
 *
 * Checks the installed (or paired) specrails-core against what Desktop drives:
 * its integration contract is found and read, and the agent session protocol it
 * declares is one this Desktop speaks. What Desktop uses beyond that (session
 * env, rules inventory with a provider, slots) is gated at run time by the
 * capabilities Core reports, so a Core without one of them still passes here.
 *
 * Exit 0 — compatible, or contract not found (treated as a no-op)
 * Exit 1 — contract found but its session protocol is not one Desktop speaks
 */
import { checkCoreCompat, EXPECTED_CORE_CONTRACT_SCHEMA_VERSION } from '../server/core-compat'

async function main(): Promise<void> {
  const result = await checkCoreCompat()

  if (!result.contractFound) {
    console.log('[check-core-compat] specrails-core not installed — skipping compat check')
    process.exit(0)
  }

  console.log(`[check-core-compat] specrails-core@${result.coreVersion} vs specrails-desktop@${result.desktopVersion}`)
  console.log(`[check-core-compat] contract ${result.contractSchemaVersion ?? 'unknown'} (paired target ${EXPECTED_CORE_CONTRACT_SCHEMA_VERSION})`)

  // A contract older than 5.x predates agent sessions altogether (Core 4): it is a legacy Core left
  // installed, not one this check can judge by a protocol it never had.
  const schemaMajor = Number((result.contractSchemaVersion ?? '').split('.')[0])
  if (!result.sessions && Number.isFinite(schemaMajor) && schemaMajor > 0 && schemaMajor < 5) {
    console.log(`[check-core-compat] contract ${result.contractSchemaVersion} predates agent sessions (legacy Core) — skipping session check`)
    process.exit(0)
  }
  if (!result.sessions) {
    console.error('[check-core-compat] ✗ The contract declares no agent session protocol: Desktop builds Specs on Core sessions')
    process.exit(1)
  }
  if (!result.sessions.compatible) {
    console.error(`[check-core-compat] ✗ Core's session protocol is not one this Desktop speaks (${JSON.stringify(result.sessions)})`)
    process.exit(1)
  }

  console.log('[check-core-compat] ✓ Compatible')
  process.exit(0)
}

main().catch((err: unknown) => {
  console.error('[check-core-compat] fatal error:', (err as Error).message ?? String(err))
  process.exit(1)
})
