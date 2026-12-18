/**
 * Production executors for the LoopRunManager. Thin glue that wires the engine's
 * injected `runAiStep` / `runShell` / `runDecider` hooks to the real spawn
 * machinery (`runAiCliInvocation` + the provider adapter + a shell spawn). This
 * file is process-spawning glue — like `browser-playwright.ts`, it is excluded
 * from coverage; the engine's traversal/decision logic is unit-tested against
 * fake executors in `loop-run-manager.test.ts`.
 */
import { compileLoopToDefinition } from './loop-definition'
import { launchEffortFacts, launchEffortResolution, readLaunchEffortResolution, resolveCoreLaunchEffort } from './launch-effort'
import { BROWSER_TOOL_UNAVAILABLE_LINE } from './loop-host-facts'
import { coreSupportsEffortPreference, loadRuntimeConfigFile, loadRuntimeProviders } from '../../agent-runtime/runtime/agent-runtime-settings'
import { gitInvocationEnv } from '../../../util/git-invocation'
import { loadCoreAgentRuntime } from '../../agent-runtime/runtime/agent-runtime-loader'
import { supportedEngines } from '../../agent-runtime/runtime/agent-runtime-engines'
import { readCoreCompletion } from '../../../core-completion'
import { checkCoreCompletion, prepareCoreExecution } from '../../../core-execution'
import { runAgentRuntimeInvocation, runAgentRuntimeControl, runtimeChangeName, readFrozenRuntimeHost, retainedRuntimeSupportsPause, retainedRuntimeSupportsRouteOverrides } from '../../agent-runtime/runtime/agent-runtime-bridge'
import { buildCodexPluginArgs } from '../../../plugins/codex-spawn'
import { spawn, execFileSync } from 'node:child_process'
import { lstat, readFile, readlink } from 'node:fs/promises'
import { runBounded } from '../../../util/bounded-exec'
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { treeKillSafe as treeKill, windowsSpawnEnv } from '../../../util/win-spawn'
import { getAdapter } from '../../../providers'
import { listAdapters } from '../../../providers/registry'
import { isLocalAdapterId } from '../../../providers/registry'
import { ensureFrameworkCommandSubtrees } from '../../../workspace-manager'
import { ensureClaudeTrusted } from '../../../claude-trust'
import { runAiCliInvocation } from '../../execution/runtime/spawn-lifecycle'
import { finaliseInvocationResult } from '../../accounting/runtime/result-event'
import { terminalResultError } from '../../../providers/terminal-result'
import { readClaudeBackgroundTasks } from '../../../providers/claude-background-tasks'
import { FOREGROUND_RULE } from './loop-constants'
import { loopExperimentsLine } from './loop-experiments'
import { FLOW_SUMMARY_FILE, FLOW_SUMMARY_LIMIT_BYTES, flowChangeId, type IntentChangeIdHolder } from './loop-flow-spec-recipe'
import type { RunExecutionManifest } from '../../delivery/runtime/multi-repo-execution-store'
import { parseDeciderDecision } from './loop-decider'
import { isRailPrDeliveryEnabled } from '../../delivery/runtime/rail-isolation'
import { injectRepoMapEnv } from '../../../repo-map'
import { isInteractiveJobsEnabled } from '../../../feature-flags'
import { AI_STEP_STALLED_ERROR, resolveLoopStepIdleTimeoutMs } from './loop-step-idle'
import type { ProviderAdapter } from '../../../providers/types'
import {
  buildProviderEnv,
  buildProviderRepoAccessArgs,
  formatProviderCommand,
  providerEnvAllowlist,
  pureOutputToolPolicy,
} from '../../../providers/runtime'
import { seedChangeId, type LoopExecutors, type ShellResult } from './loop-run-manager'
import { bundledLoopShellInvocation } from './loop-shell-invocation'
import { runPortLeases, withRunPortEnv } from '../../terminals/runtime/run-port-leases'

// Per-step wall-clock caps so a single hung step can't block the engine's
// overall deadline check (which only runs between nodes).
const AI_STEP_TIMEOUT_MS = 15 * 60_000
const DECIDER_TIMEOUT_MS = 3 * 60_000
const SHELL_TIMEOUT_MS = 10 * 60_000
const SHELL_OUTPUT_CAP = 256 * 1024
// Match the queue's idle budget: a long implementation may keep running while
// producing output; a silent, wedged CLI must eventually release its rail.
const DEFAULT_INACTIVITY_TIMEOUT_MS = 30 * 60_000
const existsRuntimeRequest = (contextPath: string): boolean => existsSync(join(dirname(contextPath), 'agent-runtime-request.json'))

function runShellCommand(
  command: string,
  cwd: string,
  env: NodeJS.ProcessEnv,
  timeoutMs: number,
  onLine?: (line: string, source?: 'stdout' | 'stderr') => void,
  onSpawn?: (child: ReturnType<typeof spawn>) => void
): Promise<ShellResult> {
  return new Promise((resolve) => {
    const isWin = process.platform === 'win32'
    const shellEnv = isWin ? windowsSpawnEnv(env) : env
    const start = Date.now()
    let stdout = ''
    let stderr = ''
    let settled = false

    let child: ReturnType<typeof spawn>
    try {
      const bundled = bundledLoopShellInvocation(command)
      const options = {
        cwd,
        env: shellEnv,
        stdio: ['ignore', 'pipe', 'pipe'] as ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      }
      // Node wraps /d /s /c with the required outer quotes. Passing a raw
      // command ourselves with verbatim argv loses the first executable's quotes.
      child = bundled ? spawn(bundled.binary, bundled.args, options) : isWin
        ? spawn(command, { ...options, shell: shellEnv.ComSpec || 'cmd.exe' })
        : spawn('/bin/sh', ['-c', command], options)
    } catch (error) {
      resolve({ stdout: '', stderr: `failed to spawn shell: ${error instanceof Error ? error.message : String(error)}`, exitCode: -1, durationMs: 0 })
      return
    }
    onSpawn?.(child)

    const done = (code: number | null) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({ stdout, stderr, exitCode: code ?? -1, durationMs: Date.now() - start })
    }
    const timer = setTimeout(() => {
      if (child.pid) {
        try { treeKill(child.pid, 'SIGKILL', () => { /* best-effort */ }) } catch { /* gone */ }
      }
      stderr += '\n[loop] shell command timed out'
      done(-1)
    }, timeoutMs)
    timer.unref?.()

    child.stdout?.on('data', (c: Buffer) => { const s = c.toString(); if (stdout.length < SHELL_OUTPUT_CAP) stdout += s; onLine?.(s, 'stdout') })
    child.stderr?.on('data', (c: Buffer) => { const s = c.toString(); if (stderr.length < SHELL_OUTPUT_CAP) stderr += s; onLine?.(s, 'stderr') })
    child.on('error', () => done(-1))
    child.on('close', (code) => done(code))
  })
}

