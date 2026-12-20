import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chooseCompatibleCore, coreLevel, readDesktopLevel, readSupportedMajors } from './resolve-compatible-core.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const source = fs.readFileSync(path.join(root, 'server/core-package.ts'), 'utf8')
const level = (n) => ({ engines: { node: '>=22.22.3', 'specrails-desktop-level': `>=${n}` } })
const doc = (latest, versions) => ({ 'dist-tags': { latest }, versions })

test('reads the Desktop level and supported majors from the server source', () => {
  assert.ok(readDesktopLevel(source) >= 1)
  assert.ok(readSupportedMajors(source).includes(6))
  assert.throws(() => readDesktopLevel('export const OTHER = 1'), /DESKTOP_LEVEL/)
})

test('a Core without the level fits every Desktop; an unreadable level fits none', () => {
  assert.equal(coreLevel(undefined), 0)
  assert.equal(coreLevel({ node: '>=22' }), 0)
  assert.equal(coreLevel({ 'specrails-desktop-level': '>= 3' }), 3)
  assert.equal(coreLevel({ 'specrails-desktop-level': '^3' }), null)
})

test('chooses the newest compatible release up to latest and names what needs a newer Desktop', () => {
  const versions = {
    '6.14.0': {}, '6.15.0': level(1), '6.16.0': level(2), '6.17.0-rc.1': level(1),
    '6.15.1': { ...level(1), deprecated: 'broken' }, '7.0.0': level(1), '6.18.0': level(1),
  }
  assert.deepEqual(chooseCompatibleCore(doc('6.16.0', versions), { level: 1, majors: [4, 5, 6] }), { version: '6.15.0', needsNewerDesktop: '6.16.0' })
  assert.deepEqual(chooseCompatibleCore(doc('6.16.0', versions), { level: 2, majors: [4, 5, 6] }), { version: '6.16.0', needsNewerDesktop: null })
  // latest caps the choice even when a newer version exists; an unsupported major is never chosen.
  assert.deepEqual(chooseCompatibleCore(doc('7.0.0', versions), { level: 2, majors: [4, 5, 6] }), { version: '6.18.0', needsNewerDesktop: null })
  assert.throws(() => chooseCompatibleCore(doc('6.16.0', { '6.16.0': level(9) }), { level: 1, majors: [6] }), /No published Core/)
})
