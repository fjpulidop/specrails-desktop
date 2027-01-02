/**
 * The direct lines that the phones of the person have with this computer (`domain/live-link.ts`): who may open one, what is taken from it, and when
 * it is closed.
 *
 * Only a phone whose letters were compared here, and that this computer does things for, opens one; and it is looked at again with each thing that
 * comes and goes, so that a phone that is removed hears nothing more. Until it says the word that it was sent sealed, nothing else is listened to. Nothing is trusted for having come over it: an order is sealed like any other.
 *
 * Each one holds a door of this computer open, so none is left behind: one that does not connect, that says nothing, that says too much or what no
 * phone says, is closed.
 */
import { randomBytes, timingSafeEqual } from 'crypto'
import { gzipSync } from 'zlib'
import { LIVE_LIMITS, createJoiner, readPhone, type ComputerSays, type PhoneSays } from '../domain/live-link'
import type { OrderReply } from '../domain/orders'
import type { HeardPhone } from './in-front'

/** The connection itself (`server/cloud-live-peer.ts`). */
export interface LivePeer { send(text: string): void; /** For good: nothing of it stays open. `last`: what the phone is told, if it gets there. */ close(last?: string): void }
export interface PeerHears { said(text: string): void; closed(): void }
/** Answers a phone that says where it is. Null: what it says is not of a phone. */
export type AnswerPeer = (offer: string, hears: PeerHears) => Promise<{ sdp: string; peer: LivePeer } | null>

/** One that is open, for whoever answers over it. */
export interface LiveLink { readonly device: string; isOpen(): boolean; say(what: ComputerSays): boolean; readonly watched: ReadonlySet<string> | null }
export interface LiveLinksDeps {
  answer: AnswerPeer
  now(): number
  /** A phone of the account, compared here, that this computer does things for. */
  isLetIn(device: string): boolean
  order(link: LiveLink, said: PhoneSays & { t: 'order' }): void
  read(link: LiveLink, said: PhoneSays & { t: 'read' }): Promise<{ status: number; json: unknown }>
  /** There is one, or there is none any more. */
  changed(): void
}

/** How one that was offered ended: after how long it was open, if it ever was. */
export type LineEnd = (openedAfter: number | null) => void
interface Line extends LiveLink { ended?: LineEnd; openedAfter: number | null; watched: Set<string>; peer: LivePeer | null; pass: string; isConnected: boolean; isOver: boolean; bornAt: number; heardAt: number; minute: number; frames: number; reading: number; joins: ReturnType<typeof createJoiner> }
const MINUTE_MS = 60_000, LOOK_MS = 5_000
/** Of the missions that a phone had on its screen, this many are remembered. */
const MISSIONS_KEPT = 50
const isSame = (one: string, other: string): boolean => { const [a, b] = [Buffer.from(one), Buffer.from(other)]; return a.length === b.length && timingSafeEqual(a, b) }
const no = (code: 'not_accepted' | 'too_many' | 'bad_order' | 'failed'): OrderReply => ({ v: 1, state: code === 'failed' ? 'failed' : 'refused', code })

