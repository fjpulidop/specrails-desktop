/**
 * What can be shown of markdown that is still being written: a mark whose meaning is not known yet is held back, and one
 * that is open is closed. What is painted never has to be taken back when the rest arrives. It is given the last chunk of
 * the text (`splitStreamedMarkdown`); the ones before it are finished. A text that has ended is painted as it is. Pure.
 */
// It runs each time that a little more of the text is out: no space may be read by two parts of the same expression.
const FENCE = /^ {0,3}(`{3,}|~{3,})/
/** A line that says nothing yet: a list, a heading, a quote, a rule, the underline that makes a title of the line above. */
const ONLY_MARKS = /^[\s>]*(?![\s>])(?:[-+*]|\d{1,3}[.)]?)?(?:\s*\[[ xX]?\]?)?[\s#>*+\-_=~`|:]*$/
const DELIMITER_ROW = /^\s*(?:\|\s*)?:?-+:?\s*(?:\|\s*:?-+:?\s*)*(?:\|\s*)?$/
const STARTS_ITEM = /^\s*(?:[-+*]\s|\d{1,9}[.)]\s|#{1,6}\s|>)/
const LABEL_MAX = 200

export function paintable(text: string): string {
  const lines = text.split('\n')
  const last = lines.length - 1
  const startOf: number[] = []
  let at = 0
  for (const line of lines) {
    startOf.push(at)
    at += line.length + 1
  }
  // `block`: the line where what is being written began. After the last line break there is no empty line yet.
  let fence: { mark: string; size: number } | null = null
  let block = 0
  for (let i = 0; i <= last; i++) {
    const line = lines[i]!
    const marks = FENCE.exec(line)?.[1]
    if (fence) {
      if (marks && marks[0] === fence.mark && marks.length >= fence.size && line.trim() === marks) {
        fence = null
        block = i + 1
      }
    } else if (marks) {
      // The line that opens it is not whole: neither its frame nor its language is known.
      if (i === last) return text.slice(0, startOf[i]!)
      fence = { mark: marks[0]!, size: marks.length }
    } else if (i < last && !line.trim()) block = i + 1
  }
  if (fence) {
    const { mark } = fence
    const isItsEnd = lines[last]!.trim() !== '' && [...lines[last]!.trim()].every((character) => character === mark)
    return isItsEnd ? text.slice(0, startOf[last]!) : text
  }

  // A table is one when its second line is; from then on it grows row by row.
  const header = lines.findIndex((line, i) => i >= block && line.trimStart().startsWith('|'))
  if (header >= 0) {
    const isTable = header + 1 < last && DELIMITER_ROW.test(lines[header + 1]!)
    if (!isTable && header + 1 >= last) return text.slice(0, startOf[header]!)
    if (isTable) return text.slice(0, startOf[last]!)
  }
  if (lines[last] && ONLY_MARKS.test(lines[last]!)) return text.slice(0, startOf[last]!)

  let from = block
  for (let i = last; i > block; i--) {
    if (STARTS_ITEM.test(lines[i]!)) {
      from = i
      break
    }
  }
  return closeMarks(text, startOf[from]!)
}

const isSpace = (character: string | undefined): boolean => character === undefined || /\s/.test(character)
const isWord = (character: string | undefined): boolean => character !== undefined && /[\p{L}\p{N}]/u.test(character)

