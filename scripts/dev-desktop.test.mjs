import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { forwardStop, CORE_RUNTIME_ENTRY, DEV_CLIENT_PORT, DEV_SERVER_PORT, devDesktopConfig, devDesktopCore, devPlaywrightEnv, devDesktopMode, devDesktopPorts, installedAppRunning, stagedResources } from './dev-desktop.mjs'
import http from 'node:http'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const baseConfig = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri', 'tauri.conf.json'), 'utf8'))

test('development ports default away from the installed app and honour overrides', () => {
  assert.deepEqual(devDesktopPorts({}), { server: DEV_SERVER_PORT, client: DEV_CLIENT_PORT })
  assert.deepEqual(devDesktopPorts({ SPECRAILS_DEV_SERVER_PORT: '4400', SPECRAILS_DEV_CLIENT_PORT: '4401' }), { server: 4400, client: 4401 })
  assert.throws(() => devDesktopPorts({ SPECRAILS_DEV_SERVER_PORT: '4200' }), /installed Specrails/)
  assert.throws(() => devDesktopPorts({ SPECRAILS_DEV_SERVER_PORT: '4401', SPECRAILS_DEV_CLIENT_PORT: '4401' }), /must differ/)
  assert.throws(() => devDesktopPorts({ SPECRAILS_DEV_CLIENT_PORT: 'abc' }), /TCP port/)
})

test('the overlay is a separate app whose CSP allows only the development server port', () => {
  const overlay = devDesktopConfig(baseConfig, { server: 4300, client: 4301 })
  assert.equal(overlay.identifier, `${baseConfig.identifier}.dev`)
  assert.notEqual(overlay.identifier, baseConfig.identifier)
  assert.equal(overlay.productName, 'Specrails Staging')
  assert.equal(overlay.build.devUrl, 'http://localhost:4301')
  assert.match(overlay.app.security.csp, /http:\/\/127\.0\.0\.1:4300/)
  assert.match(overlay.app.security.csp, /ws:\/\/127\.0\.0\.1:4300/)
  assert.doesNotMatch(overlay.app.security.csp, /:4200/)
})

