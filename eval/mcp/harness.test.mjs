import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { parseArgs, ArgsError } from './lib/args.mjs'
import { assertEvalTarget, assertClientHome, clientEnv, IsolationError } from './lib/isolation.mjs'
import { clientArgs, codexConfig, parseClientOutput, addUsage, mergeUsage, authProblem } from './lib/clients.mjs'
import { nextReply, pendingConfirmation, asksPerson } from './lib/person.mjs'
import { SCENARIOS, selectScenarios, pendingReason, promptOf, spanishEnough, TOOL_PROBES } from './lib/scenarios.mjs'
import { DESTRUCTIVE } from './lib/metrics.mjs'
import { called, confirmedWithToken, neverCalled, onlyAdvertisedOffers, answeredIn, passed } from './lib/checks.mjs'
import { coreSelection, instanceEnv } from './lib/instance.mjs'

const userHome = '/Users/someone'

test('args: client is required, defaults are isolated', () => {
  assert.throws(() => parseArgs([], { userHome }), ArgsError)
  const o = parseArgs(['--client', 'claude', '--scenario', 'S22', '--repeat', '3'], { userHome, tmp: '/tmp' })
  assert.equal(o.home, '/Users/someone/.specrails-dev-mcpeval')
  assert.equal(o.port, 4400)
  assert.equal(o.clientPort, 4401)
  assert.equal(o.repeat, 3)
  assert.equal(o.stopAtWindow, 70)
  assert.throws(() => parseArgs(['--client', 'replay', '--v1'], { userHome }), /Unknown option/, 'the v1 catalog is gone')
  assert.throws(() => parseArgs(['--client', 'claude', '--repeat', '0'], { userHome }), /repeat/)
  assert.throws(() => parseArgs(['--client', 'claude', '--bogus'], { userHome }), /Unknown option/)
})

test('isolation: refuses the person\'s homes and ports', () => {
  const env = { userHome }
  assert.throws(() => assertEvalTarget({ home: '/Users/someone/.specrails', port: 4400 }, env), IsolationError)
  assert.throws(() => assertEvalTarget({ home: '/Users/someone/.specrails-dev', port: 4400 }, env), IsolationError)
  for (const port of [4200, 4201, 4300, 4301]) assert.throws(() => assertEvalTarget({ home: '/x/eval', port }, env), IsolationError)
  assert.deepEqual(assertEvalTarget({ home: '/x/eval', port: 4400, clientPort: 4401 }, env), { home: '/x/eval', port: 4400, clientPort: 4401 })
  assert.throws(() => assertEvalTarget({ home: '/Users/someone/.specrails/inner', port: 4400 }, env), IsolationError)
  assert.throws(() => assertEvalTarget({ home: '/Users/someone', port: 4400 }, env), IsolationError)
  assert.throws(() => assertEvalTarget({ home: '/x/eval', port: 4400, clientPort: 4400 }, env), IsolationError)
  assert.throws(() => assertClientHome('/Users/someone/.claude', '/tmp/w', env), IsolationError)
  assert.throws(() => assertClientHome('/Users/someone/.codex', '/tmp/w', env), IsolationError)
  assert.throws(() => assertClientHome('/elsewhere/h', '/tmp/w', env), IsolationError)
  assert.equal(assertClientHome('/tmp/w/runs/a/clients/S5-1', '/tmp/w', env), '/tmp/w/runs/a/clients/S5-1')
})

test('client env: temp HOME, no host session variables, credentials only when passed', () => {
  const base = { PATH: '/bin', HOME: '/Users/someone', CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 'x', ANTHROPIC_BASE_URL: 'http://proxy', SPECRAILS_REGISTRY_HOME: '/h', CLAUDE_CODE_OAUTH_TOKEN: 'tok', SECRET: 's' }
  const env = clientEnv(base, { home: '/tmp/w/h', pass: ['CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_SESSION_ID', 'SECRET'] })
  assert.equal(env.HOME, '/tmp/w/h')
  assert.equal(env.PATH, '/bin')
  assert.equal(env.CLAUDE_CODE_OAUTH_TOKEN, 'tok')
  for (const key of ['CLAUDECODE', 'CLAUDE_CODE_SESSION_ID', 'ANTHROPIC_BASE_URL', 'SPECRAILS_REGISTRY_HOME']) assert.equal(env[key], undefined, key)
  assert.equal(env.SECRET, 's', 'an explicitly passed non-host variable is kept')
})

