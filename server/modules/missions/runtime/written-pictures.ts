/**
 * The pictures that an agent shows by the path of a file (`![the sign-in page](docs/sign-in.png)`). They are copied to
 * the attachments of the conversation when the text is stored, as the ones that an agent makes are: the conversation is
 * seen the same when the file changes or its checkout is gone. Only the files of the folders of the mission are
 * pictures of it: no other path is looked at, and nothing is asked of the internet. The windows find each one by what
 * the text says (`writtenAs`); the cases are in `client/src/features/missions/lib/__tests__/written-picture-cases.json`.
 */
import fs from 'node:fs'
import path from 'node:path'
import { resolveSafePath } from '../../code/runtime/code-explorer-router'
import { writtenPath } from './written-path'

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

const realOf = (folder: string): string => { try { return fs.realpathSync.native(folder) } catch { return folder } }

/** The file of the folders that a path says, whichever way it is said there; null when it is not in any of them. */
export function pictureFile(written: string, folders: readonly string[]): string | null {
  for (const folder of new Set(folders.flatMap((one) => [one, realOf(one)]))) {
    // Where there are several repositories, a path can begin with the name of one.
    const ways = path.isAbsolute(written) ? [path.relative(folder, written)] : [written, path.relative(folder, path.resolve(path.dirname(folder), written))]
    for (const way of ways) {
      const file = resolveSafePath(folder, way)
      if (file && fs.existsSync(file)) return file
    }
  }
  return null
}
