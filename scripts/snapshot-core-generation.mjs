#!/usr/bin/env node
/**
 * Record what one Core release accepts, for the recipe version-skew check
 * (`server/modules/loops/runtime/loop-recipe-core-compat.ts`).
 *
 * Reads only that Core's own CLI: `runtime api` (version and capabilities) and
 * `runtime workflows list` (the definition schema and every piece's closed
 * params schema). Never written by hand: a recorded generation is evidence of
 * what a released Core validates, so the recipes can be checked against an
 * older Core without installing it.
 *
 * Usage:
 *   node scripts/snapshot-core-generation.mjs <built Core directory> [--out <directory>]
 *
 * `<built Core directory>` holds `dist/agent-runtime/cli.js`: a checkout of the
 * release tag after `npm ci && npm run build`, or an installed package.
 * Record a generation when a recipe starts to depend on something a released
 * Core lacks: the last release WITHOUT it is the one worth keeping.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const GENERATIONS_DIRECTORY = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'server/modules/loops/runtime/__fixtures__/core-generations')

/** The recorded form of one Core release, from the parsed replies of its CLI. */
export function coreGeneration(api, workflows) {
  if (api?.type !== 'runtime-api' || typeof api.coreVersion !== 'string' || !api.capabilities || typeof api.capabilities !== 'object') throw new Error('Not a Core `runtime api` reply')
  if (workflows?.type !== 'runtime-workflows' || !Array.isArray(workflows.nodeKinds) || !workflows.definitionSchema) throw new Error('Not a Core `runtime workflows list` reply (this Core has no definition engine)')
  return {
    coreVersion: api.coreVersion,
    capabilities: Object.fromEntries(Object.entries(api.capabilities).sort(([left], [right]) => left.localeCompare(right, 'en'))),
    definitionSchema: workflows.definitionSchema,
    nodeKinds: workflows.nodeKinds.map(piece => ({ kind: piece.kind, paramsSchema: piece.paramsSchema })).sort((left, right) => left.kind.localeCompare(right.kind, 'en')),
  }
}

/** One piece per line: a later release that adds a param shows up as one changed line. */
export function renderGeneration(generation) {
  return [
    '{',
    ` "coreVersion": ${JSON.stringify(generation.coreVersion)},`,
    ` "capabilities": ${JSON.stringify(generation.capabilities)},`,
    ` "definitionSchema": ${JSON.stringify(generation.definitionSchema)},`,
    ' "nodeKinds": [',
    generation.nodeKinds.map(piece => '  ' + JSON.stringify(piece)).join(',\n'),
    ' ]',
    '}',
    '',
  ].join('\n')
}

function main(argv) {
  const out = argv.indexOf('--out')
  const directory = out === -1 ? GENERATIONS_DIRECTORY : path.resolve(argv[out + 1] ?? '')
  const core = argv.find((value, index) => !value.startsWith('--') && (out === -1 || index !== out + 1))
  if (!core) throw new Error('Usage: node scripts/snapshot-core-generation.mjs <built Core directory> [--out <directory>]')
  const cli = path.join(path.resolve(core), 'dist', 'agent-runtime', 'cli.js')
  if (!existsSync(cli)) throw new Error(`No built Core at ${cli}: run its build first`)
  const run = (...args) => JSON.parse(execFileSync(process.execPath, [cli, ...args], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }).trim().split('\n').at(-1))
  const generation = coreGeneration(run('api'), run('workflows', 'list'))
  mkdirSync(directory, { recursive: true })
  const file = path.join(directory, `core-${generation.coreVersion}.json`)
  writeFileSync(file, renderGeneration(generation))
  console.log(`[snapshot-core-generation] Core ${generation.coreVersion}: ${generation.nodeKinds.length} pieces, ${Object.keys(generation.capabilities).length} capabilities -> ${path.relative(process.cwd(), file)}`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)) }
  catch (error) { console.error('[snapshot-core-generation] ' + (error instanceof Error ? error.message : String(error))); process.exit(1) }
}
