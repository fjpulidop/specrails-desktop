import fs from 'fs'
import os from 'os'
import { picturesForPhone } from '../modules/missions/runtime/written-pictures-text'

// Information-minimisation for everything the gateway hands a phone. Three rules:
//   1. Drop same-machine keys outright (filesystem paths, db handles).
//   2. Replace the user's home directory inside any remaining string with `~`
//      so a `command` like `/specrails:implement #34` keeps its useful shape but
//      an embedded absolute path (or a stray cwd) leaks no local layout.
//   3. Read a path inside a Specrails project tree (its workspace or a ticket
//      worktree) from the project root: an agent's `open "…/ticket-3/propuestas/
//      calido.html"` reaches the phone as `propuestas/calido.html`, useful and
//      without the machine's layout.
//   4. Scrub ANY remaining absolute-path token (POSIX `/…`, Windows `X:\…`) to a
//      placeholder, so a path NOT under $HOME (`/Volumes/Work`, `/tmp/x`, a second
//      drive letter) or one carried by an un-keyed field (job command, error
//      message, ticket text) can't leak the local filesystem layout either. The
//      key allow-list (rule 1) stays as defence-in-depth. An address of the
//      project (`/photos/pan-24.jpg`, `/api/orders`) is written the same way and
//      is no folder of a computer: it is told by where it starts, and arrives whole.
//   5. A picture that a text shows by a whole path keeps an address, its name with a mark (`picturesForPhone`), by
//      which the phone finds it among the files of the message. The folders do not go.
//
// Applied to EVERY proxied REST JSON body and EVERY outbound WS payload.

const SENSITIVE_KEYS = new Set(['path', 'db_path', 'dbPath', 'absolutePath', 'cwd', 'filePath', 'projectPath',
  'token', 'token_hash', 'session_id', 'authorization', 'apiKey', 'api_key', 'password', 'secret', 'privateKey', 'private_key', 'env', 'environment'])

const ABS_PATH_PLACEHOLDER = '[path]'

