/**
 * Links that anybody can make. On Windows a folder gets a junction, which needs
 * no rights; a link to one single file needs those of an administrator or the
 * developer mode, so whoever has neither gets a copy of that file.
 */
import fs from 'fs'
import { createHash } from 'crypto'

function isDirectory(file: string): boolean {
  try { return fs.statSync(file).isDirectory() } catch { return false }
}

/** Put `source` at `destination`, where there is nothing yet, and say how. Throws when neither way works. */
export function linkEntry(source: string, destination: string): 'link' | 'copy' {
  if (process.platform !== 'win32') { fs.symlinkSync(source, destination); return 'link' }
  if (isDirectory(source)) { fs.symlinkSync(source, destination, 'junction'); return 'link' }
  try {
    fs.symlinkSync(source, destination, 'file')
    return 'link'
  } catch (error) {
    if (!fs.existsSync(source)) throw error
    fs.copyFileSync(source, destination, fs.constants.COPYFILE_EXCL)
    return 'copy'
  }
}

/** What a file holds, to tell a copy from what became of it. Null when it cannot be read. */
export function fileDigest(file: string): string | null {
  try { return createHash('sha256').update(fs.readFileSync(file)).digest('hex') } catch { return null }
}
