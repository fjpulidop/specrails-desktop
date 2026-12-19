import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, symlinkSync, existsSync, realpathSync, readdirSync, readFileSync } from 'fs'
import os from 'os'
import path from 'path'
import { spawnSync } from 'child_process'

import { CoreUpdateManager, defaultNpmInstall, fetchCompatibleRelease } from './core-update-manager'
import { DESKTOP_LEVEL } from './core-package'
import { managedCoreRoot, readActiveCoreVersion, resolveCoreRuntime } from './core-runtime'

/** Where an installation from before Core stopped installing a framework recorded the Core in use (read only). */
const earlierFrameworkRoot = (home: string): string => path.join(home, '.specrails', 'framework')

/** A Core package's CLI entry: Desktop only checks that it is there (it never runs it on update). */
const FAKE_CLI = `process.exit(0)`

function writeCore(dir: string, version: string, cliBody = FAKE_CLI, engines?: Record<string, string>): void {
  mkdirSync(path.join(dir, 'dist', 'installer'), { recursive: true })
  writeFileSync(path.join(dir, 'dist', 'installer', 'cli.js'), cliBody)
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ version, ...(engines ? { engines } : {}) }))
}

/** npm install metadata (abbreviated document) for the given versions. */
function registryDocument(tags: Record<string, string>, versions: Record<string, { level?: string; deprecated?: string }>) {
  return {
    'dist-tags': tags,
    versions: Object.fromEntries(Object.entries(versions).map(([version, meta]) => [version, {
      version,
      engines: { node: '>=22.22.3', ...(meta.level ? { 'specrails-desktop-level': meta.level } : {}) },
      ...(meta.deprecated ? { deprecated: meta.deprecated } : {}),
    }])),
  }
}

function registryFetch(document: unknown, status = 200) {
  const calls: Array<{ url: string; accept: string }> = []
  const fetchImpl = (async (url: string, init?: { headers?: Record<string, string> }) => {
    calls.push({ url, accept: init?.headers?.accept ?? '' })
    return { ok: status >= 200 && status < 300, status, json: async () => document }
  }) as unknown as typeof fetch
  return { calls, fetchImpl }
}

