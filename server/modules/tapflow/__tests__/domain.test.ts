import { TAPFLOW_PINNED_FILES } from '../adapters/pinned'
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  deriveStatus, EMPTY_TAPFLOW_STATE, installerScript, isTapflowServiceCommand, nodeMajor, platformIssue,
  serviceEnvironment, tapflowConfig, tapflowResourceRoots, TAPFLOW_VERSION, type TapflowObservation,
} from '../domain'

const mac = { platform: 'darwin' as const, arch: 'arm64' }
const observe = (over: Partial<TapflowObservation> = {}): TapflowObservation => ({
  host: mac, stored: { ...EMPTY_TAPFLOW_STATE }, managedInstallPresent: false, externalInstall: false, installing: null,
  supervised: 'none', relayAnswering: false, externalProcessRunning: false, lastIssue: null, ...over,
})

describe('platform eligibility', () => {
  it('accepts only macOS on Apple Silicon, saying why otherwise', () => {
    expect(platformIssue(mac)).toBeNull()
    expect(platformIssue({ platform: 'darwin', arch: 'x64' })?.detail).toContain('Intel')
    expect(platformIssue({ platform: 'win32', arch: 'x64' })?.code).toBe('unsupported-platform')
    expect(platformIssue({ platform: 'linux', arch: 'arm64' })?.code).toBe('unsupported-platform')
  })
})

describe('deriveStatus', () => {
  it('is not installed and inactive by default, with the per-platform requirements', () => {
    const status = deriveStatus(observe())
    expect(status).toMatchObject({ phase: 'not-installed', managed: false, version: null, issue: null })
    expect(status.requirements.ios).toContain('Xcode 26 or 27')
    expect(status.requirements.android).toContain('Apple Silicon')
  })

  it('reports unsupported first, whatever else is observed', () => {
    expect(deriveStatus(observe({ host: { platform: 'win32', arch: 'x64' }, managedInstallPresent: true, relayAnswering: true })).phase).toBe('unsupported')
  })

  it('walks installing → installed (inactive) → starting → running for a managed install', () => {
    const stored = { ...EMPTY_TAPFLOW_STATE, installedVersion: TAPFLOW_VERSION }
    expect(deriveStatus(observe({ installing: { sessionId: 's1' } }))).toMatchObject({ phase: 'installing', installerSessionId: 's1' })
    expect(deriveStatus(observe({ stored, managedInstallPresent: true }))).toMatchObject({ phase: 'installed', managed: true, version: TAPFLOW_VERSION })
    expect(deriveStatus(observe({ stored, managedInstallPresent: true, supervised: 'alive' })).phase).toBe('starting')
    expect(deriveStatus(observe({ stored, managedInstallPresent: true, supervised: 'alive', relayAnswering: true })).phase).toBe('running')
  })

  it('shows a Tapflow Specrails did not start as running-external', () => {
    expect(deriveStatus(observe({ relayAnswering: true })).phase).toBe('running-external')
    expect(deriveStatus(observe({ externalInstall: true, externalProcessRunning: true })).phase).toBe('running-external')
  })

  it('shows an install the person made as installed but not managed, and keeps the last issue', () => {
    const issue = { code: 'service-exited' as const, detail: 'Tapflow exited with code 1.' }
    expect(deriveStatus(observe({ externalInstall: true, lastIssue: issue }))).toMatchObject({ phase: 'installed', managed: false, issue })
  })
})

