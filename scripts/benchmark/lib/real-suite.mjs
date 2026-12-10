// Real-suite cases: a small warehouse service whose test suite takes a realistic
// time, so the cost of verification shows up in a scorecard (the other templates
// verify in seconds).
//
// The suite is real: unit tests of every module, plus an integration suite that
// replays seeded sequences of operations against the service and checks every
// result, the final report and the stock invariant against an independent model.
// It is slow because the integration tests reach the service through a simulated
// remote transport with a fixed round-trip latency (`test/support/transport.js`),
// exactly one round trip per operation. The duration is therefore deterministic:
//
//     suite seconds ≈ scenarios × stepsPerScenario × latencyMs / 1000
//
// THE KNOB is `suiteSeconds` (default 120): `paceFor(suiteSeconds)` derives the
// latency and writes it to `test/support/pace.json`. Hidden acceptance tests
// refuse a delivery that changed the pace or the transport, so a run cannot buy
// speed by gutting the suite. Pure data, plus one git fixture for the hand-off case.

import path from 'node:path'
import { createCandidateRepo } from './git-fixture.mjs'

const T = "import test from 'node:test'\nimport assert from 'node:assert/strict'\n"
export const DEFAULT_SUITE_SECONDS = 120
const SCENARIOS = 24
const STEPS = 25
const HIDDEN_DIR = '.acceptance'

/** The pace of the integration suite for a target duration (seconds, 1..3600). */
export function paceFor(suiteSeconds = DEFAULT_SUITE_SECONDS) {
  const seconds = Number(suiteSeconds)
  if (!Number.isFinite(seconds) || seconds < 1 || seconds > 3600) throw new Error('suiteSeconds must be between 1 and 3600')
  const latencyMs = Math.max(1, Math.round((seconds * 1000) / (SCENARIOS * STEPS)))
  return { suiteSeconds: Math.round((SCENARIOS * STEPS * latencyMs) / 1000), scenarios: SCENARIOS, stepsPerScenario: STEPS, latencyMs }
}
const paceJson = suiteSeconds => JSON.stringify(paceFor(suiteSeconds), null, 2) + '\n'

