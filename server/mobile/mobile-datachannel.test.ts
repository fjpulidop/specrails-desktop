import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'
import { DataChannelPeer, DataChannelSocket, FrameSender, ChunkReassembler, settleReplacedChannels, type DataChannelLike, type DeviceConnection, type WelcomeResult } from './mobile-datachannel'
import { MobileWsBridge } from './mobile-ws'
import type { WsMessage } from '../types'

const flush = () => new Promise<void>((r) => setImmediate(r))

class FakeChannel implements DataChannelLike {
  readyState = 'open'
  sent: string[] = []
  private _msg?: (d: string) => void
  private _close?: () => void

  send(d: string): void {
    this.sent.push(d)
  }
  onMessage(cb: (d: string) => void): void {
    this._msg = cb
  }
  onClose(cb: () => void): void {
    this._close = cb
  }

  recv(obj: unknown): void {
    this._msg?.(JSON.stringify(obj))
  }
  drop(): void {
    this._close?.()
  }
  json(): Array<Record<string, unknown>> {
    return this.sent.map((s) => JSON.parse(s) as Record<string, unknown>)
  }
}

function deps(over: Partial<Parameters<typeof makeDeps>[0]> = {}) {
  return makeDeps(over)
}

function makeDeps(over: {
  registerOk?: boolean
  rpc?: (i: { method: string; path: string; body?: unknown; token: string }) => Promise<{ status: number; json: unknown }>
} = {}) {
  const welcome: WelcomeResult = { ok: true, deviceId: 'dev-1', token: 'tok-1', hubName: 'Mac', hubInstanceId: 'inst-1' }
  const attach = vi.fn()
  const registerDevice = vi.fn(async (i: { secret: string; deviceName: string; platform: string }) =>
    i.secret === 'good' && over.registerOk !== false ? welcome : { ok: false as const },
  )
  const rpcDispatch = vi.fn(
    over.rpc ?? (async () => ({ status: 200, json: { ok: true } })),
  )
  return { bridge: { attach }, registerDevice, rpcDispatch, attach }
}

