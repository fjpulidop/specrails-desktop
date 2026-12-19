import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import http from 'http'
import net from 'net'
import fs from 'fs'
import path from 'path'
import os from 'os'
import {
  parseArgs,
  getVersion,
  detectWebManager,
  _internal,
} from './specrails-desktop'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function captureStdout(fn: () => void): string {
  const chunks: string[] = []
  const orig = process.stdout.write
  process.stdout.write = ((chunk: string) => { chunks.push(chunk); return true }) as typeof process.stdout.write
  try { fn() } finally { process.stdout.write = orig }
  return chunks.join('')
}

function captureStderr(fn: () => void): string {
  const chunks: string[] = []
  const orig = process.stderr.write
  process.stderr.write = ((chunk: string) => { chunks.push(chunk); return true }) as typeof process.stderr.write
  try { fn() } finally { process.stderr.write = orig }
  return chunks.join('')
}

async function captureStdoutAsync(fn: () => Promise<void>): Promise<string> {
  const chunks: string[] = []
  const orig = process.stdout.write
  process.stdout.write = ((chunk: string) => { chunks.push(chunk); return true }) as typeof process.stdout.write
  try { await fn() } finally { process.stdout.write = orig }
  return chunks.join('')
}

async function captureStderrAsync(fn: () => Promise<void>): Promise<string> {
  const chunks: string[] = []
  const orig = process.stderr.write
  process.stderr.write = ((chunk: string) => { chunks.push(chunk); return true }) as typeof process.stderr.write
  try { await fn() } finally { process.stderr.write = orig }
  return chunks.join('')
}

interface MockRoute { method?: string; path: string; status: number; body: string | object }

function createMockServer(routes: MockRoute[]): Promise<{ server: http.Server; port: number }> {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const route = routes.find((r) => req.url === r.path && (r.method === undefined || r.method === req.method))
      if (route) {
        const body = typeof route.body === 'string' ? route.body : JSON.stringify(route.body)
        res.writeHead(route.status, { 'Content-Type': 'application/json' })
        res.end(body)
      } else { res.writeHead(404); res.end('Not Found') }
    })
    server.listen(0, '127.0.0.1', () => { resolve({ server, port: (server.address() as net.AddressInfo).port }) })
  })
}

function closeServer(server: http.Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()))
}

// ---------------------------------------------------------------------------
// parseArgs
// ---------------------------------------------------------------------------

describe('parseArgs', () => {
  it('returns help mode with no args', () => { expect(parseArgs([])).toEqual({ mode: 'help' }) })
  it('returns help mode with --help flag', () => { expect(parseArgs(['--help'])).toEqual({ mode: 'help' }); expect(parseArgs(['-h'])).toEqual({ mode: 'help' }) })
  it('returns version mode with --version flag', () => { expect(parseArgs(['--version'])).toEqual({ mode: 'version' }); expect(parseArgs(['-v'])).toEqual({ mode: 'version' }) })
  it('returns status mode', () => { expect(parseArgs(['--status'])).toEqual({ mode: 'status', port: 4200 }) })
  it('parses --port flag', () => { expect(parseArgs(['--port', '5000', '--status'])).toEqual({ mode: 'status', port: 5000 }) })
  it('ignores invalid --port value and uses default', () => { expect(parseArgs(['--port', 'bad', '--status'])).toEqual({ mode: 'status', port: 4200 }) })
  it('routes "desktop" subcommand', () => {
    expect(parseArgs(['desktop', 'start'])).toEqual({ mode: 'desktop', subArgs: ['start'], port: 4200 })
    expect(parseArgs(['desktop', 'stop'])).toEqual({ mode: 'desktop', subArgs: ['stop'], port: 4200 })
    expect(parseArgs(['desktop', 'list'])).toEqual({ mode: 'desktop', subArgs: ['list'], port: 4200 })
  })
  it('routes shorthand server-management subcommands', () => {
    for (const cmd of ['start', 'stop', 'add', 'remove', 'list']) {
      expect(parseArgs([cmd])).toEqual({ mode: 'desktop', subArgs: [cmd], port: 4200 })
    }
  })
  it('passes extra args through', () => { expect(parseArgs(['add', '/some/path'])).toEqual({ mode: 'desktop', subArgs: ['add', '/some/path'], port: 4200 }) })
  it('names anything else as an unknown command: work starts in the app, not in the CLI', () => {
    expect(parseArgs(['implement', '#42'])).toEqual({ mode: 'unknown', token: 'implement' })
    expect(parseArgs(['/specrails:implement', '#42'])).toEqual({ mode: 'unknown', token: '/specrails:implement' })
    expect(parseArgs(['--port', '9999', 'do something'])).toEqual({ mode: 'unknown', token: 'do something' })
  })
})