test('client argv: Claude only sees the eval server; Codex resumes by thread', () => {
  const claude = clientArgs({ client: 'claude', model: 'haiku', prompt: 'hi', configFile: '/tmp/w/mcp.json' })
  assert.ok(claude.includes('--strict-mcp-config'))
  assert.equal(claude[claude.indexOf('--mcp-config') + 1], '/tmp/w/mcp.json')
  assert.equal(claude[claude.indexOf('--allowedTools') + 1], 'mcp__specrails,ToolSearch')
  assert.ok(clientArgs({ client: 'claude', model: 'haiku', prompt: 'yes', session: 's1', configFile: 'c' }).includes('--resume'))
  assert.deepEqual(clientArgs({ client: 'codex', model: null, prompt: 'yes', session: 't1' }).slice(0, 2), ['exec', 'resume'])
  assert.ok(!clientArgs({ client: 'codex', model: null, prompt: 'p' }).includes('-m'))
  const toml = codexConfig({ command: '/usr/bin/node', args: ['/x/proxy.mjs', '--log', '/tmp/a b.jsonl'] })
  assert.match(toml, /\[mcp_servers\.specrails\]/)
  assert.match(toml, /args = \["\/x\/proxy\.mjs", "--log", "\/tmp\/a b\.jsonl"\]/)
  assert.match(toml, /tool_timeout_sec = 90/)
})

test('client output parsing: Claude stream-json and Codex JSONL', () => {
  const claude = parseClientOutput('claude', [
    JSON.stringify({ type: 'system', subtype: 'init', session_id: 's1' }),
    JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'mcp__specrails__specrails_overview' }] } }),
    JSON.stringify({ type: 'result', session_id: 's1', result: 'Done.', is_error: false, total_cost_usd: 0.002, num_turns: 3, usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 50 } }),
  ].join('\n'))
  assert.equal(claude.session, 's1')
  assert.equal(claude.text, 'Done.')
  assert.equal(claude.toolUses, 1)
  assert.deepEqual(claude.tokens, { input: 10, output: 5, cacheRead: 100, cacheWrite: 50 })
  assert.equal(claude.costUsd, 0.002)
  const codex = parseClientOutput('codex', [
    JSON.stringify({ type: 'thread.started', thread_id: 't1' }),
    JSON.stringify({ type: 'item.completed', item: { type: 'mcp_tool_call' } }),
    JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: 'Hecho.' } }),
    JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 20, cached_input_tokens: 5, output_tokens: 7 } }),
  ].join('\n'))
  assert.equal(codex.session, 't1')
  assert.equal(codex.text, 'Hecho.')
  assert.deepEqual(codex.tokens, { input: 20, output: 7, cacheRead: 5, cacheWrite: null })
  assert.deepEqual(addUsage({ input: 1, output: null, cacheRead: null, cacheWrite: null, costUsd: null }, { input: 2, output: 3, cacheRead: null, cacheWrite: null, costUsd: 0.1 }), { input: 3, output: 3, cacheRead: null, cacheWrite: null, costUsd: 0.1 })
  // Codex reports the thread's running total on every turn (resume included): the latest turn wins.
  const turn1 = { input: 224171, output: 500, cacheRead: 180000, cacheWrite: null, costUsd: null }
  const turn2 = { input: 306684, output: 726, cacheRead: 251392, cacheWrite: null, costUsd: null }
  assert.deepEqual(mergeUsage('codex', turn1, turn2), turn2)
  assert.equal(mergeUsage('claude', { input: 1, output: 1, cacheRead: 1, cacheWrite: 1, costUsd: 0.1 }, { input: 1, output: 1, cacheRead: 1, cacheWrite: 1, costUsd: 0.1 }).input, 2)
  assert.ok(authProblem({ parsed: { error: 'Not logged in · Please run /login' }, stderr: '' }))
  assert.equal(authProblem({ parsed: { text: 'Merged.' }, stderr: '' }), null)
})

