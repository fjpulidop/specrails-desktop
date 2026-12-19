/**
 * Split the paired Core acceptance suites across CI runners.
 *
 * Every `*-paired.test.ts` under server/ is discovered, plus the suites listed in
 * PAIRED_COMPANIONS, so a paired suite can never be silently left out of CI.
 * Groups are balanced by measured Windows durations (the slowest runner); unknown
 * files get a default weight and are still assigned. Each shard runs its files
 * serially and writes its own JUnit evidence.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const repository = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const portable = value => value.split(path.sep).join('/')

// Suites that only run meaningfully against the paired Core checkout (they skip without it):
// the session host it launches, host verification of a real repository, and its contract.
export const PAIRED_COMPANIONS = [
  'server/core-compat.test.ts',
  'server/modules/agent-sessions/__tests__/adapters.test.ts',
  'server/modules/harness/runtime/build-service.test.ts',
]

// Seconds on windows-latest; a suite without a measurement gets DEFAULT_WEIGHT.
export const WEIGHTS = {}
const DEFAULT_WEIGHT = 120

export function discoverPairedSuites(root = repository) {
  const paired = fs.readdirSync(path.join(root, 'server'), { recursive: true })
    .map(file => `server/${portable(String(file))}`)
    .filter(file => file.endsWith('-paired.test.ts'))
  for (const file of PAIRED_COMPANIONS) assert.ok(fs.existsSync(path.join(root, file)), `Missing paired companion ${file}`)
  return [...new Set([...paired, ...PAIRED_COMPANIONS])].sort()
}

/** Longest-processing-time-first: deterministic, every file exactly once. */
export function assignShards(files, count, weights = WEIGHTS) {
  assert.ok(Number.isInteger(count) && count >= 1, 'Invalid shard count')
  assert.ok(files.length >= count, 'More shards than paired suites')
  const weight = file => weights[file] ?? DEFAULT_WEIGHT
  const shards = Array.from({ length: count }, () => ({ files: [], weight: 0 }))
  for (const file of [...files].sort((a, b) => weight(b) - weight(a) || a.localeCompare(b))) {
    const lightest = shards.reduce((best, shard) => (shard.weight < best.weight ? shard : best))
    lightest.files.push(file)
    lightest.weight += weight(file)
  }
  return shards.map(shard => shard.files.sort())
}

function parsePart(value) {
  const match = /^(\d+)\/(\d+)$/.exec(value ?? '')
  assert.ok(match, 'Expected <part>/<count>')
  const [part, count] = [Number(match[1]), Number(match[2])]
  assert.ok(part >= 1 && part <= count, 'Shard part out of range')
  return { part, count }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, spec, junit] = process.argv.slice(2)
  assert.ok(command === 'list' || command === 'run', 'Usage: paired-core-shards.mjs list|run <part>/<count> [junit-output]')
  const { part, count } = parsePart(spec)
  const files = assignShards(discoverPairedSuites(), count)[part - 1]
  if (command === 'list') console.log(files.join('\n'))
  else {
    const reporters = junit ? ['--reporter=default', '--reporter=junit', `--outputFile.junit=${junit}`] : []
    // Paired hooks remove real Git worktrees, SQLite files and Core run trees; on
    // a loaded Windows runner that exceeded the global 20 s hook ceiling after a
    // passing test (release 2.63.0 CI). A hung hook still fails, at two minutes.
    const result = spawnSync(process.execPath, [path.join(repository, 'node_modules/vitest/vitest.mjs'), 'run', '--maxWorkers=1', '--hookTimeout=120000', ...reporters, ...files], {
      cwd: repository, stdio: 'inherit', windowsHide: true,
    })
    if (result.error) throw result.error
    process.exitCode = result.status ?? 1
  }
}
