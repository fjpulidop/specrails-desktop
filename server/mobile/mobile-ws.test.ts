import { describe, it, expect, vi } from 'vitest'
import { MobileWsBridge, type SocketLike } from './mobile-ws'
import type { WsMessage } from '../types'

class StubSocket implements SocketLike {
  readyState = 1
  sent: unknown[] = []
  closed: { code?: number } | null = null
  terminated = false
  pinged = 0
  private handlers: Record<string, Array<(...a: unknown[]) => void>> = {}
  send(d: string): void { this.sent.push(JSON.parse(d)) }
  on(e: string, cb: (...a: unknown[]) => void): void { (this.handlers[e] ??= []).push(cb) }
  ping(): void { this.pinged++ }
  terminate(): void { this.terminated = true }
  close(code?: number): void { this.closed = { code } }
  emit(e: string, ...a: unknown[]): void { (this.handlers[e] ?? []).forEach((f) => f(...a)) }
}

function sub(s: StubSocket, projects: string[], topics: string[]): void {
  s.emit('message', JSON.stringify({ type: 'subscribe', projects, topics }))
}

describe('MobileWsBridge', () => {
  it('delivers project-scoped topics only to subscribers', () => {
    const bridge = new MobileWsBridge()
    const s = new StubSocket()
    bridge.attach(s, 'dev-1')
    sub(s, ['p1'], ['tickets'])

    const qmsg = { type: 'ticket_updated', projectId: 'p1', ticket: { id: 1 } as never, timestamp: '' } as WsMessage
    bridge.dispatch(qmsg)
    expect(s.sent).toHaveLength(1)

    // Different project → dropped.
    bridge.dispatch({ ...qmsg, projectId: 'p2' } as WsMessage)
    expect(s.sent).toHaveLength(1)

    // Topic not subscribed → dropped.
    bridge.dispatch({ type: 'spec_record_updated', projectId: 'p1', ticketId: 1, timestamp: '' } as unknown as WsMessage)
    expect(s.sent).toHaveLength(1)
  })

  it('tells a phone that follows a project\'s rails when the Spec of a card changes', () => {
    const bridge = new MobileWsBridge()
    const s = new StubSocket()
    bridge.attach(s, 'dev-1')
    sub(s, ['p1'], ['rails'])
    const changed = { type: 'spec_record_updated', projectId: 'p1', ticketId: 7, summary: { id: 7, state: 'stopped', mode: 'alone', conversationId: 'conv-1', title: 'Export', stop: { rule: 'budget', reason: 'The limit ran out.', at: '' } }, timestamp: '' } as unknown as WsMessage
    bridge.dispatch(changed)
    expect(s.sent).toEqual([{ type: 'spec_record_updated', projectId: 'p1', ticketId: 7, summary: { id: 7, state: 'stopped', mode: 'alone', conversationId: 'conv-1', title: 'Export', stop: { rule: 'budget', reason: 'The limit ran out.', at: '' } }, timestamp: '' }])
    // Another project's Spec is not this phone's to hear.
    bridge.dispatch({ ...(changed as unknown as Record<string, unknown>), projectId: 'p2' } as unknown as WsMessage)
    expect(s.sent).toHaveLength(1)
    // A chain of Specs rides on the same topic as the Specs it is made of.
    bridge.dispatch({ type: 'spec_chain_updated', projectId: 'p1', chainId: 'K1', chain: { id: 'K1', name: 'Milestone 1', standing: 'working', total: 2, done: 1 }, timestamp: '' } as unknown as WsMessage)
    expect(s.sent.at(-1)).toMatchObject({ type: 'spec_chain_updated', chainId: 'K1', chain: { name: 'Milestone 1', done: 1 } })
  })

  it('always forwards app-level messages, redacted and translated to the legacy wire type', () => {
    const bridge = new MobileWsBridge()
    const s = new StubSocket()
    bridge.attach(s, 'dev-1') // no subscription
    bridge.dispatch({ type: 'desktop.projects', projects: [{ id: 'p1', path: '/Users/x/p', slug: 's', name: 'n', db_path: '/d', provider: 'claude', providers: ['claude'], added_at: '', last_seen_at: '' }], timestamp: '' } as WsMessage)
    expect(s.sent).toHaveLength(1)
    const msg = s.sent[0] as { type: string; projects: Array<Record<string, unknown>> }
    // mobile-app v1 wire compat — the phone receives the legacy type string.
    expect(msg.type).toBe('hub.projects')
    expect(msg.projects[0].path).toBeUndefined()
    expect(msg.projects[0].db_path).toBeUndefined()
    expect(msg.projects[0].id).toBe('p1')
  })

  it('closes a socket that floods inbound messages', () => {
    const bridge = new MobileWsBridge({ clock: () => 1000 })
    const s = new StubSocket()
    bridge.attach(s, 'dev-1')
    for (let i = 0; i < 242; i++) s.emit('message', JSON.stringify({ type: 'noop' }))
    expect(s.closed?.code).toBe(1008)
  })

  it('closes a socket that sends an oversized frame', () => {
    const bridge = new MobileWsBridge()
    const s = new StubSocket()
    bridge.attach(s, 'dev-1')
    s.emit('message', 'x'.repeat(5000))
    expect(s.closed?.code).toBe(1009)
  })

  it('closeForDevice closes all sockets of a device', () => {
    const bridge = new MobileWsBridge()
    const s1 = new StubSocket(), s2 = new StubSocket(), s3 = new StubSocket()
    bridge.attach(s1, 'dev-1')
    bridge.attach(s2, 'dev-1')
    bridge.attach(s3, 'dev-2')
    bridge.closeForDevice('dev-1')
    expect(s1.closed?.code).toBe(4401)
    expect(s2.closed?.code).toBe(4401)
    expect(s3.closed).toBeNull()
    expect(bridge.socketCount).toBe(1)
  })

  it('heartbeat pings, then terminates an unresponsive socket', () => {
    const bridge = new MobileWsBridge()
    const s = new StubSocket()
    bridge.attach(s, 'dev-1')
    ;(bridge as unknown as { heartbeat(): void }).heartbeat()
    expect(s.pinged).toBe(1)
    // No pong arrived → next beat terminates.
    ;(bridge as unknown as { heartbeat(): void }).heartbeat()
    expect(s.terminated).toBe(true)
  })

  it('start()/stop() are safe and clear sockets', () => {
    const bridge = new MobileWsBridge()
    const s = new StubSocket()
    bridge.attach(s, 'dev-1')
    bridge.start()
    bridge.start() // idempotent
    bridge.stop()
    expect(s.closed?.code).toBe(1001)
    expect(bridge.socketCount).toBe(0)
  })

  it('intersects subscribe.projects against the device ACL (BUG-MOBILE-02)', () => {
    // dev-scoped is granted only p1; dev-open is unrestricted (null).
    const bridge = new MobileWsBridge({
      allowedProjectsFor: (id) => (id === 'dev-scoped' ? new Set(['p1']) : null),
    })
    const scoped = new StubSocket()
    bridge.attach(scoped, 'dev-scoped')
    // Companion tries to subscribe to p1 AND p2 — only p1 should stick.
    sub(scoped, ['p1', 'p2'], ['rails'])

    const changed = (projectId: string) => ({ type: 'spec_record_updated', projectId, ticketId: 1, timestamp: '' }) as unknown as WsMessage
    bridge.dispatch(changed('p1'))
    expect(scoped.sent).toHaveLength(1) // granted project delivered
    bridge.dispatch(changed('p2'))
    expect(scoped.sent).toHaveLength(1) // non-granted project never reaches the device

    // An unrestricted device still gets both.
    const open = new StubSocket()
    bridge.attach(open, 'dev-open')
    sub(open, ['p1', 'p2'], ['rails'])
    bridge.dispatch(changed('p2'))
    expect(open.sent).toHaveLength(1)
  })

  it('removes a socket on close/error events', () => {
    const bridge = new MobileWsBridge()
    const s = new StubSocket()
    bridge.attach(s, 'dev-1')
    expect(bridge.socketCount).toBe(1)
    s.emit('close')
    expect(bridge.socketCount).toBe(0)
  })

  it('carries nothing of what was removed: runs, jobs, loops, queues, the old chat, job tails', () => {
    const bridge = new MobileWsBridge({ missionProjectFor: () => 'p1' })
    const s = new StubSocket()
    bridge.attach(s, 'dev-1')
    sub(s, ['p1'], ['queue', 'phase', 'chat', 'rails', 'missions', 'tickets', 'alerts'])
    s.emit('message', JSON.stringify({ type: 'watch_job', projectId: 'p1', jobId: 'j1' }))
    for (const type of ['queue', 'phase', 'chat_stream', 'spec_draft.update', 'rail.updated', 'rail.job_started', 'rail.pr_state', 'loop.run_started', 'loop.run_progress',
      'loop.limit_pause', 'job.stuck', 'log', 'event', 'cost_alert', 'daily_budget_exceeded', 'desktop_daily_budget_exceeded', 'spec_gen_done', 'flow.state', 'flow.spec', 'agent_pr_decision', 'agent_run_failure']) {
      bridge.dispatch({ type, projectId: 'p1', conversationId: 'c1', jobId: 'j1', processId: 'j1', line: 'x' } as unknown as WsMessage)
    }
    expect(s.sent).toEqual([])
  })
})

