import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { collectSharedRuntimePackages, removeCollectedPackages } from './agent-runtime-package-gc'
import { configureSharedRuntimePackageCache } from './agent-runtime-package'
import { collectSharedRuntimePackagesNow, SHARED_PACKAGE_KEEP_RECENT } from './agent-runtime-package-schedule'

let root: string, cache: string
const digest = (letter: string): string => letter.repeat(64)
const NOW = Date.UTC(2026, 10, 20)
beforeEach(() => { root = fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(), 'runtime cache '))); cache = path.join(root, 'shared') })
afterEach(() => { configureSharedRuntimePackageCache(null); fs.rmSync(root, { recursive: true, force: true }) })
function file(relative: string, contents: string): string {
  const target = path.join(root, relative); fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, contents); return target
}
/** A Core build an older version retained: one directory per content digest, last used on `day` of the month. */
function build(letter: string, day: number): string {
  file(`shared/${digest(letter)}/dist/agent-runtime/cli.js`, `console.log("build ${letter}")`)
  const at = new Date(Date.UTC(2026, 10, day))
  fs.utimesSync(path.join(cache, digest(letter)), at, at)
  return digest(letter)
}
/** The pin file a saved run left next to its context: it names the build the run started with. */
function pin(pipeline: string, run: string, letter: string, where = cache): string {
  return file(`${pipeline}/${run}/desktop-runtime-package.json`, JSON.stringify({ schemaVersion: 1, packageVersion: '5.3.0', integrity: digest(letter), root: path.join(where, digest(letter)), cli: 'dist/agent-runtime/cli.js' }))
}
const kept = (): string[] => fs.readdirSync(cache).filter(name => /^[a-f0-9]{64}$/.test(name)).sort()

it('collects old Core builds, keeping the recent ones and every one a saved run still names', async () => {
  const [a, b, c, d, e] = [build('a', 1), build('b', 2), build('c', 3), build('d', 4), build('e', 5)]
  // A run of the data home still names build a; build c is named from a project's own checkout.
  pin('projects/app/worktrees/run-0/ticket-1/.specrails/pipeline', 'run-0', 'a')
  pin('projects/app/workspace/.specrails/pipeline', 'run-9', 'e')
  pin('repo/.specrails/pipeline', 'run-x', 'c')
  const options = { cache, projectsRoot: path.join(root, 'projects'), keepRecent: 2, minimumAgeMs: 3_600_000, now: NOW }
  // Without its pipeline root, build c is only protected by a pin Specrails can find.
  const dry = collectSharedRuntimePackages({ ...options, dryRun: true })
  expect(dry).toEqual({ collected: [b, c], garbage: [], referenced: [a, e] })
  expect(kept()).toEqual([a, b, c, d, e])
  const result = collectSharedRuntimePackages({ ...options, pipelineRoots: [path.join(root, 'repo/.specrails/pipeline')] })
  expect(result.collected).toEqual([b])
  expect(result.referenced).toEqual([a, c, e])
  // Collected builds are out of the cache at once, under a private name, and deleted off the lock.
  expect(kept()).toEqual([a, c, d, e])
  expect(result.garbage).toHaveLength(1)
  expect(fs.existsSync(result.garbage[0]!)).toBe(true)
  await removeCollectedPackages(result.garbage)
  expect(fs.readdirSync(cache).some(name => name.startsWith('.garbage-'))).toBe(false)
  expect(fs.readFileSync(path.join(cache, a, 'dist/agent-runtime/cli.js'), 'utf8')).toContain('build a')
  // A build used within the age floor is never collected, even when nothing names it and it is not the most recent.
  fs.rmSync(path.join(root, 'projects/app/workspace'), { recursive: true })
  const used = (name: string, agoMs: number) => { const at = new Date(NOW - agoMs); fs.utimesSync(path.join(cache, name), at, at) }
  used(e, 30_000); used(d, 60_000)
  const roots = { pipelineRoots: [path.join(root, 'repo/.specrails/pipeline')] }
  expect(collectSharedRuntimePackages({ ...options, ...roots, keepRecent: 1, dryRun: true }).collected).toEqual([])
  expect(collectSharedRuntimePackages({ ...options, ...roots, keepRecent: 1, minimumAgeMs: 0, dryRun: true }).collected).toEqual([d])
})

it('honours a recorded reference while its pin file still names the build, and forgets one that no longer does', () => {
  const [a, b, c] = [build('a', 1), build('b', 2), build('c', 3)]
  const live = pin('elsewhere/pipeline', 'run-1', 'a')
  const gone = path.join(root, 'elsewhere/pipeline/run-2/desktop-runtime-package.json')
  file(`shared/.refs/${a}/live.json`, JSON.stringify({ pinFile: live }))
  file(`shared/.refs/${b}/gone.json`, JSON.stringify({ pinFile: gone }))
  file(`shared/.refs/${b}/broken.json`, '{not json')
  const result = collectSharedRuntimePackages({ cache, keepRecent: 1, minimumAgeMs: 0, now: NOW })
  expect(result.referenced).toEqual([a])
  expect(result.collected).toEqual([b])
  expect(kept()).toEqual([a, c])
  expect(fs.existsSync(path.join(cache, '.refs', a, 'live.json'))).toBe(true)
  expect(fs.existsSync(path.join(cache, '.refs', b))).toBe(false)
})