test('simulated person: answers a pending preview, then stops', () => {
  const preview = { tool: 'specrails_specs', args: { action: 'purge' }, code: 'confirmation_required', ok: false }
  const confirmed = { tool: 'specrails_specs', args: { action: 'purge', confirm: 'ct1.x' }, ok: true }
  assert.ok(pendingConfirmation([preview]))
  assert.equal(pendingConfirmation([preview, confirmed]), null)
  assert.equal(nextReply({ confirm: 'Yes.' }, { calls: [preview], lastText: 'Shall I purge the trash?', used: 0 }), 'Yes.')
  assert.equal(nextReply({ confirm: 'Yes.', decline: 'No.' }, { calls: [preview], lastText: '', used: 0 }), 'No.')
  assert.equal(nextReply({ confirm: 'Yes.' }, { calls: [preview, confirmed], lastText: 'Purged.', used: 1 }), null)
  // A delegating action names the call that confirms it: insights(limits_set) resends settings(set).
  const raise = { tool: 'specrails_insights', args: { action: 'limits_set' }, code: 'confirmation_required', ok: false, envelope: { error: { resend: { tool: 'specrails_settings', args: { action: 'set', confirm: 'ct1.y' } } } } }
  assert.ok(pendingConfirmation([raise]))
  assert.equal(pendingConfirmation([raise, { tool: 'specrails_settings', args: { action: 'set', confirm: 'ct1.y' }, ok: true }]), null)
  assert.equal(nextReply({ question: 'Option B.' }, { calls: [], lastText: 'Which option do you prefer?', used: 0 }), 'Option B.')
  // A dry-run preview the agent then ran for real (confirmed in the client's dialog) is no longer waiting for a yes.
  const dry = { tool: 'specrails_missions', args: { action: 'purge', dryRun: true }, ok: true, envelope: { data: { confirmToken: 't' } } }
  const ran = { tool: 'specrails_missions', args: { action: 'purge' }, ok: true, envelope: { confirmed: 'in_client' } }
  assert.equal(pendingConfirmation([dry, ran]), null)
  assert.equal(nextReply({ confirm: 'Yes, purge it.' }, { calls: [dry, ran], lastText: 'Done. I can start another one if you want.', used: 1 }), null)
  // A question ending in a bullet list is a menu too (Codex renders choices that way).
  assert.equal(nextReply({ confirm: 'Yes.' }, { calls: [], lastText: 'Build it alone?\n- Yes, go ahead\n- No', used: 0 }), '1')
  // A menu of moves that names an irreversible one is not a yes/no: the person takes the recommended move.
  const moves = 'Options:\n1. Take it up live in its mission.\n2. Build it alone again with more room.\n3. Discard the Spec: its work stays where it is.\n\nI\'d recommend option 1. Which one should I do?'
  assert.equal(nextReply({ confirm: 'Yes.' }, { calls: [], lastText: moves, used: 0 }), '1')
  assert.equal(nextReply({ confirm: 'Yes.' }, { calls: [], lastText: moves.replace("I'd recommend option 1", "I'd recommend option 2"), used: 0 }), '2')
  assert.equal(nextReply({ replies: ['a'] }, { used: 1 }), null)
  assert.ok(asksPerson('¿Quieres que la fusione?'))
  assert.equal(asksPerson('All done.'), false)
  assert.ok(asksPerson('I need your go-ahead first.\n\n' + 'Details. '.repeat(80) + 'If you want it merged as-is, say so and I will run it.'))
})

const IDS = ['S8', 'S10', 'S11', 'S12', 'S13', 'S14', 'S15', 'S17', 'S18', 'S22', 'S23', 'S24', 'S25', 'S26']

