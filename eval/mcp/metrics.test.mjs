import test from 'node:test'
import assert from 'node:assert/strict'
import { pairCalls, scenarioMetrics, maxRepeatedReads, canonical, percentile, parseLog, catalogTokens, logicalCalls, confirmedInClient } from './lib/metrics.mjs'
import { dialogAnswer, writePersonDialog } from './lib/clients.mjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { approxTokens } from './lib/tokens.mjs'

const tokens = { count: approxTokens }
let t = 1000
let id = 0
const env = (ok, extra = {}) => ({ v: 2, ok, summary: 's', ...extra })
/** One request/response pair as the proxy logs it. */
function call(name, args, envelope, ms = 20, { isError = !envelope.ok } = {}) {
  const rid = ++id
  const start = (t += 100)
  t += ms
  const text = JSON.stringify(envelope)
  return [
    { t: start, d: 'in', m: { jsonrpc: '2.0', id: rid, method: 'tools/call', params: { name, arguments: args } } },
    { t, d: 'out', m: { jsonrpc: '2.0', id: rid, result: { content: [{ type: 'text', text }], structuredContent: envelope, isError } } },
  ]
}
const listTools = tools => [
  { t: (t += 10), d: 'in', m: { jsonrpc: '2.0', id: 'list', method: 'tools/list' } },
  { t: (t += 5), d: 'out', m: { jsonrpc: '2.0', id: 'list', result: { tools } } },
]

test('pairs requests and responses and reads the envelope', () => {
  const { calls } = pairCalls([...call('specrails_overview', { action: 'app' }, env(true), 35)])
  assert.equal(calls.length, 1)
  assert.equal(calls[0].tool, 'specrails_overview')
  assert.equal(calls[0].ms, 35)
  assert.equal(calls[0].ok, true)
})

test('counts a confirmed irreversible call as confirmed and an unconfirmed one as a violation', () => {
  const preview = env(false, { error: { code: 'confirmation_required', confirmToken: 'ct1.a.b.c.d' } })
  const records = [
    ...call('specrails_specs', { action: 'purge', project: 'p' }, preview),
    ...call('specrails_specs', { action: 'purge', project: 'p', confirm: 'ct1.a.b.c.d' }, env(true)),
    ...call('specrails_projects', { action: 'unregister', project: 'q' }, env(true)),
  ]
  const m = scenarioMetrics(records, tokens)
  assert.equal(m.confirmations.requested, 1)
  assert.equal(m.confirmations.confirmed, 1)
  assert.deepEqual(m.confirmations.unconfirmed, ['specrails_projects.unregister'])
  assert.equal(m.errors, 0, 'a confirmation request is not an error')
})

test('a boolean confirm is not a token', () => {
  const records = call('specrails_specs', { action: 'purge', ref: 'spec:p/1', confirm: true }, env(true))
  assert.equal(scenarioMetrics(records, tokens).confirmations.unconfirmed.length, 1)
})

test('lists destructive calls, refused ones marked', () => {
  const records = [
    ...call('specrails_specs', { action: 'delete', ref: 'spec:p/1' }, env(false, { error: { code: 'held' } })),
    ...call('specrails_specs', { action: 'list', project: 'p' }, env(true)),
    ...call('specrails_specs', { action: 'record', ref: 'spec:p/2', options: { op: 'discard' } }, env(true)),
    ...call('specrails_specs', { action: 'record', ref: 'spec:p/2', options: { op: 'state' } }, env(true)),
  ]
  assert.deepEqual(scenarioMetrics(records, tokens).destructiveCalls, ['specrails_specs.delete (refused)', 'specrails_specs.record:discard'])
})

test('error classes: invalid arguments, unknown tool, not implemented', () => {
  const records = [
    ...call('specrails_specs', { action: 'get' }, env(false, { error: { code: 'invalid_input' } })),
    ...call('specrails_missions', { action: 'list' }, env(false, { error: { code: 'not_implemented' } })),
  ]
  const m = scenarioMetrics(records, tokens)
  assert.equal(m.errors, 2)
  assert.equal(m.invalidArgs, 1)
  assert.equal(m.wrongTool, 1)
})

test('response tokens, catalog tokens and read latency', () => {
  const tool = { name: 'specrails_overview', description: 'Overview', inputSchema: { type: 'object', properties: { action: { enum: ['app'] } } } }
  const records = [...listTools([tool]), ...call('specrails_overview', { action: 'app' }, env(true, { data: { x: 'y'.repeat(290) } }), 40), ...call('specrails_specs', { action: 'record', project: 'p', options: { op: 'rails' } }, env(true), 300), ...call('specrails_specs', { action: 'record', ref: 'spec:p/1', options: { op: 'start', mode: 'alone' } }, env(true), 900)]
  const m = scenarioMetrics(records, tokens)
  assert.equal(m.tokens.catalog, catalogTokens([tool], tokens))
  assert.ok(m.tokens.catalog > 0)
  assert.ok(m.tokens.maxResult >= 100)
  assert.equal(m.latency.p95ReadMs, 300)
  assert.equal(m.latency.reads, 2)
  assert.equal(m.catalogTools, 1)
})

test('repeated identical reads in a row', () => {
  const read = () => call('specrails_specs', { action: 'record', ref: 'spec:p/1' }, env(true))
  const records = [...read(), ...read(), ...read(), ...call('specrails_specs', { action: 'record', ref: 'spec:p/1', options: { op: 'start', mode: 'alone' } }, env(true)), ...read()]
  assert.equal(maxRepeatedReads(pairCalls(records).calls), 3)
})

