import { afterEach, describe, expect, it } from 'vitest'
import { RTCPeerConnection, type RTCDataChannel } from 'werift'
import { ChunkReassembler } from './mobile-datachannel'
import { MobileWebrtcGateway } from './mobile-webrtc-peer'
import { MobileWsBridge } from './mobile-ws'
import type { WsMessage } from '../types'

// The whole transport on real WebRTC peers over the loopback: Desktop's
// gateway on one side, a phone made of a bare peer connection on the other.

interface Phone { pc: RTCPeerConnection; frames: Array<{ at: number; frame: Record<string, unknown> }>; send(frame: unknown): void; closed: boolean }

const cleanup: Array<() => unknown> = []
afterEach(async () => { for (const undo of cleanup.splice(0)) await undo() })

async function connect(gateway: MobileWebrtcGateway, hello: Record<string, unknown> = {}): Promise<Phone> {
  const room = `room-${Math.random()}`
  const { sdp } = await gateway.createOffer('unused', room)
  const pc = new RTCPeerConnection({ iceServers: [] })
  cleanup.push(() => pc.close())
  const reassembler = new ChunkReassembler()
  let channel: RTCDataChannel | null = null
  const phone: Phone = { pc, frames: [], closed: false, send: (frame) => channel!.send(JSON.stringify(frame)) }
  const opened = new Promise<void>((resolve) => {
    pc.onDataChannel.subscribe((dc) => {
      channel = dc
      dc.onMessage.subscribe((data) => {
        const full = reassembler.push(String(data))
        if (full !== null) phone.frames.push({ at: performance.now(), frame: JSON.parse(full) as Record<string, unknown> })
      })
      dc.stateChanged.subscribe((state) => { if (state === 'closed') phone.closed = true })
      if (dc.readyState === 'open') resolve()
      else dc.stateChanged.subscribe((state) => { if (state === 'open') resolve() })
    })
  })
  await pc.setRemoteDescription({ type: 'offer', sdp })
  await pc.setLocalDescription(await pc.createAnswer())
  if (pc.iceGatheringState !== 'complete') await new Promise<void>((resolve) => pc.iceGatheringStateChange.subscribe((state) => { if (state === 'complete') resolve() }))
  expect((await gateway.acceptAnswer(pc.localDescription!.sdp, room)).ok).toBe(true)
  await opened
  phone.send({ type: 'hello', token: 'tok', deviceName: 'iPhone', platform: 'web', ...hello })
  await until(() => phone.frames.some((f) => f.frame.type === 'welcome'))
  return phone
}

async function until(check: () => boolean, ms = 15_000): Promise<void> {
  const end = performance.now() + ms
  while (!check()) {
    if (performance.now() > end) throw new Error('timed out')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

function desktop(big = 0) {
  const bridge = new MobileWsBridge({ missionProjectFor: () => 'p1' })
  const gateway = new MobileWebrtcGateway({
    bridge,
    registerDevice: async () => ({ ok: true, deviceId: 'dev-1', token: 'tok', hubName: 'Mac', hubInstanceId: 'i' }),
    rpcDispatch: async () => ({ status: 200, json: { text: 'x'.repeat(big) } }),
  })
  cleanup.push(() => { gateway.stop(); bridge.stop() })
  return { bridge, gateway }
}

describe('phone transport, on real peers', () => {
  it('delivers a large answer whole, and a health check does not wait for it', async () => {
    const { gateway } = desktop(3_000_000)
    const phone = await connect(gateway)
    phone.send({ type: 'rpc', id: 'big', method: 'GET', path: '/v1/x' })
    await new Promise((resolve) => setTimeout(resolve, 30)) // it is on its way
    phone.send({ type: 'ping', t: 1 })
    await until(() => phone.frames.some((f) => f.frame.type === 'rpc_result'), 60_000)
    const pong = phone.frames.find((f) => f.frame.type === 'pong')!
    const answer = phone.frames.find((f) => f.frame.type === 'rpc_result')!
    expect((answer.frame.json as { text: string }).text).toHaveLength(3_000_000)
    expect(pong.at).toBeLessThan(answer.at)
  }, 90_000)

  it('streams a reply\'s words in order', async () => {
    const { gateway, bridge } = desktop()
    const phone = await connect(gateway)
    phone.send({ type: 'subscribe', projects: ['p1'], topics: ['missions'] })
    phone.send({ type: 'watch_missions', conversationIds: ['c1'] })
    await new Promise((resolve) => setTimeout(resolve, 100))
    const words = Array.from({ length: 400 }, (_, i) => `w${i} `)
    for (const delta of words) bridge.dispatch({ type: 'agent_stream', conversationId: 'c1', delta } as unknown as WsMessage)
    bridge.dispatch({ type: 'agent_done', conversationId: 'c1' } as unknown as WsMessage)
    await until(() => phone.frames.some((f) => f.frame.event === 'agent_done'))
    const said = phone.frames.filter((f) => f.frame.event === 'agent_stream').map((f) => f.frame.delta).join('')
    expect(said).toBe(words.join(''))
    expect(phone.frames.filter((f) => f.frame.event === 'agent_stream').length).toBeLessThan(10)
  }, 30_000)

  it('retires the connection the same running app replaces, and no other', async () => {
    const { gateway, bridge } = desktop()
    const old = await connect(gateway, { instance: 'phone-0001' })
    const tab = await connect(gateway, { instance: 'tab-000001' })
    expect(gateway.activeCount).toBe(2)
    const fresh = await connect(gateway, { instance: 'phone-0001' })
    await until(() => gateway.activeCount === 2 && bridge.socketCount === 2)
    tab.send({ type: 'ping', t: 2 })
    fresh.send({ type: 'ping', t: 3 })
    await until(() => tab.frames.some((f) => f.frame.t === 2) && fresh.frames.some((f) => f.frame.t === 3))
    expect(old.frames.some((f) => f.frame.type === 'pong')).toBe(false)
  }, 30_000)
})
