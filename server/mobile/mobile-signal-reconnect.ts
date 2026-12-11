// Outbound reconnect poller for the serverless web companion.
//
// After a page reload the companion's WebRTC link is gone. To re-establish it
// without re-scanning a QR, the companion drops a "reconnect request" into a
// tiny public mailbox (companion-signal.php on specrails.dev); the desktop polls
// that mailbox (OUTBOUND — no inbound needed, no cert wall), answers with a
// fresh offer, and reads back the companion's answer. The mailbox only ever
// carries the ~5s SDP handshake; once connected, all traffic is P2P. The desktop
// authenticates the reconnecting device by its EXISTING token (see
// buildRegisterDevice + MobileWebrtcGateway reconnect path), so no new
// pairing/device is created.
//
// BUG-AUTH-01: the offer's single-use pairing secret is NOT published to the
// mailbox on reconnect. Reconnect auth is the device's existing token, not the
// secret; broadcasting the secret in cleartext would let a mailbox reader / MITM
// answer the offer. The secret is retained only for the QR (first-pairing) path,
// which never goes through this mailbox.
import { logRejection } from '../util/log-rejection'

export interface SignalFetchResult {
  status: number
  text: () => Promise<string>
}

export interface SignalReconnectDeps {
  /** e.g. https://specrails.dev/companion-signal.php */
  signalBase: string
  doFetch: (url: string, init?: { method?: string; body?: string; signal?: AbortSignal }) => Promise<SignalFetchResult>
  /** Active (non-revoked) device ids — each is a mailbox "room". */
  rooms: () => string[]
  /** Create a fresh offer + its single-use secret (and the desktop identity) for
   *  a specific room, so concurrent rooms don't clobber each other's offers. */
  makeOffer: (room: string) => Promise<{ sdp: string; secret: string; hubName: string; hubInstanceId: string } | null>
  /** Apply the companion's answer SDP to that room's open offer. */
  acceptAnswer: (room: string, sdp: string) => Promise<boolean>
}

/** How long after an offer the phone's answer may take, and how often it is looked for meanwhile. */
const ANSWER_WAIT_MS = 20_000
const ANSWER_POLL_MS = 500

export class MobileSignalReconnect {
  /** Rooms with an offer out, and until when its answer is waited for. */
  private _awaiting = new Map<string, number>()
  private _watching = new Set<string>()
  private _timer: ReturnType<typeof setInterval> | null = null
  private _attempts = new Map<string, string | null>()
  private _busy = false
  private _epoch = 0
  private _requests = new Set<AbortController>()

  constructor(private _deps: SignalReconnectDeps, private _timeoutMs = 8000, private _answerPollMs = ANSWER_POLL_MS) {}

  start(intervalMs = 2000): void {
    if (this._timer) return
    this._timer = setInterval(() => void this.poll().catch(logRejection('mobile signal reconnect poll')), intervalMs)
    this._timer.unref?.()
    void this.poll().catch(logRejection('mobile signal reconnect poll'))
  }

  stop(): void {
    this._epoch++
    this._attempts.clear()
    this._awaiting.clear()
    for (const controller of this._requests) controller.abort()
    this._requests.clear()
    if (this._timer) {
      clearInterval(this._timer)
      this._timer = null
    }
  }

