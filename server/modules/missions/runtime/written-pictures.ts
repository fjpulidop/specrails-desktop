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

export { writtenPictures } from './written-pictures-text'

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
