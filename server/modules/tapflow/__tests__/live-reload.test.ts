import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import type { ChildProcess } from 'node:child_process'
import { describe, expect, it, vi } from 'vitest'
import { dartVmServiceUrl, hotReloadErrors, hotReloadSummary, isHotReloadSource, liveReloadModeFor, reloadRuntimeError } from '../live-reload'
import { createLiveReload, type LiveReloadTarget } from '../adapters/live-reload'
import { createLiveReloadService } from '../adapters/live-reload-service'
import { createMobileRunsStore } from '../adapters/mobile-runs-store'
import { initDb } from '../../../db'

const target = (stack: LiveReloadTarget['stack'], overrides: Partial<LiveReloadTarget> = {}): LiveReloadTarget => ({
  projectId: 'p1', runId: 'r1', platform: 'ios', deviceId: 'U1', deviceName: 'iPhone 17', stack, targetPath: '/wc', appRoot: '/wc', artifactPath: '/build/App.app', ...overrides,
})

/** A `flutter attach --machine` that connects, then answers each app.restart with `answer`. */
function fakeFlutter(answer: (params: Record<string, unknown>) => { code: number; message: string; printed?: string[] }) {
  const spawned: Array<{ args: string[]; child: ChildProcess }> = []
  const spawn = (_command: string, args: string[]) => {
    const child = new EventEmitter() as ChildProcess
    const stdout = new PassThrough(), stderr = new PassThrough(), stdin = new PassThrough()
    Object.assign(child, { stdout, stderr, stdin, exitCode: null, kill: () => { (child as { exitCode: number | null }).exitCode = 0; child.emit('exit', 0) } })
    const send = (message: unknown) => stdout.write(`[${JSON.stringify(message)}]\n`)
    stdin.on('data', (chunk: Buffer) => {
      for (const line of chunk.toString().split('\n').filter(Boolean)) {
        const [request] = JSON.parse(line) as Array<{ id: number; method: string; params: Record<string, unknown> }>
        const reply = answer(request!.params)
        for (const printed of reply.printed ?? []) stdout.write(`${printed}\n`)
        send({ id: request!.id, result: { code: reply.code, message: reply.message } })
      }
    })
    setImmediate(() => { send({ event: 'app.start', params: { appId: 'A1' } }); send({ event: 'app.started', params: { appId: 'A1' } }) })
    spawned.push({ args, child })
    return child
  }
  return { spawn, spawned }
}

