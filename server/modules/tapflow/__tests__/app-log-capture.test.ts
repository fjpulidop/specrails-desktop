import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAppLogCapture, type AppLogEvent, type LineStream } from '../adapters/app-log-capture'
import { createAppLogsService } from '../adapters/app-logs-service'

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }) })
const temp = () => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'app-logs-')); dirs.push(dir); return dir }

/** A long-running process the test feeds line by line. */
function fakeStream() {
  const lines: Array<(line: string) => void> = []
  const exits: Array<() => void> = []
  let killed = false
  const stream: LineStream = { onLine: (listener) => { lines.push(listener) }, onExit: (listener) => { exits.push(listener) }, kill: () => { killed = true } }
  return { stream, emit: (line: string) => lines.forEach((listener) => listener(line)), exit: () => exits.forEach((listener) => listener()), get killed() { return killed } }
}

const APP = '/Users/x/Library/Developer/CoreSimulator/Devices/U1/data/Containers/Bundle/Application/B1/Shop.app'
const iosLine = (message: string, over: Record<string, unknown> = {}) => JSON.stringify({
  eventType: 'logEvent', messageType: 'Default', subsystem: 'com.shop', category: 'app', timestamp: '2026-11-29 13:01:43.723+0100',
  processID: 42, threadID: 7, eventMessage: message, processImagePath: `${APP}/Shop`, senderImagePath: `${APP}/Shop`, ...over,
})

function iosHarness(over: { crashReports?: string } = {}) {
  const root = temp(), reports = over.crashReports ?? temp()
  const app = path.join(temp(), 'Shop.app'); fs.mkdirSync(app)
  let appRow = ''
  const streams: Array<ReturnType<typeof fakeStream>> = []
  const events: AppLogEvent[] = []
  const exec = vi.fn(async (command: string, args: string[]) => {
    if (command === '/usr/bin/plutil') return JSON.stringify({ CFBundleIdentifier: 'com.shop', CFBundleExecutable: 'Shop' })
    if (command === '/bin/ps') return args.includes('pid=,ppid=,command=') ? '' : `  1 /sbin/launchd\n${appRow}`
    return ''
  })
  const capture = createAppLogCapture({
    root, exec, crashReportsDir: reports, pollMs: 10, crashReportWaitMs: 300,
    stream: () => { const fake = fakeStream(); streams.push(fake); return fake.stream },
    onEvent: (event) => events.push(event),
  })
  return {
    root, reports, app, capture, streams, events,
    setPid: (pid: number | null) => { appRow = pid ? `${pid} /Users/x/Library/Developer/CoreSimulator/Devices/U1/data/Containers/Bundle/Application/B1/Shop.app/Shop` : '' },
    start: () => capture.start({ projectId: 'p1', runId: 'r1', platform: 'ios', deviceId: 'U1', deviceName: 'iPhone 17', artifactPath: app }),
  }
}

