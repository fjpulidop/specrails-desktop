import { describe, it, expect, vi } from 'vitest'
import { DataChannelPeer, DataChannelSocket, FrameSender, ChunkReassembler, type DataChannelLike, type WelcomeResult } from './mobile-datachannel'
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
    ch.recv({ type: 'subscribe', projects: ['p1'], topics: ['queue'] })
    await flush()

    bridge.dispatch({ type: 'queue', projectId: 'p1', jobs: [], paused: false, activeJobId: null } as unknown as WsMessage)

    expect(ch.json().some((f) => f.type === 'queue' && f.projectId === 'p1')).toBe(true)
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
    expect(ch.json().find((f) => f.type === 'welcome')?.features).toEqual(['ping', 'watch_missions'])
    expect(onWelcome).toHaveBeenCalledWith({ deviceId: 'dev-1', instance: 'abcd1234' })
    ch.recv({ type: 'ping', t: 7 })
    await flush()
    expect(ch.json().at(-1)).toEqual({ type: 'pong', t: 7 })
  })
})
