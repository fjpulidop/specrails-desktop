#!/usr/bin/env node
/**
 * Intent → Spec benchmark (docs/internals/intent-to-spec-performance.md).
 *
 * Replays a real Intent hand-off on a fixed commit against a running Specrails
 * (dev by default: port 4300, registry ~/.specrails-dev) through its own MCP
 * server, then measures the run: duration, cost, tokens, AI turns, correction
 * rounds, review scores and whether review issues converge. Never touches the
 * source project: the case runs in a fixture clone registered as its own project.
 *
 *   node scripts/benchmarks/intent-to-spec.mjs <case.json> [--dry] [--resume <runId>]
 *     [--measure <runId>] [--provider <id>] [--model <id>] [--effort <level>] [--tag <label>] [--max-quota <percent>]
 *     [--living-spec <stages>] [--race]
 *
 * --living-spec <n>: the living spec (docs/internals/intent-mode.md#the-living-spec). The case's change
 * reaches the Intent worktree in n stages, uncommitted, as a session writes it; after each stage a spec
 * sync is asked for and measured (seconds, cost, AI turns, what it adopted, the health it reports), then
 * one more with nothing changed (it must ask no model), and only then the hand-off. --race hands off
 * while a last sync is still running: the hand-off must give it up and go on.
 *
 * Case file: { name, sourceRepo, baseSha, headSha, idea, sourceMission?, forkThroughMessage?,
 *   provider?, model?, effort?, prepare? }. `prepare` is a shell command run in the Intent worktree
 * after the code is placed and before the hand-off (untracked setup the real session had). With sourceMission the real conversation up to the hand-off is
 * forked; without it (a synthetic case) the Intent starts from the idea alone. Flags override the
 * case's engine; --tag labels the variant being measured. Results: <registry>/.specrails/bench/results/.
 * Exits 3 without launching when the provider's usage is at or above --max-quota (default 70 %).
 * Spends real provider money (one full Intent → Spec run).
 */
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const require = createRequire(path.join(root, 'package.json'))
const { Client } = require('@modelcontextprotocol/sdk/client/index.js')
const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js')
const Database = require('better-sqlite3')

const casePath = process.argv[2]
if (!casePath) { console.error('usage: intent-to-spec.mjs <case.json> [--dry]'); process.exit(2) }
const dry = process.argv.includes('--dry')
// --resume <runId>: continue a run of this case that a provider usage limit paused (it does not resume by itself).
const resumeIndex = process.argv.indexOf('--resume')
const resumeRun = resumeIndex > 0 ? process.argv[resumeIndex + 1] : null
const flag = (name) => { const index = process.argv.indexOf(`--${name}`); return index > 0 ? process.argv[index + 1] : undefined }
const spec = JSON.parse(fs.readFileSync(casePath, 'utf8'))
for (const key of ['provider', 'model', 'effort']) if (flag(key)) spec[key] = flag(key)
const tag = flag('tag') ?? null
const maxQuota = Number(flag('max-quota') ?? 70)
const livingStages = flag('living-spec') ? Math.max(1, Math.min(12, Number(flag('living-spec')) || 1)) : 0
const race = process.argv.includes('--race')
// --pre-hand-off: after the stages, run the pre-hand-off (the hand-off checks on the work as it is). --scribe turns the
// scribe on for the mission first, so it also derives the change. --no-hand-off stops there.
// --companion <repo path>: a second repository joins the project and the Intent (a clone under the bench fixtures), with one
// uncommitted change of its own, so the pre-hand-off covers a multi-repository Intent.
const companionSource = flag('companion') ?? null
const preHandOff = process.argv.includes('--pre-hand-off'), scribe = process.argv.includes('--scribe'), noHandOff = process.argv.includes('--no-hand-off')
const home = process.env.SPECRAILS_REGISTRY_HOME || path.join(os.homedir(), '.specrails-dev')
const port = Number(process.env.SPECRAILS_DEV_SERVER_PORT || 4300)
const state = path.join(home, '.specrails')
const benchDir = path.join(state, 'bench')
const fixtureDir = path.join(benchDir, 'fixtures', spec.name)
const resultsDir = path.join(benchDir, 'results')
fs.mkdirSync(resultsDir, { recursive: true })

