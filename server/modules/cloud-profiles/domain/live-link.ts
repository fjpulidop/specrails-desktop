/**
 * The direct line between a phone of the person and one of their computers, when both are there: what goes over it, and what each one tells the
 * other of where it is.
 *
 * They find each other through the mailbox, once: the phone asks for it in a sealed order (`connect`), and the computer answers in its sealed reply.
 * What each one needs to know that it is talking to the other, and to nobody in between, travels in those two: the print of the key that each one connects with, and
 * a word that is good once, which the phone says before anything else. From then on nothing goes through the cloud.
 *
 * An order goes over it exactly as it would go through the mailbox: sealed, with its number, and into the same book of the computer. So the phone can
 * leave there the same one when the line is cut before it hears how it ended, and it is never carried out twice.
 *
 * It runs in a browser too: nothing of Node here.
 */
type Args = Record<string, unknown>

/** From the phone. */
export type PhoneSays =
  /** Before anything else. `pass`: what it was told in the sealed reply, which nobody else can have read. */
  | { t: 'hello'; pass: string }
  | { t: 'order'; id: string; body: string }
  /** Something that is only read, answered at once. `n`: the number it is answered with. */
  | { t: 'read'; n: number; profile: string; project: string; slug: string; tool: string; args: Args }
  /** The missions on its screen: what their agents write is told as they write it. */
  | { t: 'watch'; missions: string[] }
  | { t: 'ping'; n: number }
  | { t: 'bye' }
/** From the computer. */
export type ComputerSays =
  /** The phone said what it had to: the line is open. */
  | { t: 'welcome' }
  /** It has that order, and will say how it ends. */
  | { t: 'got'; id: string }
  /** What the mailbox would have brought of it, sealed the same way. */
  | { t: 'reply'; id: string; body: string; final: boolean }
  /** `packed`: the same as `json`, compressed. A long mission would take some seconds as it is. */
  | { t: 'answer'; n: number; status: number; json?: unknown; packed?: string }
  /** What happens in a mission, as a phone that is connected directly is told. */
  | { t: 'frame'; frame: unknown }
  /** What it has is in the cloud by now: the copy can be read again. */
  | { t: 'news' }
  | { t: 'pong'; n: number }
  /** The computer closes it. */
  | { t: 'bye' }

export const LIVE_LIMITS = {
  /** What one of them says of where it is. */
  sdp: 8_000,
  /** Of one frame, whole. Far above an order, which is sealed and so cannot be larger than what the mailbox takes. */
  fromPhone: 256 * 1024, fromComputer: 16 * 1024 * 1024,
  /** Whoever gets no further than this does not connect. */
  connectMs: 25_000,
  /** The phone says something at least this often, and one that says nothing for longer than the second is not there any more. */
  pingMs: 10_000, silentMs: 45_000,
  /** From one phone: two windows of it, and not a third. */
  linksOfOne: 2, links: 6,
  /** What a phone asks for in a minute, and how much at once. */
  opensPerMinute: 8, framesPerMinute: 900, readsAtOnce: 8,
  missions: 8,
  /** An answer longer than this is compressed. */
  packedFrom: 4_000,
} as const

/** What is read over the line, and not in the copy: a mission as it is at this moment, with what its agent is writing. */
export const isLiveRead = (tool: string, args: Args): boolean => tool === 'specrails_missions' && args.action === 'get'
/** What begins a mission, or moves one that is on the screen. It is read over the same line, so nobody waits for the copy to have it. */
const QUICK: ReadonlySet<unknown> = new Set(['create', 'send', 'abort', 'card_decide', 'queue_edit', 'queue_remove', 'queue_steer'])
export const isQuick = (tool: string, args: Args): boolean => tool === 'specrails_missions' && QUICK.has(args.action)

// ── Where each one is ──────────────────────────────────────────────────────────────────────

/** The servers that say to each one which address it has from outside. They are told nothing else. */
export const STUN_SERVERS = ['stun:stun.cloudflare.com:3478']

interface Candidate { line: string; address: string; type: string }
function candidateOf(line: string): Candidate | null {
  const fields = line.trim().replace(/^a=/, '').split(/\s+/)
  return fields[0]?.startsWith('candidate:') && fields.length >= 8 ? { line, address: fields[4]!, type: fields[fields.indexOf('typ') + 1] ?? '' } : null
}
const octets = (address: string): number[] | null => { const parts = /^(?:\d{1,3}\.){3}\d{1,3}$/.test(address) ? address.split('.').map(Number) : null; return parts && parts.every(part => part <= 255) ? parts : null }
/** Somewhere on the internet, and not inside a network, this same computer, or nowhere. */
export function isPublic(address: string): boolean {
  const [a = 0, b = 0] = octets(address) ?? []
  return octets(address) !== null && !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)))
}
/** Of a network of a home or an office. Never of a private network between computers (100.64/10), which is another way in. */
const isInner = (address: string): boolean => { const [a = 0, b = 0] = octets(address) ?? []; return octets(address) !== null && (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) }
const linesOf = (sdp: string): string[] => sdp.split(/\r?\n/)
/** The addresses it has from outside. */
export const outsideOf = (sdp: string): string[] => linesOf(sdp).flatMap(line => { const one = candidateOf(line); return one?.type === 'srflx' && isPublic(one.address) ? [one.address] : [] })

/**
 * What is said of where one is: the address that it has from outside, and nothing of the network it is in. `near`: the other one goes out through the
 * same address, so they are in the same network, and only from inside it can they reach each other.
 */
