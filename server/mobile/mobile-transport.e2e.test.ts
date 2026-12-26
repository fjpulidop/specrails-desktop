import { spawn, type ChildProcess } from 'node:child_process'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { RTCPeerConnection, type RTCDataChannel } from 'werift'
import { ChunkReassembler } from './mobile-datachannel'
import { MobileWebrtcGateway } from './mobile-webrtc-peer'
import { MobileWsBridge } from './mobile-ws'
import { initDesktopDb } from '../desktop-db'
import { createAgentConversation } from '../modules/agents/runtime/agent-store'
import { liveTurnEnded } from '../modules/missions/runtime/mission-live'
import { followProcessTurn } from '../modules/missions/runtime/process-turn'
import type { AdapterEvent } from '../providers/types'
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
        if (typeof data !== 'string') return // binary keepalives: the Companion drops them too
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

function desktop(big = 0, liveness?: ConstructorParameters<typeof MobileWebrtcGateway>[0]['liveness']) {
  const bridge = new MobileWsBridge({ missionProjectFor: () => 'p1' })
  const gateway = new MobileWebrtcGateway({
    bridge,
    registerDevice: async () => ({ ok: true, deviceId: 'dev-1', token: 'tok', hubName: 'Mac', hubInstanceId: 'i' }),
    rpcDispatch: async () => ({ status: 200, json: { text: 'x'.repeat(big) } }),
    liveness,
  })
  cleanup.push(() => { gateway.stop(); bridge.stop() })
  return { bridge, gateway }
}

/** A phone in its own process, so it can vanish the hard way (SIGKILL: nothing is closed). */
const PHONE_PROCESS = `
const { RTCPeerConnection } = require('werift')
const pc = new RTCPeerConnection({ iceServers: [] })
pc.onDataChannel.subscribe((dc) => {
  const ready = () => { dc.send(JSON.stringify({ type: 'hello', token: 'tok', deviceName: 'iPhone', platform: 'web' })); process.send({ ready: true }) }
  if (dc.readyState === 'open') ready(); else dc.stateChanged.subscribe((s) => { if (s === 'open') ready() })
})
process.on('message', async ({ sdp }) => {
  await pc.setRemoteDescription({ type: 'offer', sdp })
  await pc.setLocalDescription(await pc.createAnswer())
  if (pc.iceGatheringState !== 'complete') await new Promise((r) => { pc.iceGatheringStateChange.subscribe((s) => { if (s === 'complete') r() }); setTimeout(r, 3000) })
  process.send({ sdp: pc.localDescription.sdp })
})
`

async function phoneProcess(gateway: MobileWebrtcGateway): Promise<ChildProcess> {
  return phoneProcessIn(gateway)
}