test('the overlay swaps every app icon for its STAGING-marked counterpart, and each exists', () => {
  const overlay = devDesktopConfig(baseConfig, { server: 4300, client: 4301 })
  assert.equal(overlay.bundle.icon.length, baseConfig.bundle.icon.length)
  for (const icon of overlay.bundle.icon) {
    assert.match(icon, /^icons\/dev\//)
    assert.ok(fs.existsSync(path.join(root, 'src-tauri', icon)), `${icon} is missing; run npm run generate-icons`)
  }
})

test('the overlay leaves out release-only resources that are not staged', () => {
  const full = devDesktopConfig(baseConfig, { server: 4300, client: 4301 })
  assert.equal(full.bundle.resources, undefined, 'everything staged: keep the base resources')
  const overlay = devDesktopConfig(baseConfig, { server: 4300, client: 4301 }, base => base !== 'core/')
  assert.ok(!overlay.bundle.resources.includes('core/**/*'))
  assert.equal(overlay.bundle.resources.length, baseConfig.bundle.resources.length - 1)
  const none = stagedResources(baseConfig.bundle.resources, () => false)
  assert.ok(none.kept.every(resource => resource.startsWith('binaries/') || resource.startsWith('../')), 'binaries/ is built by beforeDevCommand and must stay')
})

// The Rust debug profile (src-tauri/src/host_profile.rs) falls back to the same
// server port when `tauri dev` runs without this launcher.
test('the launcher and the debug host profile agree on the default server port', () => {
  const rust = fs.readFileSync(path.join(root, 'src-tauri', 'src', 'host_profile.rs'), 'utf8')
  assert.match(rust, new RegExp(`pub const DEV_SERVER_PORT: u16 = ${DEV_SERVER_PORT};`))
})

test('without a flag the development app shares the installed app\'s projects; --isolated gives it its own data', () => {
  const shared = devDesktopMode(['--verbose'], {}, '/Users/me')
  assert.deepEqual(shared, { isolated: false, shared: true, dataHome: '/Users/me', args: ['--verbose'] })
  const isolated = devDesktopMode(['--isolated', '--verbose'], {}, '/Users/me')
  assert.deepEqual(isolated, { isolated: true, shared: false, dataHome: path.join('/Users/me', '.specrails-dev'), args: ['--verbose'] })
  const explicit = devDesktopMode([], { SPECRAILS_REGISTRY_HOME: '/tmp/sr' }, '/Users/me')
  assert.equal(explicit.dataHome, '/tmp/sr')
  assert.equal(explicit.shared, false)
})

test('detects a Specrails server on the installed port, and nothing when it is closed', async () => {
  const server = http.createServer((request, response) => {
    response.setHeader('content-type', 'application/json')
    response.end(JSON.stringify(request.url === '/api/health' ? { status: 'ok' } : {}))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  try {
    assert.equal(await installedAppRunning(port), true)
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
  assert.equal(await installedAppRunning(port), false)
})

test('--core points the dev app at a built local specrails-core checkout', () => {
  const abs = p => path.resolve(p)
  const existing = new Set([abs('/w/specrails-core'), path.join(abs('/w/specrails-core'), CORE_RUNTIME_ENTRY), abs('/x/core'), path.join(abs('/x/core'), CORE_RUNTIME_ENTRY)])
  const exists = p => existing.has(p)
  assert.deepEqual(devDesktopCore(['--isolated'], { root: abs('/w/specrails-desktop'), exists }), { runtimePath: null, args: ['--isolated'] })
  // Default: the sibling checkout, also from a linked worktree of the main checkout.
  assert.equal(devDesktopCore(['--core'], { root: abs('/w/specrails-desktop'), exists }).runtimePath, path.join(abs('/w/specrails-core'), CORE_RUNTIME_ENTRY))
  assert.deepEqual(devDesktopCore(['--core', '--isolated'], { root: abs('/w/specrails-desktop/.worktrees/feat'), mainRoot: abs('/w/specrails-desktop'), exists }),
    { runtimePath: path.join(abs('/w/specrails-core'), CORE_RUNTIME_ENTRY), coreDir: abs('/w/specrails-core'), args: ['--isolated'] })
  // Explicit folder, relative to the current directory, in both spellings.
  assert.equal(devDesktopCore(['--core', '../core'], { root: abs('/w/specrails-desktop'), cwd: abs('/x/here'), exists }).runtimePath, path.join(abs('/x/core'), CORE_RUNTIME_ENTRY))
  assert.equal(devDesktopCore(['--core=/x/core'], { root: abs('/w/specrails-desktop'), exists }).runtimePath, path.join(abs('/x/core'), CORE_RUNTIME_ENTRY))
  assert.throws(() => devDesktopCore(['--core', abs('/missing')], { root: abs('/w/specrails-desktop'), exists }), /no specrails-core checkout/)
  existing.delete(path.join(abs('/w/specrails-core'), CORE_RUNTIME_ENTRY))
  assert.throws(() => devDesktopCore(['--core'], { root: abs('/w/specrails-desktop'), exists }), /not built.*npm run build/)
})

test('the dev server gets this checkout\'s Playwright for the run browser tool', () => {
  const root = '/w/specrails-desktop'
  const installed = p => p === path.join(root, 'node_modules', 'playwright', 'package.json')
  assert.deepEqual(devPlaywrightEnv(root, {}, installed), { SPECRAILS_PLAYWRIGHT_DIR: path.join(root, 'node_modules', 'playwright') })
  assert.deepEqual(devPlaywrightEnv(root, { SPECRAILS_PLAYWRIGHT_DIR: '/custom' }, installed), {})
  assert.deepEqual(devPlaywrightEnv(root, {}, () => false), {})
})

test('a stop reaches the whole tauri dev group (the app and its server too), else the CLI alone', () => {
  const sent = []
  const child = { pid: 4321, kill: (signal) => sent.push(['child', signal]) }
  forwardStop(child, 'SIGTERM', { kill: (pid, signal) => sent.push(['kill', pid, signal]), platform: 'darwin' })
  assert.deepEqual(sent, [['kill', -4321, 'SIGTERM']])
  sent.length = 0
  forwardStop(child, 'SIGINT', { kill: () => { throw new Error('ESRCH') }, platform: 'linux' })
  assert.deepEqual(sent, [['child', 'SIGINT']])
  sent.length = 0
  forwardStop(child, 'SIGTERM', { kill: () => sent.push(['kill']), platform: 'win32' })
  assert.deepEqual(sent, [['child', 'SIGTERM']])
})
