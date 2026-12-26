/**
 * The folder where the copies of a profile's projects go: whether it can be used, which repositories are already in it, and
 * a free name for one more. And what a clone that was cut (the app was killed, the computer went off) left there.
 */
import { execFile } from 'child_process'
import fs from 'fs'
import path from 'path'
import { gitInvocationEnv } from '../../../util/git-invocation'
import { normalizeRemote, readRemote, sameRemote } from './repository-match'

/** `remote`: normalised. */
export interface FoundRepository { path: string; remote: string }
export interface CloneFolders {
  /** Its real path. Throws with the reason when nothing can be cloned in it. It may not exist yet, but where it goes does. */
  check(folder: string): string
  /** Makes it, when it is not there. */
  make(folder: string): void
  /** The repositories directly in it. Neither the checkouts of another one nor half a clone are one. */
  repositories(folder: string): Promise<FoundRepository[]>
  /** Where a copy with this name goes: another name when there is already something there, or `isTaken` says that it is somebody's. */
  free(folder: string, name: string, isTaken: (place: string) => boolean): string
}

const READ_TIMEOUT_MS = 3_000, AT_ONCE = 8

/** Git writes the index last: until then a clone has not finished. */
const isWhole = (repository: string): boolean => fs.existsSync(path.join(repository, '.git', 'index'))

/** `isPathSafe`: the folders this app never writes in. */
export function createCloneFolders(isPathSafe: (folder: string) => boolean): CloneFolders {
  /** Asking Git takes a process each time: again only when its settings have changed. */
  const known = new Map<string, { as: string; remote: string | null }>()
  async function remoteOf(folder: string): Promise<string | null> {
    let as: string
    // In the checkouts of another repository `.git` is a file.
    try { const settings = await fs.promises.stat(path.join(folder, '.git', 'config')); as = `${settings.mtimeMs} ${settings.size}` } catch { return null }
    if (!isWhole(folder)) return null
    const before = known.get(folder)
    if (before?.as === as) return before.remote
    const args = ['-C', folder, 'config', '--get', 'remote.origin.url']
    const remote = await new Promise<string | null>(resolve => { execFile('git', args, { encoding: 'utf8', env: gitInvocationEnv(undefined, args), timeout: READ_TIMEOUT_MS, windowsHide: true }, (error, url) => resolve(error ? null : normalizeRemote(url))) })
    known.set(folder, { as, remote })
    return remote
  }
  return {
    check(folder) {
      if (!path.isAbsolute(folder.trim())) throw new Error('Choose a folder by its whole path.')
      const asked = path.resolve(folder.trim())
      let real: string
      try { real = fs.realpathSync(asked) } catch {
        try { real = path.join(fs.realpathSync(path.dirname(asked)), path.basename(asked)) } catch { throw new Error(`${path.dirname(asked)} does not exist.`) }
      }
      // The copies go in it, each in its own: the root of a drive is no place for a project, and it is one for their folder.
      if (!isPathSafe(path.join(real, 'copy'))) throw new Error('Cloning into system directories is not allowed.')
      const there = fs.statSync(real, { throwIfNoEntry: false })
      if (there ? !there.isDirectory() : !fs.statSync(path.dirname(real)).isDirectory()) throw new Error(`${there ? real : path.dirname(real)} is not a folder.`)
      try { fs.accessSync(there ? real : path.dirname(real), fs.constants.W_OK) } catch { throw new Error(`Specrails cannot write in ${there ? real : path.dirname(real)}.`) }
      return real
    },
    make(folder) { if (!fs.existsSync(folder)) fs.mkdirSync(folder) },
    async repositories(folder) {
      let names: string[]
      try { names = (await fs.promises.readdir(folder)).sort() } catch { return [] }
      const found: Array<FoundRepository | null> = new Array(names.length).fill(null)
      let next = 0
      await Promise.all(Array.from({ length: Math.min(AT_ONCE, names.length) }, async () => {
        for (let at = next++; at < names.length; at = next++) {
          const place = path.join(folder, names[at]!), remote = await remoteOf(place)
          if (remote) found[at] = { path: place, remote }
        }
      }))
      return found.filter(repository => repository !== null)
    },
    free(folder, name, isTaken) {
      for (let time = 1; ; time++) { const place = path.join(folder, time === 1 ? name : `${name}-${time}`); if (!fs.existsSync(place) && !isTaken(place)) return place }
    },
  }
}

const CLONING = 'cloud_cloning'
interface Cloning { folder: string; remote: string }
type Clone = (remote: string, destination: string) => Promise<string>
/**
 * A clone that fails takes its folder away. One that is cut cannot: its half folder would stay for ever in the place of the
 * next try. So where one is going is written down before it starts, and what is left of it is removed when the app starts
 * again, so that the next one has its own name back, or before that one if it could not be.
 * Only that: a folder that was already there, that was finished after all or that holds anything else is never touched.
 */
export function clearingCutClones(settings: { get(key: string): string | undefined; set(key: string, value: string): void }, clone: Clone): Clone {
  const here = new Set<string>()
  const noted = (): Cloning[] => { try { const list: unknown = JSON.parse(settings.get(CLONING) ?? '[]'); return Array.isArray(list) ? list as Cloning[] : [] } catch { return [] } }
  const forget = (folder: string): void => settings.set(CLONING, JSON.stringify(noted().filter(other => other.folder !== folder)))
  /** Nothing yet, or only what Git had brought: its files come last, and until they are all there the index is locked. */
  function isHalf({ folder, remote }: Cloning): boolean {
    const inside = fs.existsSync(folder) ? fs.readdirSync(folder) : null
    if (!inside?.length) return inside !== null
    return inside.includes('.git') && !isWhole(folder) && (inside.length === 1 || fs.existsSync(path.join(folder, '.git', 'index.lock'))) && sameRemote(readRemote(folder), remote)
  }
  async function clear(): Promise<void> {
    for (const cut of noted()) if (!here.has(cut.folder)) {
      try { if (isHalf(cut)) await fs.promises.rm(cut.folder, { recursive: true, force: true, maxRetries: 3 }); forget(cut.folder) } catch (error) { console.warn('[cloud-profiles] what was left of a clone could not be removed:', error) }
    }
  }
  const atStart = clear()
  return async (remote, destination) => {
    await atStart
    await clear()
    if (fs.existsSync(destination)) return clone(remote, destination)
    here.add(destination)
    settings.set(CLONING, JSON.stringify([...noted(), { folder: destination, remote }]))
    try { return await clone(remote, destination) } finally { here.delete(destination); forget(destination) }
  }
}