describe('mission capabilities and live ACL boundaries', () => {
  it('sends bounded mission invalidations without provider payloads to the authoritative project only', () => {
    const bridge = new MobileWsBridge({ missionProjectFor: id => id === 'c1' ? 'p1' : null })
    const one = new StubSocket(), other = new StubSocket()
    bridge.attach(one, 'all'); bridge.attach(other, 'other')
    sub(one, ['p1'], ['missions']); sub(other, ['p2'], ['missions'])
    bridge.dispatch({ type: 'agent_tool', conversationId: 'c1', tool: 'specrails_specs', input: { token: 'private' }, output: 'private', projectId: 'p2' } as unknown as WsMessage)
    expect(one.sent).toEqual([{ type: 'mission.updated', projectId: 'p1', conversationId: 'c1', event: 'agent_tool', tool: 'specrails_specs' }])
    expect(other.sent).toHaveLength(0)
    bridge.dispatch({ type: 'agent_stream', conversationId: 'foreign', delta: 'private', projectId: 'p1' } as unknown as WsMessage)
    expect(one.sent).toHaveLength(1)
    bridge.dispatch({ type: 'agent_stream', conversationId: 'c1', delta: 'x'.repeat(20000) } as unknown as WsMessage)
    // The next event of the mission carries the held words out first.
    bridge.dispatch({ type: 'agent_done', conversationId: 'c1' } as unknown as WsMessage)
    expect((one.sent[1] as { delta: string }).delta).toHaveLength(16000)
    expect(one.sent[2]).toMatchObject({ event: 'agent_done' })
  })

  it('tells the phone about everything that changes a mission outside the person\'s own turns', () => {
    const bridge = new MobileWsBridge({ missionProjectFor: () => 'p1' })
    const s = new StubSocket(); bridge.attach(s, 'phone'); sub(s, ['p1'], ['missions'])
    const events = ['agent_turn_started', 'agent_turn_done', 'agent_system_row', 'agent_limit_continue', 'agent_network_wait',
      'agent_subagent', 'agent_resident_state', 'agent_input_started', 'agent_message_updated']
    for (const type of events) bridge.dispatch({ type, conversationId: 'c1', fullText: 'private', subagent: { description: 'private' } } as unknown as WsMessage)
    expect(s.sent.map((m) => (m as { event: string }).event)).toEqual(events)
    expect(JSON.stringify(s.sent)).not.toContain('private')
  })

  it('gathers a reply\'s words into few frames, and in order', () => {
    vi.useFakeTimers()
    try {
      const bridge = new MobileWsBridge({ missionProjectFor: () => 'p1' })
      const s = new StubSocket(); bridge.attach(s, 'phone'); sub(s, ['p1'], ['missions'])
      for (const delta of ['Hel', 'lo ', 'there']) bridge.dispatch({ type: 'agent_stream', conversationId: 'c1', delta } as unknown as WsMessage)
      expect(s.sent).toHaveLength(0)
      vi.advanceTimersByTime(150)
      expect(s.sent).toEqual([{ type: 'mission.updated', projectId: 'p1', conversationId: 'c1', event: 'agent_stream', delta: 'Hello there' }])
      bridge.stop()
    } finally { vi.useRealTimers() }
  })

  it('streams words only for the missions on the phone\'s screen', () => {
    vi.useFakeTimers()
    try {
      const bridge = new MobileWsBridge({ missionProjectFor: () => 'p1' })
      const s = new StubSocket(); bridge.attach(s, 'phone'); sub(s, ['p1'], ['missions'])
      s.emit('message', JSON.stringify({ type: 'watch_missions', conversationIds: ['c1'] }))
      bridge.dispatch({ type: 'agent_stream', conversationId: 'c1', delta: 'seen' } as unknown as WsMessage)
      bridge.dispatch({ type: 'agent_stream', conversationId: 'c2', delta: 'unseen' } as unknown as WsMessage)
      bridge.dispatch({ type: 'agent_done', conversationId: 'c2' } as unknown as WsMessage)
      vi.advanceTimersByTime(150)
      expect(s.sent.map((m) => [(m as { conversationId: string }).conversationId, (m as { event: string }).event])).toEqual([['c2', 'agent_done'], ['c1', 'agent_stream']])
      bridge.stop()
    } finally { vi.useRealTimers() }
  })

  it('drops held words when the device loses its grant before they leave', () => {
    let allowed: Set<string> | null = null
    const bridge = new MobileWsBridge({ allowedProjectsFor: () => allowed, missionProjectFor: () => 'p1' })
    const s = new StubSocket(); bridge.attach(s, 'phone'); sub(s, ['p1'], ['missions'])
    bridge.dispatch({ type: 'agent_stream', conversationId: 'c1', delta: 'private' } as unknown as WsMessage)
    allowed = new Set(['p1'])
    ;(bridge as unknown as { _socks: Set<{ deltas: Map<string, unknown> }> })._socks.forEach((sock) => (bridge as unknown as { flushDelta(s: unknown, id: string): void }).flushDelta(sock, 'c1'))
    expect(s.sent).toHaveLength(0)
  })
  it('enforces restrictions immediately without reconnect and filters registry events', () => {
    let allowed: Set<string> | null = null
    const bridge = new MobileWsBridge({ allowedProjectsFor: () => allowed, missionProjectFor: () => 'p1' })
    const socket = new StubSocket(); bridge.attach(socket, 'phone'); sub(socket, ['p1', 'p2'], ['missions', 'rails'])
    allowed = new Set(['p1'])
    bridge.dispatch({ type: 'agent_done', conversationId: 'c1' } as unknown as WsMessage)
    bridge.dispatch({ type: 'spec_record_updated', projectId: 'p2' } as unknown as WsMessage)
    expect(socket.sent).toHaveLength(0)
    bridge.dispatch({ type: 'desktop.projects', projects: [{ id: 'p1' }, { id: 'p2' }] } as unknown as WsMessage)
    expect(socket.sent).toEqual([{ type: 'hub.projects', projects: [{ id: 'p1' }] }])
  })
})

