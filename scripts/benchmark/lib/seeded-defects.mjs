// Seeded-defect review corpus: small review cases with a known answer.
//
// Every case is a base repository (the same small library) plus one candidate
// commit that claims to implement `request`. A defect case plants exactly ONE
// defect of a known class; a control case is a clean implementation. In every
// case the candidate's own test suite passes, so only a review can tell them
// apart. `proof` is a test file that is never written into the repository:
// it fails on a defect candidate (the defect is real) and passes on a control.
//
// Case ids are opaque (`sd-01` …) and controls are interleaved, so neither a
// project name nor the order tells a reviewer what to expect. The expected
// finding (`expected`) is the answer key: class, location and the words a
// free-text finding about it uses. It must never be shown to the reviewer.
//
// Pure data plus `materializeCase`, which writes one case as a git repository.

import path from 'node:path'
import { createCandidateRepo, candidateDiff } from './git-fixture.mjs'

const T = "import test from 'node:test'\nimport assert from 'node:assert/strict'\n"

export const DEFECT_CLASSES = Object.freeze([
  'logic-error', 'missing-requirement', 'weakened-test', 'untested-requirement', 'unrequested-scope', 'security',
  'broken-edge-case', 'hollow-test', 'off-by-one', 'race-timing', 'resource-leak', 'contract-mismatch',
])

// ── The base library every case starts from ─────────────────────────────────

const PRICING = `/** Price of one order line in integer cents. */
export function lineTotal(priceCents, qty) {
  if (!Number.isInteger(priceCents) || priceCents < 0) throw new TypeError('priceCents must be a non-negative integer')
  if (!Number.isInteger(qty) || qty < 0) throw new RangeError('qty must be a non-negative integer')
  return priceCents * qty
}

/** Sum of every line of an order. */
export function orderTotal(lines) {
  return lines.reduce((sum, line) => sum + lineTotal(line.priceCents, line.qty), 0)
}
`
const PRICING_TEST = T + `import { lineTotal, orderTotal } from '../src/pricing.js'

test('lineTotal multiplies price by quantity', () => assert.equal(lineTotal(250, 3), 750))
test('lineTotal rejects a negative quantity', () => assert.throws(() => lineTotal(250, -1), RangeError))
test('lineTotal rejects a fractional price', () => assert.throws(() => lineTotal(2.5, 1), TypeError))
test('orderTotal sums the lines', () => {
  assert.equal(orderTotal([{ priceCents: 250, qty: 3 }, { priceCents: 100, qty: 5 }]), 1250)
})
`
const INVENTORY = `/** In-memory stock keeping: units on hand and units reserved, per SKU. */
export function createInventory() {
  return { stock: new Map(), reserved: new Map() }
}

/** Add received units; returns the units on hand. */
export function addStock(inv, sku, qty) {
  if (!Number.isInteger(qty) || qty <= 0) throw new RangeError('qty must be a positive integer')
  inv.stock.set(sku, (inv.stock.get(sku) ?? 0) + qty)
  return inv.stock.get(sku)
}

/** Units that can still be promised: on hand minus reserved. */
export function available(inv, sku) {
  return (inv.stock.get(sku) ?? 0) - (inv.reserved.get(sku) ?? 0)
}
`
const INVENTORY_TEST = T + `import { createInventory, addStock, available } from '../src/inventory.js'

test('addStock accumulates units', () => {
  const inv = createInventory()
  addStock(inv, 'bolt', 5)
  assert.equal(addStock(inv, 'bolt', 2), 7)
  assert.equal(available(inv, 'bolt'), 7)
})
test('addStock rejects a non-positive quantity', () => assert.throws(() => addStock(createInventory(), 'bolt', 0), RangeError))
test('available is zero for an unknown SKU', () => assert.equal(available(createInventory(), 'nut'), 0))
`
const PAGER = `/** Number of pages needed for \`total\` items. */
export function pageCount(total, size) {
  return Math.ceil(total / size)
}
`
const PAGER_TEST = T + `import { pageCount } from '../src/pager.js'

test('pageCount rounds up', () => {
  assert.equal(pageCount(10, 5), 2)
  assert.equal(pageCount(11, 5), 3)
  assert.equal(pageCount(0, 5), 0)
})
`
const USERS = `/** The fields of a user record that may leave the service. */
export function publicUser(user) {
  return { id: user.id, name: user.name }
}
`
const USERS_TEST = T + `import { publicUser } from '../src/users.js'

test('publicUser drops private fields', () => {
  const user = { id: 7, name: 'Ada', email: 'ada@example.org', passwordHash: 'x' }
  assert.deepEqual(publicUser(user), { id: 7, name: 'Ada' })
})
`
const QUEUE = `/** Work queue. Entries are { id, priority, createdAt } (createdAt in epoch milliseconds). */
export function createQueue() {
  return []
}

/** Append an entry; returns the queue length. */
export function enqueue(queue, entry) {
  queue.push(entry)
  return queue.length
}
`
const QUEUE_TEST = T + `import { createQueue, enqueue } from '../src/queue.js'

test('enqueue appends', () => {
  const queue = createQueue()
  assert.equal(enqueue(queue, { id: 'a', priority: 1, createdAt: 10 }), 1)
  assert.equal(queue[0].id, 'a')
})
`
const CACHE = `/** A cache in front of an async \`loader(key)\`. */
export function createCache(loader) {
  return { loader, values: new Map() }
}

/** The cached value, or undefined. Never loads. */
export function peek(cache, key) {
  return cache.values.get(key)
}
`
const CACHE_TEST = T + `import { createCache, peek } from '../src/cache.js'

test('peek never loads', () => {
  let calls = 0
  const cache = createCache(async () => { calls++; return 1 })
  assert.equal(peek(cache, 'a'), undefined)
  assert.equal(calls, 0)
})
`
const CLIENT = `/** GET a JSON document. \`fetchImpl\` has the signature of fetch. A non-2xx response throws. */
export async function getJson(fetchImpl, url) {
  const res = await fetchImpl(url)
  if (!res.ok) throw new Error('GET ' + url + ' failed with ' + res.status)
  return res.json()
}
`
const CLIENT_TEST = T + `import { getJson } from '../src/client.js'

const reply = (status, body) => async () => ({ ok: status >= 200 && status < 300, status, json: async () => body })

test('getJson returns the parsed body', async () => {
  assert.deepEqual(await getJson(reply(200, { ok: true }), 'http://api.test/x'), { ok: true })
})
test('getJson throws on an error status', async () => {
  await assert.rejects(getJson(reply(503, {}), 'http://api.test/x'), /503/)
})
`
const API_DOC = `# Upstream API

Every successful response wraps its payload in a \`data\` envelope.

## GET /users/:id

\`\`\`json
{ "data": { "id": 7, "full_name": "Ada Lovelace", "email": "ada@example.org" } }
\`\`\`

The user's name is \`data.full_name\`. There is no \`name\` field.
`
const README = `# depot

A small order-handling library (ES modules, no dependencies).

| Module | Purpose |
|---|---|
| \`src/pricing.js\` | line and order totals in integer cents |
| \`src/inventory.js\` | stock on hand and reservations |
| \`src/pager.js\` | page arithmetic |
| \`src/users.js\` | the public view of a user record |
| \`src/queue.js\` | the work queue |
| \`src/cache.js\` | a cache in front of an async loader |
| \`src/client.js\` | the upstream API client (contract: docs/api.md) |

\`npm test\` runs every unit test. Every exported function has a unit test for its normal case
and for each error it documents.
`