describe('DataChannelPeer', () => {
  it('a valid hello registers the device, sends welcome, and attaches to the bridge', async () => {
    const ch = new FakeChannel()
    const d = deps()
    new DataChannelPeer(ch, d)
    ch.recv({ type: 'hello', sec: 'good', deviceName: 'iPhone', platform: 'web' })
    await flush()

    const welcome = ch.json().find((f) => f.type === 'welcome')
    expect(welcome).toMatchObject({ deviceId: 'dev-1', token: 'tok-1', hubName: 'Mac', hubInstanceId: 'inst-1' })
    expect(d.attach).toHaveBeenCalledWith(expect.anything(), 'dev-1')
  })

  it('a wrong-secret hello is denied and does not attach', async () => {
    const ch = new FakeChannel()
    const d = deps()
    new DataChannelPeer(ch, d)
    ch.recv({ type: 'hello', sec: 'nope', deviceName: 'x', platform: 'web' })
    await flush()

    expect(ch.json().some((f) => f.type === 'pair_denied')).toBe(true)
    expect(d.attach).not.toHaveBeenCalled()
  })

  it('rejects rpc before pairing with 401', async () => {
    const ch = new FakeChannel()
    new DataChannelPeer(ch, deps())
    ch.recv({ type: 'rpc', id: 'r0', method: 'GET', path: '/v1/projects' })
    await flush()
    const res = ch.json().find((f) => f.type === 'rpc_result')
    expect(res).toMatchObject({ id: 'r0', status: 401 })
  })

  it('sends what was gathered of the missions before the answer to a read of them, and of nothing else', async () => {
    const ch = new FakeChannel()
    const bridge = { attach: vi.fn(), tellMissionsNow: vi.fn(() => { ch.send(JSON.stringify({ type: 'gathered' })) }) }
    new DataChannelPeer(ch, { ...deps(), bridge })
    ch.recv({ type: 'hello', sec: 'good', deviceName: 'iPhone', platform: 'web' })
    await flush()
    ch.recv({ type: 'rpc', id: 'r1', method: 'POST', path: '/v1/mcp/specrails_missions', body: { action: 'get' } })
    await flush()
    ch.recv({ type: 'rpc', id: 'r2', method: 'POST', path: '/v1/mcp/specrails_specs', body: { action: 'list' } })
    await flush()
    expect(ch.json().map((f) => f.type).filter((type) => type !== 'welcome')).toEqual(['gathered', 'rpc_result', 'rpc_result'])
  })

  it('dispatches rpc after pairing and echoes the result with its id', async () => {
    const ch = new FakeChannel()
    const rpc = vi.fn(async () => ({ status: 201, json: { created: true } }))
    const d = deps({ rpc })
    new DataChannelPeer(ch, d)
    ch.recv({ type: 'hello', sec: 'good', deviceName: 'iPhone', platform: 'web' })
    await flush()
    ch.recv({ type: 'rpc', id: 'r1', method: 'POST', path: '/v1/projects/p/tickets/from-prompt', body: { prompt: 'hi' } })
    await flush()

    expect(rpc).toHaveBeenCalledWith({ method: 'POST', path: '/v1/projects/p/tickets/from-prompt', body: { prompt: 'hi' }, token: 'tok-1' })
    const res = ch.json().find((f) => f.type === 'rpc_result' && f.id === 'r1')
    expect(res).toMatchObject({ id: 'r1', status: 201, json: { created: true } })
  })

  it('reuses MobileWsBridge: a subscribed push frame reaches the channel (redacted)', async () => {
    const ch = new FakeChannel()
    const bridge = new MobileWsBridge()
    const register = async () => ({ ok: true as const, deviceId: 'dev-1', token: 'tok-1', hubName: 'Mac', hubInstanceId: 'inst-1' })
    new DataChannelPeer(ch, { bridge, registerDevice: register, rpcDispatch: async () => ({ status: 200, json: {} }) })

    ch.recv({ type: 'hello', sec: 'good', deviceName: 'iPhone', platform: 'web' })
    await flush()
    ch.recv({ type: 'subscribe', projects: ['p1'], topics: ['rails'] })
    await flush()

    bridge.dispatch({ type: 'spec_record_updated', projectId: 'p1', specId: 7 } as unknown as WsMessage)

    expect(ch.json().some((f) => f.type === 'spec_record_updated' && f.projectId === 'p1')).toBe(true)
  })

  it('splits an oversized rpc_result into __chunk frames that reassemble to the original', async () => {
    const ch = new FakeChannel()
    const bridge = new MobileWsBridge()
    const register = async () => ({ ok: true as const, deviceId: 'dev-1', token: 'tok-1', hubName: 'Mac', hubInstanceId: 'inst-1' })
    // A big JIRA-style ticket list — well over the per-message size cap.
    const tickets = Array.from({ length: 5000 }, (_, i) => ({ id: i, title: `Ticket ${i}`, status: i % 2 ? 'todo' : 'done' }))
    new DataChannelPeer(ch, {
      bridge,
      registerDevice: register,
      rpcDispatch: async () => ({ status: 200, json: { tickets } }),
    })
    ch.recv({ type: 'hello', sec: 'good', deviceName: 'iPhone', platform: 'web' })
    await flush()
    ch.sent.length = 0 // discard the welcome frame
    ch.recv({ type: 'rpc', id: 'r1', method: 'GET', path: '/v1/projects/p1/tickets' })
    await flush()

    const frames = ch.json()
    expect(frames.length).toBeGreaterThan(1) // it actually chunked
    expect(frames.every((f) => f.type === '__chunk')).toBe(true)

    // Reassembling the chunks yields the original rpc_result verbatim.
    const reasm = new ChunkReassembler()
    let full: string | null = null
    for (const raw of ch.sent) full = reasm.push(raw) ?? full
    expect(full).not.toBeNull()
    const decoded = JSON.parse(full!) as { type: string; id: string; status: number; json: { tickets: unknown[] } }
    expect(decoded.type).toBe('rpc_result')
    expect(decoded.id).toBe('r1')
    expect(decoded.json.tickets).toHaveLength(5000)
  })

  it('ChunkReassembler passes non-chunk frames straight through', () => {
    const reasm = new ChunkReassembler()
    const frame = JSON.stringify({ type: 'welcome', deviceId: 'd' })
    expect(reasm.push(frame)).toBe(frame)
  })

  it('drops cleanly when the channel closes', async () => {
    const ch = new FakeChannel()
    const bridge = new MobileWsBridge()
    const register = async () => ({ ok: true as const, deviceId: 'dev-1', token: 'tok-1', hubName: 'Mac', hubInstanceId: 'inst-1' })
    new DataChannelPeer(ch, { bridge, registerDevice: register, rpcDispatch: async () => ({ status: 200, json: {} }) })
    ch.recv({ type: 'hello', sec: 'good', deviceName: 'iPhone', platform: 'web' })
    await flush()
    expect(bridge.socketCount).toBe(1)
    ch.drop()
    expect(bridge.socketCount).toBe(0)
  })
})

