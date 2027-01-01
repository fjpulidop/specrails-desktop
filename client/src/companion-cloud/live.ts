/**
 * The direct lines of this phone with the computers of the person (`domain/live-link.ts`): when one is opened, what goes over it, and what is done when
 * it is cut. Nobody asks for one nor is told of it but by a word in the state: without it everything goes through the mailbox, as always, and nothing waits for it.
 *
 * It is only opened with a computer whose letters were compared here, that says that it takes them, and while somebody sees the page. The phone sleeps with its
 * lines open, and nobody tells it that they are not there any more: when it is seen again, or there is another network, each one has to say something at once.
 */
import { LIVE_LIMITS, createJoiner, inPieces, readComputer, type ComputerSays, type PhoneSays } from '../../../server/modules/cloud-profiles/domain/live-link'
import type { Reply } from './answers'
import type { OfferPeer, PagePeer } from './live-peer'
import { bytesOf, unzipped } from './unseal'

/** What a computer says to a phone that asks for a line, in its sealed reply. */
export interface Answered { sdp: string; pass: string }
export interface LiveDeps {
  offer: OfferPeer
  /** The ones that would take one now, the ones that were heard of last first. None while there is nobody in. */
  there: () => string[]
  /** Asks that computer for a line, through the mailbox. Null: it was not there, or it says no. */
  ask: (to: string, offer: string) => Promise<Answered | null>
  isHidden: () => boolean
  now: () => number
  /** What its computer says of an order, sealed. */
  reply: (from: string, said: ComputerSays & { t: 'reply' }) => void
  frame: (from: string, frame: unknown) => void
  /** The copy can be read again: it has something more by now. */
  news: () => void
  /** One was opened, or cut: then `cut` is called with what was on its way, which nobody will say anything more of over it. */
  changed: () => void
  cut: (from: string) => void
}

const SECOND_MS = 1_000, MINUTE_MS = 60_000, HOUR_MS = 60 * MINUTE_MS
/** With how many computers at once. */
const MOST = 3
/** How long until another try, after each one that did not go well. */
const WAITS_MS = [5 * SECOND_MS, 15 * SECOND_MS, MINUTE_MS, 5 * MINUTE_MS]
/** One that lasted this long went well. */
const LASTED_MS = 30 * SECOND_MS
/** Each try is an order in the mailbox, and the others need their place there. */
const TRIES_PER_HOUR = 40
/** Once its computer has answered, it opens within this, or it does not. */
const OPENS_MS = 15 * SECOND_MS
/** It has that order, or else it goes through the mailbox. */
const GOT_MS = 3 * SECOND_MS
/** What is only read is in the copy too: nobody waits long for it. */
const READ_MS = 6 * SECOND_MS
/** Nothing was heard for this long after asking. Sooner while somebody waits for something that went over it; and of one that may be from before the phone slept, much sooner. */
const SILENT_MS = 6 * SECOND_MS, AWAITED_MS = 3 * SECOND_MS, AWAKE_MS = 1_500
/** How often it is looked at whether somebody waits. */
const BEAT_MS = 2 * SECOND_MS

interface Line {
  to: string; peer: PagePeer | null; isOpen: boolean; isOver: boolean; openedAt: number; join: ReturnType<typeof createJoiner>
  /** The orders that went over it and have not ended. */ going: Set<string>
  gots: Map<string, (isThere: boolean) => void>; reads: Map<number, (reply: Reply | null) => void>; probe?: ReturnType<typeof setTimeout>; askedAt: number; opens?: ReturnType<typeof setTimeout>
}
interface Place { fails: number; nextAt: number }

