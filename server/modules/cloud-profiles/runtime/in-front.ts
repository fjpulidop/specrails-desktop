/**
 * Whether a phone has its app in front at this moment. What is new is said there by the app itself: a notice of the same, over the very
 * mission that the person is reading, only gets in the way.
 *
 * Two things say it, and the phone is asked for nothing more:
 * - Its direct line with this computer (`live-links.ts`). The page says something every few seconds while somebody sees it and nothing while
 *   nobody does, and says which missions are on its screen. To have one it asks for it, as soon as it is opened or seen again.
 * - The server of the cloud, which marks once a minute when it saw each phone. The page looks there every few seconds, and never while it is hidden.
 *
 * It waits until one of them is sure, and no longer. In doubt the phone is told: a notice too many is better than one that nobody gets.
 */
import type { CloudSession } from './session'

const SECOND_MS = 1_000
/** The app looks at what is new at least this often while it is used, so with this long in front it has said it. */
const SAYS_MS = 10 * SECOND_MS
/** With nothing heard over its line for this long, nobody sees the page: it asks every 2 s with a mission on the screen, and every 10 s without. */
const LINE_QUIET_MS = { mission: 8 * SECOND_MS, page: 15 * SECOND_MS } as const
/** The same of the cloud: once a minute, and what the page takes to look again. */
const CLOUD_QUIET_MS = 75 * SECOND_MS
/** A list of who is in the account says it of now while it is no older than this; and how long another one is waited for. */
const FRESH_MS = 15 * SECOND_MS, LIST_COMES_MS = 20 * SECOND_MS

/** What a phone said of itself to this computer, the last time. */
export interface HeardPhone {
  /** When it said something over a line. */
  at: number
  /** When it asked for one, whatever came of it. */
  askedAt: number
  /** It had some mission on its screen. */
  isShowing: boolean
  /** When each one was there the last time. */
  missions: ReadonlyMap<string, number>
}
/** What there is to tell, for whether the app has said it. */
export interface Happened {
  /** Since when this computer knows it, and with it the cloud. */
  since: number
  /** Of a mission: since when whoever had it on the screen has seen it. */
  on?: { mission: string; from: number }
}
export interface InFrontDeps {
  session: Pick<CloudSession, 'listed' | 'listedAt' | 'clockAhead'>
  heard(phone: string): HeardPhone | null
  /** Who is in the account is asked again, soon. */
  askAgain(): void
  now(): number
}
/** As the server marked it, without comparing any clock with its own: since which list it says so, which was the last one that did, and which was the last one that said something earlier. */
interface Mark { seenAt: number; from: number; last: number; after: number | null }

export type InFront = ReturnType<typeof createInFront>
export function createInFront({ session, heard, askAgain, now }: InFrontDeps) {
  const marks = new Map<string, Mark>()
  /** When another list was asked for because of each one. */
  const asked = new Map<string, number>()

  return {
    /** After each round, which brings a list of who is in the account or fails. */
    look(): void {
      const listed = session.listed(), at = session.listedAt()
      if (!listed || at === null) return
      // Asked for, and nobody brought it: it is not waited for.
      for (const [id, since] of asked) if (at < since) asked.set(id, -Infinity)
      for (const id of marks.keys()) if (!listed.some(device => device.id === id)) { marks.delete(id); asked.delete(id) }
      for (const { id, seenAt } of listed) {
        const before = marks.get(id)
        marks.set(id, before?.seenAt === seenAt ? { ...before, last: at } : { seenAt, from: at, last: at, after: before && seenAt > before.seenAt ? before.last : null })
      }
    },
    /** The app has said it: somebody had that mission on the screen when it happened, or has had the app in front long enough since. */
    hasSaid(phone: string, { since, on }: Happened): boolean {
      const line = heard(phone), there = Math.max(line?.at ?? -Infinity, line?.askedAt ?? -Infinity, marks.get(phone)?.after ?? -Infinity)
      return there >= since + SAYS_MS || (!!on && (line?.missions.get(on.mission) ?? -Infinity) >= on.from)
    },
    /** Until when it is not known whether somebody has the app in front. Null: nobody does, or nobody can say. */
    unsureUntil(phone: string): number | null {
      const at = now(), line = heard(phone), mark = marks.get(phone)
      // Somebody was there when it asked for a line. With none yet, or if none can be had, it cannot be heard going away, and the cloud takes a while to see it.
      if (line && line.askedAt > line.at) { const quietAt = Math.min(line.askedAt, at) + CLOUD_QUIET_MS; if (at < quietAt) return quietAt }
      // What is heard over a line is of this moment. If the cloud has seen the phone since it went quiet, only the line is over: the app goes on, or was opened again.
      if (line && at - line.at < CLOUD_QUIET_MS && line.at >= (mark?.after ?? -Infinity)) {
        const quietAt = Math.min(line.at, at) + LINE_QUIET_MS[line.isShowing ? 'mission' : 'page']
        return at < quietAt ? quietAt : null
      }
      if (!mark) return null
      // A clock that is behind would leave it in front for longer than it was.
      const quietAt = Math.min(mark.seenAt + session.clockAhead(), mark.from) + CLOUD_QUIET_MS, wasAsked = asked.get(phone)
      if (at < quietAt) { asked.delete(phone); return quietAt }
      if (mark.last >= at - FRESH_MS || (wasAsked !== undefined && mark.last >= wasAsked)) { asked.delete(phone); return null }
      if (wasAsked === undefined) { asked.set(phone, at); askAgain(); return at + LIST_COMES_MS }
      if (at < wasAsked + LIST_COMES_MS) return wasAsked + LIST_COMES_MS
      asked.delete(phone)
      return null
    },
    /** This computer is another one in the account, or none. */
    forget(): void { marks.clear(); asked.clear() },
  }
}