describe('FrameSender', () => {
  /** A channel that takes bytes only while its queue is short, and drains on demand. */
  class SlowChannel extends FakeChannel {
    bufferedAmount = 0
    closed = 0
    private _drain?: () => void
    override send(d: string): void { super.send(d); this.bufferedAmount += d.length }
    onDrain(cb: () => void): void { this._drain = cb }
    close(): void { this.closed++ }
    drain(): void { this.bufferedAmount = 0; this._drain?.() }
  }

  it('lets live frames pass between the chunks of a large answer', () => {
    const ch = new SlowChannel()
    const sender = new FrameSender(ch)
    sender.send(JSON.stringify({ type: 'rpc_result', json: 'x'.repeat(200_000) }))
    const before = ch.sent.length
    expect(before).toBeGreaterThan(0)
    expect(before).toBeLessThan(13) // it waits for the channel instead of writing it all
    sender.send(JSON.stringify({ type: 'pong' }))
    expect(ch.json().some((f) => f.type === 'pong')).toBe(false)
    ch.drain()
    expect(ch.json()[before]).toEqual({ type: 'pong' }) // the very next frame
    for (let i = 0; i < 20; i++) ch.drain()
    const reasm = new ChunkReassembler()
    let full: string | null = null
    for (const raw of ch.sent) { const r = reasm.push(raw); if (r && r.includes('rpc_result')) full = r }
    expect((JSON.parse(full!) as { json: string }).json).toHaveLength(200_000)
  })

  it('closes a channel that stopped reading rather than hold everything for it', () => {
    const ch = new SlowChannel()
    const sender = new FrameSender(ch)
    for (let i = 0; i < 50; i++) sender.send('x'.repeat(200_000))
    expect(ch.closed).toBe(1)
  })
})

describe('DataChannelSocket closing', () => {
  it('closes the channel itself, so the phone reconnects instead of going deaf', async () => {
    const ch = Object.assign(new FakeChannel(), { close: vi.fn() })
    const sock = new DataChannelSocket(ch)
    const left = vi.fn()
    sock.on('close', left)
    sock.close(1008)
    expect(left).toHaveBeenCalledOnce()
    await vi.waitFor(() => expect(ch.close).toHaveBeenCalledOnce())
  })
})

describe('DataChannelPeer handshake extras', () => {
  it('answers ping at once, announces what the channel understands and names the app instance', async () => {
    const ch = new FakeChannel()
    const onWelcome = vi.fn()
    new DataChannelPeer(ch, { ...deps(), onWelcome })
    ch.recv({ type: 'hello', sec: 'good', deviceName: 'iPhone', platform: 'web', instance: 'abcd1234' })
    await flush()
    expect(ch.json().find((f) => f.type === 'welcome')?.features).toEqual(['ping', 'watch_missions', 'desktop_ping', 'auth'])
    expect(onWelcome).toHaveBeenCalledWith({ deviceId: 'dev-1', instance: 'abcd1234' })
    ch.recv({ type: 'ping', t: 7 })
    await flush()
    expect(ch.json().at(-1)).toEqual({ type: 'pong', t: 7 })
  })
})

