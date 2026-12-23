/**
 * Which repository of this computer each shared one is. Folders and ids are different on every
 * computer; what they have in common is where they were cloned from, and otherwise their name.
 */
import { execFileSync } from 'child_process'
import { gitInvocationEnv } from '../../../util/git-invocation'
import type { ProjectMeta } from '../domain/contract'

type SharedRepository = ProjectMeta['repositories'][number]
interface LocalRepository { id: string; name: string; /** Normalised. */ remote: string | null; primary: boolean }
export interface RepositoryPair { sharedId: string; localId: string }

const DEFAULT_PORT: Record<string, string> = { https: '443', http: '80', ssh: '22', git: '9418' }
const READ_TIMEOUT_MS = 3_000

/**
 * `host/path`, the same for every way of writing it (https, ssh, `git@`), without credentials. Null
 * for what is not on a server: a folder of this computer means nothing on another one.
 */
export function normalizeRemote(url: string): string | null {
  const text = url.trim()
  const address = /^(?:git\+)?(https?|ssh|git):\/\/(?:[^/]*@)?(\[[^\]]+\]|[^:/?#]+)(?::(\d*))?\/([^?#]*)/i.exec(text)
  // `host:path`, as Git writes it. One letter before the colon is a drive of Windows.
  const short = address ? null : /^(?:[^@/\\]+@)?([^:/\\@]{2,}):(?!\/\/)([^?#]*)/.exec(text)
  if (!address && !short) return null
  const [host, port, path] = address ? [address[2]!, address[3], address[4]!] : [short![1]!, undefined, short![2]!]
  const name = path.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '').replace(/\/+$/, '')
  if (!name) return null
  return `${host.toLowerCase()}${port && port !== DEFAULT_PORT[address![1]!.toLowerCase()] ? `:${port}` : ''}/${name}`
}

/** Where a folder was cloned from, or null: it is not a repository, it has no `origin`, or Git does not answer. */
export function readRemote(folder: string): string | null {
  const args = ['-C', folder, 'config', '--get', 'remote.origin.url']
  try { return normalizeRemote(execFileSync('git', args, { encoding: 'utf8', env: gitInvocationEnv(undefined, args), timeout: READ_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })) } catch { return null }
}

/** GitHub does not tell upper case from lower case; other servers may. */
const comparable = (remote: string): string => remote.startsWith('github.com/') ? remote.toLowerCase() : remote
export const sameRemote = (a: string | null, b: string | null): boolean => a !== null && b !== null && comparable(a) === comparable(b)
const otherRemote = (a: string | null, b: string | null): boolean => a !== null && b !== null && comparable(a) !== comparable(b)

/** Each one is used once, and what was already known stays. Those that nothing matches are left out. */
export function matchRepositories(shared: readonly SharedRepository[], local: readonly LocalRepository[], known: readonly RepositoryPair[]): RepositoryPair[] {
  const pairs = known.filter(pair => shared.some(repository => repository.id === pair.sharedId) && local.some(repository => repository.id === pair.localId))
  const match = (fits: (there: SharedRepository, here: LocalRepository) => boolean): void => {
    for (const there of shared) {
      if (pairs.some(pair => pair.sharedId === there.id)) continue
      const here = local.find(candidate => !pairs.some(pair => pair.localId === candidate.id) && fits(there, candidate))
      if (here) pairs.push({ sharedId: there.id, localId: here.id })
    }
  }
  // Two folders of the same repository (one per workspace): the one with the same name first.
  match((there, here) => sameRemote(there.remote, here.remote) && there.name === here.name)
  match((there, here) => sameRemote(there.remote, here.remote))
  match((there, here) => there.primary && here.primary && !otherRemote(there.remote, here.remote))
  match((there, here) => there.name === here.name && !otherRemote(there.remote, here.remote))
  return shared.flatMap(there => pairs.filter(pair => pair.sharedId === there.id))
}
