#!/usr/bin/env tsx
/**
 * scripts/check-core-compat.ts
 *
 * Validates that the integration contract from specrails-core matches the
 * hardcoded constants in specrails-desktop (CHECKPOINTS + KNOWN_VERBS), and
 * that the same Core accepts the built-in recipes (Implement and Intent →
 * Spec): each one compiled for the capabilities that Core advertises, for the
 * minimal set and without each capability, through Core's own validator. A
 * param the installed Core rejects fails here instead of at the first launch
 * or hand-off (see server/modules/loops/runtime/loop-recipe-core-compat.ts).
 *
 * Exit 0 — compatible, or contract not found (treated as a no-op)
 * Exit 1 — contract found but mismatch detected, or a recipe that Core rejects
 *
 * Usage:
 *   npx tsx scripts/check-core-compat.ts
 *   npm run check-core-compat
 */

import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { checkCoreCompat, EXPECTED_CORE_CONTRACT_SCHEMA_VERSION, findCoreContract } from '../server/core-compat'
import { formatRecipeCompatIssue, validateRecipesWithCore, type CoreCliRunner } from '../server/modules/loops/runtime/loop-recipe-core-compat'

/** One Core CLI command; a rejected definition exits 1 with the validation on stdout. */
const coreCli = (cli: string): CoreCliRunner => (args, input) => new Promise((resolve, reject) => {
  const child = execFile(process.env.SPECRAILS_CORE_NODE ?? process.execPath, [cli, ...args], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, windowsHide: true, env: { ...process.env, OPENSPEC_TELEMETRY: '0' } }, (error, stdout) => {
    if (!error || (error.code === 1 && stdout.trim())) resolve(stdout)
    else reject(error)
  })
  child.stdin?.end(input ?? '')
})

/**
 * The Core whose contract was just compared must also accept the built-in recipes.
 * False when one is rejected. A Core without the agent runtime or the definition
 * engine has nothing to validate (Desktop offers it no definition loops).
 */
async function checkRecipes(): Promise<boolean> {
  const contract = await findCoreContract()
  const cli = contract ? path.join(path.dirname(contract), 'dist', 'agent-runtime', 'cli.js') : null
  if (!cli || !fs.existsSync(cli)) {
    console.log('[check-core-compat] this Core has no agent runtime CLI — skipping the recipe check')
    return true
  }
  const result = await validateRecipesWithCore(coreCli(cli))
  if (!result.checked) {
    console.log(`[check-core-compat] specrails-core@${result.coreVersion ?? 'unknown'} advertises no definition engine — skipping the recipe check`)
    return true
  }
  if (result.issues.length === 0) {
    console.log(`[check-core-compat] recipes: ${result.cases} definitions (Implement, Intent → Spec and the other built-in loops, per capability set) accepted by specrails-core@${result.coreVersion ?? 'unknown'}`)
    return true
  }
  console.error(`  ✗ specrails-core@${result.coreVersion ?? 'unknown'} rejects ${result.issues.length} built-in recipe definition(s):`)
  for (const issue of result.issues) console.error('    ' + formatRecipeCompatIssue(issue))
  console.error('    Add what Core rejects only behind the capability that Core advertises for it (see loop-recipe-core-compat.ts).')
  return false
}

async function main(): Promise<void> {
  const result = await checkCoreCompat()

  if (!result.contractFound) {
    console.log('[check-core-compat] specrails-core not installed — skipping compat check')
    process.exit(0)
  }

  console.log(
    `[check-core-compat] specrails-core@${result.coreVersion} vs specrails-desktop@${result.desktopVersion}`
  )
  console.log(`[check-core-compat] contract ${result.contractSchemaVersion ?? 'unknown'} (paired target ${EXPECTED_CORE_CONTRACT_SCHEMA_VERSION})`)

  let hasErrors = false

  if (result.missingCheckpoints.length > 0) {
    console.error(
      `  ✗ Checkpoints in Core but missing in Desktop: ${result.missingCheckpoints.join(', ')}`
    )
    hasErrors = true
  }
  if (result.extraCheckpoints.length > 0) {
    console.error(
      `  ✗ Checkpoints in Desktop but not in Core: ${result.extraCheckpoints.join(', ')}`
    )
    hasErrors = true
  }
  if (result.missingCommands.length > 0) {
    console.error(
      `  ✗ Commands in Core but missing in Desktop (KNOWN_VERBS): ${result.missingCommands.join(', ')}`
    )
    hasErrors = true
  }
  if (result.extraCommands.length > 0) {
    console.error(
      `  ✗ Commands in Desktop (KNOWN_VERBS) but not in Core: ${result.extraCommands.join(', ')}`
    )
    hasErrors = true
  }

  if (hasErrors) {
    // Keep the historical schema-3 checkpoint rename tolerance for older Core.
    // Schema 4 describes the supported deterministic lifecycle and must match;
    // a mismatch there is a real integration regression, not a warning.
    const schemaMajor = Number.parseInt(String(result.contractSchemaVersion ?? '0').split('.')[0], 10)
    if (schemaMajor === 3) {
      console.warn(
        '[check-core-compat] ⚠ Contract mismatch on schemaVersion '
          + `${result.contractSchemaVersion ?? '?'} — treated as a warning. Update desktop constants to match specrails-core.`
      )
      process.exit(0)
    }
    console.error(
      '[check-core-compat] ✗ Contract mismatch — update desktop constants to match specrails-core'
    )
    process.exit(1)
  }

  if (!await checkRecipes()) {
    console.error('[check-core-compat] ✗ Recipe mismatch — a built-in loop would fail to launch on this Core')
    process.exit(1)
  }

  console.log('[check-core-compat] ✓ Compatible')
  process.exit(0)
}

main().catch((err: unknown) => {
  console.error('[check-core-compat] fatal error:', (err as Error).message ?? String(err))
  process.exit(1)
})