export function sayable(sdp: string, { near = false } = {}): string {
  return linesOf(sdp).flatMap(line => {
    const one = candidateOf(line)
    if (one) return (one.type === 'srflx' && isPublic(one.address)) || (near && one.type === 'host' && isInner(one.address)) ? [line.replace(/ raddr \S+ rport \d+/, ' raddr 0.0.0.0 rport 0')] : []
    // Where it says it is before any candidate is the first of them.
    return [/^c=IN /.test(line) ? 'c=IN IP4 0.0.0.0' : line]
  }).join('\r\n')
}
const MOST_CANDIDATES = 6
/** What came from a phone, before it is given to whoever connects: only addresses of the internet are tried, and few. Null: it is not what it should be. */
export function heard(sdp: string): string | null {
  if (sdp.length > LIVE_LIMITS.sdp || !/^a=fingerprint:sha-256 [0-9A-F:]{95}\s*$/im.test(sdp) || (sdp.match(/^m=/gm) ?? []).length !== 1 || !/^m=application /m.test(sdp)) return null
  let left = MOST_CANDIDATES
  return linesOf(sdp).filter(line => { const one = candidateOf(line); return !one ? !/^a=candidate/.test(line.trim()) : one.type === 'srflx' && isPublic(one.address) && left-- > 0 }).join('\r\n')
}
/** Both go out to the internet through the same place. */
export const areNear = (one: string, other: string): boolean => { const mine = outsideOf(one); return outsideOf(other).some(address => mine.includes(address)) }

// ── Pieces ─────────────────────────────────────────────────────────────────────────────────

/** What one message of the line holds: the rest of the app cuts at the same place (`server/mobile/mobile-datachannel.ts`), and puts together the same pieces. */
const PIECE = 16_000
let group = 0
export function inPieces(text: string): string[] {
  if (text.length <= PIECE) return [text]
  const g = group++, n = Math.ceil(text.length / PIECE)
  return Array.from({ length: n }, (_, i) => JSON.stringify({ type: '__chunk', g, i, n, d: text.slice(i * PIECE, (i + 1) * PIECE) }))
}
/**
 * Puts them together. They come in order, and the ones of two long messages never cross; short ones may come in between. `most`: what one may be, whole.
 * It throws when it is longer, or when a piece is not the one that follows: whoever sends that is not to be listened to.
 */
export function createJoiner(most: number): (text: string) => string | null {
  let open: { g: number; n: number; parts: string[]; length: number } | null = null
  return text => {
    if (text.length > most) throw new Error('too long')
    if (!text.startsWith('{"type":"__chunk"')) return text
    const { g, i, n, d } = JSON.parse(text) as { g?: unknown; i?: unknown; n?: unknown; d?: unknown }
    if (typeof g !== 'number' || typeof d !== 'string' || !Number.isInteger(n) || (n as number) < 1) throw new Error('not a piece')
    if (i === 0) open = { g, n: n as number, parts: [], length: 0 }
    if (!open || open.g !== g || open.n !== n || open.parts.length !== i) throw new Error('not the piece that follows')
    open.parts.push(d)
    open.length += d.length
    if (open.length > most) throw new Error('too long')
    if (open.parts.length < open.n) return null
    const whole = open.parts.join('')
    open = null
    return whole
  }
}

const isObject = (value: unknown): value is Args => !!value && typeof value === 'object' && !Array.isArray(value)
const isText = (value: unknown, most: number): value is string => typeof value === 'string' && value.length > 0 && value.length <= most
/** Null for anything that a phone does not say. */
export function readPhone(text: string): PhoneSays | null {
  let said: unknown
  try { said = JSON.parse(text) } catch { return null }
  if (!isObject(said)) return null
  const { t, id, body, n, profile, project, slug, tool, args, missions, pass } = said, isNumber = Number.isSafeInteger(n) && (n as number) >= 0
  switch (t) {
    case 'hello': return isText(pass, 64) ? { t, pass } : null
    case 'order': return isText(id, 64) && isText(body, LIVE_LIMITS.fromPhone) ? { t, id, body } : null
    case 'read': return isNumber && isText(profile, 64) && isText(project, 64) && isText(slug, 200) && isText(tool, 60) && isObject(args) ? { t, n: n as number, profile, project, slug, tool, args } : null
    case 'watch': return Array.isArray(missions) ? { t, missions: missions.filter((one): one is string => isText(one, 64)).slice(0, LIVE_LIMITS.missions) } : null
    case 'ping': return isNumber ? { t, n: n as number } : null
    case 'bye': return { t }
    default: return null
  }
}
/** The phone trusts its computer, and not its version: what it does not know yet is left out. */
export function readComputer(text: string): ComputerSays | null {
  let said: unknown
  try { said = JSON.parse(text) } catch { return null }
  if (!isObject(said)) return null
  const { t, id, body, final, n, status, json, packed, frame } = said
  switch (t) {
    case 'got': return typeof id === 'string' ? { t, id } : null
    case 'reply': return typeof id === 'string' && typeof body === 'string' ? { t, id, body, final: final === true } : null
    case 'answer': return typeof n === 'number' && typeof status === 'number' ? { t, n, status, ...(typeof packed === 'string' ? { packed } : { json }) } : null
    case 'frame': return { t, frame }
    case 'news': case 'welcome': case 'bye': return { t }
    case 'pong': return typeof n === 'number' ? { t, n } : null
    default: return null
  }
}