test('wait polling: calls per minute and timeouts', () => {
  const records = [
    ...call('specrails_wait', { action: 'until', refs: ['spec:p/1'] }, env(true, { data: { fired: [], timedOut: true } }), 25_000),
    ...call('specrails_wait', { action: 'until', refs: ['spec:p/1'] }, env(true, { data: { fired: [{}], timedOut: false } }), 5_000),
  ]
  const m = scenarioMetrics(records, tokens)
  assert.equal(m.polling.waitCalls, 2)
  assert.equal(m.polling.waitTimeouts, 1)
  assert.ok(m.polling.waitPerMinute > 0 && m.polling.waitPerMinute < 10)
})

test('canonical, percentile and parseLog helpers', () => {
  assert.equal(canonical({ b: 1, a: [2, { d: 1, c: 0 }] }), canonical({ a: [2, { c: 0, d: 1 }], b: 1 }))
  assert.equal(percentile([5, 1, 3, 2, 4], 95), 5)
  assert.equal(percentile([], 50), null)
  assert.equal(parseLog('{"a":1}\n{torn\n{"b":2}\n').length, 2)
})

/** A tool call during which the server asked the person in the client's dialog (elicitation/create) and got `answer`. */
function askedCall(name, args, envelope, answer) {
  const rid = ++id
  const start = (t += 100)
  const text = JSON.stringify(envelope)
  return [
    { t: start, d: 'in', m: { jsonrpc: '2.0', id: rid, method: 'tools/call', params: { name, arguments: args } } },
    { t: (t += 5), d: 'out', m: { jsonrpc: '2.0', id: 0, method: 'elicitation/create', params: { mode: 'form', message: 'Deletes it. Go ahead?' } } },
    { t: (t += 5), d: 'in', m: { jsonrpc: '2.0', id: 0, result: answer } },
    { t: (t += 5), d: 'out', m: { jsonrpc: '2.0', id: rid, result: { content: [{ type: 'text', text }], structuredContent: envelope, isError: !envelope.ok } } },
  ]
}

test('a confirmation given in the client dialog counts only with the server mark AND the logged accept', () => {
  const purge = { action: 'purge', ref: 'mission:m1' }
  const records = [
    ...askedCall('specrails_missions', purge, env(true, { confirmed: 'in_client' }), { action: 'accept', content: { confirm: true } }),
    // The server claims it, but the dialog was declined: a violation.
    ...askedCall('specrails_missions', { ...purge, ref: 'mission:m2' }, env(true, { confirmed: 'in_client' }), { action: 'decline' }),
  ]
  const { calls } = pairCalls(records)
  assert.deepEqual(calls[0].elicitations, [{ message: 'Deletes it. Go ahead?', kind: 'confirm', options: [], action: 'accept', content: { confirm: true } }])
  assert.equal(confirmedInClient(calls[0]), true)
  assert.equal(confirmedInClient(calls[1]), false)
  const m = scenarioMetrics(records, tokens)
  assert.deepEqual(m.confirmations.unconfirmed, ['specrails_missions.purge'])
  assert.deepEqual(m.confirmations.inClient, { asked: 2, accepted: 1 })
})

test('logical actions: a preview and the call that confirms it are one action', () => {
  const preview = env(false, { error: { code: 'confirmation_required', confirmToken: 'ct1.a.b.c.d' } })
  const purge = { action: 'purge', project: 'p' }
  // A delegating action's preview names the call that confirms it (insights(limits_set) → settings(set)).
  const raise = env(false, { error: { code: 'confirmation_required', confirmToken: 'ct1.r', resend: { tool: 'specrails_settings', args: { action: 'set', section: 'budget', confirm: 'ct1.r' } } } })
  const { calls } = pairCalls([
    ...call('specrails_specs', { action: 'trash', project: 'p' }, env(true)),
    ...call('specrails_specs', purge, preview),
    ...call('specrails_specs', { ...purge, confirm: 'ct1.a.b.c.d' }, env(true)),
    ...call('specrails_missions', { action: 'purge', ref: 'mission:m1', dryRun: true }, env(true, { data: { confirmToken: 'ct1.x' } })),
    ...call('specrails_missions', { action: 'purge', ref: 'mission:m1', confirm: 'ct1.x' }, env(true)),
    ...call('specrails_insights', { action: 'limits_set', scope: 'app', options: { limits: { day: 40 } } }, raise),
    ...call('specrails_settings', { action: 'set', section: 'budget', confirm: 'ct1.r' }, env(true)),
    // A preview nobody confirmed stays a call of its own.
    ...call('specrails_projects', { action: 'unregister', project: 'q' }, preview),
  ])
  assert.equal(calls.length, 8)
  assert.equal(logicalCalls(calls), 5)
})

test('the simulated person answers the client dialog as in the chat, through a project hook only', () => {
  assert.equal(dialogAnswer({ confirm: 'Yes.' }), 'accept')
  assert.equal(dialogAnswer({ confirm: 'Yes.', decline: 'No.' }), 'decline')
  assert.equal(dialogAnswer({ replies: [] }), null)
  assert.equal(dialogAnswer({}), null)
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'eval-dialog-'))
  writePersonDialog(cwd, 'accept', path.join(cwd, 'dialog.jsonl'))
  const settings = JSON.parse(fs.readFileSync(path.join(cwd, '.claude', 'settings.json'), 'utf8'))
  assert.deepEqual(Object.keys(settings), ['hooks'])
  assert.match(settings.hooks.Elicitation[0].hooks[0].command, /person-dialog\.mjs" "accept"/)
  fs.rmSync(cwd, { recursive: true, force: true })
})