describe('getVersion', () => {
  it('returns a semver-like version string', () => { expect(getVersion()).toMatch(/^\d+\.\d+\.\d+/) })
})

// ---------------------------------------------------------------------------
// ANSI helpers
// ---------------------------------------------------------------------------

describe('ANSI helpers', () => {
  it('ansi returns raw text when not TTY', () => { expect(_internal.ansi('31', 'hello')).toBe('hello') })
  it('dim/red/bold/dimCyan return text', () => {
    expect(_internal.dim('t')).toBe('t'); expect(_internal.red('t')).toBe('t')
    expect(_internal.bold('t')).toBe('t'); expect(_internal.dimCyan('t')).toBe('t')
  })
  it('cliPrefix returns [specrails-desktop]', () => { expect(_internal.cliPrefix()).toContain('[specrails-desktop]') })
})

describe('cliLog', () => { it('writes to stdout with prefix', () => { const o = captureStdout(() => _internal.cliLog('msg')); expect(o).toContain('[specrails-desktop]'); expect(o).toContain('msg') }) })
describe('cliError', () => { it('writes to stderr with error prefix', () => { const o = captureStderr(() => _internal.cliError('bad')); expect(o).toContain('error: bad') }) })
describe('cliWarn', () => { it('writes to stderr with warning prefix', () => { const o = captureStderr(() => _internal.cliWarn('warn')); expect(o).toContain('warning: warn') }) })

describe('printVersion', () => { it('writes version to stdout', () => { const o = captureStdout(() => _internal.printVersion()); expect(o).toMatch(/specrails-desktop v\d+\.\d+\.\d+/) }) })

describe('printHelp', () => {
  it('writes help text', () => {
    const o = captureStdout(() => _internal.printHelp())
    expect(o).toContain('Usage:'); expect(o).toContain('--status'); expect(o).toContain('mcp connect')
    expect(o).not.toContain('implement'); expect(o).not.toContain('--jobs')
  })
})

// ---------------------------------------------------------------------------
// httpGet / httpPost
// ---------------------------------------------------------------------------

describe('httpGet', () => {
  let server: http.Server; let port: number
  afterEach(async () => { if (server) await closeServer(server) })
  it('returns status and body', async () => {
    ;({ server, port } = await createMockServer([{ path: '/test', status: 200, body: { ok: true } }]))
    const res = await _internal.httpGet(`http://127.0.0.1:${port}/test`)
    expect(res.status).toBe(200); expect(JSON.parse(res.body)).toEqual({ ok: true })
  })
  it('rejects on connection error', async () => { await expect(_internal.httpGet('http://127.0.0.1:19999/nope')).rejects.toThrow() })
  it('rejects when the response stalls past the request timeout', async () => {
    server = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.write('{"partial":')
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
    port = (server.address() as net.AddressInfo).port
    await expect(_internal.httpGet(`http://127.0.0.1:${port}/stall`, 25)).rejects.toThrow(/timed out/)
  })
})