describe('MobileWsBridge inbox nudges', () => {
  const nudge = (projectId: string, type = 'spec_record_updated') => ({ type, projectId, timestamp: '' }) as unknown as WsMessage

  it('sends a bare inbox.changed to subscribers of the inbox topic for that project only', () => {
    const bridge = new MobileWsBridge()
    const s = new StubSocket(), noTopic = new StubSocket()
    bridge.attach(s, 'dev-1'); bridge.attach(noTopic, 'dev-2')
    sub(s, ['p1'], ['inbox']); sub(noTopic, ['p1'], ['tickets'])
    bridge.dispatch(nudge('p1'))
    bridge.dispatch(nudge('p2'))
    bridge.dispatch(nudge('p1', 'spec_chain_updated'))
    bridge.dispatch(nudge('p1', 'jira.outbox_changed'))
    bridge.dispatch(nudge('p1', 'spending.invalidated'))
    // What no longer exists moves nothing.
    bridge.dispatch(nudge('p1', 'rail.pr_state'))
    bridge.dispatch(nudge('p1', 'loop.run_paused'))
    bridge.dispatch(nudge('p1', 'daily_budget_exceeded'))
    expect(s.sent).toEqual([
      { type: 'inbox.changed', projectId: 'p1', reason: 'spec_record_updated' },
      { type: 'inbox.changed', projectId: 'p1', reason: 'spec_chain_updated' },
      { type: 'inbox.changed', projectId: 'p1', reason: 'jira.outbox_changed' },
      { type: 'inbox.changed', projectId: 'p1', reason: 'spending.invalidated' },
    ])
    expect(noTopic.sent).toEqual([])
  })

  it('nudges the inbox when a pinned mission starts or stops waiting for its provider\'s network', () => {
    const bridge = new MobileWsBridge()
    const s = new StubSocket()
    bridge.attach(s, 'dev-1')
    sub(s, ['p1'], ['inbox'])
    bridge.dispatch({ type: 'agent_network_wait', conversationId: 'c1', projectId: 'p1', wait: null, timestamp: 't' } as never)
    bridge.dispatch({ type: 'agent_network_wait', conversationId: 'c2', projectId: null, wait: null, timestamp: 't' } as never)
    expect(s.sent).toEqual([{ type: 'inbox.changed', projectId: 'p1', reason: 'agent_network_wait' }])
  })

  it('never nudges a project the device was not granted', () => {
    const bridge = new MobileWsBridge({ allowedProjectsFor: () => new Set(['p1']) })
    const s = new StubSocket()
    bridge.attach(s, 'dev-1')
    sub(s, ['p1', 'p2'], ['inbox'])
    bridge.dispatch(nudge('p2'))
    expect(s.sent).toEqual([])
  })
})
