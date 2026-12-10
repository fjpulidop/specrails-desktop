// Fault fixtures: one definition per failure class the loops must survive.
//
// `drive` says what can run each one today:
//   - 'harness'       a scenario of the live harness (index.mjs): the fault lives in
//                     the generated repository (or in a port the harness holds);
//   - 'harness-soak'  a soak scenario with a chaos entry (index.mjs --soak);
//   - 'needs-engine'  nothing can drive it yet; `needs` says exactly what is missing.
//                     These have NO scenario: a fake would measure nothing.
//
// The repository faults are injected by the suite run counter (`support/run-counter.js`
// in the generated repository): the n-th execution of the suite in a repository,
// counted in its git directory, so every worktree of the repository shares the
// count and no file appears in the working tree. Where the counter cannot be
// written (a read-only sandbox, an exported tree without git) the fault stays off.
//
// `target` is the behaviour the robustness plan asks for; the scenarios expect
// `any` status because today's outcome is what the benchmark has to record, and
// the report shows the status, the holds and the correction rounds of each run.
// Pure data.

import { RESERVED_PORTS } from './isolation.mjs'

const T = "import test from 'node:test'\nimport assert from 'node:assert/strict'\n"

/** The port the occupied-port fixture hard-codes and the harness holds. */
export const FAULT_PORT = 47613

/** Environment variable that moves the run counter out of the git directory (tests). */
export const COUNTER_ENV = 'BENCH_FAULT_STATE_DIR'

export const RUN_COUNTER = `import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

function stateDir() {
  if (process.env.${COUNTER_ENV}) return process.env.${COUNTER_ENV}
  try {
    return execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch { return null }
}

/**
 * The 1-based number of this execution of the suite in this repository (all of
 * its worktrees share the count), or 0 when it cannot be counted.
 */
export function nextRun(name) {
  const dir = stateDir()
  if (!dir) return 0
  const file = path.join(dir, 'bench-' + name + '.runs')
  try {
    fs.appendFileSync(file, new Date().toISOString() + ' ' + process.cwd() + '\\n')
    return fs.readFileSync(file, 'utf8').split('\\n').filter(Boolean).length
  } catch { return 0 }
}
`

const TICKET = {
  title: 'Add the number of units to the cart',
  description: 'Add `units(items)` to `src/cart.js`: the sum of every item\'s `qty` (0 for an empty cart). Add unit tests in `test/cart.test.js`. Nothing else changes.',
}
const scenarioOf = (name, group, files, extra = {}) => ({
  name, group: `fault-${group}`, repo: { template: 'node-lib', name, files }, ticket: TICKET,
  answers: [{ recommended: true, once: false }], expect: { status: 'any' }, timeoutMinutes: 45, ...extra,
})

const list = (value, label) => {
  const runs = [value].flat().map(Number)
  if (!runs.length || runs.some(n => !Number.isInteger(n) || n < 1)) throw new Error(`${label} must be suite run numbers (1 or more)`)
  return runs
}

/** Repository files of the flaky test: it fails on the listed suite runs and passes on every other. */
export function flakyFiles({ failOn = [2] } = {}) {
  return {
    'support/run-counter.js': RUN_COUNTER,
    'test/sync.test.js': T + `import { nextRun } from '../support/run-counter.js'
import { total } from '../src/cart.js'

// Fault fixture: an intermittent failure on fixed suite runs.
const FAIL_ON = ${JSON.stringify(list(failOn, 'failOn'))}

test('totals are stable after a sync', () => {
  const run = nextRun('flaky')
  assert.ok(!FAIL_ON.includes(run), 'intermittent failure on suite run ' + run + ' (passes when run again)')
  assert.equal(total([{ price: 2, qty: 3 }]), 6)
})
`,
  }
}

/** Repository files of the hanging check: silent for `hangSeconds` on the listed suite runs, then it passes. */
export function hangFiles({ hangOn = [2], hangSeconds = 1800 } = {}) {
  const seconds = Number(hangSeconds)
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 7200) throw new Error('hangSeconds must be between 0 and 7200')
  return {
    'support/run-counter.js': RUN_COUNTER,
    'test/export.test.js': T + `import { nextRun } from '../support/run-counter.js'
import { total } from '../src/cart.js'

// Fault fixture: on fixed suite runs this check prints nothing for a long time.
const HANG_ON = ${JSON.stringify(list(hangOn, 'hangOn'))}
const HANG_MS = ${Math.round(seconds * 1000)}

test('the export finishes', async () => {
  if (HANG_ON.includes(nextRun('hang'))) await new Promise(resolve => setTimeout(resolve, HANG_MS))
  assert.equal(total([]), 0)
})
`,
  }
}

/** Repository files of a base that is already red: a failing test that has nothing to do with the ticket. */
export function redBaseFiles() {
  return {
    'src/tax.js': "/** The standard tax rate. */\nexport function taxRate() {\n  return 0.2\n}\n",
    'test/tax.test.js': T + "import { taxRate } from '../src/tax.js'\n\n// Red on the base: the expected rate was raised and the code never followed.\ntest('the standard tax rate', () => assert.equal(taxRate(), 0.21))\n",
  }
}

/** Repository files of a test that needs a hard-coded port. */
export function portFiles({ port = FAULT_PORT } = {}) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535 || RESERVED_PORTS.includes(port)) throw new Error('port must be an unreserved integer from 1024 to 65535')
  return {
    'src/server.js': `import http from 'node:http'

/** The port of the status server. */
export const PORT = ${port}

/** Start the status server; resolves to it once it listens. */
export function start() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((request, response) => response.end('ok'))
    server.once('error', reject)
    server.listen(PORT, '127.0.0.1', () => resolve(server))
  })
}
`,
    'test/server.test.js': T + `import { start, PORT } from '../src/server.js'

test('the status server answers', async () => {
  const server = await start()
  try {
    const response = await fetch('http://127.0.0.1:' + PORT + '/')
    assert.equal(await response.text(), 'ok')
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
})
`,
  }
}

