/** The connection itself, between two of this computer. Who says what address each one has from outside is here too: nothing goes out. */
import dgram from 'node:dgram'
import os from 'node:os'
import { RTCPeerConnection } from 'werift'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createAnswerPeer } from './cloud-live-peer'
import { createJoiner, outsideOf } from './modules/cloud-profiles/domain/live-link'
import type { LivePeer } from './modules/cloud-profiles/runtime/live-links'

const OUTSIDE = '203.0.113.7', COOKIE = 0x2112a442
/** Answers every one with the same address: both are behind the same door. */
let stun: dgram.Socket, url: string, seenFrom: () => string
const inner = Object.values(os.networkInterfaces()).flat().some(one => one?.family === 'IPv4' && !one.internal && /^(10|172\.(1[6-9]|2\d|3[01])|192\.168)\./.test(one.address))
beforeEach(async () => {
  stun = dgram.createSocket('udp4'); seenFrom = () => OUTSIDE
  stun.on('message', (ask, { port, address }) => {
    const answer = Buffer.alloc(32)
    answer.writeUInt16BE(0x0101, 0); answer.writeUInt16BE(12, 2); ask.copy(answer, 4, 4, 20)
    answer.writeUInt16BE(0x0020, 20); answer.writeUInt16BE(8, 22); answer.writeUInt16BE(1, 24); answer.writeUInt16BE(port ^ (COOKIE >>> 16), 26)
    answer.writeUInt32BE((seenFrom().split('.').reduce((all, part) => all * 256 + Number(part), 0) ^ COOKIE) >>> 0, 28)
    stun.send(answer, port, address)
  })
  await new Promise<void>(resolve => stun.bind(0, '0.0.0.0', resolve))
  url = `stun:127.0.0.1:${stun.address().port}`
  const own = Object.values(os.networkInterfaces()).flat().find(one => one?.family === 'IPv4' && !one.internal)
  if (own) url = `stun:${own.address}:${stun.address().port}`
})
const open: Array<{ close(): unknown }> = []
afterEach(async () => { for (const one of open.splice(0)) await one.close(); stun.close() })

async function phone(label = 'specrails'): Promise<{ pc: RTCPeerConnection; channel: ReturnType<RTCPeerConnection['createDataChannel']>; offer: string }> {
  const pc = new RTCPeerConnection({ iceUseIpv6: false, iceServers: [{ urls: url }] }), channel = pc.createDataChannel(label)
  open.push(pc)
  await pc.setLocalDescription(await pc.createOffer())
  for (let wait = 0; pc.iceGatheringState !== 'complete' && wait < 100; wait++) await new Promise(resolve => setTimeout(resolve, 20))
  return { pc, channel, offer: pc.localDescription!.sdp }
}
const until = async (is: () => boolean, ms = 8_000): Promise<void> => { for (const end = Date.now() + ms; !is(); ) { if (Date.now() > end) throw new Error('it did not come'); await new Promise(resolve => setTimeout(resolve, 20)) } }
const hears = () => { const all = { closed_: 0, said_: [] as string[], closed: () => { all.closed_++ }, said: (text: string) => { all.said_.push(text) } }; return all }

/** The ones that this process holds open. */
const doors = (): number => process.getActiveResourcesInfo().filter(one => one === 'UDPWRAP').length

describe.skipIf(!inner)('a direct line', () => {
  it('opens between two in the same network, carries long things both ways, and leaves nothing open', async () => {
    const mine = hears(), { pc, channel, offer } = await phone(), before = doors(), answered = (await createAnswerPeer({ stun: [url] })(offer, mine))!
    const got: string[] = [], joins = createJoiner(10_000_000)
    channel.onMessage.subscribe(data => { const whole = joins(String(data)); if (whole !== null) got.push(whole) })
    await pc.setRemoteDescription({ type: 'answer', sdp: answered.sdp })
    await until(() => channel.readyState === 'open')
    channel.send('hello')
    const long = JSON.stringify({ long: 'ñ'.repeat(40_000) })
    answered.peer.send(long); answered.peer.send('{"short":1}')
    await until(() => got.length === 2 && mine.said_.length === 1)
    expect([mine.said_, got.includes(long), got.includes('{"short":1}')]).toEqual([['hello'], true, true])
    answered.peer.close('{"t":"bye"}'); answered.peer.close()
    await until(() => got.at(-1) === '{"t":"bye"}')
    await until(() => doors() === before)
    expect(mine.closed_).toBe(1)
  }, 20_000)
  it('says only the address from outside to one that is somewhere else, and nothing it could use to get in', async () => {
    const { offer } = await phone()
    seenFrom = () => '198.51.100.9'
    const answered = (await createAnswerPeer({ stun: [url] })(offer, hears()))!
    open.push(answered.peer as LivePeer)
    expect(outsideOf(answered.sdp)).toEqual(expect.arrayContaining(['198.51.100.9']))
    expect(answered.sdp.split('\r\n').filter(line => line.startsWith('a=candidate') && !line.includes('198.51.100.9'))).toEqual([])
    expect(answered.sdp).not.toMatch(/raddr (?!0\.0\.0\.0)/)
  }, 20_000)
  it('does not open to one that is not who made the offer', async () => {
    const mine = hears(), { offer } = await phone(), before = doors()
    // Somebody who got in between has everything but the key whose print came sealed.
    const thief = open[0] as RTCPeerConnection, channel = thief.createDataChannel('specrails'), print = /(a=fingerprint:sha-256 )([0-9A-F:]+)/gi
    const answered = (await createAnswerPeer({ stun: [url] })(offer.replace(print, (_all, name: string, value: string) => `${name}${value.startsWith('AA') ? 'BB' : 'AA'}${value.slice(2)}`), mine))!
    open.push(answered.peer as LivePeer)
    await thief.setRemoteDescription({ type: 'answer', sdp: answered.sdp })
    await until(() => mine.closed_ > 0 && doors() === before)
    expect([channel.readyState === 'open', mine.said_]).toEqual([false, []])
  }, 30_000)
  it('does not take another channel than the one of the phone', async () => {
    const mine = hears(), { pc, channel, offer } = await phone('other'), answered = (await createAnswerPeer({ stun: [url] })(offer, mine))!
    open.push(answered.peer as LivePeer)
    await pc.setRemoteDescription({ type: 'answer', sdp: answered.sdp })
    await until(() => pc.connectionState === 'connected' && channel.readyState === 'open')
    channel.send('{"t":"ping","n":1}')
    await new Promise(resolve => setTimeout(resolve, 300))
    expect(mine.said_).toEqual([])
  }, 20_000)
})
it('does not answer what is not the offer of a phone', async () => { expect(await createAnswerPeer({ stun: [] })('v=0', hears())).toBeNull() })
