import { describe, expect, it } from 'vitest'
import { candidateKind, describeCandidates, tunnelHostAddresses } from './ice-candidates'

const line = (address: string, type = 'host') => `a=candidate:1 1 udp 2130706431 ${address} 50000 typ ${type}`

describe('the kind of path an ICE candidate offers', () => {
  it('tells the home network, Tailscale, mDNS names and the rest apart', () => {
    expect(candidateKind(line('192.168.68.71'))).toBe('lan')
    expect(candidateKind(line('10.0.0.4'))).toBe('lan')
    expect(candidateKind(line('172.20.1.2'))).toBe('lan')
    expect(candidateKind(line('100.104.66.86'))).toBe('tailscale')
    expect(candidateKind(line('fd7a:115c:a1e0::1'))).toBe('tailscale')
    expect(candidateKind(line('5f2c1b9e-1234-4abc-9def-0123456789ab.local'))).toBe('mdns')
    expect(candidateKind(line('83.40.10.2'))).toBe('public')
    expect(candidateKind(line('2a01:4f8::1'))).toBe('ipv6')
    expect(candidateKind(line('fe80::1'))).toBe('link-local')
    expect(candidateKind(line('83.40.10.2', 'srflx'))).toBe('reflexive')
    expect(candidateKind(line('83.40.10.2', 'relay'))).toBe('relay')
    expect(candidateKind('a=mid:0')).toBeNull()
  })

  it('describes an SDP by count and kinds, never by address', () => {
    const sdp = ['v=0', line('192.168.68.71'), line('100.104.66.86'), line('fe80::1'), 'a=end-of-candidates'].join('\r\n')
    const said = describeCandidates(sdp)
    expect(said).toBe('3 ICE candidates (lan 1, tailscale 1, link-local 1)')
    expect(said).not.toMatch(/\d+\.\d+\.\d+\.\d+/)
    expect(describeCandidates('')).toBe('0 ICE candidates')
  })
})

describe('the tunnel addresses this Mac offers besides what the library gathers', () => {
  const info = (address: string, family: 'IPv4' | 'IPv6' = address.includes(':') ? 'IPv6' : 'IPv4', internal = false) =>
    ({ address, family, internal, netmask: '', mac: '00:00:00:00:00:00', cidr: null }) as never

  it('offers the Tailscale tunnel (IPv4 and its IPv6), never link-local tunnels, loopback or the regular network', () => {
    expect(tunnelHostAddresses({
      lo0: [info('127.0.0.1', 'IPv4', true)],
      en0: [info('192.168.68.71')],
      utun0: [info('fe80::1')],
      utun3: [info('fe80::2')],
      utun10: [info('fe80::3'), info('100.104.66.86'), info('fd7a:115c:a1e0::1')],
      tun1: [info('10.8.0.2')],
    })).toEqual(['100.104.66.86', 'fd7a:115c:a1e0::1', '10.8.0.2'])
    expect(tunnelHostAddresses({ en0: [info('192.168.68.71')] })).toEqual([])
  })
})
