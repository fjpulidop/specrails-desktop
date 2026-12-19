import { RTCPeerConnection, type RTCDataChannel } from 'werift'
import { safeEqual } from '../auth'
import { DataChannelPeer, PROBE_EVERY_MS, VERIFY_ON_RECONNECT_MS, settleReplacedChannels, type ChannelLivenessOptions, type DataChannelLike, type DataChannelPeerDeps, type WelcomeResult } from './mobile-datachannel'
import { logRejection } from '../util/log-rejection'
import { describeCandidates, tunnelHostAddresses } from './ice-candidates'

/** How long a connection may try to connect before the log says it found no path. */
const STUCK_CONNECTING_MS = 20_000
import { CODE_KEY, proveReconnect, verifiedPairCheck } from './mobile-pair-code'

// werift runtime glue: the desktop is the WebRTC *offerer*. It creates a peer +
// DataChannel, emits an offer SDP (for the first QR), then applies the scanned
// answer SDP. The protocol on top of the channel is handled by DataChannelPeer
// (unit-tested); this file is the thin, runtime-only wiring around werift.

interface MobileWebrtcGatewayDeps {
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
  /** Reconnect: the key Desktop proves itself with to a paired device (the hash of its token); null for an unknown or revoked one. */
  deviceKey?: (deviceId: string) => string | null
  /** Code pairing: asks the person on Desktop whether this phone, showing this number, is theirs. */
  approvePairing?: (device: { name: string; platform: string; check: string }) => Promise<boolean>
  /** Code pairing: the phone that connected with the code left before it was paired. */
  pairingLeft?: () => void
  /** Code pairing: the confirmed phone was paired (true), or was gone by then (false). */
  pairingDone?: (paired: boolean) => void
  /** How a paired channel is checked for a phone that is gone (tests shorten it). */
  liveness?: ChannelLivenessOptions & { verifyWithinMs?: number }
}

/** How often a peer that lost its path is asked again whether it is there: longer than one whole round of werift's check (a 4–6 s wait, then seven tries over 6.4 s). */
const RECHECK_MS = 15_000
/** How long a peer may stay without a path, silent, before it is closed. */
const LOST_AFTER_MS = 60_000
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
  /** The answer this connection was completed with (code pairing derives its check from it). */
  answerSdp: string | null
}

interface PendingOffer {
  pc: RTCPeerConnection
  secret: string
  peer: ActivePeer
  /** When the offer was made (epoch ms). */
  at: number
}

/** A newer offer was asked for the same room while this one was being made. */
class OfferSuperseded extends Error {
  constructor() {
    super('A newer offer replaced this one')
    this.name = 'OfferSuperseded'
  }
}

