import { describe, expect, it } from 'vitest'
import { areNear, createJoiner, heard, inPieces, isPublic, outsideOf, readComputer, readPhone, sayable } from './live-link'

const PRINT = `a=fingerprint:sha-256 ${Array(32).fill('AB').join(':')}`
const host = (address: string): string => `a=candidate:1 1 udp 2122260223 ${address} 50000 typ host generation 0`
const outer = (address: string, inner = '192.168.1.20'): string => `a=candidate:2 1 udp 1686052607 ${address} 50001 typ srflx raddr ${inner} rport 50000 generation 0`
const sdp = (...candidates: string[]): string => ['v=0', 'o=- 1 2 IN IP4 127.0.0.1', 's=-', 't=0 0', 'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'c=IN IP4 192.168.1.20', ...candidates, 'a=ice-ufrag:abcd', 'a=ice-pwd:abcdabcdabcdabcdabcdabcd', PRINT, 'a=sctp-port:5000', ''].join('\r\n')
const addresses = (text: string): string[] => text.split('\r\n').filter(line => line.startsWith('a=candidate')).map(line => line.split(' ')[4]!)

describe('what is said of where one is', () => {
  const mine = sdp(host('192.168.1.20'), host('100.101.3.4'), host('fd7a:115c:a1e0::1'), host('b1d0.local'), outer('81.40.2.3'))
  it('away from the other one, is only the address from outside: nothing of the network it is in', () => {
    const said = sayable(mine)
    expect(addresses(said)).toEqual(['81.40.2.3'])
    expect(said).not.toMatch(/192\.168|100\.101|fd7a|\.local/)
  })
  it('in the same network, is also the one inside it, and never one of a private network between computers', () => {
    expect(areNear(mine, sdp(outer('81.40.2.3', '192.168.1.77')))).toBe(true)
    expect(areNear(mine, sdp(outer('90.1.1.1')))).toBe(false)
    expect(areNear(sdp(host('192.168.1.2')), sdp(host('192.168.1.3')))).toBe(false)
    expect(addresses(sayable(mine, { near: true }))).toEqual(['192.168.1.20', '81.40.2.3'])
  })
  it('of a phone, only addresses of the internet are tried, and few', () => {
    const many = Array.from({ length: 20 }, (_, index) => outer(`81.40.2.${index + 1}`))
    expect(addresses(heard(sdp(host('192.168.1.1'), outer('127.0.0.1'), outer('10.0.0.1'), outer('169.254.169.254'), outer('100.64.0.1'), ...many))!)).toEqual(['81.40.2.1', '81.40.2.2', '81.40.2.3', '81.40.2.4', '81.40.2.5', '81.40.2.6'])
    expect(outsideOf(sdp(outer('10.0.0.1'), outer('81.40.2.3')))).toEqual(['81.40.2.3'])
  })
  it('is not taken when it is not what a phone says of itself', () => {
    expect(heard(sdp().replace(PRINT, ''))).toBeNull()
    expect(heard(sdp().replace('m=application', 'm=audio'))).toBeNull()
    expect(heard(`${sdp()}m=video 9 UDP/TLS/RTP/SAVPF 96\r\n`)).toBeNull()
    expect(heard(sdp() + 'a'.repeat(8_000))).toBeNull()
  })
  it.each([['8.8.8.8', true], ['172.16.0.1', false], ['172.32.0.1', true], ['224.0.0.1', false], ['0.0.0.0', false], ['999.1.1.1', false], ['2001:db8::1', false], ['router.local', false]])('%s is of the internet: %s', (address, is) => { expect(isPublic(address)).toBe(is) })
})

describe('a long message', () => {
  it('comes together as it was, with short ones in between', () => {
    const text = JSON.stringify({ t: 'news', long: 'ñ😀'.repeat(20_000) }), joins = createJoiner(1_000_000), heardOf: string[] = []
    for (const piece of inPieces(text)) for (const one of [piece, '{"t":"pong","n":1}']) { const whole = joins(one); if (whole !== null) heardOf.push(whole) }
    expect(heardOf.filter(one => one !== '{"t":"pong","n":1}')).toEqual([text])
  })
  it('is not listened to when it is too long, or is not the piece that follows', () => {
    const pieces = inPieces('x'.repeat(50_000))
    const long = createJoiner(40_000); expect(() => pieces.forEach(piece => long(piece))).toThrow('too long')
    const cut = createJoiner(100_000); cut(pieces[0]!); expect(() => cut(pieces[2]!)).toThrow('follows')
  })
})

it('reads only what each one says', () => {
  expect(readPhone('{"t":"watch","missions":["a",3,"b"],"more":1}')).toEqual({ t: 'watch', missions: ['a', 'b'] })
  for (const text of ['', 'null', '{"t":"order","id":"1"}', '{"t":"read","n":-1}', '{"t":"ping","n":"1"}', '{"t":"reply","id":"1","body":"x"}']) expect(readPhone(text)).toBeNull()
  expect(readComputer('{"t":"reply","id":"1","body":"x","final":true}')).toEqual({ t: 'reply', id: '1', body: 'x', final: true })
  expect(readComputer('{"t":"of a later version"}')).toBeNull()
})
