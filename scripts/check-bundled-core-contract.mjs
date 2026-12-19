#!/usr/bin/env node
/**
 * Checks that the Core staged in `src-tauri/core/` is one this Desktop can build Specs with,
 * before a release packs it. The bundled Core is pinned apart from Desktop's code
 * (CORE_BUNDLE_VERSION and the vendored lock), and Desktop's runtime accepts any Core whose
 * session protocol it speaks: a Desktop released with an older Core would start, then fail the
 * first time it verified a Spec. Here the pin and the code meet, and a mismatch stops the release.
 *
 *   node scripts/check-bundled-core-contract.mjs [coreDir] [--warn]
 *
 * `--warn` (a validation build) reports the mismatch and goes on; a publication fails on it.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

/** What Desktop needs of its Core; the schema matches EXPECTED_CORE_CONTRACT_SCHEMA_VERSION in server/core-compat.ts. */
export const REQUIRED_CORE_CONTRACT = Object.freeze({
  schemaVersion: '6.0',
  /** The session protocol versions Desktop speaks. */
  sessionProtocols: [1],
  /** Spec builds are verified by Core (`specrails-core runtime verify`). */
  hostVerification: 1,
})

/** What keeps a Core with this contract from building Specs with this Desktop; empty when nothing does. */
export function coreContractProblems(contract, required = REQUIRED_CORE_CONTRACT) {
  if (!contract || typeof contract !== 'object') return ['Core has no integration contract.']
  const problems = []
  const [major, minor] = String(contract.schemaVersion ?? '').split('.').map(Number)
  const [needMajor, needMinor] = required.schemaVersion.split('.').map(Number)
  if (!(major === needMajor && minor >= needMinor)) problems.push(`Its integration contract is ${contract.schemaVersion ?? 'unknown'}; this Desktop needs ${required.schemaVersion}.`)
  const sessions = contract.agentRuntime?.sessions
  const protocols = Array.isArray(sessions?.protocolVersions) ? sessions.protocolVersions : []
  if (!required.sessionProtocols.some(version => protocols.includes(version))) problems.push(`It speaks no session protocol this Desktop speaks (${required.sessionProtocols.join(', ')}).`)
  const verification = contract.agentRuntime?.hostVerification
  if (!verification || !(Number(verification.version ?? verification) >= required.hostVerification)) problems.push('It cannot verify a Spec (no hostVerification).')
  return problems
}

function main(argv) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const warn = argv.includes('--warn')
  const coreDir = path.resolve(argv.find(arg => !arg.startsWith('--')) ?? path.join(root, 'src-tauri', 'core'))
  let contract = null, version = 'unknown'
  try { contract = JSON.parse(fs.readFileSync(path.join(coreDir, 'integration-contract.json'), 'utf8')) } catch { /* reported below */ }
  try { version = JSON.parse(fs.readFileSync(path.join(coreDir, 'package.json'), 'utf8')).version ?? version } catch { /* unknown */ }
  const problems = coreContractProblems(contract)
  if (problems.length === 0) {
    console.log(`[bundled-core-contract] ✓ Core ${version} (contract ${contract.schemaVersion}) builds Specs with this Desktop`)
    return 0
  }
  const text = `The bundled Core ${version} cannot build Specs with this Desktop: ${problems.join(' ')} Publish the Core this Desktop needs and move the pin (node scripts/bump-bundled-core.mjs <version>) before releasing.`
  if (warn) { console.log(`::warning title=Bundled Core::${text}`); return 0 }
  console.error(`::error title=Bundled Core::${text}`)
  return 1
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exit(main(process.argv.slice(2)))
