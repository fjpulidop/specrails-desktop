import { newPairNonce, type PairProof } from './mobile-pair-code'
import { logRejection } from '../util/log-rejection'
import type { SocketLike } from './mobile-ws'

// WebRTC DataChannel transport for the web companion (serverless double-QR
// pairing). Instead of a LAN WSS gateway, the companion connects peer-to-peer
// over a WebRTC DataChannel; this module bridges that channel onto the EXISTING
// mobile semantics so nothing downstream changes:
//   - push frames + per-subscription filtering + redaction + log batching  →
//     reused verbatim by presenting the channel to MobileWsBridge as a SocketLike.
//   - control frames (subscribe / watch_missions)                             →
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

/**
 * Announced in `welcome`: `ping` frames (answered with `pong`), `watch_missions`
 * (live words only for the missions on screen) and `desktop_ping`: a phone whose
 * `hello.features` lists `pong` gets `{type:'ping',t}` on a quiet channel and
 * answers `{type:'pong',t}`. Phones that do not say so are never sent one.
 * `auth`: on a reconnect this Desktop proves who it is before the phone sends
 * its token (`auth_start` → `auth_proof`, see mobile-pair-code.ts). A phone that
 * has seen it never again reconnects to a Desktop that cannot.
 */
const CHANNEL_FEATURES = ['ping', 'watch_missions', 'desktop_ping', 'auth'] as const

/** A paired channel quiet for half of this gets a nudge (checks run every third of it). */
export const PROBE_EVERY_MS = 15_000
/**
 * A phone that shows no sign of life for this long is gone, and its channel is
 * closed. WebRTC does not notice a phone that vanished without closing (killed,
 * out of network, asleep): its channel stayed "open" for good while every
 * mission event kept being queued for it. The phone reconnects on its own when
 * it comes back. Only applied where a sign of life can be observed without the
 * phone's app (transport acknowledgements) or the phone said it answers pings.
 */
const SILENT_AFTER_MS = 60_000
/** Data waiting for a channel that acknowledges none of it for this long: the peer is gone. */
const DRAIN_STALL_MS = 30_000
/**
 * When a device says hello on a new channel, each of its older channels must
 * show life within this long or be closed: a phone back from the background
 * opens a new connection and leaves the old one behind (see
 * {@link settleReplacedChannels}).
 */
export const VERIFY_ON_RECONNECT_MS = 10_000

/** What the log says when a same-device hello closes an older channel. */
const REPLACED = 'replaced by a newer connection from the same device'

export interface ChannelLivenessOptions {
  probeEveryMs?: number
  silentAfterMs?: number
  drainStallMs?: number
  now?: () => number
}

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

  /** Bytes waiting in this sender (not yet handed to the channel). */
  get backlog(): number {
    return this._backlog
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
  /**
   * A counter the transport moves each time the far side acknowledges what was
   * sent (WebRTC: the SCTP cumulative ack). It proves the phone is there even
   * when its app says nothing back. Absent or null: only frames from the phone
   * count as a sign of life.
   */
  acked?(): number | null
  /**
   * Send something the far side's transport acknowledges and its app ignores
   * (WebRTC: a 1-byte binary message; the Companion drops binary frames), so
   * an idle channel still yields acknowledgements.
   */
  keepalive?(): void
}

/** How long a closing channel keeps open for its last frame to leave. */
const CLOSE_FLUSH_MS = 400

/** Presents a DataChannel to MobileWsBridge as if it were a ws.WebSocket, so the
 *  existing fan-out (redaction, per-subscription filtering, log batching) is
 *  reused unchanged. WebRTC has no ping/pong frames: ping() answers with what
 *  `alive` knows (DataChannelPeer: a sign of life from the phone in the last
 *  minute), so the bridge's heartbeat drops a channel nobody answers on. */
