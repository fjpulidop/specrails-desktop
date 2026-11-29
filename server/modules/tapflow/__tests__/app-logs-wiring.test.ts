import { describe, expect, it } from 'vitest'
import { initDb } from '../../../db'
import { createMobileRunsStore } from '../adapters/mobile-runs-store'
import { flowLogExcerpt } from '../adapters/flows-service'
import { mobileLogSession } from '../runtime'
import { appLogToolArgs } from '../../../mcp/tools/background'
import type { AppLogEntry } from '../app-logs'

let seq = 0
const entry = (over: Partial<AppLogEntry>): AppLogEntry => ({ i: seq++, t: Date.UTC(2026, 10, 29, 12, 0, seq), l: 'info', tag: 'com.shop', pid: 1, tid: 1, m: 'line', own: true, ...over })

describe('[spec:mobile-app-logs/flow-log-excerpt] a failed flow\'s excerpt', () => {
  it('keeps the warnings and errors logged since the flows started, the app\'s own or any error', () => {
    seq = 0
    const log = [
      entry({ l: 'error', m: 'before the flows' }),
      entry({ l: 'info', m: 'Cart opened' }),
      entry({ l: 'warning', m: 'Slow cart' }),
      entry({ l: 'warning', own: false, tag: 'com.apple.UIKit', m: 'Layout ambiguity' }),
      entry({ l: 'error', own: false, tag: 'com.apple.network', m: 'connection refused' }),
      entry({ k: 'crash', l: 'fault', tag: 'Specrails', m: 'App crashed (pid 1): SIGABRT' }),
    ]
    const excerpt = flowLogExcerpt(log, 1, 'ios')!
    expect(excerpt.split('\n')).toEqual([
      expect.stringMatching(/W {2}1\/1 {2}com\.shop {2}Slow cart$/),
      expect.stringMatching(/E {2}1\/1 {2}com\.apple\.network {2}connection refused$/),
      expect.stringMatching(/── App crashed \(pid 1\): SIGABRT ──$/),
    ])
    expect(flowLogExcerpt(log.slice(0, 2), 1, 'ios')).toBeNull()
  })
})

describe('[spec:mobile-app-logs/agents-read-the-log] which session an agent means', () => {
  it('names the run\'s device session, or the mission\'s newest run with one', () => {
    const db = initDb(':memory:')
    const store = createMobileRunsStore(db)
    store.create({ runId: 'r1', projectId: 'p1', platforms: ['ios', 'android'], targetPath: '/repo', targetKind: 'checkout', deliveryId: null, conversationId: 'c1' })
    store.finish('r1', 'launched', { devices: [{ platform: 'ios', logSessionId: 's-ios' }, { platform: 'android', logSessionId: 's-android' }] })
    store.create({ runId: 'r2', projectId: 'p1', platforms: ['ios'], targetPath: '/repo', targetKind: 'checkout', deliveryId: null, conversationId: 'c1' })
    expect(mobileLogSession(db, { runId: 'r1' })).toEqual({ ok: true, sessionId: 's-ios', runId: 'r1' })
    expect(mobileLogSession(db, { runId: 'r1', platform: 'android' })).toEqual({ ok: true, sessionId: 's-android', runId: 'r1' })
    expect(mobileLogSession(db, { runId: 'r2' })).toEqual({ ok: false, error: 'The app is not running yet: wait for the run to launch it.' })
    // No run named: the mission's newest run that recorded a log (r2 has none yet).
    expect(mobileLogSession(db, { conversationId: 'c1' })).toEqual({ ok: true, sessionId: 's-ios', runId: 'r1' })
    expect(mobileLogSession(db, { conversationId: 'other' })).toMatchObject({ ok: false })
    expect(mobileLogSession(db, { runId: 'missing' })).toMatchObject({ ok: false })
  })
})

describe('mobile_logs tool arguments', () => {
  it('reads /…/ as a regular expression and the cursor as one direction', () => {
    expect(appLogToolArgs({ query: '/HTTP \\d{3}/', cursor: 'before:120', levels: ['error'] })).toEqual({ query: 'HTTP \\d{3}', regex: true, before: 120, levels: ['error'], scope: undefined, limit: undefined })
    expect(appLogToolArgs({ query: 'timeout', cursor: 'around:7' })).toMatchObject({ query: 'timeout', around: 7 })
    expect(appLogToolArgs({ cursor: 'sideways:3' })).not.toHaveProperty('sideways')
  })
})