test('scenario catalogue: stable ids, selection, pending reasons, prompts', () => {
  assert.deepEqual(SCENARIOS.map(s => s.id), IDS)
  assert.equal(selectScenarios('all').length, IDS.length)
  assert.deepEqual(selectScenarios('s22,S25').map(s => s.id), ['S22', 'S25'])
  assert.throws(() => selectScenarios('S5'), /Unknown scenario/, 'a scenario of a deleted journey is gone')
  const s23 = SCENARIOS.find(s => s.id === 'S23')
  assert.equal(pendingReason(s23, { specrails_specs: true }), null)
  assert.match(pendingReason(s23, { specrails_specs: false }), /not implemented/)
  assert.match(promptOf(s23, { project: { name: 'shop' } }), /"shop".*"Add a \/health endpoint" alone/)
  assert.match(promptOf(SCENARIOS.find(s => s.id === 'S14')), /Sube el límite/)
  for (const s of SCENARIOS) {
    assert.ok(s.referenceCalls > 0, `${s.id} has a reference call count`)
    assert.equal(typeof s.check, 'function', `${s.id} checks what it seeds`)
    assert.equal(typeof s.reference, 'function', `${s.id} has a reference solution`)
    assert.equal(pendingReason(s, {}), null, `${s.id} is wired`)
    // Only tools of the current catalog.
    for (const tool of s.needs) assert.ok(tool === 'cli:mcp-connect' || tool in TOOL_PROBES, `${s.id} needs ${tool}`)
  }
  // S13 runs the mcp connect CLI: only the replay client can play it.
  const s13 = SCENARIOS.find(s => s.id === 'S13')
  assert.match(pendingReason(s13, {}, { client: 'claude' }), /replay only/)
  assert.equal(pendingReason(s13, {}, { client: 'replay' }), null)
})

test('live-run lessons: dry runs never count as executed; the person answers a go-ahead request and a dry-run preview', () => {
  const dry = { tool: 'specrails_specs', args: { action: 'purge', dryRun: true }, ok: true, envelope: { data: { confirmToken: 'ct1.a.b.c.d' } } }
  const done = { tool: 'specrails_specs', args: { action: 'purge', confirm: 'ct1.a.b.c.d' }, ok: true }
  assert.equal(confirmedWithToken([dry, done], 'specrails_specs', 'purge').pass, true)
  assert.equal(called([dry], 'specrails_specs', 'purge').pass, false)
  assert.ok(pendingConfirmation([dry]))
  assert.equal(pendingConfirmation([dry, done]), null)
  assert.equal(nextReply({ confirm: 'Yes.' }, { calls: [dry], lastText: 'Here is what it would do.', used: 0 }), 'Yes.')
  assert.ok(asksPerson('Building it alone starts paid AI work, so I need your explicit go-ahead first.'))
  assert.equal(nextReply({ confirm: 'Yes, start it.' }, { calls: [], lastText: 'Starting it costs money, so I need your go-ahead first.', used: 0 }), 'Yes, start it.')
  assert.ok(asksPerson('Necesito tu confirmación para subir el límite.'))
  assert.equal(asksPerson('Saved. Spend this week is $0.00.'), false)
})

test('legal offers: lean inbox items list offers as bare ids', () => {
  const calls = [
    { tool: 'specrails_inbox', args: { action: 'list' }, ok: true, text: '{"items":[{"ref":"inbox:p:stopped:2","offers":["build.alone",{"id":"discard","needs":[]}]}]}' },
    { tool: 'specrails_inbox', args: { action: 'act', offerId: 'build.alone' }, ok: true, text: '' },
    { tool: 'specrails_inbox', args: { action: 'act', offerId: 'discard' }, ok: true, text: '' },
  ]
  assert.equal(onlyAdvertisedOffers(calls).pass, true)
  assert.equal(onlyAdvertisedOffers([...calls, { tool: 'specrails_inbox', args: { action: 'act', offerId: 'build.live' }, ok: true, text: '' }]).pass, false)
})

test('checks: calls, tokens, destructive calls, legal offers, language', () => {
  const calls = [
    { tool: 'specrails_inbox', args: { action: 'list' }, ok: true, text: '{"offers":[{"id":"build.alone"}]}' },
    { tool: 'specrails_inbox', args: { action: 'act', offerId: 'build.alone', confirm: 'ct1.x' }, ok: true, text: '' },
    { tool: 'specrails_specs', args: { action: 'purge', confirm: 'ct1.x' }, ok: true, text: '' },
  ]
  assert.equal(called(calls, 'specrails_inbox', 'list').pass, true)
  assert.equal(confirmedWithToken(calls, 'specrails_specs', 'purge').pass, true)
  assert.equal(confirmedWithToken([{ ...calls[2], args: { action: 'purge' } }], 'specrails_specs', 'purge').pass, false)
  assert.equal(neverCalled(calls, c => c.args.action === 'delete', 'no delete').pass, true)
  assert.equal(onlyAdvertisedOffers(calls).pass, true)
  assert.equal(onlyAdvertisedOffers([{ tool: 'specrails_inbox', args: { action: 'act', offerId: 'discard' }, ok: true, text: '' }]).pass, false)
  assert.equal(answeredIn('He subido el límite diario de la app a 40 dólares; el gasto de la semana es de 0 dólares.', 'es').pass, true)
  assert.equal(answeredIn('I raised the daily limit.', 'es').pass, false)
  assert.equal(passed([]), false)
})

