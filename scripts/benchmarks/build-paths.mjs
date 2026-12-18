#!/usr/bin/env node
/**
 * One spec, built three ways (docs/internals/build-paths-benchmark.md).
 *
 * Starts from a repository at a fixed commit and a spec, and lets Specrails BUILD it by one path:
 *
 *   implement        the spec goes to a rail (the Implement loop: its roles write, verify and review).
 *   intent           one agent builds it in an Intent, alone (autonomous, helpers off), runs its
 *                    pre-hand-off and hands off.
 *   intent-helpers   the same, with the mission's helpers on (builder, verifier, runner).
 *
 * Nobody answers the agent: a question gets "decide yourself", an idle agent gets one nudge to finish,
 * and both are counted. Measured for every path: wall time from the first call to the delivery, what
 * it processed and cost, correction rounds, reviews, helper steps and their outcomes, hand-offs,
 * whether it was delivered, and the size of what was built.
 *
 *   node scripts/benchmarks/build-paths.mjs <case.json> --path <implement|intent|intent-helpers>
 *     [--provider <id>] [--model <id>] [--effort <level>] [--tag <label>] [--max-quota <percent>]
 *     [--max-hand-offs <n>] [--max-minutes <n>] [--dry]
 *
 * Case file: the Intent → Spec cases' shape ({ name, sourceRepo, baseSha, idea, … }) plus
 * `spec: { title, body }`, the spec every path gets, word for word. Each path runs in a fixture
 * clone of its own, registered as its own project: the source project is never touched.
 * Runs against a running Specrails (dev by default: port 4300, registry ~/.specrails-dev).
 * Results: <registry>/.specrails/bench/results/build-paths/. Spends real provider usage.
 */
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

export const PATHS = ['implement', 'intent', 'intent-helpers']
const HELPER_ROLES = ['builder', 'verifier', 'runner']
/** What the agent is told once, so that no person is needed: every path gets the same spec; this only removes the questions. */
export const ALONE = 'Nobody is at the keyboard for this one: build everything this spec asks for, end to end, deciding by yourself whatever you would ask (take your own recommendation and write it down as a Decision). When all of it is built and your pre-hand-off passes, say so in one line and stop.'
export const DECIDE = 'Nobody can answer: take your own recommendation, write it down as a Decision, and go on until everything in the spec is built and your pre-hand-off passes.'
export const NUDGE = 'Go on until everything in the spec is built and your pre-hand-off passes; then say so in one line and stop.'

const flag = (name, argv = process.argv) => { const index = argv.indexOf(`--${name}`); return index > 0 ? argv[index + 1] : undefined }

/** What a run of one path left, as one comparable row. Pure: the measured facts in, the row out. */
export function summarize(facts) {
  const handOffs = facts.handOffs ?? []
  const reviews = handOffs.flatMap((run) => run.reviews ?? [])
  const helpers = facts.helpers ?? []
  const checks = facts.preHandOffs ?? []
  const minutes = (from, to) => (from && to ? +((Date.parse(to) - Date.parse(from)) / 60000).toFixed(1) : null)
  return {
    path: facts.path,
    delivered: facts.delivered === true,
    wallMinutes: minutes(facts.startedAt, facts.endedAt),
    processedTokensM: facts.usage?.processedTokens != null ? +(facts.usage.processedTokens / 1e6).toFixed(2) : null,
    allTokensM: facts.usage?.allTokens != null ? +(facts.usage.allTokens / 1e6).toFixed(1) : null,
    costUsd: facts.usage?.costUsd != null ? +Number(facts.usage.costUsd).toFixed(2) : null,
    costEstimated: facts.usage?.costEstimated === true,
    handOffs: handOffs.length,
    correctionRounds: handOffs.reduce((sum, run) => sum + (run.correctionRounds ?? 0), 0),
    reviews: reviews.length,
    firstReviewScore: reviews[0]?.score ?? null,
    lastReviewScore: reviews.at(-1)?.score ?? null,
    reviewIssues: reviews.reduce((sum, review) => sum + (review.issues ?? 0), 0),
    preHandOffs: checks.length,
    preHandOffsPassed: checks.filter((check) => check.verdict === 'passed').length,
    helperSteps: helpers.length,
    helperStepsIntegrated: helpers.filter((step) => step.state === 'integrated').length,
    helperStepsFailed: helpers.filter((step) => step.state === 'failed').length,
    answers: facts.answers ?? 0,
    nudges: facts.nudges ?? 0,
    filesChanged: facts.diff?.files ?? null,
    linesAdded: facts.diff?.additions ?? null,
    linesRemoved: facts.diff?.deletions ?? null,
    stoppedBecause: facts.stoppedBecause ?? null,
  }
}

