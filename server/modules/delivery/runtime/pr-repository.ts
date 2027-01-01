/**
 * Whose a pull request is. Its address is read from the record of a Spec, which another computer may have written, and
 * `gh` does what it is told to whatever address it is given, with the account of the person. So nothing is read, merged,
 * closed or written of one that is not of a repository the project has here: this is asked before each of those.
 *
 * The repositories are known by their remotes, compared as `gh` compares them: host, owner and name, whole and without
 * telling upper case from lower case, whatever way each address is written.
 */
import { normalizeRemote } from '../../../util/git-remote'
import type { Exec } from './pr-publisher'

/** `host/owner/name`, in lower case. Ports say how to get there and not whose it is, as for `gh`. */
interface Repository { host: string; path: string }
const isSame = (a: Repository, b: Repository): boolean => a.host === b.host && a.path === b.path
const hostOf = (host: string): string => host.toLowerCase().replace(/^www\./, '')

const PULL_REQUEST = /^https?:\/\/([a-z0-9][a-z0-9.-]*)(?::\d+)?\/([\w.-]+)\/([\w.-]+)\/pull\/\d+\/?$/i
/** Null for anything that is not, whole, the address of a pull request. */
export function repositoryOfPullRequest(prUrl: string): Repository | null {
  const [, host, owner, name] = PULL_REQUEST.exec(prUrl) ?? []
  return host && owner && name ? { host: hostOf(host), path: `${owner}/${name}`.toLowerCase().replace(/\.git$/, '') } : null
}
function repositoryOfRemote(url: string): Repository | null {
  const [, host, path] = /^([^/:]+)(?::\d+)?\/([\w.-]+\/[\w.-]+)$/.exec(normalizeRemote(url) ?? '') ?? []
  return host && path ? { host: hostOf(host), path: path.toLowerCase() } : null
}

/** The host of an address that SSH opens, as it is written: the names in its settings do tell upper case from lower case. Null over https. */
const sshHostOf = (url: string): string | null => /^(?:git\+)?https?:/i.test(url) ? null : /^(?:[a-z+]+:\/\/)?(?:[^@/]*@)?([^:/]+)/i.exec(url)?.[1] ?? null

type Read = (command: string, args: string[], folder: string) => Promise<string>
/** What a command says, and nothing when it fails. */
const readWith = (exec: Exec): Read => async (command, args, folder) => {
  try { const { code, stdout } = await exec.run(command, args, folder); return code === 0 ? stdout : '' } catch { return '' }
}
/** A host may be a name of the person's own in the settings of SSH (one for each account), or GitHub's door for networks that close the usual one. */
async function hostBehind(read: Read, host: string, folder: string): Promise<string> {
  const real = /^[a-z0-9][a-z0-9._-]*$/i.test(host) && /^hostname (\S+)$/m.exec(await read('ssh', ['-G', host], folder))?.[1] || host
  return hostOf(real).replace(/^ssh\.(?=github\.com$)/, '')
}

/**
 * Whether `gh` can open the pull requests of a repository, by where its branches are pushed: GitHub, or the server of a company
 * that has GitHub in its name. One whose address cannot be read is taken as if it could.
 */
export async function isOnGithub(exec: Exec, folder: string, remote: string): Promise<boolean> {
  const read = readWith(exec), url = (await read('git', ['remote', 'get-url', remote], folder)).trim(), sshHost = sshHostOf(url)
  const [host] = normalizeRemote(url)?.split('/') ?? []
  return !url || (!!host && /github|\.ghe\.com$/.test(sshHost ? await hostBehind(read, sshHost, folder) : host))
}

/** How long what GitHub says a repository is called now is kept: the supervisor asks every few seconds. No answer is asked again. */
const CALLED_NOW_MS = 10 * 60 * 1000

export type PullRequestIsOf = (folders: readonly string[], prUrl: string) => Promise<boolean>
/** Whether a pull request is of one of the repositories in those folders. When it cannot be known, it is not. */
export function pullRequestRepositories(exec: Exec, now: () => number = Date.now): PullRequestIsOf {
  const calledNow = new Map<string, { at: number; is: Promise<Repository | null> }>(), read = readWith(exec)

  /** All the remotes: the pull requests of a fork are of the repository it comes from. */
  async function remotesOf(folder: string): Promise<Array<Repository & { sshHost: string | null }>> {
    // Each one comes twice, to fetch and to push, and almost always it is the same.
    const lines = new Set((await read('git', ['remote', '-v'], folder)).split('\n').map(line => line.replace(/ \((?:fetch|push)\).*$/, '')))
    const remotes = [...lines].flatMap(line => {
      const [name = '', url = ''] = line.split('\t'), repository = repositoryOfRemote(url)
      return repository ? [{ name, ...repository, sshHost: sshHostOf(url) }] : []
    })
    // Where the person told `gh` to open them, when it is not one of the remotes.
    const chosen = (await read('git', ['config', '--get-regexp', '^remote\\..*\\.gh-resolved$'], folder)).split('\n').flatMap(line => {
      const [, name, path] = /^remote\.(.+)\.gh-resolved ([\w.-]+\/[\w.-]+)$/.exec(line) ?? [], remote = remotes.find(one => one.name === name)
      return remote && path ? [{ ...remote, path: path.toLowerCase() }] : []
    })
    return [...remotes, ...chosen]
  }
  /** One that was renamed, or given to another owner, answers to its old name, and its pull requests carry the new one. */
  function whatIsCalledNow({ host, path }: Repository, folder: string): Promise<Repository | null> {
    const key = `${host}/${path}`, known = calledNow.get(key)
    if (known && now() - known.at < CALLED_NOW_MS) return known.is
    const is = read('gh', ['repo', 'view', key, '--json', 'url'], folder).then(text => {
      try { const { url } = JSON.parse(text) as { url?: unknown }; return typeof url === 'string' ? repositoryOfRemote(url) : null } catch { calledNow.delete(key); return null }
    })
    calledNow.set(key, { at: now(), is })
    return is
  }

  return async (folders, prUrl) => {
    const wanted = repositoryOfPullRequest(prUrl)
    if (!wanted) return false
    const remotes = (await Promise.all([...new Set(folders)].map(async folder => (await remotesOf(folder)).map(remote => ({ ...remote, folder }))))).flat()
    if (remotes.some(remote => isSame(remote, wanted))) return true
    const behind = await Promise.all(remotes.map(async remote => remote.sshHost && remote.host !== wanted.host ? { ...remote, host: await hostBehind(read, remote.sshHost, remote.folder) } : remote))
    if (behind.some(remote => isSame(remote, wanted))) return true
    for (const remote of behind) {
      if (remote.host !== wanted.host) continue
      const is = await whatIsCalledNow(remote, remote.folder)
      if (is && isSame(is, wanted)) return true
    }
    return false
  }
}