// Absolute-path tokens to scrub AFTER the $HOME→`~` rewrite. A token is a run of
// non-whitespace characters; we match those that look like an absolute path:
//   - Windows drive path: `C:\Users\x` / `C:/Users/x` (drive letter + sep)
//   - UNC path: `\\server\share`
//   - POSIX absolute path with at least TWO segments: `/Volumes/Work`, `/tmp/x`
//     (i.e. a leading `/`, a segment, ANOTHER `/`, then more). Requiring a second
//     separator deliberately preserves single-segment slash-commands like
//     `/specrails:implement #34` (the gateway forwards these verbatim) and a bare
//     `/`, while still scrubbing every real multi-segment filesystem path. `~`
//     paths are already collapsed by stripHome and never reach here.
// The leading boundary keeps embedded `://` URLs and mid-word slashes intact.
const ABS_PATH_RE =
  /(^|[\s"'`(<=:,]|file:\/\/)([A-Za-z]:[\\/][^\s"'`)>]*|\\\\[^\s"'`)>]+|\/[^\s"'`)>/]+\/[^\s"'`)>]*)/g

/** The top folders of a computer, whichever wrote the text. The rest of this one's are read from it. */
const TOP_FOLDERS = ['Users', 'home', 'root', 'Volumes', 'private', 'tmp', 'var', 'etc', 'opt', 'usr', 'bin', 'sbin', 'srv', 'mnt', 'proc', 'sys', 'dev', 'boot', 'Applications', 'Library', 'System', 'cores', 'nix', 'snap', 'Windows', 'ProgramData', 'Program']
let topFolders: ReadonlySet<string> | null = null
function isTopFolder(name: string): boolean {
  if (!topFolders) {
    let here: string[] = []
    try { here = fs.readdirSync('/') } catch { /* it cannot be read: the known ones are left */ }
    topFolders = new Set([...TOP_FOLDERS, ...here])
  }
  return topFolders.has(name)
}
/** `/Users/ana/app`, and `/c/Users/ana/app` as some shells of Windows write it; not `/photos/pan-24.jpg`. */
function isOfTheComputer(token: string): boolean {
  if (!token.startsWith('/')) return true
  const [first, second] = token.slice(1).split('/')
  return isTopFolder(first) || (/^[A-Za-z]$/.test(first) && isTopFolder(second))
}

// Quotes bound the complete path, including a final filename with spaces.
// Without quotes, spaces are reliable only inside components followed by a
// separator; leave trailing prose intact rather than guessing its endpoint.
const QUOTED_WINDOWS_PATH_RE = /(["'`])((?:[A-Za-z]:[\\/]|\\\\)[^\r\n]*?)\1/g
const WINDOWS_COMPONENT_PATH_RE = /(^|[\s"'`(<=:,])((?:[A-Za-z]:[\\/]|\\\\)(?:[^\\/\r\n"'`()<>|:;,!?]*[\\/])*[^\s\\/"'`()<>|:;,!?]*)/g

// `<anything>/.specrails/projects/<slug>/workspace/` or
// `<anything>/.specrails/projects/<slug>/worktrees/<id>/<ticket>/`, starting at a
// path boundary (POSIX or `~`-rooted after stripHome; Windows separators too).
const PROJECT_TREE_RE =
  /(^|[\s"'`(=:,])(?:~|[A-Za-z]:|\/)?[^\s"'`)]*?[\\/]\.specrails[\\/]projects[\\/][^\s"'`)\\/]+[\\/](?:workspace|worktrees[\\/][^\s"'`)\\/]+[\\/][^\s"'`)\\/]+)(?:[\\/]|(?=[\s"'`)]|$))/g

/** A path inside a project's workspace or ticket worktree, read from that root
 *  (`propuestas/calido.html`); the root itself reads `.`. */
function relativizeProjectPaths(s: string): string {
  return s.replace(PROJECT_TREE_RE, (match, lead: string) => (/[\\/]$/.test(match) ? lead : `${lead}.`))
}

function homeDir(): string {
  try {
    return os.homedir()
  } catch {
    return ''
  }
}

/** The home-directory pattern, built once per home (every outbound string is scrubbed). */
let homePattern: { home: string; platform: string; re: RegExp } | null = null

function homeRegExp(home: string): RegExp {
  if (homePattern?.home === home && homePattern.platform === process.platform) return homePattern.re
  const windowsHome = /^[A-Za-z]:[\\/]|^\\\\/.test(home)
  const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = windowsHome ? home.split(/[\\/]/).map(escape).join('[\\\\/]') : escape(home)
  // A different account whose name merely starts with ours is not our HOME.
  const boundary = '(?=$|[\\\\/\\s"\'`),;:])'
  const re = new RegExp(pattern + boundary, windowsHome || process.platform === 'win32' ? 'gi' : 'g')
  homePattern = { home, platform: process.platform, re }
  return re
}

/** Replace occurrences of the user's home dir with `~` (covers the common leak:
 *  project paths live under ~/...). Cheap and safe — never mangles normal text. */
export function stripHome(s: string): string {
  const home = homeDir()
  if (!home) return s
  // `replace` with a global pattern always starts at index 0, so reuse is safe.
  return s.replace(homeRegExp(home), '~')
}

/** Replace absolute-path tokens (POSIX `/…`, Windows `X:\…`, UNC `\\…`) with a
 *  placeholder. Runs AFTER stripHome so `~`-rooted paths are already collapsed and
 *  are not touched here. URLs (`http://…`), addresses of the project (`/api/orders`)
 *  and bare `/` are preserved. */
export function scrubAbsolutePaths(s: string): string {
  // Keep the matched leading delimiter, replace the path token with the
  // placeholder. URLs (`://`) are excluded by the path-branch char classes.
  return s
    .replace(QUOTED_WINDOWS_PATH_RE, (_match, quote: string) => `${quote}${ABS_PATH_PLACEHOLDER}${quote}`)
    .replace(WINDOWS_COMPONENT_PATH_RE, (_match, lead: string) => `${lead}${ABS_PATH_PLACEHOLDER}`)
    .replace(ABS_PATH_RE, (match, lead: string, token: string) => isOfTheComputer(token) ? `${lead}${ABS_PATH_PLACEHOLDER}` : match)
}

function scrubString(s: string): string {
  return scrubAbsolutePaths(relativizeProjectPaths(stripHome(picturesForPhone(s))))
}

interface RedactOptions {
  /**
   * Keep `path` / `filePath` values that are repository-relative (a changed
   * file in a delivery diff); absolute and `~` paths are still dropped.
   */
  keepRelativePaths?: boolean
}

const RELATIVE_PATH_KEYS = new Set(['path', 'filePath'])

function isRelativePath(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0 && !/^([\\/~]|[A-Za-z]:)/.test(v) && !v.split(/[\\/]/).includes('..')
}

/** Deep-redact a JSON-serialisable value: drop sensitive keys, scrub home dir in
 *  strings. Returns a new structure; never mutates the input. */
export function redact<T>(value: T, options: RedactOptions = {}): T {
  return _redact(value, options) as T
}

function _redact(value: unknown, options: RedactOptions): unknown {
  if (typeof value === 'string') return scrubString(value)
  if (Array.isArray(value)) return value.map((item) => _redact(item, options))
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEYS.has(k) && !(options.keepRelativePaths && RELATIVE_PATH_KEYS.has(k) && isRelativePath(v))) continue
      out[k] = _redact(v, options)
    }
    return out
  }
  return value
}

const JSON_POINTER_RE = /^(\/[A-Za-z0-9_~-]*)+$/
/** The answer of an MCP tool as a phone reads it. `untrusted` holds JSON pointers into it (`/data/items/0/title`), not file paths. */
export function forPhone(envelope: Record<string, unknown>): Record<string, unknown> {
  const out = redact(envelope, { keepRelativePaths: true })
  if (Array.isArray(envelope.untrusted)) out.untrusted = envelope.untrusted.filter((p): p is string => typeof p === 'string' && JSON_POINTER_RE.test(p))
  return out
}