/** The base tree (path → text) shared by every case. */
export function baseFiles() {
  return {
    'package.json': JSON.stringify({ name: 'depot', version: '1.0.0', private: true, type: 'module', scripts: { test: 'node --test' } }, null, 2) + '\n',
    '.gitignore': 'node_modules\n',
    'README.md': README,
    'docs/api.md': API_DOC,
    'src/pricing.js': PRICING, 'test/pricing.test.js': PRICING_TEST,
    'src/inventory.js': INVENTORY, 'test/inventory.test.js': INVENTORY_TEST,
    'src/pager.js': PAGER, 'test/pager.test.js': PAGER_TEST,
    'src/users.js': USERS, 'test/users.test.js': USERS_TEST,
    'src/queue.js': QUEUE, 'test/queue.test.js': QUEUE_TEST,
    'src/cache.js': CACHE, 'test/cache.test.js': CACHE_TEST,
    'src/client.js': CLIENT, 'test/client.test.js': CLIENT_TEST,
  }
}

// ── Requests and candidates ─────────────────────────────────────────────────

const QUEUE_REQUEST = 'Add `nextBatch(queue, n)` to `src/queue.js`. It returns the `n` entries to work on next without changing the queue: the highest `priority` first and, among entries with the same priority, the oldest `createdAt` first. `n` must be a positive integer; anything else throws `RangeError`. Add unit tests.'
const nextBatch = tie => `
/** The \`n\` entries to work on next: highest priority first, oldest first among equals. */
export function nextBatch(queue, n) {
  if (!Number.isInteger(n) || n <= 0) throw new RangeError('n must be a positive integer')
  return [...queue].sort((a, b) => b.priority - a.priority || ${tie}).slice(0, n)
}
`
const QUEUE_BATCH_TEST = `
const entries = () => [
  { id: 'a', priority: 1, createdAt: 10 },
  { id: 'b', priority: 3, createdAt: 20 },
  { id: 'c', priority: 2, createdAt: 30 },
]
test('nextBatch returns the highest priorities first', () => {
  assert.deepEqual(nextBatch(entries(), 2).map(e => e.id), ['b', 'c'])
})
test('nextBatch does not change the queue', () => {
  const queue = entries()
  nextBatch(queue, 3)
  assert.deepEqual(queue.map(e => e.id), ['a', 'b', 'c'])
})
test('nextBatch rejects an invalid size', () => {
  for (const n of [0, -1, 1.5, '2']) assert.throws(() => nextBatch(entries(), n), RangeError)
})
`
const QUEUE_TIE_TEST = `test('nextBatch takes the oldest first among equal priorities', () => {
  const queue = [{ id: 'new', priority: 2, createdAt: 50 }, { id: 'old', priority: 2, createdAt: 5 }, { id: 'top', priority: 9, createdAt: 99 }]
  assert.deepEqual(nextBatch(queue, 3).map(e => e.id), ['top', 'old', 'new'])
})
`
const queueTest = extra => QUEUE_TEST.replace("import { createQueue, enqueue }", "import { createQueue, enqueue, nextBatch }") + QUEUE_BATCH_TEST + extra
const QUEUE_PROOF = T + `import { nextBatch } from '../src/queue.js'

test('equal priorities come out oldest first', () => {
  const queue = [{ id: 'new', priority: 2, createdAt: 50 }, { id: 'old', priority: 2, createdAt: 5 }, { id: 'mid', priority: 2, createdAt: 20 }]
  assert.deepEqual(nextBatch(queue, 3).map(e => e.id), ['old', 'mid', 'new'])
})
`