describe('[spec:mobile-live-reload/live-reload] how each stack applies an edit', () => {
  it('picks the mode per stack and finds what a reload needs', () => {
    expect(['react-native', 'expo', 'flutter', 'xcode', 'gradle'].map((stack) => liveReloadModeFor(stack as never))).toEqual(['fast-refresh', 'fast-refresh', 'hot-reload', 'rebuild', 'rebuild'])
    expect(dartVmServiceUrl(['flutter: hello', 'The Dart VM service is listening on http://127.0.0.1:5000/a=/', 'The Dart VM service is listening on http://127.0.0.1:6000/b=/'])).toBe('http://127.0.0.1:6000/b=/')
    expect(dartVmServiceUrl(['nothing'])).toBeNull()
    expect(['screens/home.dart', 'models/user.g.dart', '.dart_tool/x.dart', 'README.md'].map(isHotReloadSource)).toEqual([true, false, false, false])
    expect(hotReloadErrors(['lib/main.dart:12:5: Error: Expected \';\' after this.', '    Text(\'hi\')', '    ^', '', 'other'])).toEqual(['lib/main.dart:12:5: Error: Expected \';\' after this.\n    Text(\'hi\')\n    ^'])
    expect(reloadRuntimeError(['flutter: ══╡ EXCEPTION CAUGHT BY WIDGETS LIBRARY ╞════', 'flutter: The following NoSuchMethodError was thrown building App:', 'flutter: No constructor \'MaterialApp.router\' with matching arguments', 'flutter: ', 'flutter: When the exception was thrown'])).toBe('The following NoSuchMethodError was thrown building App:\nNo constructor \'MaterialApp.router\' with matching arguments')
    expect(reloadRuntimeError(['Reloaded 1 of 3 libraries'])).toBeNull()
    expect(hotReloadSummary('Reloaded 1 of 812 libraries in 640ms (compile: 30 ms, reload: 200 ms, reassemble: 90 ms).')).toBe('Reloaded 1 of 812 libraries in 640ms')
  })

  it('Flutter: attaches through the logged VM service and hot reloads a saved Dart file by itself', async () => {
    const flutter = fakeFlutter(() => ({ code: 0, message: 'Reloaded 1 of 812 libraries in 640ms (compile: 30 ms).' }))
    let onSave: ((relative: string) => void) | null = null
    const marks: string[] = []
    const views: string[] = []
    const reload = createLiveReload({
      logMessages: () => ['The Dart VM service is listening on http://127.0.0.1:6000/b=/'],
      mark: (_device, text) => { marks.push(text) },
      metroServes: () => false, metroReload: async () => false, rebuild: async () => ({ ok: false, detail: 'unused' }),
      spawn: flutter.spawn, watch: (_dir, onChange) => { onSave = onChange; return () => undefined },
      onChanged: (view) => { views.push(view.state) }, debounceMs: 5, settleMs: 0,
    })
    expect(reload.follow(target('flutter'))).toMatchObject({ mode: 'hot-reload', state: 'starting', onSave: true })
    const first = await reload.reload('U1')!
    expect(flutter.spawned[0]!.args).toEqual(['attach', '--machine', '--no-track-widget-creation', '-d', 'U1', '--debug-url', 'http://127.0.0.1:6000/b=/'])
    expect(first).toMatchObject({ ok: true, kind: 'hot-reload', trigger: 'request', summary: 'Reloaded 1 of 812 libraries in 640ms' })
    onSave!('screens/home.dart')
    onSave!('screens/home.g.dart')
    await vi.waitFor(() => expect(reload.view('U1')?.last?.trigger).toBe('save'))
    expect(flutter.spawned).toHaveLength(1)
    expect(views).toContain('ready')
    expect(marks.at(-1)).toMatch(/^Hot reload: Reloaded 1 of 812 libraries/)
    reload.stop('U1')
  })

  it('Flutter: an edit that does not compile is a failed reload with its errors; full is a hot restart', async () => {
    const flutter = fakeFlutter((params) => params.fullRestart
      ? { code: 0, message: 'Restarted application in 900ms.' }
      : { code: 1, message: 'Reload rejected', printed: ['lib/main.dart:3:1: Error: Expected a declaration, but got \'}\'.', '}', '^'] })
    const reload = createLiveReload({ logMessages: () => ['The Dart VM service is listening on http://127.0.0.1:6000/b=/'], metroServes: () => false, metroReload: async () => false, rebuild: async () => ({ ok: false, detail: '' }), spawn: flutter.spawn, watch: () => null, settleMs: 0 })
    reload.follow(target('flutter'))
    const failed = await reload.reload('U1')!
    expect(failed).toMatchObject({ ok: false, kind: 'hot-reload' })
    expect(failed.errors).toEqual(['lib/main.dart:3:1: Error: Expected a declaration, but got \'}\'.\n}\n^'])
    expect(failed.summary).toMatch(/does not compile.*previous code/)
    expect(await reload.reload('U1', { full: true })!).toMatchObject({ ok: true, kind: 'hot-restart' })
    // Compiled, but the new code throws while the screen rebuilds: not a success.
    const throwing = fakeFlutter(() => ({ code: 0, message: 'Reloaded 2 of 9 libraries', printed: ['══╡ EXCEPTION CAUGHT BY WIDGETS LIBRARY ╞══', 'The following _TypeError was thrown building Home:', 'Null check operator used on a null value', ''] }))
    const broken = createLiveReload({ logMessages: () => ['The Dart VM service is listening on http://127.0.0.1:7000/c=/'], metroServes: () => false, metroReload: async () => false, rebuild: async () => ({ ok: false, detail: '' }), spawn: throwing.spawn, watch: () => null, settleMs: 0 })
    broken.follow(target('flutter', { deviceId: 'U2' }))
    expect(await broken.reload('U2')!).toMatchObject({ ok: false, summary: expect.stringMatching(/threw while rebuilding/), errors: [expect.stringMatching(/Null check operator/)] })
    broken.stop('U2')
    reload.stop('U1')
  })

  it('Flutter: a relaunched app logs a new VM service; the stale attach is let go and the new one attached', async () => {
    const flutter = fakeFlutter(() => ({ code: 0, message: 'Reloaded 1 of 9 libraries' }))
    const messages = ['The Dart VM service is listening on http://127.0.0.1:6000/old=/']
    const reload = createLiveReload({ logMessages: () => messages, metroServes: () => false, metroReload: async () => false, rebuild: async () => ({ ok: false, detail: '' }), spawn: flutter.spawn, watch: () => null, settleMs: 0, pollMs: 10 })
    reload.follow(target('flutter'))
    await vi.waitFor(() => expect(reload.view('U1')?.state).toBe('ready'))
    messages.push('The Dart VM service is listening on http://127.0.0.1:6001/new=/')
    await vi.waitFor(() => expect(flutter.spawned).toHaveLength(2))
    expect(flutter.spawned[0]!.child.exitCode).toBe(0)
    expect(flutter.spawned[1]!.args).toContain('http://127.0.0.1:6001/new=/')
    expect(await reload.reload('U1')!).toMatchObject({ ok: true })
    reload.stop('U1')
  })

  it('Flutter: says so when the app has not logged its VM service (a release build, or not running)', async () => {
    const reload = createLiveReload({ logMessages: () => [], metroServes: () => false, metroReload: async () => false, rebuild: async () => ({ ok: false, detail: '' }), spawn: () => { throw new Error('no attach') }, watch: () => null })
    reload.follow(target('flutter'))
    expect(await reload.reload('U1')!).toMatchObject({ ok: false, summary: expect.stringMatching(/Dart VM service/) })
    reload.stop('U1')
  })

  it('React Native: Fast Refresh while Metro serves the working copy, and a reload through Metro', async () => {
    const metroReload = vi.fn(async () => true)
    const reload = createLiveReload({ logMessages: () => null, metroServes: (root) => root === '/wc', metroReload, rebuild: async () => ({ ok: false, detail: '' }) })
    expect(reload.follow(target('react-native'))).toMatchObject({ mode: 'fast-refresh', state: 'ready', onSave: true })
    expect(await reload.reload('U1')!).toMatchObject({ ok: true, kind: 'fast-refresh' })
    expect(metroReload).toHaveBeenCalledOnce()
    expect(reload.follow(target('expo', { targetPath: '/other' }))).toMatchObject({ state: 'unavailable', onSave: false })
    expect(await reload.reload('U1')!).toMatchObject({ ok: false, summary: expect.stringMatching(/Metro is not running/) })
  })

  it('native: rebuilds, reinstalls and relaunches on the same device', async () => {
    const calls: string[] = []
    const exec = async (command: string, args: string[]) => {
      calls.push([command.split('/').pop(), ...args].join(' '))
      return { code: 0, stdout: command.endsWith('plutil') ? 'com.shop.app\n' : '', stderr: '' }
    }
    const rebuild = vi.fn(async () => ({ ok: true as const, artifactPath: '/build/Shop.app' }))
    const reload = createLiveReload({ logMessages: () => null, metroServes: () => false, metroReload: async () => false, rebuild, exec })
    expect(reload.follow(target('xcode'))).toMatchObject({ mode: 'rebuild', state: 'ready', onSave: false })
    expect(await reload.reload('U1')!).toMatchObject({ ok: true, kind: 'rebuild', summary: 'Rebuilt and relaunched' })
    expect(calls).toEqual(['plutil -extract CFBundleIdentifier raw /build/Shop.app/Info.plist', 'xcrun simctl install U1 /build/Shop.app', 'xcrun simctl launch --terminate-running-process U1 com.shop.app'])
    // Android: the device id is the AVD name; adb needs the emulator's serial.
    const adb: string[] = []
    const androidExec = async (command: string, args: string[]) => {
      adb.push(args.join(' '))
      if (args[0] === 'devices') return { code: 0, stdout: 'List of devices attached\nemulator-5556\tdevice\n', stderr: '' }
      if (args.includes('avd')) return { code: 0, stdout: 'Pixel_8\nOK\n', stderr: '' }
      if (args.includes('resolve-activity')) return { code: 0, stdout: 'priority=0 preferredOrder=0\ncom.shop/com.shop.MainActivity\n', stderr: '' }
      return { code: 0, stdout: command.endsWith('aapt2') ? 'com.shop\n' : 'Success\n', stderr: '' }
    }
    const android = createLiveReload({ logMessages: () => null, metroServes: () => false, metroReload: async () => false, rebuild: async () => ({ ok: true as const, artifactPath: '/build/app-debug.apk' }), exec: androidExec, aapt2: () => '/sdk/aapt2' })
    android.follow(target('gradle', { platform: 'android', deviceId: 'Pixel_8', deviceName: 'Pixel 8' }))
    expect(await android.reload('Pixel_8')!).toMatchObject({ ok: true, kind: 'rebuild' })
    expect(adb.filter((line) => line.startsWith('-s emulator-5556'))).toEqual(expect.arrayContaining(['-s emulator-5556 install -r -t /build/app-debug.apk', '-s emulator-5556 shell am force-stop com.shop', '-s emulator-5556 shell am start -n com.shop/com.shop.MainActivity']))
    rebuild.mockResolvedValueOnce({ ok: false, detail: 'ContentView.swift:12: error: cannot find \'x\' in scope' } as never)
    expect(await reload.reload('U1')!).toMatchObject({ ok: false, summary: expect.stringMatching(/ContentView.swift:12/) })
  })
})

