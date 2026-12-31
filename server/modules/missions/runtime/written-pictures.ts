/**
 * The pictures that an agent shows by the path of a file (`![the sign-in page](docs/sign-in.png)`). They are copied to
 * the attachments of the conversation when the text is stored, as the ones that an agent makes are: the conversation is
 * seen the same when the file changes or its checkout is gone. A path that is not whole is of the folders of the
 * mission; a whole one can be of anywhere in this computer, as a capture that another program saved. Nothing is asked
 * of the internet, nor of another computer of the network. The windows find each one by what
 * the text says (`writtenAs`); the cases are in `client/src/features/missions/lib/__tests__/written-picture-cases.json`.
 */
import fs from 'node:fs'
import path from 'node:path'
import { resolveSafePath } from '../../code/runtime/code-explorer-router'

export { givenFiles, writtenPictures } from './written-pictures-text'

const realOf = (folder: string): string => { try { return fs.realpathSync.native(folder) } catch { return folder } }

/** `\\computer\folder`, or the same with other bars: looking at it asks another computer. */
const ON_THE_NETWORK = /^[\\/]{2}/

/** The file that a path says: in the folders, whichever way it is said there, or anywhere when the path is whole. Null when it is not there. */
export function pictureFile(written: string, folders: readonly string[]): string | null {
  if (ON_THE_NETWORK.test(written)) return null
  for (const folder of new Set(folders.flatMap((one) => [one, realOf(one)]))) {
    // Where there are several repositories, a path can begin with the name of one.
    const ways = path.isAbsolute(written) ? [path.relative(folder, written)] : [written, path.relative(folder, path.resolve(path.dirname(folder), written))]
    for (const way of ways) {
      const file = resolveSafePath(folder, way)
      if (file && fs.existsSync(file)) return file
    }
  }
  if (!path.isAbsolute(written)) return null
  try { return fs.realpathSync.native(written) } catch { return null }
}