async function phoneProcessIn(gateway: MobileWebrtcGateway): Promise<ChildProcess> {
  const room = `room-${Math.random()}`
  const { sdp } = await gateway.createOffer('unused', room)
  const child = spawn(process.execPath, ['-e', PHONE_PROCESS], { cwd: path.resolve(__dirname, '../..'), stdio: ['ignore', 'ignore', 'inherit', 'ipc'] })
  cleanup.push(() => { child.kill('SIGKILL') })
  const next = () => new Promise<Record<string, unknown>>((resolve) => child.once('message', (message) => resolve(message as Record<string, unknown>)))
  const answered = next()
  child.send({ sdp })
  expect((await gateway.acceptAnswer(String((await answered).sdp), room)).ok).toBe(true)
  await next() // said hello
  return child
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
    const db = initDesktopDb(':memory:'), mission = createAgentConversation(db, { provider: 'claude', model: 'm' }).id
    cleanup.push(() => { liveTurnEnded(mission, 'person'); db.close() })
    const phone = await connect(gateway)
    phone.send({ type: 'subscribe', projects: ['p1'], topics: ['missions'] })
    phone.send({ type: 'watch_missions', conversationIds: [mission] })
    await new Promise((resolve) => setTimeout(resolve, 100))
    const words = Array.from({ length: 400 }, (_, i) => `w${i} `)
    const turn = followProcessTurn({ db, send: (message) => bridge.dispatch(message as unknown as WsMessage), importImage: () => null }, mission, 't1')
    for (const text of words) turn.hear({ kind: 'text-delta', text } as AdapterEvent)
    await until(() => phone.frames.some((f) => f.frame.event === 'agent_stream'))
    turn.hear({ kind: 'text-delta', text: 'the end' } as AdapterEvent)
    turn.end(true)
    await until(() => phone.frames.some((f) => f.frame.event === 'agent_message'))
    const said = phone.frames.filter((f) => f.frame.event === 'agent_stream').map((f) => f.frame)
    expect(said.map(({ delta }) => delta).join('')).toBe(`${words.join('')}the end`)
    expect(said.map(({ offset }) => offset)).toEqual(said.map((_, i) => said.slice(0, i).reduce((sum, { delta }) => sum + String(delta).length, 0)))
    expect(said.length).toBeLessThan(10)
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

  it('closes the channel of a phone that vanished without closing it, and keeps the phone that is there', async () => {
    const { gateway, bridge } = desktop(0, { probeEveryMs: 300, silentAfterMs: 2_000 })
    const gone = await phoneProcess(gateway)
    const here = await connect(gateway)
    await until(() => bridge.socketCount === 2)
    gone.kill('SIGKILL')
    // WebRTC still reports the dead phone's channel open; Desktop's own checks find it silent.
    await until(() => bridge.socketCount === 1 && gateway.activeCount === 1, 15_000)
    here.send({ type: 'subscribe', projects: ['p1'], topics: ['missions'] })
    await new Promise((resolve) => setTimeout(resolve, 100))
    bridge.dispatch({ type: 'agent_done', conversationId: 'c1' } as unknown as WsMessage)
    await until(() => here.frames.some((f) => f.frame.event === 'agent_done'))
    // The live phone answered every check through its transport: it was never closed.
    expect(here.closed).toBe(false)
    // Today's Companion never answers an app-level ping, and was never sent one.
    expect(here.frames.some((f) => f.frame.type === 'ping')).toBe(false)
  }, 45_000)

  it('a device that says hello again gets its connection left behind closed, and a live second copy kept', async () => {
    // Long silence limit: only the reconnect check can close anything here.
    const { gateway, bridge } = desktop(0, { probeEveryMs: 60_000, silentAfterMs: 600_000, verifyWithinMs: 1_500 })
    const gone = await phoneProcess(gateway)
    const tab = await connect(gateway) // same device, no instance: a second copy that is there
    await until(() => bridge.socketCount === 2)
    gone.kill('SIGKILL')
    await connect(gateway) // the device reconnects
    await until(() => bridge.socketCount === 2 && gateway.activeCount === 2, 15_000)
    expect(tab.closed).toBe(false)
  }, 45_000)

  it('a phone back from the background: the connection it left behind still acknowledges, and is closed unless its app speaks', async () => {
    // The app-frame window is 4 s here; the transport keeps acknowledging the keepalives throughout.
    const { gateway, bridge } = desktop(0, { probeEveryMs: 4_000, silentAfterMs: 600_000, verifyWithinMs: 1_000 })
    const left = await connect(gateway) // its stack acknowledges, its app sends nothing more
    const tab = await connect(gateway) // a second copy someone is about to use
    await new Promise((resolve) => setTimeout(resolve, 4_500))
    await connect(gateway) // the phone is back, on a new connection
    tab.send({ type: 'ping', t: 9 })
    await until(() => bridge.socketCount === 2 && gateway.activeCount === 2, 10_000)
    await new Promise((resolve) => setTimeout(resolve, 1_500))
    expect(gateway.activeCount).toBe(2)
    expect(tab.closed).toBe(false)
    expect(tab.frames.some((f) => f.frame.type === 'pong' && f.frame.t === 9)).toBe(true)
    expect(left.frames.some((f) => f.frame.type === 'pong')).toBe(false)
  }, 45_000)

  it('closes offers nobody answered and connections nobody uses', async () => {
    const { gateway } = desktop()
    await gateway.createOffer('unused', 'room-unanswered')
    expect(gateway.openCount).toBe(1)
    gateway.sweep(Date.now() + 16 * 60_000)
    await until(() => gateway.openCount === 0)
    expect((await gateway.acceptAnswer('v=0', 'room-unanswered')).ok).toBe(false)
  }, 30_000)
})
