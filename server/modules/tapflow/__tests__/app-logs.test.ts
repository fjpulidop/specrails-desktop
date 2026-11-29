import { describe, expect, it } from 'vitest'
import {
  androidCrashFrom, androidLineIsOwn, appLogMatcher, crashReasonFromLog, formatAppCrash, groupAppLog, iosLogPredicate, ipsReportIsFor, ipsReportPid, messageShape,
  parseIosLogLine, parseIpsReport, parseLogcatLine, summarizeAppLog, type AppLogEntry,
} from '../app-logs'

const APP = '/Users/x/Library/Developer/CoreSimulator/Devices/U1/data/Containers/Bundle/Application/B1/Shop.app'
const ios = (over: Record<string, unknown>) => JSON.stringify({
  eventType: 'logEvent', messageType: 'Default', subsystem: '', category: '', timestamp: '2026-11-29 13:01:43.723338+0100',
  processID: 42, threadID: 7, eventMessage: 'hello', processImagePath: `${APP}/Shop`, senderImagePath: `${APP}/Shop`, ...over,
})
let seq = 0
const entry = (over: Partial<AppLogEntry>): AppLogEntry => ({ i: seq++, t: 1_000 + seq, l: 'info', tag: 'app', pid: 1, tid: 1, m: 'line', own: true, ...over })

describe('[spec:mobile-app-logs/app-log-capture] iOS unified log', () => {
  it('scopes the stream to the app executable and leaves out Apple\'s debug chatter', () => {
    expect(iosLogPredicate({ bundleName: 'Shop.app', executable: 'Shop' }))
      .toBe('processImagePath ENDSWITH "/Shop.app/Shop" AND (messageType != debug OR NOT subsystem BEGINSWITH "com.apple.")')
    expect(iosLogPredicate({ bundleName: 'My "App".app', executable: 'My "App"' })).toContain('"/My \\"App\\".app/My \\"App\\""')
  })

  it('parses an NDJSON event with its level, tag, time and owner', () => {
    expect(parseIosLogLine(ios({ messageType: 'Error', subsystem: 'com.shop', category: 'cart', eventMessage: 'Cart failed' }))).toEqual({
      t: Date.parse('2026-11-29T13:01:43.723+01:00'), l: 'error', tag: 'com.shop:cart', pid: 42, tid: 7, m: 'Cart failed', own: true,
    })
    // Apple's frameworks in the app's process are not the app's own lines.
    expect(parseIosLogLine(ios({ subsystem: 'com.apple.UIKit', category: 'KeyWindow' }))).toMatchObject({ l: 'notice', tag: 'com.apple.UIKit:KeyWindow', own: false })
    // No subsystem (NSLog): the app's own when the sender is inside its bundle, a system library otherwise.
    expect(parseIosLogLine(ios({}))).toMatchObject({ tag: 'Shop', own: true })
    expect(parseIosLogLine(ios({ senderImagePath: '/usr/lib/libMobileGestalt.dylib' }))).toMatchObject({ tag: 'libMobileGestalt.dylib', own: false })
    expect(parseIosLogLine(ios({ messageType: 'Fault' }))!.l).toBe('fault')
    expect(parseIosLogLine(ios({ messageType: 'Debug' }))!.l).toBe('debug')
  })

  it('skips the stream header and events that are not messages', () => {
    expect(parseIosLogLine('Filtering the log data using "process == \\"Shop\\""')).toBeNull()
    expect(parseIosLogLine(ios({ eventType: 'activityCreateEvent' }))).toBeNull()
    expect(parseIosLogLine('{ torn')).toBeNull()
  })
})