it('does not count a pin that names a build of another cache, nor follow a linked build', () => {
  const [a, b] = [build('a', 1), build('b', 2)]
  pin('repo/.specrails/pipeline', 'run-1', 'a', path.join(root, 'another-cache'))
  const outside = file('outside/keep.txt', 'not ours')
  fs.symlinkSync(path.dirname(outside), path.join(cache, digest('f')))
  const result = collectSharedRuntimePackages({ cache, pipelineRoots: [path.join(root, 'repo/.specrails/pipeline')], keepRecent: 1, minimumAgeMs: 0, now: NOW })
  expect(result).toMatchObject({ collected: [a], referenced: [] })
  expect(kept()).toEqual([b, digest('f')])
  expect(fs.readFileSync(outside, 'utf8')).toBe('not ours')
})

it('finishes a deletion an earlier collection left half done, and leaves a fresh unpublished copy alone', async () => {
  build('a', 1)
  const garbage = path.join(cache, `.garbage-${digest('b')}-11111111-2222-3333-4444-555555555555`)
  const oldStaged = path.join(cache, '.staged-11111111-2222-3333-4444-555555555555')
  const newStaged = path.join(cache, '.staged-66666666-7777-8888-9999-000000000000')
  for (const directory of [garbage, oldStaged, newStaged]) fs.mkdirSync(directory)
  const old = new Date(NOW - 2 * 86_400_000), recent = new Date(NOW - 60_000)
  fs.utimesSync(oldStaged, old, old); fs.utimesSync(newStaged, recent, recent)
  const result = collectSharedRuntimePackages({ cache, keepRecent: 1, minimumAgeMs: 0, now: NOW })
  expect(result.collected).toEqual([])
  expect(result.garbage.sort()).toEqual([garbage, oldStaged].sort())
  await removeCollectedPackages(result.garbage)
  expect(fs.existsSync(garbage)).toBe(false)
  expect(fs.existsSync(oldStaged)).toBe(false)
  expect(fs.existsSync(newStaged)).toBe(true)
})

it('rejects unsafe bounds and answers a cache that is not there without creating it', () => {
  expect(collectSharedRuntimePackages({ cache, keepRecent: 1, minimumAgeMs: 0, now: NOW })).toEqual({ collected: [], garbage: [], referenced: [] })
  expect(fs.existsSync(cache)).toBe(false)
  build('a', 1)
  expect(() => collectSharedRuntimePackages({ cache, keepRecent: 0, minimumAgeMs: 0, now: NOW })).toThrow('keeps at least the current build')
  expect(() => collectSharedRuntimePackages({ cache, keepRecent: 1.5, minimumAgeMs: 0, now: NOW })).toThrow('keeps at least the current build')
  expect(() => collectSharedRuntimePackages({ cache, keepRecent: 1, minimumAgeMs: -1, now: NOW })).toThrow('valid age and clock')
  expect(() => collectSharedRuntimePackages({ cache, keepRecent: 1, minimumAgeMs: 0, now: Number.NaN })).toThrow('valid age and clock')
})

it('the scheduled pass collects the configured cache, says what it did, and never throws', async () => {
  const log = vi.fn()
  const input = { projectsRoot: path.join(root, 'projects'), pipelineRoots: () => [path.join(root, 'repo/.specrails/pipeline')], now: () => NOW, log }
  // No cache configured: nothing to do, nothing said.
  expect(await collectSharedRuntimePackagesNow(input)).toEqual([])
  expect(log).not.toHaveBeenCalled()
  configureSharedRuntimePackageCache(cache)
  const builds = ['a', 'b', 'c', 'd', 'e'].map((letter, index) => build(letter, index + 1))
  pin('repo/.specrails/pipeline', 'run-x', 'a')
  expect(await collectSharedRuntimePackagesNow(input)).toEqual([builds[1]])
  expect(kept()).toEqual([builds[0], ...builds.slice(5 - SHARED_PACKAGE_KEEP_RECENT)].sort())
  expect(fs.readdirSync(cache).some(name => name.startsWith('.garbage-'))).toBe(false)
  expect(log).toHaveBeenCalledWith(expect.stringContaining('collected 1 unused Core build(s)'))
  // A cache that cannot be collected is reported and tried again next time.
  configureSharedRuntimePackageCache(file('not-a-directory', ''))
  expect(await collectSharedRuntimePackagesNow(input)).toEqual([])
  expect(log).toHaveBeenLastCalledWith(expect.stringContaining('collection skipped'))
})