export class DataChannelSocket implements SocketLike {
  private _handlers = new Map<string, Array<(...a: unknown[]) => void>>()
  constructor(
    private _ch: DataChannelLike,
    private _sender: FrameSender = new FrameSender(_ch),
    private _alive: () => boolean = () => _ch.readyState === 'open',
  ) {}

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
    if (this._alive()) this._emit('pong')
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
  bridge: { attach(ws: SocketLike, deviceId: string): void; tellMissionsNow?(): void }
  /** Validate the pairing secret and register the device; returns the welcome. */
  registerDevice: (input: {
    secret: string
    deviceName: string
    platform: string
    token?: string
    /** Code pairing: what the phone committed to and revealed on this channel (see mobile-pair-code.ts). */
    proof?: PairProof | null
    /** Code pairing: asks the phone on this channel whether it is still there (it may have left while the person decided). */
    stillThere?: () => Promise<boolean>
  }) => Promise<WelcomeResult | { ok: false }>
  /** Reconnect: Desktop's proof of identity for this connection (null: nothing to prove with). */
  proveIdentity?: (phoneNonce: string) => { nonce: string; proof: string } | null
  /** Code pairing: the phone withdrew before it was paired (the person cancelled there). */
  onPairingCancelled?: () => void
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

/** How long a phone has to answer that it is still there, once the person confirmed a pairing by code. */
const PAIR_ACK_WAIT_MS = 5000

/** What a same-device hello did to an older channel: kept, asked to show life, or closed. */
type ReplacementOutcome = 'kept' | 'verifying' | 'closed'

/** One paired companion over one DataChannel. Demultiplexes hello / rpc / control
 *  frames; everything else (push) flows out via the bridge.
 *
 *  Once paired it also watches that the phone is still there, without asking
 *  anything of the phone's app: every frame from it, and every transport
 *  acknowledgement of what Desktop sent (`acked`), is a sign of life. A quiet
 *  channel gets a transport keepalive (or a `ping` when the phone said it
 *  answers one). A channel with no sign of life for {@link SILENT_AFTER_MS}, or
 *  whose queued data has not drained for {@link DRAIN_STALL_MS}, is closed and
 *  leaves the bridge, so broadcasts never pile up for a phone that is gone. */
export class DataChannelPeer {
  private _sock: DataChannelSocket
  private _sender: FrameSender
  /** Code pairing: the phone's commitment and the nonce Desktop answered with. */
  private _pairing: { commit: string; desktopNonce: string } | null = null
  private _registering = false
  private _refused = false
  private _proved = false
  private _ack: ((there: boolean) => void) | null = null
  private _authed = false
  private _token = ''
  private _reasm = new ChunkReassembler()
  private _closed = false
  private _lastSign: number
  /** Signs of life so far (a verification compares it before and after asking). */
  private _signs = 0
  private _ackMark: number | null = null
  /** Frames the phone's app sent (a transport acknowledgement or a keepalive's is not one). */
  private _appFrames = 0
  private _lastAppFrame: number | null = null
  private _probe: ReturnType<typeof setInterval> | null = null
  private _verify: ReturnType<typeof setTimeout> | null = null
  /** The pending verification only takes an app frame (see {@link replaced}). */
  private _verifyNeedsAppFrame = false
  /** The phone said (`hello.features: ['pong']`) it answers Desktop's `ping`. */
  private _answersPing = false
  /** Since when queued data has not drained (null: draining, or nothing queued). */
  private _stuckSince: number | null = null
  private _lastBuffered = 0
  private readonly _probeEveryMs: number
  private readonly _silentAfterMs: number
  private readonly _drainStallMs: number
  private readonly _now: () => number

  constructor(private _ch: DataChannelLike, private _deps: DataChannelPeerDeps, options: ChannelLivenessOptions = {}) {
    this._probeEveryMs = options.probeEveryMs ?? PROBE_EVERY_MS
    this._silentAfterMs = options.silentAfterMs ?? SILENT_AFTER_MS
    this._drainStallMs = options.drainStallMs ?? DRAIN_STALL_MS
    this._now = options.now ?? Date.now
    this._lastSign = this._now()
    this._sender = new FrameSender(_ch)
    this._sock = new DataChannelSocket(_ch, this._sender, () => this.alive())
    _ch.onMessage((data) => {
      // Everything that arrives was sent by the phone's app.
      this._appFrames++
      this._lastAppFrame = this._now()
      this._sign()
      const full = this._reasm.push(data)
      if (full === null) return
      void this._onMessage(full).catch(logRejection('mobile datachannel message'))
    })
    _ch.onClose(() => {
      this._stopWatching()
      this._sender.clear()
      this._sock.closed()
    })
  }

