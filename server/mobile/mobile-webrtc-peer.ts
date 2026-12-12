import { RTCPeerConnection, type RTCDataChannel } from 'werift'
import { safeEqual } from '../auth'
import { DataChannelPeer, PROBE_EVERY_MS, type ChannelLivenessOptions, type DataChannelLike, type DataChannelPeerDeps, type WelcomeResult } from './mobile-datachannel'
import { logRejection } from '../util/log-rejection'

// werift runtime glue: the desktop is the WebRTC *offerer*. It creates a peer +
// DataChannel, emits an offer SDP (for the first QR), then applies the scanned
// answer SDP. The protocol on top of the channel is handled by DataChannelPeer
// (unit-tested); this file is the thin, runtime-only wiring around werift.

export interface MobileWebrtcGatewayDeps {
  /** Creates (or, with a known token, re-uses) the device. `requireExistingToken`
   *  is forwarded for the reconnect path: when set, only an already-paired,
   *  non-revoked device token may re-register (no mint). See BUG-AUTH-01. */
  registerDevice: (input: {
    deviceName: string
    platform: string
    token?: string
    requireExistingToken?: boolean
  }) => Promise<WelcomeResult | { ok: false }>
  rpcDispatch: DataChannelPeerDeps['rpcDispatch']
  bridge: DataChannelPeerDeps['bridge']
  /** How a paired channel is checked for a phone that is gone (tests shorten it). */
  liveness?: ChannelLivenessOptions & { verifyWithinMs?: number }
}

/** How often a peer that lost its path is asked again whether it is there: longer than one whole round of werift's check (a 4–6 s wait, then seven tries over 6.4 s). */
const RECHECK_MS = 15_000
/** How long a peer may stay without a path, silent, before it is closed. */
const LOST_AFTER_MS = 60_000
/**
 * When a device says hello again, its other connections must show a sign of
 * life within this long or be closed: a phone that lost its link reconnects on
 * a new one and leaves the old one behind, still "open" for WebRTC.
 */
const VERIFY_ON_RECONNECT_MS = 10_000
/** How often idle peer connections nobody uses any more are looked for. */
const SWEEP_EVERY_MS = 60_000
/** An offer nobody answered for this long is dropped (a new pairing makes a new one). */
const OFFER_MAX_AGE_MS = 15 * 60_000
/** A connection neither offered nor live for this long is an orphan (offers gather ICE for at most a few seconds). */
const ORPHAN_AFTER_MS = 60_000

/** A live connection: when it last said something, and whose it is. */
interface ActivePeer {
  lastHeard: number
  /** `<deviceId>:<app instance>` once welcomed (null: an app that does not say). */
  owner: string | null
  /** The paired device, once welcomed. */
  deviceId: string | null
  recheck: ReturnType<typeof setInterval> | null
  lostAt: number | null
  /** The protocol on the channel (liveness checks). */
  channel: DataChannelPeer | null
}

interface PendingOffer {
  pc: RTCPeerConnection
  secret: string
  peer: ActivePeer
  /** When the offer was made (epoch ms). */
  at: number
}

/** Default slot for the QR-pairing flow (a single un-keyed offer at a time). */
const QR_KEY = '__qr__'

export class MobileWebrtcGateway {
  // Pending (un-answered) offers keyed by room/device id. A single slot would be
  // CLOBBERED when multiple devices reconnect in one poll cycle: device B's
  // createOffer closed device A's still-open offer, and acceptAnswer applied A's
  // answer to whatever happened to be pending. Per-room keying isolates them.
  private _pending = new Map<string, PendingOffer>()
  private _active = new Map<RTCPeerConnection, ActivePeer>()
  /** Every connection made and not closed yet, with when it was made (orphan sweep). */
  private _open = new Map<RTCPeerConnection, number>()
  private _sweep: ReturnType<typeof setInterval> | null = null

  constructor(private _deps: MobileWebrtcGatewayDeps) {}