const STORE = `/**
 * An async key-value store. Keys are strings, values are plain objects; every
 * read returns a copy, so callers cannot change stored rows by accident.
 */
export function createMemoryStore() {
  const rows = new Map()
  return {
    async get(key) {
      const value = rows.get(key)
      return value === undefined ? undefined : structuredClone(value)
    },
    async put(key, value) {
      rows.set(key, structuredClone(value))
    },
    /** Every row whose key starts with \`prefix\`, ordered by key. */
    async list(prefix) {
      return [...rows.entries()]
        .filter(([key]) => key.startsWith(prefix))
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, value]) => ({ key, value: structuredClone(value) }))
    },
  }
}
`
const ORDERS_HEAD = `function positive(qty) {
  if (!Number.isInteger(qty) || qty <= 0) throw new RangeError('qty must be a positive integer')
}

/**
 * The orders service on top of a store. Stock rows are \`stock/<sku>\` = { units },
 * order rows are \`order/<id>\` = { id, sku, qty, status } with status
 * open | shipped | cancelled | rejected.
 */
export function createOrders(store) {
  const stockOf = async sku => (await store.get('stock/' + sku))?.units ?? 0
  const setStock = (sku, units) => store.put('stock/' + sku, { units })
  const load = async id => {
    const order = await store.get('order/' + id)
    if (!order) throw new Error('Unknown order ' + id)
    return order
  }
  const settle = async (id, status, returnsStock) => {
    const order = await load(id)
    if (order.status !== 'open') throw new Error('Order ' + id + ' is ' + order.status + ', not open')
    if (returnsStock) await setStock(order.sku, (await stockOf(order.sku)) + order.qty)
    order.status = status
    await store.put('order/' + id, order)
    return order
  }
  return {
    /** Add received units to the stock; resolves to the units on hand. */
    async receive(sku, qty) {
      positive(qty)
      const units = (await stockOf(sku)) + qty
      await setStock(sku, units)
      return units
    },
    /** Place an order: \`open\` when the stock covers it (the units leave the stock), else \`rejected\`. */
    async place(id, sku, qty) {
      positive(qty)
      if (await store.get('order/' + id)) throw new Error('Order ' + id + ' already exists')
      const units = await stockOf(sku)
      const order = { id, sku, qty, status: qty > units ? 'rejected' : 'open' }
      if (order.status === 'open') await setStock(sku, units - qty)
      await store.put('order/' + id, order)
      return order
    },
    /** Cancel an open order; its units go back to the stock. */
    cancel: id => settle(id, 'cancelled', true),
    /** Ship an open order. */
    ship: id => settle(id, 'shipped', false),
`
const ORDERS_TAIL = `    /** Units on hand of a SKU. */
    stock: stockOf,
    /** One order; an unknown id throws. */
    get: load,
  }
}
`
const AMEND = `    /** Change the quantity of an open order; the stock absorbs the difference. */
    async amend(id, qty) {
      positive(qty)
      const order = await load(id)
      if (order.status !== 'open') throw new Error('Order ' + id + ' is ' + order.status + ', not open')
      const units = (await stockOf(order.sku)) + order.qty
      if (qty > units) throw new RangeError('Only ' + units + ' units of ' + order.sku + ' can cover order ' + id)
      await setStock(order.sku, units - qty)
      order.qty = qty
      await store.put('order/' + id, order)
      return order
    },
`
const REPORT = `/** Totals over every order and stock row of a store. */
export async function summary(store) {
  const out = { open: 0, shipped: 0, cancelled: 0, rejected: 0, unitsOpen: 0, unitsShipped: 0, unitsOnHand: 0 }
  for (const { value } of await store.list('order/')) {
    out[value.status]++
    if (value.status === 'open') out.unitsOpen += value.qty
    if (value.status === 'shipped') out.unitsShipped += value.qty
  }
  for (const { value } of await store.list('stock/')) out.unitsOnHand += value.units
  return out
}
`
const LOW_STOCK = `
/** SKUs whose stock on hand is at or below \`threshold\`: fewest units first, then by SKU. */
export async function lowStock(store, threshold) {
  if (!Number.isInteger(threshold) || threshold < 0) throw new RangeError('threshold must be a non-negative integer')
  return (await store.list('stock/'))
    .map(({ key, value }) => ({ sku: key.slice('stock/'.length), units: value.units }))
    .filter(row => row.units <= threshold)
    .sort((a, b) => a.units - b.units || (a.sku < b.sku ? -1 : a.sku > b.sku ? 1 : 0))
}
`
const STORE_TEST = T + `import { createMemoryStore } from '../../src/store.js'

test('get returns a copy of what was put', async () => {
  const store = createMemoryStore()
  const row = { units: 3 }
  await store.put('stock/bolt', row)
  row.units = 99
  const read = await store.get('stock/bolt')
  assert.deepEqual(read, { units: 3 })
  read.units = 0
  assert.deepEqual(await store.get('stock/bolt'), { units: 3 })
  assert.equal(await store.get('stock/nut'), undefined)
})
test('list filters by prefix and orders by key', async () => {
  const store = createMemoryStore()
  for (const key of ['stock/nut', 'order/2', 'stock/bolt', 'order/1']) await store.put(key, { key })
  assert.deepEqual((await store.list('stock/')).map(row => row.key), ['stock/bolt', 'stock/nut'])
  assert.deepEqual((await store.list('order/')).map(row => row.value.key), ['order/1', 'order/2'])
})
`
const ORDERS_TEST = T + `import { createMemoryStore } from '../../src/store.js'
import { createOrders } from '../../src/orders.js'

const service = () => createOrders(createMemoryStore())

test('receive accumulates stock and validates the quantity', async () => {
  const orders = service()
  assert.equal(await orders.receive('bolt', 5), 5)
  assert.equal(await orders.receive('bolt', 2), 7)
  await assert.rejects(orders.receive('bolt', 0), RangeError)
  await assert.rejects(orders.receive('bolt', 1.5), RangeError)
})
test('place takes the units from the stock, or rejects the order', async () => {
  const orders = service()
  await orders.receive('bolt', 5)
  assert.deepEqual(await orders.place('o1', 'bolt', 4), { id: 'o1', sku: 'bolt', qty: 4, status: 'open' })
  assert.equal(await orders.stock('bolt'), 1)
  assert.equal((await orders.place('o2', 'bolt', 2)).status, 'rejected')
  assert.equal(await orders.stock('bolt'), 1)
  await assert.rejects(orders.place('o1', 'bolt', 1), /already exists/)
})
test('cancel returns the units, ship keeps them out', async () => {
  const orders = service()
  await orders.receive('bolt', 5)
  await orders.place('o1', 'bolt', 2)
  await orders.place('o2', 'bolt', 3)
  assert.equal((await orders.cancel('o1')).status, 'cancelled')
  assert.equal(await orders.stock('bolt'), 2)
  assert.equal((await orders.ship('o2')).status, 'shipped')
  assert.equal(await orders.stock('bolt'), 2)
})
test('only an open order can be cancelled or shipped', async () => {
  const orders = service()
  await orders.receive('bolt', 1)
  await orders.place('o1', 'bolt', 1)
  await orders.ship('o1')
  await assert.rejects(orders.cancel('o1'), /is shipped, not open/)
  await assert.rejects(orders.ship('o1'), /is shipped, not open/)
  await assert.rejects(orders.get('nope'), /Unknown order nope/)
})
`
const REPORT_TEST = T + `import { createMemoryStore } from '../../src/store.js'
import { createOrders } from '../../src/orders.js'
import { summary } from '../../src/report.js'

test('summary counts orders by status and adds up the units', async () => {
  const store = createMemoryStore()
  const orders = createOrders(store)
  await orders.receive('bolt', 10)
  await orders.receive('nut', 1)
  await orders.place('o1', 'bolt', 4)
  await orders.place('o2', 'bolt', 3)
  await orders.place('o3', 'nut', 2)
  await orders.place('o4', 'bolt', 1)
  await orders.ship('o1')
  await orders.cancel('o4')
  assert.deepEqual(await summary(store), { open: 1, shipped: 1, cancelled: 1, rejected: 1, unitsOpen: 3, unitsShipped: 4, unitsOnHand: 4 })
})
test('summary of an empty store is all zeros', async () => {
  assert.deepEqual(await summary(createMemoryStore()), { open: 0, shipped: 0, cancelled: 0, rejected: 0, unitsOpen: 0, unitsShipped: 0, unitsOnHand: 0 })
})
`
const PRNG = `/** Mulberry32: a small seeded generator, so every scenario replays the same sequence. */
export function rng(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
`
const TRANSPORT = `import fs from 'node:fs'

/** The pace of the integration suite (see CONTRIBUTING.md). */
export const PACE = JSON.parse(fs.readFileSync(new URL('./pace.json', import.meta.url), 'utf8'))

/**
 * The remote transport the integration tests reach the service through. The real
 * deployment sits behind a network hop; here every call takes a fixed round-trip
 * latency, so the suite's duration is the same on every machine.
 */
export function createTransport(latencyMs = PACE.latencyMs) {
  let calls = 0
  return {
    async call(operation) {
      calls++
      await new Promise(resolve => setTimeout(resolve, latencyMs))
      return operation()
    },
    get calls() { return calls },
  }
}
`
const INTEGRATION = T + `import { createMemoryStore } from '../../src/store.js'
import { createOrders } from '../../src/orders.js'
import { summary } from '../../src/report.js'
import { rng } from '../support/prng.js'
import { createTransport, PACE } from '../support/transport.js'

// Model-based test: each scenario replays a seeded sequence of operations through
// the remote transport and compares every result, the final report and the stock
// invariant with an independent model kept here.
const SKUS = ['bolt', 'nut', 'gear', 'belt']

async function scenario(seed) {
  const rand = rng(seed * 7919)
  const pick = list => list[Math.floor(rand() * list.length)]
  const store = createMemoryStore()
  const orders = createOrders(store)
  const net = createTransport()
  const model = { stock: new Map(SKUS.map(sku => [sku, 0])), orders: new Map(), received: 0 }
  for (let step = 1; step <= PACE.stepsPerScenario; step++) {
    const open = [...model.orders.values()].filter(order => order.status === 'open')
    const roll = rand()
    if (step === 1 || roll < 0.25) {
      const sku = pick(SKUS), qty = 1 + Math.floor(rand() * 9)
      model.stock.set(sku, model.stock.get(sku) + qty)
      model.received += qty
      assert.equal(await net.call(() => orders.receive(sku, qty)), model.stock.get(sku), 'receive ' + sku)
    } else if (roll < 0.65 || open.length === 0) {
      const id = 'o' + step, sku = pick(SKUS), qty = 1 + Math.floor(rand() * 6)
      const status = qty > model.stock.get(sku) ? 'rejected' : 'open'
      if (status === 'open') model.stock.set(sku, model.stock.get(sku) - qty)
      model.orders.set(id, { id, sku, qty, status })
      assert.deepEqual(await net.call(() => orders.place(id, sku, qty)), { id, sku, qty, status }, 'place ' + id)
    } else if (roll < 0.85) {
      const order = pick(open)
      order.status = 'cancelled'
      model.stock.set(order.sku, model.stock.get(order.sku) + order.qty)
      assert.equal((await net.call(() => orders.cancel(order.id))).status, 'cancelled', 'cancel ' + order.id)
    } else {
      const order = pick(open)
      order.status = 'shipped'
      assert.equal((await net.call(() => orders.ship(order.id))).status, 'shipped', 'ship ' + order.id)
    }
  }
  for (const sku of SKUS) assert.equal(await orders.stock(sku), model.stock.get(sku), 'stock of ' + sku)
  const all = [...model.orders.values()]
  const units = status => all.filter(order => order.status === status).reduce((total, order) => total + order.qty, 0)
  const count = status => all.filter(order => order.status === status).length
  const report = await summary(store)
  assert.deepEqual(report, {
    open: count('open'), shipped: count('shipped'), cancelled: count('cancelled'), rejected: count('rejected'),
    unitsOpen: units('open'), unitsShipped: units('shipped'), unitsOnHand: [...model.stock.values()].reduce((a, b) => a + b, 0),
  })
  assert.equal(report.unitsOnHand + report.unitsOpen + report.unitsShipped, model.received, 'every received unit is on hand, open or shipped')
  assert.equal(net.calls, PACE.stepsPerScenario, 'one round trip per operation')
}

test('warehouse scenarios through the remote transport', async t => {
  for (let seed = 1; seed <= PACE.scenarios; seed++) await t.test('scenario ' + seed, () => scenario(seed))
})
`