  get authed(): boolean {
    return this._authed
  }

  /**
   * Whether the phone can be known to be there without waiting for it to talk:
   * the transport reports acknowledgements, or the phone answers pings.
   */
  private _observable(): boolean {
    return this._ackMark !== null || this._answersPing
  }

  /** The phone showed a sign of life within the last {@link SILENT_AFTER_MS} (an open channel nothing can be observed on counts as alive). */
  alive(): boolean {
    if (this._closed) return false
    this._readAcks()
    if (!this._observable()) return this._ch.readyState === 'open'
    return this._now() - this._lastSign < this._silentAfterMs
  }

  /** How long the phone has shown no sign of life (null when nothing can be observed on this channel). */
  silentFor(): number | null {
    if (this._closed) return null
    this._readAcks()
    return this._observable() ? this._now() - this._lastSign : null
  }

  /**
   * Nudge the phone now and close the channel unless it shows a sign of life
   * within `withinMs`. Used when the same device says hello on another
   * channel: this one may be what it left behind when it lost the link. A live
   * one (a second tab on the same pairing) acknowledges at once and stays.
   */
  verify(withinMs: number): void {
    if (this._closed || !this._authed) return
    this._readAcks() // acknowledgements of earlier frames are not an answer to this question
    if (!this._observable()) return
    const before = this._signs
    this._nudge()
    this._await(withinMs, false, () => {
      this._readAcks()
      if (this._signs === before) this._evict(`${REPLACED} (no sign of life within ${Math.round(withinMs / 1000)} s)`)
    })
  }

  /** How long ago the phone's app last sent a frame (null: never, or the channel is closed). */
  appQuietFor(): number | null {
    if (this._closed || this._lastAppFrame === null) return null
    return this._now() - this._lastAppFrame
  }

  /**
   * The same device said hello on another channel: this one may be what a
   * phone back from the background left behind. Its transport may still
   * acknowledge everything (the phone's network stack is alive), so an
   * acknowledgement proves nothing here:
   *
   * - used (an app frame within `inUseWithinMs`): {@link verify}, any sign of
   *   life within `withinMs` keeps it (a second tab someone is using);
   * - silent for `inUseWithinMs` (no acknowledgement either): closed now;
   * - otherwise it must send an app frame within `withinMs` (a phone that
   *   answers pings is asked with one) or it is closed. An idle tab closed this
   *   way reconnects when it is used.
   */
  replaced(options: { inUseWithinMs?: number; withinMs?: number } = {}): ReplacementOutcome {
    if (this._closed || !this._authed) return 'kept'
    const inUseWithinMs = options.inUseWithinMs ?? PROBE_EVERY_MS
    const withinMs = options.withinMs ?? VERIFY_ON_RECONNECT_MS
    const appQuiet = this.appQuietFor()
    if (appQuiet !== null && appQuiet < inUseWithinMs) {
      this.verify(withinMs)
      return this._verify ? 'verifying' : 'kept'
    }
    const silent = this.silentFor()
    if (silent !== null && silent >= inUseWithinMs) {
      this._evict(`${REPLACED} (no sign of life for ${Math.round(silent / 1000)} s)`)
      return 'closed'
    }
    // An earlier hello already asked: its deadline stands.
    if (this._verify && this._verifyNeedsAppFrame) return 'verifying'
    const before = this._appFrames
    if (this._answersPing) this._send({ type: 'ping', t: this._now() })
    this._await(withinMs, true, () => {
      if (this._appFrames === before) this._evict(`${REPLACED} (no app frame within ${Math.round(withinMs / 1000)} s)`)
    })
    return 'verifying'
  }