describe('[spec:mobile-app-logs/app-log-capture] recording an iOS app', () => {
  it('records the app\'s lines from launch, with lifecycle markers, on disk and in memory', async () => {
    const h = iosHarness()
    const meta = (await h.start())!
    expect(meta).toMatchObject({ projectId: 'p1', runId: 'r1', platform: 'ios', deviceId: 'U1', app: { id: 'com.shop', name: 'Shop' }, endedAt: null })
    h.setPid(42)
    await vi.waitFor(() => expect(h.capture.read(meta.sessionId)!.entries.some((entry) => entry.m === 'App started (pid 42)')).toBe(true))
    h.streams[0]!.emit('Filtering the log data using "…"')
    h.streams[0]!.emit(iosLine('Cart loaded'))
    h.streams[0]!.emit(iosLine('Payment failed', { messageType: 'Error' }))
    const view = h.capture.read(meta.sessionId)!
    expect(view.live).toBe(true)
    expect(view.entries.map((entry) => [entry.i, entry.k ?? entry.l, entry.m])).toEqual([
      [0, 'marker', "Recording Shop's log on iPhone 17"], [1, 'marker', 'App started (pid 42)'], [2, 'notice', 'Cart loaded'], [3, 'error', 'Payment failed'],
    ])
    // The same entries are on disk, one JSON per line.
    await vi.waitFor(() => expect(fs.readFileSync(path.join(h.root, meta.sessionId, 'log.ndjson'), 'utf8').trim().split('\n')).toHaveLength(4))
    expect(JSON.parse(fs.readFileSync(path.join(h.root, meta.sessionId, 'meta.json'), 'utf8'))).toMatchObject({ sessionId: meta.sessionId, projectId: 'p1' })
    // The stream is scoped to the app's executable.
    expect(h.capture.liveOn('U1')).toEqual({ sessionId: meta.sessionId, next: 4 })
  })

  it('[spec:mobile-app-logs/crash-records] turns an exit with a crash report into a crash, and a plain exit into "closed"', async () => {
    const h = iosHarness()
    const meta = (await h.start())!
    h.setPid(42)
    await vi.waitFor(() => expect(h.capture.liveOn('U1')!.next).toBe(2))
    h.streams[0]!.emit(iosLine('Swift/Array.swift:692: Fatal error: Index out of range'))
    // The process goes and the system writes its report.
    h.setPid(null)
    const body = { pid: 42, faultingThread: 0, exception: { type: 'EXC_BREAKPOINT', signal: 'SIGTRAP' }, termination: { indicator: 'Trace/BPT trap: 5' }, usedImages: [{ name: 'Shop' }], threads: [{ frames: [{ imageIndex: 0, symbol: 'CartView.total()', sourceFile: 'CartView.swift', sourceLine: 9 }] }], procPath: '/Devices/U1/' }
    fs.writeFileSync(path.join(h.reports, 'Shop-2026-11-29-130200.ips'), `${JSON.stringify({ app_name: 'Shop', bundleID: 'com.shop', timestamp: '2026-11-29 13:02:00.00 +0100' })}\n${JSON.stringify(body)}`)
    await vi.waitFor(() => expect(h.capture.meta(meta.sessionId)!.crash).not.toBeNull())
    const crash = h.capture.meta(meta.sessionId)!.crash!
    // The report only names the signal: the process's last words say why.
    expect(crash).toMatchObject({ title: 'EXC_BREAKPOINT (SIGTRAP)', reason: 'Fatal error: Index out of range', frames: [{ text: 'Shop  CartView.total() (CartView.swift:9)', own: true }] })
    const crashEntry = h.capture.read(meta.sessionId)!.entries.find((entry) => entry.k === 'crash')!
    expect(crashEntry).toMatchObject({ i: crash.entry, l: 'fault', m: 'App crashed (pid 42): EXC_BREAKPOINT (SIGTRAP) — Fatal error: Index out of range' })
    expect(h.events.map((event) => event.type)).toContain('crash')
    // Launched again and closed without a report: markers in order.
    h.setPid(43)
    await vi.waitFor(() => expect(h.capture.read(meta.sessionId)!.entries.at(-1)!.m).toBe('App started (pid 43)'))
    h.setPid(null)
    await vi.waitFor(() => expect(h.capture.read(meta.sessionId)!.entries.at(-1)!.m).toBe('App closed (pid 43)'), { timeout: 2_000 })
  })

  it('ends when the simulator goes down, and reads back from disk afterwards', async () => {
    const h = iosHarness()
    const meta = (await h.start())!
    h.streams[0]!.emit(iosLine('Cart loaded'))
    h.streams[0]!.exit()
    expect(h.capture.liveOn('U1')).toBeNull()
    expect(h.capture.meta(meta.sessionId)).toMatchObject({ endReason: 'The simulator shut down' })
    expect(h.events.at(-1)!.type).toBe('ended')
    // Another capture (a restarted server) reads it from its files.
    const fresh = createAppLogCapture({ root: h.root })
    const view = fresh.read(meta.sessionId)!
    expect(view.live).toBe(false)
    // The first line of a new process is its start.
    expect(view.entries.map((entry) => entry.m)).toEqual(["Recording Shop's log on iPhone 17", 'App started (pid 42)', 'Cart loaded', 'The simulator shut down'])
  })

  it('lets the next run on the device supersede the session, and never fails a delivery when it cannot start', async () => {
    const h = iosHarness()
    const first = (await h.start())!
    const second = (await h.start())!
    expect(h.capture.meta(first.sessionId)).toMatchObject({ endReason: 'A new run on this device' })
    expect(h.streams[0]!.killed).toBe(true)
    expect(h.capture.liveOn('U1')!.sessionId).toBe(second.sessionId)
    const lines: string[] = []
    const broken = createAppLogCapture({ root: temp(), exec: async () => { throw new Error('plutil: no Info.plist') }, stream: () => fakeStream().stream })
    expect(await broken.start({ projectId: 'p1', runId: 'r1', platform: 'ios', deviceId: 'U1', deviceName: 'iPhone', artifactPath: '/nowhere.app', log: (line) => lines.push(line) })).toBeNull()
    expect(lines).toEqual(['App logs are not recorded for this run: plutil: no Info.plist'])
  })

  it('keeps its newest entries in memory and rotates its file past the size limit', async () => {
    const root = temp()
    const app = path.join(temp(), 'Shop.app'); fs.mkdirSync(app)
    const fake = fakeStream()
    const capture = createAppLogCapture({
      root, memoryEntries: 50, fileBytes: 4_000, pollMs: 60_000, stream: () => fake.stream,
      exec: async (command) => (command === '/usr/bin/plutil' ? JSON.stringify({ CFBundleIdentifier: 'com.shop', CFBundleExecutable: 'Shop' }) : ''),
    })
    const meta = (await capture.start({ projectId: 'p1', runId: null, platform: 'ios', deviceId: 'U1', deviceName: 'iPhone', artifactPath: app }))!
    for (let n = 0; n < 120; n++) fake.emit(iosLine(`line ${n}`))
    const view = capture.read(meta.sessionId)!
    expect(view.entries.length).toBeLessThanOrEqual(50)
    expect(view.entries.at(-1)!.m).toBe('line 119')
    expect(view.first).toBe(view.entries[0]!.i)
    await vi.waitFor(() => expect(fs.existsSync(path.join(root, meta.sessionId, 'log.1.ndjson'))).toBe(true))
  })
})

