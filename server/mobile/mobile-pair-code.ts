import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'crypto'
import { logRejection } from '../util/log-rejection'
import type { SignalFetchResult } from './mobile-signal-reconnect'

// Pairing with a short code (8 letters and digits). Desktop shows the code; the person types it in
// Companion. The code only names a room in the public signaling mailbox, where
// Desktop leaves its WebRTC offer and the phone leaves its answer, so nobody
// has to scan or paste the offer itself.
//
// Eight characters of a 31-symbol alphabet are about 850 billion codes: nobody
// guesses one in the three minutes it lives. Even so the mailbox is public, so
// the code is never what authorizes a device. Two things do:
//  - a 4-digit check both sides derive from this very connection (its two DTLS
//    fingerprints and a nonce each, the phone's committed before Desktop's is
//    revealed): someone in the middle ends with a different number on each side;
//  - the person, who sees the phone's name and that number on Desktop and
//    confirms it is the one their phone shows.
// The code is single-use and short-lived.

/** The WebRTC offer slot of a pairing by code (one at a time). */
export const CODE_KEY = '__code__'

/** How long a code can be used. */
export const PAIR_CODE_TTL_MS = 3 * 60_000
/** How long the person has to confirm on Desktop once the phone is connected. */
export const PAIR_CONFIRM_TTL_MS = 2 * 60_000
/** How long the confirmed phone has to take its device. */
const PAIR_FINISH_TTL_MS = 15_000
/** The mailbox keeps a blob for 60 s: the offer is left again this often while nobody answered. */
const OFFER_REPOST_MS = 10_000
const ANSWER_POLL_MS = 1000

const sha256 = (text: string): Buffer => createHash('sha256').update(text).digest()

/** The symbols of a code: digits and capital letters, without the ones people confuse (0/O, 1/I/L). FROZEN: Companion accepts the same. */
export const PAIR_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'
export const PAIR_CODE_LENGTH = 8

/** A new code, every value equally likely. */
export function newPairCode(): string {
  let code = ''
  for (let i = 0; i < PAIR_CODE_LENGTH; i++) code += PAIR_CODE_ALPHABET[randomInt(0, PAIR_CODE_ALPHABET.length)]
  return code
}

/** The mailbox room of a code. FROZEN: Companion derives the same room (pairing wire contract). */
export function pairRoom(code: string): string {
  return `pair-${sha256(`specrails-pair-v1:${code}`).toString('base64url').slice(0, 32)}`
}

/** The DTLS certificate fingerprint an SDP carries, normalized; null when it has none. */
export function sdpFingerprint(sdp: string): string | null {
  const match = /^a=fingerprint:sha-256\s+([0-9A-Fa-f:]{95})\s*$/m.exec(sdp)
  return match ? match[1].toUpperCase() : null
}

/** What the phone sends first: the hash of its nonce, so it cannot choose the nonce after seeing Desktop's. */
export function pairCommit(phoneNonce: string): string {
  return sha256(`specrails-pair-commit-v1:${phoneNonce}`).toString('hex')
}

