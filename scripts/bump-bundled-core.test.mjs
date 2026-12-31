import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { FILES, bumpCi, bumpDocs, bumpLock, bumpRelease } from './bump-bundled-core.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8')
const SHA = 'a'.repeat(40)
const meta = (version, extra = {}) => ({
  version,
  dependencies: { '@fission-ai/openspec': '1.14.3' },
  engines: { node: '>=22.22.3' },
  bin: { 'specrails-core': 'bin/specrails-core.mjs' },
  dist: { tarball: `https://registry.npmjs.org/specrails-core/-/specrails-core-${version}.tgz`, integrity: `sha512-${version}` },
  ...extra,
})

test('moves only the specrails-core entry of the real lock when the dependencies stay the same', () => {
  const text = read(FILES.lock)
  const locked = JSON.parse(text).packages['node_modules/specrails-core']
  // The next version keeps what the locked one declares, whatever that is today.
  const same = { dependencies: locked.dependencies, engines: locked.engines, bin: locked.bin }
  const next = bumpLock(text, meta(locked.version, same), meta('99.1.0', same))
  const lock = JSON.parse(next)
  assert.equal(lock.packages[''].dependencies['specrails-core'], '99.1.0')
  assert.deepEqual(lock.packages['node_modules/specrails-core'], {
    ...JSON.parse(text).packages['node_modules/specrails-core'],
    version: '99.1.0', resolved: 'https://registry.npmjs.org/specrails-core/-/specrails-core-99.1.0.tgz', integrity: 'sha512-99.1.0',
  })
  // Nothing else in the locked tree changes.
  const strip = (raw) => { const value = JSON.parse(raw); delete value.packages['']; delete value.packages['node_modules/specrails-core']; return value }
  assert.deepEqual(strip(next), strip(text))
})

test('a Core that declares the Desktop level it needs keeps the rest of the lock', () => {
  const text = read(FILES.lock)
  const current = JSON.parse(text).packages['node_modules/specrails-core'].version
  const engines = { node: '>=22.22.3', 'specrails-desktop-level': '>=2' }
  const lock = JSON.parse(bumpLock(text, meta(current), meta('99.1.0', { engines })))
  assert.deepEqual(lock.packages['node_modules/specrails-core'].engines, engines)
  assert.throws(() => bumpLock(text, meta(current), meta('99.1.0', { engines: { node: '>=24' } })), /regenerate the whole lock/)
})

test('refuses a version whose dependencies changed, and a lock on another version', () => {
  const text = read(FILES.lock)
  const current = JSON.parse(text).packages['node_modules/specrails-core'].version
  assert.throws(() => bumpLock(text, meta(current), meta('99.1.0', { dependencies: { other: '1.0.0' } })), /regenerate the whole lock/)
  assert.throws(() => bumpLock(text, meta('0.0.1'), meta('99.1.0')), /locks specrails-core/)
})

test('moves the release, paired CI and documented pins of the real files', () => {
  assert.match(bumpRelease(read(FILES.release), '99.1.0'), /CORE_BUNDLE_VERSION: "99\.1\.0"/)
  assert.match(bumpCi(read(FILES.ci), '99.1.0', SHA), new RegExp(`ref: ${SHA} +# Core 99\\.1\\.0 release commit`))
  assert.match(bumpCi(read(FILES.mcpEval), '99.1.0', SHA, FILES.mcpEval), new RegExp(`ref: ${SHA} +# Core 99\\.1\\.0 release commit`))
  assert.match(bumpCi(`ref: ${'b'.repeat(40)}  # Core 99.0.0 staging commit`, '99.1.0', SHA), /# Core 99\.1\.0 release commit/)
  const docs = bumpDocs(read(FILES.docs), '99.1.0', SHA)
  assert.match(docs, /pins Core 99\.1\.0 in/)
  assert.match(docs, new RegExp(`immutable Core 99\\.1\\.0 release commit\\r?\\n\`${SHA}\``))
  assert.match(docs, /the commit tagged `v99\.1\.0`/)
})

test('names the pin it cannot find instead of writing a partial bump', () => {
  assert.throws(() => bumpRelease('no pin here', '99.1.0'), /CORE_BUNDLE_VERSION/)
  assert.throws(() => bumpCi('ref: main', '99.1.0', SHA), /paired Core ref/)
})