/** From `start` on it is one paragraph, one item or one title. */
function closeMarks(text: string, start: number): string {
  const open: string[] = []
  const innermost = (): string | undefined => open[open.length - 1]
  /** The link that is being written, at the end. */
  let words = ''
  let end = text.length
  let i = start
  while (i < end) {
    const character = text[i]!
    if (character === '\\') {
      if (i + 1 >= end) end = i
      i += 2
      continue
    }
    if (character === '`') {
      const size = runOf(text, i)
      const close = closing(text, i + size, size)
      if (close >= 0) {
        i = close + size
        continue
      }
      // Nothing written in it yet, or its end half written.
      let inside = text.length
      while (inside > i + size && (text[inside - 1] === '`' || isSpace(text[inside - 1]))) inside--
      if (inside > i + size) {
        end = inside
        open.push('`'.repeat(size))
      } else end = i
      break
    }
    if (character === '[' || (character === '!' && text[i + 1] === '[')) {
      const label = i + (character === '!' ? 1 : 0)
      const labelEnd = closingBracket(text, label)
      if (labelEnd < 0) {
        if (end - i <= LABEL_MAX && !text.slice(i).includes('\n')) {
          end = i
          break
        }
        i = label + 1
        continue
      }
      if (labelEnd + 1 >= end) {
        end = i
        break
      }
      const address = labelEnd + 2
      const close = text[labelEnd + 1] === '(' ? addressEnd(text, address) : null
      if (close === null) {
        i = label + 1
        continue
      }
      if (close >= 0) {
        // A whole link is painted as it is; what is open around it stays open.
        i = close + 1
        continue
      }
      // Until its address is whole it is a link without one, which is drawn as plain words. A picture waits.
      if (character === '[' && showsItsWords(text.slice(address))) words = `${text.slice(i, labelEnd + 1)}()`
      end = i
      break
    }
    if (character === '*' || character === '_' || character === '~') {
      let size = runOf(text, i)
      const before = i > start ? text[i - 1] : undefined
      const after = text[i + size]
      const isLast = i + size >= end
      const top = innermost()
      const canClose = !isSpace(before) && (character !== '_' || !isWord(after))
      const canOpen = !isLast && !isSpace(after) && (character !== '_' || !isWord(before))
      if (character === '~' && size < 2 && !isLast) {
        i += size
        continue
      }
      let used = 0
      while (canClose && open.length && innermost()![0] === character && size - used >= innermost()!.length) used += open.pop()!.length
      size -= used
      if (isLast && size > 0) {
        // It may still grow, or be the end of what is open.
        if (used || (canClose && top?.[0] === character) || isSpace(before) || !isWord(before) || character !== '_') end = i + used
        break
      }
      if (size > 0 && canOpen) open.push(character.repeat(Math.min(size, 3)))
      i += used + size
      continue
    }
    i++
  }
  const written = text.slice(0, end) + words
  if (!open.length) return written
  // What was opened and has nothing in it yet is not painted; a mark is not closed after a space.
  let body = written.trimEnd()
  let rest = written.slice(body.length)
  while (open.length && body.endsWith(innermost()!) && !innermost()!.startsWith('`')) {
    const kept = body.slice(0, -open.pop()!.length)
    rest = kept.slice(kept.trimEnd().length) + rest
    body = kept.trimEnd()
  }
  return body + open.reverse().join('') + rest
}

function runOf(text: string, at: number): number {
  let end = at
  while (text[end] === text[at]) end++
  return end - at
}

function closing(text: string, from: number, size: number): number {
  for (let i = from; i < text.length; i++) {
    if (text[i] !== '`') continue
    const run = runOf(text, i)
    if (run === size) return i
    i += run - 1
  }
  return -1
}

/** Where the address of a link that begins at `at` is closed; -1 while it is not, null if what is there is not one. */
function addressEnd(text: string, at: number): number | null {
  let depth = 0
  let quote = ''
  for (let i = at; i < text.length; i++) {
    const character = text[i]!
    if (character === '\n') return null
    if (character === '\\') i++
    else if (quote) quote = character === quote ? '' : quote
    else if (i === at && character === '<') quote = '>'
    else if (i > at && isSpace(text[i - 1])) {
      // After the address only its title can come.
      if (character === '"' || character === "'") quote = character
      else if (character === '(') quote = ')'
      else if (character === ')') return i
      else if (!isSpace(character)) return null
    } else if (character === '(') depth++
    else if (character === ')' && depth-- === 0) return i
  }
  return -1
}

/**
 * There is enough of an address to know that it is one, and that the link is seen with the words it is written with. One
 * to a pull request is not (`agent-refs.ts`): a site waits until its host is known, and to its end if it is one of code.
 */
const showsItsWords = (address: string): boolean => /[/.#:]/.test(address) && !/^https?:\/{0,2}[^/]*(?:$|git)/i.test(address)

function closingBracket(text: string, at: number): number {
  let depth = 0
  for (let i = at; i < text.length && i - at <= LABEL_MAX && text[i] !== '\n'; i++) {
    if (text[i] === '\\') i++
    else if (text[i] === '[') depth++
    else if (text[i] === ']' && --depth === 0) return i
  }
  return -1
}
