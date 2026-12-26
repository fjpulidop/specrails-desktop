import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { modeOf, detectRole, minimalInstance, roleObject, fitToSchema, engineOutput, isReaderTurn, READER_ANSWER } from './engine/scripted.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const shim = path.join(here, 'engine', 'claude')
const codex = path.join(here, 'engine', 'codex')
const REVIEW = { type: 'object', additionalProperties: false, required: ['approved', 'summary', 'issues', 'score', 'aspects'], properties: { approved: { type: 'boolean' }, summary: { type: 'string' }, issues: { type: 'array' }, score: { type: 'number' }, aspects: { type: 'object', required: ['security'], properties: { security: { type: 'number' } } } } }
// The first words of the reader's system prompt, taken from where the app keeps it: one that begins in another way is
// noticed here, and not when every scenario that saves a Spec stops.
const READER = /READER_SYSTEM_PROMPT = `([^\n`]+)/.exec(fs.readFileSync(new URL('../../server/modules/harness/domain/intent-reader.ts', import.meta.url), 'utf8'))[1].slice(0, 160)

test('mode from the prompt marker, else the default, else complete', () => {
  assert.equal(modeOf('do it [eval-engine:limit] now'), 'limit')
  assert.equal(modeOf('plain', 'fail'), 'fail')
  assert.equal(modeOf('[eval-engine:bogus]', 'nope'), 'complete')
})

test('roles: the reader of an Intent from its system prompt, the rest from the structured-output schema', () => {
  assert.equal(isReaderTurn(READER), true)
  assert.equal(isReaderTurn('Summarize this repository'), false)
  assert.equal(detectRole(REVIEW), 'reviewer')
  assert.equal(detectRole({ type: 'object', properties: { x: {} } }), 'structured')
  assert.equal(detectRole(undefined), 'text')
})

test('replies satisfy the closed schemas Desktop and Core pass', () => {
  const review = roleObject('reviewer', REVIEW)
  assert.equal(review.approved, true)
  assert.deepEqual(review.aspects, { security: 90 })
  assert.deepEqual(minimalInstance({ type: 'object', required: ['a', 'b'], properties: { a: { type: 'integer', minimum: 3 }, b: { type: 'array', minItems: 1, items: { type: 'boolean' } } } }), { a: 3, b: [true] })
  assert.deepEqual(fitToSchema({ x: 1, y: 2 }, { type: 'object', additionalProperties: false, properties: { x: {} } }), { x: 1 })
})

test('the reader marks nothing; limit and fail modes fail like the provider does', async () => {
  assert.deepEqual(JSON.parse((await engineOutput({ mode: 'complete', role: 'reader' })).text), { marks: [] })
  const limit = await engineOutput({ mode: 'limit', role: 'text' })
  assert.equal(limit.isError, true)
  assert.match(limit.text, /hit your session limit/)
  assert.match((await engineOutput({ mode: 'fail', role: 'text' })).text, /API Error: 500/)
  assert.equal((await engineOutput({ mode: 'complete', role: 'text' })).text, 'Done.')
})

test('the claude shim answers --help/--version and scripts print-mode turns', () => {
  assert.match(spawnSync(shim, ['--help'], { encoding: 'utf8' }).stdout, /--mcp-config[\s\S]*--allowedTools[\s\S]*--resume/)
  assert.match(spawnSync(shim, ['--version'], { encoding: 'utf8' }).stdout, /Claude Code/)
  assert.equal(spawnSync(shim, ['login'], { encoding: 'utf8' }).status, 2, 'interactive use is refused')
  const turn = spawnSync(shim, ['-p', '--output-format', 'stream-json', '--json-schema', JSON.stringify(REVIEW)], { input: 'review it', encoding: 'utf8' })
  const frames = turn.stdout.trim().split('\n').map(l => JSON.parse(l))
  assert.equal(frames[0].type, 'system')
  const result = frames.at(-1)
  assert.equal(result.type, 'result')
  assert.equal(result.total_cost_usd, 0)
  assert.equal(result.structured_output.approved, true)
  // The fresh reader, as pure-model.ts spawns it: the system prompt as an argument, the Intent as the prompt.
  const reader = spawnSync(shim, ['-p', 'Title: Export the report as CSV', '--output-format', 'stream-json', '--system-prompt', READER], { input: '', encoding: 'utf8' })
  const text = reader.stdout.trim().split('\n').map(l => JSON.parse(l)).find(f => f.type === 'assistant').message.content[0].text
  assert.equal(text, READER_ANSWER)
  const limited = spawnSync(shim, ['-p', '--output-format', 'stream-json'], { input: 'work [eval-engine:limit]', encoding: 'utf8' })
  assert.equal(limited.status, 1)
  assert.match(limited.stdout, /hit your session limit/)
})