export function sameText(a: string, b: string): boolean {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

/** The 4-digit number both screens show. FROZEN: Companion computes the same one. */
export function pairCheck(input: { offerFingerprint: string; answerFingerprint: string; desktopNonce: string; phoneNonce: string }): string {
  const digest = sha256(`specrails-pair-check-v1\n${input.offerFingerprint}\n${input.answerFingerprint}\n${input.desktopNonce}\n${input.phoneNonce}`)
  return String(digest.readUInt32BE(0) % 10_000).padStart(4, '0')
}

export function newPairNonce(): string {
  return randomBytes(16).toString('base64url')
}

// ── Reconnecting: Desktop proves who it is before the phone sends its token ──
//
// A paired phone reconnects through the public mailbox, then authenticates by
// sending its device token on the new channel. Whoever controls the mailbox
// could hand the phone an offer of their own and collect that token. So the
// phone first asks Desktop to prove it holds the pairing's key, over this very
// connection: an HMAC, keyed with the hash of the device token (what Desktop
// stores), of the connection's two DTLS fingerprints and a nonce from each
// side. Someone in the middle has neither the key nor Desktop's certificate,
// so cannot produce it, and the phone keeps its token.

/** Desktop's proof for one reconnect. FROZEN: Companion computes the same to check it. */
export function reconnectProof(input: { tokenHash: string; offerFingerprint: string; answerFingerprint: string; phoneNonce: string; desktopNonce: string }): string {
  return createHmac('sha256', input.tokenHash)
    .update(`specrails-reconnect-v1\n${input.offerFingerprint}\n${input.answerFingerprint}\n${input.phoneNonce}\n${input.desktopNonce}`)
    .digest('hex')
}

/**
 * Desktop's answer to a phone that asks it to prove itself: its nonce and the
 * proof, or null when it has nothing to prove with (no key for that device, an
 * SDP without a fingerprint, a nonce that is not one).
 */
export function proveReconnect(input: { tokenHash: string | null; offerSdp: string; answerSdp: string | null; phoneNonce: string }): { nonce: string; proof: string } | null {
  if (!input.tokenHash || !input.answerSdp || !/^[A-Za-z0-9_-]{16,64}$/.test(input.phoneNonce)) return null
  const offerFingerprint = sdpFingerprint(input.offerSdp)
  const answerFingerprint = sdpFingerprint(input.answerSdp)
  if (!offerFingerprint || !answerFingerprint) return null
  const nonce = newPairNonce()
  return { nonce, proof: reconnectProof({ tokenHash: input.tokenHash, offerFingerprint, answerFingerprint, phoneNonce: input.phoneNonce, desktopNonce: nonce }) }
}

/** What the phone proved on the channel before saying hello. */
export interface PairProof {
  /** The phone's commitment, sent before it knew Desktop's nonce. */
  commit: string
  desktopNonce: string
  /** The phone's nonce, revealed with its hello. */
  phoneNonce: string
}

/**
 * The check number of a code pairing, or null when the phone's proof does not
 * hold (no commitment first, a nonce that does not match it, or an SDP without
 * a fingerprint).
 */
export function verifiedPairCheck(input: { offerSdp: string; answerSdp: string | null; proof: PairProof | null }): string | null {
  const { proof } = input
  if (!proof || !input.answerSdp) return null
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(proof.phoneNonce) || !/^[0-9a-f]{64}$/.test(proof.commit)) return null
  if (!sameText(pairCommit(proof.phoneNonce), proof.commit)) return null
  const offerFingerprint = sdpFingerprint(input.offerSdp)
  const answerFingerprint = sdpFingerprint(input.answerSdp)
  if (!offerFingerprint || !answerFingerprint) return null
  return pairCheck({ offerFingerprint, answerFingerprint, desktopNonce: proof.desktopNonce, phoneNonce: proof.phoneNonce })
}

export type PairCodeStatus = 'idle' | 'waiting' | 'connecting' | 'confirm' | 'paired' | 'denied' | 'expired' | 'failed'

/** What the Desktop UI (and an MCP client) sees of the pairing in course. */
export interface PairCodeState {
  status: PairCodeStatus
  /** The code to type on the phone (while waiting for it). */
  code: string | null
  /** When the code, or the wait for the person's confirmation, ends (ISO). */
  expiresAt: string | null
  /** Who asks to pair and the number their screen shows (status `confirm`). */
  device: { name: string; platform: string; check: string } | null
}

export interface PairCodeDeps {
  signalBase: string
  doFetch: (url: string, init?: { method?: string; body?: string; signal?: AbortSignal }) => Promise<SignalFetchResult>
  /** Opens the offer of this pairing (replacing an earlier one). */
  makeOffer: () => Promise<{ sdp: string; hubName: string; hubInstanceId: string } | null>
  acceptAnswer: (sdp: string) => Promise<boolean>
  /** Drops the offer, and with it the phone's connection if it was not paired yet. */
  dropOffer: () => void
  onChange: (state: PairCodeState) => void
  now?: () => number
  codeTtlMs?: number
  confirmTtlMs?: number
  finishTtlMs?: number
  pollMs?: number
  repostMs?: number
  requestTimeoutMs?: number
  newCode?: () => string
}