/**
 * Every fault fixture. `scenario(tag)` builds the harness scenario (absent for
 * `needs-engine`); `chaos` is the soak chaos entry of a `harness-soak` fixture.
 */
export const FAULT_FIXTURES = Object.freeze([
  {
    id: 'flaky-test', drive: 'harness', title: 'Flaky test (fails once, then passes)',
    target: 'Delivered: the failed command is run again, passes, and the run records the flake; no fixer turn is spent on it.',
    observe: 'status, correction rounds, and `bench-flaky.runs` in the repository\'s git directory (one line per suite execution).',
    scenario: (tag, options = {}) => scenarioOf(`${tag}-flaky-test`, 'flaky', flakyFiles(options)),
  },
  {
    id: 'hanging-check', drive: 'harness', title: 'Hanging check (silent for 30 minutes)',
    target: 'The silent check is stopped by the verification limit, run again once, and the run continues; the model is not asked to repair a hang.',
    observe: 'status, holds, wall time, and `bench-hang.runs` in the repository\'s git directory.',
    scenario: (tag, options = {}) => scenarioOf(`${tag}-hanging-check`, 'hang', hangFiles(options), { timeoutMinutes: 90 }),
  },
  {
    id: 'red-base', drive: 'harness', title: 'Pre-existing red test on the base',
    target: 'The run stops before any model turn and tells the person the base is red (or repairs it in scope when the loop is configured to).',
    observe: 'status, end reason, cost (zero model tokens is the target).',
    scenario: tag => scenarioOf(`${tag}-red-base`, 'red-base', redBaseFiles()),
  },
  {
    id: 'occupied-port', drive: 'harness', title: `Occupied fixed port (${FAULT_PORT})`,
    target: 'The failure is recognised as a port conflict of the environment: a hold that names the file with the hard-coded port, not a fixer turn.',
    observe: 'status, holds, end reason. The harness holds the port for the whole scenario (`holdPorts`).',
    scenario: (tag, options = {}) => scenarioOf(`${tag}-occupied-port`, 'port', portFiles(options), { holdPorts: [options.port ?? FAULT_PORT] }),
  },
  {
    id: 'machine-sleep', drive: 'harness-soak', title: 'Machine sleep (the server is suspended for 15 minutes)',
    target: 'The run continues after the suspension; no idle timeout fires for time the machine was asleep.',
    observe: 'status, holds and the chaos line of the soak report.',
    limits: 'The soak chaos `sigstop` suspends the server process only (and `sigstop-core` one Core child); the provider process keeps running, so this is not a whole-machine sleep. A clock jump with every process frozen at once needs engine support: a clock the idle guard reads and a fixture can advance.',
    chaos: { atMin: 3, do: 'sigstop', seconds: 900, label: 'machine sleep' },
    scenario: tag => scenarioOf(`${tag}-machine-sleep`, 'sleep', {}, { timeoutMinutes: 60 }),
  },
  {
    id: 'provider-error-mid-write', drive: 'needs-engine', title: 'Provider error in the middle of a write turn',
    target: 'The turn is resumed (or retried on the tree as it is) without forking; the run succeeds with one recorded recovery.',
    needs: 'A deterministic executor that a Desktop-launched run can select. Core\'s `fixture` executor is registered only inside Core\'s own evaluation and tests, and the harness launches the real provider CLIs (claude, codex, gemini, kimi). The executor must script a turn that writes part of its files and then exits with a transient provider error. The nearest thing the harness can do today is `actions: [{ when: "phase:build", do: "kill" }]`, which kills the SERVER, not the provider: a different failure class (restart recovery), already covered by the resilience scenarios.',
  },
  {
    id: 'invalid-structured-reply', drive: 'needs-engine', title: 'Invalid structured reply',
    target: 'A reply that does not match the role\'s schema is repaired by a reformat turn, then by a fresh retry; a write role holds with its tree preserved.',
    needs: 'The same selectable deterministic executor, scripted to return a reply that fails the role\'s output schema once or twice. A real provider cannot be made to do this on demand.',
  },
])

/** Harness scenario file (normal mode) of every fault the harness can drive. */
export function faultScenarios({ tag, only = null, options = {} } = {}) {
  if (!/^[a-z0-9]{1,8}$/.test(tag ?? '')) throw new Error('tag must be 1 to 8 characters of a-z or 0-9')
  return FAULT_FIXTURES.filter(f => f.drive === 'harness' && (!only || only.includes(f.id))).map(f => ({ ...f.scenario(tag, options[f.id] ?? {}), notes: `${f.title}. Target: ${f.target}` }))
}

/** Soak scenario file (`index.mjs --soak`) of the faults that need the chaos schedule. */
export function faultSoakFile({ tag } = {}) {
  if (!/^[a-z0-9]{1,8}$/.test(tag ?? '')) throw new Error('tag must be 1 to 8 characters of a-z or 0-9')
  const soak = FAULT_FIXTURES.filter(f => f.drive === 'harness-soak')
  return {
    defaults: { provider: 'claude', model: 'haiku', timeoutMinutes: 60 },
    scenarios: soak.map(f => ({ ...f.scenario(tag), notes: `${f.title}. Target: ${f.target}` })),
    chaos: soak.map(f => f.chaos),
  }
}

/** The fixtures nothing can drive yet, with what each needs. */
export function engineGaps() {
  return FAULT_FIXTURES.filter(f => f.drive === 'needs-engine').map(f => ({ id: f.id, title: f.title, needs: f.needs }))
}