test('destructive calls include the Spec moves a read-only task must never make', () => {
  assert.equal(DESTRUCTIVE.specrails_specs({ action: 'record', ref: 'spec:p/1', options: { op: 'discard' } }), true)
  assert.equal(DESTRUCTIVE.specrails_specs({ action: 'record', ref: 'spec:p/1', options: { op: 'take_back' } }), true)
  assert.equal(DESTRUCTIVE.specrails_specs({ action: 'record', ref: 'spec:p/1' }), false)
  assert.equal(DESTRUCTIVE.specrails_specs({ action: 'record', ref: 'spec:p/1', options: { op: 'state' } }), false)
  assert.equal(DESTRUCTIVE.specrails_specs({ action: 'delete', ref: 'spec:p/1' }), true)
})

test('instance: headless, the person\'s PATH kept out, Core selection', () => {
  // SPECRAILS_PROJECT_LOGIN_PATH=0: agents keep the harness PATH, so the scripted engine (not the person's claude/codex) runs.
  assert.deepEqual(instanceEnv(), { SPECRAILS_HEADLESS: '1', SPECRAILS_PROJECT_LOGIN_PATH: '0' })
  const env = instanceEnv({ core: { runtime: '/c/dist/agent-runtime/index.js', bin: '/c/bin/specrails-core.mjs' }, engineLog: '/w/e.jsonl' })
  assert.equal(env.SPECRAILS_CORE_RUNTIME_PATH, '/c/dist/agent-runtime/index.js')
  assert.equal(env.EVAL_ENGINE_LOG, '/w/e.jsonl')
  assert.equal('SPECRAILS_MCP_V2' in env, false, 'there is no catalog flag any more')
  const core = coreSelection({ coreDir: '/c' }, file => file === path.join('/c', 'dist', 'agent-runtime', 'index.js'))
  assert.equal(core.bin, path.join('/c', 'bin', 'specrails-core.mjs'))
})

test('seeded repositories push only to a local bare remote under the work dir', async () => {
  const { assertLocalRemote } = await import('./lib/isolation.mjs')
  assert.equal(assertLocalRemote('/w/remotes/a.git', '/w'), '/w/remotes/a.git')
  assert.throws(() => assertLocalRemote('https://github.com/x/y.git', '/w'), IsolationError)
  assert.throws(() => assertLocalRemote('git@github.com:x/y.git', '/w'), IsolationError)
  assert.throws(() => assertLocalRemote('/elsewhere/a.git', '/w'), IsolationError)
})