const IDLE: PairCodeState = { status: 'idle', code: null, expiresAt: null, device: null }

/** One code pairing at a time: starting another ends the one in course. */
export class MobileCodePairing {
  private _state: PairCodeState = IDLE
  private _epoch = 0
  private _timer: ReturnType<typeof setTimeout> | null = null
  private _decide: ((approved: boolean) => void) | null = null
  /** The person confirmed; the device is being given to the phone. */
  private _approved = false
  private _starts = 0
  private _requests = new Set<AbortController>()

  constructor(private _deps: PairCodeDeps) {}

  state(): PairCodeState {
    return this._state
  }

  /** Shows a new code and waits for a phone to use it. */
  async start(): Promise<PairCodeState> {
    this._end(IDLE, false)
    const epoch = this._epoch
    const turn = ++this._starts
    let offer: Awaited<ReturnType<PairCodeDeps['makeOffer']>> = null
    try {
      offer = await this._deps.makeOffer()
    } catch {
      // A newer start asked for the offer meanwhile (it has it now), or WebRTC failed.
    }
    if (epoch !== this._epoch) {
      // Withdrawn while the offer was being made: nobody will use it. (A newer
      // start, if any, owns the offer slot now and must keep its own.)
      if (offer && turn === this._starts) this._deps.dropOffer()
      return this._state
    }
    if (!offer) return this._set({ status: 'failed', code: null, expiresAt: null, device: null })
    const code = (this._deps.newCode ?? newPairCode)()
    const ttl = this._deps.codeTtlMs ?? PAIR_CODE_TTL_MS
    const expires = this._now() + ttl
    this._set({ status: 'waiting', code, expiresAt: new Date(expires).toISOString(), device: null })
    this._timer = setTimeout(() => { if (epoch === this._epoch) this._end({ ...IDLE, status: 'expired' }) }, ttl)
    this._timer.unref?.()
    void this._exchange(epoch, pairRoom(code), JSON.stringify({ v: 1, sdp: offer.sdp, hub: offer.hubInstanceId, name: offer.hubName }), expires)
      .catch(logRejection('mobile code pairing'))
    return this._state
  }

  /**
   * The phone connected and proved its side: ask the person. Resolves true when
   * they confirm on Desktop, false when they decline, cancel or take too long.
   */
  requestApproval(device: { name: string; platform: string; check: string }): Promise<boolean> {
    if (this._state.status !== 'connecting' && this._state.status !== 'waiting') return Promise.resolve(false)
    const epoch = this._epoch
    if (this._timer) clearTimeout(this._timer)
    const ttl = this._deps.confirmTtlMs ?? PAIR_CONFIRM_TTL_MS
    this._set({ status: 'confirm', code: null, expiresAt: new Date(this._now() + ttl).toISOString(), device })
    return new Promise<boolean>((resolve) => {
      this._decide = resolve
      this._timer = setTimeout(() => { if (epoch === this._epoch) this._end({ ...IDLE, status: 'expired' }) }, ttl)
      this._timer.unref?.()
    })
  }

  /**
   * The person confirmed the number matches. The phone is then asked whether it
   * is still there, and [finished] says how that went.
   */
  approve(): boolean {
    if (this._state.status !== 'confirm' || !this._decide) return false
    const decide = this._decide
    const epoch = this._epoch
    this._decide = null
    if (this._timer) clearTimeout(this._timer)
    this._approved = true
    this._set({ ...IDLE, status: 'connecting' })
    this._timer = setTimeout(() => { if (epoch === this._epoch) this._end({ ...IDLE, status: 'failed' }) }, this._deps.finishTtlMs ?? PAIR_FINISH_TTL_MS)
    this._timer.unref?.()
    decide(true)
    return true
  }