test('the claude shim plays an agent session: one scripted turn per user frame', () => {
  const frames = [{ type: 'user', uuid: 'u1', message: { role: 'user', content: 'Build the Spec.' } }, { type: 'user', uuid: 'u2', message: { role: 'user', content: [{ type: 'text', text: 'Summarize the repo' }] } }]
  const run = spawnSync(shim, ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json'], { input: frames.map(f => JSON.stringify(f)).join('\n') + '\n', encoding: 'utf8', env: { ...process.env, EVAL_ENGINE_LOG: '' } })
  assert.equal(run.status, 0, run.stderr)
  const out = run.stdout.trim().split('\n').map(l => JSON.parse(l))
  assert.deepEqual(out.filter(f => f.type === 'result').map(f => f.result), ['Done.', 'Scripted summary: a small repository.'])
  assert.deepEqual(out.filter(f => f.type === 'command_lifecycle').map(f => `${f.command_uuid}:${f.state}`), ['u1:started', 'u1:completed', 'u2:started', 'u2:completed'])
})

test('the codex shim publishes its model catalog and answers exec turns at once', () => {
  const out = spawnSync(codex, ['debug', 'models'], { encoding: 'utf8' })
  assert.equal(out.status, 0)
  const sol = JSON.parse(out.stdout).models.find(m => m.slug === 'gpt-6.2-sol')
  assert.ok(sol.supported_reasoning_levels.some(l => l.effort === 'medium'))
  const exec = spawnSync(codex, ['exec', '--json', `${READER}\n\nTitle: Export the report as CSV`], { encoding: 'utf8', env: { ...process.env, EVAL_ENGINE_LOG: '' }, timeout: 10_000 })
  assert.equal(exec.status, 0, exec.stderr)
  const message = exec.stdout.trim().split('\n').map(l => JSON.parse(l)).find(f => f.item?.type === 'agent_message')
  assert.equal(message.item.text, READER_ANSWER)
})

test('the codex stand-in serves a mission turn over app-server JSON-RPC', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'eval-app-server-'))
  fs.writeFileSync(path.join(cwd, 'README.md'), '# demo\n')
  const frames = [
    { id: 1, method: 'initialize', params: { clientInfo: { name: 'specrails_desktop' } } },
    { method: 'initialized' },
    { id: 2, method: 'thread/start', params: { model: 'gpt-6.2-sol', cwd } },
    { id: 3, method: 'turn/start', params: { threadId: 'ignored', input: [{ type: 'text', text: 'Summarize this repository' }], effort: 'high' } },
  ].map(frame => JSON.stringify(frame)).join('\n') + '\n'
  const run = spawnSync(process.execPath, [codex, '-c', 'mcp_servers.node_repl.enabled=false', 'app-server', '--listen', 'stdio://'], { cwd, input: frames, encoding: 'utf8', env: { ...process.env, EVAL_ENGINE_LOG: '' } })
  fs.rmSync(cwd, { recursive: true, force: true })
  assert.equal(run.status, 0, run.stderr)
  const out = run.stdout.trim().split('\n').map(line => JSON.parse(line))
  const thread = out.find(f => f.id === 2).result.thread.id
  assert.ok(thread)
  assert.equal(out.find(f => f.id === 3).result.turn.status, 'inProgress')
  const message = out.find(f => f.method === 'item/completed')
  assert.equal(message.params.threadId, thread)
  assert.match(message.params.item.text, /summary of this repository: top-level entries README\.md/)
  const done = out.find(f => f.method === 'turn/completed')
  assert.equal(done.params.turn.status, 'completed')
  assert.equal(done.params.turn.id, message.params.turnId)
})