  /** One poll cycle across all rooms. Exposed for tests. */
  async poll(): Promise<void> {
    if (this._busy) return // never overlap cycles (a slow makeOffer must not stack)
    this._busy = true
    const epoch = this._epoch
    const rooms = [...this._deps.rooms()]
    const worker = async () => {
      while (rooms.length && epoch === this._epoch) {
        const room = rooms.shift()!
        try {
          // A phone asking to reconnect? → answer with a fresh offer.
          const req = await this._get(room, 'req')
          if (epoch !== this._epoch) return
          if (req !== null) {
            let requestId: string | null = null
            try { const value = JSON.parse(req); if (typeof value?.requestId === 'string' && /^[a-zA-Z0-9_-]{8,80}$/.test(value.requestId)) requestId = value.requestId } catch { /* legacy request */ }
            this._attempts.set(room, requestId)
            const offer = await this._deps.makeOffer(room)
            if (epoch !== this._epoch) return
            if (offer) {
              // BUG-AUTH-01: never publish `offer.secret` to the public mailbox.
              // The reconnecting companion authenticates with its existing device
              // token; the secret would only help an eavesdropper.
              await this._post(
                room,
                'offer',
                JSON.stringify({ sdp: offer.sdp, hub: offer.hubInstanceId, name: offer.hubName, ...(requestId ? { requestId } : {}) }),
              )
              if (epoch !== this._epoch) return
              this._awaiting.set(room, Date.now() + ANSWER_WAIT_MS)
              this._watchAnswer(room, epoch)
            }
          }
          // A phone's answer waiting? → complete the connection.
          if (epoch !== this._epoch) return
          if (this._awaiting.has(room)) await this._takeAnswer(room, epoch)
        } catch {
          /* transient per-room network error — retry next cycle */
        }
      }
    }
    try {
      await Promise.all(Array.from({ length: Math.min(4, rooms.length) }, worker))
    } finally {
      this._busy = false
    }
  }

  /** Reads the room's answer, if it is there, and completes the connection with it. */
  private async _takeAnswer(room: string, epoch: number): Promise<void> {
    const ans = await this._get(room, 'answer')
    if (epoch !== this._epoch || !ans) return
    try {
      const parsed = JSON.parse(ans) as { sdp?: unknown; requestId?: unknown }
      const expected = this._attempts.get(room)
      if (expected && parsed.requestId !== expected) return
      if (typeof parsed.sdp === 'string' && await this._deps.acceptAnswer(room, parsed.sdp)) {
        this._attempts.delete(room)
        this._awaiting.delete(room)
      }
    } catch {
      /* malformed answer — ignore */
    }
  }

  /**
   * While an offer is out, the answer is seconds away: look for it twice a
   * second instead of at the next cycle, so a phone that lost its link is back
   * before the person notices. Nothing is polled for an answer otherwise.
   */
  private _watchAnswer(room: string, epoch: number): void {
    if (this._watching.has(room)) return
    this._watching.add(room)
    void (async () => {
      while (epoch === this._epoch && Date.now() < (this._awaiting.get(room) ?? 0)) {
        await new Promise<void>((done) => { setTimeout(done, this._answerPollMs).unref?.() })
        if (epoch !== this._epoch || !this._awaiting.has(room)) break
        await this._takeAnswer(room, epoch).catch(() => { /* transient: try again */ })
      }
      if (epoch === this._epoch) this._awaiting.delete(room)
    })().catch(logRejection('mobile signal reconnect answer')).finally(() => this._watching.delete(room))
  }

  private async _request(room: string, slot: string, body?: string): Promise<string | null> {
    const controller = new AbortController()
    this._requests.add(controller)
    let timer: ReturnType<typeof setTimeout> | undefined
    const aborted = new Promise<never>((_, reject) => {
      controller.signal.addEventListener('abort', () => reject(new Error('Signaling request canceled or timed out')), { once: true })
      timer = setTimeout(() => controller.abort(), this._timeoutMs)
    })
    try {
      return await Promise.race([aborted, (async () => {
        const res = await this._deps.doFetch(`${this._deps.signalBase}?room=${encodeURIComponent(room)}&slot=${slot}`, {
          signal: controller.signal,
          ...(body === undefined ? {} : { method: 'POST', body }),
        })
        if (body !== undefined) {
          if (res.status < 200 || res.status >= 300) throw new Error('Signaling write failed')
          return null
        }
        return res.status === 200 ? await res.text() : null
      })()])
    } finally {
      clearTimeout(timer)
      this._requests.delete(controller)
    }
  }

  private _get(room: string, slot: string): Promise<string | null> {
    return this._request(room, slot)
  }

  private async _post(room: string, slot: string, body: string): Promise<void> {
    await this._request(room, slot, body)
  }
}