/** How long a phone refused in a pairing by code keeps its connection, so the refusal reaches it. */
const REFUSAL_GRACE_MS = 1000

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
  /** The latest offer asked for per room (see createOffer). */
  private _offerTurn = new Map<string, number>()
  /** The connection of the pairing by code in course (dropped when the person declines). */
  private _codePc: RTCPeerConnection | null = null

  constructor(private _deps: MobileWebrtcGatewayDeps) {}

  /** Drop the open (un-answered) offer for one room (default = QR slot). */
  clearOffer(key: string = QR_KEY): void {
    const p = this._pending.get(key)
    if (p) {
      this._pending.delete(key)
      this._close(p.pc)
    }
  }

  /**
   * Ends a pairing by code that did not pair: its unanswered offer goes, and so
   * does a phone that connected and was not accepted. A paired phone stays.
   */
  dropPairing(key: string = CODE_KEY): void {
    const pc = this._codePc
    this._codePc = null
    this.clearOffer(key)
    if (!pc || !this._open.has(pc) || this._active.get(pc)?.deviceId) return
    // A refused phone is told so on its channel (`pair_denied`): leave that a
    // moment to arrive, then close. The connection can no longer pair meanwhile.
    const timer = setTimeout(() => {
      if (!this._open.has(pc) || this._active.get(pc)?.deviceId) return
      this._active.delete(pc)
      this._close(pc)
    }, REFUSAL_GRACE_MS)
    timer.unref?.()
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
    // A new code replaces the pairing in course: that is not its phone leaving.
    if (key === CODE_KEY) this._codePc = null
    this.clearOffer(key)
    // Offers for one room may be asked for at once (a window opened twice):
    // only the latest one may become the room's offer, whichever is ready first.
    const turn = (this._offerTurn.get(key) ?? 0) + 1
    this._offerTurn.set(key, turn)
    const isCode = key === CODE_KEY
    const isReconnect = key !== QR_KEY && !isCode
    let offerSdp = ''
    // The Mac's tunnel addresses too (Tailscale): the library leaves them out, and off the home network they are the phone's only way in.
    const pc = new RTCPeerConnection({ iceServers: [], iceAdditionalHostAddresses: tunnelHostAddresses() })
    this._open.set(pc, Date.now())
    this._startSweep()
    const dc = pc.createDataChannel('mobile')
    const peer: ActivePeer = { lastHeard: Date.now(), owner: null, deviceId: null, recheck: null, lostAt: null, channel: null, answerSdp: null }

    // The companion peer activates when the channel opens.
    //  - QR pairing: validate `hello.sec` against THIS connection's offer secret
    //    (captured in this closure) — not a global pending secret, which is
    //    already null by the time hello arrives. A pass may mint a device.
    //  - Reconnect: the secret is NOT trusted (it travelled a public mailbox);
    //    require a valid existing device token instead, and never mint.
    peer.channel = new DataChannelPeer(toChannelLike(dc, { heard: () => { peer.lastHeard = Date.now() }, close: () => this._retire(pc, peer) }), {
      onWelcome: ({ deviceId, instance }) => this._claim(pc, peer, deviceId, instance ? `${deviceId}:${instance}` : null),
      onPairingCancelled: () => this._codeLeft(pc),
      // Only a reconnect has a paired device to prove itself to (its room is the device's id).
      proveIdentity: isReconnect ? (phoneNonce) => proveReconnect({ tokenHash: this._deps.deviceKey?.(key) ?? null, offerSdp, answerSdp: peer.answerSdp, phoneNonce }) : undefined,
      registerDevice: async (input) => {
        if (isReconnect) {
          return this._deps.registerDevice({
            deviceName: input.deviceName,
            platform: input.platform,
            token: input.token,
            requireExistingToken: true,
          })
        }
        if (isCode) {
          // The offer travelled the public mailbox under a guessable code, so
          // nothing the phone sends authorizes it. The person does, on Desktop,
          // seeing the number this very connection derives on both sides.
          const check = verifiedPairCheck({ offerSdp, answerSdp: peer.answerSdp, proof: input.proof ?? null })
          const name = (input.deviceName || 'Device').slice(0, 80)
          if (!check || !this._deps.approvePairing || !(await this._deps.approvePairing({ name, platform: input.platform, check }))) return { ok: false }
          // The phone may have left while the person decided (Desktop does not
          // see that by itself for a while): ask it, and pair only one that answers.
          const there = this._open.has(pc) && pc.connectionState !== 'closed' && pc.connectionState !== 'failed' && (await input.stillThere?.()) === true
          const paired = there ? await this._deps.registerDevice({ deviceName: name, platform: input.platform }) : { ok: false as const }
          if (paired.ok && this._codePc === pc) this._codePc = null
          this._deps.pairingDone?.(paired.ok)
          return paired
        }
        return input.secret && safeEqual(input.secret, secret)
          ? this._deps.registerDevice({ deviceName: input.deviceName, platform: input.platform, token: input.token })
          : { ok: false }
      },
      rpcDispatch: this._deps.rpcDispatch,
      bridge: this._deps.bridge,
    }, this._deps.liveness)

    let stuck: NodeJS.Timeout | null = null
    pc.connectionStateChange.subscribe((s) => {
      console.log('[webrtc] pc connectionState:', s)
      if (stuck) { clearTimeout(stuck); stuck = null }
      // No candidate pair answers: the phone and this Mac share no address both can reach (another
      // network without Tailscale, or addresses the browser hides). Said once, with what each offered.
      if (s === 'connecting') {
        stuck = setTimeout(() => {
          if (pc.connectionState !== 'connecting') return
          console.log(`[webrtc] still connecting after ${STUCK_CONNECTING_MS / 1000} s: no network path between them. This Mac offered ${describeCandidates(offerSdp)}; the phone ${describeCandidates(peer.answerSdp ?? '')}. On another network the phone reaches this Mac only through Tailscale.`)
        }, STUCK_CONNECTING_MS)
        stuck.unref?.()
      }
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
        else { this._open.delete(pc); this._codeLeft(pc) }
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
    if (this._offerTurn.get(key) !== turn) {
      this._close(pc)
      throw new OfferSuperseded()
    }
    offerSdp = sdp
    console.log(`[webrtc] offer ready: ${describeCandidates(sdp)}`)
    if (isCode) this._codePc = pc
    this._pending.set(key, { pc, secret, peer, at: Date.now() })
    return { sdp }
  }

  /** Apply the companion's scanned answer SDP to the open offer FOR THE SAME ROOM
   *  and keep the connection alive for the session. */
  async acceptAnswer(sdp: string, key: string = QR_KEY): Promise<{ ok: boolean }> {
    const p = this._pending.get(key)
    if (!p) return { ok: false }
    try {
      console.log(`[webrtc] applying answer: ${describeCandidates(sdp)}`)
      p.peer.answerSdp = sdp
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
   * connections must show they are used: one whose app sent nothing for
   * {@link PROBE_EVERY_MS} has to send an app frame within
   * {@link VERIFY_ON_RECONNECT_MS} (transport acknowledgements do not count: a
   * phone back from the background still acknowledges on the connection it
   * left behind). See `settleReplacedChannels`.
   */
  private _claim(pc: RTCPeerConnection, peer: ActivePeer, deviceId: string, owner: string | null): void {
    peer.owner = owner
    peer.deviceId = deviceId
    const pcs = new Map<ActivePeer, RTCPeerConnection>()
    for (const [other, info] of this._active) if (other !== pc) pcs.set(info, other)
    settleReplacedChannels(peer, [...pcs.keys()], (info) => { const other = pcs.get(info); if (other) this._retire(other, info) }, {
      inUseWithinMs: this._deps.liveness?.probeEveryMs ?? PROBE_EVERY_MS,
      withinMs: this._deps.liveness?.verifyWithinMs ?? VERIFY_ON_RECONNECT_MS,
    })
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

  /** The connection of the pairing by code ended before a device was paired on it: stop asking the person. */
  private _codeLeft(pc: RTCPeerConnection): void {
    if (pc !== this._codePc) return
    this._codePc = null
    this._deps.pairingLeft?.()
  }

  private _close(pc: RTCPeerConnection): void {
    this._open.delete(pc)
    this._codeLeft(pc)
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