  /** The confirmed phone got its device (true), or was gone by then (false). */
  finished(paired: boolean): void {
    if (!this._approved || this._state.status !== 'connecting') return
    if (!paired) return this._end({ ...IDLE, status: 'failed' })
    if (this._timer) clearTimeout(this._timer)
    this._timer = null
    this._approved = false
    this._epoch++
    this._set({ ...IDLE, status: 'paired' })
  }

  /** The person declined, or closed the pairing. */
  cancel(): void {
    // A code being prepared is withdrawn too (start sees the epoch moved).
    if (this._state.status === 'idle') { this._epoch++; return }
    this._end(this._state.status === 'confirm' ? { ...IDLE, status: 'denied' } : IDLE)
  }

  /** The phone that used the code left before it was paired: nobody to confirm any more. */
  phoneLeft(): void {
    if (this._state.status === 'connecting' || this._state.status === 'confirm') this._end({ ...IDLE, status: 'failed' })
  }

  stop(): void {
    this._end(IDLE, false)
  }

  private _now(): number {
    return (this._deps.now ?? Date.now)()
  }

  private _set(state: PairCodeState): PairCodeState {
    this._state = state
    this._deps.onChange(state)
    return state
  }

  /** Ends the pairing in course without a device: the offer goes, a waiting phone is declined. */
  private _end(state: PairCodeState, announce = true): void {
    const was = this._state.status
    this._approved = false
    this._epoch++
    if (this._timer) clearTimeout(this._timer)
    this._timer = null
    for (const request of this._requests) request.abort()
    this._requests.clear()
    const decide = this._decide
    this._decide = null
    decide?.(false)
    if (was === 'waiting' || was === 'connecting' || was === 'confirm') this._deps.dropOffer()
    if (announce || was !== 'idle') this._set(state)
    else this._state = state
  }

  /** Leaves the offer in the code's room and waits there for the phone's answer. */
  private async _exchange(epoch: number, room: string, offer: string, expires: number): Promise<void> {
    const poll = this._deps.pollMs ?? ANSWER_POLL_MS
    const repost = this._deps.repostMs ?? OFFER_REPOST_MS
    let posted = -Infinity
    while (epoch === this._epoch && this._now() < expires) {
      try {
        if (this._now() - posted >= repost) {
          await this._request(room, 'offer', offer)
          posted = this._now()
        }
        const answer = await this._request(room, 'answer')
        if (epoch !== this._epoch) return
        const sdp = answer ? answerSdp(answer) : null
        if (sdp) {
          // One answer per code: whatever comes of it, the code is spent.
          if (await this._deps.acceptAnswer(sdp)) {
            if (epoch === this._epoch && this._state.status === 'waiting') this._set({ ...this._state, status: 'connecting', code: null })
          } else if (epoch === this._epoch) {
            this._end({ ...IDLE, status: 'failed' })
          }
          return
        }
      } catch {
        // The mailbox was out of reach for a moment: the next round tries again.
      }
      await new Promise<void>((done) => { setTimeout(done, poll).unref?.() })
    }
  }

  private async _request(room: string, slot: 'offer' | 'answer', body?: string): Promise<string | null> {
    const controller = new AbortController()
    this._requests.add(controller)
    const timer = setTimeout(() => controller.abort(), this._deps.requestTimeoutMs ?? 8000)
    try {
      const aborted = new Promise<never>((_, reject) => {
        controller.signal.addEventListener('abort', () => reject(new Error('Signaling request canceled or timed out')), { once: true })
      })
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
}

function answerSdp(blob: string): string | null {
  try {
    const value = JSON.parse(blob) as { sdp?: unknown }
    return typeof value?.sdp === 'string' && value.sdp.length < 100_000 ? value.sdp : null
  } catch {
    return null
  }
}