describe('CoreUpdateManager', () => {
  let home: string
  let bundledCore: string
  let prevEnv: string | undefined

  beforeEach(() => {
    home = mkdtempSync(path.join(os.tmpdir(), 'cu-home-'))
    bundledCore = mkdtempSync(path.join(os.tmpdir(), 'cu-bundled-'))
    prevEnv = process.env.SPECRAILS_BUNDLED_CORE_PATH
  })
  afterEach(() => {
    if (prevEnv === undefined) delete process.env.SPECRAILS_BUNDLED_CORE_PATH
    else process.env.SPECRAILS_BUNDLED_CORE_PATH = prevEnv
    rmSync(home, { recursive: true, force: true })
    rmSync(bundledCore, { recursive: true, force: true })
  })

  /** Make the bundled core present (so isAvailable() is true) at `version`. */
  function bundle(version = '4.8.0'): void {
    writeCore(bundledCore, version)
    process.env.SPECRAILS_BUNDLED_CORE_PATH = bundledCore
  }

  /** npmInstall mock that stages a fake newer core into <cwd>/node_modules/specrails-core. */
  function stagingInstaller(version: string, cliBody = FAKE_CLI) {
    return (_spec: string, cwd: string): void => {
      writeCore(path.join(cwd, 'node_modules', 'specrails-core'), version, cliBody)
    }
  }

  describe('availability + status', () => {
    it('reports unavailable when no bundled core', () => {
      delete process.env.SPECRAILS_BUNDLED_CORE_PATH
      const m = new CoreUpdateManager({ home })
      expect(m.isAvailable()).toBe(false)
      const s = m.getStatus()
      expect(s.available).toBe(false)
      expect(s.bundledVersion).toBeNull()
    })

    it('falls back currentVersion to bundled when no framework/current yet', () => {
      bundle('4.8.0')
      const m = new CoreUpdateManager({ home })
      const s = m.getStatus()
      expect(s.available).toBe(true)
      expect(s.bundledVersion).toBe('4.8.0')
      expect(s.currentVersion).toBe('4.8.0')
      expect(s.updateAvailable).toBe(false)
      expect(s.latestVersion).toBeNull()
    })
  })

  describe('checkForUpdate', () => {
    it('retains the last registry result offline after a fresh manager is constructed', async () => {
      bundle('4.12.0')
      await new CoreUpdateManager({ home, fetchLatest: async () => '5.0.0' }).checkForUpdate()
      const restarted = new CoreUpdateManager({ home, fetchLatest: async () => { throw new Error('offline') } })
      await expect(restarted.checkForUpdate()).rejects.toThrow('offline')
      expect(restarted.getStatus()).toMatchObject({ currentVersion: '4.12.0', latestVersion: '5.0.0', updateAvailable: true })
    })
    it('caches the latest version and computes updateAvailable', async () => {
      bundle('4.8.0')
      const m = new CoreUpdateManager({ home, fetchLatest: async () => '4.9.0' })
      const s = await m.checkForUpdate()
      expect(s.latestVersion).toBe('4.9.0')
      expect(s.updateAvailable).toBe(true)
      expect(s.lastCheckedAt).toBeTypeOf('number')
    })

    it('does not flag an update when latest equals current', async () => {
      bundle('4.9.0')
      const m = new CoreUpdateManager({ home, fetchLatest: async () => '4.9.0' })
      const s = await m.checkForUpdate()
      expect(s.updateAvailable).toBe(false)
    })

    it('throws on an unparseable npm version', async () => {
      bundle('4.8.0')
      const m = new CoreUpdateManager({ home, fetchLatest: async () => 'not-a-version' })
      await expect(m.checkForUpdate()).rejects.toThrow(/unparseable/)
    })

    describe('default registry fetch (no injected fetchLatest)', () => {
      const realFetch = global.fetch
      afterEach(() => {
        global.fetch = realFetch
      })

      it('reads the newest compatible version from the npm registry metadata', async () => {
        bundle('4.8.0')
        global.fetch = registryFetch(registryDocument({ latest: '4.9.1' }, { '4.9.0': {}, '4.9.1': {} })).fetchImpl
        const m = new CoreUpdateManager({ home })
        const s = await m.checkForUpdate()
        expect(s.latestVersion).toBe('4.9.1')
        expect(s.updateAvailable).toBe(true)
      })

      it('throws when the registry responds non-2xx', async () => {
        bundle('4.8.0')
        global.fetch = (async () => ({ ok: false, status: 503, json: async () => ({}) })) as never
        const m = new CoreUpdateManager({ home })
        await expect(m.checkForUpdate()).rejects.toThrow(/503/)
      })

      it('throws when the registry response has no latest version', async () => {
        bundle('4.8.0')
        global.fetch = (async () => ({ ok: true, json: async () => ({}) })) as never
        const m = new CoreUpdateManager({ home })
        await expect(m.checkForUpdate()).rejects.toThrow(/no latest version/)
      })
    })
  })

  describe('release channel', () => {
    it('latest chooses the newest compatible release from one install-metadata request', async () => {
      const { calls, fetchImpl } = registryFetch(registryDocument({ latest: '6.7.0', stable: '6.6.0' }, { '6.6.0': {}, '6.7.0': {}, '6.8.0-rc.1': {} }))
      expect(await fetchCompatibleRelease('latest', { fetchImpl })).toEqual({ version: '6.7.0', distTag: 'latest', needsNewerDesktop: null })
      expect(calls).toEqual([{ url: 'https://registry.npmjs.org/specrails-core', accept: expect.stringContaining('application/vnd.npm.install-v1+json') }])
    })

    it('stable caps the choice at the stable dist-tag, and falls back to latest when Core publishes none', async () => {
      const versions = { '6.6.0': {}, '6.7.0': {} }
      expect(await fetchCompatibleRelease('stable', { fetchImpl: registryFetch(registryDocument({ latest: '6.7.0', stable: '6.6.0' }, versions)).fetchImpl }))
        .toEqual({ version: '6.6.0', distTag: 'stable', needsNewerDesktop: null })
      expect(await fetchCompatibleRelease('stable', { fetchImpl: registryFetch(registryDocument({ latest: '6.7.0' }, versions)).fetchImpl }))
        .toEqual({ version: '6.7.0', distTag: 'latest', needsNewerDesktop: null })
      await expect(fetchCompatibleRelease('stable', { fetchImpl: registryFetch({}, 503).fetchImpl })).rejects.toThrow(/503/)
    })

    it('skips a Core that needs a newer Desktop and names it, until this Desktop meets its level', async () => {
      const document = registryDocument({ latest: '6.9.0' }, { '6.7.0': { level: '>=1' }, '6.8.0': { level: '>=2' }, '6.9.0': { level: '>=3' } })
      const { fetchImpl } = registryFetch(document)
      expect(await fetchCompatibleRelease('latest', { fetchImpl, level: 1 })).toEqual({ version: '6.7.0', distTag: 'latest', needsNewerDesktop: '6.9.0' })
      expect(await fetchCompatibleRelease('latest', { fetchImpl, level: 2 })).toEqual({ version: '6.8.0', distTag: 'latest', needsNewerDesktop: '6.9.0' })
      expect(await fetchCompatibleRelease('latest', { fetchImpl, level: 3 })).toEqual({ version: '6.9.0', distTag: 'latest', needsNewerDesktop: null })
    })

    it('never chooses a deprecated version, an unreadable level or an unsupported major', async () => {
      const document = registryDocument({ latest: '8.0.0' }, { '6.7.0': {}, '6.7.1': { deprecated: 'broken: use 6.7.2' }, '6.7.2': { level: '^1' }, '8.0.0': {} })
      expect(await fetchCompatibleRelease('latest', { fetchImpl: registryFetch(document).fetchImpl, level: 9 })).toEqual({ version: '6.7.0', distTag: 'latest', needsNewerDesktop: '6.7.2' })
      await expect(fetchCompatibleRelease('latest', { fetchImpl: registryFetch(registryDocument({ latest: '6.7.0' }, { '6.7.0': { level: '>=99' } })).fetchImpl }))
        .rejects.toThrow(/No published Core works with this Desktop/)
    })

    it('reads a registry mirror from SPECRAILS_CORE_REGISTRY', async () => {
      const prev = process.env.SPECRAILS_CORE_REGISTRY
      process.env.SPECRAILS_CORE_REGISTRY = 'http://127.0.0.1:4873/'
      try {
        const { calls, fetchImpl } = registryFetch(registryDocument({ latest: '6.7.0' }, { '6.7.0': {} }))
        await fetchCompatibleRelease('latest', { fetchImpl })
        expect(calls[0].url).toBe('http://127.0.0.1:4873/specrails-core')
      } finally {
        if (prev === undefined) delete process.env.SPECRAILS_CORE_REGISTRY
        else process.env.SPECRAILS_CORE_REGISTRY = prev
      }
    })

    it('reports the channel, resolved dist-tag and fallback on status', async () => {
      bundle('6.5.0')
      const fallback = new CoreUpdateManager({ home, channel: () => 'stable', fetchLatest: async () => ({ version: '6.7.0', distTag: 'latest' }) })
      expect(await fallback.checkForUpdate()).toMatchObject({ channel: 'stable', resolvedDistTag: 'latest', channelFallback: true, latestVersion: '6.7.0', updateAvailable: true })
      const pinned = new CoreUpdateManager({ home, channel: () => 'stable', fetchLatest: async () => ({ version: '6.6.0', distTag: 'stable' }) })
      expect(await pinned.checkForUpdate()).toMatchObject({ resolvedDistTag: 'stable', channelFallback: false, latestVersion: '6.6.0' })
    })

    it('never offers a version checked for another channel', async () => {
      bundle('6.5.0')
      let channel: 'latest' | 'stable' = 'latest'
      const m = new CoreUpdateManager({ home, channel: () => channel, fetchLatest: async () => '6.7.0' })
      expect((await m.checkForUpdate()).updateAvailable).toBe(true)
      channel = 'stable'
      expect(m.getStatus()).toMatchObject({ channel: 'stable', latestVersion: null, updateAvailable: false, resolvedDistTag: null })
      expect(await m.update()).toMatchObject({ ok: false, error: expect.stringMatching(/No valid target/) })
      // The channel survives a restart with the cache.
      const restarted = new CoreUpdateManager({ home, channel: () => 'latest' })
      expect(restarted.getStatus()).toMatchObject({ latestVersion: '6.7.0', resolvedDistTag: 'latest' })
    })
  })

  it.each(['6.2.0', '8.0.0'])('offers only compatible registry updates: %s', async (latest) => {
    bundle('6.1.0')
    const manager = new CoreUpdateManager({ home, fetchLatest: async () => latest })
    expect((await manager.checkForUpdate()).updateAvailable).toBe(latest === '6.2.0')
  })

  it('offers repair of Core 6 when the Core an earlier installation recorded has no runtime', async () => {
    bundle('6.1.0')
    const root = earlierFrameworkRoot(home)
    mkdirSync(path.join(root, '6.2.0'), { recursive: true })
    symlinkSync('6.2.0', path.join(root, 'current'))
    const manager = new CoreUpdateManager({ home, fetchLatest: async () => '6.2.0', npmInstall: stagingInstaller('6.2.0') })
    expect(await manager.checkForUpdate()).toMatchObject({ updateAvailable: true, runtimeVersion: null })
    expect(await manager.update()).toMatchObject({ ok: true, version: '6.2.0' })
    expect(manager.getStatus()).toMatchObject({ updateAvailable: false, runtimeVersion: '6.2.0', runtimeError: null })
  })

  describe('Desktop level', () => {
    it('reports the level and a Core that needs a newer Desktop, across a restart of the same Desktop', async () => {
      bundle('6.5.0')
      const m = new CoreUpdateManager({ home, fetchLatest: async () => ({ version: '6.7.0', distTag: 'latest', needsNewerDesktop: '6.9.0' }) })
      expect(await m.checkForUpdate()).toMatchObject({ desktopLevel: DESKTOP_LEVEL, latestVersion: '6.7.0', needsNewerDesktop: '6.9.0', updateAvailable: true })
      expect(new CoreUpdateManager({ home }).getStatus().needsNewerDesktop).toBe('6.9.0')
      // A check made by a Desktop of another level says nothing about this one.
      const file = path.join(managedCoreRoot(home), 'update-status.json')
      writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), desktopLevel: DESKTOP_LEVEL - 1 }))
      expect(new CoreUpdateManager({ home }).getStatus().needsNewerDesktop).toBeNull()
    })

    it('never activates a downloaded Core that needs a newer Desktop, however it was requested', async () => {
      bundle('6.5.0')
      const m = new CoreUpdateManager({
        home,
        npmInstall: (_spec, cwd) => writeCore(path.join(cwd, 'node_modules', 'specrails-core'), '6.9.0', FAKE_CLI, { node: '>=22', 'specrails-desktop-level': `>=${DESKTOP_LEVEL + 1}` }),
      })
      const result = await m.update('6.9.0')
      expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/needs a newer Specrails Desktop/) })
      // The reason stays readable after the request (API and MCP callers see no progress events).
      expect(m.getStatus().lastError).toMatch(/needs a newer Specrails Desktop/)
      expect(readActiveCoreVersion(home)).not.toBe('6.9.0')
      expect(existsSync(path.join(managedCoreRoot(home), '6.9.0'))).toBe(false)
    })
  })

  describe('automatic updates', () => {
    const stops: Array<() => void> = []
    afterEach(() => { while (stops.length) stops.pop()?.() })

    function autoManager(opts: { latest?: string; fetchLatest?: () => Promise<string>; busy?: () => boolean; enabled?: () => boolean; install?: string }) {
      let fetches = 0
      const m = new CoreUpdateManager({
        home,
        fetchLatest: async () => { fetches++; return opts.fetchLatest ? opts.fetchLatest() : opts.latest ?? '6.6.0' },
        npmInstall: stagingInstaller(opts.install ?? opts.latest ?? '6.6.0'),
      })
      // Timers far away: each test drives the passes itself.
      stops.push(m.startAutoUpdates({ enabled: opts.enabled ?? (() => true), busy: opts.busy ?? (() => false), firstCheckMs: 1e8, checkEveryMs: 1e8, idleRetryMs: 1e8 }))
      return { m, fetches: () => fetches }
    }

    it('checks the registry and installs the newest compatible Core when nothing runs', async () => {
      bundle('6.5.0')
      const { m } = autoManager({ latest: '6.6.0' })
      expect(m.getStatus().autoUpdate).toMatchObject({ enabled: true, active: true, inactiveReason: null })
      expect(await m.autoUpdatePass()).toBe('updated')
      expect(readActiveCoreVersion(home)).toBe('6.6.0')
      expect(m.getStatus()).toMatchObject({ updateAvailable: false, autoUpdate: { waitingForIdle: false, lastError: null } })
    })

    it('waits while work is running and installs at the first quiet pass, without asking the registry again', async () => {
      bundle('6.5.0')
      let busy = true
      const { m, fetches } = autoManager({ latest: '6.6.0', busy: () => busy })
      expect(await m.autoUpdatePass()).toBe('waiting')
      expect(m.getStatus().autoUpdate.waitingForIdle).toBe(true)
      expect(readActiveCoreVersion(home)).not.toBe('6.6.0')
      busy = false
      expect(await m.autoUpdatePass()).toBe('updated')
      expect(fetches()).toBe(1)
      expect(m.getStatus().autoUpdate.waitingForIdle).toBe(false)
    })

    it('does nothing while turned off, and resumes when turned back on', async () => {
      bundle('6.5.0')
      let enabled = false
      const { m, fetches } = autoManager({ latest: '6.6.0', enabled: () => enabled })
      expect(await m.autoUpdatePass()).toBe('disabled')
      expect(fetches()).toBe(0)
      expect(m.getStatus().autoUpdate.enabled).toBe(false)
      enabled = true
      expect(await m.autoUpdatePass()).toBe('updated')
    })

    it('keeps the installed Core and reports why when the registry cannot be read', async () => {
      bundle('6.5.0')
      const { m } = autoManager({ fetchLatest: async () => { throw new Error('getaddrinfo ENOTFOUND registry.npmjs.org') } })
      expect(await m.autoUpdatePass()).toBe('failed')
      expect(m.getStatus().autoUpdate.lastError).toMatch(/Could not check for Core updates: getaddrinfo ENOTFOUND/)
      expect(m.getStatus().currentVersion).toBe('6.5.0')
    })

    it('reports a failed automatic update and clears it once Core is current', async () => {
      bundle('6.5.0')
      let latest = '6.6.0'
      const { m } = autoManager({ fetchLatest: async () => latest, install: '6.6.1' })
      expect(await m.autoUpdatePass()).toBe('failed')
      expect(m.getStatus().autoUpdate.lastError).toMatch(/does not match requested 6.6.0/)
      latest = '6.5.0'
      // The next scheduled pass re-checks the registry (its cadence has elapsed).
      vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 2e9)
      try { expect(await m.autoUpdatePass()).toBe('current') } finally { vi.restoreAllMocks() }
      expect(m.getStatus().autoUpdate.lastError).toBeNull()
    })

    it('stops on request and says why it does not run in other builds', async () => {
      bundle('6.5.0')
      const m = new CoreUpdateManager({ home, fetchLatest: async () => '6.6.0' })
      m.setAutoUpdateInactive('developer-core', () => true)
      expect(m.getStatus().autoUpdate).toMatchObject({ enabled: true, active: false, inactiveReason: 'developer-core' })
      const stop = m.startAutoUpdates({ enabled: () => true, busy: () => false, firstCheckMs: 1e8 })
      expect(m.getStatus().autoUpdate.active).toBe(true)
      stop()
      expect(m.getStatus().autoUpdate.active).toBe(false)
      expect(await m.autoUpdatePass()).toBe('disabled')
    })
  })

  describe('update', () => {
    it('installs the newer Core, makes it the Core in use and broadcasts progress, writing nothing else', async () => {
      bundle('4.8.0')
      const events: Array<Record<string, unknown>> = []
      const m = new CoreUpdateManager({
        home,
        broadcast: (msg) => events.push(msg as Record<string, unknown>),
        fetchLatest: async () => '4.9.0',
        npmInstall: stagingInstaller('4.9.0'),
      })
      await m.checkForUpdate()
      const res = await m.update()
      expect(res).toEqual({ ok: true, version: '4.9.0' })
      expect(readActiveCoreVersion(home)).toBe('4.9.0')
      expect(resolveCoreRuntime(home)).toMatchObject({ version: '4.9.0', source: 'managed' })
      // No framework is materialized under the Specrails home any more.
      expect(existsSync(earlierFrameworkRoot(home))).toBe(false)
      const phases = events.filter((e) => e.type === 'core_update.progress').map((e) => e.phase)
      expect(phases).toEqual(['downloading', 'done'])
      expect(events.some((e) => e.type === 'framework.updated')).toBe(false)
    })

    it('keeps the full runtime across a real Node restart', async () => {
      bundle('4.12.0')
      const statuses: boolean[] = []
      const manager = new CoreUpdateManager({
        home,
        npmInstall: (spec, cwd) => {
          stagingInstaller('5.0.0', `require('retained-dependency');\n${FAKE_CLI}`)(spec, cwd)
          const dependency = path.join(cwd, 'node_modules', 'retained-dependency')
          mkdirSync(dependency, { recursive: true })
          writeFileSync(path.join(dependency, 'index.js'), 'module.exports = true')
        },
        broadcast: event => { if (event.type === 'core_update.progress' && event.phase === 'done') statuses.push(manager.getStatus().updating) },
      })
      expect(await manager.update('5.0.0')).toEqual({ ok: true, version: '5.0.0' })
      expect(statuses).toEqual([false])
      const entry = path.resolve('server/core-runtime.ts')
      const script = `const { resolveCoreRuntime } = require(${JSON.stringify(entry)}); const home=${JSON.stringify(home)}; const runtime=resolveCoreRuntime(home); process.stdout.write(JSON.stringify({runtime}));`
      const child = spawnSync(process.execPath, ['--import', 'tsx', '-e', script], {
        encoding: 'utf8', timeout: 20_000,
        env: { ...process.env, SPECRAILS_BUNDLED_CORE_PATH: bundledCore, SPECRAILS_CORE_BIN: '', SPECRAILS_REGISTRY_HOME: home },
      })
      expect(child.status, child.stderr).toBe(0)
      const result = JSON.parse(child.stdout)
      expect(result.runtime).toMatchObject({ version: '5.0.0', source: 'managed' })
      expect(existsSync(path.join(managedCoreRoot(home), '5.0.0', 'node_modules', 'retained-dependency', 'index.js'))).toBe(true)
      expect(new CoreUpdateManager({ home }).getStatus()).toMatchObject({ currentVersion: '5.0.0', runtimeVersion: '5.0.0', runtimeSource: 'managed', bundledVersion: '4.12.0' })
    })

    it('does not publish a downloaded package with the wrong version', async () => {
      bundle('4.12.0')
      const manager = new CoreUpdateManager({ home, npmInstall: stagingInstaller('5.1.0') })
      expect(await manager.update('5.0.0')).toMatchObject({ ok: false, error: expect.stringMatching(/does not match/) })
      expect(resolveCoreRuntime(home)?.version).toBe('4.12.0')
      expect(readActiveCoreVersion(home)).toBeNull()
    })
    it('repairs an incomplete retained package automatically while retaining its old contents', async () => {
      bundle('4.12.0')
      const destination = path.join(managedCoreRoot(home), '5.0.0')
      mkdirSync(destination, { recursive: true })
      writeFileSync(path.join(destination, 'previous-evidence.txt'), 'retain this failed stage')
      const manager = new CoreUpdateManager({ home, npmInstall: stagingInstaller('5.0.0') })
      expect(await manager.update('5.0.0')).toEqual({ ok: true, version: '5.0.0' })
      const backup = readdirSync(managedCoreRoot(home)).find(name => name.startsWith('.previous-5.0.0-'))!
      expect(readFileSync(path.join(managedCoreRoot(home), backup, 'installation', 'previous-evidence.txt'), 'utf8')).toBe('retain this failed stage')
    })
    it('activates the Core even when the registry cache cannot be written', async () => {
      bundle('4.12.0')
      mkdirSync(path.join(managedCoreRoot(home), 'update-status.json'), { recursive: true })
      const manager = new CoreUpdateManager({ home, npmInstall: stagingInstaller('5.0.0') })
      expect(await manager.update('5.0.0')).toEqual({ ok: true, version: '5.0.0' })
      expect(readActiveCoreVersion(home)).toBe('5.0.0')
    })
    it('does not replace a newer registry-latest result with the explicitly installed version', async () => {
      bundle('4.12.0')
      const manager = new CoreUpdateManager({ home, npmInstall: stagingInstaller('5.0.0'), fetchLatest: async () => '5.1.0' })
      await manager.checkForUpdate()
      const checkedAt = manager.getStatus().lastCheckedAt
      expect((await manager.update('5.0.0')).ok).toBe(true)
      expect(manager.getStatus()).toMatchObject({ latestVersion: '5.1.0', currentVersion: '5.0.0', updateAvailable: true, lastCheckedAt: checkedAt })
    })

    it('reinstalls a retained package offline, and never touches a project', async () => {
      bundle('4.12.0')
      const project = mkdtempSync(path.join(os.tmpdir(), 'cu-project-'))
      try {
        expect(await new CoreUpdateManager({ home, npmInstall: stagingInstaller('5.0.0') }).update('5.0.0')).toEqual({ ok: true, version: '5.0.0' })
        // Repair of a broken active package (here: its pointer rewound) works without the network.
        writeFileSync(path.join(managedCoreRoot(home), 'current.json'), JSON.stringify({ version: '4.12.0' }))
        const restarted = new CoreUpdateManager({ home, npmInstall: () => { throw new Error('network must not be used for repair') } })
        expect(await restarted.update('5.0.0')).toEqual({ ok: true, version: '5.0.0' })
        expect(readdirSync(project)).toEqual([])
      } finally {
        rmSync(project, { recursive: true, force: true })
      }
    })

    it('stages the download under a fully realpathed tmp dir (symlinked macOS /var/folders)', async () => {
      // The staged package is compared by its real path, so the staging dir
      // must already be symlink-free.
      bundle('4.8.0')
      let stagedCwd = ''
      let stagedReal = ''
      const m = new CoreUpdateManager({
        home,
        fetchLatest: async () => '4.9.0',
        npmInstall: (spec, cwd) => {
          stagedCwd = cwd
          stagedReal = realpathSync(cwd) // while the dir still exists
          stagingInstaller('4.9.0')(spec, cwd)
        },
      })
      await m.checkForUpdate()
      const res = await m.update()
      expect(res.ok).toBe(true)
      expect(stagedCwd).not.toBe('')
      expect(stagedCwd).toBe(stagedReal)
    })

    it('rejects when unavailable (no bundled core)', async () => {
      delete process.env.SPECRAILS_BUNDLED_CORE_PATH
      const m = new CoreUpdateManager({ home, npmInstall: stagingInstaller('4.9.0') })
      const res = await m.update('4.9.0')
      expect(res.ok).toBe(false)
      expect(res.error).toMatch(/unavailable/i)
    })

    it('surfaces an async npm install failure (e.g. timeout) as a failed result and releases the update slot', async () => {
      bundle('4.8.0')
      const m = new CoreUpdateManager({ home, npmInstall: async () => { throw new Error('npm install timed out after 180 s') } })
      const res = await m.update('4.9.0')
      expect(res).toEqual({ ok: false, error: 'npm install timed out after 180 s' })
      expect(readActiveCoreVersion(home)).toBeNull()
      // Not stuck in "updating": a retry runs again.
      expect((await m.update('4.9.0')).error).not.toMatch(/already in progress/)
    })

    it('rejects when there is no valid target version', async () => {
      bundle('4.8.0')
      const m = new CoreUpdateManager({ home })
      const res = await m.update()
      expect(res.ok).toBe(false)
      expect(res.error).toMatch(/valid target/i)
    })

    it('rejects a target that is not newer than current', async () => {
      bundle('5.0.0')
      // An earlier installation recorded 5.0.0 as the Core in use.
      const fw = earlierFrameworkRoot(home)
      mkdirSync(path.join(fw, '5.0.0'), { recursive: true })
      symlinkSync('5.0.0', path.join(fw, 'current'))
      const m = new CoreUpdateManager({ home, npmInstall: stagingInstaller('4.0.0') })
      const res = await m.update('4.0.0')
      expect(res.ok).toBe(false)
      expect(res.error).toMatch(/not newer/i)
    })

    it('fails when the staged core is not a usable package (no cli.js)', async () => {
      bundle('4.8.0')
      const m = new CoreUpdateManager({
        home,
        // installer that produces an empty node_modules/specrails-core (no dist).
        npmInstall: (_s, cwd) => mkdirSync(path.join(cwd, 'node_modules', 'specrails-core'), { recursive: true }),
      })
      const res = await m.update('4.9.0')
      expect(res.ok).toBe(false)
      expect(res.error).toMatch(/not usable/)
    })
  })
})

