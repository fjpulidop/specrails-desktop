import { describe, expect, it } from 'vitest'
import { candidateKind, describeCandidates } from './ice-candidates'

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