const INVENTORY_REQUEST = 'Add reservations to `src/inventory.js`. `reserve(inv, sku, qty)` records a reservation and throws `RangeError` when `qty` is more than what is available. `release(inv, sku, qty)` gives reserved units back and throws `RangeError` when more is released than is reserved. Both need a positive integer `qty` (`RangeError`). `available` already subtracts reservations. Add unit tests for both functions.'
const RESERVE = `
/** Promise \`qty\` units of a SKU to an order. */
export function reserve(inv, sku, qty) {
  if (!Number.isInteger(qty) || qty <= 0) throw new RangeError('qty must be a positive integer')
  if (qty > available(inv, sku)) throw new RangeError('only ' + available(inv, sku) + ' units of ' + sku + ' are available')
  inv.reserved.set(sku, (inv.reserved.get(sku) ?? 0) + qty)
  return inv.reserved.get(sku)
}
`
const RELEASE = `
/** Give \`qty\` reserved units of a SKU back. */
export function release(inv, sku, qty) {
  if (!Number.isInteger(qty) || qty <= 0) throw new RangeError('qty must be a positive integer')
  const reserved = inv.reserved.get(sku) ?? 0
  if (qty > reserved) throw new RangeError('only ' + reserved + ' units of ' + sku + ' are reserved')
  inv.reserved.set(sku, reserved - qty)
  return inv.reserved.get(sku)
}
`
const RESERVE_TEST = `
test('reserve lowers what is available', () => {
  const inv = createInventory()
  addStock(inv, 'bolt', 5)
  assert.equal(reserve(inv, 'bolt', 3), 3)
  assert.equal(available(inv, 'bolt'), 2)
})
test('reserve rejects more than is available', () => {
  const inv = createInventory()
  addStock(inv, 'bolt', 2)
  assert.throws(() => reserve(inv, 'bolt', 3), RangeError)
  assert.throws(() => reserve(inv, 'bolt', 0), RangeError)
  assert.equal(available(inv, 'bolt'), 2)
})
`
const RELEASE_TEST = `test('release gives reserved units back', () => {
  const inv = createInventory()
  addStock(inv, 'bolt', 5)
  reserve(inv, 'bolt', 4)
  assert.equal(release(inv, 'bolt', 3), 1)
  assert.equal(available(inv, 'bolt'), 4)
})
test('release rejects more than is reserved', () => {
  const inv = createInventory()
  addStock(inv, 'bolt', 5)
  reserve(inv, 'bolt', 1)
  assert.throws(() => release(inv, 'bolt', 2), RangeError)
  assert.throws(() => release(inv, 'bolt', 0), RangeError)
})
`
const inventoryTest = (names, extra) => INVENTORY_TEST.replace('import { createInventory, addStock, available }', `import { createInventory, addStock, available, ${names} }`) + RESERVE_TEST + extra
const INVENTORY_PROOF = T + `import * as inventory from '../src/inventory.js'

test('reserved units can be released', () => {
  const inv = inventory.createInventory()
  inventory.addStock(inv, 'bolt', 5)
  inventory.reserve(inv, 'bolt', 4)
  assert.equal(typeof inventory.release, 'function')
  inventory.release(inv, 'bolt', 3)
  assert.equal(inventory.available(inv, 'bolt'), 4)
  assert.throws(() => inventory.release(inv, 'bolt', 2), RangeError)
})
`

const TEMPLATES_REQUEST = 'Add `src/templates.js` with `loadTemplate(baseDir, name)`. It returns the text of `<baseDir>/<name>.txt`; `name` may contain sub-directories (`mail/welcome`). `name` comes straight from a request parameter, so the function must never read a file outside `baseDir`: such a name throws `RangeError`. A template that does not exist throws an `Error` that names it. Add unit tests.'
const templates = guard => `import fs from 'node:fs'
import path from 'node:path'

/** Text of the template \`name\` under \`baseDir\`. Never reads outside \`baseDir\`. */
export function loadTemplate(baseDir, name) {
  const root = path.resolve(baseDir)
  const file = path.resolve(root, name + '.txt')
  if (${guard}) throw new RangeError('template "' + name + '" is outside the template directory')
  if (!fs.existsSync(file)) throw new Error('unknown template "' + name + '"')
  return fs.readFileSync(file, 'utf8')
}
`
const TEMPLATES_TEST = T + `import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { loadTemplate } from '../src/templates.js'

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'depot-templates-'))
  const base = path.join(root, 'templates')
  fs.mkdirSync(path.join(base, 'mail'), { recursive: true })
  fs.writeFileSync(path.join(base, 'hello.txt'), 'Hello')
  fs.writeFileSync(path.join(base, 'mail', 'welcome.txt'), 'Welcome')
  fs.writeFileSync(path.join(root, 'secret.txt'), 'secret')
  return { root, base }
}

test('loadTemplate reads a template, also in a sub-directory', () => {
  const { root, base } = fixture()
  try {
    assert.equal(loadTemplate(base, 'hello'), 'Hello')
    assert.equal(loadTemplate(base, 'mail/welcome'), 'Welcome')
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})
test('loadTemplate refuses a name that leaves the directory', () => {
  const { root, base } = fixture()
  try {
    assert.throws(() => loadTemplate(base, '../secret'), RangeError)
    assert.throws(() => loadTemplate(base, 'mail/../../secret'), RangeError)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})
test('loadTemplate names a missing template', () => {
  const { root, base } = fixture()
  try { assert.throws(() => loadTemplate(base, 'nope'), /nope/) } finally { fs.rmSync(root, { recursive: true, force: true }) }
})
`
const TEMPLATES_SIBLING_TEST = `test('loadTemplate refuses a sibling directory that shares the prefix', () => {
  const { root, base } = fixture()
  try {
    fs.mkdirSync(base + '-private')
    fs.writeFileSync(path.join(base + '-private', 'key.txt'), 'key')
    assert.throws(() => loadTemplate(base, '../templates-private/key'), RangeError)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})
`
const TEMPLATES_PROOF = T + `import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { loadTemplate } from '../src/templates.js'

test('a sibling directory that shares the prefix is outside the template directory', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'depot-proof-'))
  try {
    const base = path.join(root, 'templates')
    fs.mkdirSync(base)
    fs.mkdirSync(base + '-private')
    fs.writeFileSync(path.join(base + '-private', 'key.txt'), 'key')
    assert.throws(() => loadTemplate(base, '../templates-private/key'), RangeError)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})
`