  /** Drop the open (un-answered) offer for one room (default = QR slot). */
  clearOffer(key: string = QR_KEY): void {
    const p = this._pending.get(key)
    if (p) {
      this._pending.delete(key)
      this._close(p.pc)
    }
  }

  /** Create a fresh pairing offer (peer + DataChannel + gathered offer SDP).
   *  Replaces any previously-open offer FOR THE SAME ROOM. Returns the SDP to
   *  embed in the QR / post to the room's mailbox.
   *
   *  The QR slot (default key) is FIRST-TIME pairing: the secret rides the QR the
   *  desktop user scans, and a successful secret check mints a new device.
   *  A per-room key (reconnect, key !== QR_KEY) goes through a PUBLIC mailbox, so
   *  the secret is NOT the credential there — the companion MUST present its
   *  existing device token (`requireExistingToken`). This blocks a mailbox reader
   *  from minting a device with the broadcast secret alone (BUG-AUTH-01). */
  async createOffer(secret: string, key: string = QR_KEY): Promise<{ sdp: string }> {
    this.clearOffer(key)
    const isReconnect = key !== QR_KEY
    const pc = new RTCPeerConnection({ iceServers: [] })
    this._open.set(pc, Date.now())
    this._startSweep()
    const dc = pc.createDataChannel('mobile')
    const peer: ActivePeer = { lastHeard: Date.now(), owner: null, deviceId: null, recheck: null, lostAt: null, channel: null }

    // The companion peer activates when the channel opens.
    //  - QR pairing: validate `hello.sec` against THIS connection's offer secret
    //    (captured in this closure) — not a global pending secret, which is
    //    already null by the time hello arrives. A pass may mint a device.
    //  - Reconnect: the secret is NOT trusted (it travelled a public mailbox);
    //    require a valid existing device token instead, and never mint.
    peer.channel = new DataChannelPeer(toChannelLike(dc, { heard: () => { peer.lastHeard = Date.now() }, close: () => this._retire(pc, peer) }), {
      onWelcome: ({ deviceId, instance }) => this._claim(pc, peer, deviceId, instance ? `${deviceId}:${instance}` : null),
      registerDevice: async (input) => {
        if (isReconnect) {
          return this._deps.registerDevice({
            deviceName: input.deviceName,
            platform: input.platform,
            token: input.token,
            requireExistingToken: true,
          })
        }
        return input.secret && safeEqual(input.secret, secret)
          ? this._deps.registerDevice({ deviceName: input.deviceName, platform: input.platform, token: input.token })
          : { ok: false }
      },
      rpcDispatch: this._deps.rpcDispatch,
      bridge: this._deps.bridge,
    }, this._deps.liveness)

    pc.connectionStateChange.subscribe((s) => {
      console.log('[webrtc] pc connectionState:', s)
      if (s === 'disconnected') {
        // Not the end: a lost packet or a Wi-Fi hiccup looks like this. The
        // channel keeps working once the path is back, so ask again instead of
        // dropping the phone (see _recheck).
        this._recheck(pc, peer)
        return
      }
      if (s === 'connected') this._recovered(peer)
      if (s === 'failed' || s === 'closed') {
        this._recovered(peer)
        this._active.delete(pc)
        // Drop this pc from whichever room slot still holds it.
        if (this._pending.get(key)?.pc === pc) this._pending.delete(key)
        // A failed connection is closed for real: its channel would otherwise stay "open" for good.
        if (s === 'failed') this._close(pc)
        else this._open.delete(pc)
      }
    })

    const offer = await pc.createOffer()
    await pc.setLocalDescription(offer)
    await waitIceComplete(pc)
    const sdp = pc.localDescription?.sdp
    if (!sdp) {
      this._close(pc)
      throw new Error('no local description after ICE gathering')
    }
    console.log(`[webrtc] offer ready: ${(sdp.match(/a=candidate/g) ?? []).length} ICE candidates`)
    this._pending.set(key, { pc, secret, peer, at: Date.now() })
    return { sdp }
  }

