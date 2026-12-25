/**
 * The order in which what the agent says and does comes out on the mission that is on the screen: one thing after
 * another, each text at its own rhythm (`reveal.ts`). What comes behind a text that is still coming out waits for it, a
 * second at most. Time is given to it, and it draws nothing: it says how much of each text is seen, and what waits.
 */
import { paintable } from './live-markdown'
import { advanced, arrived, isOut, shownWhole, visibleEnd, type Reveal } from './reveal'

const LONGEST_WAIT_MS = 1_000

interface Entry {
  id: string
  /** Null: it is not a text, it is seen as soon as its turn comes. */
  text: string | null
  reveal: Reveal
  /** Where what is seen of it ends. */
  end: number
  /** There is something of it on the screen. */
  isDrawn: boolean
  /** No more of it will come. */
  isClosed: boolean
  since: number
}

export interface TextFlow {
  /** A text is `whole` so far, and `before` of it was there already. `isAtOnce`: it is seen as it comes, by whole words. */
  grew(id: string, whole: string, before: number, now: number, isAtOnce?: boolean): void
  /** A text ended as `text`. If that is not how it was going, it takes its place at once. */
  closed(id: string, text: string, now: number): void
  /** Something that is not a text: it is seen when all that came before it is out. */
  came(id: string, now: number): void
  /** The time passes. */
  advance(now: number): void
  /** All of it is seen, now. */
  finish(): void
  /** No more is coming for the moment: the word that was waited for is seen as it is. */
  rest(): void
  /** What is seen of a text that is coming out, or that may still grow; undefined for the ones that are out. */
  seen(id: string): string | undefined
  /** What has come and is not on the screen yet. It is the same set while nothing changes in it. */
  waiting(): ReadonlySet<string>
  /** Something is still coming out: the time has to go on. */
  isMoving(): boolean
}

const NOTHING: ReadonlySet<string> = new Set()

/** `onSeen`: more of that text is seen, or all of it. */
export function createTextFlow(onSeen: (id: string) => void): TextFlow {
  const line: Entry[] = []
  let clock = 0
  let waiting: ReadonlySet<string> = NOTHING

  const isMoving = (): boolean => line.length > 1 || (line.length === 1 && !isOut(line[0]!.reveal))
  const show = (entry: Entry, end: number): void => {
    if (end === entry.end) return
    entry.end = end
    entry.isDrawn ||= paintable(entry.text!.slice(0, end)).trim() !== ''
    onSeen(entry.id)
  }
  const takeOut = (): void => {
    const { id, text } = line.shift()!
    if (text !== null) onSeen(id)
  }
  /** Lets go of what is out, and lets come what was behind it. */
  const settle = (): void => {
    for (let first = line[0]; first; first = line[0]) {
      if (first.text !== null && (!isOut(first.reveal) || (line.length === 1 && !first.isClosed))) break
      takeOut()
      const next = line[0]
      if (next?.text != null) next.reveal = arrived(shownWhole(next.end), next.text.length)
    }
    const ids = line.filter((entry, index) => index > 0 || !entry.isDrawn).map(({ id }) => id)
    if (ids.length !== waiting.size || ids.some((id) => !waiting.has(id))) waiting = ids.length ? new Set(ids) : NOTHING
  }
  const join = (id: string, text: string | null, end: number, now: number): Entry => {
    if (!isMoving()) clock = now
    const entry: Entry = { id, text, reveal: shownWhole(end), end, isDrawn: end > 0 || text === null, isClosed: false, since: now }
    line.push(entry)
    return entry
  }
  const find = (id: string): Entry | undefined => line.find((entry) => entry.id === id)

  return {
    grew(id, whole, before, now, isAtOnce = false) {
      const known = find(id)
      if (known && !isMoving()) clock = now
      const entry = known ?? join(id, whole, before, now)
      entry.text = whole
      if (entry === line[0]) {
        if (isAtOnce) {
          entry.reveal = shownWhole(whole.length)
          show(entry, visibleEnd(whole, whole.length - 1, entry.end))
        } else entry.reveal = arrived(entry.reveal, whole.length)
      }
      settle()
    },
    closed(id, text, now) {
      const entry = find(id) ?? join(id, text, 0, now)
      const goesOn = text.startsWith(entry.text!.slice(0, entry.end).trimEnd())
      entry.text = text
      entry.isClosed = true
      if (goesOn) {
        entry.end = Math.min(entry.end, text.length)
        // The spaces at its end are not part of what is stored.
        const reveal = { ...entry.reveal, position: Math.min(entry.reveal.position, text.length), length: Math.min(entry.reveal.length, text.length) }
        entry.reveal = entry === line[0] ? arrived(reveal, text.length) : reveal
      } else {
        entry.reveal = shownWhole(text.length)
        entry.end = text.length
        entry.isDrawn = true
        onSeen(id)
      }
      settle()
    },
    came(id, now) {
      if (!line.length || find(id)) return
      join(id, null, 0, now)
      settle()
    },
    advance(now) {
      const elapsed = now - clock
      clock = now
      // What has waited enough is seen, and all that was before it.
      let late = line.length - 1
      while (late > 0 && now - line[late]!.since < LONGEST_WAIT_MS) late -= 1
      for (; late > 0; late -= 1) {
        const first = line[0]!
        if (first.text !== null) first.reveal = shownWhole(first.text.length)
        takeOut()
        const next = line[0]!
        if (next.text !== null) next.reveal = arrived(shownWhole(next.end), next.text.length)
      }
      const first = line[0]
      if (first && first.text !== null) {
        first.reveal = advanced(first.reveal, elapsed)
        show(first, visibleEnd(first.text, first.reveal.position, first.end))
      }
      settle()
    },
    finish() {
      while (line.length) takeOut()
      settle()
    },
    rest() {
      const first = line[0]
      if (!first || first.text === null || !isOut(first.reveal)) return
      show(first, first.text.length)
      settle()
    },
    seen(id) {
      const entry = find(id)
      return entry && entry.text !== null ? entry.text.slice(0, entry.end) : undefined
    },
    waiting: () => waiting,
    isMoving,
  }
}
