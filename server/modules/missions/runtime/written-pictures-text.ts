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

/** The paths of the pictures that a text shows, as it says them, each once. */
export function writtenPictures(text: string): string[] {
  if (!text.includes('![')) return []
  const found = new Set<string>()
  for (const [, inAngles, bare] of withoutCode(text).matchAll(PICTURE)) {
    const said = writtenPath((inAngles ?? bare ?? '').replace(/\\([!-/:-@[-`{-~])/g, '$1').replaceAll('&amp;', '&'))
    if (said) found.add(said)
    if (found.size === MAX_PICTURES) break
  }
  return [...found]
}