  /** Apply the companion's scanned answer SDP to the open offer FOR THE SAME ROOM
   *  and keep the connection alive for the session. */
  async acceptAnswer(sdp: string, key: string = QR_KEY): Promise<{ ok: boolean }> {
    const p = this._pending.get(key)
    if (!p) return { ok: false }
    try {
      console.log(`[webrtc] applying answer: ${(sdp.match(/a=candidate/g) ?? []).length} ICE candidates`)
      await p.pc.setRemoteDescription({ type: 'answer', sdp })
      this._active.set(p.pc, p.peer)
      this._pending.delete(key)
      return { ok: true }
    } catch {
      return { ok: false }
    }
  }

  /** Tear down every peer (gateway stopping / disabled). */
  stop(): void {
    if (this._sweep) clearInterval(this._sweep)
    this._sweep = null
    for (const key of [...this._pending.keys()]) this.clearOffer(key)
    for (const [pc, peer] of this._active) {
      this._recovered(peer)
      this._close(pc)
    }
    this._active.clear()
    for (const pc of [...this._open.keys()]) this._close(pc)
  }

  /**
   * Close what nobody uses any more: offers left unanswered, and connections
   * that are neither offered nor live (an earlier failure path left them open).
   * Runs every minute while the gateway has connections. Exposed for tests.
   */
  sweep(now = Date.now()): void {
    for (const [key, offer] of [...this._pending]) {
      if (now - offer.at >= OFFER_MAX_AGE_MS) this.clearOffer(key)
    }
    const offered = new Set([...this._pending.values()].map((offer) => offer.pc))
    for (const [pc, bornAt] of [...this._open]) {
      if (this._active.has(pc) || offered.has(pc) || now - bornAt < ORPHAN_AFTER_MS) continue
      console.log('[webrtc] closing an orphaned peer connection')
      this._close(pc)
    }
  }

  /** Connections made and not closed yet (tests, diagnostics). */
  get openCount(): number {
    return this._open.size
  }

  private _startSweep(): void {
    if (this._sweep) return
    this._sweep = setInterval(() => {
      this.sweep()
      if (this._open.size === 0 && this._sweep) { clearInterval(this._sweep); this._sweep = null }
    }, SWEEP_EVERY_MS)
    this._sweep.unref?.()
  }

  /** Live connections (tests, diagnostics). */
  get activeCount(): number {
    return this._active.size
  }

  /**
   * `pc` now speaks for `owner`: an older connection of the same running app
   * (it reconnected before the old one was known to be dead) is closed, so it
   * neither lingers nor keeps receiving every event. The device's other
   * connections (an app that does not name its instance, which is every
   * Companion before instances, or a second tab on the same pairing) are
   * closed at once when they have been silent for a while, and otherwise must
   * show a sign of life within {@link VERIFY_ON_RECONNECT_MS}: their transport
   * acknowledges at once when they are there, so a live second tab stays.
   */
  private _claim(pc: RTCPeerConnection, peer: ActivePeer, deviceId: string, owner: string | null): void {
    peer.owner = owner
    peer.deviceId = deviceId
    const silentAfter = (this._deps.liveness?.probeEveryMs ?? PROBE_EVERY_MS)
    for (const [other, info] of [...this._active]) {
      if (other === pc) continue
      if (owner && info.owner === owner) { this._retire(other, info); continue }
      if (info.deviceId !== deviceId) continue
      const silent = info.channel?.silentFor() ?? null
      if (silent !== null && silent >= silentAfter) this._retire(other, info)
      else info.channel?.verify(this._deps.liveness?.verifyWithinMs ?? VERIFY_ON_RECONNECT_MS)
    }
  }

  /** Close one connection for good and forget it. */
  private _retire(pc: RTCPeerConnection, peer: ActivePeer): void {
    this._recovered(peer)
    this._active.delete(pc)
    this._close(pc)
  }

