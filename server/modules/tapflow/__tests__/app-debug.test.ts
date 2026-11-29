import { describe, expect, it, vi } from 'vitest'
import { cpuPercent, networkDigest, networkRequests, parseFootprint, parseMacPs, parseMeminfoPss, parseProcStat, summarizePerf, type PerfSample } from '../app-debug'
import { createAppPerf } from '../adapters/app-perf'

describe('[spec:mobile-app-debug/app-performance] the app\'s CPU and memory', () => {
  it('reads macOS ps, footprint, Android /proc and dumpsys meminfo', () => {
    expect(parseMacPs('  1:02.53  46208\n')).toEqual({ cpuSeconds: 62.53, rssKb: 46208 })
    expect(parseMacPs('1-02:00:01.00 10')).toEqual({ cpuSeconds: 93_601, rssKb: 10 })
    expect(parseFootprint('Runner [1]: 64-bit\n    phys_footprint: 224725608 B\n    phys_footprint_peak: 240274024 B')).toBe(224_725_608)
    const stat = '9877 (roid.demo debug) S 365 365 0 0 -1 4194624 65289 0 1 0 252 68 0 0 20 0 44 0\nName: x\nVmRSS:\t  104080 kB\n'
    expect(parseProcStat(stat)).toEqual({ cpuTicks: 320, rssKb: 104_080 })
    expect(parseMeminfoPss('           TOTAL PSS:   134296            TOTAL RSS:   105720')).toBe(134_296 * 1024)
    expect(cpuPercent({ t: 0, cpuSeconds: 10 }, { t: 2_000, cpuSeconds: 10.5 })).toBe(25)
    expect(cpuPercent(null, { t: 2_000, cpuSeconds: 10.5 })).toBeNull()
  })

  it('summarises a window: averages, peaks, restarts and a steady memory growth', () => {
    const samples: PerfSample[] = Array.from({ length: 90 }, (_value, index) => ({ t: index * 2_000, pid: 7, cpu: index % 10, memory: 100e6 + index * 2_000 * 10 }))
    samples.unshift({ t: -2_000, pid: 6, cpu: 50, memory: 300e6 })
    const summary = summarizePerf(samples)
    expect(summary).toMatchObject({ samples: 91, restarts: 1, cpu: { peak: 50, now: 9 }, memory: { peak: 300e6, start: 100e6 } })
    // 10 bytes per ms on the current process = 600 KB per minute.
    expect(summary.memoryGrowthPerMinute).toBe(600_000)
    expect(summarizePerf([]).cpu.average).toBeNull()
  })

  it('samples the process the log capture follows, across a relaunch', async () => {
    let pid = 41, cpu = 1
    const exec = vi.fn(async (command: string) => command.endsWith('footprint')
      ? { code: 0, stdout: 'phys_footprint: 1000 B', stderr: '' }
      : { code: 0, stdout: `0:0${(cpu += 0.5).toFixed(2)} 10`, stderr: '' })
    let t = 0
    const perf = createAppPerf({ appOn: () => ({ sessionId: 's', platform: 'ios', appId: 'com.shop', pid, serial: null }), exec, intervalMs: 5, now: () => (t += 1_000) })
    perf.follow('U1', 'r1')
    await vi.waitFor(() => expect(perf.samples('U1', 'r1')!.length).toBeGreaterThan(2))
    pid = 42
    await vi.waitFor(() => expect(perf.samples('U1', 'r1')!.some((sample) => sample.pid === 42)).toBe(true))
    const samples = perf.samples('U1', 'r1')!
    expect(samples[0]).toMatchObject({ pid: 41, cpu: null, memory: 1000 })
    expect(samples[1]!.cpu).toBe(50)
    expect(samples.find((sample) => sample.pid === 42)!.cpu).toBeNull()
    expect(perf.samples('U1', 'other-run')).toBeNull()
    perf.stop('U1')
  })
})

describe('[spec:mobile-app-debug/network-requests] the app\'s requests from CFNetwork\'s log (iOS)', () => {
  const line = (i: number, m: string) => ({ i, t: 1_000 + i, m })
  const entries = [
    line(1, 'Task <C0BBF4DD-E770-468B-B222-CACE4777FC0C>.<1> resuming, timeouts(60.0, 120.0)'),
    line(2, '[C1 94178331-B53E-4A2B-8275-6B4F57F7706F Hostname#34931dcd:443 quic-connection, url: https://restcountries.com/v2/all, attribution: developer, context: x'),
    line(3, 'Task <C0BBF4DD-E770-468B-B222-CACE4777FC0C>.<1> setting up Connection 1'),
    line(4, 'Task <C0BBF4DD-E770-468B-B222-CACE4777FC0C>.<1> received response, status 301 content U'),
    line(5, 'Task <C0BBF4DD-E770-468B-B222-CACE4777FC0C>.<1> summary for redirection {transaction_duration_ms=260, response_status=301, connection=1}'),
    line(6, 'Task <AAAAAAAA-0000-0000-0000-000000000001>.<2> resuming'),
    line(7, 'Task <AAAAAAAA-0000-0000-0000-000000000001>.<2> now using Connection 1'),
    line(8, 'Task <AAAAAAAA-0000-0000-0000-000000000001>.<2> summary for task success {transaction_duration_ms=74, response_status=200, request_bytes=210, response_bytes=425, cache_hit=false}'),
    line(9, 'Task <BBBBBBBB-0000-0000-0000-000000000002>.<1> resuming'),
    line(10, 'Task <BBBBBBBB-0000-0000-0000-000000000002>.<1> finished with error [-1009] Error Domain=NSURLErrorDomain Code=-1009 "The Internet connection appears to be offline." UserInfo={...}'),
    line(11, 'Task <BBBBBBBB-0000-0000-0000-000000000002>.<1> summary for task failure {transaction_duration_ms=3}'),
  ]

  it('rebuilds each request: URL, status, timing, bytes, redirects and errors', () => {
    const requests = networkRequests(entries)
    expect(requests).toHaveLength(3)
    expect(requests[0]).toMatchObject({ url: 'https://restcountries.com/v2/all', hostOnly: false, status: 301, outcome: 'redirect', durationMs: 260, lines: [1, 3, 4, 5] })
    // A reused connection: its URL is the first request's, so only the host is certain.
    expect(requests[1]).toMatchObject({ url: 'https://restcountries.com/v2/all', hostOnly: true, status: 200, outcome: 'success', durationMs: 74, requestBytes: 210, responseBytes: 425, cached: false })
    expect(requests[2]).toMatchObject({ url: null, outcome: 'failure', error: 'The Internet connection appears to be offline. (NSURLErrorDomain -1009)', durationMs: 3 })
    expect(networkDigest(requests)).toMatchObject({ total: 3, failed: 1, hosts: [{ host: 'restcountries.com', count: 2 }], slowest: [{ durationMs: 260 }, { durationMs: 74 }, { durationMs: 3 }] })
  })
})