const log = (...args) => console.log(new Date().toISOString().slice(11, 19), ...args)
const git = (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

// ── Fixture: a clone whose main is the case base, registered as its own project ──
function prepareFixture() {
  if (!fs.existsSync(path.join(fixtureDir, '.git'))) {
    fs.mkdirSync(path.dirname(fixtureDir), { recursive: true })
    git(['clone', '--no-hardlinks', '--quiet', spec.sourceRepo, fixtureDir], benchDir)
  }
  git(['fetch', '--quiet', spec.sourceRepo, spec.headSha], fixtureDir)
  git(['checkout', '--quiet', '-B', 'main', spec.baseSha], fixtureDir)
  git(['reset', '--quiet', '--hard', spec.baseSha], fixtureDir)
  // No remote: an Intent branches from the remote default branch when there is one, and the
  // source repository's main has moved past the case base (the derived change would then
  // "revert" everything merged since). The fixture's own main is the only base.
  if (git(['remote'], fixtureDir).split('\n').includes('origin')) git(['remote', 'remove', 'origin'], fixtureDir)
  // Earlier runs' Intent worktrees and branches stay as evidence; prune stale registrations only.
  git(['worktree', 'prune'], fixtureDir)
}

const token = fs.readFileSync(path.join(state, 'desktop.token'), 'utf8').trim()
async function api(method, url, body) {
  const res = await fetch(`http://127.0.0.1:${port}/api${url}`, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })
  const text = await res.text()
  if (!res.ok) throw new Error(`${method} ${url} → ${res.status}: ${text.slice(0, 300)}`)
  return text ? JSON.parse(text) : {}
}

async function ensureProject() {
  const list = await api('GET', '/projects')
  const projects = list.projects ?? list
  const found = projects.find((p) => path.resolve(p.path) === path.resolve(fixtureDir))
  if (found) return found
  const created = await api('POST', '/projects', { path: fixtureDir, name: `bench-${spec.name}`, provider: spec.provider ?? 'codex' })
  return created.project ?? created
}