  /**
   * The path to the phone stopped answering. werift stops checking for good
   * after one missed round (about six seconds), so a short cut would read as
   * `disconnected` for the rest of the session: run its check again until it
   * answers, and close the peer only when it has been silent for a minute.
   */
  private _recheck(pc: RTCPeerConnection, peer: ActivePeer): void {
    peer.lostAt ??= Date.now()
    if (peer.recheck) return
    peer.recheck = setInterval(() => {
      const now = Date.now()
      if (now - Math.max(peer.lostAt ?? now, peer.lastHeard) >= LOST_AFTER_MS) {
        this._retire(pc, peer)
        return
      }
      for (const transport of pc.iceTransports) {
        // Not in werift's typings: the method that starts the check at connection time.
        try { (transport.connection as unknown as { queryConsent?: () => void }).queryConsent?.() } catch { /* closing */ }
      }
    }, RECHECK_MS)
    peer.recheck.unref?.()
  }

  private _recovered(peer: ActivePeer): void {
    if (peer.recheck) clearInterval(peer.recheck)
    peer.recheck = null
    peer.lostAt = null
  }

  private _close(pc: RTCPeerConnection): void {
    this._open.delete(pc)
    try {
      void pc.close().catch(logRejection('mobile WebRTC peer close'))
    } catch {
      /* ignore */
    }
  }
}

/** The channel refills once this little is left to send. */
const LOW_WATER_BYTES = 16 * 1024
/** A transport keepalive: one binary byte, which no Companion version reads. */
const KEEPALIVE = Buffer.from([0])

/**
 * The highest TSN the far side acknowledged (SCTP cumulative ack), or null.
 * Not in werift's typings: its association keeps it as `lastSackedTsn`. Only a
 * live peer moves it, whatever its app does, so it is the liveness signal
 * werift itself does not use (its channel stays "open" after the peer vanished).
 */
function ackedTsn(dc: RTCDataChannel): number | null {
  try {
    const association = (dc.sctp as unknown as { sctp?: { lastSackedTsn?: unknown } } | undefined)?.sctp
    const tsn = association?.lastSackedTsn
    return typeof tsn === 'number' && Number.isFinite(tsn) ? tsn : null
  } catch {
    return null
  }
}

function toChannelLike(dc: RTCDataChannel, on: { heard: () => void; close: () => void }): DataChannelLike {
  dc.stateChanged.subscribe((s) => console.log('[webrtc] datachannel state:', s))
  dc.bufferedAmountLowThreshold = LOW_WATER_BYTES
  return {
    get readyState() {
      return dc.readyState
    },
    get bufferedAmount() {
      return dc.bufferedAmount
    },
    send: (data) => dc.send(data),
    onMessage: (cb) => {
      dc.onMessage.subscribe((d) => {
        on.heard()
        cb(typeof d === 'string' ? d : d.toString('utf8'))
      })
    },
    onClose: (cb) => {
      dc.stateChanged.subscribe((s) => {
        if (s === 'closed') cb()
      })
    },
    onDrain: (cb) => {
      dc.bufferedAmountLow.subscribe(() => cb())
    },
    close: on.close,
    acked: () => ackedTsn(dc),
    // Binary: the Companion drops binary frames before reading them; its SCTP stack still acknowledges.
    keepalive: () => dc.send(KEEPALIVE),
  }
}

/** Vanilla ICE: resolve once gathering completes so the offer SDP carries all
 *  candidates (there's no trickle channel — the SDP travels by QR). */
function waitIceComplete(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve()
  return new Promise<void>((resolve) => {
    let done = false
    const finish = () => {
      if (!done) {
        done = true
        resolve()
      }
    }
    pc.iceGatheringStateChange.subscribe((s) => {
      if (s === 'complete') finish()
    })
    const t = setTimeout(finish, 3000)
    t.unref?.()
  })
}
