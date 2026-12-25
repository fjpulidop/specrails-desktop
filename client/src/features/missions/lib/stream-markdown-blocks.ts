/**
 * Splits markdown that is being written (it only grows) into chunks that will
 * never change once they are followed by another, the last being the one that
 * goes on.
 *
 * Why: parsing the whole text again for each frame costs O(n) a frame (O(n^2)
 * over the turn). A finished chunk is parsed once (memoised on its text) and
 * only the last one again.
 *
 * A chunk ends only at a blank line that cannot change how the next block
 * reads: outside a fenced code block, and followed by a line whose first
 * characters already say that it is a paragraph or a heading at column 0:
 * never a list item, a quote, a table row, an indented continuation, a rule, a
 * link definition or HTML, nor what could still become one (a number). Boundaries depend
 * on what goes before alone, so a paragraph is in the same chunk from its first
 * word on, and is the same element while it grows and when it is over.
 */

/** A chunk is closed at the first valid boundary after this many characters. */
const MIN_CHUNK_CHARS = 1200

const FENCE = /^ {0,3}(`{3,}|~{3,})/
const STARTS_BLOCK = /^(?:[^\s\d\-*+>|_[<:~`=]|\*\*[^\s*]|`[^`])/

interface StreamChunks {
  stable: string[]
  tail: string
}

export function splitStreamedMarkdown(text: string): StreamChunks {
  const stable: string[] = []
  let chunkStart = 0
  // The open fence: its character and length. A fence closes only on a run of the same
  // character at least as long (a 4-backtick fence may carry a 3-backtick fence inside).
  let fence: { ch: string; len: number } | null = null
  let offset = 0
  let blankBefore = false
  for (const line of text.split('\n')) {
    const lineStart = offset
    offset += line.length + 1
    const fenceMatch = FENCE.exec(line)
    if (fenceMatch) {
      const marker = fenceMatch[1]
      if (fence === null) fence = { ch: marker[0], len: marker.length }
      else if (marker[0] === fence.ch && marker.length >= fence.len && line.trim().replace(/[`~]/g, '') === '') fence = null
      blankBefore = false
      continue
    }
    if (fence !== null) { blankBefore = false; continue }
    if (line.trim() === '') { blankBefore = true; continue }
    if (blankBefore && lineStart - chunkStart >= MIN_CHUNK_CHARS && STARTS_BLOCK.test(line)) {
      stable.push(text.slice(chunkStart, lineStart))
      chunkStart = lineStart
    }
    blankBefore = false
  }
  return { stable, tail: text.slice(chunkStart) }
}

/** `[1]: https://…`: what gives an address to a link that can be anywhere else in the text. */
const DEFINITION = /^ {0,3}\[[^\]\n]+\]:/m
/** Its chunks do not read the same apart as together. */
export const isReadWhole = (text: string): boolean => DEFINITION.test(text)

interface HastNode { type: string; value?: string; children?: HastNode[] }

/** A run of text is cut after a space from this many characters on, or in any place from twice as many. */
const STEADY_RUN = /[^]{48,95}?\s|[^]{96}|[^]+$/gu

/**
 * Gives a long text in several runs of which only the last one changes while
 * it grows. A text that is changed loses what was selected in it, so without
 * this nobody could select a word of the paragraph that is being written.
 */
export function rehypeSteadyText() {
  const cut = (node: HastNode): void => {
    node.children = node.children?.flatMap((child) => {
      if (child.type !== 'text') {
        cut(child)
        return [child]
      }
      return (child.value ?? '').match(STEADY_RUN)?.map((value) => ({ type: 'text', value })) ?? [child]
    })
  }
  return cut
}