describe('service configuration', () => {
  it('writes the config Specrails needs instead of running tapflow init', () => {
    expect(tapflowConfig(4310)).toEqual({ local: { port: 4310 }, agent: { lean: true } })
  })

  it('runs the lightest profile, loopback-only through the preload, with its Node first on PATH', () => {
    const env = serviceEnvironment({ home: '/t/home', port: 4310, preloadPath: '/t/a b/loopback.cjs', nodeBinDir: '/n/bin', basePath: '/usr/bin:/bin' })
    expect(env).toMatchObject({ TAPFLOW_HOME: '/t/home', TAPFLOW_PORT: '4310', TAPFLOW_LEAN: 'on', TAPFLOW_AUDIO: 'off', TAPFLOW_ALLOW_DISPLAY_SLEEP: '1', TAPFLOW_MAX_AUTOMATED_DEVICES: '2' })
    expect(env.NODE_OPTIONS).toBe('--require "/t/a b/loopback.cjs"')
    expect(env.PATH).toBe('/n/bin:/usr/bin:/bin')
    // Admission at 90 % (Tapflow's 80 % refused sessions on a 16 GB Mac right after a build); the person's value wins.
    expect(env.TAPFLOW_RESOURCE_THRESHOLD_PERCENT).toBe('90')
    expect(serviceEnvironment({ home: '/t', port: 1, preloadPath: '/p', nodeBinDir: '/n', basePath: '/usr/bin', resourceThreshold: '75' }).TAPFLOW_RESOURCE_THRESHOLD_PERCENT).toBe('75')
  })

  it('[spec:tapflow-large-builds/large-app-delivery] accepts builds up to 2 GiB unless the person set a limit', () => {
    const base = { home: '/t', port: 1, preloadPath: '/p', nodeBinDir: '/n', basePath: '/usr/bin' }
    expect(serviceEnvironment(base).TAPFLOW_MAX_BUILD_BYTES).toBe('2147483648')
    expect(serviceEnvironment({ ...base, maxBuildBytes: '4294967296' }).TAPFLOW_MAX_BUILD_BYTES).toBe('4294967296')
    for (const bad of ['', 'big', '0', '-5']) expect(serviceEnvironment({ ...base, maxBuildBytes: bad }).TAPFLOW_MAX_BUILD_BYTES).toBe('2147483648')
  })

  it('puts the Android SDK tools on the PATH and sets ANDROID_HOME, so Tapflow registers its Android agent', async () => {
    const { androidSdkCandidates } = await import('../domain')
    const env = serviceEnvironment({ home: '/t/home', port: 4310, preloadPath: '/t/l.cjs', nodeBinDir: '/n/bin', basePath: '/usr/bin', androidSdk: '/u/Library/Android/sdk' })
    expect(env.PATH).toBe('/n/bin:/u/Library/Android/sdk/platform-tools:/u/Library/Android/sdk/emulator:/usr/bin')
    expect(env.ANDROID_HOME).toBe('/u/Library/Android/sdk')
    expect(serviceEnvironment({ home: '/t', port: 1, preloadPath: '/p', nodeBinDir: '/n', basePath: '/usr/bin' }).ANDROID_HOME).toBeUndefined()
    expect(androidSdkCandidates({ ANDROID_HOME: '/a', ANDROID_SDK_ROOT: ' ' }, '/u')).toEqual(['/a', '/u/Library/Android/sdk'])
  })

  it('gives a worktree Gradle build the SDK and JDK, never over the person\'s own variables', async () => {
    const { androidBuildEnvironment } = await import('../domain')
    expect(androidBuildEnvironment({}, { sdk: '/sdk', jdk: '/jdk' })).toEqual({ ANDROID_HOME: '/sdk', JAVA_HOME: '/jdk' })
    expect(androidBuildEnvironment({ ANDROID_SDK_ROOT: '/mine', JAVA_HOME: '/myjdk' }, { sdk: '/sdk', jdk: '/jdk' })).toEqual({})
    expect(androidBuildEnvironment({}, { sdk: null, jdk: null })).toEqual({})
  })

  it('installs the pinned tree with the given Node and npm (npm ci), then runs tapflow setup, quoting every path', () => {
    const script = installerScript({ nodePath: "/Apps/Spec rails/node", npmCli: '/n/npm-cli.js', toolsDir: "/h/o'k/tools", tapflowCli: '/h/tools/tapflow.js', home: '/h/tools/home' })
    expect(script.split('\n')[0]).toBe('set -e')
    expect(script).toContain(`'/Apps/Spec rails/node' '/n/npm-cli.js' ci --prefix '/h/o'\\''k/tools' --no-audit --no-fund`)
    // Never a resolving install: that would pick newer dependencies than the reviewed lockfile.
    expect(script).not.toMatch(/npm-cli\.js' (install|i) /)
    expect(script).toContain("TAPFLOW_HOME='/h/tools/home' '/Apps/Spec rails/node' '/h/tools/tapflow.js' setup")
    expect(script.indexOf(' ci --prefix')).toBeLessThan(script.indexOf(' setup'))
  })

  it('builds the native module for Specrails\' Node even when the login profile puts another node first', () => {
    const script = installerScript({ nodePath: '/Apps/Specrails/node/bin/node', npmCli: '/n/npm-cli.js', toolsDir: '/t', tapflowCli: '/t/tapflow.js', home: '/t/home' })
    const lines = script.split('\n')
    expect(lines[1]).toBe(`export PATH='/Apps/Specrails/node/bin':"$PATH"`)
    // Checked with the Node that runs Tapflow and rebuilt when it does not load, before the setup.
    expect(script).toContain("if ! '/Apps/Specrails/node/bin/node' -e")
    expect(script).toContain("'/Apps/Specrails/node/bin/node' '/n/npm-cli.js' rebuild better-sqlite3 --prefix '/t'")
    expect(script.indexOf('rebuild better-sqlite3')).toBeLessThan(script.indexOf(' setup'))
  })

  it('asks to accept Xcode\'s license before the setup when it is not accepted, never on its own', () => {
    const script = installerScript({ nodePath: '/n/node', npmCli: '/n/npm-cli.js', toolsDir: '/t', tapflowCli: '/t/tapflow.js', home: '/t/home' })
    expect(script).toContain('/usr/bin/xcodebuild -license check')
    expect(script).toContain('sudo /usr/bin/xcodebuild -license accept')
    expect(script.indexOf('read -r answer')).toBeLessThan(script.indexOf('sudo /usr/bin/xcodebuild'))
    expect(script.indexOf('-license check')).toBeLessThan(script.indexOf(' setup'))
  })

  it('[spec:tapflow-plugin/pinned-version] pins the whole tree: the lockfile matches TAPFLOW_VERSION and every package has an integrity hash', () => {
    const manifest = TAPFLOW_PINNED_FILES['package.json'] as { dependencies: Record<string, string> }
    const lock = TAPFLOW_PINNED_FILES['package-lock.json'] as { lockfileVersion: number; packages: Record<string, { version?: string; integrity?: string; resolved?: string; dependencies?: Record<string, string> }> }
    expect(manifest.dependencies).toEqual({ '@tapflowio/mcp-server': TAPFLOW_VERSION, tapflow: TAPFLOW_VERSION })
    expect(lock.lockfileVersion).toBe(3)
    expect(lock.packages[''].dependencies).toEqual(manifest.dependencies)
    expect(lock.packages['node_modules/tapflow']?.version).toBe(TAPFLOW_VERSION)
    expect(lock.packages['node_modules/@tapflowio/mcp-server']?.version).toBe(TAPFLOW_VERSION)
    const entries = Object.entries(lock.packages).filter(([key]) => key)
    expect(entries.length).toBeGreaterThan(100)
    for (const [key, entry] of entries) {
      expect(entry.integrity, key).toMatch(/^sha512-/)
      expect(entry.resolved, key).toMatch(/^https:\/\/registry\.npmjs\.org\//)
    }
  })

  it('reads the Node major', () => {
    expect(nodeMajor('v22.22.3\n')).toBe(22)
    expect(nodeMajor('25.9.0')).toBe(25)
    expect(nodeMajor('garbage')).toBeNull()
  })
})

describe('tapflowResourceRoots', () => {
  const UDID = 'A1B1366D-EDEF-4CB9-9355-9D2CDBB942F4'
  const table = [
    { pid: 100, ppid: 1, command: '/Apps/node /t/node_modules/tapflow/bin/tapflow.js start' },
    { pid: 101, ppid: 100, command: '/t/node_modules/@tapflowio/ios-agent/bin/screencapture-helper 30 x h264' },
    { pid: 200, ppid: 1, command: `launchd_sim /Users/me/Library/Developer/CoreSimulator/Devices/${UDID}/data/var/run/launchd_bootstrap.plist` },
    { pid: 300, ppid: 1, command: '/sdk/emulator/qemu/darwin-aarch64/qemu-system-aarch64 -netdelay none -avd tapflow-phone -no-window' },
    { pid: 400, ppid: 1, command: '/usr/bin/some-other-tool' },
  ]

  it('claims the service, each booted simulator and each emulator while Tapflow runs, with their Tapflow ids', () => {
    expect(tapflowResourceRoots(table, 100)).toEqual([
      { label: 'iOS Simulator A1B1366D', pid: 200, kind: 'device', deviceId: UDID },
      { label: 'tapflow-phone (Android Emulator)', pid: 300, kind: 'device', deviceId: 'avd:tapflow-phone' },
      { label: 'Tapflow service', pid: 100, kind: 'service' },
    ])
    // With the simulator's name (simctl), the person reads which device it is.
    expect(tapflowResourceRoots(table, 100, new Map([[UDID, 'iPhone 17 Pro']]))[0]).toMatchObject({ label: 'iPhone 17 Pro (iOS Simulator)' })
  })

  it('finds a Tapflow the person started by its command line', () => {
    expect(tapflowResourceRoots(table, null).at(-1)).toEqual({ label: 'Tapflow service', pid: 100, kind: 'service' })
    expect(isTapflowServiceCommand('node /usr/local/bin/tapflow start')).toBe(true)
    expect(isTapflowServiceCommand('tapflow doctor --json')).toBe(false)
  })

  it('lists an emulator Tapflow started (its child) as the emulator, not as the service', async () => {
    const { measureAppResources } = await import('../../terminals/domain/app-resources')
    const child = [
      { pid: 100, ppid: 1, command: 'node tapflow.js start', rssBytes: 100, cpuPercent: 0 },
      { pid: 300, ppid: 100, command: '/sdk/emulator/qemu/darwin-aarch64/qemu-system-aarch64-headless -avd tapflow-phone -no-window', rssBytes: 4000, cpuPercent: 300 },
      { pid: 301, ppid: 300, command: '/sdk/emulator/netsimd', rssBytes: 16, cpuPercent: 2 },
    ]
    const roots = tapflowResourceRoots(child, 100).map((root) => ({ category: 'tapflow' as const, ...root }))
    const items = measureAppResources(child, roots, 1).categories.find((c) => c.id === 'tapflow')!.items
    expect(items.map((item) => [item.label, item.processCount, item.memoryBytes])).toEqual([['tapflow-phone (Android Emulator)', 2, 4016], ['Tapflow service', 1, 100]])
  })

  it('claims nothing when no Tapflow runs, even with a simulator booted', () => {
    expect(tapflowResourceRoots(table.filter((row) => row.pid !== 100 && row.pid !== 101), null)).toEqual([])
    expect(tapflowResourceRoots(table.slice(2), 100)).toEqual([])
  })
})

describe('device memory as physical footprint', () => {
  it('parses top MEM and CMPRS values in every unit, ignoring the header and malformed rows', async () => {
    const { parseTopMemory } = await import('../domain')
    const out = parseTopMemory(['Processes: 900 total', 'PID    MEM   CMPRS', '15131  30M   0B', '81165  8110M+ 12M', '1667   1.5G-  1G', '42     512K', '7      100B  2K', 'nonsense line', ''].join('\n'))
    expect(out.get(15131)).toEqual({ footprint: 30 * 1024 ** 2, compressed: 0 })
    expect(out.get(81165)).toEqual({ footprint: 8110 * 1024 ** 2, compressed: 12 * 1024 ** 2 })
    expect(out.get(1667)).toEqual({ footprint: Math.round(1.5 * 1024 ** 3), compressed: 1024 ** 3 })
    // Without CMPRS (older output): nothing known compressed. Never more compressed than the footprint.
    expect(out.get(42)).toEqual({ footprint: 512 * 1024, compressed: 0 })
    expect(out.get(7)).toEqual({ footprint: 100, compressed: 100 })
    expect(out.size).toBe(5)
  })

  it('[spec:mobile-device-testing/mission-resources] reports a leaking simulator process by what it holds, in RAM and in swap', async () => {
    const { runawayProcess, memoryNotes } = await import('../../terminals/domain/mission-resources')
    const GB = 1024 ** 3
    const tree = [
      { pid: 1, ppid: 0, cpuPercent: 0, rssBytes: 25 * 1024 ** 2, swappedBytes: 28 * GB, command: '/Library/Developer/CoreSimulator/Volumes/iOS_23E244/RuntimeRoot/Applications/Spotlight.app/Spotlight -x' },
      // An idle emulator's VM paged out by macOS (measured: 4 GB in swap): its guest RAM, not a leak.
      { pid: 2, ppid: 1, cpuPercent: 0, rssBytes: 0.85 * GB, swappedBytes: 4 * GB, command: '/opt/android/emulator/qemu/darwin-aarch64-headless/qemu-system-aarch64-headless -avd tapflow-compact' },
      { pid: 3, ppid: 1, cpuPercent: 0, rssBytes: 9 * GB, command: 'node server.js' },
    ]
    expect(runawayProcess(tree)).toEqual({ pid: 1, name: 'Spotlight', bytes: 25 * 1024 ** 2, swappedBytes: 28 * GB })
    // An emulator's VM is big but mostly in RAM; processes without a known swapped part are never judged.
    expect(runawayProcess(tree.slice(1))).toBeNull()
    expect(memoryNotes(tree)).toMatchObject({ swappedBytes: 32 * GB })
    expect(memoryNotes([tree[2]!])).toEqual({})
  })

  it('collects the whole tree of each device root and never the service', async () => {
    const { deviceTreePids } = await import('../domain')
    const table = [
      { pid: 100, ppid: 1, command: 'tapflow start' }, { pid: 101, ppid: 100, command: 'helper' },
      { pid: 200, ppid: 1, command: 'launchd_sim' }, { pid: 201, ppid: 200, command: 'SpringBoard' }, { pid: 202, ppid: 201, command: 'app' },
    ]
    expect(deviceTreePids(table, [{ label: 'Tapflow service', pid: 100, kind: 'service' }, { label: 'iOS Simulator X', pid: 200, kind: 'device', deviceId: 'X' }]).sort()).toEqual([200, 201, 202])
    expect(deviceTreePids(table, [{ label: 'Tapflow service', pid: 100, kind: 'service' }])).toEqual([])
  })
})

describe('Tapflow MCP for mission agents', () => {
  it('runs tapflow-mcp with the Node that runs Tapflow, on its loopback relay, with Specrails\' token', async () => {
    const { tapflowMcpServer } = await import('../domain')
    expect(tapflowMcpServer({ nodePath: '/n/node', toolsDir: '/t', port: 4310, token: 'tflw_pat_x' })).toEqual({
      id: 'managed:tapflow', name: 'tapflow',
      config: { command: '/n/node', args: ['/t/node_modules/@tapflowio/mcp-server/dist/index.js'], env: { TAPFLOW_RELAY_URL: 'ws://127.0.0.1:4310', TAPFLOW_TOKEN: 'tflw_pat_x' } },
    })
  })
})

describe('upgrading Tapflow', () => {
  it('[spec:tapflow-plugin/pinned-version] the device window script was reviewed for the pinned Tapflow (README: what to review on an upgrade)', () => {
    const script = fs.readFileSync(path.resolve(__dirname, '../../../../src-tauri/src/device_window_inject.js'), 'utf8')
    const reviewed = /const REVIEWED_FOR_TAPFLOW = '([^']+)'/.exec(script)?.[1]
    expect(reviewed, 'Tapflow was upgraded: re-check device_window_inject.js against the new viewer (selectors, "Start again", "Launch app", the side panel), then bump REVIEWED_FOR_TAPFLOW. See server/modules/tapflow/README.md').toBe(TAPFLOW_VERSION)
  })
})