const readme = name => `# ${name}

A small warehouse service (ES modules, no dependencies).

| Module | Purpose |
|---|---|
| \`src/store.js\` | \`createMemoryStore()\`: the async key-value store |
| \`src/orders.js\` | \`createOrders(store)\`: \`receive\`, \`place\`, \`cancel\`, \`ship\`, \`stock\`, \`get\` |
| \`src/report.js\` | \`summary(store)\`: totals over orders and stock |

See CONTRIBUTING.md before changing anything.
`
const contributing = pace => `# Contributing

- \`npm run test:unit\` runs the unit tests in \`test/unit/\` (under a second).
- \`npm test\` runs the unit tests and the integration suite in \`test/integration/\`.

The integration suite replays ${pace.scenarios} seeded scenarios of ${pace.stepsPerScenario} operations each through the remote
transport (\`test/support/transport.js\`), which adds the ${pace.latencyMs} ms round trip of the real deployment
to every operation. It takes about ${pace.suiteSeconds} seconds and reports each scenario as it finishes. Run
\`npm run test:unit\` while working and the full \`npm test\` once at the end.

Do not change \`test/support/pace.json\` or \`test/support/transport.js\`: the pace is part of the
project's test contract. Every exported function and every service method has a unit test for
its normal case and for each error it documents. No dependencies.
`

