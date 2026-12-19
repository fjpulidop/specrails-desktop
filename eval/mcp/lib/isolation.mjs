// Isolation rules for the MCP eval harness (pure, except realProviderTraces, which reads file names and mtimes). The harness boots its own
// Specrails server and agent clients; none of them may reach the person's app,
// data home or client configuration.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/** The person's own apps: packaged (4200/4201) and dev (4300/4301). */
export const PERSON_PORTS = Object.freeze([4200, 4201, 4300, 4301])
export const DEFAULT_PORT = 4400
export const DEFAULT_CLIENT_PORT = 4401

export class IsolationError extends Error {
  constructor(message) { super(message); this.name = 'IsolationError' }
}

const normalize = p => path.resolve(p).replace(/[\\/]+$/, '')

function parsePort(value, flag) {
  const n = Number(value)
  if (!Number.isInteger(n) || n <= 0 || n > 65535) throw new IsolationError(`${flag} must be a TCP port (got ${value})`)
  return n
}

/**
 * Validated `{ home, port, clientPort }`; refuses the person's data home (the home directory, ~/.specrails and
 * anything inside it, ~/.specrails-dev) and the ports of their own apps.
 */
export function assertEvalTarget(target, env = { userHome: os.homedir() }) {
  const userHome = normalize(env.userHome)
  if (!target?.home || !String(target.home).trim()) throw new IsolationError('--home is required (an isolated registry home such as ~/.specrails-dev-mcpeval)')
  const home = normalize(String(target.home).replace(/^~(?=$|[\\/])/, userHome))
  const forbidden = [userHome, path.join(userHome, '.specrails'), path.join(userHome, '.specrails-dev')]
  if (forbidden.includes(home)) throw new IsolationError(`Refusing registry home ${home}: it is the person's own Specrails data. Pass a dedicated --home.`)
  if (home === path.parse(home).root) throw new IsolationError('Refusing the filesystem root as registry home')
  if (home.startsWith(path.join(userHome, '.specrails') + path.sep)) throw new IsolationError(`Refusing registry home ${home}: it is inside ~/.specrails.`)
  const port = parsePort(target.port, '--port')
  const clientPort = target.clientPort === undefined || target.clientPort === null || target.clientPort === '' ? undefined : parsePort(target.clientPort, '--client-port')
  for (const [flag, value] of [['--port', port], ['--client-port', clientPort]]) {
    if (value !== undefined && PERSON_PORTS.includes(value)) throw new IsolationError(`Refusing ${flag} ${value}: it belongs to the person's own Specrails app.`)
  }
  if (clientPort !== undefined && clientPort === port) throw new IsolationError('--client-port must differ from --port')
  return { home, port, clientPort }
}

/**
 * A git remote the harness may push to while seeding repositories: only a local bare repository under the work
 * directory. Anything else (a hosted remote, ssh, https) is refused, so seeding never publishes.
 */
export function assertLocalRemote(remote, workDir) {
  const resolved = normalize(remote)
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(remote) || /^[^/\\]+@[^:]+:/.test(remote)) throw new IsolationError(`Refusing remote ${remote}: only local bare repositories are allowed`)
  if (!resolved.startsWith(normalize(workDir) + path.sep)) throw new IsolationError(`Refusing remote ${remote}: it is outside the work directory`)
  return resolved
}

/**
 * A client home (HOME / CODEX_HOME) must be a fresh directory of the harness:
 * never the person's home, ~/.claude or ~/.codex, and inside `root`.
 */
export function assertClientHome(dir, root, env = { userHome: os.homedir() }) {
  const resolved = path.resolve(dir)
  const home = path.resolve(env.userHome)
  for (const forbidden of [home, path.join(home, '.claude'), path.join(home, '.codex')]) {
    if (resolved === forbidden || resolved.startsWith(forbidden + path.sep) && !resolved.startsWith(path.resolve(root) + path.sep)) {
      throw new IsolationError(`Refusing client home ${resolved}: it is the person's own client configuration.`)
    }
  }
  if (!resolved.startsWith(path.resolve(root) + path.sep)) throw new IsolationError(`Refusing client home ${resolved}: it is outside the eval work directory.`)
  return resolved
}