  /** Run `check` after `withinMs` (one pending verification per channel: the newest replaces it). */
  private _await(withinMs: number, needsAppFrame: boolean, check: () => void): void {
    if (this._verify) clearTimeout(this._verify)
    this._verifyNeedsAppFrame = needsAppFrame
    this._verify = setTimeout(() => {
      this._verify = null
      this._verifyNeedsAppFrame = false
      check()
    }, withinMs)
    this._verify.unref?.()
  }

  private _sign(): void {
    this._signs++
    this._lastSign = this._now()
  }

  /** The transport acknowledged something new since the last look: the phone is there. True when it moved. */
  private _readAcks(): boolean {
    const acked = this._ch.acked?.() ?? null
    if (acked === null) return false
    const moved = this._ackMark !== null && acked !== this._ackMark
    if (moved) this._sign()
    this._ackMark = acked
    return moved
  }

  /** Give a live phone something to acknowledge: a ping it said it answers, else a transport keepalive. */
  private _nudge(): void {
    if (this._answersPing) {
      this._send({ type: 'ping', t: this._now() })
      return
    }
    // Without acknowledgements to read, a keepalive would prove nothing.
    if (this._ackMark === null || (this._ch.bufferedAmount ?? 0) >= HIGH_WATER_BYTES) return
    try {
      this._ch.keepalive?.()
    } catch {
      /* the channel went away: onClose reaps it */
    }
  }

  private _startWatching(): void {
    if (this._probe || this._closed) return
    this._sign()
    this._readAcks()
    // Looked at a few times per limit, so a limit is not overshot by a whole period.
    this._probe = setInterval(() => this._tick(), Math.max(1_000, Math.min(this._probeEveryMs, this._drainStallMs) / 3))
    this._probe.unref?.()
  }

  private _tick(): void {
    if (this._closed || this._ch.readyState !== 'open') return
    const signsBefore = this._signs
    const acked = this._readAcks()
    const now = this._now()
    // Data waiting that nothing drains: the peer stopped taking it.
    const buffered = this._ch.bufferedAmount ?? 0
    const drained = acked || buffered < this._lastBuffered || this._signs !== signsBefore
    this._lastBuffered = buffered
    if (buffered + this._sender.backlog === 0 || drained) this._stuckSince = null
    else this._stuckSince ??= now
    if (this._stuckSince !== null && now - this._stuckSince >= this._drainStallMs) {
      this._evict(`its queued data has not drained for ${Math.round((now - this._stuckSince) / 1000)} s`)
      return
    }
    if (!this._observable()) return
    const quiet = now - this._lastSign
    if (quiet >= this._silentAfterMs) {
      this._evict(`no sign of life for ${Math.round(quiet / 1000)} s`)
      return
    }
    // Something to acknowledge: a live phone's stack answers it even when its app is idle.
    if (quiet >= this._probeEveryMs / 2) this._nudge()
  }

  private _stopWatching(): void {
    this._closed = true
    if (this._probe) clearInterval(this._probe)
    if (this._verify) clearTimeout(this._verify)
    this._probe = null
    this._verify = null
  }

  /** The phone is gone: leave the bridge now and close the channel and its peer connection. */
  private _evict(reason: string): void {
    if (this._closed) return
    this._stopWatching()
    console.log(`[webrtc] closing a companion channel: ${reason}`)
    this._sender.clear()
    this._sock.closed()
    this._ch.close?.()
  }