/**
 * Env for a loop AI spawn (one-shot AND interactive — must stay byte-identical
 * between the two, the interactive session is a transport swap, not a policy
 * change). Relocated projects surface the repo via SPECRAILS_REPO_DIR — for an
 * ISOLATED rail the caller passes the WORKTREE as `repoDir`, so writes/git land
 * in the worktree, never the live repo (the workspace artifact indirection —
 * tickets/backlog/profiles/state — rides the executor's base env, see
 * `resolveLoopBaseEnv`). When the safe-PR flow is active
 * (SPECRAILS_RAIL_DELIVER_PR on), desktop owns version control — tell
 * specrails-core's implement to be git-agnostic (skip its Ship phase) via
 * SPECRAILS_GIT_AUTO=false so it never opens an uncoordinated PR alongside the
 * app's own draft-PR delivery. Default ON (flag=0/false/off disables). See
 * rail-isolation + the specrails-core SPECRAILS_GIT_AUTO contract.
 */
function aiStepEnv(env: NodeJS.ProcessEnv, repoDir: string | undefined, manifest?: RunExecutionManifest): NodeJS.ProcessEnv {
  const base = { ...env, ...(repoDir ? { SPECRAILS_REPO_DIR: repoDir } : {}), ...(manifest ? { SPECRAILS_EXECUTION_MANIFEST: JSON.stringify(manifest), SPECRAILS_REPOSITORIES: JSON.stringify(manifest.repositories.map((repo) => ({ id: repo.repositoryId, name: repo.name, path: repo.worktreePath }))) } : {}) }
  // Deterministic repo map (zero-AI) so the pipeline's exploration phase
  // starts oriented instead of spending its first turns on `ls`/`find`.
  // A run worktree's leased port block (PORT + SPECRAILS_RUN_PORT*), so parallel
  // rails never fight over :3000. Non-run paths get nothing.
  const withMap = withRunPortEnv(injectRepoMapEnv(base, repoDir), repoDir)
  return manifest || isRailPrDeliveryEnabled() ? { ...withMap, SPECRAILS_GIT_AUTO: 'false' } : withMap
}

/** The frozen Core host scope plus the run's port block: the lease outlives a restart, so a
 *  resumed run keeps the ports its first segment used. */
function frozenHost(contextPath: string, baseEnv: NodeJS.ProcessEnv, runId: string): { cwd: string; env: NodeJS.ProcessEnv } {
  const host = readFrozenRuntimeHost(contextPath, baseEnv, runId)
  return { ...host, env: withRunPortEnv(host.env, host.env.SPECRAILS_REPO_DIR ?? host.cwd) }
}

function programmaticStepEnv(env: NodeJS.ProcessEnv, repoDir?: string, manifest?: RunExecutionManifest): NodeJS.ProcessEnv {
  const result = aiStepEnv(env, repoDir, manifest)
  delete result.SPECRAILS_PROFILE_PATH
  return result
}

function runtimeContextPath(cwd: string, runId: string, env: NodeJS.ProcessEnv): string {
  const root = env.SPECRAILS_TICKETS_PATH ? dirname(dirname(env.SPECRAILS_TICKETS_PATH)) : cwd
  return join(root, '.specrails', 'pipeline', runId, 'desktop-context.json')
}

/**
 * Relocated cwd is the workspace; the source repo is reached via the
 * `./project` symlink + SPECRAILS_REPO_DIR. Each provider must be told the
 * repo is an allowed working dir or it can READ but not WRITE source files:
 *  • claude: `--add-dir <repoDir>` extends its tool/edit roots.
 *  • codex: iteration 1 is rail-job (`danger-full-access`, writes anywhere),
 *    but every RESUME runs under `workspace-write`, whose only writable root
 *    is the spawn cwd (the workspace) — so repo edits fail with `Operation
 *    not permitted` and the loop spins forever on verify→fix. Add the repo
 *    (and cwd, defensively) to codex's sandbox writable_roots. Harmless
 *    no-op under danger-full-access on iteration 1.
 */
function aiStepExtraArgs(adapter: ProviderAdapter, cwd: string, repoDir: string | undefined, manifest?: RunExecutionManifest): string[] | undefined {
  if (!repoDir) return undefined
  const args = buildProviderRepoAccessArgs(adapter, [...new Set([repoDir, ...(manifest?.repositories.map((repo) => repo.worktreePath) ?? []), ...(adapter.id === 'codex' ? [cwd] : [])])])
  return args.length > 0 ? args : undefined
}

/**
 * Intent -> Spec: the bounded conversation summary Core's derive-change piece
 * reads (`summaryPath`, relative to `.specrails/pipeline/<runId>/`). Written
 * once, atomically, never through a symlink; a retry of the same run keeps
 * the first file. Oversized input is truncated at the byte bound (the builder
 * already bounds it; this is the last line of defence).
 */
/** Who holds `openspec/changes/<id>` in an Intent session worktree (see IntentChangeIdHolder). Read-only. */
export function flowChangeHolder(cwd: string, baseSha: string | null, id: string): IntentChangeIdHolder {
  const changes = join(cwd, 'openspec', 'changes')
  try {
    const archive = join(changes, 'archive')
    if (existsSync(archive) && readdirSync(archive).some((name) => name === id || name.endsWith(`-${id}`))) return 'taken'
    if (!existsSync(join(changes, id))) return 'free'
    if (!baseSha) return 'taken'
    // Present at the Intent base: someone else's change. Absent there: this Intent's own earlier derivation.
    const catFile = ['cat-file', '-e', `${baseSha}:openspec/changes/${id}`]
    execFileSync('git', catFile, { cwd, env: gitInvocationEnv(undefined, catFile), stdio: 'ignore', timeout: 5_000, windowsHide: true })
    return 'taken'
  } catch {
    return existsSync(join(changes, id)) ? 'own' : 'free'
  }
}

/** Active OpenSpec changes in the worktree that the Intent itself created (absent at its base), with the metadata and artifacts a derived change has. */
function sessionKeptChanges(cwd: string, baseSha: string | null): string[] {
  const changes = join(cwd, 'openspec', 'changes')
  let names: string[]
  try { names = readdirSync(changes, { withFileTypes: true }).filter((entry) => entry.isDirectory() && !entry.isSymbolicLink()).map((entry) => entry.name) } catch { return [] }
  return names.filter((name) => name !== 'archive' && name.length <= 64 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)
    && ['.openspec.yaml', 'design.md', 'tasks.md'].every((file) => existsSync(join(changes, name, file)))
    && flowChangeHolder(cwd, baseSha, name) === 'own').sort()
}

/**
 * The change an Intent session -> Spec run derives: the Intent's own earlier change when it
 * is still active in the worktree and absent at the Intent base (re-derived in
 * place, whatever its name — legacy `ticket-<n>-addenda-…` included);
 * otherwise a new one named after the spec title.
 */
export function flowDerivationChangeId(cwd: string, flow: { baseSha: string | null; changeId?: string | null }, title: string | null | undefined): string {
  const own = flow.changeId
  if (own && /^[a-z0-9][a-z0-9._-]{0,127}$/i.test(own) && !own.includes('..') && own !== 'archive' && flowChangeHolder(cwd, flow.baseSha, own) === 'own') return own
  // A change kept while the session built the code (a spec sync, or the session itself), under whatever
  // name it has: the one complete active change that is absent at the Intent base. Two of them, or none, say
  // nothing, and the run names a new change after the spec title as before.
  const kept = sessionKeptChanges(cwd, flow.baseSha)
  if (kept.length === 1) return kept[0]!
  return flowChangeId(title, (id) => flowChangeHolder(cwd, flow.baseSha, id))
}

