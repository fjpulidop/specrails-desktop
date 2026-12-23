/** Where a repository lives, from any of the ways of writing its address. */
const DEFAULT_PORT: Record<string, string> = { https: '443', http: '80', ssh: '22', git: '9418' }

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
