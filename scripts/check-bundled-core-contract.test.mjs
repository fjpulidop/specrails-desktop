import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { coreContractProblems, REQUIRED_CORE_CONTRACT } from './check-bundled-core-contract.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const contract = (overrides = {}) => ({
  schemaVersion: '6.1',
  agentRuntime: { sessions: { protocolVersions: [1] }, hostVerification: { version: 1 } },
  ...overrides,
})

test('a Core with contract 6.1, sessions and host verification builds Specs; a later minor does too', () => {
  assert.deepEqual(coreContractProblems(contract()), [])
  assert.deepEqual(coreContractProblems(contract({ schemaVersion: '6.3' })), [])
})

test('an earlier minor is refused: an installer never brings an older Core than the one Desktop is paired with', () => {
  assert.deepEqual(coreContractProblems(contract({ schemaVersion: '6.0' })), ['Its integration contract is 6.0; this Desktop needs 6.1.'])
})

test('the Core published before the harness is refused, with every reason', () => {
  const problems = coreContractProblems({ schemaVersion: '5.23', agentRuntime: { sessions: { protocolVersions: [1] } } })
  assert.equal(problems.length, 2)
  assert.match(problems[0], /5\.23; this Desktop needs 6\.1/)
  assert.match(problems[1], /cannot verify a Spec/)
})

test('another major, an unknown session protocol or no contract at all is refused', () => {
  assert.match(coreContractProblems(contract({ schemaVersion: '7.0' }))[0], /7\.0; this Desktop needs 6\.1/)
  assert.match(coreContractProblems(contract({ agentRuntime: { sessions: { protocolVersions: [2] }, hostVerification: { version: 1 } } }))[0], /no session protocol/)
  assert.deepEqual(coreContractProblems(null), ['Core has no integration contract.'])
})

test('it asks of Core what Desktop expects of it', () => {
  const compat = fs.readFileSync(path.join(root, 'server', 'core-compat.ts'), 'utf8')
  assert.equal(compat.match(/EXPECTED_CORE_CONTRACT_SCHEMA_VERSION = '([^']+)'/)?.[1], REQUIRED_CORE_CONTRACT.schemaVersion)
})

test('every release build checks its bundled Core right after assembling it, strictly unless it only validates', () => {
  // A Windows checkout ends lines with CRLF.
  const workflow = fs.readFileSync(path.join(root, '.github', 'workflows', 'desktop-release.yml'), 'utf8').replace(/\r\n/g, '\n')
  const assemblies = workflow.match(/run: node scripts\/assemble-bundled-core\.mjs "\$\{CORE_BUNDLE_VERSION\}"\n/g) ?? []
  const checks = workflow.match(/run: node scripts\/assemble-bundled-core\.mjs "\$\{CORE_BUNDLE_VERSION\}"\n\n {6}- name: Check the bundled Core builds Specs with this Desktop[^\n]*\n(?: {8}shell: bash\n)? {8}run: node scripts\/check-bundled-core-contract\.mjs src-tauri\/core \$\{\{ inputs\.validation_only == true && '--warn' \|\| '' \}\}\n/g) ?? []
  assert.equal(assemblies.length, 3)
  assert.equal(checks.length, assemblies.length)
})