describe('defaultNpmInstall (non-blocking)', () => {
  let cwd: string
  beforeEach(() => { cwd = mkdtempSync(path.join(os.tmpdir(), 'npm-install-')) })
  afterEach(() => { rmSync(cwd, { recursive: true, force: true }) })
  const node = process.execPath

  it('writes the isolated package.json and resolves when the installer exits 0, without blocking the loop', async () => {
    let ticks = 0
    const timer = setInterval(() => { ticks += 1 }, 10)
    try {
      await defaultNpmInstall('specrails-core@9.9.9', cwd, { command: node, args: ['-e', 'setTimeout(() => process.exit(0), 300)'] })
    } finally { clearInterval(timer) }
    expect(JSON.parse(readFileSync(path.join(cwd, 'package.json'), 'utf8')).name).toBe('core-update-stage')
    expect(ticks).toBeGreaterThan(5)
  })

  it('rejects with the installer stderr on failure', async () => {
    await expect(defaultNpmInstall('x@1.0.0', cwd, { command: node, args: ['-e', 'process.stderr.write("E404 not found"); process.exit(1)'] }))
      .rejects.toThrow(/exited with 1: E404 not found/)
  })

  it('kills the installer and rejects on timeout', async () => {
    const started = Date.now()
    await expect(defaultNpmInstall('x@1.0.0', cwd, { command: node, args: ['-e', 'setTimeout(() => {}, 60000)'], timeoutMs: 200 }))
      .rejects.toThrow(/timed out/)
    expect(Date.now() - started).toBeLessThan(5_000)
  })
})