export function createLive({ offer, there, ask, isHidden, now, reply, frame, news, changed, cut }: LiveDeps) {
  const lines = new Map<string, Line>(), places = new Map<string, Place>()
  let tries: number[] = [], watched: string[] = [], number = 0, isStopped = false, timer: ReturnType<typeof setTimeout> | undefined, beat: ReturnType<typeof setInterval> | undefined

  const open = (to: string): Line | undefined => { const line = lines.get(to); return line?.isOpen ? line : undefined }
  function say(line: Line, what: PhoneSays): void { if (!line.isOver) for (const piece of inPieces(JSON.stringify(what))) line.peer?.send(piece) }

  /** `isOurs`: this phone leaves it, and there is nothing wrong with it. */
  function end(line: Line, isOurs = false): void {
    if (line.isOver) return
    const wasOpen = line.isOpen
    if (lines.get(line.to) === line) lines.delete(line.to)
    clearTimeout(line.probe); clearTimeout(line.opens)
    line.isOpen = false
    line.isOver = true
    line.peer?.close(wasOpen ? JSON.stringify({ t: 'bye' } satisfies PhoneSays) : undefined)
    for (const done of line.gots.values()) done(false)
    for (const done of line.reads.values()) done(null)
    line.gots.clear(); line.reads.clear()
    if (!isOurs) {
      const fails = wasOpen && now() - line.openedAt > LASTED_MS ? 0 : (places.get(line.to)?.fails ?? 0) + 1
      // One that was going well and is cut is opened again at once: the phone is on another network, or the computer began again.
      places.set(line.to, { fails, nextAt: now() + (fails ? WAITS_MS[Math.min(fails, WAITS_MS.length) - 1]! : 0) })
    }
    if (![...lines.values()].some(({ isOpen }) => isOpen)) { clearInterval(beat); beat = undefined }
    if (wasOpen) { cut(line.to); changed() }
    plan()
  }

  /** It says something within that time, or it is not there any more. */
  function probe(line: Line, within: number): void {
    clearTimeout(line.probe)
    line.askedAt = now()
    say(line, { t: 'ping', n: number++ })
    line.probe = setTimeout(() => end(line), within)
  }
  /** Each one is asked now and then whether it is there. */
  function look(): void {
    if (isHidden()) return
    for (const line of [...lines.values()]) {
      if (!line.isOpen || line.probe) continue
      if (line.going.size || line.reads.size) probe(line, AWAITED_MS)
      // With a mission on the screen, what its agent writes would stand still.
      else if (watched.length || Math.abs(now() - line.askedAt) >= LIVE_LIMITS.pingMs) probe(line, SILENT_MS)
    }
  }

  function hear(line: Line, text: string): void {
    if (line.isOver) return
    let whole: string | null
    try { whole = line.join(text) } catch { return end(line) }
    clearTimeout(line.probe); line.probe = undefined
    const said = whole === null ? null : readComputer(whole)
    if (!said) return
    if (said.t === 'welcome' && !line.isOpen) {
      clearTimeout(line.opens)
      line.isOpen = true
      line.openedAt = now()
      line.askedAt = now()
      beat ??= setInterval(look, BEAT_MS)
      if (watched.length) say(line, { t: 'watch', missions: watched })
      return changed()
    }
    if (said.t === 'bye') return end(line)
    if (!line.isOpen) return
    switch (said.t) {
      case 'got': line.gots.get(said.id)?.(true); return
      case 'reply': line.gots.get(said.id)?.(true); if (said.final) line.going.delete(said.id); return reply(line.to, said)
      case 'answer': line.reads.get(said.n)?.({ status: said.status, json: said.packed === undefined ? said.json : { packed: said.packed } }); return
      case 'frame': return frame(line.to, said.frame)
      case 'news': return news()
      default:
    }
  }

  async function begin(to: string): Promise<void> {
    const line: Line = { to, peer: null, isOpen: false, isOver: false, openedAt: 0, join: createJoiner(LIVE_LIMITS.fromComputer), askedAt: 0, going: new Set(), gots: new Map(), reads: new Map() }
    let pass = ''
    lines.set(to, line)
    tries.push(now())
    try {
      const peer = await offer({ opened: () => say(line, { t: 'hello', pass }), said: text => hear(line, text), doubted: () => { if (line.isOpen && !isHidden()) probe(line, AWAKE_MS) }, closed: () => end(line) })
      if (!peer) return end(line)
      if (line.isOver) return peer.close()
      line.peer = peer
      const answer = await ask(to, peer.sdp)
      if (line.isOver) return
      if (!answer) return end(line)
      pass = answer.pass
      line.opens = setTimeout(() => end(line), OPENS_MS)
      await peer.accept(answer.sdp)
    } catch (error) {
      console.warn('[cloud] no direct line:', (error as Error).message)
      end(line)
    }
  }
  /** Opens the ones that are missing, and closes the ones that are not to be had any more. */
  function bring(): void {
    clearTimeout(timer)
    if (isStopped) return
    const all = there(), at = now()
    for (const line of [...lines.values()]) if (!all.includes(line.to)) end(line, true)
    if (isHidden()) return
    tries = tries.filter(one => Math.abs(at - one) < HOUR_MS)
    for (const to of all) if (lines.size < MOST && !lines.has(to) && (places.get(to)?.nextAt ?? 0) <= at && tries.length < TRIES_PER_HOUR) void begin(to)
    plan()
  }
  /** When the next one may be tried. */
  function plan(): void {
    clearTimeout(timer)
    if (isStopped || isHidden()) return
    const waits = there().flatMap(to => lines.has(to) ? [] : [Math.max(0, (places.get(to)?.nextAt ?? 0) - now())])
    if (waits.length && lines.size < MOST) timer = setTimeout(bring, Math.max(50, tries.length < TRIES_PER_HOUR ? Math.min(...waits) : MINUTE_MS))
  }

  return {
    bring,
    /** Somebody sees the page again, or there is another network: what was open may not be there, and what did not go well may go now. */
    awake(): void {
      for (const line of lines.values()) if (line.isOpen) probe(line, AWAKE_MS)
      places.clear()
      bring()
    },
    /** The page goes away, and may not come back. */
    asleep(): void { clearTimeout(timer) },
    isOpen: (to: string): boolean => !!open(to),
    all: (): string[] => [...lines.values()].filter(({ isOpen }) => isOpen).map(({ to }) => to).sort(),
    /** Whether that computer has it. False does not say that it has not: it was cut, or it did not say. */
    async order(to: string, id: string, body: string): Promise<boolean> {
      const line = open(to)
      if (!line) return false
      let late: ReturnType<typeof setTimeout> | undefined
      try {
        const isThere = await new Promise<boolean>(resolve => {
          line.gots.set(id, resolve)
          line.going.add(id)
          late = setTimeout(() => resolve(false), GOT_MS)
          say(line, { t: 'order', id, body })
        })
        // It goes on by the mailbox, and nobody waits for it here.
        if (!isThere) line.going.delete(id)
        return isThere
      } finally { clearTimeout(late); line.gots.delete(id) }
    },
    /** As it is there at this moment. Null: it could not be asked. */
    async read(to: string, what: Omit<PhoneSays & { t: 'read' }, 't' | 'n'>): Promise<Reply | null> {
      const line = open(to)
      if (!line || line.reads.size >= LIVE_LIMITS.readsAtOnce) return null
      const n = number++
      let late: ReturnType<typeof setTimeout> | undefined
      try {
        const answer = await new Promise<Reply | null>(resolve => {
          line.reads.set(n, resolve)
          late = setTimeout(() => resolve(null), READ_MS)
          say(line, { t: 'read', n, ...what })
        }), packed = (answer?.json as { packed?: unknown } | undefined)?.packed
        return answer && typeof packed === 'string' ? { status: answer.status, json: JSON.parse(await unzipped(bytesOf(packed), LIVE_LIMITS.fromComputer)) as unknown } : answer
      } catch { return null } finally { clearTimeout(late); line.reads.delete(n) }
    },
    /** The missions on the screen: what their agents write is told as they write it. */
    watch(missions: readonly string[]): void {
      watched = missions.slice(0, LIVE_LIMITS.missions)
      for (const line of lines.values()) if (line.isOpen) say(line, { t: 'watch', missions: watched })
    },
    /** This phone is somebody else, or nobody. */
    forget(): void { for (const line of [...lines.values()]) end(line, true); places.clear(); clearTimeout(timer) },
    stop(): void { isStopped = true; for (const line of [...lines.values()]) end(line, true); clearTimeout(timer); clearInterval(beat) },
  }
}
export type Live = ReturnType<typeof createLive>
