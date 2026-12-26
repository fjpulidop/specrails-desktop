/**
 * How the text of a message that is being written comes out: evenly, whatever the size of the pieces it arrives in.
 * What waits when something arrives is spread over a short window. An answer that is given whole, as some models do after
 * a tool, is written too: a thousand characters a second, and in one second when it is longer. It is counted in time, not
 * in frames, so a slow or a paused frame is made up for by the next one. Pure.
 */
export interface Reveal {
  /** How far it is, in UTF-16 units; it has decimals. */
  position: number
  /** The length of the text that has arrived. */
  length: number
  /** Units per millisecond. */
  rate: number
}

const REVEAL_MS = 200
export const REVEAL_MAX_MS = 1_000
export const UNITS_PER_MS = 1
const SLOWEST = 0.045

export const revealWindowMs = (waiting: number): number => Math.min(REVEAL_MAX_MS, Math.max(REVEAL_MS, waiting / UNITS_PER_MS))

/** All of it is seen at once: what was already there when the conversation was opened, a hidden window, less motion. */
export const shownWhole = (length: number): Reveal => ({ position: length, length, rate: 0 })

/** More text has arrived. A text that ends changes nothing: what waits goes on coming out as it was. */
export function arrived(reveal: Reveal, length: number): Reveal {
  if (length <= reveal.length) return reveal
  const waiting = length - reveal.position
  return { position: reveal.position, length, rate: Math.max(waiting / revealWindowMs(waiting), SLOWEST) }
}

export function advanced(reveal: Reveal, elapsedMs: number): Reveal {
  return { ...reveal, position: Math.min(reveal.length, reveal.position + reveal.rate * Math.max(0, elapsedMs)) }
}

export const isOut = (reveal: Reveal): boolean => reveal.position >= reveal.length

const LONGEST_WORD = 24
/** Chinese and Japanese are written without spaces: any two of their characters can be told apart. */
const IDEOGRAPH = /[\u3000-\u30ff\u3400-\u9fff\uf900-\ufaff\uff00-\uffef]/
const JOINS_THE_PREVIOUS = /[\udc00-\udfff\u200d\ufe00-\ufe0f\u0300-\u036f\u1ab0-\u1aff\u20d0-\u20ff\u3099\u309a]/

/**
 * Where the visible text ends: after a whole word, and where a word is too long to wait for (a path, an address), after
 * a whole character. Never before `from`, what is seen already.
 */
export function visibleEnd(text: string, position: number, from = 0): number {
  const at = Math.floor(position)
  if (at >= text.length) return text.length
  for (let end = at; end > from && end > at - LONGEST_WORD; end--) {
    const before = text[end - 1]!
    const after = text[end]!
    if (JOINS_THE_PREVIOUS.test(after)) continue
    if (/\s/.test(before) || /\s/.test(after) || IDEOGRAPH.test(before) || IDEOGRAPH.test(after)) return end
  }
  if (at - from < LONGEST_WORD) return from
  let end = at
  while (end > from && (JOINS_THE_PREVIOUS.test(text[end]!) || text[end - 1] === '\u200d')) end--
  return end
}
