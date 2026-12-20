import { afterEach, beforeEach, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { configureSharedRuntimePackageCache, runtimeEntryFingerprint, sharedRuntimePackageCache } from './agent-runtime-package'

let root: string
beforeEach(() => { root = fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(), 'runtime package '))) })
afterEach(() => { configureSharedRuntimePackageCache(null); fs.rmSync(root, { recursive: true, force: true }) })
function file(relative: string, contents: string): string {
  const target = path.join(root, relative); fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, contents); return target
}
function fixture(): string {
  file('active/package.json', JSON.stringify({ name: 'specrails-core', version: '5.3.0', dependencies: { fixture: '1' } }))
  file('active/schemas/contract.json', '{"a":1}')
  file('active/node_modules/fixture/index.js', 'module.exports="dependency"')
  file('active/README.md', 'Core')
  return file('active/dist/agent-runtime/cli.js', 'console.log(require("fixture"))')
}

it('identifies a Core package by its content: a same-length edit with preserved timestamps is another package', () => {
  const cli = fixture()
  const before = runtimeEntryFingerprint(cli), stat = fs.statSync(cli)
  expect(before).toMatch(/^[a-f0-9]{64}$/)
  expect(runtimeEntryFingerprint(cli)).toBe(before)
  fs.writeFileSync(cli, 'console.log(require("fixturX"))'); fs.utimesSync(cli, stat.atime, stat.mtime)
  expect(runtimeEntryFingerprint(cli)).not.toBe(before)
  fs.writeFileSync(cli, 'console.log(require("fixture"))')
  expect(runtimeEntryFingerprint(cli)).toBe(before)
  // Any shipped file of the package counts, not only the CLI.
  fs.writeFileSync(path.join(root, 'active/schemas/contract.json'), '{"a":2}')
  expect(runtimeEntryFingerprint(cli)).not.toBe(before)
  fs.writeFileSync(path.join(root, 'active/schemas/contract.json'), '{"a":1}')
  // What the package does not ship (its installed dependencies, its documents) is not its identity.
  fs.writeFileSync(path.join(root, 'active/node_modules/fixture/index.js'), 'module.exports="another"')
  fs.writeFileSync(path.join(root, 'active/README.md'), 'Core, edited')
  expect(runtimeEntryFingerprint(cli)).toBe(before)
})

it('identifies a CLI that belongs to no Core package by its own bytes', () => {
  const cli = file('loose/cli.js', 'console.log(1)')
  const before = runtimeEntryFingerprint(cli)
  expect(runtimeEntryFingerprint(file('other/cli.js', 'console.log(1)'))).toBe(before)
  fs.writeFileSync(cli, 'console.log(2)')
  expect(runtimeEntryFingerprint(cli)).not.toBe(before)
})

it('refuses a package that ships a symbolic link instead of following it', () => {
  const cli = fixture()
  fs.symlinkSync(path.join(root, 'active/README.md'), path.join(root, 'active/dist/linked.md'))
  expect(() => runtimeEntryFingerprint(cli)).toThrow('symbolic link')
})

it('remembers where older versions kept their Core builds, as an absolute path', () => {
  expect(sharedRuntimePackageCache()).toBeNull()
  configureSharedRuntimePackageCache(path.join(root, 'nested', '..', 'cache'))
  expect(sharedRuntimePackageCache()).toBe(path.join(root, 'cache'))
  configureSharedRuntimePackageCache(null)
  expect(sharedRuntimePackageCache()).toBeNull()
})
