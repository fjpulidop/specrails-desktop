import { logRejection } from '../util/log-rejection'
import type { SocketLike } from './mobile-ws'

// WebRTC DataChannel transport for the web companion (serverless double-QR
// pairing). Instead of a LAN WSS gateway, the companion connects peer-to-peer
// over a WebRTC DataChannel; this module bridges that channel onto the EXISTING
// mobile semantics so nothing downstream changes:
//   - push frames + per-subscription filtering + redaction + log batching  →
//     reused verbatim by presenting the channel to MobileWsBridge as a SocketLike.
//   - control frames (subscribe / watch_job / unwatch_job)                  →
//     delivered straight to that same bridge.
//   - hello → welcome (device registration + token)                        → new.
//   - rpc → rpc_result (the /v1 allow-list)                                → new.
// The two new flows are dependency-injected so the protocol logic is unit-tested
// without a real WebRTC stack, the database, or the loopback HTTP forward.

const WS_OPEN = 1
const WS_CLOSED = 3

// WebRTC DataChannels carry an SCTP per-message size cap (werift advertises a
// modest maxMessageSize; oversized sends throw). A large rpc_result — e.g. a
// JIRA-backed project's full ticket list — easily exceeds it, and the throw was
// swallowed silently, so the companion just timed out and rendered "0 tickets".
// We split any oversized frame into ordered `__chunk` envelopes and reassemble
// them on the far side. The channel is ordered+reliable, so chunks arrive in
// order; `g` (group id) keeps concurrent large messages from interleaving.
const CHUNK_SIZE = 16000
let _chunkGroup = 0

/** Announced in `welcome`: `ping` frames, and `watch_missions` (live words only for the missions on screen). */
const CHANNEL_FEATURES = ['ping', 'watch_missions'] as const

/** `data` as the frames that cross the wire: itself, or ordered `__chunk` envelopes when it exceeds the safe per-message size. */
function framesOf(data: string): string[] {
  if (data.length <= CHUNK_SIZE) return [data]
  const g = _chunkGroup++
  const n = Math.ceil(data.length / CHUNK_SIZE)
  return Array.from({ length: n }, (_, i) => JSON.stringify({ type: '__chunk', g, i, n, d: data.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE) }))
}

/** Bytes the channel may hold before the sender waits for it to drain. */
const HIGH_WATER_BYTES = 32 * 1024
/** A peer this far behind is not reading: closing it lets the phone reconnect and read a fresh snapshot. */
const MAX_BACKLOG_BYTES = 8 * 1024 * 1024

/**
 * Everything one channel sends, in two lanes. The channel is ordered, so a
 * large answer (a long mission's transcript) written at once would hold back
 * the live words, hints and health checks behind it until it is all through:
 * over a slow link the phone then takes the silence for a dead connection.
 * Here large frames go out chunk by chunk as the channel drains, and small
 * frames pass between the chunks. Small frames keep their order among
 * themselves, and so do large ones.
 */
export class FrameSender {
  private _small: string[] = []
  private _large: string[] = []
  private _backlog = 0

  constructor(private _ch: DataChannelLike) {
    _ch.onDrain?.(() => this._pump())
  }

  send(data: string): void {
    const frames = framesOf(data)
    const lane = frames.length === 1 ? this._small : this._large
    for (const frame of frames) {
      lane.push(frame)
      this._backlog += frame.length
    }
    if (this._backlog > MAX_BACKLOG_BYTES) {
      this.clear()
      this._ch.close?.()
      return
    }
    this._pump()
  }

  clear(): void {
    this._small = []
    this._large = []
    this._backlog = 0
  }

  private _pump(): void {
    while (this._ch.readyState === 'open' && (this._ch.bufferedAmount ?? 0) < HIGH_WATER_BYTES) {
      const frame = this._small.shift() ?? this._large.shift()
      if (frame === undefined) return
      this._backlog -= frame.length
      try {
        this._ch.send(frame)
      } catch {
        return // the channel went away mid-send: onClose reaps it
      }
    }
  }
}

/** Buffers inbound `__chunk` frames and yields the reassembled payload once a
 *  group is complete. Non-chunk frames pass straight through. */
export class ChunkReassembler {
  private _groups = new Map<number, { n: number; parts: string[]; got: number }>()
  // Bounds against a malicious/buggy peer: an unvalidated `n` would
  // `new Array(n).fill('')` (RangeError crash for huge/negative n, or a huge
  // allocation), and never-completing groups would leak forever.
  private static readonly MAX_CHUNKS = 1024
  private static readonly MAX_GROUPS = 64