export type LiveLinks = ReturnType<typeof createLiveLinks>
export function createLiveLinks({ answer, now, isLetIn, order, read, changed }: LiveLinksDeps) {
  const lines = new Set<Line>()
  /** When each phone asked for one. */
  const asked = new Map<string, number[]>()
  /** What each phone said the last time. It stays when its line is over: one that goes quiet because nobody sees the page is closed a while later. */
  const heard = new Map<string, HeardPhone & { missions: Map<string, number> }>()
  let timer: ReturnType<typeof setInterval> | null = null, isStopped = false, endedAt = -Infinity

  function end(line: Line): void {
    if (line.isOver) return
    line.isOver = true
    lines.delete(line)
    line.peer?.close(line.isConnected ? JSON.stringify({ t: 'bye' } satisfies ComputerSays) : undefined)
    if (!lines.size && timer) { clearInterval(timer); timer = null }
    if (line.isConnected) { endedAt = now(); changed() }
    if (line.peer) line.ended?.(line.openedAfter)
  }
  /** Nobody has to be asked whether they are there: a page that nobody sees says nothing. */
  function note({ device, heardAt: at, watched }: Line): void {
    const { missions, askedAt } = heard.get(device) ?? { missions: new Map<string, number>(), askedAt: -Infinity }
    // The one that was there last goes to the end.
    for (const mission of watched) { missions.delete(mission); missions.set(mission, at) }
    for (const mission of missions.keys()) { if (missions.size <= MISSIONS_KEPT) break; missions.delete(mission) }
    heard.set(device, { at, askedAt, isShowing: watched.size > 0, missions })
  }
  const isOld = (line: Line): boolean => line.isConnected ? now() - line.heardAt > LIVE_LIMITS.silentMs : now() - line.bornAt > LIVE_LIMITS.connectMs
  /** Closes the ones that nobody uses, and the ones of who is not let in any more. */
  function look(): void { for (const line of [...lines]) if (isOld(line) || !isLetIn(line.device)) end(line) }

  function hear(line: Line, text: string): void {
    if (line.isOver) return
    if (!isLetIn(line.device)) return end(line)
    const at = now()
    if (at - line.minute > MINUTE_MS) { line.minute = at; line.frames = 0 }
    line.frames += 1
    if (line.frames > LIVE_LIMITS.framesPerMinute) return end(line)
    let whole: string | null
    try { whole = line.joins(text) } catch { return end(line) }
    line.heardAt = at
    if (whole === null) return
    const said = readPhone(whole)
    if (!said || (said.t === 'hello') === line.isConnected) return end(line)
    if (said.t === 'watch') line.watched = new Set(said.missions)
    if (said.t !== 'hello' && said.t !== 'bye') note(line)
    switch (said.t) {
      case 'hello': {
        if (!isSame(said.pass, line.pass)) return end(line)
        line.isConnected = true; line.openedAfter = now() - line.bornAt
        note(line)
        line.say({ t: 'welcome' })
        return changed()
      }
      case 'bye': return end(line)
      case 'ping': line.say({ t: 'pong', n: said.n }); return
      case 'watch': return
      case 'order': return order(line, said)
      case 'read': {
        const tell = (status: number, json: unknown): void => {
          const text = JSON.stringify(json) ?? 'null'
          line.say({ t: 'answer', n: said.n, status, ...(text.length > LIVE_LIMITS.packedFrom ? { packed: gzipSync(text).toString('base64') } : { json }) })
        }
        if (line.reading >= LIVE_LIMITS.readsAtOnce) return tell(429, { error: 'too_many' })
        line.reading += 1
        void read(line, said).then(({ status, json }) => tell(status, json), () => tell(502, { error: 'failed' })).finally(() => { line.reading -= 1 })
      }
    }
  }

  return {
    /** What a phone that wants one is answered. */
    async open(device: string, offer: string, ended?: LineEnd): Promise<OrderReply> {
      if (isStopped || !isLetIn(device)) return no('not_accepted')
      look()
      const at = now()
      heard.set(device, { ...heard.get(device) ?? { at: -Infinity, isShowing: false, missions: new Map() }, askedAt: at })
      const lately = (asked.get(device) ?? []).filter(when => at - when < MINUTE_MS)
      if (lately.length >= LIVE_LIMITS.opensPerMinute) return no('too_many')
      asked.set(device, [...lately, at])
      // Who comes back has left its old one behind. Of somebody else's, the one that has been quiet for longest gives way.
      const oldest = (some: Line[]): Line | undefined => some.sort((a, b) => Number(a.isConnected) - Number(b.isConnected) || a.heardAt - b.heardAt)[0]
      const own = [...lines].filter(line => line.device === device)
      if (own.length >= LIVE_LIMITS.linksOfOne) end(oldest(own)!)
      if (lines.size >= LIVE_LIMITS.links) end(oldest([...lines])!)
      const line: Line = {
        device, ended, openedAfter: null, peer: null, pass: randomBytes(32).toString('base64url'), isConnected: false, isOver: false, bornAt: at, heardAt: at, minute: at, frames: 0, reading: 0, watched: new Set(), joins: createJoiner(LIVE_LIMITS.fromPhone),
        isOpen: () => line.isConnected && !line.isOver,
        say(what) {
          if (!line.isOpen()) return false
          if (!isLetIn(device)) { end(line); return false }
          line.peer!.send(JSON.stringify(what))
          return line.isOpen()
        },
      }
      lines.add(line)
      if (!timer) { timer = setInterval(look, LOOK_MS); timer.unref?.() }
      try {
        const answered = await answer(offer, {
          said: text => hear(line, text), closed: () => end(line),
        })
        if (!answered) { end(line); return no('bad_order') }
        // It was removed, or gave way to another one, while it was being answered.
        if (line.isOver) { answered.peer.close(); return no('failed') }
        line.peer = answered.peer
        return { v: 1, state: 'done', sdp: answered.sdp, pass: line.pass }
      } catch { end(line); return no('failed') }
    },
    now: (): LiveLink[] => [...lines].filter(line => line.isOpen()),
    isAny: (): boolean => [...lines].some(line => line.isOpen()),
    /** When the last one that was open ended: whoever had it may be about to ask for another. */
    endedAt: (): number => endedAt,
    /** That phone has one. */
    of: (device: string): boolean => [...lines].some(line => line.device === device && line.isOpen()),
    heard: (device: string): HeardPhone | null => heard.get(device) ?? null,
    /** What this computer had to say is in the cloud. */
    news(): void { for (const line of [...lines]) line.say({ t: 'news' }) },
    look,
    /** Of a phone, or of all of them. */
    close(device?: string): void { for (const line of [...lines]) if (device === undefined || line.device === device) end(line); if (device === undefined) heard.clear(); else heard.delete(device) },
    stop(): void { isStopped = true; for (const line of [...lines]) end(line) },
  }
}