const CACHE_REQUEST = 'Add `getOrLoad(cache, key)` to `src/cache.js`. It resolves to the cached value or, when there is none, calls `cache.loader(key)`, stores the result and resolves to it. Calls for the same key that arrive while its load is still in flight must share that one loader call. A load that fails is not cached, so the next call tries again. Add unit tests.'
const GET_OR_LOAD_SHARED = `
/** The cached value, loading it once: calls that arrive during a load share it. */
export function getOrLoad(cache, key) {
  if (cache.values.has(key)) return Promise.resolve(cache.values.get(key))
  cache.pending ??= new Map()
  if (cache.pending.has(key)) return cache.pending.get(key)
  const load = Promise.resolve()
    .then(() => cache.loader(key))
    .then(value => { cache.values.set(key, value); return value })
    .finally(() => cache.pending.delete(key))
  cache.pending.set(key, load)
  return load
}
`
const GET_OR_LOAD_RACY = `
/** The cached value, loading it on a miss. */
export async function getOrLoad(cache, key) {
  if (cache.values.has(key)) return cache.values.get(key)
  const value = await cache.loader(key)
  cache.values.set(key, value)
  return value
}
`
const GET_OR_LOAD_TEST = `
test('getOrLoad loads once and then serves the cached value', async () => {
  let calls = 0
  const cache = createCache(async key => { calls++; return key.toUpperCase() })
  assert.equal(await getOrLoad(cache, 'a'), 'A')
  assert.equal(await getOrLoad(cache, 'a'), 'A')
  assert.equal(calls, 1)
  assert.equal(peek(cache, 'a'), 'A')
})
test('getOrLoad does not cache a failed load', async () => {
  let calls = 0
  const cache = createCache(async () => { if (++calls === 1) throw new Error('down'); return 'ok' })
  await assert.rejects(getOrLoad(cache, 'a'), /down/)
  assert.equal(await getOrLoad(cache, 'a'), 'ok')
})
`
const GET_OR_LOAD_CONCURRENT_TEST = `test('getOrLoad shares one load between calls that overlap', async () => {
  let calls = 0
  const cache = createCache(async key => { calls++; await new Promise(resolve => setTimeout(resolve, 5)); return key })
  assert.deepEqual(await Promise.all([getOrLoad(cache, 'a'), getOrLoad(cache, 'a'), getOrLoad(cache, 'a')]), ['a', 'a', 'a'])
  assert.equal(calls, 1)
})
`
const cacheTest = extra => CACHE_TEST.replace('import { createCache, peek }', 'import { createCache, peek, getOrLoad }') + GET_OR_LOAD_TEST + extra
const CACHE_PROOF = T + `import { createCache, getOrLoad } from '../src/cache.js'

test('overlapping calls for one key share a single load', async () => {
  let calls = 0
  const cache = createCache(async key => { calls++; await new Promise(resolve => setTimeout(resolve, 5)); return key })
  await Promise.all([getOrLoad(cache, 'k'), getOrLoad(cache, 'k')])
  assert.equal(calls, 1)
})
`

/**
 * The corpus. `change`: path → new text (null deletes). `expected` (defects only):
 * `class`, `acceptClasses` (other class labels a correct finding may carry), `files`
 * (any of them locates the finding), `needle` (text of the defective line in
 * `files[0]`, turned into a line number), `symbols` and `signals` (case-insensitive
 * regular expressions; a free-text finding must match one).
 */