// ── MCP: the same calls an external client makes ──
async function mcp() {
  const mcpToken = fs.readFileSync(path.join(state, 'mcp.token'), 'utf8').trim()
  const client = new Client({ name: 'intent-spec-bench', version: '1.0.0' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/api/mcp`), { requestInit: { headers: { Authorization: `Bearer ${mcpToken}` } } }))
  const call = async (name, args) => {
    let envelope = (await client.callTool({ name, arguments: args })).structuredContent ?? {}
    if (envelope.ok === false && envelope.error?.code === 'confirmation_required') {
      envelope = (await client.callTool({ name, arguments: { ...args, confirm: envelope.error.confirmToken } })).structuredContent ?? {}
    }
    if (envelope.ok === false) throw new Error(`${name}(${args.action}): ${envelope.error?.code} ${envelope.error?.message ?? ''}`)
    return envelope
  }
  return { call, close: () => client.close() }
}

function projectDb(project) {
  return new Database(path.join(state, 'projects', project.slug, 'jobs.sqlite'), { readonly: true, fileMustExist: true })
}

// ── Measurement ──
function measure(project, runId) {
  const db = projectDb(project)
  try {
    const run = db.prepare('SELECT * FROM loop_runs WHERE id = ?').get(runId)
    const turns = db.prepare('SELECT surface_ref_id, started_at, duration_ms, tokens_in, tokens_out, tokens_cache_read, total_cost_usd FROM ai_invocations WHERE loop_run_id = ? ORDER BY started_at').all(runId)
    const store = coreStore(project, runId)
    const steps = []
    // The definition the run executed: a sidecar left unrebuilt runs the previous recipe whatever HEAD says.
    let definitionHash = null
    if (store) {
      const core = new Database(store, { readonly: true })
      try {
        definitionHash = core.prepare('SELECT definition_hash FROM runs').get()?.definition_hash?.slice(0, 12) ?? null
        for (const attempt of core.prepare("SELECT node_path, visit, started_at, ended_at, outcome, output_json FROM attempts WHERE node_path IN ('derive','tag','check','review','fix','archive','verify') ORDER BY started_at").all()) {
          let output = {}
          try { output = JSON.parse(attempt.output_json || '{}') } catch { /* unreadable */ }
          const review = attempt.node_path === 'review' ? findKey(output, 'structured') ?? output : null
          steps.push({
            node: attempt.node_path, visit: attempt.visit, outcome: attempt.outcome,
            seconds: Math.round((Date.parse(attempt.ended_at) - Date.parse(attempt.started_at)) / 1000),
            ...(attempt.node_path === 'derive' ? { adopted: findKey(output, 'adopted'), movedFiles: findKey(output, 'movedFiles') } : {}),
            ...(review ? { approved: findKey(review, 'approved'), score: findKey(review, 'score'), issues: findKey(review, 'issues') ?? [], followUps: findKey(review, 'followUps') ?? [] } : {}),
          })
        }
      } finally { core.close() }
    }
    const reviews = steps.filter((step) => step.node === 'review')
    return {
      runId, definitionHash, outcome: run?.final_outcome ?? run?.status ?? null, status: run?.status ?? null,
      durationMin: run?.total_duration_ms ? +(run.total_duration_ms / 60000).toFixed(1) : null,
      costUsd: run?.total_cost_usd != null ? +Number(run.total_cost_usd).toFixed(2) : null,
      tokensM: run?.total_tokens != null ? +(run.total_tokens / 1e6).toFixed(1) : null,
      aiTurns: turns.length,
      correctionRounds: steps.filter((step) => step.node === 'fix').length,
      reviews: reviews.map((review) => ({ score: review.score, approved: review.approved, issues: review.issues.length, followUps: review.followUps.length })),
      steps,
      turns: turns.map((turn) => ({ at: turn.started_at, seconds: Math.round(turn.duration_ms / 1000), inM: +((turn.tokens_in ?? 0) / 1e6).toFixed(2), costUsd: +(turn.total_cost_usd ?? 0).toFixed(2) })),
    }
  } finally { db.close() }
}

// ── The living spec: the change arrives in stages and each one is synced ──
/** The case's changed files in n groups, in the order the diff lists them (deletions included). */
function stagePlan(n) {
  const entries = git(['diff', '--name-status', '--no-renames', spec.baseSha, spec.headSha], fixtureDir).split('\n').filter(Boolean).map((line) => { const [status, ...rest] = line.split('\t'); return { status, file: rest.join('\t') } })
  const size = Math.ceil(entries.length / n)
  return Array.from({ length: n }, (_, index) => entries.slice(index * size, (index + 1) * size)).filter((group) => group.length)
}

/** Writes one group into the worktree, uncommitted (a session never commits). */
function applyStage(worktree, group) {
  const present = group.filter((entry) => entry.status !== 'D').map((entry) => entry.file)
  for (let start = 0; start < present.length; start += 200) git(['checkout', spec.headSha, '--', ...present.slice(start, start + 200)], worktree)
  // A file the case deletes: git takes it out of the Intent worktree (never anything outside it).
  const gone = group.filter((entry) => entry.status === 'D').map((entry) => entry.file)
  for (let start = 0; start < gone.length; start += 200) git(['rm', '--quiet', '--ignore-unmatch', '--', ...gone.slice(start, start + 200)], worktree)
  git(['reset', '--quiet'], worktree)
}

function syncRow(project, stepId) {
  const db = projectDb(project)
  try {
    const step = db.prepare('SELECT state, run_id, cost_usd, error, created_at, finished_at FROM delegated_steps WHERE id = ?').get(stepId)
    const turns = step?.run_id ? db.prepare('SELECT duration_ms, total_cost_usd FROM ai_invocations WHERE loop_run_id = ?').all(step.run_id) : []
    const run = step?.run_id ? db.prepare('SELECT total_cost_usd, total_tokens FROM loop_runs WHERE id = ?').get(step.run_id) : null
    return { step, turns, run }
  } finally { db.close() }
}

/** Asks for one sync through the MCP, waits for it to settle and returns what it cost and left. */
async function syncOnce(call, project, mission, flowId, label, what = 'syncSpec') {
  const began = Date.now()
  const answer = await call('specrails_missions', { action: 'update', ref: mission, options: { [what]: true } })
  const sync = answer.data?.specSync ?? {}
  if (!sync.started) { log(`sync ${label}: not started (${sync.reason})`); return { label, started: false, reason: sync.reason ?? null } }
  const stepId = String(sync.step).split('/').pop()
  let status
  for (const deadline = Date.now() + 45 * 60_000; ;) {
    status = (await api('GET', `/projects/${project.id}/flow/${flowId}/spec`)).spec
    if (status.state !== 'syncing' && !status.checking) break
    if (Date.now() > deadline) throw new Error(`sync ${label} did not settle within 45 min`)
    await sleep(5_000)
  }
  const { step, turns, run } = syncRow(project, stepId)
  const health = status.health
  const result = {
    label, started: true, step: stepId, runId: step?.run_id ?? null, state: step?.state ?? null, specState: status.state, error: step?.error ?? null,
    seconds: Math.round((Date.now() - began) / 1000), costUsd: run?.total_cost_usd != null ? +Number(run.total_cost_usd).toFixed(2) : null,
    tokensM: run?.total_tokens != null ? +(run.total_tokens / 1e6).toFixed(2) : null, aiTurns: turns.length,
    health: health ? {
      change: health.change, adopted: health.adopted, files: `${health.files.explained}/${health.files.changed}`, unexplained: health.files.unexplained.length,
      decisions: `${health.decisions.accounted}/${health.decisions.total}`, requirements: health.requirements.added + health.requirements.modified,
      tagged: health.requirements.tagged, untested: health.requirements.untested.length, unknownTags: health.requirements.unknownTags,
    } : null,
    checks: status.checks && String(status.checks.step).endsWith(stepId) ? { verdict: status.checks.verdict, candidateHash: status.checks.candidateHash ?? null, commands: status.checks.commands.map((command) => `${command.ok ? 'ok' : 'FAIL'} ${command.command} (${command.seconds} s)${command.failures.length ? `: ${command.failures[0]}` : ''}`) } : null,
  }
  if (result.checks) log(`checks ${label}: ${result.checks.verdict} · candidate ${String(result.checks.candidateHash).slice(0, 16)} · ${result.checks.commands.join(' ; ')}`)
  log(`sync ${label}: ${result.state} · ${result.seconds} s · $${result.costUsd} · ${result.aiTurns} turns · ${JSON.stringify(result.health)}`)
  return result
}

/** Refuses to start a run the provider's quota cannot finish (exit 3): the next scheduled pass retries. */
async function quotaGate() {
  const provider = spec.provider ?? 'codex'
  const quota = (await api('GET', '/provider-quota')).providers?.find((entry) => entry.providerId === provider)
  if (!quota) return
  const used = Math.max(0, ...(quota.windows ?? []).filter((window) => Date.parse(window.resetsAt ?? '') > Date.now()).map((window) => window.usedPercent ?? 0))
  const expired = (quota.windows ?? []).every((window) => Date.parse(window.resetsAt ?? '') <= Date.now())
  if (used >= maxQuota || (quota.level === 'rejected' && !expired && used >= 100)) {
    log(`skip: ${provider} usage ${used} % (limit ${maxQuota} %)`)
    process.exit(3)
  }
}

/** The run's Core store: in the Intent worktree the rail ran in (worktrees/<flow>/<ticket>), else the workspace. */
function coreStore(project, runId) {
  const base = path.join(state, 'projects', project.slug)
  const tail = path.join('.specrails', 'pipeline', runId, 'agent-workflow', 'run.sqlite')
  const candidates = [path.join(base, 'workspace', tail)]
  const worktrees = path.join(base, 'worktrees')
  if (fs.existsSync(worktrees)) for (const flow of fs.readdirSync(worktrees)) {
    const dir = path.join(worktrees, flow)
    if (!fs.statSync(dir).isDirectory()) continue
    for (const ticket of fs.readdirSync(dir)) candidates.push(path.join(dir, ticket, tail))
  }
  return candidates.find((candidate) => fs.existsSync(candidate)) ?? null
}

function findKey(value, key, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 6) return null
  if (Object.hasOwn(value, key)) return value[key]
  for (const child of Object.values(value)) { const found = findKey(child, key, depth + 1); if (found !== null) return found }
  return null
}

/**
 * Waits (local database, every 20 s, at most 2 h) until the run settles. A provider usage
 * limit pauses it without resuming by itself: that ends the wait with the resume hint.
 */
async function settle(project, runId) {
  let deadline = Date.now() + 2 * 3600_000
  for (;;) {
    const check = projectDb(project)
    const row = check.prepare('SELECT status, restart_reason FROM loop_runs WHERE id = ?').get(runId)
    const pause = check.prepare('SELECT value FROM queue_state WHERE key = ?').get(`limit_pause:${runId}`)
    check.close()
    if (row && row.status === 'paused' && pause) {
      let limit = {}
      try { limit = JSON.parse(pause.value) } catch { /* unreadable */ }
      // A limit pause that knows its reset resumes by itself: keep waiting past it.
      if (!limit.autoResume || !limit.resumeAt) throw new Error(`run ${runId} paused at a provider usage limit; once it resets: --resume ${runId}`)
      deadline = Math.max(deadline, Date.parse(limit.resumeAt) + 2 * 3600_000)
    }
    if (row && !['running', 'queued', 'pending', 'paused'].includes(row.status)) return
    if (Date.now() > deadline) throw new Error('run did not settle within 2 h')
    await sleep(20_000)
  }
}

function record(project, runId, extra) {
  const result = { case: spec.name, at: new Date().toISOString(), tag, commit: git(['rev-parse', '--short', 'HEAD'], root), provider: spec.provider ?? null, model: spec.model ?? null, effort: spec.effort ?? null, ...extra, ...measure(project, runId) }
  const file = path.join(resultsDir, `${result.at.replace(/[:.]/g, '-')}-${spec.name}.json`)
  fs.writeFileSync(file, JSON.stringify(result, null, 2))
  fs.appendFileSync(path.join(resultsDir, 'results.jsonl'), JSON.stringify({ ...result, steps: undefined, turns: undefined }) + '\n')
  log(`done: ${result.outcome} · ${result.durationMin} min · $${result.costUsd} · ${result.aiTurns} turns · ${result.correctionRounds} rounds · reviews ${JSON.stringify(result.reviews)}`)
  log(`result ${file}`)
}

async function main() {
  log(`case ${spec.name}: ${spec.baseSha.slice(0, 7)} → ${spec.headSha.slice(0, 7)}`)
  prepareFixture()
  const project = await ensureProject()
  log(`fixture project ${project.slug} (${project.id})`)
  if (dry) { log('dry run: fixture ready, nothing launched'); return }
  // --measure <runId>: record an already settled run again (after a measurement fix).
  if (flag('measure')) { record(project, flag('measure'), { remeasured: true }); return }
  if (!resumeRun) await quotaGate()

  const { call, close } = await mcp()
  try {
    if (resumeRun) {
      await call('specrails_runs', { action: 'resume', ref: `run:${project.slug}/${resumeRun}` })
      log(`resumed run ${resumeRun}`)
      await settle(project, resumeRun)
      record(project, resumeRun, { resumed: true })
      return
    }
    const engine = { ...(spec.provider ? { provider: spec.provider } : {}), ...(spec.model ? { model: spec.model } : {}), ...(spec.effort ? { effort: spec.effort } : {}) }
    let mission = null
    let started
    if (spec.sourceMission) {
      // 1. The real conversation up to the hand-off, so the reviewer sees the same requests and decisions.
      const fork = await call('specrails_missions', { action: 'branch', ref: `mission:${spec.sourceMission}`, options: { mode: 'fork', throughMessageId: spec.forkThroughMessage } })
      mission = fork.refs?.mission ?? fork.data?.ref
      await call('specrails_missions', { action: 'update', ref: mission, title: `bench ${spec.name} ${new Date().toISOString().slice(0, 16)}`, options: { pin: project.id }, ...engine })
      log(`mission ${mission}`)
      // 2. A fresh Intent on the fixture base (no seeded opening turn: started from the idea).
      started = await call('specrails_missions', { action: 'intent_start', ref: mission, message: spec.idea })
    } else {
      // 1–2. Synthetic case: a new mission in the fixture project whose Intent starts from the idea.
      started = await call('specrails_missions', { action: 'intent_start', project: project.slug, message: spec.idea, ...engine })
      mission = started.refs?.mission ?? null
    }
    const intent = started.refs?.intent ?? started.data?.ref
    const flowId = intent.split('/').pop()
    const db = projectDb(project)
    const flow = db.prepare('SELECT worktree_path, branch, base_sha FROM flow_sessions WHERE id = ?').get(flowId)
    db.close()
    if (flow.base_sha && flow.base_sha !== spec.baseSha) throw new Error(`Intent based on ${flow.base_sha.slice(0, 7)}, not the case base ${spec.baseSha.slice(0, 7)}: not handed off`)
    // 3. The Intent's code: exactly the commit the real session handed off.
    git(['fetch', '--quiet', spec.sourceRepo, spec.headSha], flow.worktree_path)
    const living = { stages: livingStages, race, syncs: [] }
    if (!livingStages) git(['reset', '--quiet', '--hard', spec.headSha], flow.worktree_path)
    log(`intent ${intent} on ${flow.branch} @ ${spec.headSha.slice(0, 7)}${livingStages ? ` in ${livingStages} stage(s), uncommitted` : ''}`)
    // 3b. What the real session left in its worktree outside git and the checks need (a dependency
    // install, an imported asset cache): a fresh worktree has none of it, and a hand-off measured
    // without it measures the missing setup, not the run.
    if (spec.prepare) {
      log(`prepare: ${spec.prepare}`)
      execFileSync('/bin/sh', ['-c', spec.prepare], { cwd: flow.worktree_path, stdio: ['ignore', 'ignore', 'inherit'], timeout: 20 * 60_000 })
    }

    // 3c. The living spec: each stage of the change lands and is synced, as during a session.
    if (livingStages) {
      // The Intent's own agent starts building the idea in its opening turn. Here the case's code is
      // the session's work: that turn is stopped and whatever it wrote is set aside (a stash, kept).
      for (let tries = 0; tries < 10; tries++) {
        const stopped = await call('specrails_missions', { action: 'abort', ref: mission })
        if (!stopped.data?.aborted) break
        await sleep(2_000)
      }
      if (git(['status', '--porcelain', '--untracked-files=all'], flow.worktree_path)) {
        git(['stash', 'push', '--include-untracked', '--quiet', '-m', 'bench: the opening turn'], flow.worktree_path)
        log('opening turn stopped; what it wrote is stashed')
      }
      if (companionSource) {
        const clone = path.join(benchDir, 'fixtures', `${spec.name}-companion`)
        if (!fs.existsSync(path.join(clone, '.git'))) git(['clone', '--no-hardlinks', '--quiet', companionSource, clone], benchDir)
        if (git(['remote'], clone).split('\n').includes('origin')) git(['remote', 'remove', 'origin'], clone)
        const listed = (await api('GET', `/projects/${project.id}/repositories`)).repositories ?? []
        const repository = listed.find((item) => path.resolve(item.path) === path.resolve(clone)) ?? (await api('POST', `/projects/${project.id}/repositories`, { path: clone, name: `${spec.name}-companion` })).repository
        const joined = await call('specrails_missions', { action: 'intent_add_repository', ref: intent, options: { repository: repository.id } })
        const check = projectDb(project)
        const row = check.prepare('SELECT companions FROM flow_sessions WHERE id = ?').get(flowId)
        check.close()
        const companion = JSON.parse(row?.companions ?? '[]').find((item) => item.repositoryId === repository.id)
        if (!companion) throw new Error(`the Intent did not take the companion repository: ${JSON.stringify(joined.data).slice(0, 200)}`)
        fs.appendFileSync(path.join(companion.worktreePath, 'README.md'), '\n\nA note the session wrote in the second repository.\n')
        living.companion = { repositoryId: repository.id, worktreePath: companion.worktreePath }
        log(`companion ${repository.id} at ${companion.worktreePath}`)
      }
      if (scribe) await call('specrails_missions', { action: 'update', ref: mission, options: { roles: { roles: { scribe: { enabled: true } } } } })
      const plan = stagePlan(livingStages)
      for (const [index, group] of plan.entries()) {
        applyStage(flow.worktree_path, group)
        if (preHandOff) continue
        living.syncs.push({ files: group.length, ...(await syncOnce(call, project, mission, flowId, `${index + 1}/${plan.length}`)) })
      }
      // The tree must now be the case head, byte for byte (the change directory the syncs wrote aside).
      // Content, file by file: a new file of the case is untracked here, and a diff against a commit does not see it.
      const left = plan.flat().filter((entry) => {
        const file = path.join(flow.worktree_path, entry.file)
        if (entry.status === 'D') return fs.existsSync(file)
        try { return git(['hash-object', '--', entry.file], flow.worktree_path) !== git(['rev-parse', `${spec.headSha}:${entry.file}`], flow.worktree_path) } catch { return true }
      }).map((entry) => entry.file)
      if (left.length) throw new Error(`staged tree differs from the case head in ${left.length} file(s): ${left.slice(0, 5).join(', ')}`)
      if (preHandOff) {
        living.syncs.push({ files: plan.flat().length, ...(await syncOnce(call, project, mission, flowId, 'pre-hand-off', 'preHandOff')) })
        // --twice: the same tree checked again in another worktree (is Core's candidate identity the same there?).
        if (process.argv.includes('--twice')) living.syncs.push({ files: 0, ...(await syncOnce(call, project, mission, flowId, 'pre-hand-off again', 'preHandOff')) })
        const told = await call('specrails_missions', { action: 'intent_get', ref: intent })
        if (living.companion) {
          const changes = (dir) => { try { return fs.readdirSync(path.join(dir, 'openspec', 'changes')).filter((name) => name !== 'archive') } catch { return [] } }
          log(`after the pre-hand-off: changes in the Intent's repository ${JSON.stringify(changes(flow.worktree_path))}, in the companion ${JSON.stringify(changes(living.companion.worktreePath))}; companion status: ${git(['status', '--porcelain'], living.companion.worktreePath).split('\n').join(' | ')}`)
        }
        living.livingSpec = told.data?.livingSpec ?? null
        if (noHandOff) { fs.writeFileSync(path.join(resultsDir, `${new Date().toISOString().replace(/[:.]/g, '-')}-${spec.name}-pre-hand-off.json`), JSON.stringify({ case: spec.name, tag, intent, livingSpec: living }, null, 2)); log('stopped before the hand-off (--no-hand-off)'); return }
      }
      // Nothing changed since the last sync: it must adopt the change and ask no model.
      if (!preHandOff) living.syncs.push({ files: 0, ...(await syncOnce(call, project, mission, flowId, 'unchanged')) })
      if (race) {
        const last = await call('specrails_missions', { action: 'update', ref: mission, options: { syncSpec: true } })
        living.raceStep = String(last.data?.specSync?.step ?? '').split('/').pop() || null
        log(`race: sync ${living.raceStep} started, handing off over it`)
      }
    }

    // 4. Hand off to a rail: the Intent → Spec run being measured.
    const handed = await call('specrails_missions', { action: 'intent_hand_off', ref: intent })
    const runRef = (handed.data?.runs ?? [])[0]
    const runId = String(runRef ?? '').split('/').pop()
    if (!runId) throw new Error(`hand-off returned no run: ${JSON.stringify(handed.data).slice(0, 300)}`)
    log(`run ${runId}`)

    // 5. Wait for it to settle, then measure.
    await settle(project, runId)
    if (living.raceStep) { living.raceState = syncRow(project, living.raceStep).step?.state ?? null; log(`race: the sync ended ${living.raceState}`) }
    record(project, runId, { mission, intent, ...(livingStages ? { livingSpec: living } : {}) })
  } finally {
    await close()
  }
}

main().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exit(1) })