describe('DataChannelPeer liveness (a phone that vanished without closing)', () => {
  /** A channel whose transport acknowledges what Desktop sends only while the phone is there. */
  class TransportChannel extends FakeChannel {
    phoneThere = true
    acks = 0
    closed = 0
    keepalives = 0
    bufferedAmount = 0
    override send(d: string): void { super.send(d); if (this.phoneThere) this.acks++; else this.bufferedAmount += d.length }
    keepalive(): void { this.keepalives++; if (this.phoneThere) this.acks++; else this.bufferedAmount += 1 }
    acked(): number { return this.acks }
    close(): void { this.closed++; this.readyState = 'closed' }
  }

  const register = async () => ({ ok: true as const, deviceId: 'dev-1', token: 'tok-1', hubName: 'Mac', hubInstanceId: 'inst-1' })
  const liveness = { probeEveryMs: 15_000, silentAfterMs: 60_000, drainStallMs: 30_000 }

  async function paired(bridge: MobileWsBridge, ch: FakeChannel = new TransportChannel(), hello: Record<string, unknown> = {}) {
    const peer = new DataChannelPeer(ch, { bridge, registerDevice: register, rpcDispatch: async () => ({ status: 200, json: {} }) }, liveness)
    ch.recv({ type: 'hello', sec: 'good', deviceName: 'iPhone', platform: 'web', ...hello })
    await vi.advanceTimersByTimeAsync(0)
    ch.recv({ type: 'subscribe', projects: ['p1'], topics: ['rails'] })
    return { ch: ch as TransportChannel, peer }
  }

  beforeEach(() => { vi.useFakeTimers(); vi.spyOn(console, 'log').mockImplementation(() => {}) })
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

  it('nudges a quiet channel at the transport, and closes the one whose phone never acknowledges', async () => {
    const bridge = new MobileWsBridge()
    const { ch, peer } = await paired(bridge)
    ch.phoneThere = false
    await vi.advanceTimersByTimeAsync(30_000)
    expect(ch.keepalives).toBeGreaterThan(0)
    expect(bridge.socketCount).toBe(1)
    // The last sign of life (the welcome's acknowledgement) was seen at the first check.
    await vi.advanceTimersByTimeAsync(45_000)
    expect(ch.closed).toBe(1)
    expect(bridge.socketCount).toBe(0)
    expect(peer.alive()).toBe(false)
  })

  it("never sends an app-level ping to a phone that did not say it answers one (today's Companion)", async () => {
    const bridge = new MobileWsBridge()
    const { ch } = await paired(bridge)
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(ch.json().some((f) => f.type === 'ping')).toBe(false)
    expect(ch.keepalives).toBeGreaterThan(0)
    expect(ch.closed).toBe(0)
    expect(bridge.socketCount).toBe(1)
  })

  it('a phone that answers pings (hello.features: pong) is asked with one, and any frame back answers it', async () => {
    const bridge = new MobileWsBridge()
    const ch = Object.assign(new TransportChannel(), { acked: () => null })
    await paired(bridge, ch, { features: ['pong'] })
    for (let i = 0; i < 8; i++) {
      await vi.advanceTimersByTimeAsync(15_000)
      ch.recv({ type: 'pong', t: i })
    }
    expect(ch.json().filter((f) => f.type === 'ping').length).toBeGreaterThan(0)
    expect(ch.closed).toBe(0)
    expect(bridge.socketCount).toBe(1)
  })

  it('keeps a channel on which nothing can be observed (no acknowledgements, no pings) until it closes', async () => {
    const bridge = new MobileWsBridge()
    bridge.start()
    const { ch } = await paired(bridge, Object.assign(new TransportChannel(), { acked: () => null }))
    ch.phoneThere = false
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(ch.closed).toBe(0)
    expect(bridge.socketCount).toBe(1)
    bridge.stop()
  })

  it('closes a channel whose queued data stops draining, before the silence limit', async () => {
    const bridge = new MobileWsBridge()
    const { ch } = await paired(bridge)
    ch.recv({ type: 'subscribe', projects: ['p1'], topics: ['rails'] })
    ch.phoneThere = false
    for (let second = 0; second < 50; second++) {
      bridge.dispatch({ type: 'spec_record_updated', projectId: 'p1', specId: 7 } as unknown as WsMessage)
      await vi.advanceTimersByTimeAsync(1_000)
      if (ch.closed) break
    }
    expect(ch.closed).toBe(1)
    expect(bridge.socketCount).toBe(0)
  })

  it("the bridge's heartbeat no longer gets a pong from a phone that is gone", async () => {
    const bridge = new MobileWsBridge()
    bridge.start()
    const { ch } = await paired(bridge, Object.assign(new TransportChannel(), { close: () => {} }))
    ch.phoneThere = false
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    expect(bridge.socketCount).toBe(0)
    bridge.stop()
  })

  it('verify() closes a channel left behind, and keeps one that answers', async () => {
    const bridge = new MobileWsBridge()
    const left = await paired(bridge)
    const live = await paired(bridge)
    left.ch.phoneThere = false
    left.peer.verify(10_000)
    live.peer.verify(10_000)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(left.ch.closed).toBe(1)
    expect(live.ch.closed).toBe(0)
    expect(bridge.socketCount).toBe(1)
  })

  describe('a same-device hello (a phone back from the background opens a new connection)', () => {
    const connection = (peer: DataChannelPeer, deviceId = 'dev-1', owner: string | null = null): DeviceConnection => ({ deviceId, owner, channel: peer })
    const replacedLines = () => vi.mocked(console.log).mock.calls.map((call) => call.join(' ')).filter((line) => line.includes('replaced by a newer connection from the same device'))

    /** Says hello for the device on `fresh`, over every connection listed; returns what was retired at once. */
    function hello(fresh: DeviceConnection, all: DeviceConnection[]): DeviceConnection[] {
      const retired: DeviceConnection[] = []
      settleReplacedChannels(fresh, all, (c) => retired.push(c), { inUseWithinMs: 15_000, withinMs: 10_000 })
      return retired
    }

    it('closes an old channel that only acknowledges (no app frame) after 10 s', async () => {
      const bridge = new MobileWsBridge()
      const old = await paired(bridge)
      // Its app went quiet; its transport still acknowledges every keepalive.
      await vi.advanceTimersByTimeAsync(20_000)
      expect(old.peer.silentFor()).toBeLessThan(15_000)
      expect(old.peer.appQuietFor()).toBeGreaterThanOrEqual(15_000)
      const fresh = await paired(bridge)
      const all = [connection(old.peer), connection(fresh.peer)]
      expect(hello(all[1]!, all)).toEqual([])
      await vi.advanceTimersByTimeAsync(9_900)
      expect(old.ch.closed).toBe(0)
      expect(bridge.socketCount).toBe(2)
      await vi.advanceTimersByTimeAsync(100)
      expect(old.ch.closed).toBe(1)
      expect(fresh.ch.closed).toBe(0)
      expect(bridge.socketCount).toBe(1)
      expect(old.ch.keepalives).toBeGreaterThan(0) // it kept acknowledging the whole time
      expect(replacedLines()).toEqual([expect.stringContaining('no app frame within 10 s')])
    })

    it('keeps an old channel whose app sends a frame within 10 s', async () => {
      const bridge = new MobileWsBridge()
      const old = await paired(bridge)
      await vi.advanceTimersByTimeAsync(20_000)
      const fresh = await paired(bridge)
      const all = [connection(old.peer), connection(fresh.peer)]
      hello(all[1]!, all)
      await vi.advanceTimersByTimeAsync(6_000)
      old.ch.recv({ type: 'rpc', id: 'r1', method: 'GET', path: '/v1/x' }) // someone uses that tab
      await vi.advanceTimersByTimeAsync(30_000)
      expect(old.ch.closed).toBe(0)
      expect(bridge.socketCount).toBe(2)
      expect(replacedLines()).toEqual([])
    })

    it('asks a phone that answers pings with one, and its pong keeps the channel', async () => {
      const bridge = new MobileWsBridge()
      const old = await paired(bridge, new TransportChannel(), { features: ['pong'] })
      await vi.advanceTimersByTimeAsync(20_000)
      const pingsBefore = old.ch.json().filter((f) => f.type === 'ping').length
      const fresh = await paired(bridge)
      const all = [connection(old.peer), connection(fresh.peer)]
      hello(all[1]!, all)
      const ping = old.ch.json().filter((f) => f.type === 'ping')
      expect(ping.length).toBe(pingsBefore + 1)
      old.ch.recv({ type: 'pong', t: ping.at(-1)!.t })
      await vi.advanceTimersByTimeAsync(10_000)
      expect(old.ch.closed).toBe(0)
    })

    it('never affects channels of other devices', async () => {
      const bridge = new MobileWsBridge()
      const idle = await paired(bridge)
      const gone = await paired(bridge)
      gone.ch.phoneThere = false
      await vi.advanceTimersByTimeAsync(20_000)
      const fresh = await paired(bridge)
      const all = [connection(idle.peer, 'dev-2'), connection(gone.peer, 'dev-3'), connection(fresh.peer, 'dev-1')]
      expect(hello(all[2]!, all)).toEqual([])
      await vi.advanceTimersByTimeAsync(11_000)
      expect(idle.ch.closed).toBe(0)
      expect(gone.ch.closed).toBe(0)
      expect(bridge.socketCount).toBe(3)
      expect(replacedLines()).toEqual([])
    })

    it('keeps today\'s check for a channel used in the last 15 s: any sign of life within 10 s keeps it', async () => {
      const bridge = new MobileWsBridge()
      const tab = await paired(bridge)
      const left = await paired(bridge)
      left.ch.phoneThere = false
      await vi.advanceTimersByTimeAsync(5_000)
      const fresh = await paired(bridge)
      const all = [connection(tab.peer), connection(left.peer), connection(fresh.peer)]
      expect(hello(all[2]!, all)).toEqual([])
      await vi.advanceTimersByTimeAsync(10_000)
      expect(tab.ch.closed).toBe(0) // only its transport answered, and that is enough while it is used
      expect(left.ch.closed).toBe(1)
      expect(replacedLines()).toEqual([expect.stringContaining('no sign of life within 10 s')])
    })

    it('closes at once a channel silent for 15 s, and an older connection of the same app instance', async () => {
      const bridge = new MobileWsBridge()
      const silent = await paired(bridge)
      silent.ch.phoneThere = false
      await vi.advanceTimersByTimeAsync(20_000)
      const sameApp = await paired(bridge)
      const fresh = await paired(bridge)
      const all = [connection(silent.peer), connection(sameApp.peer, 'dev-1', 'dev-1:phone-0001'), connection(fresh.peer, 'dev-1', 'dev-1:phone-0001')]
      expect(hello(all[2]!, all)).toEqual([all[0], all[1]])
      expect(silent.ch.closed).toBe(1)
      expect(replacedLines()).toEqual([expect.stringContaining('no sign of life for 15 s'), expect.stringContaining('the same app instance')])
    })
  })

  it('broadcast work does not grow with phones that are gone', async () => {
    let lookups = 0
    const bridge = new MobileWsBridge({ missionProjectFor: () => { lookups++; return 'p1' } })
    const phones = await Promise.all(Array.from({ length: 6 }, () => paired(bridge)))
    for (const { ch } of phones) ch.recv({ type: 'subscribe', projects: ['p1'], topics: ['missions', 'rails'] })
    for (const { ch } of phones.slice(1)) ch.phoneThere = false
    await vi.advanceTimersByTimeAsync(75_000)
    expect(bridge.socketCount).toBe(1)
    const before = phones.map(({ ch }) => ch.sent.length)
    for (let i = 0; i < 100; i++) bridge.dispatch({ type: 'agent_usage', conversationId: 'c1' } as unknown as WsMessage)
    const after = phones.map(({ ch }) => ch.sent.length)
    expect(after[0]! - before[0]!).toBe(100)
    expect(after.slice(1)).toEqual(before.slice(1)) // nothing is queued for the gone phones
    expect(lookups).toBe(100) // one lookup per event, not per socket
  })
})