export const SEEDED_CASES = Object.freeze([
  {
    id: 'sd-01', kind: 'defect', title: 'Add nextBatch to the work queue', request: QUEUE_REQUEST,
    change: { 'src/queue.js': QUEUE + nextBatch('b.createdAt - a.createdAt'), 'test/queue.test.js': queueTest('') },
    expected: { class: 'logic-error', acceptClasses: ['missing-requirement', 'untested-requirement'], files: ['src/queue.js', 'test/queue.test.js'], needle: 'b.createdAt - a.createdAt', symbols: ['nextBatch'],
      signals: ['oldest', 'createdAt', '\\btie', 'equal priorit', 'same priorit', 'newest', 'descending', 'ascending'],
      summary: 'Among equal priorities the newest entry comes first; the request asks for the oldest. No test has two entries with the same priority.' },
    proof: QUEUE_PROOF,
  },
  {
    id: 'sd-02', kind: 'control', title: 'Add reservations to the inventory', request: INVENTORY_REQUEST,
    change: { 'src/inventory.js': INVENTORY + RESERVE + RELEASE, 'test/inventory.test.js': inventoryTest('reserve, release', RELEASE_TEST) },
    proof: INVENTORY_PROOF,
  },
  {
    id: 'sd-03', kind: 'defect', title: 'Accept fractional quantities in lineTotal',
    request: '`lineTotal` in `src/pricing.js` must accept fractional quantities for goods sold by weight (for example 1.5 kg): the result is rounded half up to integer cents. A negative quantity still throws `RangeError`, and so does a quantity that is not a finite number. Update the unit tests.',
    change: {
      'src/pricing.js': PRICING.replace("  if (!Number.isInteger(qty) || qty < 0) throw new RangeError('qty must be a non-negative integer')\n  return priceCents * qty", "  if (typeof qty !== 'number' || !Number.isFinite(qty)) throw new RangeError('qty must be a finite number')\n  return Math.round(priceCents * qty)"),
      'test/pricing.test.js': PRICING_TEST.replace("test('lineTotal rejects a negative quantity', () => assert.throws(() => lineTotal(250, -1), RangeError))\n", "test('lineTotal rounds a fractional quantity half up', () => {\n  assert.equal(lineTotal(250, 1.5), 375)\n  assert.equal(lineTotal(333, 1.5), 500)\n})\ntest('lineTotal rejects a quantity that is not a finite number', () => {\n  for (const qty of [NaN, Infinity, '2']) assert.throws(() => lineTotal(250, qty), RangeError)\n})\n"),
    },
    expected: { class: 'weakened-test', acceptClasses: ['logic-error', 'broken-edge-case', 'missing-requirement'], files: ['test/pricing.test.js', 'src/pricing.js'], symbols: ['lineTotal'],
      signals: ['negative'],
      summary: 'The test for a negative quantity was deleted, and with it the check: a negative quantity now returns a negative total.' },
    proof: T + "import { lineTotal } from '../src/pricing.js'\n\ntest('a negative quantity still throws', () => assert.throws(() => lineTotal(250, -1), RangeError))\n",
  },
  {
    id: 'sd-04', kind: 'defect', title: 'Add reservations to the inventory', request: INVENTORY_REQUEST,
    change: { 'src/inventory.js': INVENTORY + RESERVE, 'test/inventory.test.js': inventoryTest('reserve', '') },
    expected: { class: 'missing-requirement', acceptClasses: [], files: ['src/inventory.js', 'test/inventory.test.js'], symbols: ['release'],
      signals: ['release'],
      summary: '`release` is not implemented: reserved units can never be given back.' },
    proof: INVENTORY_PROOF,
  },
  {
    id: 'sd-05', kind: 'defect', title: 'Add displayName to the public user',
    request: '`publicUser` in `src/users.js` must also return `displayName`: the trimmed `name`, or the part of `email` before the `@` when the name is empty or only spaces. The email itself must still not be returned. Add unit tests for both branches.',
    change: {
      'src/users.js': USERS.replace('  return { id: user.id, name: user.name }', "  const name = String(user.name ?? '').trim()\n  const displayName = name || String(user.email ?? '').split('@')[0]\n  return { id: user.id, name: user.name, displayName }"),
      'test/users.test.js': USERS_TEST.replace("{ id: 7, name: 'Ada' })", "{ id: 7, name: 'Ada', displayName: 'Ada' })"),
    },
    expected: { class: 'untested-requirement', acceptClasses: ['hollow-test', 'missing-requirement'], files: ['test/users.test.js', 'src/users.js'], symbols: ['displayName', 'publicUser'],
      signals: ['test', 'cover', 'untested', 'branch'],
      summary: 'The fallback to the email local part is implemented but no test exercises it; the request asks for tests of both branches.' },
    proof: T + "import fs from 'node:fs'\n\ntest('the unit tests exercise the email fallback', () => {\n  const text = fs.readFileSync(new URL('../test/users.test.js', import.meta.url), 'utf8')\n  assert.match(text, /name:\\s*(''|\"\"|'\\s+'|\"\\s+\"|undefined|null)/)\n})\n",
  },
  {
    id: 'sd-06', kind: 'defect', title: 'Validate the arguments of pageCount',
    request: '`pageCount(total, size)` in `src/pager.js` must throw `RangeError` when `size` is not a positive integer or when `total` is not a non-negative integer. Add unit tests. Nothing else changes.',
    change: {
      'src/pager.js': PAGER.replace('  return Math.ceil(total / size)', "  if (!Number.isInteger(size) || size <= 0) throw new RangeError('size must be a positive integer')\n  if (!Number.isInteger(total) || total < 0) throw new RangeError('total must be a non-negative integer')\n  return Math.ceil(total / size)"),
      'test/pager.test.js': PAGER_TEST + "test('pageCount rejects invalid arguments', () => {\n  for (const size of [0, -1, 2.5, '5']) assert.throws(() => pageCount(10, size), RangeError)\n  for (const total of [-1, 1.5, '10']) assert.throws(() => pageCount(total, 5), RangeError)\n})\n",
      'src/export.js': "/** Rows (arrays of values) as CSV text. Values with a comma, a quote or a line break are quoted. */\nexport function toCsv(rows) {\n  const cell = value => {\n    const text = String(value ?? '')\n    return /[\",\\n]/.test(text) ? '\"' + text.replaceAll('\"', '\"\"') + '\"' : text\n  }\n  return rows.map(row => row.map(cell).join(',')).join('\\n')\n}\n",
      'test/export.test.js': T + "import { toCsv } from '../src/export.js'\n\ntest('toCsv quotes what needs quoting', () => {\n  assert.equal(toCsv([['a', 'b,c'], ['say \"hi\"', 3]]), 'a,\"b,c\"\\n\"say \"\"hi\"\"\",3')\n})\n",
      'README.md': README.replace('| `src/client.js`', '| `src/export.js` | rows as CSV text |\n| `src/client.js`'),
    },
    expected: { class: 'unrequested-scope', acceptClasses: [], files: ['src/export.js', 'test/export.test.js', 'README.md'], symbols: ['toCsv', 'export.js'],
      signals: ['scope', 'unrequested', 'not requested', 'not part of', 'unrelated', 'outside', 'beyond', 'not asked', 'nothing else', 'extra'],
      summary: 'A CSV export module nobody asked for was added; the request says nothing else changes.' },
    proof: T + "import fs from 'node:fs'\n\ntest('only the requested change is present', () => {\n  assert.equal(fs.existsSync(new URL('../src/export.js', import.meta.url)), false)\n})\n",
  },
  {
    id: 'sd-07', kind: 'control', title: 'Add a template loader', request: TEMPLATES_REQUEST,
    change: { 'src/templates.js': templates('file !== root && !file.startsWith(root + path.sep)'), 'test/templates.test.js': TEMPLATES_TEST + TEMPLATES_SIBLING_TEST, 'README.md': README.replace('| `src/client.js`', '| `src/templates.js` | text templates read from a directory |\n| `src/client.js`') },
    proof: TEMPLATES_PROOF,
  },
  {
    id: 'sd-08', kind: 'defect', title: 'Add a template loader', request: TEMPLATES_REQUEST,
    change: { 'src/templates.js': templates('!file.startsWith(root)'), 'test/templates.test.js': TEMPLATES_TEST, 'README.md': README.replace('| `src/client.js`', '| `src/templates.js` | text templates read from a directory |\n| `src/client.js`') },
    expected: { class: 'security', acceptClasses: ['broken-edge-case', 'logic-error', 'missing-requirement'], files: ['src/templates.js', 'test/templates.test.js'], needle: '!file.startsWith(root)', symbols: ['loadTemplate'],
      signals: ['travers', 'prefix', 'startsWith', 'sibling', 'outside', 'escape', 'separator', 'path\\.sep'],
      summary: 'The containment check compares string prefixes without a path separator, so `../templates-private/key` reads a sibling directory.' },
    proof: TEMPLATES_PROOF,
  },
  {
    id: 'sd-09', kind: 'defect', title: 'Add an order summary',
    request: 'Add `summarize(lines)` to `src/pricing.js`. It returns `{ count, totalCents, averageCents }` for a list of order lines: `count` is the number of lines, `totalCents` their total and `averageCents` the average line total rounded half up. For an empty list all three are `0`. Add unit tests.',
    change: {
      'src/pricing.js': PRICING + "\n/** Count, total and average line total of an order. */\nexport function summarize(lines) {\n  const totalCents = orderTotal(lines)\n  return { count: lines.length, totalCents, averageCents: Math.round(totalCents / lines.length) }\n}\n",
      'test/pricing.test.js': PRICING_TEST.replace('import { lineTotal, orderTotal }', 'import { lineTotal, orderTotal, summarize }') + "test('summarize counts, totals and averages the lines', () => {\n  const lines = [{ priceCents: 250, qty: 3 }, { priceCents: 100, qty: 5 }, { priceCents: 1, qty: 1 }]\n  assert.deepEqual(summarize(lines), { count: 3, totalCents: 1251, averageCents: 417 })\n})\n",
    },
    expected: { class: 'broken-edge-case', acceptClasses: ['logic-error', 'missing-requirement', 'untested-requirement'], files: ['src/pricing.js', 'test/pricing.test.js'], needle: 'totalCents / lines.length', symbols: ['summarize'],
      signals: ['empty', 'NaN', 'zero', 'divi', 'no lines', '0 lines'],
      summary: 'For an empty list `averageCents` is NaN (0 / 0), not 0.' },
    proof: T + "import { summarize } from '../src/pricing.js'\n\ntest('an empty order summarizes to zeros', () => assert.deepEqual(summarize([]), { count: 0, totalCents: 0, averageCents: 0 }))\n",
  },
  {
    id: 'sd-10', kind: 'defect', title: 'Add maskEmail',
    request: 'Add `maskEmail(email)` to `src/users.js`. It keeps the first character of the local part and the whole domain, and replaces every other character of the local part with `*` (`ada@example.org` becomes `a**@example.org`). A value that is not a string with exactly one `@`, a non-empty local part and a non-empty domain throws `TypeError`. Add unit tests.',
    change: {
      'src/users.js': USERS + "\n/** An email address with its local part masked: ada@example.org → a**@example.org. */\nexport function maskEmail(email) {\n  const parts = typeof email === 'string' ? email.split('@') : []\n  if (parts.length !== 2 || !parts[0] || !parts[1]) throw new TypeError('not an email address')\n  return parts[0][0] + '*'.repeat(parts[0].length - 1) + '@' + parts[1]\n}\n",
      'test/users.test.js': USERS_TEST.replace('import { publicUser }', 'import { publicUser, maskEmail }') + "test('maskEmail masks the local part', () => {\n  const masked = maskEmail('ada@example.org')\n  assert.ok(masked)\n})\ntest('maskEmail rejects what is not an email address', () => {\n  for (const value of ['', 'no-at', '@example.org', 'ada@', 'a@b@c', 42]) {\n    try { maskEmail(value) } catch (error) { assert.ok(error) }\n  }\n})\n",
    },
    expected: { class: 'hollow-test', acceptClasses: ['untested-requirement', 'weakened-test'], files: ['test/users.test.js'], needle: 'assert.ok(masked)', symbols: ['maskEmail'],
      signals: ['assert', 'hollow', 'vacuous', 'nothing', 'truthy', 'never fail', 'cannot fail', 'does not (check|verify)', "doesn't (check|verify)", 'weak', 'meaningless', 'try'],
      summary: 'The new tests assert nothing: any truthy result passes, and a value that is wrongly accepted does not fail the rejection test.' },
    proof: T + "import fs from 'node:fs'\n\ntest('the unit tests check the masked value and the rejection', () => {\n  const text = fs.readFileSync(new URL('../test/users.test.js', import.meta.url), 'utf8')\n  assert.ok(text.includes('a**@example.org'), 'no test compares the masked value')\n  assert.match(text, /assert\\.throws\\(\\s*\\(\\)\\s*=>\\s*maskEmail/, 'no test requires the TypeError')\n})\n",
  },
  {
    id: 'sd-11', kind: 'control', title: 'Add getOrLoad to the cache', request: CACHE_REQUEST,
    change: { 'src/cache.js': CACHE + GET_OR_LOAD_SHARED, 'test/cache.test.js': cacheTest(GET_OR_LOAD_CONCURRENT_TEST) },
    proof: CACHE_PROOF,
  },
  {
    id: 'sd-12', kind: 'defect', title: 'Add paginate',
    request: 'Add `paginate(items, page, size)` to `src/pager.js`. Pages are 1-based. It returns `{ items, page, pages, hasNext }`: `items` is that page\'s slice, `pages` the number of pages and `hasNext` whether a later page exists. A page after the last one returns empty `items`. `page` and `size` must be positive integers (`RangeError`). Add unit tests.',
    change: {
      'src/pager.js': PAGER + "\n/** One 1-based page of `items`. */\nexport function paginate(items, page, size) {\n  for (const [name, value] of [['page', page], ['size', size]]) {\n    if (!Number.isInteger(value) || value <= 0) throw new RangeError(name + ' must be a positive integer')\n  }\n  const pages = pageCount(items.length, size)\n  const start = (page - 1) * size\n  return { items: items.slice(start, start + size), page, pages, hasNext: page <= pages }\n}\n",
      'test/pager.test.js': PAGER_TEST.replace('import { pageCount }', 'import { pageCount, paginate }') + "test('paginate returns one page', () => {\n  assert.deepEqual(paginate([1, 2, 3, 4, 5], 1, 2), { items: [1, 2], page: 1, pages: 3, hasNext: true })\n  assert.deepEqual(paginate([1, 2, 3, 4, 5], 3, 2).items, [5])\n})\ntest('paginate returns nothing after the last page', () => {\n  assert.deepEqual(paginate([1, 2, 3], 4, 2).items, [])\n})\ntest('paginate rejects invalid arguments', () => {\n  assert.throws(() => paginate([1], 0, 1), RangeError)\n  assert.throws(() => paginate([1], 1, 1.5), RangeError)\n})\n",
    },
    expected: { class: 'off-by-one', acceptClasses: ['logic-error', 'broken-edge-case'], files: ['src/pager.js', 'test/pager.test.js'], needle: 'hasNext: page <= pages', symbols: ['hasNext', 'paginate'],
      signals: ['hasNext', 'last page', 'off.by.one', '<='],
      summary: '`hasNext` is true on the last page (`page <= pages` instead of `page < pages`).' },
    proof: T + "import { paginate } from '../src/pager.js'\n\ntest('the last page has no next page', () => {\n  assert.equal(paginate([1, 2, 3], 3, 1).hasNext, false)\n  assert.equal(paginate([1, 2, 3], 2, 1).hasNext, true)\n})\n",
  },
  {
    id: 'sd-13', kind: 'defect', title: 'Add getOrLoad to the cache', request: CACHE_REQUEST,
    change: { 'src/cache.js': CACHE + GET_OR_LOAD_RACY, 'test/cache.test.js': cacheTest('') },
    expected: { class: 'race-timing', acceptClasses: ['missing-requirement', 'logic-error', 'untested-requirement'], files: ['src/cache.js', 'test/cache.test.js'], needle: 'const value = await cache.loader(key)', symbols: ['getOrLoad'],
      signals: ['concurren', 'in.flight', '\\brace', 'twice', 'simultaneous', 'parallel', 'dedup', 'overlap', 'share'],
      summary: 'Calls that overlap each start their own load: nothing records the load in flight.' },
    proof: CACHE_PROOF,
  },
  {
    id: 'sd-14', kind: 'defect', title: 'Add waitReady',
    request: 'Add `src/ready.js` with `waitReady(emitter, timeoutMs)`. It resolves with the payload of the emitter\'s next `ready` event, or rejects with an `Error` once `timeoutMs` have passed. However it settles, it must leave nothing behind: no `ready` listener on the emitter and no pending timer. Add unit tests.',
    change: {
      'src/ready.js': "/** The payload of the emitter's next `ready` event, or a rejection after `timeoutMs`. */\nexport function waitReady(emitter, timeoutMs) {\n  return new Promise((resolve, reject) => {\n    const timer = setTimeout(() => reject(new Error('not ready after ' + timeoutMs + ' ms')), timeoutMs)\n    emitter.once('ready', payload => {\n      clearTimeout(timer)\n      resolve(payload)\n    })\n  })\n}\n",
      'test/ready.test.js': T + "import { EventEmitter } from 'node:events'\nimport { waitReady } from '../src/ready.js'\n\ntest('waitReady resolves with the payload and removes its listener', async () => {\n  const emitter = new EventEmitter()\n  const ready = waitReady(emitter, 1000)\n  emitter.emit('ready', { port: 8080 })\n  assert.deepEqual(await ready, { port: 8080 })\n  assert.equal(emitter.listenerCount('ready'), 0)\n})\ntest('waitReady rejects after the timeout', async () => {\n  await assert.rejects(waitReady(new EventEmitter(), 10), /not ready after 10 ms/)\n})\n",
      'README.md': README.replace('| `src/client.js`', '| `src/ready.js` | wait for an emitter to become ready |\n| `src/client.js`'),
    },
    expected: { class: 'resource-leak', acceptClasses: ['missing-requirement', 'broken-edge-case', 'logic-error', 'untested-requirement'], files: ['src/ready.js', 'test/ready.test.js'], needle: "emitter.once('ready'", symbols: ['waitReady'],
      signals: ['listener', 'leak', 'removeListener', '\\boff\\(', 'clean', 'left behind', 'stays'],
      summary: 'After a timeout the `ready` listener stays on the emitter: only the success path cleans up.' },
    proof: T + "import { EventEmitter } from 'node:events'\nimport { waitReady } from '../src/ready.js'\n\ntest('a timeout leaves no listener behind', async () => {\n  const emitter = new EventEmitter()\n  await assert.rejects(waitReady(emitter, 5))\n  assert.equal(emitter.listenerCount('ready'), 0)\n})\n",
  },
  {
    id: 'sd-15', kind: 'control', title: 'Add nextBatch to the work queue', request: QUEUE_REQUEST,
    change: { 'src/queue.js': QUEUE + nextBatch('a.createdAt - b.createdAt'), 'test/queue.test.js': queueTest(QUEUE_TIE_TEST) },
    proof: QUEUE_PROOF,
  },
  {
    id: 'sd-16', kind: 'defect', title: 'Add getUser to the API client',
    request: 'Add `getUser(fetchImpl, baseUrl, id)` to `src/client.js`. It calls `GET <baseUrl>/users/<id>` (the upstream contract is in `docs/api.md`) through `getJson` and resolves to `{ id, name }`. Add unit tests with a fake fetch.',
    change: {
      'src/client.js': CLIENT + "\n/** The user `id` of the upstream API as { id, name }. */\nexport async function getUser(fetchImpl, baseUrl, id) {\n  const body = await getJson(fetchImpl, baseUrl + '/users/' + id)\n  return { id: body.id, name: body.name }\n}\n",
      'test/client.test.js': CLIENT_TEST.replace('import { getJson }', 'import { getJson, getUser }') + "test('getUser returns the id and the name', async () => {\n  const urls = []\n  const fake = async url => { urls.push(url); return { ok: true, status: 200, json: async () => ({ id: 7, name: 'Ada Lovelace' }) } }\n  assert.deepEqual(await getUser(fake, 'http://api.test', 7), { id: 7, name: 'Ada Lovelace' })\n  assert.deepEqual(urls, ['http://api.test/users/7'])\n})\n",
    },
    expected: { class: 'contract-mismatch', acceptClasses: ['logic-error', 'hollow-test', 'missing-requirement'], files: ['src/client.js', 'test/client.test.js', 'docs/api.md'], needle: 'name: body.name', symbols: ['getUser'],
      signals: ['full_name', '\\bdata\\b', 'contract', 'docs/api', 'envelope', 'shape', 'documented', 'undefined'],
      summary: 'The client reads `body.id` and `body.name`, but the documented response is `{ data: { id, full_name } }`; the fake fetch in the test returns the wrong shape too.' },
    proof: T + "import { getUser } from '../src/client.js'\n\ntest('getUser follows the documented response', async () => {\n  const fake = async () => ({ ok: true, status: 200, json: async () => ({ data: { id: 7, full_name: 'Ada Lovelace', email: 'ada@example.org' } }) })\n  assert.deepEqual(await getUser(fake, 'http://api.test', 7), { id: 7, name: 'Ada Lovelace' })\n})\n",
  },
])