export function writeFlowSummary(pipelineDir: string, summary: string): void {
  const file = join(pipelineDir, FLOW_SUMMARY_FILE)
  if (lstatSync(file, { throwIfNoEntry: false })) return
  let body = Buffer.from(summary, 'utf8')
  if (body.length > FLOW_SUMMARY_LIMIT_BYTES) body = Buffer.from(body.subarray(0, FLOW_SUMMARY_LIMIT_BYTES).toString('utf8').replace(/\uFFFD+$/, ''), 'utf8')
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`
  try {
    writeFileSync(temp, body, { flag: 'wx', mode: 0o600 })
    renameSync(temp, file)
  } finally {
    rmSync(temp, { force: true })
  }
}

export function createLoopExecutors(
  opts: {
    /** Base spawn env, or a LAZY provider re-resolved per step. Project-bound
     *  executors pass `() => resolveLoopBaseEnv(project)` so relocated projects
     *  inject core's workspace artifact indirection (and a project relocated
     *  AFTER server start is picked up without a restart). Default process.env.
     *  The provider allowlist names the auth/config variables the step's
     *  provider(s) need when the project uses the `minimal` agent environment. */
    env?: NodeJS.ProcessEnv | ((providerAllowlist: readonly string[]) => NodeJS.ProcessEnv)
    pluginScope?: () => { stateRoot: string; legacyProviderId: string }
    /** Named rail profiles and global per-agent defaults: resolves the immutable
     *  SPECRAILS_PROFILE_PATH snapshot for AI steps. A null selection opts out;
     *  undefined keeps the existing global/Core default resolution. */
    profilePathFor?: (provider: string, profileName?: string | null) => string | null
    /** The registered directory a manifest-less run stands for (the project path). When it is a
     *  package inside a larger git checkout, an isolated worktree run passes it to Core as scope. */
    workspacePaths?: () => string[] | undefined
    sourcePath?: () => string | undefined
    /** Value-free run-log warning for unresolved project environment names. */
    environmentNotice?: () => string | null
    /** Project-level Core runtime switches read at launch (feedback-2026-10
     *  phase 3). The bridge forwards each one only when Core announces it. */
    projectRuntime?: () => { baselineOnTouch?: boolean; slotNote?: string | null }
  } = {},
): LoopExecutors {
  // Core-hosted work may launch any configured role provider, so it receives
  // every registered adapter's names; plain AI steps and deciders receive only
  // their provider's; shell steps receive none.
  const coreProviderAllowlist = (): string[] => providerEnvAllowlist(listAdapters())
  const resolveEnv = (providerAllowlist?: readonly string[]): NodeJS.ProcessEnv =>
    typeof opts.env === 'function' ? opts.env(providerAllowlist ?? coreProviderAllowlist()) : opts.env ?? process.env
  const inactivityTimeoutMs = (): number => {
    const env = resolveEnv()
    const configuredIdle = env.SPECRAILS_LOOP_STEP_IDLE_TIMEOUT_MS ?? process.env.SPECRAILS_LOOP_STEP_IDLE_TIMEOUT_MS
    if (configuredIdle != null) return resolveLoopStepIdleTimeoutMs({ ...env, SPECRAILS_LOOP_STEP_IDLE_TIMEOUT_MS: configuredIdle })
    const raw = env.SPECRAILS_LOOP_INACTIVITY_MS ?? process.env.SPECRAILS_LOOP_INACTIVITY_MS
    const value = raw?.trim() ? Number(raw) : DEFAULT_INACTIVITY_TIMEOUT_MS
    return Number.isFinite(value) && value >= 0 ? value : DEFAULT_INACTIVITY_TIMEOUT_MS
  }
  // Deciders deliberately excluded: they run no pipeline agents.
  const withProfileEnv = (env: NodeJS.ProcessEnv, provider: string, profileName?: string | null): NodeJS.ProcessEnv => {
    if (profileName === null) {
      const legacyEnv = { ...env }
      delete legacyEnv.SPECRAILS_PROFILE_PATH
      return legacyEnv
    }
    try {
      const profilePath = opts.profilePathFor?.(provider, profileName) ?? null
      return profilePath ? { ...env, SPECRAILS_PROFILE_PATH: profilePath } : env
    } catch (error) {
      if (profileName) throw error
      return env
    }
  }
  const completionContexts = new Map<string, { cwd: string; contextPath: string; env: NodeJS.ProcessEnv; runId: string }>()
  const runtimeConfigPath = (cwd: string): string => join(opts.pluginScope?.().stateRoot ?? cwd, '.specrails', 'agent-runtime.json')
  return {
    ...(opts.environmentNotice ? { environmentNotice: opts.environmentNotice } : {}),
    async cancelDefinition({ runId, contextPath, requestId }) {
      const host = frozenHost(contextPath, resolveEnv(), runId)
      await runAgentRuntimeControl({ kind: 'cancel', runId, contextPath, requestId, ...host })
    },
    async supportsRouteOverrides({ runId, contextPath }) {
      try { return await retainedRuntimeSupportsRouteOverrides({ runId, contextPath, ...frozenHost(contextPath, resolveEnv(), runId) }) } catch { return false }
    },
    async supportsPause({ runId, contextPath }) {
      try { return await retainedRuntimeSupportsPause({ runId, contextPath, ...frozenHost(contextPath, resolveEnv(), runId) }) } catch { return false }
    },
    async pauseDefinition({ runId, contextPath, requestId, reason }) {
      const host = frozenHost(contextPath, resolveEnv(), runId)
      const paused = await runAgentRuntimeControl({ kind: 'pause', runId, contextPath, requestId, reason, ...host })
      return { outcome: paused.outcome }
    },
    async assertDefinitionSupport(graph) {
      const runtime = await loadCoreAgentRuntime()
      if (runtime.api?.capabilities?.engineV2 !== 1 || runtime.api?.capabilities?.workflowDefinitions !== 1) throw new Error('engine_unsupported: Update Core to run workflow definitions')
      if (graph && [graph, ...Object.values(graph.components ?? {})].some(body => body.nodes.some(node => node.data?.kind === 'artifact-contract'))) {
        if (runtime.api?.capabilities?.workflowAgentSteps !== 1) throw new Error('engine_unsupported: Update Core to run configurable workflow agent steps')
      }
      if (graph && [graph, ...Object.values(graph.components ?? {})].some(body => body.nodes.some(node => node.data?.kind === 'derive-change'))) {
        if (runtime.api?.capabilities?.deriveChange !== 1) throw new Error('engine_unsupported: Update Core to run the Intent → Spec derive-change step')
      }
      if (graph && [graph, ...Object.values(graph.components ?? {})].some(body => body.nodes.some(node => node.data?.kind === 'implementation-step'))) {
        if (runtime.api?.capabilities?.implementationSteps !== 1) throw new Error('engine_unsupported: Update Core to run independent implementation steps')
        if (!graph.config.agents) throw new Error('Independent implementation steps require loop-owned agents')
      }
    },
    async assertLegacyEngineSupport() {
      // Legacy traversal predates Core: only a Core that positively lacks engine 1 blocks it.
      let runtime: Awaited<ReturnType<typeof loadCoreAgentRuntime>>
      try { runtime = await loadCoreAgentRuntime() } catch { return }
      if (!supportedEngines(runtime.api).includes(1)) throw new Error('legacy_engine_unavailable: The installed Core runs only workflow definitions. Convert this loop to Core first.')
    },
    async runDefinition(input) {
      const { request, runId } = input
      // Lease (probing for free ports) before the first spawn; env builders below read it synchronously.
      await runPortLeases.ensure(request.repoDir ?? request.cwd)
      if (input.resume) {
        const contextPath = input.contextPath ?? runtimeContextPath(request.cwd,runId,resolveEnv())
        const host = frozenHost(contextPath,resolveEnv(),runId)
        // Intent -> Spec: a fork (Relaunch) resumes in a NEW pipeline directory
        // that Core's fork does not seed with the conversation summary; without
        // it the forked deriver worked from the diff alone and lost the
        // Intent's decisions. Restore it from the frozen request (never over an
        // existing file).
        if (request.flowDerivation) writeFlowSummary(dirname(contextPath), request.flowDerivation.summary)
        const result = await runAgentRuntimeInvocation({contextPath,...host,engineVersion:2,resume:true,answer:input.answer,optionId:input.optionId,approve:input.approve,reject:input.reject,reason:input.reason,recover:input.recover,interruptId:input.interruptId,hostResult:input.hostResult,routeOverrides:input.routeOverrides,onLine:input.onLine,onRuntimeEvent:input.onRuntimeEvent,onSpawn:input.onSpawn,timeoutMs:input.timeoutMs,...(input.onHostTask?{onHostTask:input.onHostTask}:{})})
        return {...result,runtimeStatus:result.runtimeStatus ?? 'failed'}
      }
      // Intent -> Spec derives ONE change for code that already exists: it is named
      // after the spec title (never addenda), and no delta briefing applies.
      const seeded = request.flowDerivation
        ? { id: flowDerivationChangeId(request.cwd, request.flowDerivation, request.spec?.title), source: 'flow' as const }
        : seedChangeId({ ...request, runId })
      const delta = seeded && (seeded.source === 'addenda' || seeded.source === 'revision')
        ? `DELTA OPENSPEC TARGET: ${seeded.id}. Use ONLY openspec/changes/${seeded.id}/; create it if missing. Inspect the current branch before planning. For delivered work, plan and implement ONLY the attached addenda or delivery change request, preserving existing behavior outside the delta. For work not yet implemented, implement the full spec together with its addenda. Map each requested change to acceptance checks. Do not redo or archive the original proposal. Report each addendum id with concrete files and test evidence.`
        : undefined
      // Intent -> Spec: the accepted scope rides the spec and every step, so a
      // request made during the Intent is never judged against the intent's
      // superseded constraints.
      const briefing = [delta, request.constants?.REVISION_REQUEST, request.followUp?.briefing, request.addenda?.briefing, request.flowDerivation?.acceptedScope?.trim()].filter(Boolean).join('\n\n')
      const spec = request.spec && briefing ? { ...request.spec, description: [request.spec.description, briefing].filter(Boolean).join('\n\n'), ...(request.spec.tickets ? { tickets: request.spec.tickets.map(ticket => ({...ticket,description:[ticket.description,briefing].filter(Boolean).join('\n\n')})) } : {}) } : request.spec
      const env = { ...programmaticStepEnv(resolveEnv(), request.repoDir, request.executionManifest), SPECRAILS_GIT_AUTO: 'false' }
      const core = prepareCoreExecution({ run: { runId, projectId: request.projectId, repositoryId: request.repositoryId, spec, goal: request.spec?.title ?? request.loopName }, cwd: request.cwd, repoDir: request.repoDir, manifest: request.executionManifest, env, sourcePath: request.executionManifest ? undefined : opts.sourcePath?.(), workspacePaths: request.executionManifest ? undefined : opts.workspacePaths?.(), selectedWorkspacePaths: request.workspacePaths,
        // Intent -> Spec: Core measures the change from the Intent's reservation commit.
        ...(request.flowDerivation?.baseSha ? { repositoryBaseSha: request.flowDerivation.baseSha } : {}) })
      if (request.flowDerivation) writeFlowSummary(dirname(core.contextPath), request.flowDerivation.summary)
      // Reasoning effort (launch-effort.ts): an explicit choice goes to Core as admitted (required);
      // the global Settings default goes only where no closer setting owns the effort, marked as a
      // preference, and only to a Core that knows what that is. Core then decides per role
      // invocation and nothing about the default can fail the run. No provider is probed here.
      // A rail launch froze who chose the effort; a door without a launch config says it on the request.
      const effortResolution = readLaunchEffortResolution(request.launchConfig) ?? launchEffortResolution(request.effort, request.effortSource) ?? null
      const launchEffort = resolveCoreLaunchEffort({
        providerOverride: request.runtimeProviderOverride, resolution: effortResolution,
        provider: request.provider, model: request.model, effort: request.effort, loopAgents: request.graph.config.agents,
        loadProjectConfig: () => loadRuntimeConfigFile(runtimeConfigPath(request.cwd), request.provider),
        loadProviders: loadRuntimeProviders,
        // Read only when a default is in play; a Core that cannot be loaded here fails the launch itself, below.
        corePreference: effortResolution?.source === 'settings-default' && coreSupportsEffortPreference((await loadCoreAgentRuntime().catch(() => null))?.api?.capabilities),
      })
      const say = (line: string | null): void => { if (line) { try { input.onLine?.(line) } catch { /* Advisory log observer. */ } } }
      // The env this run's processes receive decides it: no launcher, no `$SPECRAILS_BROWSE`.
      const hostFacts = { browserToolAvailable: Boolean(core.env.SPECRAILS_BROWSE) }
      if (!hostFacts.browserToolAvailable) say(BROWSER_TOOL_UNAVAILABLE_LINE)
      say(launchEffort.line)
      if (!input.resume) say(loopExperimentsLine(request.graph))
      // What the compiled prompt steps and the legacy Decider carry: a Settings default only with its preference mark.
      const { effort, effortMode } = launchEffort.stepEffort
      const launchStepEffort = { ...(effort ? { effort, ...(effortMode ? { effortMode } : {}) } : {}) }
      // The Decider's own engine keeps its explicit effort; a fallback engine follows the launch's decision.
      const decider = request.deciderEngine
      const deciderBinding = decider
        ? { provider: decider.provider, model: decider.model, ...(decider.takesLaunchEffort ? launchStepEffort : decider.effort ? { effort: decider.effort } : {}) }
        : { provider: request.provider, model: request.model, ...launchStepEffort }
      const result = await runAgentRuntimeInvocation({
        contextPath: core.contextPath, cwd: request.cwd, env: core.env,
        configPath: runtimeConfigPath(request.cwd), engineVersion: 2,
        projectRuntime: opts.projectRuntime?.(),
        loopConfig: request.graph.config.agents,
        change: seeded?.id ?? runtimeChangeName(runId),
        resume: input.resume, answer: input.answer, optionId: input.optionId, approve: input.approve, reject: input.reject, reason: input.reason, interruptId: input.interruptId,
        defaultProvider: request.provider, providerOverride: launchEffort.providerOverride,
        ...(!request.graph.config.agents && request.graph.config.legacyDeciderRole ? { workflowRoleBindings: {
          [request.graph.config.legacyDeciderRole]: {
            ...deciderBinding,
            access: 'read' as const, artifacts: 'none' as const,
          },
        } } : {}),
        ...(!input.resume ? { prepareDefinition: (config) => compileLoopToDefinition(request.graph, {
          id: request.loopId, title: request.loopName, spec: request.spec,
          ...(request.graph.config.agents ? { loopAgents: config } : {}),
          constants: request.constants ?? {}, provider: request.provider, model: request.model, effort, ...(effort && effortMode ? { effortMode } : {}),
          roles: { architect: { access: 'read' }, developer: { access: 'write' }, reviewer: { access: 'read' }, ...config.roles }, repositoryCount: request.executionManifest?.repositories.length ?? 1,
          changeId: seeded?.id, briefing: [briefing, core.workspaceBriefing].filter(Boolean).join('\n\n'), addendaIds: request.addenda?.ids,
          hostFacts,
        }) } : {}),
        // The run freezes what its launch handed to Core (the effort decision) and the host facts its prompts were compiled with.
        onPrepared: metadata => { input.onPrepared?.({ ...metadata, launchEffort: launchEffortFacts(launchEffort.outcome, effortResolution), hostFacts }) },
        onLine: input.onLine, onRuntimeEvent: input.onRuntimeEvent, onSpawn: input.onSpawn, timeoutMs: input.timeoutMs,
        ...(input.onHostTask ? { onHostTask: input.onHostTask } : {}),
      })
      return { ...result, runtimeStatus: result.runtimeStatus ?? 'failed' }
    },
    async readCoreCompletion(runId) {
      const context = completionContexts.get(runId)
      completionContexts.delete(runId)
      return context ? readCoreCompletion(context) : null
    },
    // Cheap working-tree fingerprint for the engine's non-convergence guard:
    // HEAD, tracked diffs and untracked file contents, hashed. Status/path names
    // alone stay identical while a fixer keeps improving the same files.
    // Two identical fingerprints
    // across consecutive Decider 'continue' verdicts ⇒ the loop changed nothing
    // ⇒ abort `stalled`. Async bounded git children (the sync version stalled
    // the event loop for the whole capture on large trees) + best-effort: any
    // git failure (no repo, detached, timeout, output over the buffer cap)
    // resolves null so the guard simply stays off. Never rejects.
    async repoStateHash(dir: string): Promise<string | null> {
      try {
        // Same limits as the former execFileSync calls: 5 s each, the 1 MiB
        // default buffer, 16 MiB for the binary diffs; an overflow fails the
        // sample exactly like ENOBUFS did.
        const git = async (args: string[], maxBuffer = 1024 * 1024): Promise<string> => {
          const res = await runBounded('git', args, { cwd: dir, timeoutMs: 5_000, maxBuffer })
          if (res.error || res.timedOut || res.code !== 0 || res.stdoutTruncated) throw new Error(`git ${args[0]} failed`)
          return res.stdout
        }
        const head = (await git(['rev-parse', 'HEAD'])).trim()
        // `-z` NUL-delimited + include untracked so a brand-new file counts as
        // a change; stable ordering makes the hash deterministic per tree state.
        const porcelain = await git(['status', '--porcelain', '-z', '--untracked-files=all'])
        const hash = createHash('sha256').update(head).update('\0').update(porcelain)
        // Separate index/worktree diffs preserve staged-only changes and staged
        // content subsequently edited back to HEAD. Binary patches include
        // actual bytes; disable external diff/textconv so this is read-only.
        for (const args of [
          ['diff', '--no-ext-diff', '--no-textconv', '--binary', '--'],
          ['diff', '--cached', '--no-ext-diff', '--no-textconv', '--binary', '--'],
        ]) hash.update('\0').update(await git(args, 16 * 1024 * 1024))
        const untracked = await git(['ls-files', '--others', '--exclude-standard', '-z'])
        for (const relative of untracked.split('\0').filter(Boolean).sort()) {
          const file = resolve(dir, relative)
          const stat = await lstat(file)
          hash.update('\0').update(relative).update('\0').update(String(stat.mode))
          // Never follow a symlink outside the worktree. If an unreadable file
          // or a racing delete defeats the snapshot, disable this sample.
          if (stat.isSymbolicLink()) hash.update(await readlink(file))
          else if (stat.isFile()) hash.update(await readFile(file))
        }
        return hash.digest('hex')
      } catch {
        return null
      }
    },
    async runAiStep({ runtimeProviderOverride, coreRun, prompt, sessionId, provider, model, effort, profileName, cwd, repoDir, executionManifest, onLine, onRawLine, onSpawn, aiStepTimeoutMs, idleTimeoutMs }) {
      const adapter = getAdapter(provider)
      await runPortLeases.ensure(repoDir ?? cwd)
      // First iteration spawns headless (rail-job); subsequent iterations resume
      // the session so the agent keeps prior context across iterations.
      const action = sessionId ? 'chat-resume' : 'rail-job'
      // Relocated project: spawn cwd is the workspace (where `.claude/commands`
      // live, so native `/specrails:*` slash commands resolve). Surface the repo
      // for the pipeline's I/O exactly like QueueManager: SPECRAILS_REPO_DIR +
      // claude `--add-dir <repoDir>` (see the shared helpers above). Best-effort
      // agent self-heal on Windows.
      const baseEnv = resolveEnv(coreRun ? undefined : providerEnvAllowlist(adapter))
      const existingContext = coreRun ? runtimeContextPath(cwd, coreRun.runId, baseEnv) : undefined
      const programmatic = coreRun && existingContext && (coreRun.implementation || (coreRun.verificationStep && existsRuntimeRequest(existingContext)))
      const baseStepEnv = programmatic ? programmaticStepEnv(baseEnv, repoDir, executionManifest) : withProfileEnv(aiStepEnv(baseEnv, repoDir, executionManifest), provider, profileName)
      const core = coreRun ? prepareCoreExecution({ run: coreRun, cwd, repoDir, manifest: executionManifest, env: baseStepEnv, sourcePath: executionManifest ? undefined : opts.sourcePath?.(), workspacePaths: executionManifest ? undefined : opts.workspacePaths?.(), selectedWorkspacePaths: coreRun?.workspacePaths }) : undefined
      const stepEnv = core?.env ?? baseStepEnv
      if (coreRun?.implementation && core) {
        completionContexts.set(coreRun.runId, { cwd, contextPath: core.contextPath, env: stepEnv, runId: coreRun.runId })
        const admitted = existsRuntimeRequest(core.contextPath)
        // Repeated implementation nodes may validate completed work, but may
        // never silently replay an interrupted mutating phase.
        return runAgentRuntimeInvocation({
          contextPath: core.contextPath, cwd, env: { ...programmaticStepEnv(resolveEnv(), repoDir, executionManifest), SPECRAILS_EXECUTION_CONTEXT: core.contextPath }, configPath: runtimeConfigPath(cwd),
          change: runtimeChangeName(coreRun.runId), resume: admitted, projectRuntime: opts.projectRuntime?.(),
          defaultProvider: provider, providerOverride: runtimeProviderOverride,
          onLine, onRawLine, onSpawn, timeoutMs: aiStepTimeoutMs,
        })
      }
      if (coreRun?.verificationStep && core && existsRuntimeRequest(core.contextPath)) {
        const checked = checkCoreCompletion(core.contextPath, cwd, { ...programmaticStepEnv(resolveEnv(), repoDir, executionManifest), SPECRAILS_EXECUTION_CONTEXT: core.contextPath }, coreRun.runId)
        return { text: checked.valid ? 'VERIFICATION: PASS — Core verified the exact implementation and review.' : checked.reason ?? 'Core verification failed', failed: !checked.valid, errorText: checked.reason, provider: 'agent-runtime', model: 'deterministic-verification', cost: 0, tokensIn: 0, tokensOut: 0, tokens: 0, estimated: false, durationMs: 0 }
      }
      let extraArgs = aiStepExtraArgs(adapter, cwd, repoDir, executionManifest)
      const pluginScope = adapter.id === 'codex' ? opts.pluginScope?.() : undefined
      const pluginArgs = buildCodexPluginArgs({ providerId: adapter.id, stateRoot: pluginScope?.stateRoot ?? stepEnv.SPECRAILS_WORKSPACE_DIR ?? cwd, repositoryPath: repoDir ?? cwd, legacyProviderId: pluginScope?.legacyProviderId })
      if (pluginArgs.length) extraArgs = [...(extraArgs ?? []), ...pluginArgs]
      const effectivePrompt = formatProviderCommand(
        adapter,
        [core?.promptPrefix, prompt].filter(Boolean).join('\n\n'),
        cwd,
        sessionId ?? undefined,
      )
      const buildOpts = {
        prompt: effectivePrompt,
        ...(adapter.id === 'claude' || isLocalAdapterId(adapter.id) ? { systemPrompt: FOREGROUND_RULE } : {}),
        model,
        sessionId: sessionId ?? undefined,
        reasoning_effort: effort,
        ...(executionManifest ? { scopedWorkingDirectories: true } : {}),
        extraArgs,
      }
      if (repoDir) { try { ensureFrameworkCommandSubtrees(cwd, adapter.projectDirName) } catch { /* best-effort */ } }
      // Pre-trust the spawn dir so headless claude honours the overlaid
      // `.claude/settings.json` permissions.allow (else "workspace not trusted").
      try { ensureClaudeTrusted(adapter.id, [cwd, repoDir, ...(executionManifest?.repositories.map((repo) => repo.worktreePath) ?? [])]) } catch { /* best-effort */ }
      // Gemini acknowledges project agents before headless execution. Rails
      // using the loop engine need the same adapter preparation as queue jobs.
      try { adapter.prepareHeadlessSpawn?.(cwd) } catch (err) {
        console.warn(`[loop] provider preparation failed: ${(err as Error).message}`)
      }
      let text = ''
      // The adapter parses provider failures (codex `turn.failed`, etc.) into a
      // structured `error` event on the stdout stream — capture its message so we
      // surface the REAL reason (e.g. "You've hit your usage limit") instead of
      // the `stderrTail`, which often holds only an informational line.
      let errorText: string | undefined
      // Idle watchdog (loop-step-idle): the child produced NO stdout/stderr for
      // the idle budget — a wedge, not a slow step. Flagged separately from the
      // wall-clock timeout so the engine can retry the step once by resume.
      let stalled = false
      // The provider flagged the final `result` as an error (claude
      // `is_error: true` — a usage/rate-limit notice returned AS the reply).
      let resultIsError = false
      let liveBackgroundTasks: string[] = []
      const providerEnv = buildProviderEnv(adapter, buildOpts, stepEnv)
      if (core && coreRun) completionContexts.set(coreRun.runId, { cwd, contextPath: core.contextPath, env: providerEnv, runId: coreRun.runId })
      const effectiveIdleTimeoutMs = idleTimeoutMs ?? inactivityTimeoutMs()
      const wallStartedAt = Date.now()
      const res = await runAiCliInvocation({
        adapter,
        action,
        buildOpts,
        cwd,
        env: providerEnv,
        // 0 ⇒ watchdog disabled (factory loops run untimed; the loop's
        // maxIterations / cost cap remain the runaway guards).
        timeoutMs: (aiStepTimeoutMs ?? AI_STEP_TIMEOUT_MS) > 0 ? (aiStepTimeoutMs ?? AI_STEP_TIMEOUT_MS) : undefined,
        // The engine's explicit bound wins, including 0. Direct callers retain
        // the existing env-resolved watchdog when no bound was supplied.
        inactivityTimeoutMs: effectiveIdleTimeoutMs > 0 ? effectiveIdleTimeoutMs : undefined,
        onInactivityTimeout: () => { stalled = true },
        onSpawn,
        // Two complementary streams, mirroring QueueManager's contract:
        //  • RAW JSONL via onStdoutLine → engine emits parsed `event`s that drive
        //    JobStatusPanel activity (LogViewer SKIPS these to avoid dupes).
        //  • display text/tools via onEvent → engine emits `log` lines that
        //    LogViewer actually RENDERS (the visible transcript).
        onStdoutLine: (line) => {
          if (adapter.id === 'claude') {
            try { liveBackgroundTasks = readClaudeBackgroundTasks(JSON.parse(line)) ?? liveBackgroundTasks } catch { /* ordinary output */ }
          }
          onRawLine?.(line)
        },
        onEvent: (ev) => {
          if (ev.kind === 'text-delta') { text += ev.text; onLine?.(ev.text) }
          else if (ev.kind === 'tool-use') onLine?.(`🔧 ${ev.name} ${ev.inputPreview ?? ''}`.trim())
          else if (ev.kind === 'error' && ev.message) errorText = ev.message
          else if (ev.kind === 'result') {
            const terminalError = terminalResultError(ev.payload)
            errorText = terminalError ?? errorText
            if (ev.isError || terminalError) resultIsError = true
          }
        },
      })
      // The kill-switch one-shot transport cannot continue a resident parent.
      // Never certify a clean CLI exit as completed work if its workers were
      // still pending. Interactive mode can join them in the same session.
      if (liveBackgroundTasks.length > 0 && !errorText) {
        errorText = `Agent exited with ${liveBackgroundTasks.length} unfinished background task(s); implementation step is incomplete.`
      }
      const failed =
        res.spawnFailed ||
        res.timedOut ||
        res.code !== 0 ||
        errorText !== undefined ||
        resultIsError
      if (res.spawnFailed) {
        errorText = errorText ?? `failed to spawn "${adapter.binary}" (on PATH?)`
        const msg = `AI step: ${errorText}`
        console.error(`[loop] ${msg}`)
        onLine?.(msg, 'stderr')
      } else if (stalled) {
        // The inactivity watchdog tore the child down (settles timedOut too, so
        // this branch must precede the wall-clock one). The engine retries once.
        errorText = AI_STEP_STALLED_ERROR
        const msg = `AI step: ${adapter.binary} produced no output for ${Math.round(effectiveIdleTimeoutMs / 1000)}s — stalled`
        console.error(`[loop] ${msg}`)
        onLine?.(msg, 'stderr')
      } else if (res.timedOut) {
        // A wedged/unresponsive provider settles with code=null + timedOut. Count
        // it as a failure so the engine's fail-fast can bail instead of paying the
        // full timeout every pass.
        errorText = errorText ?? `${adapter.binary} timed out`
        const msg = `AI step: ${errorText}`
        console.error(`[loop] ${msg}`)
        onLine?.(msg, 'stderr')
      } else if (resultIsError) {
        // The provider returned an error AS the reply (claude `is_error: true`
        // — typically a usage/rate-limit notice). The text IS the reason.
        errorText = errorText ?? (text.trim().slice(-300) || 'the provider returned an error result')
        const msg = `AI step: provider returned an error result — ${errorText}`
        console.error(`[loop] ${msg}`)
        onLine?.(msg, 'stderr')
      } else if (res.code !== 0) {
        // Prefer the adapter's structured error (e.g. codex `turn.failed`:
        // "You've hit your usage limit") over `stderrTail`, which for codex holds
        // only the informational "Reading additional input from stdin…" line.
        const reason = errorText ?? (res.stderrTail ? res.stderrTail.slice(0, 300) : '')
        errorText = reason || `${adapter.binary} terminated without a successful exit (code=${res.code})`
        const msg = `AI step: ${adapter.binary} exited code=${res.code}${reason ? ` — ${reason}` : ''}`
        console.error(`[loop] ${msg}`)
        onLine?.(msg, 'stderr')
      } else if (errorText) {
        // A normalized provider error is terminal even if an upstream CLI
        // anomalously reports a clean process exit.
        const msg = `AI step: ${adapter.binary} reported an error — ${errorText}`
        console.error(`[loop] ${msg}`)
        onLine?.(msg, 'stderr')
      }
      const { result, estimated } = finaliseInvocationResult(adapter, res.events, {
        fallbackModel: model,
        durationMs: Math.max(0, Date.now() - wallStartedAt),
      })
      const tokensIn = result.tokens_in
      const tokensOut = result.tokens_out
      const tokensCacheRead = result.tokens_cache_read
      const tokensCacheCreate = result.tokens_cache_create
      const tokens = tokensIn === undefined && tokensOut === undefined
        ? undefined
        : (tokensIn ?? 0) + (tokensOut ?? 0)
      return {
        text,
        sessionId: res.sessionId ?? undefined,
        cost: result.total_cost_usd,
        // Derived scalar = input+output ONLY (legacy semantics). It feeds the
        // in-memory running total + cost-uncertainty heuristic AND the job-level
        // tokens_out counter (loop_runs / job.finalized), so it must NOT include
        // cache tokens or the claude loop-job token display would inflate. The
        // full cache breakdown is persisted to the ai_invocations row via the
        // structured tokensCacheRead/tokensCacheCreate fields below.
        tokens,
        tokensIn,
        tokensOut,
        tokensCacheRead,
        tokensCacheCreate,
        durationMs: result.duration_ms,
        durationApiMs: result.duration_api_ms,
        numTurns: result.num_turns,
        provider: adapter.id,
        model: result.model ?? model,
        estimated,
        failed,
        errorText,
        ...(stalled ? { stalled: true } : {}),
        ...(resultIsError ? { resultIsError: true } : {}),
      }
    },

    /**
     * Interactive upgrade for an ai-step (all-jobs-interactive default): when
     * the kill-switch is on (SPECRAILS_INTERACTIVE_JOBS !== 'false') AND the
     * provider supports persistent stdin (claude), return a resident-session
     * spawn plan — same binary, same cwd, same env, same repo extraArgs as the
     * one-shot spawn above, but with the `chat-stream` argv (prompt rides stdin
     * as the first stream-json frame; slash commands expand there too,
     * spike-verified on claude 2.1.198). Null ⇒ the engine one-shots the step
     * (non-claude providers, or the kill-switch) — byte-identical legacy.
     */
    planInteractiveAiStep({ coreRun, provider, model, effort, profileName, cwd, repoDir, executionManifest, sessionId, aiStepTimeoutMs, idleTimeoutMs }) {
      if (coreRun?.implementation || coreRun?.verificationStep) {
        const env = resolveEnv()
        const root = env.SPECRAILS_TICKETS_PATH ? dirname(dirname(env.SPECRAILS_TICKETS_PATH)) : cwd
        const contextPath = join(root, '.specrails', 'pipeline', coreRun.runId, 'desktop-context.json')
        if (coreRun.implementation || existsRuntimeRequest(contextPath)) return null
      }
      if (!isInteractiveJobsEnabled()) return null
      const adapter = getAdapter(provider)
      if (!adapter.capabilities.persistentStdin) return null
      const baseStepEnv = withProfileEnv(aiStepEnv(resolveEnv(coreRun ? undefined : providerEnvAllowlist(adapter)), repoDir, executionManifest), provider, profileName)
      const core = coreRun ? prepareCoreExecution({ run: coreRun, cwd, repoDir, manifest: executionManifest, env: baseStepEnv, sourcePath: executionManifest ? undefined : opts.sourcePath?.(), workspacePaths: executionManifest ? undefined : opts.workspacePaths?.(), selectedWorkspacePaths: coreRun?.workspacePaths }) : undefined
      const stepEnv = core?.env ?? baseStepEnv
      const extraArgs = aiStepExtraArgs(adapter, cwd, repoDir, executionManifest)
      if (repoDir) { try { ensureFrameworkCommandSubtrees(cwd, adapter.projectDirName) } catch { /* best-effort */ } }
      // Pre-trust the spawn dir so headless claude honours the overlaid
      // `.claude/settings.json` permissions.allow (else "workspace not trusted").
      try { ensureClaudeTrusted(adapter.id, [cwd, repoDir, ...(executionManifest?.repositories.map((repo) => repo.worktreePath) ?? [])]) } catch { /* best-effort */ }
      try { adapter.prepareHeadlessSpawn?.(cwd) } catch (err) {
        console.warn(`[loop] provider preparation failed: ${(err as Error).message}`)
      }
      const buildOpts = {
        // chat-stream feeds the prompt over stdin per-turn, so the argv `prompt`
        // is unused — pass empty to satisfy the shared SpawnOptions shape.
        prompt: '',
        model,
        // Mid-pass continuity: resume the previous step's session, exactly like
        // the one-shot path's chat-resume. Absent on a fresh pass (the engine
        // drops the session id at an iterate-loop's loop-back).
        sessionId: sessionId ?? undefined,
        reasoning_effort: effort,
        ...(executionManifest ? { scopedWorkingDirectories: true } : {}),
        extraArgs,
      }
      const args = adapter.buildArgs('chat-stream', buildOpts)
      const providerEnv = buildProviderEnv(adapter, buildOpts, stepEnv)
      if (core && coreRun) completionContexts.set(coreRun.runId, { cwd, contextPath: core.contextPath, env: providerEnv, runId: coreRun.runId })
      const effectiveIdleTimeoutMs = idleTimeoutMs ?? inactivityTimeoutMs()
      return {
        adapter,
        spec: { binary: adapter.binary, args, cwd, env: providerEnv },
        // The loop's ai-step timeout bounds the WHOLE step, interactive
        // included. 0 ⇒ unbounded (the engine skips arming the step timer).
        ...(core?.promptPrefix ? { promptPrefix: core.promptPrefix } : {}),
        stepTimeoutMs: aiStepTimeoutMs ?? AI_STEP_TIMEOUT_MS,
        // Keep the old field for callers that already inspect the plan.
        inactivityTimeoutMs: effectiveIdleTimeoutMs,
        ...(effectiveIdleTimeoutMs > 0 ? { idleTimeoutMs: effectiveIdleTimeoutMs } : {}),
      }
    },

    validateCoreCompletion({ coreRun, provider, model, effort, profileName, cwd, repoDir, executionManifest }) {
      const baseEnv = resolveEnv()
      const programmatic = existsRuntimeRequest(runtimeContextPath(cwd, coreRun.runId, baseEnv))
      const baseStepEnv = programmatic ? programmaticStepEnv(baseEnv, repoDir, executionManifest) : withProfileEnv(aiStepEnv(baseEnv, repoDir, executionManifest), provider, profileName)
      const core = prepareCoreExecution({ run: coreRun, cwd, repoDir, manifest: executionManifest, env: baseStepEnv, sourcePath: executionManifest ? undefined : opts.sourcePath?.(), workspacePaths: executionManifest ? undefined : opts.workspacePaths?.(), selectedWorkspacePaths: coreRun?.workspacePaths })
      if (existsRuntimeRequest(core.contextPath)) return checkCoreCompletion(core.contextPath, cwd, { ...programmaticStepEnv(resolveEnv(), repoDir, executionManifest), SPECRAILS_EXECUTION_CONTEXT: core.contextPath }, coreRun.runId)
      const env = buildProviderEnv(getAdapter(provider), { prompt: '', model, reasoning_effort: effort }, core.env)
      return checkCoreCompletion(core.contextPath, cwd, env, coreRun.runId)
    },

    async runShell({ command, cwd, repoDir, onLine, onSpawn, timeoutMs }) {
      await runPortLeases.ensure(repoDir ?? cwd)
      const env = withRunPortEnv(resolveEnv([]), repoDir ?? cwd)
      return runShellCommand(command, repoDir ?? cwd, repoDir ? { ...env, SPECRAILS_REPO_DIR: repoDir } : env, timeoutMs ?? SHELL_TIMEOUT_MS, onLine, onSpawn)
    },

    async runDecider({ systemPrompt, userPrompt, provider, model, effort, cwd, repoDir, executionManifest, onRawLine, onSpawn, timeoutMs }) {
      const adapter = getAdapter(provider)
      let text = ''
      let errorText: string | undefined
      const baseEnv = resolveEnv(providerEnvAllowlist(adapter))
      const decEnv = aiStepEnv(baseEnv, repoDir, executionManifest)
      // spec-gen is a one-shot, system-prompted invocation (workspace-write on
      // codex, not full-access) — appropriate for a read-only judgment.
      //
      // The Decider judges the goal from the prompt it is GIVEN (goal + spec +
      // iteration history) and must answer with a single JSON object, so it
      // needs no tools. Granting them was actively harmful on claude: with
      // `--max-turns 1`, one Read/Grep call consumes the whole turn budget and
      // the run ends `error_max_turns` BEFORE the verdict is emitted. A failed
      // Decider invocation is forced to `continue` below, so every such run
      // silently discarded a real STOP verdict and burned another iteration.
      // `pureOutputToolPolicy` picks the tightest boundary the CLI enforces:
      // 'none' on claude, 'read-only' on codex/gemini (byte-identical to the
      // previous behaviour there). The null case is unreachable — `run()`
      // rejects a decider graph whose provider cannot enforce 'read-only'.
      const toolPolicy = pureOutputToolPolicy(adapter) ?? 'read-only'
      const buildOpts = { prompt: userPrompt, systemPrompt, model, maxTurns: 1, reasoning_effort: effort, toolPolicy, ...(executionManifest ? { extraArgs: aiStepExtraArgs(adapter, cwd, repoDir, executionManifest) } : {}) }
      const wallStartedAt = Date.now()
      const res = await runAiCliInvocation({
        adapter,
        action: 'spec-gen',
        buildOpts,
        cwd,
        env: buildProviderEnv(adapter, buildOpts, decEnv),
        timeoutMs: timeoutMs ?? DECIDER_TIMEOUT_MS,
        onSpawn,
        onStdoutLine: onRawLine,
        onEvent: (ev) => {
          if (ev.kind === 'text-delta') text += ev.text
          else if (ev.kind === 'error' && ev.message) errorText = ev.message
          else if (ev.kind === 'result') errorText = terminalResultError(ev.payload) ?? errorText
        },
      })
      // A streamed verdict from an interrupted/failed invocation is not an
      // authoritative completion gate, even when the partial JSON parses.
      const failed = res.spawnFailed || res.timedOut || res.code !== 0 || errorText !== undefined
      const decision = failed
        ? { continue: true, blocked: false, parsed: false, reasoning: errorText ?? (res.timedOut ? 'Decider timed out; verification is incomplete.' : res.stderrTail || 'Decider failed; verification is incomplete.') }
        : parseDeciderDecision(text)
      const { result, estimated } = finaliseInvocationResult(adapter, res.events, {
        fallbackModel: model,
        durationMs: Math.max(0, Date.now() - wallStartedAt),
      })
      const tokensIn = result.tokens_in
      const tokensOut = result.tokens_out
      const tokensCacheRead = result.tokens_cache_read
      const tokensCacheCreate = result.tokens_cache_create
      const tokens = tokensIn === undefined && tokensOut === undefined
        ? undefined
        : (tokensIn ?? 0) + (tokensOut ?? 0)
      return {
        ...decision,
        cost: result.total_cost_usd,
        // Derived scalar = input+output ONLY (legacy semantics). It feeds the
        // in-memory running total + cost-uncertainty heuristic AND the job-level
        // tokens_out counter (loop_runs / job.finalized), so it must NOT include
        // cache tokens or the claude loop-job token display would inflate. The
        // full cache breakdown is persisted to the ai_invocations row via the
        // structured tokensCacheRead/tokensCacheCreate fields below.
        tokens,
        tokensIn,
        tokensOut,
        tokensCacheRead,
        tokensCacheCreate,
        durationMs: result.duration_ms,
        durationApiMs: result.duration_api_ms,
        numTurns: result.num_turns,
        sessionId: res.sessionId ?? undefined,
        provider: adapter.id,
        model: result.model ?? model,
        estimated,
      }
    },
  }
}