  /** One round trip on the channel: true when the phone answers in time. */
  private _askStillThere(): Promise<boolean> {
    if (this._refused || this._ch.readyState !== 'open') return Promise.resolve(false)
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => { if (this._ack === done) this._ack = null; resolve(false) }, PAIR_ACK_WAIT_MS)
      timer.unref?.()
      const done = (there: boolean): void => { clearTimeout(timer); resolve(there) }
      this._ack = done
      this._send({ type: 'pair_confirm' })
    })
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
      case 'pair_start': {
        // Code pairing, before hello: the phone commits to its nonce, then gets
        // Desktop's. Once only: a second commitment would let it choose again.
        if (this._authed || this._pairing || this._refused || typeof msg.c !== 'string') return
        this._pairing = { commit: msg.c, desktopNonce: newPairNonce() }
        this._send({ type: 'pair_nonce', n: this._pairing.desktopNonce })
        return
      }
      case 'auth_start': {
        // Before its hello, a reconnecting phone asks Desktop to prove itself.
        // Once per channel: a second ask would be a second proof to collect.
        if (this._authed || this._proved || typeof msg.n !== 'string') return
        this._proved = true
        const proof = this._deps.proveIdentity?.(msg.n) ?? null
        this._send(proof ? { type: 'auth_proof', n: proof.nonce, p: proof.proof } : { type: 'auth_none' })
        return
      }
      case 'pair_ack': {
        const acked = this._ack
        this._ack = null
        acked?.(true)
        return
      }
      case 'pair_cancel': {
        // The person cancelled on the phone while Desktop was asking: stop asking.
        if (this._authed || !this._pairing || this._refused) return
        this._refused = true
        this._ack?.(false)
        this._ack = null
        this._deps.onPairingCancelled?.()
        return
      }
      case 'hello': {
        if (this._authed || this._registering || this._refused) return
        const secret = typeof msg.sec === 'string' ? msg.sec : ''
        const deviceName = typeof msg.deviceName === 'string' ? msg.deviceName : 'Device'
        const platform = typeof msg.platform === 'string' ? msg.platform : 'web'
        const token = typeof msg.token === 'string' ? msg.token : undefined
        const proof = this._pairing && typeof msg.pairNonce === 'string' ? { ...this._pairing, phoneNonce: msg.pairNonce } : null
        // A code pairing waits here for the person: a second hello meanwhile is not a second request.
        this._registering = true
        let r: WelcomeResult | { ok: false }
        try {
          r = await this._deps.registerDevice({ secret, deviceName, platform, token, proof, stillThere: () => this._askStillThere() })
        } finally {
          this._registering = false
        }
        console.log('[webrtc] hello received; device registered:', r.ok)
        if (!r.ok) {
          // A pairing by code gets one answer: the same connection cannot ask the person again.
          if (this._pairing) this._refused = true
          this._send({ type: 'pair_denied' })
          return
        }
        this._authed = true
        this._token = r.token
        // Optional and additive: a phone that lists `pong` gets app-level pings.
        this._answersPing = Array.isArray(msg.features) && msg.features.includes('pong')
        this._startWatching()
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

      // The answer to Desktop's own ping: arriving was the point (see _sign).
      case 'pong':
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
        // What a read of a mission already has goes before it: an app that adds what arrives to what it read would have it twice.
        if (path.endsWith('/specrails_missions')) this._deps.bridge.tellMissionsNow?.()
        this._send({ type: 'rpc_result', id, status: r.status, json: r.json })
        return
      }

      default:
        // subscribe / watch_missions — reuse the bridge's inbound logic.
        if (this._authed) this._sock.deliver(data)
    }
  }
}

/** A welcomed connection, as the gateway tracks it. */
export interface DeviceConnection {
  /** `<deviceId>:<app instance>` (null: an app that does not name its instance). */
  owner: string | null
  deviceId: string | null
  channel: DataChannelPeer | null
}

/**
 * `fresh` just said hello. An older connection of the same running app
 * (`owner`) is closed now: the app moved to the new one. The device's other
 * connections (an app that does not name its instance, which is every
 * Companion so far, or a second tab on the same pairing) go through
 * {@link DataChannelPeer.replaced}. Connections of other devices are never
 * touched. `retire` is the gateway's own teardown (idempotent).
 */
export function settleReplacedChannels<C extends DeviceConnection>(
  fresh: C,
  connections: Iterable<C>,
  retire: (connection: C) => void,
  options: { inUseWithinMs?: number; withinMs?: number } = {},
): void {
  for (const other of connections) {
    if (other === fresh) continue
    if (fresh.owner && other.owner === fresh.owner) {
      console.log(`[webrtc] closing a companion channel: ${REPLACED} (the same app instance)`)
      retire(other)
      continue
    }
    if (!fresh.deviceId || other.deviceId !== fresh.deviceId) continue
    if (other.channel?.replaced(options) === 'closed') retire(other)
  }
}