  /** Returns the string to handle (the frame itself, or a completed
   *  reassembly), or null when more chunks of the group are still pending. */
  push(data: string): string | null {
    if (!data.startsWith('{"type":"__chunk"')) return data
    let p: { g: number; i: number; n: number; d: string }
    try {
      p = JSON.parse(data)
    } catch {
      return data
    }
    if (!p || p.n == null) return data
    // Validate counts/index BEFORE allocating: positive integer n within the
    // ceiling, and i a valid index in [0, n).
    if (!Number.isInteger(p.n) || p.n <= 0 || p.n > ChunkReassembler.MAX_CHUNKS) return null
    if (!Number.isInteger(p.i) || p.i < 0 || p.i >= p.n) return null
    let grp = this._groups.get(p.g)
    if (!grp) {
      // Cap concurrent groups; drop the oldest incomplete one when over the cap
      // so a flood of never-completed groups can't grow memory unbounded.
      if (this._groups.size >= ChunkReassembler.MAX_GROUPS) {
        const oldest = this._groups.keys().next().value
        if (oldest !== undefined) this._groups.delete(oldest)
      }
      grp = { n: p.n, parts: new Array(p.n).fill(''), got: 0 }
      this._groups.set(p.g, grp)
    }
    if (p.i < grp.parts.length && grp.parts[p.i] === '' && grp.got < grp.n) {
      grp.parts[p.i] = p.d
      grp.got++
    }
    if (grp.got < grp.n) return null
    this._groups.delete(p.g)
    return grp.parts.join('')
  }
}

/** Minimal structural view of a WebRTC DataChannel (werift RTCDataChannel or the
 *  browser type), so the wiring adapter and tests can both satisfy it. */
export interface DataChannelLike {
  readonly readyState: string // 'open' | 'closed' | 'connecting' | 'closing'
  /** Bytes queued and not yet on the wire (absent: the channel never pushes back). */
  readonly bufferedAmount?: number
  send(data: string): void
  onMessage(cb: (data: string) => void): void
  onClose(cb: () => void): void
  /** Called each time the queue drains below the channel's low-water mark. */
  onDrain?(cb: () => void): void
  /** Close the channel and its peer connection for real. */
  close?(): void
}

/** How long a closing channel keeps open for its last frame to leave. */
const CLOSE_FLUSH_MS = 400

/** Presents a DataChannel to MobileWsBridge as if it were a ws.WebSocket, so the
 *  existing fan-out (redaction, per-subscription filtering, log batching) is
 *  reused unchanged. WebRTC has no ping/pong frames, so ping() reports liveness
 *  synchronously — DTLS keepalive + onClose drive real liveness. */
export class DataChannelSocket implements SocketLike {
  private _handlers = new Map<string, Array<(...a: unknown[]) => void>>()
  constructor(private _ch: DataChannelLike, private _sender: FrameSender = new FrameSender(_ch)) {}

  get readyState(): number {
    return this._ch.readyState === 'open' ? WS_OPEN : WS_CLOSED
  }

  send(data: string): void {
    this._sender.send(data)
  }

  on(event: string, cb: (...args: unknown[]) => void): void {
    const list = this._handlers.get(event) ?? []
    list.push(cb)
    this._handlers.set(event, list)
  }

  ping(): void {
    this._emit('pong')
  }

  terminate(): void {
    this._emit('close')
    this._ch.close?.()
  }

  /**
   * Leaves the bridge AND closes the channel. Leaving the bridge alone would
   * strand the phone: its requests would still be answered while no event ever
   * reached it again, so nothing would tell it to reconnect.
   */
  close(code?: number): void {
    // 4401 = the device was revoked from the desktop — tell the companion so it
    // drops to the pairing screen instead of silently going stale.
    if (code === 4401) {
      try {
        this._ch.send(JSON.stringify({ type: 'revoked' }))
      } catch {
        /* ignore */
      }
    }
    this._emit('close')
    const timer = setTimeout(() => this._ch.close?.(), code === 4401 ? CLOSE_FLUSH_MS : 0)
    timer.unref?.()
  }

  /** Hand an inbound control frame to the bridge (its `message` listener). */
  deliver(text: string): void {
    this._emit('message', text)
  }

  /** Mark the underlying channel closed (drops the socket from the bridge). */
  closed(): void {
    this._emit('close')
  }