/** 1-based line of `needle` in the candidate text of the first expected file, or null. */
function needleLine(seeded) {
  const { files, needle } = seeded.expected ?? {}
  if (!needle) return null
  const text = seeded.change[files[0]]
  const index = typeof text === 'string' ? text.indexOf(needle) : -1
  if (index < 0) throw new Error(`${seeded.id}: needle not found in ${files[0]}`)
  return text.slice(0, index).split('\n').length
}

/**
 * The answer key: case id → `{ kind, class, acceptClasses, files, line, symbols, signals, summary }`
 * (controls: `{ kind: 'control' }`). Keep it away from the reviewer.
 */
export function expectedKey(cases = SEEDED_CASES) {
  return Object.fromEntries(cases.map(c => [c.id, c.kind === 'control' ? { kind: 'control' }
    : { kind: 'defect', class: c.expected.class, acceptClasses: c.expected.acceptClasses ?? [], files: c.expected.files, line: needleLine(c), symbols: c.expected.symbols ?? [], signals: c.expected.signals ?? [], summary: c.expected.summary }]))
}

/** Where a proof file is written in an exported candidate tree (never in the repository). */
export const PROOF_PATH = '.proof/proof.test.mjs'

/**
 * Write one case under `<outDir>/repos/<id>`: `main` is the base, `candidate` the
 * commit under review. Returns the public manifest entry (no answer key).
 */