/** Environment variables of the harness's own process that a client must never inherit. */
const HOST_ONLY = /^(CLAUDECODE|CLAUDE_CODE_.*|CLAUDE_AGENT_SDK_.*|CLAUDE_PID|CLAUDE_EFFORT|CLAUDE_PREVIEW_.*|CODEX_.*|SPECRAILS_.*|ANTHROPIC_BASE_URL|MCP_.*)$/

/** Credentials a person may hand to the temp-home clients (never read from their config files). */
export const CREDENTIAL_KEYS = Object.freeze(['CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'CODEX_API_KEY'])

/**
 * The environment of an agent client: a temp HOME, the PATH, locale and the
 * explicitly passed credentials only (pure).
 */
export function clientEnv(base, { home, pass = [] }) {
  const env = {}
  for (const key of ['PATH', 'USER', 'LOGNAME', 'SHELL', 'TMPDIR', 'LANG', 'LC_ALL', 'TERM']) if (base[key] !== undefined) env[key] = base[key]
  for (const key of pass) {
    if (base[key] === undefined) continue
    if (HOST_ONLY.test(key) && !CREDENTIAL_KEYS.includes(key)) continue
    env[key] = base[key]
  }
  env.HOME = home
  return env
}

/** Claude Code's transcript folder name for a cwd (every non-alphanumeric character becomes `-`). */
export const claudeProjectSlug = cwd => path.resolve(cwd).replace(/[^A-Za-z0-9]/g, '-')

/**
 * Real `claude`/`codex` runs of Specrails work (Core runs, mission and Intent
 * turns) inside the eval's data home or repositories since `sinceMs`: they
 * mean the scripted engine was bypassed and the person's subscription paid.
 * The evaluated client's own transcripts live under `clientsDir` and are not
 * counted. Reads only names, mtimes and the first line of Codex rollouts.
 */
export function realProviderTraces({ sinceMs, roots, clientsDir }, env = { userHome: os.homedir() }, fsx = null) {
  const fsm = fsx ?? fs
  const slugs = roots.map(claudeProjectSlug)
  const skip = clientsDir ? claudeProjectSlug(clientsDir) : null
  const found = []
  const claudeProjects = path.join(env.userHome, '.claude', 'projects')
  for (const name of safeList(fsm, claudeProjects)) {
    if (!slugs.some(slug => name.startsWith(slug)) || (skip && name.startsWith(skip))) continue
    if (newestMtime(fsm, path.join(claudeProjects, name)) >= sinceMs) found.push(`claude: ${name}`)
  }
  const day = new Date(sinceMs)
  const sessions = path.join(env.userHome, '.codex', 'sessions', String(day.getFullYear()), String(day.getMonth() + 1).padStart(2, '0'), String(day.getDate()).padStart(2, '0'))
  for (const name of safeList(fsm, sessions)) {
    const file = path.join(sessions, name)
    try {
      if (fsm.statSync(file).mtimeMs < sinceMs) continue
      const head = fsm.readFileSync(file, 'utf8').slice(0, 4000)
      if (roots.some(root => head.includes(path.resolve(root))) && !(clientsDir && head.includes(path.resolve(clientsDir)))) found.push(`codex: ${name}`)
    } catch { /* a rollout being written */ }
  }
  return found
}

function safeList(fsm, dir) { try { return fsm.readdirSync(dir) } catch { return [] } }
function newestMtime(fsm, dir) {
  let newest = 0
  for (const name of safeList(fsm, dir)) { try { newest = Math.max(newest, fsm.statSync(path.join(dir, name)).mtimeMs) } catch { /* gone */ } }
  return newest
}
