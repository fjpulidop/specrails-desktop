/**
 * The sketch of a screen: one page an agent draws while it defines, for the person to see what words do not show. It is
 * shown on the card, given to whoever builds it and carried between the person's computers, so it runs nothing and loads
 * nothing wherever it is opened: what goes first in its head forbids it. A page that needs more than that would look
 * broken, so it is not kept, and its agent is told what is in it and where.
 *
 * Pure.
 */
import { CARD_LIMITS } from '../../specs/domain/intent-card'
import { fields } from '../../specs/domain/spec-record'

export interface Sketch { html: string; note?: string }

/**
 * What every sketch begins with. Whatever the page says of itself afterwards is read as part of this one: a second
 * `<html>` or `<head>` adds nothing but its attributes. What comes from another computer is known by it (`project-files.ts`).
 */
const CLOSED = `<!doctype html>
<head>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<meta charset="utf-8">
`
const RULE = 'It is one page that runs nothing and loads nothing: its styles inside it, its pictures as data:image, its links as #.'
/** An address that is part of the page itself. */
const ITS_OWN = String.raw`(?!\s*(?:["']|&quot;|&#39;)?\s*(?:#|data:image\/))`
const OUTSIDE = 'an address outside it'
const NOT_KEPT: ReadonlyArray<{ what: string; found: RegExp }> = [
  { what: 'a script', found: /<script\b/gi },
  { what: 'something that runs', found: /[\s"'/]on[a-z]{3,}\s*=/gi },
  { what: 'a form', found: /<form\b/gi },
  { what: 'a frame', found: /<(?:i?frame|frameset|object|embed)\b/gi },
  { what: OUTSIDE, found: new RegExp(String.raw`[\s"'/:](?:src|srcset|href|poster|background|formaction)\s*=${ITS_OWN}\s*["']?[^\s"'>]*`, 'gi') },
  { what: OUTSIDE, found: new RegExp(String.raw`\burl\(${ITS_OWN}[^)\n]*`, 'gi') },
  { what: OUTSIDE, found: /@import\b[^;\n]*/gi },
  { what: OUTSIDE, found: /<meta\b[^>]*\bhttp-equiv\s*=\s*["']?\s*refresh/gi },
]
const bytesOf = (text: string): number => new TextEncoder().encode(text).length
const short = (text: string): string => text.length > 60 ? `${text.slice(0, 59)}…` : text

/** Each kind of thing the page has and cannot have, with the first place it is in. */
function notKept(html: string): string[] {
  const found = NOT_KEPT.flatMap(({ what, found: pattern }) => { const all = [...html.matchAll(pattern)]; return all.length ? [{ what, all }] : [] })
  return found.map(({ what, all }) => `${what} (line ${html.slice(0, all[0]!.index).split('\n').length}: ${short(all[0]![0].trim())}${all.length > 1 ? `, and ${all.length - 1} more` : ''})`)
}

/**
 * The sketch that comes with an Intent, as it is kept. `null`: it is taken out. Undefined: nothing was said of it, or it
 * cannot be kept, and `wrong` says why.
 */
export function closeSketch(sent: unknown): { sketch?: Sketch | null; wrong?: string } {
  if (sent === undefined) return {}
  if (sent === null || sent === '' || sent === false) return { sketch: null }
  const item = typeof sent === 'string' ? { html: sent } : fields(sent), html = typeof item?.html === 'string' ? item.html.replace(/^\uFEFF/, '').trim() : ''
  if (!html) return { wrong: `The sketch was not kept: it is { html, note? }. ${RULE}` }
  const bytes = bytesOf(html)
  if (bytes > CARD_LIMITS.sketchBytes) return { wrong: `The sketch was not kept: it has ${bytes} bytes, and ${CARD_LIMITS.sketchBytes} is the most.` }
  const problems = notKept(html)
  if (problems.length) return { wrong: `The sketch was not kept: it has ${problems.join(', ')}. ${RULE}` }
  const note = typeof item!.note === 'string' ? item!.note.replace(/\s+/g, ' ').trim().slice(0, CARD_LIMITS.sketchNote) : ''
  return { sketch: { html: CLOSED + html, ...(note ? { note } : {}) } }
}
