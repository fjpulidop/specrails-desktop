import { RTCPeerConnection, type RTCDataChannel } from 'werift'
import { safeEqual } from '../auth'
import { DataChannelPeer, type DataChannelLike, type DataChannelPeerDeps, type WelcomeResult } from './mobile-datachannel'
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
}

/** How often a peer that lost its path is asked again whether it is there: longer than one whole round of werift's check (a 4–6 s wait, then seven tries over 6.4 s). */
const RECHECK_MS = 15_000
/** How long a peer may stay without a path, silent, before it is closed. */
const LOST_AFTER_MS = 60_000

/** A live connection: when it last said something, and whose it is. */
interface ActivePeer {
  lastHeard: number
  /** `<deviceId>:<app instance>` once welcomed (null: an app that does not say). */
  owner: string | null
  recheck: ReturnType<typeof setInterval> | null
  lostAt: number | null
}

interface PendingOffer {
  pc: RTCPeerConnection
  secret: string
  peer: ActivePeer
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
    const dc = pc.createDataChannel('mobile')
    const peer: ActivePeer = { lastHeard: Date.now(), owner: null, recheck: null, lostAt: null }

    // The companion peer activates when the channel opens.
    //  - QR pairing: validate `hello.sec` against THIS connection's offer secret
    //    (captured in this closure) — not a global pending secret, which is
    //    already null by the time hello arrives. A pass may mint a device.
    //  - Reconnect: the secret is NOT trusted (it travelled a public mailbox);
    //    require a valid existing device token instead, and never mint.
    new DataChannelPeer(toChannelLike(dc, { heard: () => { peer.lastHeard = Date.now() }, close: () => this._close(pc) }), {
      onWelcome: ({ deviceId, instance }) => this._claim(pc, peer, instance ? `${deviceId}:${instance}` : null),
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
    })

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
    this._pending.set(key, { pc, secret, peer })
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
    for (const key of [...this._pending.keys()]) this.clearOffer(key)
    for (const [pc, peer] of this._active) {
      this._recovered(peer)
      this._close(pc)
    }
    this._active.clear()
  }

  /** Live connections (tests, diagnostics). */
  get activeCount(): number {
    return this._active.size
  }

  /**
   * `pc` now speaks for `owner`: an older connection of the same running app
   * (it reconnected before the old one was known to be dead) is closed, so it
   * neither lingers nor keeps receiving every event. Another copy of the app
   * on the same pairing (a second tab) is left alone.
   */
  private _claim(pc: RTCPeerConnection, peer: ActivePeer, owner: string | null): void {
    peer.owner = owner
    if (!owner) return
    for (const [other, info] of [...this._active]) {
      if (other === pc || info.owner !== owner) continue
      this._recovered(info)
      this._active.delete(other)
      this._close(other)
    }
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
        this._recovered(peer)
        this._active.delete(pc)
        this._close(pc)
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
    try {
      void pc.close().catch(logRejection('mobile WebRTC peer close'))
    } catch {
      /* ignore */
    }
  }
}

/** The channel refills once this little is left to send. */
const LOW_WATER_BYTES = 16 * 1024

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