describe('[spec:mobile-app-logs/app-log-capture] recording an Android app', () => {
  it('follows logcat of the app\'s uid and records a FATAL EXCEPTION as the crash', async () => {
    const root = temp()
    const fake = fakeStream()
    const adbCalls: string[][] = []
    let pid = '1234'
    const capture = createAppLogCapture({
      root, pollMs: 10, now: () => 1795950000000, stream: (_command, args) => { adbCalls.push(args); return fake.stream },
      exec: async (command, args) => {
        if (command.endsWith('aapt2')) return 'com.shop\n'
        if (args[0] === 'devices') return 'List of devices attached\nemulator-5554\tdevice\n'
        if (args.includes('avd')) return 'tapflow-phone\nOK\n'
        if (args.includes('list')) return 'package:com.shop uid:10190\n'
        if (args.includes('pidof')) { if (!pid) throw Object.assign(new Error('none'), { code: 1 }); return `${pid}\n` }
        return ''
      },
    })
    // The SDK's build-tools are looked up for aapt2; a test SDK has one.
    const sdk = temp(); fs.mkdirSync(path.join(sdk, 'build-tools', '36.0.0'), { recursive: true }); fs.writeFileSync(path.join(sdk, 'build-tools', '36.0.0', 'aapt2'), ''); fs.mkdirSync(path.join(sdk, 'platform-tools')); fs.writeFileSync(path.join(sdk, 'platform-tools', 'adb'), '')
    vi.stubEnv('ANDROID_HOME', sdk)
    try {
      const meta = (await capture.start({ projectId: 'p1', runId: 'r1', platform: 'android', deviceId: 'avd:tapflow-phone', deviceName: 'tapflow-phone', artifactPath: '/b/app-debug.apk' }))!
      expect(meta.app).toEqual({ id: 'com.shop', name: 'shop' })
      expect(adbCalls[0]).toEqual(['-s', 'emulator-5554', 'logcat', '-v', 'epoch', '--uid=10190', '-T', '1795949998.000'])
      for (const line of [
        '1795950001.000  1234  1234 I ShopRepo: loaded',
        '1795950002.000  1234  1234 E AndroidRuntime: FATAL EXCEPTION: main',
        '1795950002.001  1234  1234 E AndroidRuntime: Process: com.shop, PID: 1234',
        '1795950002.002  1234  1234 E AndroidRuntime: java.lang.IllegalStateException: Cart is empty',
        '1795950002.003  1234  1234 E AndroidRuntime: \tat com.shop.Cart.total(Cart.kt:4)',
      ]) fake.emit(line)
      await vi.waitFor(() => expect(capture.meta(meta.sessionId)!.crash).toMatchObject({ title: 'java.lang.IllegalStateException', reason: 'Cart is empty', frames: [{ text: 'com.shop.Cart.total(Cart.kt:4)', own: true }] }), { timeout: 3_000 })
      pid = ''
      await new Promise((resolve) => setTimeout(resolve, 600))
      // The process going after its crash is the crash, not another "closed".
      expect(capture.read(meta.sessionId)!.entries.some((entry) => /App closed/.test(entry.m))).toBe(false)
    } finally { vi.unstubAllEnvs() }
  })
})