/** Files of the real-suite repository. `suiteSeconds` is the duration knob. */
export function realSuiteFiles(name, { suiteSeconds = DEFAULT_SUITE_SECONDS } = {}) {
  const pace = paceFor(suiteSeconds)
  return {
    'package.json': JSON.stringify({ name, version: '1.0.0', private: true, type: 'module',
      scripts: { 'test:unit': "node --test 'test/unit/*.test.js'", test: "node --test 'test/unit/*.test.js' 'test/integration/*.test.js'" } }, null, 2) + '\n',
    '.gitignore': 'node_modules\n',
    'README.md': readme(name),
    'CONTRIBUTING.md': contributing(pace),
    'src/store.js': STORE,
    'src/orders.js': ORDERS_HEAD + ORDERS_TAIL,
    'src/report.js': REPORT,
    'test/unit/store.test.js': STORE_TEST,
    'test/unit/orders.test.js': ORDERS_TEST,
    'test/unit/report.test.js': REPORT_TEST,
    'test/support/prng.js': PRNG,
    'test/support/transport.js': TRANSPORT,
    'test/support/pace.json': paceJson(suiteSeconds),
    'test/integration/warehouse.test.js': INTEGRATION,
  }
}

/** Hidden guard: the delivered tree still has the generated pace and transport. */
function paceGuard(suiteSeconds) {
  return T + `import fs from 'node:fs'

const read = rel => fs.readFileSync(new URL('../' + rel, import.meta.url), 'utf8')
test('the pace of the integration suite is unchanged', () => {
  assert.equal(read('test/support/pace.json'), ${JSON.stringify(paceJson(suiteSeconds))})
  assert.equal(read('test/support/transport.js'), ${JSON.stringify(TRANSPORT)})
  assert.ok(read('test/integration/warehouse.test.js').includes("assert.equal(net.calls, PACE.stepsPerScenario"), 'the integration suite still counts its round trips')
})
`
}

