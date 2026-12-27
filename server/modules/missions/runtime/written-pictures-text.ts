/** Which pictures a text shows by the path of a file (`written-pictures.ts` finds them). It runs in a browser too: nothing of Node here. */
import { attachedId, writtenPath } from './written-path'

/** No more than these of one text. */
const MAX_PICTURES = 20

const FENCE = /^[\s>*+-]*(`{3,}(?=[^`]*$)|~{3,})/
const CODE = /(?<!`)(`+)(?!`)[^]{1,1000}?(?<!`)\1(?!`)/g
/** Its words can have brackets in them and its path parentheses. Everything is bounded: no text takes long to look at. */
const PICTURE = /(?<!\\)!\[(?:\\.|[^\\[\]]|\[[^[\]]{0,60}\]){0,300}\]\([ \t]{0,9}(?:<([^<>\n]{1,1000})>|((?:\\.|[^\s()\\]|\([^\s()]{0,300}\)){1,1000}))(?:\s{1,9}(?:"[^"]{0,300}"|'[^']{0,300}'|\([^()]{0,300}\)))?[ \t]{0,9}\)/g

function withoutCode(text: string): string {
  let fence: string | null = null
  const lines = text.split('\n').filter((line) => {
    const mark = FENCE.exec(line)?.[1]
    if (fence === null) {
      fence = mark ?? null
      return !mark
    }
    if (mark?.startsWith(fence) && line.trim().endsWith(mark)) fence = null
    return false
  })
  return lines.join('\n').replace(CODE, ' ')
}

const ATTACHED_LINK = /(?<!\\)\]\([ \t]{0,9}<?(attachment:[\w-]{1,100})>?[ \t]{0,9}\)/g
/** The attached files that a text gives, by a link or as a picture (`[the report](attachment:<id>)`): their ids, each once. */
export function givenFiles(text: string): string[] {
  if (!text.includes('](')) return []
  return [...new Set([...withoutCode(text).matchAll(ATTACHED_LINK)].map(([, address]) => attachedId(address!)!))].slice(0, MAX_PICTURES)
}

const saidBy = (address: string): string | null => writtenPath(address.replace(/\\([!-/:-@[-`{-~])/g, '$1').replaceAll('&amp;', '&'))

/** Told apart from another with the same name. It is no secret: whoever has the text does not have the path. */
function shortMark(text: string): string {
  let mark = 0x811c9dc5
  for (let i = 0; i < text.length; i++) mark = Math.imul(mark ^ text.charCodeAt(i), 0x01000193)
  return (mark >>> 0).toString(16).padStart(8, '0')
}
/** How a phone is told the path of a picture: a whole one says the folders of this computer, so of it only the name goes. */
export function pathForPhone(path: string): string {
  return /^(?:[\\/~]|[a-z]:[\\/])/i.test(path) ? `pictures/${shortMark(path)}/${path.split(/[\\/]/).filter(Boolean).at(-1) ?? ''}` : path
}
/** A text with the paths of its pictures as a phone is told them: its files say the same (`writtenAs`), and it finds each one. */
export function picturesForPhone(text: string): string {
  if (!text.includes('![')) return text
  return text.replace(PICTURE, (picture: string, inAngles: string | undefined, bare: string | undefined) => {
    const address = inAngles ?? bare ?? '', path = saidBy(address), told = path && pathForPhone(path)
    if (!told || told === path) return picture
    const at = picture.lastIndexOf(address), from = inAngles === undefined ? at : at - 1, to = at + address.length + (inAngles === undefined ? 0 : 1)
    return `${picture.slice(0, from)}<${told.replace(/[%<>\s\\]/g, encodeURIComponent)}>${picture.slice(to)}`
  })
}

/** The paths of the pictures that a text shows, as it says them, each once. */
export function writtenPictures(text: string): string[] {
  if (!text.includes('![')) return []
  const found = new Set<string>()
  for (const [, inAngles, bare] of withoutCode(text).matchAll(PICTURE)) {
    const said = saidBy(inAngles ?? bare ?? '')
    if (said) found.add(said)
    if (found.size === MAX_PICTURES) break
  }
  return [...found]
}