/** `N files changed, A insertions(+), D deletions(-)` → numbers (a missing part is 0). */
export function parseShortstat(text) {
  const number = (pattern) => Number(pattern.exec(text ?? '')?.[1] ?? 0)
  return { files: number(/(\d+) files? changed/), additions: number(/(\d+) insertions?\(\+\)/), deletions: number(/(\d+) deletions?\(-\)/) }
}

async function main() {
  // Loaded here, not at the top: the pure helpers above are imported by their test without a database or a client.
  const require = createRequire(path.join(root, 'package.json'))
  const { Client } = require('@modelcontextprotocol/sdk/client/index.js')
  const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js')
  const Database = require('better-sqlite3')
  const casePath = process.argv[2]
  const buildPath = flag('path')
  if (!casePath || !PATHS.includes(buildPath)) { console.error(`usage: build-paths.mjs <case.json> --path <${PATHS.join('|')}> [--dry]`); process.exit(2) }
  const spec = JSON.parse(fs.readFileSync(casePath, 'utf8'))
  if (!spec.spec?.title || !spec.spec?.body) { console.error('The case needs spec: { title, body }: the spec every path builds, word for word.'); process.exit(2) }
  for (const key of ['provider', 'model', 'effort']) if (flag(key)) spec[key] = flag(key)
  const dry = process.argv.includes('--dry')
  const tag = flag('tag') ?? null
  const maxQuota = Number(flag('max-quota') ?? 70)
  const maxHandOffs = Math.max(1, Number(flag('max-hand-offs') ?? 3))
  const maxMinutes = Math.max(10, Number(flag('max-minutes') ?? 180))
  const home = process.env.SPECRAILS_REGISTRY_HOME || path.join(os.homedir(), '.specrails-dev')
  const port = Number(process.env.SPECRAILS_DEV_SERVER_PORT || 4300)
  const state = path.join(home, '.specrails')
  const benchDir = path.join(state, 'bench')
  const fixtureDir = path.join(benchDir, 'fixtures', `${spec.name}--${buildPath}`)
  const resultsDir = path.join(benchDir, 'results', 'build-paths')
  fs.mkdirSync(resultsDir, { recursive: true })
  const log = (...args) => console.log(new Date().toISOString().slice(11, 19), `[${buildPath}]`, ...args)
  const git = (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  const token = fs.readFileSync(path.join(state, 'desktop.token'), 'utf8').trim()
  const deadline = Date.now() + maxMinutes * 60_000

  async function api(method, url, body) {
    const res = await fetch(`http://127.0.0.1:${port}/api${url}`, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })
    const text = await res.text()
    if (!res.ok) throw new Error(`${method} ${url} → ${res.status}: ${text.slice(0, 300)}`)
    return text ? JSON.parse(text) : {}
  }

  // A fixture of this path's own, at the case base, with no remote (an Intent would branch from a remote's default branch).
  if (!fs.existsSync(path.join(fixtureDir, '.git'))) {
    fs.mkdirSync(path.dirname(fixtureDir), { recursive: true })
    git(['clone', '--no-hardlinks', '--quiet', spec.sourceRepo, fixtureDir], benchDir)
  }
  git(['fetch', '--quiet', spec.sourceRepo, spec.baseSha], fixtureDir)
  git(['checkout', '--quiet', '-B', 'main', spec.baseSha], fixtureDir)
  git(['reset', '--quiet', '--hard', spec.baseSha], fixtureDir)
  if (git(['remote'], fixtureDir).split('\n').includes('origin')) git(['remote', 'remove', 'origin'], fixtureDir)
  git(['worktree', 'prune'], fixtureDir)
  if (spec.prepare) execFileSync('sh', ['-c', spec.prepare], { cwd: fixtureDir, stdio: 'inherit' })

  const projects = await api('GET', '/projects')
  const project = (projects.projects ?? projects).find((entry) => path.resolve(entry.path) === path.resolve(fixtureDir))
    ?? await api('POST', '/projects', { path: fixtureDir, name: `bench-${spec.name}-${buildPath}`, provider: spec.provider ?? 'codex' }).then((created) => created.project ?? created)
  log(`case ${spec.name} @ ${spec.baseSha.slice(0, 7)} · project ${project.slug}`)
  if (dry) { log('dry run: fixture and project ready, nothing launched'); return }

  // The provider's usage: a run that would be cut by a limit measures the limit.
  const quota = (await api('GET', '/provider-quota')).providers?.find((entry) => entry.providerId === (spec.provider ?? 'codex'))
  const used = quota ? Math.max(0, ...(quota.windows ?? []).filter((window) => Date.parse(window.resetsAt ?? '') > Date.now()).map((window) => window.usedPercent ?? 0)) : 0
  if (used >= maxQuota) { log(`skip: provider usage ${used} % (limit ${maxQuota} %)`); process.exit(3) }

  const client = new Client({ name: 'build-paths-bench', version: '1.0.0' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/api/mcp`), { requestInit: { headers: { Authorization: `Bearer ${fs.readFileSync(path.join(state, 'mcp.token'), 'utf8').trim()}` } } }))
  const call = async (name, args) => {
    let envelope = (await client.callTool({ name, arguments: args })).structuredContent ?? {}
    if (envelope.ok === false && envelope.error?.code === 'confirmation_required') envelope = (await client.callTool({ name, arguments: { ...args, confirm: envelope.error.confirmToken } })).structuredContent ?? {}
    if (envelope.ok === false) throw new Error(`${name}(${args.action}): ${envelope.error?.code} ${envelope.error?.message ?? ''}`)
    return envelope
  }
  const projectDb = () => new Database(path.join(state, 'projects', project.slug, 'jobs.sqlite'), { readonly: true })
  const engine = { ...(spec.provider ? { provider: spec.provider } : {}), ...(spec.model ? { model: spec.model } : {}), ...(spec.effort ? { effort: spec.effort } : {}) }
  const facts = { path: buildPath, startedAt: new Date().toISOString(), answers: 0, nudges: 0, handOffs: [], helpers: [], preHandOffs: [] }

  /** A loop run once it is no longer running; a limit pause with a reset waits past it. */
  async function settle(runId) {
    for (;;) {
      const db = projectDb()
      const row = db.prepare('SELECT status FROM loop_runs WHERE id = ?').get(runId)
      db.close()
      if (row && !['running', 'queued', 'pending', 'paused'].includes(row.status)) return row.status
      if (Date.now() > deadline) return 'timeout'
      await sleep(20_000)
    }
  }
  /** A settled Intent → Spec or Implement run: its rounds and reviews, from Core's own store. */
  function measureRun(runId) {
    const db = projectDb()
    const run = db.prepare('SELECT * FROM loop_runs WHERE id = ?').get(runId)
    db.close()
    const steps = []
    const candidates = [path.join(state, 'projects', project.slug, 'workspace', '.specrails', 'pipeline', runId, 'agent-workflow', 'run.sqlite')]
    const store = candidates.find((file) => fs.existsSync(file))
    if (store) {
      const core = new Database(store, { readonly: true })
      try {
        for (const attempt of core.prepare('SELECT node_path, outcome, output_json FROM attempts ORDER BY started_at').all()) {
          let output = {}
          try { output = JSON.parse(attempt.output_json || '{}') } catch { /* unreadable */ }
          const structured = output?.output?.structured ?? output?.structured ?? {}
          steps.push({ node: attempt.node_path, outcome: attempt.outcome, ...(typeof structured.approved === 'boolean' ? { approved: structured.approved, score: structured.score ?? null, issues: (structured.issues ?? []).length } : {}) })
        }
      } finally { core.close() }
    }
    return {
      runId, loopId: run?.loop_id ?? null, outcome: run?.final_outcome ?? run?.status ?? null, failure: run?.failure_code ?? null,
      minutes: run?.started_at && run?.finished_at ? +((Date.parse(run.finished_at) - Date.parse(run.started_at)) / 60000).toFixed(1) : null,
      tokensM: run?.total_tokens != null ? +(run.total_tokens / 1e6).toFixed(2) : null, costUsd: run?.total_cost_usd != null ? +Number(run.total_cost_usd).toFixed(2) : null,
      // A correction round is a fixer turn, whatever the recipe calls its node.
      correctionRounds: steps.filter((step) => /(^|-)fix$/.test(step.node) || step.node === 'fix').length,
      reviews: steps.filter((step) => step.approved !== undefined).map((step) => ({ approved: step.approved, score: step.score, issues: step.issues })),
    }
  }

  try {
    // The same spec for every path, written by hand: no agent rewrites it on the way in.
    const created = await call('specrails_specs', { action: 'create', project: project.slug, mode: 'verbatim', title: spec.spec.title, body: spec.spec.body })
    const specRef = created.refs?.spec ?? created.data?.ref
    log(`spec ${specRef}`)

    if (buildPath === 'implement') {
      const launched = await call('specrails_runs', { action: 'launch', project: project.slug, target: { specIds: [Number(String(specRef).split('#').pop())] }, ...engine })
      const runRef = launched.refs?.run ?? launched.data?.runs?.[0]?.ref ?? launched.data?.ref
      const runId = String(runRef).split('/').pop()
      log(`rail run ${runId}`)
      const status = await settle(runId)
      const run = measureRun(runId)
      facts.handOffs.push(run)
      facts.delivered = run.outcome === 'success'
      facts.usage = { processedTokens: null, allTokens: run.tokensM != null ? run.tokensM * 1e6 : null, costUsd: run.costUsd, costEstimated: true }
      if (status === 'timeout') facts.stoppedBecause = 'time'
      else if (!facts.delivered) facts.stoppedBecause = run.failure ?? run.outcome
    } else {
      const started = await call('specrails_missions', { action: 'intent_start', project: project.slug, options: { spec: specRef }, ...engine })
      const mission = started.refs?.mission, intent = started.refs?.intent ?? started.data?.ref
      const flowId = String(intent).split('/').pop(), missionId = String(mission).split(':').pop()
      log(`mission ${mission} · intent ${intent}`)
      // Alone: the top permission level, and the helpers on or off for the whole mission.
      await api('PATCH', `/agent/conversations/${missionId}`, { tierLevel: 3 })
      const on = buildPath === 'intent-helpers'
      await call('specrails_missions', { action: 'update', ref: mission, options: { roles: { roles: Object.fromEntries(HELPER_ROLES.map((role) => [role, { enabled: on }])) } } })
      await call('specrails_missions', { action: 'send', ref: mission, message: ALONE, options: { waitMs: 1000 } }).catch((error) => log(`first message: ${error.message}`))

      const flowState = () => { const db = projectDb(); const row = db.prepare('SELECT state, delivery_id, worktree_path, base_sha FROM flow_sessions WHERE id = ?').get(flowId); db.close(); return row }
      const openSteps = () => { const db = projectDb(); const count = db.prepare("SELECT COUNT(*) AS n FROM delegated_steps WHERE parent_id = ? AND state IN ('queued','preparing','running','verifying','ready','integrating')").get(flowId).n; db.close(); return count }
      /** Waits until the agent has nothing in flight, answering what it asks; true when it stopped by itself. */
      async function untilQuiet() {
        let quietSince = null
        for (;;) {
          if (Date.now() > deadline) return false
          const view = await call('specrails_missions', { action: 'intent_get', ref: intent })
          const data = view.data ?? {}
          const busy = data.turn?.running === true || (data.turn?.queued ?? 0) > 0 || openSteps() > 0
          if (!busy && (data.pendingCards ?? []).length) {
            // A question: nobody is there to answer it.
            facts.answers += 1
            await call('specrails_missions', { action: 'send', ref: mission, message: DECIDE, options: { waitMs: 1000 } }).catch(() => undefined)
            quietSince = null
          } else if (!busy) {
            // Quiet for a minute, not for an instant between two turns of its own.
            quietSince ??= Date.now()
            if (Date.now() - quietSince >= 60_000) return true
          } else quietSince = null
          await sleep(15_000)
        }
      }
      const lastChecks = () => {
        const db = projectDb()
        const step = db.prepare("SELECT run_id FROM delegated_steps WHERE parent_id = ? AND role = 'preflight' AND state = 'integrated' ORDER BY created_at DESC LIMIT 1").get(flowId)
        const row = step ? db.prepare('SELECT value FROM queue_state WHERE key = ?').get(`pre_hand_off_checks:${step.run_id}`) : null
        db.close()
        try { return row ? JSON.parse(row.value) : null } catch { return null }
      }

      for (let attempt = 1; attempt <= maxHandOffs && !facts.delivered && !facts.stoppedBecause; attempt++) {
        // Built and checked: one nudge when it stopped without a passing pre-hand-off, then it is handed off as it is.
        if (!(await untilQuiet())) { facts.stoppedBecause = 'time'; break }
        if (lastChecks()?.verdict !== 'passed') {
          facts.nudges += 1
          await call('specrails_missions', { action: 'send', ref: mission, message: NUDGE, options: { waitMs: 1000 } }).catch(() => undefined)
          if (!(await untilQuiet())) { facts.stoppedBecause = 'time'; break }
        }
        const handed = await call('specrails_missions', { action: 'intent_hand_off', ref: intent, ...engine }).catch((error) => ({ error }))
        if (handed.error) { facts.stoppedBecause = `hand-off refused: ${handed.error.message.slice(0, 160)}`; break }
        const db = projectDb()
        const run = db.prepare("SELECT id FROM loop_runs WHERE loop_id = 'factory:flow-spec' ORDER BY started_at DESC LIMIT 1").get()
        db.close()
        log(`hand-off ${attempt}: run ${run?.id}`)
        const status = run ? await settle(run.id) : 'missing'
        if (run) facts.handOffs.push(measureRun(run.id))
        if (status === 'timeout') { facts.stoppedBecause = 'time'; break }
        // Delivered, or back in the Intent with what stopped it (the agent's own turn takes it from there).
        for (let wait = 0; wait < 12 && flowState()?.state === 'handed_off'; wait++) await sleep(5_000)
        const flow = flowState()
        if (flow?.state === 'delivered') facts.delivered = true
        else if (flow?.state !== 'active') facts.stoppedBecause = `intent ${flow?.state ?? 'gone'}`
        else if (attempt === maxHandOffs) facts.stoppedBecause = `not delivered after ${maxHandOffs} hand-offs`
      }

      const db = projectDb()
      facts.helpers = db.prepare("SELECT role, state, plan_step FROM delegated_steps WHERE parent_id = ? AND role NOT IN ('preflight','scribe') ORDER BY created_at").all(flowId).map((row) => ({ role: row.role, state: row.state, step: row.plan_step }))
      facts.preHandOffs = db.prepare("SELECT run_id, plan_step, state FROM delegated_steps WHERE parent_id = ? AND role = 'preflight' ORDER BY created_at").all(flowId).map((row) => {
        const kept = db.prepare('SELECT value FROM queue_state WHERE key = ?').get(`pre_hand_off_checks:${row.run_id}`)
        let verdict = null
        try { verdict = kept ? JSON.parse(kept.value).verdict : null } catch { /* unreadable */ }
        return { step: row.plan_step, state: row.state, verdict }
      })
      db.close()
      const usage = (await call('specrails_missions', { action: 'usage', ref: mission }).catch(() => null))?.data?.totals
      if (usage) facts.usage = { processedTokens: usage.processedTokens ?? null, allTokens: usage.allTokens ?? null, costUsd: usage.costUsd ?? null, costEstimated: usage.costEstimated === true }
      const flow = flowState()
      try { if (flow?.worktree_path && fs.existsSync(flow.worktree_path)) facts.diff = parseShortstat(git(['diff', '--shortstat', flow.base_sha ?? spec.baseSha], flow.worktree_path)) } catch { /* the worktree is gone once delivered */ }
    }
    // What was built, from the delivered branch when the worktree is gone.
    if (!facts.diff) {
      try {
        const branch = git(['for-each-ref', '--sort=-committerdate', '--format=%(refname:short)', '--count=1', 'refs/heads/feat', 'refs/heads/sr'], fixtureDir).split('\n')[0]
        if (branch) facts.diff = parseShortstat(git(['diff', '--shortstat', `${spec.baseSha}...${branch}`], fixtureDir))
      } catch { /* no branch to measure */ }
    }
  } catch (error) {
    facts.stoppedBecause = `harness: ${error instanceof Error ? error.message.slice(0, 200) : String(error)}`
  } finally {
    await client.close().catch(() => undefined)
  }
  facts.endedAt = new Date().toISOString()
  const row = { case: spec.name, at: facts.endedAt, tag, commit: git(['rev-parse', '--short', 'HEAD'], root), provider: spec.provider ?? null, model: spec.model ?? null, effort: spec.effort ?? null, ...summarize(facts) }
  fs.writeFileSync(path.join(resultsDir, `${facts.endedAt.replace(/[:.]/g, '-')}-${spec.name}--${buildPath}.json`), JSON.stringify({ ...row, facts }, null, 2))
  fs.appendFileSync(path.join(resultsDir, 'results.jsonl'), JSON.stringify(row) + '\n')
  log(`done: ${row.delivered ? 'delivered' : `not delivered (${row.stoppedBecause})`} · ${row.wallMinutes} min · ${row.processedTokensM ?? row.allTokensM} M tokens · ${row.handOffs} hand-off(s) · ${row.correctionRounds} round(s) · helpers ${row.helperStepsIntegrated}/${row.helperSteps}`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