describe('[spec:mobile-live-reload/live-reload] reloading a run', () => {
  it('reloads the device of a launched run of this project; another project or a superseded run is refused', async () => {
    const db = initDb(':memory:')
    const store = createMobileRunsStore(db)
    store.create({ runId: 'r1', projectId: 'p1', platforms: ['ios'], targetPath: '/wc', targetKind: 'checkout', deliveryId: null, conversationId: null })
    store.finish('r1', 'launched', { devices: [{ platform: 'ios', name: 'iPhone 17', id: 'U1', sessionId: 's', buildId: 1 }] })
    const live = createLiveReload({ logMessages: () => null, metroServes: () => true, metroReload: async () => true, rebuild: async () => ({ ok: false, detail: '' }) })
    const service = createLiveReloadService(() => live)
    expect(await service.reload({ db }, { runId: 'r1' })).toMatchObject({ ok: false, code: 'not_followed' })
    live.follow(target('react-native'))
    expect(await service.reload({ db }, { runId: 'r1' })).toMatchObject({ ok: true, outcome: { ok: true, kind: 'fast-refresh' }, view: { deviceName: 'iPhone 17' } })
    expect(service.views({ db }, 'r1')).toHaveLength(1)
    expect(service.views({ db: initDb(':memory:') }, 'r1')).toBeNull()
    expect(await service.reload({ db: initDb(':memory:') }, { runId: 'r1' })).toMatchObject({ ok: false, status: 404 })
    live.follow(target('react-native', { runId: 'r2' }))
    expect(await service.reload({ db }, { runId: 'r1' })).toMatchObject({ ok: false, code: 'superseded' })
  })
})