  private _emit(event: string, ...args: unknown[]): void {
    for (const cb of this._handlers.get(event) ?? []) {
      try {
        cb(...args)
      } catch {
        /* a bad listener must not break fan-out */
      }
    }
  }
}

export interface WelcomeResult {
  ok: true
  deviceId: string
  token: string
  hubName: string
  hubInstanceId: string
}

export interface DataChannelPeerDeps {
  /** The reused push/control fan-out. */
  bridge: { attach(ws: SocketLike, deviceId: string): void }
  /** Validate the pairing secret and register the device; returns the welcome. */
  registerDevice: (input: {
    secret: string
    deviceName: string
    platform: string
    token?: string
  }) => Promise<WelcomeResult | { ok: false }>
  /** A device said hello on this channel. `instance`: which running copy of the
   *  app it is (a phone and a browser tab may share one pairing). */
  onWelcome?: (input: { deviceId: string; instance: string | null }) => void
  /** Dispatch a /v1 RPC carrying the device's token; returns status + json. */
  rpcDispatch: (input: {
    method: string
    path: string
    body?: unknown
    token: string
  }) => Promise<{ status: number; json: unknown }>
}

/** One paired companion over one DataChannel. Demultiplexes hello / rpc / control
 *  frames; everything else (push) flows out via the bridge. */
export class DataChannelPeer {
  private _sock: DataChannelSocket
  private _sender: FrameSender
  private _authed = false
  private _token = ''
  private _reasm = new ChunkReassembler()

  constructor(_ch: DataChannelLike, private _deps: DataChannelPeerDeps) {
    this._sender = new FrameSender(_ch)
    this._sock = new DataChannelSocket(_ch, this._sender)
    _ch.onMessage((data) => {
      const full = this._reasm.push(data)
      if (full === null) return
      void this._onMessage(full).catch(logRejection('mobile datachannel message'))
    })
    _ch.onClose(() => {
      this._sender.clear()
      this._sock.closed()
    })
  }

  get authed(): boolean {
    return this._authed
  }

  private _send(obj: unknown): void {
    this._sender.send(JSON.stringify(obj))
  }

  private async _onMessage(data: string): Promise<void> {
    let msg: Record<string, unknown>
    try {
      msg = JSON.parse(data) as Record<string, unknown>
    } catch {
      return
    }

    switch (msg.type) {
      case 'hello': {
        if (this._authed) return
        const secret = typeof msg.sec === 'string' ? msg.sec : ''
        const deviceName = typeof msg.deviceName === 'string' ? msg.deviceName : 'Device'
        const platform = typeof msg.platform === 'string' ? msg.platform : 'web'
        const token = typeof msg.token === 'string' ? msg.token : undefined
        const r = await this._deps.registerDevice({ secret, deviceName, platform, token })
        console.log('[webrtc] hello received; device registered:', r.ok)
        if (!r.ok) {
          this._send({ type: 'pair_denied' })
          return
        }
        this._authed = true
        this._token = r.token
        this._deps.bridge.attach(this._sock, r.deviceId)
        this._send({
          type: 'welcome',
          deviceId: r.deviceId,
          token: r.token,
          // FROZEN field names — mobile pairing wire contract.
          hubName: r.hubName,
          hubInstanceId: r.hubInstanceId,
          // What this Desktop's channel understands beyond the v1 frames.
          features: CHANNEL_FEATURES,
        })
        this._deps.onWelcome?.({ deviceId: r.deviceId, instance: typeof msg.instance === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(msg.instance) ? msg.instance : null })
        return
      }

      // The phone's health check: answered here, ahead of any large answer in flight.
      case 'ping':
        this._send({ type: 'pong', t: typeof msg.t === 'number' ? msg.t : null })
        return

      case 'rpc': {
        const id = typeof msg.id === 'string' ? msg.id : null
        if (!id) return
        if (!this._authed) {
          this._send({ type: 'rpc_result', id, status: 401, json: { error: 'not paired' } })
          return
        }
        const method = typeof msg.method === 'string' ? msg.method : 'GET'
        const path = typeof msg.path === 'string' ? msg.path : ''
        const r = await this._deps.rpcDispatch({ method, path, body: msg.body, token: this._token })
        this._send({ type: 'rpc_result', id, status: r.status, json: r.json })
        return
      }

      default:
        // subscribe / watch_job / unwatch_job — reuse the bridge's inbound logic.
        if (this._authed) this._sock.deliver(data)
    }
  }
}
