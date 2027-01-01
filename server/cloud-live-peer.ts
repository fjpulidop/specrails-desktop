/**
 * The connection of a direct line with a phone (`modules/cloud-profiles/runtime/live-links.ts`): the phone offers, and this computer answers. What each one
 * says of where it is comes and goes sealed, in an order and its reply.
 *
 * It opens no port by itself to whoever knocks: nothing gets in but what the phone that made the offer encrypts with the key whose print is in it. What is
 * said of this computer is the address that it has from outside, and nothing of the network it is in unless the phone is in the same one.
 */
import { RTCPeerConnection, type RTCDataChannel } from 'werift'
import { FrameSender } from './mobile/mobile-datachannel'
import { STUN_SERVERS, areNear, heard, sayable } from './modules/cloud-profiles/domain/live-link'
import type { AnswerPeer } from './modules/cloud-profiles/runtime/live-links'
import { logRejection } from './util/log-rejection'

/** Whoever asks waits in front of the screen: what is not known of this computer's address by then is left out. */
const GATHER_MS = 2_500
/** For the last thing that is said to leave. */
const LAST_MS = 200
const LOW_WATER_BYTES = 16 * 1024
/** What the phone calls it. Any other is not of it. */
const CHANNEL = 'specrails'

function gathered(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve()
  return new Promise(resolve => {
    const timer = setTimeout(resolve, GATHER_MS)
    pc.iceGatheringStateChange.subscribe(state => { if (state === 'complete') { clearTimeout(timer); resolve() } })
  })
}

/** `stun`: who says which address each one has from outside (tests have none). */
export function createAnswerPeer({ stun = STUN_SERVERS }: { stun?: readonly string[] } = {}): AnswerPeer {
  return async (offer, hears) => {
    const from = heard(offer)
    if (!from) return null
    const pc = new RTCPeerConnection({ iceUseIpv6: false, iceServers: stun.map(urls => ({ urls })) })
    let isOver = false, channel: RTCDataChannel | null = null, sender: FrameSender | null = null
    const close = (last?: string): void => {
      if (isOver) return
      isOver = true
      sender?.clear()
      const shut = (): void => { void pc.close().catch(logRejection('direct line close')) }
      // The library does not tell the other end that it closes: without this, a phone would only know a while later.
      if (last && channel?.readyState === 'open') { try { channel.send(last) } catch { /* it is gone */ } setTimeout(shut, LAST_MS) } else shut()
      hears.closed()
    }
    pc.connectionStateChange.subscribe(state => { if (state === 'failed' || state === 'closed') close() })
    pc.onDataChannel.subscribe(dc => {
      if (channel || dc.label !== CHANNEL) return
      channel = dc
      dc.bufferedAmountLowThreshold = LOW_WATER_BYTES
      sender = new FrameSender({
        get readyState() { return dc.readyState }, get bufferedAmount() { return dc.bufferedAmount }, close: () => close(),
        send: text => dc.send(text), onDrain: drained => { dc.bufferedAmountLow.subscribe(drained) },
        // Both are listened to here.
        onMessage: () => undefined, onClose: () => undefined,
      })
      // Only text is said over it.
      dc.onMessage.subscribe(data => { if (isOver) return; if (typeof data === 'string') hears.said(data); else close() })
      dc.stateChanged.subscribe(state => { if (state === 'closed') close() })
    })
    try {
      await pc.setRemoteDescription({ type: 'offer', sdp: from })
      await pc.setLocalDescription(await pc.createAnswer())
      await gathered(pc)
      const mine = pc.localDescription?.sdp
      if (!mine || isOver) { close(); return null }
      return { sdp: sayable(mine, { near: areNear(mine, offer) }), peer: { send: text => { if (!isOver) sender?.send(text) }, close } }
    } catch (error) { close(); throw error }
  }
}
