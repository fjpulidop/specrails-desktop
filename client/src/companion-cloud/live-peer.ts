/**
 * The connection itself of a direct line, as a browser has it: the phone offers, and its computer answers. What each one says of where it is goes sealed
 * (`live.ts`), and only the address that it has from outside is said.
 */
import { STUN_SERVERS, outsideOf, sayable } from '../../../server/modules/cloud-profiles/domain/live-link'

export interface PageHears { /** Something can be said. */ opened(): void; said(text: string): void; /** It may have been cut: the browser does not know yet. */ doubted(): void; closed(): void }
export interface PagePeer {
  /** Where this phone is, for that computer. */
  readonly sdp: string
  accept(answer: string): Promise<void>
  send(text: string): void
  /** For good. `last`: what the other one is told, if it gets there. */
  close(last?: string): void
}
/** Null: this phone does not know where it is from outside, and so nobody would find it. */
export type OfferPeer = (hears: PageHears) => Promise<PagePeer | null>

/** What is not known of where it is by then is left out; and once something is, little more is waited for. */
const GATHER_MS = 3_000, SETTLED_MS = 400
/** For the last thing that is said to leave. */
const LAST_MS = 200
/** As the computer calls it. */
const CHANNEL = 'specrails'

function gathered(pc: RTCPeerConnection): Promise<void> {
  return new Promise(resolve => {
    let settled: ReturnType<typeof setTimeout> | undefined
    const done = (): void => { clearTimeout(latest); clearTimeout(settled); resolve() }, latest = setTimeout(done, GATHER_MS)
    pc.addEventListener('icecandidate', ({ candidate }) => { if (!candidate) done(); else if (candidate.type === 'srflx') settled ??= setTimeout(done, SETTLED_MS) })
    if (pc.iceGatheringState === 'complete') done()
  })
}

export const offerPeer: OfferPeer = async hears => {
  const pc = new RTCPeerConnection({ iceServers: [{ urls: STUN_SERVERS }] }), channel = pc.createDataChannel(CHANNEL)
  let isOver = false
  const close = (last?: string): void => {
    if (isOver) return
    isOver = true
    if (last && channel.readyState === 'open') { try { channel.send(last) } catch { /* it is gone */ } setTimeout(() => pc.close(), LAST_MS) } else pc.close()
    hears.closed()
  }
  channel.onopen = () => { if (!isOver) hears.opened() }
  channel.onclose = () => close()
  channel.onmessage = ({ data }) => { if (!isOver && typeof data === 'string') hears.said(data) }
  pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed' || pc.connectionState === 'closed') close(); else if (pc.connectionState === 'disconnected' && !isOver) hears.doubted() }
  try {
    const settling = gathered(pc)
    await pc.setLocalDescription(await pc.createOffer())
    await settling
    const mine = pc.localDescription?.sdp
    if (isOver || !mine || !outsideOf(mine).length) { close(); return null }
    return {
      sdp: sayable(mine), close,
      accept: answer => pc.setRemoteDescription({ type: 'answer', sdp: answer }),
      send(text) { if (!isOver && channel.readyState === 'open') channel.send(text) },
    }
  } catch (error) { close(); throw error }
}
/** Undefined where there is none, as in an old browser: everything goes on through the mailbox. */
export const thisOffer: OfferPeer | undefined = typeof RTCPeerConnection === 'function' ? offerPeer : undefined