describe('[spec:mobile-app-logs/log-explorer] reading a session', () => {
  async function session() {
    const h = iosHarness()
    const meta = (await h.start())!
    for (let n = 0; n < 30; n++) h.streams[0]!.emit(iosLine(`line ${n}`, { messageType: n % 10 === 9 ? 'Error' : 'Default' }))
    h.streams[0]!.emit(iosLine('UIKit chatter', { subsystem: 'com.apple.UIKit', category: 'x' }))
    return { ...h, meta, logs: createAppLogsService(h.capture, h.root) }
  }

  it('pages the tail, older and newer entries and the context of one, within the filters', async () => {
    const { logs, meta } = await session()
    const tail = logs.page('p1', meta.sessionId, { scope: 'app', limit: 5 })
    if (!tail.ok) throw new Error(tail.error)
    expect(tail.value.entries.map((entry) => entry.m)).toEqual(['line 25', 'line 26', 'line 27', 'line 28', 'line 29'])
    expect(tail.value).toMatchObject({ matched: 32, hasBefore: true, hasAfter: false, next: 33 })
    expect(tail.value.counts).toMatchObject({ notice: 27, error: 3 })
    const older = logs.page('p1', meta.sessionId, { scope: 'app', limit: 2, before: tail.value.entries[0]!.i })
    expect(older.ok && older.value.entries.map((entry) => entry.m)).toEqual(['line 23', 'line 24'])
    const newer = logs.page('p1', meta.sessionId, { scope: 'all', after: 31 })
    expect(newer.ok && newer.value.entries.map((entry) => entry.m)).toEqual(['UIKit chatter'])
    const errors = logs.page('p1', meta.sessionId, { scope: 'app', levels: ['error'] })
    expect(errors.ok && errors.value.entries.map((entry) => entry.m)).toEqual(["Recording Shop's log on iPhone 17", 'App started (pid 42)', 'line 9', 'line 19', 'line 29'])
    const context = logs.page('p1', meta.sessionId, { scope: 'all', around: 15, limit: 4 })
    expect(context.ok && context.value.entries.map((entry) => entry.i)).toEqual([13, 14, 15, 16])
    expect(logs.page('p1', meta.sessionId, { regex: true, query: '(' })).toMatchObject({ ok: false, status: 400 })
  })

  it('[spec:mobile-app-logs/app-log-capture] refuses another project\'s session as not found', async () => {
    const { logs, meta } = await session()
    expect(logs.page('p2', meta.sessionId, {})).toEqual({ ok: false, status: 404, error: 'App log session not found' })
    expect(logs.download('p2', meta.sessionId)).toMatchObject({ ok: false, status: 404 })
    expect(logs.page('p1', '../../etc', {})).toMatchObject({ ok: false, status: 404 })
  })

  it('[spec:mobile-app-logs/agents-read-the-log] digests a session for an agent and downloads it whole', async () => {
    const { logs, meta } = await session()
    const digest = logs.digest('p1', meta.sessionId, {})
    if (!digest.ok) throw new Error(digest.error)
    expect(digest.value.groups).toEqual([expect.objectContaining({ level: 'error', count: 3, message: 'line 9' })])
    expect(digest.value.tail.at(-1)).toContain('line 29')
    expect(digest.value.crash).toBeNull()
    await vi.waitFor(() => { const file = logs.download('p1', meta.sessionId); expect(file.ok && file.value.text).toContain('line 29') })
    const file = logs.download('p1', meta.sessionId)
    expect(file.ok && file.value.filename).toMatch(/^Shop-ios-\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}\.log$/)
  })
})
