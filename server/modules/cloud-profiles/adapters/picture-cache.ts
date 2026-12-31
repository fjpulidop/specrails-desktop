/** The pictures of other computers that were seen on this one, so that they are asked for once. What nobody has looked at for longest goes first. */
import fs from 'node:fs'
import path from 'node:path'
import { readPictures, writePictures } from '../domain/pictures'
import type { PictureCache } from '../runtime/pictures-ports'

const MOST_BYTES = 200 * 1024 * 1024
const NAME = /^[\w-]{1,100}$/

export function createPictureCache(folder: string, mostBytes = MOST_BYTES): PictureCache {
  const fileOf = (mission: string, key: string): string | null => NAME.test(mission) && NAME.test(key) ? path.join(folder, mission, key) : null
  async function makeRoom(): Promise<void> {
    const names = await fs.promises.readdir(folder, { recursive: true }), all = (await Promise.all(names.map(async name => {
      const file = path.join(folder, name), stat = await fs.promises.stat(file).catch(() => null)
      return stat?.isFile() ? { file, size: stat.size, at: stat.mtimeMs } : null
    }))).filter(one => one !== null).sort((a, b) => b.at - a.at)
    let bytes = 0
    for (const { file, size } of all) if ((bytes += size) > mostBytes) await fs.promises.rm(file, { force: true })
  }
  return {
    async read(mission, key) {
      const file = fileOf(mission, key), body = file && await fs.promises.readFile(file).catch(() => null)
      if (!file || !body) return null
      const [one] = readPictures(body) ?? [], now = new Date()
      await fs.promises.utimes(file, now, now).catch(() => undefined)
      return one && !('why' in one) ? { ...one, content: new Uint8Array(one.content) } : null
    },
    async write(mission, key, picture) {
      const file = fileOf(mission, key)
      if (!file) return
      await fs.promises.mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
      // Another window may read it meanwhile: it is there whole, or not at all.
      const part = `${file}.${process.pid}`
      await fs.promises.writeFile(part, writePictures([picture]), { mode: 0o600 })
      await fs.promises.rename(part, file)
      await makeRoom()
    },
    clear(mission) {
      const what = mission === undefined ? folder : NAME.test(mission) ? path.join(folder, mission) : null
      if (what) fs.rmSync(what, { recursive: true, force: true })
    },
  }
}
