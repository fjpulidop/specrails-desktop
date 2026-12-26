import { mkdtempSync } from 'fs'
import os from 'os'
import path from 'path'
import type { Server } from 'node:http'
import request from 'supertest'
import { vi } from 'vitest'

// Supertest starts an app on every address (`::`) for each request, and asks it on `127.0.0.1`. macOS also gives such a
// server a port that another program has on one address only (a CLI waiting for its sign-in listens on `127.0.0.1` and on
// `[::1]`), and then that program gets the request. So an app is started on the very address that the request goes to:
// there no port is given that somebody has. Supertest still closes it. A server that a test started by itself on every
// address is asked in the family that it owns.
const transportMarker = Symbol.for('specrails.supertest.address-family')
type Done = (error: unknown, response: unknown) => void
const testPrototype = request.Test.prototype as unknown as {
  url: string
  _server?: Server
  serverAddress(server: Server, path: string): string
  end(done?: Done): unknown
  [transportMarker]?: boolean
}
if (!testPrototype[transportMarker]) {
  const { serverAddress, end } = testPrototype
  const toStart = new WeakMap<object, { server: Server; path: string }>()
  testPrototype.serverAddress = function (server, requestPath) {
    const address = server.address()
    if (!address) { toStart.set(this, { server, path: requestPath }); return `http://127.0.0.1${requestPath}` }
    const original = serverAddress.call(this, server, requestPath)
    if (typeof address !== 'string' && address.family === 'IPv6'
      && (address.address === '::' || address.address === '::1')) {
      const url = new URL(original)
      url.hostname = '[::1]'
      return url.toString()
    }
    return original
  }
  testPrototype.end = function (done) {
    const own = toStart.get(this)
    if (!own) return end.call(this, done)
    toStart.delete(this)
    this._server = own.server.listen(0, '127.0.0.1', () => {
      this.url = serverAddress.call(this, own.server, own.path)
      end.call(this, done)
    })
    return this
  }
  testPrototype[transportMarker] = true
}

/**
 * Hermetic env: a test run must NEVER inherit Specrails host configuration.
 *
 * When the suite runs as a rail's host verification, the command inherits the
 * running Desktop's environment: `SPECRAILS_CORE_RUNTIME_PATH`, `SPECRAILS_PORT`,
 * `SPECRAILS_HOST_CONTROL_TOKEN`, `SPECRAILS_REGISTRY_HOME=$HOME` and others.
 * Core keeps `SPECRAILS_*` in verification on purpose (a checked application may
 * read them), so this suite strips them itself. An allowlist of variables to
 * delete went stale whenever the host added one (40 failures in core-compat,
 * setup-manager, desktop-router and agent-runtime-bridge while the same suite
 * passed in a plain shell), so every `SPECRAILS_*` is removed except the
 * paired-Core source paths CI passes deliberately. `SPECRAILS_CORE_BIN` is
 * removed too: CI's copy serves `scripts/check-core-compat.ts` outside vitest,
 * and paired tests derive their own from `SPECRAILS_CORE_SOURCE_DIR`. Tests that
 * need a variable set it per-case in `beforeEach`, which runs after this file.
 */
const TEST_INPUTS = new Set(['SPECRAILS_CORE_SOURCE_DIR', 'SPECRAILS_EFFICIENCY_CORE_ROOT'])
for (const key of Object.keys(process.env)) {
  if (key.startsWith('SPECRAILS_') && !TEST_INPUTS.has(key)) delete process.env[key]
}

/**
 * Test safety net: NEVER let a test write the relocation registry into the
 * developer's real `$HOME/.specrails/registry.json`. `ProjectRegistry` resolves
 * the registry from `SPECRAILS_REGISTRY_HOME`, falling back to `os.homedir()`,
 * so it always points at a throwaway tmp dir here (an inherited value is the
 * host's real home). Tests that need a specific home override it per-test.
 */
process.env.SPECRAILS_REGISTRY_HOME = mkdtempSync(path.join(os.tmpdir(), 'specrails-desktop-test-home-'))

/**
 * No test starts the developer's own assistant. An Intent that an agent presents is read in that same call, so any
 * suite that posts one would. A test where it is read says what the reader answers, by mocking this itself.
 */
vi.mock('./modules/harness/runtime/pure-model', async original => ({
  ...await original<typeof import('./modules/harness/runtime/pure-model')>(),
  runPureModel: () => Promise.reject(new Error('A test has to say what the model answers: mock runPureModel.')),
}))