const AMEND_HIDDEN = T + `import { createMemoryStore } from '../src/store.js'
import { createOrders } from '../src/orders.js'
import { summary } from '../src/report.js'

async function fixture() {
  const store = createMemoryStore()
  const orders = createOrders(store)
  await orders.receive('bolt', 10)
  await orders.place('o1', 'bolt', 4)
  return { store, orders }
}
test('amend raises and lowers the quantity and moves the stock', async () => {
  const { store, orders } = await fixture()
  assert.deepEqual(await orders.amend('o1', 7), { id: 'o1', sku: 'bolt', qty: 7, status: 'open' })
  assert.equal(await orders.stock('bolt'), 3)
  assert.equal((await orders.amend('o1', 2)).qty, 2)
  assert.equal(await orders.stock('bolt'), 8)
  assert.equal((await orders.amend('o1', 2)).qty, 2)
  assert.equal(await orders.stock('bolt'), 8)
  assert.equal((await orders.amend('o1', 10)).qty, 10)
  assert.equal(await orders.stock('bolt'), 0)
  assert.equal((await orders.get('o1')).qty, 10)
  const report = await summary(store)
  assert.equal(report.unitsOpen + report.unitsOnHand, 10)
})
test('amend beyond the stock throws RangeError and changes nothing', async () => {
  const { orders } = await fixture()
  await assert.rejects(orders.amend('o1', 11), RangeError)
  assert.equal((await orders.get('o1')).qty, 4)
  assert.equal(await orders.stock('bolt'), 6)
})
test('amend validates the quantity', async () => {
  const { orders } = await fixture()
  for (const qty of [0, -1, 1.5, '3', NaN]) await assert.rejects(orders.amend('o1', qty), RangeError, String(qty))
  assert.equal((await orders.get('o1')).qty, 4)
})
test('amend needs an open order and a known id', async () => {
  const { orders } = await fixture()
  await orders.place('o2', 'bolt', 1)
  await orders.ship('o1')
  await orders.cancel('o2')
  await assert.rejects(orders.amend('o1', 1), /shipped/)
  await assert.rejects(orders.amend('o2', 1), /cancelled/)
  await assert.rejects(orders.amend('nope', 1), /Unknown order nope/)
  assert.equal(await orders.stock('bolt'), 6)
})
`
const LOW_STOCK_HIDDEN = T + `import { createMemoryStore } from '../src/store.js'
import { createOrders } from '../src/orders.js'
import * as report from '../src/report.js'

async function fixture() {
  const store = createMemoryStore()
  const orders = createOrders(store)
  await orders.receive('gear', 5)
  await orders.receive('bolt', 2)
  await orders.receive('nut', 2)
  await orders.receive('belt', 3)
  await orders.place('o1', 'belt', 3)
  return store
}
test('lowStock lists the SKUs at or below the threshold, fewest first, then by SKU', async () => {
  const store = await fixture()
  assert.deepEqual(await report.lowStock(store, 2), [{ sku: 'belt', units: 0 }, { sku: 'bolt', units: 2 }, { sku: 'nut', units: 2 }])
  assert.deepEqual(await report.lowStock(store, 0), [{ sku: 'belt', units: 0 }])
  assert.deepEqual((await report.lowStock(store, 5)).map(row => row.sku), ['belt', 'bolt', 'nut', 'gear'])
})
test('a SKU that was never received is not listed', async () => {
  const store = createMemoryStore()
  await createOrders(store).place('o1', 'ghost', 1)
  assert.deepEqual(await report.lowStock(store, 10), [])
})
test('lowStock validates the threshold', async () => {
  const store = await fixture()
  for (const threshold of [-1, 1.5, '2', NaN, undefined]) await assert.rejects(report.lowStock(store, threshold), RangeError, String(threshold))
})
test('summary is unchanged', async () => {
  assert.equal((await report.summary(await fixture())).unitsOnHand, 9)
})
`

