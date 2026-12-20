// The ISOLATED Specrails instance an eval run drives: its own data home and
// port, headless, the scripted engine first on PATH and the sibling built Core.
// It signals only a listener started with this home (lib/server.mjs).
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { startServer, stopServer, ownedListener, listenerPid } from './server.mjs'
import { createApi } from './api.mjs'

export const EVAL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const DESKTOP_DIR = path.resolve(EVAL_DIR, '..', '..')
export const ENGINE_DIR = path.join(EVAL_DIR, 'engine')

/** Core under test: explicit option, else the sibling checkout the dev server would use (pure). */
export function coreSelection({ coreDir } = {}, exists = fs.existsSync) {
  // The sibling of the desktop checkout, also from one of its worktrees (`specrails-desktop/.worktrees/<name>`).
  const candidates = [coreDir, process.env.SPECRAILS_CORE_SOURCE_DIR, path.resolve(DESKTOP_DIR, '..', '..', 'specrails-core'), path.resolve(DESKTOP_DIR, '..', 'specrails-core'), path.resolve(DESKTOP_DIR, '..', '..', '..', 'specrails-core')].filter(Boolean)
  const dir = candidates.find(d => exists(path.join(d, 'dist', 'agent-runtime', 'index.js')))
  return dir ? { dir, runtime: path.join(dir, 'dist', 'agent-runtime', 'index.js'), bin: path.join(dir, 'bin', 'specrails-core.mjs') } : null
}

/** Environment overrides of the isolated server (pure). */
export function instanceEnv({ core, engineLog, engineMode } = {}) {
  return {
    SPECRAILS_HEADLESS: '1',
    // Agents get the login shell's PATH first (server/path-resolver.ts, Core's
    // pipeline-state.ts): that finds the person's real `claude`/`codex` before the
    // scripted engine and spends their subscription. Keep the harness PATH.
    SPECRAILS_PROJECT_LOGIN_PATH: '0',
    ...(core ? { SPECRAILS_CORE_RUNTIME_PATH: core.runtime, SPECRAILS_CORE_BIN: core.bin } : {}),
    ...(engineLog ? { EVAL_ENGINE_LOG: engineLog } : {}),
    ...(engineMode ? { EVAL_ENGINE_MODE: engineMode } : {}),
  }
}

/**
 * Boot the instance. Returns `{ api, port, home, pid, readyMs, stop() }`.
 * `fresh` wipes the isolated home first (only a harness-owned directory).
 */
export async function bootInstance({ home, port, clientPort, workDir, coreDir, engineMode, fresh = false, extraEnv = {}, log = () => {} }) {
  if (fresh && fs.existsSync(home)) {
    if (listenerPid(port)) throw new Error(`Port ${port} is busy; stop that instance before a fresh boot`)
    if (!fs.existsSync(path.join(home, '.eval-mcp-home'))) throw new Error(`Refusing to wipe ${home}: it was not created by the eval harness`)
    fs.rmSync(home, { recursive: true, force: true })
  }
  fs.mkdirSync(home, { recursive: true })
  fs.writeFileSync(path.join(home, '.eval-mcp-home'), 'Created by eval/mcp. Safe to delete.\n')
  const logs = path.join(workDir, 'logs')
  fs.mkdirSync(logs, { recursive: true })
  const core = coreSelection({ coreDir })
  if (!core) log('warning: no built specrails-core found; agent sessions will fail to start (pass --core-dir)')
  const engineLog = path.join(logs, 'engine.jsonl')
  const opts = {
    desktopDir: DESKTOP_DIR, home, port, clientPort,
    logFile: path.join(logs, 'server.log'),
    pathPrepend: ENGINE_DIR,
    extraEnv: { ...instanceEnv({ core, engineLog, engineMode }), ...extraEnv },
  }
  const existing = ownedListener(port, home)
  let pid = existing
  let readyMs = 0
  if (!existing) ({ pid, readyMs } = await startServer(opts))
  else log(`reusing the instance already serving ${home} on ${port}`)
  const api = createApi(port)
  log(`instance up on ${port} (pid ${pid}, ${readyMs} ms)`)
  return {
    api, port, home, pid, readyMs, engineLog, core, reused: Boolean(existing),
    mcpToken: () => fs.readFileSync(path.join(home, '.specrails', 'mcp.token'), 'utf8').trim(),
    stop: () => stopServer({ port, home, graceful: true }),
  }
}
