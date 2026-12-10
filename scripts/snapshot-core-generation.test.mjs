import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { coreGeneration, GENERATIONS_DIRECTORY, renderGeneration } from './snapshot-core-generation.mjs'

const api = { type: 'runtime-api', coreVersion: '9.9.9', capabilities: { workflowDefinitions: 1, engineV2: 1 } }
const workflows = { type: 'runtime-workflows', definitionSchema: { type: 'object' }, nodeKinds: [
  { kind: 'verify', paramsSchema: { type: 'object' }, outcomes: ['pass', 'fail'], effect: 'write', requiresAI: false },
  { kind: 'assign', paramsSchema: { type: 'object', additionalProperties: false }, outcomes: ['next'], effect: 'read', requiresAI: false },
] }

test('records the version, the capabilities and each piece\'s params schema, in a stable order', () => {
  assert.deepEqual(coreGeneration(api, workflows), {
    coreVersion: '9.9.9',
    capabilities: { engineV2: 1, workflowDefinitions: 1 },
    definitionSchema: { type: 'object' },
    nodeKinds: [{ kind: 'assign', paramsSchema: { type: 'object', additionalProperties: false } }, { kind: 'verify', paramsSchema: { type: 'object' } }],
  })
  assert.deepEqual(Object.keys(coreGeneration(api, workflows).capabilities), ['engineV2', 'workflowDefinitions'])
})

test('renders one piece per line and round-trips', () => {
  const generation = coreGeneration(api, workflows)
  const text = renderGeneration(generation)
  assert.deepEqual(JSON.parse(text), generation)
  assert.equal(text.split('\n').filter(line => line.startsWith('  {"kind":')).length, 2)
  assert.ok(text.endsWith('}\n'))
})

test('refuses replies that are not a Core with a definition engine', () => {
  assert.throws(() => coreGeneration({ type: 'runtime-error' }, workflows), /runtime api/)
  assert.throws(() => coreGeneration(api, { type: 'runtime-error', message: 'Unknown command' }), /no definition engine/)
})

test('every committed generation is exactly what the script writes (never edited by hand)', () => {
  const files = readdirSync(GENERATIONS_DIRECTORY).filter(file => file.endsWith('.json'))
  assert.ok(files.length >= 1)
  for (const file of files) {
    const text = readFileSync(path.join(GENERATIONS_DIRECTORY, file), 'utf8').replace(/\r\n/g, '\n')
    const generation = JSON.parse(text)
    assert.equal(file, `core-${generation.coreVersion}.json`)
    assert.equal(text, renderGeneration(coreGeneration({ type: 'runtime-api', coreVersion: generation.coreVersion, capabilities: generation.capabilities }, { type: 'runtime-workflows', definitionSchema: generation.definitionSchema, nodeKinds: generation.nodeKinds })), file)
  }
})
