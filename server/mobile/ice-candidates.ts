import os from 'node:os'

/**
 * What kind of network path each ICE candidate of an SDP offers, without its address: enough to
 * tell why a phone and this Mac could not reach each other (another network, no Tailscale, a
 * browser hiding its addresses behind mDNS names) while never writing an address to a log.
 */

export type CandidateKind = 'lan' | 'tailscale' | 'mdns' | 'public' | 'ipv6' | 'link-local' | 'loopback' | 'relay' | 'reflexive' | 'other'

function ipv4Kind(address: string): CandidateKind | null {
  const parts = address.split('.').map(Number)
  if (parts.length !== 4 || parts.some(part => !Number.isInteger(part) || part < 0 || part > 255)) return null
  const [a, b] = parts as [number, number, number, number]
  if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return 'lan'
  // 100.64.0.0/10: Tailscale's addresses (and carrier-grade NAT).
  if (a === 100 && b >= 64 && b <= 127) return 'tailscale'
  if (a === 127) return 'loopback'
  if (a === 169 && b === 254) return 'link-local'
  return 'public'
}

/** The kind of one `a=candidate:` line, or null when it is not one. */
export function candidateKind(line: string): CandidateKind | null {
  const fields = line.trim().replace(/^a=/, '').split(/\s+/)
  if (!fields[0]?.startsWith('candidate:') || fields.length < 8) return null
  const address = fields[4] ?? ''
  const type = fields[fields.indexOf('typ') + 1] ?? 'host'
  if (type === 'relay') return 'relay'
  if (type === 'srflx' || type === 'prflx') return 'reflexive'
  if (address.endsWith('.local')) return 'mdns'
  if (address.includes(':')) {
    const lower = address.toLowerCase()
    if (lower.startsWith('fe80')) return 'link-local'
    if (lower === '::1') return 'loopback'
    // Tailscale's own IPv6 range.
    if (lower.startsWith('fd7a:115c:a1e0')) return 'tailscale'
    return 'ipv6'
  }
  return ipv4Kind(address) ?? 'other'
}

/** "3 ICE candidates (lan 1, tailscale 1, ipv6 1)": the count and the kinds of an SDP's candidates. */
export function describeCandidates(sdp: string): string {
  const kinds = sdp.split(/\r?\n/).map(candidateKind).filter((kind): kind is CandidateKind => kind !== null)
  const counts = new Map<CandidateKind, number>()
  for (const kind of kinds) counts.set(kind, (counts.get(kind) ?? 0) + 1)
  const parts = [...counts.entries()].map(([kind, count]) => `${kind} ${count}`)
  return `${kinds.length} ICE candidates${parts.length ? ` (${parts.join(', ')})` : ''}`
}

/** Interfaces the WebRTC library leaves out as costly: VPN tunnels, Tailscale's own on macOS (`utun`). */
const TUNNEL_INTERFACES = ['utun', 'tun', 'ipsec', 'tap']

/**
 * The addresses of this Mac's tunnels (Tailscale and other VPNs), to offer as host candidates the
 * library would leave out. A phone off the home network reaches this Mac only through one: its
 * browser hides its own addresses behind mDNS names, so the Mac's tunnel address is the one path
 * left (the phone's checks to it come back as a peer-reflexive candidate). Link-local and loopback
 * addresses lead nowhere and are left out.
 */
export function tunnelHostAddresses(interfaces: NodeJS.Dict<os.NetworkInterfaceInfo[]> = os.networkInterfaces()): string[] {
  const addresses: string[] = []
  for (const [name, infos] of Object.entries(interfaces)) {
    if (!TUNNEL_INTERFACES.some(prefix => name.startsWith(prefix))) continue
    for (const info of infos ?? []) {
      if (info.internal) continue
      const kind = candidateKind(`a=candidate:1 1 udp 1 ${info.address} 9 typ host`)
      if (kind === 'link-local' || kind === 'loopback') continue
      addresses.push(info.address)
    }
  }
  return [...new Set(addresses)]
}