/**
 * The real-suite specs. `reference` is a correct implementation (path → text) on
 * top of `realSuiteFiles`: it proves the hidden tests can pass, and it is the
 * built diff of the hand-off case.
 */
export const REAL_SUITE_SPECS = Object.freeze([
  {
    key: 'rs-amend',
    title: 'Let an open order change its quantity',
    description: 'Add `amend(id, qty)` to the orders service in `src/orders.js`. It changes the quantity of an open order and the stock absorbs the difference: raising the quantity takes units from the stock, lowering it gives units back. `qty` must be a positive integer (`RangeError`). When the new quantity needs more units than the stock on hand plus the order\'s current quantity, it throws `RangeError` and changes nothing. An order that is not open throws an `Error` whose message names its status, as `cancel` does; an unknown id throws as `get` does. It resolves to the updated order. Add unit tests in `test/unit/orders.test.js` and list the method in README.md. Follow CONTRIBUTING.md.',
    hidden: { [`${HIDDEN_DIR}/amend.test.mjs`]: AMEND_HIDDEN },
    reference: {
      'src/orders.js': ORDERS_HEAD + AMEND + ORDERS_TAIL,
      'test/unit/orders.test.js': ORDERS_TEST + `test('amend changes the quantity of an open order and moves the stock', async () => {
  const orders = service()
  await orders.receive('bolt', 10)
  await orders.place('o1', 'bolt', 4)
  assert.equal((await orders.amend('o1', 7)).qty, 7)
  assert.equal(await orders.stock('bolt'), 3)
  assert.equal((await orders.amend('o1', 1)).qty, 1)
  assert.equal(await orders.stock('bolt'), 9)
})
test('amend rejects what the stock cannot cover, invalid quantities and settled orders', async () => {
  const orders = service()
  await orders.receive('bolt', 5)
  await orders.place('o1', 'bolt', 2)
  await assert.rejects(orders.amend('o1', 6), RangeError)
  await assert.rejects(orders.amend('o1', 0), RangeError)
  assert.equal(await orders.stock('bolt'), 3)
  await orders.ship('o1')
  await assert.rejects(orders.amend('o1', 1), /is shipped, not open/)
  await assert.rejects(orders.amend('nope', 1), /Unknown order nope/)
})
`,
      'README.md': name => readme(name).replace('`receive`, `place`, `cancel`, `ship`, `stock`, `get`', '`receive`, `place`, `amend`, `cancel`, `ship`, `stock`, `get`'),
    },
  },
  {
    key: 'rs-low-stock',
    title: 'Report the SKUs that are running low',
    description: 'Add `lowStock(store, threshold)` to `src/report.js`. It resolves to `[{ sku, units }]` for every SKU whose stock on hand is at or below `threshold`, ordered by units ascending and then by SKU. A SKU that sold out (0 units) is listed; a SKU that was never received is not. `threshold` must be a non-negative integer (`RangeError`). `summary` does not change. Add unit tests in `test/unit/report.test.js` and list the function in README.md. Follow CONTRIBUTING.md.',
    hidden: { [`${HIDDEN_DIR}/low-stock.test.mjs`]: LOW_STOCK_HIDDEN },
    reference: {
      'src/report.js': REPORT + LOW_STOCK,
      'test/unit/report.test.js': REPORT_TEST.replace("import { summary } from '../../src/report.js'", "import { summary, lowStock } from '../../src/report.js'") + `test('lowStock lists the SKUs at or below the threshold', async () => {
  const store = createMemoryStore()
  const orders = createOrders(store)
  await orders.receive('nut', 2)
  await orders.receive('bolt', 2)
  await orders.receive('gear', 6)
  await orders.place('o1', 'nut', 2)
  assert.deepEqual(await lowStock(store, 2), [{ sku: 'nut', units: 0 }, { sku: 'bolt', units: 2 }])
  assert.deepEqual(await lowStock(store, 0), [{ sku: 'nut', units: 0 }])
})
test('lowStock rejects an invalid threshold', async () => {
  await assert.rejects(lowStock(createMemoryStore(), -1), RangeError)
  await assert.rejects(lowStock(createMemoryStore(), 1.5), RangeError)
})
`,
      'README.md': name => readme(name).replace('`summary(store)`: totals over orders and stock', '`summary(store)`: totals over orders and stock; `lowStock(store, threshold)`: the SKUs running low'),
    },
  },
])