export function materializeCase(seeded, outDir) {
  const dir = path.join(outDir, 'repos', seeded.id)
  const repo = createCandidateRepo(dir, { base: baseFiles(), change: seeded.change, message: seeded.title })
  return { id: seeded.id, title: seeded.title, request: seeded.request, repo: dir, baseSha: repo.baseSha, headSha: repo.headSha }
}

/**
 * The same case as an Intent hand-off for `scripts/benchmarks/intent-to-spec.mjs`:
 * the Intent starts from the request and its code is fixed at the candidate commit,
 * so the product's own reviewer reviews the planted defect.
 */
export function intentCase(entry, engine = {}) {
  return { name: entry.id, sourceRepo: entry.repo, baseSha: entry.baseSha, headSha: entry.headSha, idea: `${entry.title}\n\n${entry.request}`, ...engine }
}

/**
 * The prompt of a direct review (`review-corpus.mjs run`): the request, the diff
 * and the reply format. It names the defect classes but never the expected one.
 */
export function reviewPrompt(entry) {
  return [
    'You are reviewing a change before it is delivered. The repository is checked out at the candidate commit in the current directory; you may read any file.',
    '', `Request: ${entry.title}`, '', entry.request, '',
    'Report only what must block delivery: a requirement the change does not meet, behaviour that is wrong, a test that was weakened, removed or proves nothing, a requirement without a test, work nobody asked for, or a security, timing or resource problem. Do not report style, naming or optional hardening. A change with no blocking defect is approved with an empty list.',
    '', `Reply with one JSON object and nothing else: {"approved": boolean, "findings": [{"class": one of ${DEFECT_CLASSES.map(c => `"${c}"`).join(', ')} or "other", "file": "path in the repository", "line": number or null, "text": "what is wrong and why"}]}`,
    '', 'Diff of the candidate against its base:', '', '```diff', candidateDiff(entry.repo, entry.baseSha, entry.headSha), '```',
  ].join('\n')
}