describe('httpPost', () => {
  let server: http.Server; let port: number
  afterEach(async () => { if (server) await closeServer(server) })
  it('sends JSON body and returns response', async () => {
    ;({ server, port } = await createMockServer([{ method: 'POST', path: '/submit', status: 201, body: { created: true } }]))
    const res = await _internal.httpPost(`http://127.0.0.1:${port}/submit`, { data: 'hello' })
    expect(res.status).toBe(201); expect(JSON.parse(res.body)).toEqual({ created: true })
  })
  it('rejects when the response stalls past the request timeout', async () => {
    server = http.createServer((req, res) => {
      req.resume()
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.write('{"partial":')
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
    port = (server.address() as net.AddressInfo).port
    await expect(_internal.httpPost(`http://127.0.0.1:${port}/stall`, { ok: true }, 25)).rejects.toThrow(/timed out/)
  })
})

// ---------------------------------------------------------------------------
// detectWebManager
// ---------------------------------------------------------------------------

describe('detectWebManager', () => {
  let server: http.Server; let port: number
  afterEach(async () => { if (server) await closeServer(server) })
  it('detects running manager', async () => {
    ;({ server, port } = await createMockServer([{ path: '/api/health', status: 200, body: { status: 'ok' } }]))
    const result = await detectWebManager(port)
    expect(result.running).toBe(true); expect(result.baseUrl).toBe(`http://127.0.0.1:${port}`)
  })
  it('detects not running when no server', async () => { expect((await detectWebManager(19998)).running).toBe(false) })
  it('detects not running on non-200', async () => {
    ;({ server, port } = await createMockServer([{ path: '/api/health', status: 500, body: 'error' }]))
    expect((await detectWebManager(port)).running).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// isPortInUse / readPid / isProcessRunning / desktopServerPath
// ---------------------------------------------------------------------------

describe('isPortInUse', () => {
  it('returns false for a free port', async () => { expect(await _internal.isPortInUse(0)).toBe(false) })
  it('returns true for busy port', async () => {
    const srv = net.createServer()
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
    const p = (srv.address() as net.AddressInfo).port
    expect(await _internal.isPortInUse(p)).toBe(true)
    await new Promise<void>((r) => srv.close(() => r()))
  })
})

describe('readPid', () => { it('returns null or number', () => { const r = _internal.readPid(); expect(r === null || typeof r === 'number').toBe(true) }) })

describe('isProcessRunning', () => {
  it('returns true for current process', () => { expect(_internal.isProcessRunning(process.pid)).toBe(true) })
  it('returns false for non-existent PID', () => { expect(_internal.isProcessRunning(999999)).toBe(false) })
})

describe('desktopServerPath', () => { it('returns a path string', () => { const r = _internal.desktopServerPath(); expect(typeof r).toBe('string'); expect(r).toContain('server') }) })

// ---------------------------------------------------------------------------
// handleStatus
// ---------------------------------------------------------------------------

describe('handleStatus', () => {
  let server: http.Server; let port: number
  afterEach(async () => { if (server) await closeServer(server) })

  it('prints "not running" when no server', async () => {
    const o = await captureStdoutAsync(async () => { expect(await _internal.handleStatus(19997)).toBe(1) })
    expect(o).toContain('not running')
  })

  it('prints running status for Super mode', async () => {
    ;({ server, port } = await createMockServer([{ path: '/api/health', status: 200, body: { status: 'ok', version: '1.0.0', mode: 'super', projects: 3, apiVersion: 1 } }]))
    const o = await captureStdoutAsync(async () => { expect(await _internal.handleStatus(port)).toBe(0) })
    expect(o).toContain('running'); expect(o).toContain('v1.0.0'); expect(o).toContain('super')
    expect(o).toContain('api:         v1')
  })

  it('returns 1 when health returns non-200', async () => {
    ;({ server, port } = await createMockServer([{ path: '/api/health', status: 500, body: 'error' }]))
    const o = await captureStdoutAsync(async () => { expect(await _internal.handleStatus(port)).toBe(1) })
    expect(o).toContain('not running')
  })
})

// ---------------------------------------------------------------------------
// handleJobs
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// handleDesktop
// ---------------------------------------------------------------------------

describe('handleDesktop', () => {
  it('prints help with no args', async () => { const o = await captureStdoutAsync(async () => { expect(await _internal.handleDesktop([], 4200)).toBe(0) }); expect(o).toContain('server management') })
  it('prints help with --help', async () => { const o = await captureStdoutAsync(async () => { expect(await _internal.handleDesktop(['--help'], 4200)).toBe(0) }); expect(o).toContain('server management') })
  it('prints help with -h', async () => { const o = await captureStdoutAsync(async () => { expect(await _internal.handleDesktop(['-h'], 4200)).toBe(0) }); expect(o).toContain('server management') })
  it('prints help with help subcommand', async () => { const o = await captureStdoutAsync(async () => { expect(await _internal.handleDesktop(['help'], 4200)).toBe(0) }); expect(o).toContain('server management') })
  it('errors for unknown subcommand', async () => { const se = await captureStderrAsync(async () => { await captureStdoutAsync(async () => { expect(await _internal.handleDesktop(['banana'], 4200)).toBe(1) }) }); expect(se).toContain('unknown subcommand') })
  it('errors for add without path', async () => { const se = await captureStderrAsync(async () => { await captureStdoutAsync(async () => { expect(await _internal.handleDesktop(['add'], 4200)).toBe(1) }) }); expect(se).toContain('usage:') })
  it('errors for remove without id', async () => { const se = await captureStderrAsync(async () => { await captureStdoutAsync(async () => { expect(await _internal.handleDesktop(['remove'], 4200)).toBe(1) }) }); expect(se).toContain('usage:') })
})

// ---------------------------------------------------------------------------
// desktopStatus / desktopAdd / desktopRemove / desktopList / desktopStop
// ---------------------------------------------------------------------------

describe('desktopStatus', () => {
  let server: http.Server; let port: number
  afterEach(async () => { if (server) await closeServer(server) })
  it('not running', async () => { const o = await captureStdoutAsync(async () => { expect(await _internal.desktopStatus(19995)).toBe(1) }); expect(o).toContain('not running') })
  it('prints server state', async () => {
    ;({ server, port } = await createMockServer([{ path: '/api/health', status: 200, body: { status: 'ok' } }, { path: '/api/state', status: 200, body: { projectCount: 2, projects: [{ name: 'a' }, { name: 'b' }] } }]))
    const o = await captureStdoutAsync(async () => { expect(await _internal.desktopStatus(port)).toBe(0) })
    expect(o).toContain('running'); expect(o).toContain('projects: 2'); expect(o).toContain('a'); expect(o).toContain('b')
  })
})

describe('desktopAdd', () => {
  let server: http.Server; let port: number
  afterEach(async () => { if (server) await closeServer(server) })
  it('not running', async () => { const se = await captureStderrAsync(async () => { await captureStdoutAsync(async () => { expect(await _internal.desktopAdd('/p', 19994)).toBe(1) }) }); expect(se).toContain('not running') })
  it('adds project', async () => {
    ;({ server, port } = await createMockServer([{ path: '/api/health', status: 200, body: { status: 'ok' } }, { method: 'POST', path: '/api/projects', status: 201, body: { project: { name: 'tp', id: '1' } } }]))
    let so = ''; await captureStderrAsync(async () => { so = await captureStdoutAsync(async () => { expect(await _internal.desktopAdd('/p', port)).toBe(0) }) })
    expect(so).toContain('added project: tp')
  })
  it('handles 409', async () => {
    ;({ server, port } = await createMockServer([{ path: '/api/health', status: 200, body: { status: 'ok' } }, { method: 'POST', path: '/api/projects', status: 409, body: {} }]))
    let so = ''; await captureStderrAsync(async () => { so = await captureStdoutAsync(async () => { expect(await _internal.desktopAdd('/p', port)).toBe(0) }) })
    expect(so).toContain('already registered')
  })
  it('handles error', async () => {
    ;({ server, port } = await createMockServer([{ path: '/api/health', status: 200, body: { status: 'ok' } }, { method: 'POST', path: '/api/projects', status: 400, body: { error: 'bad path' } }]))
    const se = await captureStderrAsync(async () => { await captureStdoutAsync(async () => { expect(await _internal.desktopAdd('/p', port)).toBe(1) }) })
    expect(se).toContain('bad path')
  })
})

describe('desktopRemove', () => {
  let server: http.Server
  afterEach(async () => { if (server) await closeServer(server) })
  it('not running', async () => { const se = await captureStderrAsync(async () => { await captureStdoutAsync(async () => { expect(await _internal.desktopRemove('id', 19993)).toBe(1) }) }); expect(se).toContain('not running') })
  it('removes project', async () => {
    server = http.createServer((req, res) => {
      if (req.url === '/api/health') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ status: 'ok' })) }
      else if (req.url === '/api/projects/id' && req.method === 'DELETE') { res.writeHead(200); res.end('{}') }
      else { res.writeHead(404); res.end() }
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    const p = (server.address() as net.AddressInfo).port
    let so = ''; await captureStderrAsync(async () => { so = await captureStdoutAsync(async () => { expect(await _internal.desktopRemove('id', p)).toBe(0) }) })
    expect(so).toContain('project removed')
  })
  it('handles error', async () => {
    server = http.createServer((req, res) => {
      if (req.url === '/api/health') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ status: 'ok' })) }
      else if (req.url === '/api/projects/id' && req.method === 'DELETE') { res.writeHead(404); res.end('{}') }
      else { res.writeHead(404); res.end() }
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    const p = (server.address() as net.AddressInfo).port
    const se = await captureStderrAsync(async () => { await captureStdoutAsync(async () => { expect(await _internal.desktopRemove('id', p)).toBe(1) }) })
    expect(se).toContain('failed to remove')
  })
})

describe('desktopList', () => {
  let server: http.Server; let port: number
  afterEach(async () => { if (server) await closeServer(server) })
  it('not running', async () => { const se = await captureStderrAsync(async () => { await captureStdoutAsync(async () => { expect(await _internal.desktopList(19992)).toBe(1) }) }); expect(se).toContain('not running') })
  it('no projects', async () => {
    ;({ server, port } = await createMockServer([{ path: '/api/health', status: 200, body: { status: 'ok' } }, { path: '/api/projects', status: 200, body: { projects: [] } }]))
    let so = ''; await captureStderrAsync(async () => { so = await captureStdoutAsync(async () => { expect(await _internal.desktopList(port)).toBe(0) }) })
    expect(so).toContain('no projects')
  })
  it('prints table', async () => {
    ;({ server, port } = await createMockServer([{ path: '/api/health', status: 200, body: { status: 'ok' } }, { path: '/api/projects', status: 200, body: { projects: [{ id: 'u1', name: 'p1', path: '/a' }, { id: 'u2', name: 'p2', path: '/b' }] } }]))
    const o = await captureStdoutAsync(async () => { expect(await _internal.desktopList(port)).toBe(0) })
    expect(o).toContain('p1'); expect(o).toContain('p2'); expect(o).toContain('ID')
  })
})

describe('desktopStop', () => {
  it('reports not running', async () => {
    // Temporarily hide the real PID file so the test always sees "not running"
    const pidFile = _internal.DESKTOP_PID_FILE
    const bakFile = pidFile + '.test-bak'
    const hadPidFile = fs.existsSync(pidFile)
    if (hadPidFile) fs.renameSync(pidFile, bakFile)
    try {
      let so = ''; await captureStderrAsync(async () => { so = await captureStdoutAsync(async () => { expect(await _internal.desktopStop()).toBe(0) }) })
      expect(so).toContain('not running')
    } finally {
      if (hadPidFile) fs.renameSync(bakFile, pidFile)
    }
  })
})

// ---------------------------------------------------------------------------
// resolveProjectFromCwd
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// runViaWebManager
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// runDirect (with mock claude binary)
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// desktopStart
// ---------------------------------------------------------------------------

describe('desktopStart', () => {
  // desktopStart short-circuits with "server already running" when
  // ~/.specrails/manager.pid points at a live PID. Tests must not
  // depend on the developer's machine state — back up + clear the
  // pid file for the duration of each test, restore afterwards.
  let _pidBackup: string | null = null

  beforeEach(() => {
    try {
      _pidBackup = fs.readFileSync(_internal.DESKTOP_PID_FILE, 'utf-8')
    } catch {
      _pidBackup = null
    }
    try {
      fs.rmSync(_internal.DESKTOP_PID_FILE, { force: true })
    } catch {
      /* not present — fine */
    }
  })

  afterEach(() => {
    if (_pidBackup !== null) {
      try {
        fs.mkdirSync(path.dirname(_internal.DESKTOP_PID_FILE), { recursive: true })
        fs.writeFileSync(_internal.DESKTOP_PID_FILE, _pidBackup, 'utf-8')
      } catch {
        /* best-effort restore */
      }
    }
  })

  it('port busy error', async () => {
    const srv = net.createServer()
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
    const p = (srv.address() as net.AddressInfo).port
    const se = await captureStderrAsync(async () => { await captureStdoutAsync(async () => { expect(await _internal.desktopStart(p)).toBe(1) }) })
    expect(se).toContain('already in use')
    await new Promise<void>((r) => srv.close(() => r()))
  })
})

// ---------------------------------------------------------------------------
// EXIT_PATTERN / Constants
// ---------------------------------------------------------------------------

describe('constants', () => {
  it('DEFAULT_PORT is 4200', () => { expect(_internal.DEFAULT_PORT).toBe(4200) })
  it('DETECTION_TIMEOUT_MS is 500', () => { expect(_internal.DETECTION_TIMEOUT_MS).toBe(500) })
  it('DESKTOP_PID_FILE and DESKTOP_LOG_FILE paths', () => { expect(_internal.DESKTOP_PID_FILE).toContain('.specrails'); expect(_internal.DESKTOP_LOG_FILE).toContain('.specrails') })
})

// ---------------------------------------------------------------------------
// Additional targeted coverage tests
// ---------------------------------------------------------------------------

describe('desktopStop edge cases', () => {
  it('stops a running process (using current PID file simulation)', async () => {
    // Create a temp pid file pointing to a background process
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pid-test-'))
    const tmpPidFile = path.join(tmpDir, 'manager.pid')

    // Spawn a background sleep process we can kill
    const { spawn } = require('child_process')
    const sleepProc = spawn('sleep', ['60'], { detached: true, stdio: 'ignore' })
    sleepProc.unref()
    const pid = sleepProc.pid!

    fs.writeFileSync(tmpPidFile, String(pid))

    // We can't easily redirect readPid to use tmpPidFile without mocking,
    // so test isProcessRunning + kill directly
    expect(_internal.isProcessRunning(pid)).toBe(true)
    try { process.kill(pid, 'SIGTERM') } catch {}

    // Cleanup
    try { fs.unlinkSync(tmpPidFile) } catch {}
    try { fs.rmdirSync(tmpDir) } catch {}
  })
})

describe('handleStatus edge case', () => {
  it('prints status without version', async () => {
    const { server: srv, port: p } = await createMockServer([
      { path: '/api/health', status: 200, body: { status: 'ok', mode: 'super' } },
    ])
    const o = await captureStdoutAsync(async () => { expect(await _internal.handleStatus(p)).toBe(0) })
    expect(o).toContain('running')
    expect(o).not.toContain('undefined')
    await closeServer(srv)
  })
})

// ---------------------------------------------------------------------------
// main function tests (with process.exit mock)
// ---------------------------------------------------------------------------

class ExitError extends Error {
  code: number
  constructor(code: number) { super('process.exit'); this.code = code }
}

describe('main', () => {
  let origExit: typeof process.exit
  let origArgv: string[]
  let exitCode: number

  beforeEach(() => {
    origExit = process.exit
    origArgv = process.argv
    exitCode = -1
    process.exit = ((code: number) => { exitCode = code ?? 0; throw new ExitError(code ?? 0) }) as any
  })

  afterEach(() => {
    process.exit = origExit
    process.argv = origArgv
  })

  async function runMain(): Promise<void> {
    try { await _internal.main() } catch (e) { if (!(e instanceof ExitError)) throw e }
  }

  it('handles --version flag', async () => {
    process.argv = ['node', 'specrails-desktop', '--version']
    const so = await captureStdoutAsync(async () => { await runMain() })
    expect(so).toMatch(/specrails-desktop v\d+/)
    expect(exitCode).toBe(0)
  })

  it('handles --help flag', async () => {
    process.argv = ['node', 'specrails-desktop', '--help']
    const so = await captureStdoutAsync(async () => { await runMain() })
    expect(so).toContain('Usage:')
    expect(exitCode).toBe(0)
  })

  it('handles no args (help)', async () => {
    process.argv = ['node', 'specrails-desktop']
    const so = await captureStdoutAsync(async () => { await runMain() })
    expect(so).toContain('Usage:')
    expect(exitCode).toBe(0)
  })

  it('handles --status with no server', async () => {
    process.argv = ['node', 'specrails-desktop', '--status', '--port', '19989']
    const so = await captureStdoutAsync(async () => { await runMain() })
    expect(so).toContain('not running')
    expect(exitCode).toBe(1)
  })

  it('refuses an unknown command and points at the help', async () => {
    process.argv = ['node', 'specrails-desktop', 'implement', '#42']
    const se = await captureStderrAsync(async () => { await captureStdoutAsync(async () => { await runMain() }) })
    expect(se).toContain('unknown command "implement"')
    expect(se).toContain('--help')
    expect(exitCode).toBe(1)
  })

  it('handles desktop help subcommand', async () => {
    process.argv = ['node', 'specrails-desktop', 'desktop', 'help']
    const so = await captureStdoutAsync(async () => { await runMain() })
    expect(so).toContain('server management')
    expect(exitCode).toBe(0)
  })
})

// ---------------------------------------------------------------------------
// WS error handler
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// handleDesktop dispatching start/stop/status/list to real functions
// ---------------------------------------------------------------------------

describe('handleDesktop dispatch', () => {
  let server: http.Server; let port: number
  afterEach(async () => { if (server) await closeServer(server) })

  it('dispatches stop subcommand', async () => {
    const pidFile = _internal.DESKTOP_PID_FILE
    const bakFile = pidFile + '.dispatch-test-bak'
    const hadPidFile = fs.existsSync(pidFile)
    if (hadPidFile) fs.renameSync(pidFile, bakFile)
    try {
      let so = ''; await captureStderrAsync(async () => { so = await captureStdoutAsync(async () => {
        const code = await _internal.handleDesktop(['stop'], 4200)
        expect(code).toBe(0)
      }) })
      expect(so).toContain('not running')
    } finally {
      if (hadPidFile) fs.renameSync(bakFile, pidFile)
    }
  })

  it('dispatches status subcommand', async () => {
    const o = await captureStdoutAsync(async () => {
      const code = await _internal.handleDesktop(['status'], 19984)
      expect(code).toBe(1)
    })
    expect(o).toContain('not running')
  })

  it('dispatches list subcommand when server not running', async () => {
    const se = await captureStderrAsync(async () => { await captureStdoutAsync(async () => {
      expect(await _internal.handleDesktop(['list'], 19983)).toBe(1)
    }) })
    expect(se).toContain('not running')
  })

  it('dispatches add subcommand when server not running', async () => {
    const se = await captureStderrAsync(async () => { await captureStdoutAsync(async () => {
      expect(await _internal.handleDesktop(['add', '/tmp/test'], 19982)).toBe(1)
    }) })
    expect(se).toContain('not running')
  })

  it('dispatches remove subcommand when server not running', async () => {
    const se = await captureStderrAsync(async () => { await captureStdoutAsync(async () => {
      expect(await _internal.handleDesktop(['remove', 'some-id'], 19981)).toBe(1)
    }) })
    expect(se).toContain('not running')
  })
})