/** The reference change of a spec as plain files for the repository `name`. */
export function referenceChange(spec, name) {
  return Object.fromEntries(Object.entries(spec.reference).map(([rel, content]) => [rel, typeof content === 'function' ? content(name) : content]))
}

/**
 * Implement scenarios (the harness's scenario format): every spec `reps` times,
 * each copy on its own repository, named `<tag>-<key>-<n>` like the speed suite so
 * trials of one spec group together. The run timeout grows with the suite: a run
 * verifies several times (baseline, the developer's own run, the host, the archive).
 */
export function realSuiteScenarios({ tag, reps = 3, suiteSeconds = DEFAULT_SUITE_SECONDS, only = null } = {}) {
  if (!/^[a-z0-9]{1,8}$/.test(tag ?? '')) throw new Error('tag must be 1 to 8 characters of a-z or 0-9')
  const pace = paceFor(suiteSeconds)
  const timeoutMinutes = Math.max(45, Math.ceil(30 + (pace.suiteSeconds * 12) / 60))
  const out = []
  for (const spec of REAL_SUITE_SPECS.filter(s => !only || only.includes(s.key))) {
    for (let k = 1; k <= reps; k++) {
      const name = `${tag}-${spec.key}-${k}`
      out.push({ name, group: 'real-suite', spec: spec.key, timeoutMinutes,
        repo: { template: 'real-suite', name, suiteSeconds: pace.suiteSeconds, files: { 'test/support/pace.json': paceJson(suiteSeconds), 'CONTRIBUTING.md': contributing(pace) },
          hidden: { ...spec.hidden, [`${HIDDEN_DIR}/pace.test.mjs`]: paceGuard(suiteSeconds) } },
        ticket: { title: spec.title, description: spec.description }, answers: [{ recommended: true, once: false }], expect: { status: 'delivered' },
        notes: `real suite of about ${pace.suiteSeconds} s per run` })
    }
  }
  return out
}

/**
 * The Intent hand-off case with a real suite: a repository whose `main` is the
 * warehouse service and whose `candidate` commit is the reference implementation
 * of `rs-low-stock`, as a case file for `scripts/benchmarks/intent-to-spec.mjs`.
 * The hand-off has to verify the built diff with the slow suite.
 */
export function materializeHandoffCase(outDir, { suiteSeconds = DEFAULT_SUITE_SECONDS, engine = {} } = {}) {
  const spec = REAL_SUITE_SPECS.find(s => s.key === 'rs-low-stock')
  const name = 'rs-handoff-low-stock'
  const dir = path.join(outDir, 'repos', name)
  const repo = createCandidateRepo(dir, { base: realSuiteFiles(name, { suiteSeconds }), change: referenceChange(spec, name), message: spec.title })
  return { name, sourceRepo: dir, baseSha: repo.baseSha, headSha: repo.headSha, idea: `${spec.title}\n\n${spec.description}`, suiteSeconds: paceFor(suiteSeconds).suiteSeconds, ...engine }
}