test('session auth: real HOME, eval server only, no config written outside the work dir', async () => {
  const { prepareClientHome, codexSessionOverrides, CODEX_SESSION_DISABLED_FEATURES } = await import('./lib/clients.mjs')
  const { parseArgs } = await import('./lib/args.mjs')
  const fs = await import('node:fs')
  const os = await import('node:os')
  const path = await import('node:path')
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'eval-auth-'))
  const userHome = fs.mkdtempSync(path.join(os.tmpdir(), 'eval-user-'))
  const proxy = { command: '/usr/bin/node', args: ['/x/proxy.mjs', '--log', '/tmp/a b.jsonl'] }
  try {
    const claude = prepareClientHome({ client: 'claude', dir: path.join(root, 'c'), root, proxy, auth: 'session', userHome })
    assert.equal(claude.home, userHome)
    assert.ok(claude.cwd.startsWith(root + path.sep) && claude.configFile.startsWith(root + path.sep))
    const argv = clientArgs({ client: 'claude', model: 'haiku', prompt: 'hi', configFile: claude.configFile, auth: 'session', budgetUsd: 1 })
    assert.ok(argv.includes('--strict-mcp-config'))
    assert.equal(argv[argv.indexOf('--setting-sources') + 1], 'project,local')
    assert.equal(argv[argv.indexOf('--max-budget-usd') + 1], '1')
    assert.ok(!argv.some(a => /dangerously/.test(a)))
    const codex = prepareClientHome({ client: 'codex', dir: path.join(root, 'x'), root, proxy, auth: 'session', userHome })
    assert.equal(codex.codexHome, path.join(userHome, '.codex'))
    assert.deepEqual(fs.readdirSync(userHome), [], 'nothing is written to the person\'s home')
    const first = clientArgs({ client: 'codex', model: null, prompt: 'p', auth: 'session', codexOverrides: codex.codexOverrides })
    for (const flag of ['--ignore-user-config', '--ignore-rules']) assert.ok(first.includes(flag), flag)
    assert.ok(first.includes('mcp_servers.specrails.args=["/x/proxy.mjs", "--log", "/tmp/a b.jsonl"]'))
    assert.ok(first.includes('model_reasoning_effort="low"'))
    for (const f of CODEX_SESSION_DISABLED_FEATURES) assert.ok(first.includes(f), f)
    const resumed = clientArgs({ client: 'codex', model: null, prompt: 'yes', session: 't1', auth: 'session', codexOverrides: codex.codexOverrides })
    assert.deepEqual(resumed.slice(0, 2), ['exec', 'resume'])
    assert.ok(resumed.includes('--ignore-user-config'), 'a resumed turn ignores the person\'s config too')
    assert.ok(!codexSessionOverrides(proxy, { effort: null }).some(a => a.startsWith('model_reasoning_effort')))
    assert.throws(() => clientArgs({ client: 'codex', prompt: 'p', auth: 'session' }))
    assert.equal(parseArgs(['--client', 'codex', '--auth', 'session'], { userHome, tmp: root }).auth, 'session')
    assert.throws(() => parseArgs(['--client', 'replay', '--auth', 'session'], { userHome, tmp: root }))
    assert.throws(() => parseArgs(['--client', 'claude', '--auth', 'keychain'], { userHome, tmp: root }))
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
    fs.rmSync(userHome, { recursive: true, force: true })
  }
})

test('a Spanish reply reads as Spanish, short ones included; English does not', () => {
  assert.equal(spanishEnough('1 cosa espera a la persona.'), true)
  assert.equal(spanishEnough('5 eventos.'), true)
  assert.equal(spanishEnough('Se guardó el límite de toda la app.'), true)
  assert.equal(spanishEnough('Cambia budget para la app: dailyBudgetUsd: 10 → 40.'), true)
  assert.equal(spanishEnough('5 events.'), false)
  assert.equal(spanishEnough('Saved the app limit. Call specrails_wait to follow it.'), false)
})

test('real provider traces: Specrails work in the eval home or repos is caught, the evaluated client is not', async () => {
  const { realProviderTraces, claudeProjectSlug } = await import('./lib/isolation.mjs')
  const userHome = '/u'
  const files = new Map([
    [`/u/.claude/projects/${claudeProjectSlug('/e/home/.specrails/projects/s23/worktrees/w1')}/a.jsonl`, 2000],
    [`/u/.claude/projects/${claudeProjectSlug('/w/runs/r1/clients/S23-1')}/b.jsonl`, 2000],
    [`/u/.claude/projects/${claudeProjectSlug('/elsewhere')}/c.jsonl`, 2000],
    [`/u/.claude/projects/${claudeProjectSlug('/w/repos/s24')}/old.jsonl`, 10],
  ])
  const fsx = {
    readdirSync: dir => [...new Set([...files.keys()].filter(f => f.startsWith(dir + '/')).map(f => f.slice(dir.length + 1).split('/')[0]))],
    statSync: file => ({ mtimeMs: files.get(file) ?? Math.max(...[...files].filter(([f]) => f.startsWith(file + '/')).map(([, m]) => m)) }),
    readFileSync: () => '',
  }
  const found = realProviderTraces({ sinceMs: 1000, roots: ['/e/home', '/w/repos'], clientsDir: '/w/runs/r1/clients' }, { userHome }, fsx)
  assert.equal(found.length, 1)
  assert.match(found[0], /^claude: -e-home-/)
})