describe('[spec:mobile-app-logs/app-log-capture] Android logcat', () => {
  it('parses -v epoch lines, with or without the uid column', () => {
    expect(parseLogcatLine('1795950000.123  1234  1250 E ShopRepo: boom: 42')).toEqual({ t: 1795950000123, l: 'error', tag: 'ShopRepo', pid: 1234, tid: 1250, m: 'boom: 42', own: true })
    expect(parseLogcatLine('1795950000.500 10190  1234  1250 W OpenGLRenderer: Failed to choose config')).toMatchObject({ l: 'warning', tag: 'OpenGLRenderer', own: false })
    expect(parseLogcatLine('1795950001.000  1234  1234 I System.out: printed')).toMatchObject({ tag: 'System.out', own: true })
    expect(parseLogcatLine('--------- beginning of main')).toBeNull()
  })

  it('tells the app\'s own lines from the framework and ART (the process name cut to 15 characters)', () => {
    expect(androidLineIsOwn('CartRepository', 'com.jetbrains.kmpapp')).toBe(true)
    expect(androidLineIsOwn('System.err', 'com.jetbrains.kmpapp')).toBe(true)
    expect(androidLineIsOwn('etbrains.kmpapp', 'com.jetbrains.kmpapp')).toBe(false)
    expect(androidLineIsOwn('GraphicsEnvironment', 'com.jetbrains.kmpapp')).toBe(false)
  })

  it('[spec:mobile-app-logs/crash-records] reads the FATAL EXCEPTION block: the cause is the title, the app frames are marked', () => {
    seq = 0
    const lines = [
      entry({ tag: 'AndroidRuntime', l: 'error', pid: 9, m: 'FATAL EXCEPTION: main' }),
      entry({ tag: 'AndroidRuntime', l: 'error', pid: 9, m: 'Process: com.shop, PID: 9' }),
      entry({ tag: 'AndroidRuntime', l: 'error', pid: 9, m: 'java.lang.RuntimeException: Unable to start activity' }),
      entry({ tag: 'AndroidRuntime', l: 'error', pid: 9, m: '\tat android.app.ActivityThread.performLaunchActivity(ActivityThread.java:3)' }),
      entry({ tag: 'AndroidRuntime', l: 'error', pid: 9, m: 'Caused by: java.lang.IllegalStateException: Cart is empty' }),
      entry({ tag: 'AndroidRuntime', l: 'error', pid: 9, m: '\tat com.shop.CartViewModel.total(CartViewModel.kt:42)' }),
      entry({ tag: 'Other', l: 'error', pid: 9, m: 'unrelated' }),
    ]
    expect(androidCrashFrom(lines, 'com.shop')).toEqual({
      at: lines[0]!.t, title: 'java.lang.IllegalStateException', reason: 'Cart is empty', entry: 0,
      frames: [{ text: 'android.app.ActivityThread.performLaunchActivity(ActivityThread.java:3)', own: false }, { text: 'com.shop.CartViewModel.total(CartViewModel.kt:42)', own: true }],
    })
    expect(androidCrashFrom(lines.slice(1), 'com.shop')).toBeNull()
  })
})

describe('[spec:mobile-app-logs/crash-records] iOS crash report', () => {
  const report = (body: Record<string, unknown>, header: Record<string, unknown> = {}) => `${JSON.stringify({ app_name: 'Shop', bundleID: 'com.shop', name: 'Shop', timestamp: '2026-11-29 12:24:57.00 +0100', ...header })}\n${JSON.stringify(body)}`
  const body = {
    pid: 4242, faultingThread: 0,
    exception: { type: 'EXC_BREAKPOINT', signal: 'SIGTRAP' }, termination: { namespace: 'SIGNAL', indicator: 'Trace/BPT trap: 5' },
    usedImages: [{ name: 'libswiftCore.dylib' }, { name: 'Shop.debug.dylib' }],
    threads: [{ frames: [
      { imageIndex: 0, symbol: '_assertionFailure(_:_:file:line:flags:)', symbolLocation: 236 },
      { imageIndex: 1, symbol: 'CartView.total()', symbolLocation: 864, sourceFile: 'CartView.swift', sourceLine: 23 },
      { imageIndex: 0, imageOffset: 4096 },
    ] }],
  }

  it('gives the exception, the reason and the crashing thread with the app\'s own frames marked', () => {
    const crash = parseIpsReport(report(body), { executable: 'Shop' })!
    expect(crash).toMatchObject({ at: Date.parse('2026-11-29T12:24:57.00+01:00'), title: 'EXC_BREAKPOINT (SIGTRAP)', reason: 'Trace/BPT trap: 5' })
    expect(crash.frames).toEqual([
      { text: 'libswiftCore.dylib  _assertionFailure(_:_:file:line:flags:) + 236', own: false },
      { text: 'Shop.debug.dylib  CartView.total() + 864 (CartView.swift:23)', own: true },
      { text: 'libswiftCore.dylib  0x1000', own: false },
    ])
    expect(formatAppCrash({ ...crash, entry: null })).toContain('→ Shop.debug.dylib  CartView.total() + 864 (CartView.swift:23)')
    // The runtime's own message, when the report has it, beats the signal.
    expect(parseIpsReport(report({ ...body, asi: { 'libswiftCore.dylib': ['Fatal error: Index out of range'] } }), { executable: 'Shop' })!.reason).toBe('Fatal error: Index out of range')
  })

  it('knows whose report it is and for which process', () => {
    expect(ipsReportIsFor(report(body), { executable: 'Shop', bundleId: 'com.shop' })).toBe(true)
    expect(ipsReportIsFor(report(body, { app_name: 'Other', bundleID: 'com.other', name: 'Other' }), { executable: 'Shop', bundleId: 'com.shop' })).toBe(false)
    expect(ipsReportPid(report(body))).toBe(4242)
    expect(parseIpsReport('not a report', { executable: 'Shop' })).toBeNull()
  })

  it('takes the reason from the process\'s last words when the report only names the signal', () => {
    seq = 0
    const lines = [entry({ pid: 4242, m: 'loading' }), entry({ pid: 4242, l: 'notice', m: 'Swift/Array.swift:692: Fatal error: Index out of range' }), entry({ pid: 7, m: 'Fatal error: someone else' })]
    expect(crashReasonFromLog(lines, 4242)).toBe('Fatal error: Index out of range')
    expect(crashReasonFromLog(lines.slice(0, 1), 4242)).toBeNull()
  })
})

describe('[spec:mobile-app-logs/log-explorer] queries', () => {
  seq = 0
  const log = [
    entry({ l: 'debug', tag: 'com.shop:net', m: 'GET /cart 200' }),
    entry({ l: 'error', tag: 'com.shop:net', m: 'GET /cart 500 after 120 ms' }),
    entry({ l: 'error', tag: 'com.shop:net', m: 'GET /cart 500 after 98 ms' }),
    entry({ l: 'warning', tag: 'com.apple.UIKit', own: false, m: 'Layout ambiguity' }),
    entry({ l: 'error', tag: 'com.apple.network', own: false, m: 'nw_connection failed' }),
    entry({ l: 'notice', tag: 'Specrails', k: 'marker', m: 'App started (pid 1)' }),
  ]

  it('filters by level, scope, tag and text, and keeps markers on the timeline', () => {
    const matching = (filter: Parameters<typeof appLogMatcher>[0]) => {
      const matcher = appLogMatcher(filter)
      if (!matcher.ok) throw new Error(matcher.error)
      return log.filter(matcher.test).map((line) => line.m)
    }
    // The app scope hides a system warning, never a system error.
    expect(matching({ scope: 'app' })).toEqual(['GET /cart 200', 'GET /cart 500 after 120 ms', 'GET /cart 500 after 98 ms', 'nw_connection failed', 'App started (pid 1)'])
    expect(matching({ scope: 'all', levels: ['warning'] })).toEqual(['Layout ambiguity', 'App started (pid 1)'])
    expect(matching({ scope: 'all', query: '500' })).toEqual(['GET /cart 500 after 120 ms', 'GET /cart 500 after 98 ms'])
    expect(matching({ scope: 'all', query: 'after \\d{3} ms', regex: true })).toEqual(['GET /cart 500 after 120 ms'])
    expect(matching({ scope: 'all', query: 'uikit' })).toEqual(['Layout ambiguity'])
    expect(matching({ scope: 'all', tag: 'com.apple.network' })).toEqual(['nw_connection failed', 'App started (pid 1)'])
    expect(appLogMatcher({ query: '(', regex: true })).toMatchObject({ ok: false })
  })

  it('counts per level in a scope and groups errors by message shape', () => {
    expect(summarizeAppLog(log, 'app').counts).toEqual({ debug: 1, info: 0, notice: 0, warning: 0, error: 3, fault: 0 })
    expect(summarizeAppLog(log, 'all').tags[0]).toEqual({ tag: 'com.shop:net', count: 3 })
    expect(messageShape('GET /cart 500 after 120 ms at 0x1f in 3fa85f64-5717-4562-b3fc-2c963f66afa6')).toBe('GET /cart # after # ms at <hex> in <id>')
    const groups = groupAppLog(log)
    expect(groups[0]).toMatchObject({ level: 'error', tag: 'com.shop:net', count: 2, entry: log[2]!.i })
    expect(groups.map((group) => group.level)).toEqual(['error', 'error', 'warning'])
  })
})
