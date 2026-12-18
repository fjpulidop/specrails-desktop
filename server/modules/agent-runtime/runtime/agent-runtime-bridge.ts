import { pythonEnvironmentPlan, suggestVerificationCommands } from './agent-runtime-verification-suggestions'
import { writeRuntimeHistory } from './agent-runtime-history'
import { toolRepositories, type RuntimeLogRepository } from './agent-runtime-repositories'
import { createVerificationLogProjection } from './agent-runtime-verification-log'
import { bindWorkflowRoleDefaults, bindWorkflowRoleSelections, fillDefaultRoleModels, resolveEffectiveRuntimeConfig } from './agent-runtime-effective-config'
import { spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, posix, relative, resolve, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { findCoreAgentRuntimeCli, loadCoreAgentRuntime, validateRequestedRoleEfforts } from './agent-runtime-loader'
import { retainAgentRuntime, prepareRetainedAgentRuntime, resolveRetainedAgentRuntime } from './agent-runtime-package'
import { ROLE_PROMPT_MAX_CHARS, loadLoopRuntimeConfig, type LoopRuntimeSettings, loadRuntimeConfigFile, loadRuntimeRoleOverrides, effectiveRuntimeRolePrompts, mergeProjectRolePrompts, describeRoleDefinitions, formatRoleDefinitionFacts, type RoleDefinitionFacts, resolveInheritedRolePrompts, stripDesktopConnectionFields, coreConnectionFieldGates, coreSupportsSetupCommands, applyEffortModeGate } from './agent-runtime-settings'
import { resolveCoreNodeRuntime } from '../../../core-node-runtime'
import { coreChildSpawnOptions, trackCoreChild } from '../../../util/core-child-process'
import { treeKillSafe, windowsSpawnEnv } from '../../../util/win-spawn'
import { withoutDesktopCoreSelection } from '../../../util/desktop-core-env'
import { withHeadlessContract } from '../../../util/headless-env'
import { headlessGuardLogLine, resolveRunHeadlessGuard, withElectronHeadlessGuard } from './agent-runtime-headless-guard'
import type { DefinitionCompletion, DefinitionHostPause, DefinitionInterrupt, DefinitionPrepared } from '../../loops/runtime/loop-definition-run'
import type { RuntimeConfig } from './agent-runtime-settings'
import type { AiStepResult } from '../../loops/runtime/loop-run-manager'
import { coreDefaultMaxTurns, withTurnLimitHint } from '../../loops/runtime/loop-turn-limits'
import { observeQuotaFrame } from '../../provider-quota/runtime/stream-observer'
import { acceptedRouteOverrides, applyRouteOverrides, gateRouteOverrideEffortMode, recordAcceptedRouteOverride, type DefinitionRouteOverride } from './agent-runtime-route-overrides'

export function runtimeChangeName(runId: string): string {
  return 'runtime-' + createHash('sha256').update(runId).digest('hex').slice(0, 20)
}

/**
 * Host checks belong to the directory the user registered: for a package of a
 * larger checkout (Core scope) they run in that package, never at the checkout
 * root where a monorepo test script fans out to every workspace. An explicit
 * cwd is relative to the registered directory; one already inside the scope is kept.
 */
export function scopedHostChecks<T extends { repositoryId: string; cwd?: string }>(checks: readonly T[], repositories: ReadonlyArray<{ id: string; path?: string; scope?: string[]; registeredScope?: string[] }> = []): T[] {
  return checks.flatMap(check => {
    const repository = repositories.find(repository => repository.id === check.repositoryId)
    const scopes = repository?.scope
    if (!repository || !scopes?.length) return [check]
    if (check.cwd === undefined) return scopes.map((scope, index) => ({ ...check, cwd: scope,
      ...((check as { key?: string }).key && scopes.length > 1 ? { key: (check as T & { key: string }).key.slice(0, 90) + '-workspace-' + index } : {}),
    }))
    const declared = repository.registeredScope
    const inputCwd = check.cwd.replace(/\\/g, '/')
    const rawCwd = isAbsolute(inputCwd) && repository.path ? relative(repository.path, inputCwd).split(sep).join('/') : inputCwd
    if (!isAbsolute(rawCwd) && declared?.some(root => rawCwd === root || rawCwd.startsWith(root + '/')) && !scopes.some(root => rawCwd === root || rawCwd.startsWith(root + '/'))) return []
    let cwd = check.cwd.replace(/\\/g, '/')
    if (isAbsolute(cwd)) {
      if (!repository.path) throw new Error('Verification workspace root is unavailable')
      cwd = relative(repository.path, cwd).split(sep).join('/')
    } else {
      const normalized = posix.normalize(cwd)
      if (scopes.some(scope => cwd === scope || cwd.startsWith(scope + '/'))) cwd = normalized
      else if (scopes.length === 1) cwd = posix.join(scopes[0], normalized)
      else throw new Error('Verification must select an explicit workspace cwd when several scopes are configured')
    }
    cwd = posix.normalize(cwd)
    if (!scopes.some(root => cwd === root || cwd.startsWith(root + '/'))) throw new Error(`Verification cwd ${JSON.stringify(check.cwd)} escapes the selected code workspace ${scopes.join(', ')}`)
    return [{ ...check, cwd }]
  })
}

/** Discover only checks belonging to the admitted worktrees. Explicit host
 * checks win; inferred commands are frozen per run, never saved to project settings. */
function completeHostChecks(config: RuntimeConfig, repositories: Array<RuntimeLogRepository & { scope?: string[] }>, setupSupported = false): void {
  for (const repository of repositories) {
    if (config.verification.some(check => check.repositoryId === repository.id) || !repository.path) continue
    // A Python project pinning an interpreter (its image, a version file) runs its checks in a
    // venv built from that interpreter, not on a newer system python3 that may refuse installs.
    const python = setupSupported && !repository.scope?.length && !config.setup?.some(command => command.repositoryId === repository.id)
      ? pythonEnvironmentPlan({ id: repository.id, path: repository.path }) : null
    if (python) {
      config.setup = [...(config.setup ?? []), ...python.setup]
      config.verification.push(...python.verification)
      continue
    }
    const workspacePaths = (repository.scope?.length ? repository.scope.map(scope => resolve(repository.path!, scope)) : [repository.path]).filter(workspace => existsSync(workspace))
    const root = realpathSync(repository.path)
    for (const workspace of workspacePaths) {
      const inside = relative(root, realpathSync(workspace))
      if (isAbsolute(inside) || inside === '..' || inside.startsWith('..' + sep)) throw new Error('Verification workspace escapes its admitted repository')
    }
    const suggestions = suggestVerificationCommands([{ id: repository.id, path: repository.path, workspacePaths }])
    config.verification.push(...suggestions.map(({ reason: _reason, ...check }) => check))
  }
}

/**
 * Configured-only gates cannot obtain missing checks from an agent later. Two kinds of node need none up front:
 * - a baseline: Core skips it cleanly when nothing is configured;
 * - a side check that routes `blocked`, in a workflow whose main verification collects an agent's checks.
 */
export function requiresConfiguredChecks(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false
  const body = value as { nodes?: Record<string, { kind?: string; params?: { commands?: unknown; additionalCommandsFrom?: unknown; unverified?: unknown; baseline?: unknown; hostBlockers?: unknown }; ends?: Record<string, unknown> }>; components?: Record<string, unknown> }
  const verifications = Object.values(body.nodes ?? {}).filter(node => node.kind === 'verify')
  const collectsChecks = verifications.some(node => node.params?.additionalCommandsFrom && node.params.baseline !== true)
  return verifications.some(({ params, ends }) => params?.commands === 'configured' && !params.additionalCommandsFrom && params.unverified !== true
    && params.baseline !== true && !(collectsChecks && params.hostBlockers === true && ends?.blocked))
    || Object.values(body.components ?? {}).some(requiresConfiguredChecks)
}

export const RUNTIME_HOST_ENV_KEYS = [
  'SPECRAILS_REPO_DIR', 'SPECRAILS_GIT_AUTO', 'SPECRAILS_REPO_MAP_PATH',
  'SPECRAILS_EXECUTION_CONTEXT', 'SPECRAILS_EXECUTION_MANIFEST', 'SPECRAILS_REPOSITORIES',
  'SPECRAILS_WORKSPACE_DIR', 'SPECRAILS_TICKETS_PATH', 'SPECRAILS_STATE_DIR',
  'SPECRAILS_BACKLOG_CONFIG_PATH', 'SPECRAILS_PROFILES_DIR',
  'SPECRAILS_PROFILE_PATH',
] as const

function saveHostContext(options: AgentRuntimeInvocationOptions): void {
  const file = join(dirname(options.contextPath), 'desktop-runtime-host.json')
  const serialized = JSON.stringify({ schemaVersion: 1, cwd: realpathSync(options.cwd), env: Object.fromEntries(
    RUNTIME_HOST_ENV_KEYS.filter(key => options.env[key] !== undefined).map(key => [key, options.env[key]]),
  ) }, null, 2) + '\n'
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  try { writeFileSync(file, serialized, { flag: 'wx', mode: 0o600 }) }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    if (readFileSync(file, 'utf8') !== serialized) throw new Error('Desktop runtime scope changed; resume using its frozen host context')
  }
}

/** Recover the original host scope; project settings may have changed since admission. */
export function readFrozenRuntimeHost(contextPath: string, baseEnv: NodeJS.ProcessEnv, runId: string): {cwd: string; env: NodeJS.ProcessEnv} {
  const context = JSON.parse(readFileSync(contextPath,'utf8')) as {runId?: unknown;backlogRoot?: string;artifactRoot?: string;repositories?: Array<{path?: string}>}
  const roots = [context.backlogRoot, ...(context.repositories ?? []).map(repository => repository.path)]
  if (context.runId !== runId || !context.repositories?.length || !context.repositories.some(repository => repository.path === context.artifactRoot) || roots.some(root => typeof root !== 'string' || !isAbsolute(root) || realpathSync(root) !== root)) throw new Error('runtime_scope_changed: Original workflow scope is unavailable')
  const host = JSON.parse(readFileSync(join(dirname(contextPath),'desktop-runtime-host.json'),'utf8')) as {schemaVersion?: number;cwd?: string;env?: Record<string,string>}
  if (host.schemaVersion !== 1 || typeof host.cwd !== 'string' || !roots.includes(host.cwd) || !host.env || typeof host.env !== 'object' || Array.isArray(host.env) || Object.entries(host.env).some(([key,value]) => !(RUNTIME_HOST_ENV_KEYS as readonly string[]).includes(key) || typeof value !== 'string') || host.env.SPECRAILS_GIT_AUTO !== 'false') throw new Error('runtime_host_invalid: Original workflow host settings are invalid')
  const env = {...baseEnv}
  for (const key of RUNTIME_HOST_ENV_KEYS) delete env[key]
  return {cwd:host.cwd,env:{...env,...host.env,SPECRAILS_EXECUTION_CONTEXT:contextPath}}
}

export interface AgentRuntimeInvocationOptions {
  contextPath: string
  cwd: string
  env: NodeJS.ProcessEnv
  configPath?: string
  definitionPath?: string
  engineVersion?: 2
  /** Pure compile callback receives the same effective config that Core will read. */
  onPrepared?(metadata: DefinitionPrepared): void
  prepareDefinition?(config: Readonly<RuntimeConfig>): unknown
  /** Explicit launch selections for custom roles declared by this definition. */
  loopConfig?: LoopRuntimeSettings
  workflowRoleBindings?: RuntimeConfig['roles']
  defaultProvider?: string
  /** A selected launch provider applies to every role; absent selection preserves role settings. */
  providerOverride?: { provider: string; model?: string; effort?: string }
  /** Project settings Core reads from its config (feedback-2026-10 phase 3),
   *  forwarded only when the active Core announces the matching capability. */
  projectRuntime?: { baselineOnTouch?: boolean; slotNote?: string | null }
  change?: string
  resume?: boolean
  approve?: string[]
  recover?: string[]
  invalidate?: string[]
  /** Answers the pending architect question on resume. */
  answer?: string
  /** Core `questionOptions`: the chosen option of the pending question (`--option`). */
  optionId?: string
  /** Core `questionOptions`: reject this approval interrupt with `reason` (`--reject … --reason …`). */
  reject?: string
  reason?: string
  interruptId?: string
  /** Host resolution of one pending `host-task` interrupt (Core `hostTasks`); requires `interruptId`. */
  hostResult?: { outcome: string; output?: unknown }
  /** Core `routeOverrides`: move roles to another provider/model/effort for the rest of the run (`--route-overrides`). */
  routeOverrides?: DefinitionRouteOverride
  /** Durable projection errors abort observation; ordinary log callbacks remain advisory. */
  onRuntimeEvent?(event: Record<string, unknown>): void
  timeoutMs?: number
  onLine?: (line: string, source?: 'stdout' | 'stderr', metadata?: { attemptId?: string }) => void
  onRawLine?: (line: string) => void
  onSpawn?: (child: ChildProcess) => void
  /**
   * Core `hostTaskInline` (contract 5.18): resolve a host task while Core waits in the same process instead of
   * exiting paused and being resumed. Null lets the run pause as without it. Used only when the run's Core
   * announces the capability; the time spent here does not count against `timeoutMs`.
   */
  onHostTask?: (interrupts: DefinitionInterrupt[]) => Promise<{ interruptId: string; result: { outcome: string; output?: unknown } } | null>
}

/** A retained Core package never changes (integrity-pinned), so its answer is kept per CLI path. */
const inlineHostTaskSupport = new Map<string, Promise<boolean>>()
async function retainedSupportsInlineHostTasks(cli: string, options: AgentRuntimeControlBase): Promise<boolean> {
  let known = inlineHostTaskSupport.get(cli)
  if (!known) {
    known = runControlProcess([cli, 'api'], options)
      .then(events => (events.find(event => event.type === 'runtime-api')?.capabilities as Record<string, unknown> | undefined)?.hostTaskInline === 1)
      .catch(() => false)
    inlineHostTaskSupport.set(cli, known)
  }
  return known
}

interface RuntimeResult {
  type: 'runtime-result'
  runId?: string
  status?: string
  engineVersion?: number
  error?: string | { code?: string; message?: string }
  /** Core contract 5.8+: structured classification of a failed or blocked run. */
  failure?: unknown
  /** Core `stopRecord`: the typed stop of the run (code, node, attempt, retryable, actor). */
  stop?: unknown
  completion?: DefinitionCompletion
  pendingInterrupts?: DefinitionInterrupt[]
  pendingApproval?: { stepId?: string; reason?: string }
  pendingQuestion?: { stepId?: string; question?: string }
  /** Present when a host `runtime pause` (not an interrupt) parked the run. */
  pause?: DefinitionHostPause
  usage?: { durationMs?: number | null }
  invocationUsage?: { costUsd?: number | null; inputTokens?: number | null; outputTokens?: number | null }
}

/** Provider CLIs that Core spawns inherit this environment. Gemini CLI refuses
 * headless runs in a folder the user never trusted interactively (exit 55), and
 * rail worktrees and fresh projects never are. Every other Desktop Gemini spawn
 * already trusts its admitted workspace the same way; an explicit value wins.
 * Runs are headless (`SPECRAILS_HEADLESS=1`): Core keeps every agent and
 * verification window hidden and unfocused from it. */
export function coreProviderEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const scoped = withHeadlessContract(withoutDesktopCoreSelection(env))
  return scoped.GEMINI_CLI_TRUST_WORKSPACE === undefined ? { ...scoped, GEMINI_CLI_TRUST_WORKSPACE: 'true' } : scoped
}

/** Core's blocker when characterization tests fail on the unchanged code (baseline on touch). */
export const BASELINE_CHARACTERIZATION_FAILED = 'baseline_characterization_failed'

/**
 * Human-readable text of a structured runtime error. The baseline blocker is
 * spelled out: the run stopped BEFORE the module was edited because the tests
 * that describe today's behaviour do not pass on today's code.
 */
export function runtimeErrorText(error: { code?: string; message?: string } | undefined): string | undefined {
  if (!error) return undefined
  if (error.code === BASELINE_CHARACTERIZATION_FAILED) {
    const detail = error.message?.trim()
    return `Baseline blocked: the characterization tests do not pass on the unchanged code, so the run stopped before editing the module. Fix the tests (or the verification plan) so they describe today's behaviour, then resume.${detail ? ` Core: ${detail}` : ''}`
  }
  return error.message
}

/**
 * Phase-3 config keys (Core contract 5.7). An older Core rejects unknown
 * keys, so `baselineOnTouch` and `architect.clarifications` reach Core only
 * when it announces `baselineOnTouch: 1` / `architectClarifications: 1`; the
 * project's `baselineOnTouch` setting turns the switch on. Mutates `config`.
 */
/** Core's resilience switches (config `resilience`), each one its own capability of the same name. */
export const RESILIENCE_SWITCHES = ['launchRetry', 'structuredReemit', 'toolIdleWindow'] as const

/**
 * Loops phase 1: Core's opt-in resilience switches. Each one is sent only when the active Core
 * announces the capability of the same name (an older Core rejects the unknown `resilience` key):
 * - `launchRetry`: a provider process that died before doing any work is launched again (15 s, 45 s),
 *   for read and write roles; no work means nothing changed, so it is safe for a write role too.
 * - `structuredReemit`: a structured reply still invalid after its repair turn gets one fresh
 *   read-only turn that re-emits it; Core flags an accepted one and the settlement records it as a
 *   relaxation (`structured_reemit`), never as a clean delivery.
 * - `toolIdleWindow`: while a tool call runs, the silence limit is the longest configured check plus
 *   two minutes instead of the plain idle limit.
 * Mutates `config`.
 */
export function applyResilienceSwitches(config: RuntimeConfig, capabilities: Record<string, number> | undefined): void {
  const resilience = Object.fromEntries(RESILIENCE_SWITCHES.filter(name => capabilities?.[name] === 1).map(name => [name, true]))
  if (Object.keys(resilience).length) config.resilience = resilience
  else delete config.resilience
}

export function applyPhase3RuntimeSwitches(config: RuntimeConfig, capabilities: Record<string, number> | undefined, project: { baselineOnTouch?: boolean } | undefined): void {
  if (capabilities?.baselineOnTouch === 1) {
    if (project?.baselineOnTouch) config.baselineOnTouch = true
  } else delete config.baselineOnTouch
  if (capabilities?.architectClarifications !== 1 && config.architect?.clarifications !== undefined) {
    const { clarifications: _dropped, ...architect } = config.architect
    if (Object.keys(architect).length) config.architect = architect
    else delete config.architect
  }
}

/**
 * A host fact every role of a new run reads (the project's execution slots):
 * appended to each role definition the run carries, never past the definition
 * limit. Absent roles keep Core's own default untouched. Resumes use the frozen config.
 */
export function appendRoleContextNote(config: RuntimeConfig, note: string | null | undefined): boolean {
  if (!note) return false
  let added = false
  const append = (text: string): string => {
    const joined = `${text.trimEnd()}\n\n${note}`
    if (joined.length > ROLE_PROMPT_MAX_CHARS) return text
    added = true
    return joined
  }
  for (const [role, text] of Object.entries(config.rolePrompts ?? {})) if (typeof text === 'string' && text.trim()) config.rolePrompts![role] = append(text)
  for (const descriptor of Object.values(config.roles ?? {})) if (descriptor && typeof descriptor.prompt === 'string' && descriptor.prompt.trim()) descriptor.prompt = append(descriptor.prompt)
  return added
}

/** Run-log line while the first launch on a new Core build prepares its retained package. */
export const CORE_PREPARING_LINE = '[runtime] Preparing the updated Core runtime (first run on this Core build; this takes a few seconds)…'

/** Run-log line naming the definition every role of the run received (source and short hash). */
export const ROLE_DEFINITIONS_LINE_PREFIX = '[runtime] role definitions: '

/**
 * The definition facts of one run, read from the config Core is about to receive. A workflow
 * definition names the roles it runs: only those are listed (the fixer stance rides on `developer`).
 */
export function runRoleDefinitionFacts(config: Pick<RuntimeConfig, 'rolePrompts' | 'roles'>, definition: unknown, input: {
  defaults: Parameters<typeof describeRoleDefinitions>[0]['defaults']
  overrides: Parameters<typeof describeRoleDefinitions>[0]['overrides']
  /** The run uses a loop's own agent settings (its explicit texts belong to the loop, not the project). */
  loop: boolean
  /** Roles whose short project text was added to the role's definition instead of replacing it. */
  projectAdditions?: Parameters<typeof describeRoleDefinitions>[0]['projectAdditions']
  /** Roles the host bound with its own default text (neither the loop's nor the project's). */
  workflowRoles?: readonly string[]
}): RoleDefinitionFacts {
  const declared = (definition as { roles?: unknown } | undefined)?.roles
  const used = Array.isArray(declared) ? new Set(declared.filter((role): role is string => typeof role === 'string')) : undefined
  const runs = (role: string): boolean => !used || used.has(role) || (role === 'fixer' && used.has('developer'))
  const definitions: Record<string, string | undefined> = {}
  for (const [role, text] of Object.entries(config.rolePrompts ?? {})) if (runs(role)) definitions[role] = text
  // As in Core, a `rolePrompts` entry wins over the prompt of a declared role with the same id.
  for (const [role, descriptor] of Object.entries(config.roles ?? {})) if (runs(role) && typeof descriptor.prompt === 'string' && definitions[role] === undefined) definitions[role] = descriptor.prompt
  return describeRoleDefinitions({
    definitions, defaults: input.defaults, overrides: input.overrides, projectAdditions: input.projectAdditions,
    ownSource: role => input.workflowRoles?.includes(role) ? 'workflow' : input.loop ? 'loop' : 'project',
  })
}

/** Core owns the complete agent workflow in one managed process. The existing
 * rail's cancellation and worktree ownership remain in Desktop. */
export async function runAgentRuntimeInvocation(options: AgentRuntimeInvocationOptions): Promise<AiStepResult> {
  const definitionEngine = options.engineVersion === 2 || options.definitionPath !== undefined || options.prepareDefinition !== undefined
  if (options.resume && (options.definitionPath || options.prepareDefinition || options.workflowRoleBindings || options.loopConfig)) throw new Error('Resume must use the frozen workflow definition and role bindings')
  const selectedCli = options.resume ? await resolveRetainedAgentRuntime(options.contextPath) : findCoreAgentRuntimeCli()
  let cli = selectedCli
  if (!cli) throw new Error('Programmatic agent runtime is enabled but its Core CLI is unavailable. Build or bundle the compatible Core runtime.')
  if (!options.resume && (!options.configPath || !options.change)) throw new Error('New programmatic runs require configuration and a change name')
  const admittedContext = JSON.parse(readFileSync(options.contextPath, 'utf8')) as { runId?: unknown; artifactRoot?: string; repositories?: Array<RuntimeLogRepository & { scope?: string[]; registeredScope?: string[] }> }
  if (typeof admittedContext.runId !== 'string') throw new Error('Core context is missing its run identity')
  const args = [cli, options.resume ? 'resume' : 'run', '--context', options.contextPath]
  let inlineHostTasks = false
  if (!options.resume) {
    if (!Array.isArray(admittedContext.repositories) || !admittedContext.repositories.length || admittedContext.repositories.some(repo => !repo || typeof repo.id !== 'string' || !repo.id)) throw new Error('Core context is missing its repository scope')
    const source = existsSync(options.configPath!) ? 'project-role' : 'default'
    // The engine owns the factory role definitions; a global override is ADDED to one unless it is a
    // marked, plausible full replacement. The Implement rail merges the result under any project text,
    // and loop recipes resolve their `inherit` definitions here.
    const builtinRolePrompts = (await loadCoreAgentRuntime()).rolePromptDefaults()
    const globalRoleOverrides = loadRuntimeRoleOverrides()
    const effectiveRolePrompts = effectiveRuntimeRolePrompts(builtinRolePrompts, globalRoleOverrides)
    const loopConfig = options.loopConfig && resolveInheritedRolePrompts(options.loopConfig, effectiveRolePrompts)
    const { config, origins } = resolveEffectiveRuntimeConfig(loopConfig ? loadLoopRuntimeConfig(options.configPath!, loopConfig, options.providerOverride ?? { provider: options.defaultProvider ?? 'claude' }) : loadRuntimeConfigFile(options.configPath!, options.defaultProvider), {
      repositoryIds: admittedContext.repositories.map(repo => repo.id), source: options.loopConfig ? 'loop-role' : source, providerOverride: options.loopConfig ? undefined : options.providerOverride,
    })
    config.verification = scopedHostChecks(config.verification, admittedContext.repositories)
    if (definitionEngine) completeHostChecks(config, admittedContext.repositories, coreSupportsSetupCommands((await loadCoreAgentRuntime()).api?.capabilities))
    // A project text is a role's whole definition, except one too short to be a definition: that is added (settings: mergeProjectRolePrompts).
    const projectRoles = loopConfig ? undefined : mergeProjectRolePrompts(effectiveRolePrompts, config.rolePrompts)
    if (projectRoles) config.rolePrompts = projectRoles.rolePrompts
    // Core rejects unknown connection keys: drop the desktop-only local-engine
    // fields (label/defaultModel/rates/supportsReasoningEffort) before Core sees it.
    const runtime = await loadCoreAgentRuntime()
    config.providers = stripDesktopConnectionFields(config.providers, coreConnectionFieldGates(runtime.api?.capabilities))
    if (runtime.api?.capabilities?.configurableGuardrails !== 1) delete (config as { guardrails?: unknown }).guardrails
    // Setup commands are a `setupCommands` capability: an older Core rejects the unknown key, so strip it and say so once in the run log.
    if (config.setup !== undefined && !coreSupportsSetupCommands(runtime.api?.capabilities)) {
      if (config.setup.length) { try { options.onLine?.(`[runtime] setup commands ignored: the installed Core does not advertise setupCommands (${config.setup.length} configured)\n`) } catch { /* Advisory log observer. */ } }
      delete config.setup
    } else if (config.setup) config.setup = scopedHostChecks(config.setup, admittedContext.repositories)
    applyPhase3RuntimeSwitches(config, runtime.api?.capabilities, options.projectRuntime)
    applyResilienceSwitches(config, runtime.api?.capabilities)
    // `effortMode` is an `effortPreference` capability: an older Core gets neither the key nor an effort that was only a preference.
    const gateEffortMode = (): void => {
      const dropped = applyEffortModeGate(config, runtime.api?.capabilities)
      if (dropped.length) { try { options.onLine?.(`[runtime] Reasoning effort: the preferred effort of ${dropped.join(', ')} is not sent (the installed Core does not advertise effortPreference); those roles run at the provider default.\n`) } catch { /* Advisory log observer. */ } }
    }
    gateEffortMode()
    if (definitionEngine && (runtime.api?.capabilities?.engineV2 !== 1 || runtime.api?.capabilities?.workflowDefinitions !== 1)) throw new Error('engine_unsupported: Update Core to run workflow definitions')
    inlineHostTasks = Boolean(options.onHostTask && definitionEngine && runtime.api?.capabilities?.hostTaskInline === 1)
    const compilationConfig = structuredClone(config)
    if (options.workflowRoleBindings) {
      compilationConfig.roles = { ...compilationConfig.roles, ...structuredClone(options.workflowRoleBindings) }
      fillDefaultRoleModels(compilationConfig)
    }
    const draft = definitionEngine ? options.prepareDefinition
      ? options.prepareDefinition(compilationConfig)
      : options.definitionPath ? JSON.parse(readFileSync(options.definitionPath, 'utf8')) : undefined : undefined
    if (definitionEngine && !draft) throw new Error('A new Core workflow requires a definition')
    if (requiresConfiguredChecks(draft)) {
      const missing = admittedContext.repositories.filter(repository => !config.verification.some(check => check.repositoryId === repository.id))
      if (missing.length) throw new Error(`verification_checks_missing: No configured or detected verification commands for ${missing.map(repository => repository.name ?? repository.id).join(', ')}. Configure checks in project agent-runtime settings before starting this workflow.`)
      if (config.verification.length > 100) throw new Error('verification_checks_limit: This workflow supports at most 100 verification commands. Reduce the configured checks before starting it.')
    }
    const selectedOrigins = bindWorkflowRoleSelections(config, draft, options.workflowRoleBindings)
    if (options.loopConfig && (draft as { roles?: string[] } | undefined)?.roles?.includes('loop-decider') && !config.roles?.['loop-decider']) throw new Error('The loop must define its loop-decider agent')
    const workflowOrigins = { ...bindWorkflowRoleDefaults(config, draft), ...selectedOrigins }
    if (options.loopConfig) for (const role of Object.keys(config.roles ?? {})) workflowOrigins[role] = 'loop-role'
    const override = options.loopConfig ? undefined : options.providerOverride
    // Which definition every role of this run received (source + hash): said once in the run log and frozen with the run.
    const roleDefinitions = runRoleDefinitionFacts(config, draft, { defaults: builtinRolePrompts, overrides: globalRoleOverrides, loop: Boolean(options.loopConfig), projectAdditions: projectRoles?.additions, workflowRoles: Object.entries(workflowOrigins).filter(([, origin]) => origin === 'inherited-reviewer-engine').map(([role]) => role) })
    // Roles bound after the first pass (workflow role selections) go through the same gate.
    gateEffortMode()
    // Execution slots the project declares: one line in every role's context (after the definition facts above).
    if (appendRoleContextNote(config, options.projectRuntime?.slotNote)) { try { options.onLine?.('[runtime] Execution slots: the roles run the project\'s slot classes through sr-slot\n') } catch { /* Advisory log observer. */ } }
    if (runtime.validateRuntimeConfigAsync) await runtime.validateRuntimeConfigAsync(JSON.parse(JSON.stringify(config)))
    else runtime.validateRuntimeConfig(JSON.parse(JSON.stringify(config)))
    validateRequestedRoleEfforts(runtime, config)
    // The first launch on a new Core build copies and digests its package (~7 s, off the
    // event loop): say so in the run log instead of leaving it silent.
    const preparationStarted = Date.now()
    const runLog = (line: string) => { try { options.onLine?.(line) } catch { /* Advisory log observer. */ } }
    if (await prepareRetainedAgentRuntime(cli, { onPreparing: () => runLog(`${CORE_PREPARING_LINE}\n`) })) runLog(`[runtime] Core runtime ready (${((Date.now() - preparationStarted) / 1000).toFixed(1)} s)\n`)
    cli = retainAgentRuntime(cli, options.contextPath)
    args[0] = cli
    if (Object.keys(roleDefinitions).length) runLog(`${ROLE_DEFINITIONS_LINE_PREFIX}${formatRoleDefinitionFacts(roleDefinitions)}\n`)
    saveHostContext(options)
    const selectionFile = join(dirname(options.contextPath), 'desktop-runtime-selection.json')
    const selection = JSON.stringify({ schemaVersion: 1, runId: admittedContext.runId, providerOverride: override ?? null, origins: { ...origins, ...workflowOrigins } }) + '\n'
    try { writeFileSync(selectionFile, selection, { flag: 'wx', mode: 0o600 }) }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || readFileSync(selectionFile, 'utf8') !== selection) throw new Error('Runtime selection provenance changed; start a new run') }
    const scopedPath = join(dirname(options.contextPath), 'desktop-runtime-config.json')
    const serialized = JSON.stringify(config, null, 2) + '\n'
    try { writeFileSync(scopedPath, serialized, { flag: 'wx', mode: 0o600 }) }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      if (readFileSync(scopedPath, 'utf8') !== serialized) throw new Error('Desktop runtime configuration changed; start a new run')
    }
    if (definitionEngine) {
      const validation = runtime.validateWorkflowDefinitionAsync
        ? await runtime.validateWorkflowDefinitionAsync(draft, { configPath: scopedPath, structural: false })
        : runtime.validateWorkflowDefinition(draft, { configPath: scopedPath, structural: false })
      if (!validation.ok) throw new Error('definition_invalid: ' + validation.errors.map(error => `${error.path ?? error.nodeId ?? 'graph'}: ${error.message}`).join('; '))
      const definitionPath = join(dirname(options.contextPath), 'desktop-workflow-definition.json')
      const serializedDefinition = JSON.stringify(validation.definition, null, 2) + '\n'
      try { writeFileSync(definitionPath, serializedDefinition, { flag: 'wx', mode: 0o600 }) }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || readFileSync(definitionPath, 'utf8') !== serializedDefinition) throw new Error('Frozen workflow definition changed; start a new run') }
      const pinPath = join(dirname(options.contextPath), 'desktop-runtime-package.json')
      // `roleDefinitions` rides in the frozen run metadata (`loop_runs.runtime_metadata_json`), which forks inherit.
      const prepared: DefinitionPrepared = { contextPath: options.contextPath, runtimeDirectory: dirname(options.contextPath), definitionPath, configPath: scopedPath, definitionHash: validation.version, definition: validation.definition as Record<string, unknown>, context: admittedContext as Record<string, unknown>, ...(existsSync(pinPath) ? {runtimeIdentity: JSON.parse(readFileSync(pinPath,'utf8')) as Record<string,unknown>} : {}), ...(Object.keys(roleDefinitions).length ? { roleDefinitions } : {}) }
      options.onPrepared?.(prepared)
      args.push('--definition', definitionPath)
    }
    args.push('--config', scopedPath, '--change', options.change!)
  }
  const definitionFile = join(dirname(options.contextPath), 'desktop-workflow-definition.json')
  const requiresVerified = definitionEngine && (JSON.parse(readFileSync(definitionFile, 'utf8')) as { delivery?: { requiresVerified?: boolean } }).delivery?.requiresVerified === true
  const frozenPath = join(dirname(options.contextPath), 'desktop-runtime-config.json')
  if (existsSync(frozenPath)) {
    const checks = (JSON.parse(readFileSync(frozenPath, 'utf8')) as RuntimeConfig).verification
    for (const check of checks) {
      const repository = admittedContext.repositories?.find(repo => repo.id === check.repositoryId)
      const cwd = repository?.path ? resolve(repository.path, check.cwd ?? repository.scope?.[0] ?? '.') : check.cwd
      try { options.onLine?.(`[verification scope] ${JSON.stringify({ repositoryId: check.repositoryId, workspace: repository?.name, cwd, command: check.command, args: check.args })}\n`) } catch { /* Advisory log observer. */ }
    }
  }
  if (existsSync(frozenPath)) {
    type Assignment = { provider: string; model?: string; maxTurns?: number }
    const frozen = JSON.parse(readFileSync(frozenPath, 'utf8')) as { agents: Record<string, Assignment>; fixer?: Assignment; roles?: Record<string, Assignment> }
    // A definition names the roles its steps run (Implement: plan/build/assess/correct); list exactly those with their turn ceiling.
    const definitionRoles = definitionEngine ? (JSON.parse(readFileSync(definitionFile, 'utf8')) as { roles?: unknown }).roles : undefined
    const used = Array.isArray(definitionRoles) ? new Set(definitionRoles.filter((role): role is string => typeof role === 'string')) : undefined
    if (used?.has('developer')) used.add('fixer')
    // Moved roles (Core routeOverrides) show the route they run on now: accepted overrides and the one this resume sends.
    const moved = applyRouteOverrides({}, [...acceptedRouteOverrides(options.contextPath), ...(options.routeOverrides ? [options.routeOverrides] : [])])
    const assignments = [...Object.entries(frozen.agents), ...(frozen.fixer ? [['fixer', frozen.fixer] as const] : []), ...Object.entries(frozen.roles ?? {})]
      .filter(([role]) => used ? used.has(role) : role in frozen.agents || role === 'fixer')
      .map(([role, assignment]) => [role, moved[role] ? { ...moved[role], ...(assignment.maxTurns !== undefined ? { maxTurns: assignment.maxTurns } : {}) } : assignment] as const)
    const coreDefault = coreDefaultMaxTurns(assignments.some(([, assignment]) => assignment.maxTurns === undefined) ? (await loadCoreAgentRuntime().catch(() => null))?.api?.capabilities : undefined)
    for (const [role, assignment] of assignments) {
      const turns = assignment.maxTurns !== undefined ? `max ${assignment.maxTurns} turns` : coreDefault === null ? 'no turn limit (Core default)' : `max ${coreDefault} turns (Core default)`
      try { options.onLine?.(`[runtime] ${role}: ${assignment.provider}/${assignment.model ?? 'provider default'} · ${turns}\n`) } catch { /* Log observers cannot prevent execution. */ }
    }
  }
  for (const [flag, values] of [['approve', options.approve], ['recover', options.recover], ['invalidate', options.invalidate]] as const) {
    if (values?.length) args.push('--' + flag, values.join(','))
  }
  if (options.answer !== undefined) {
    if (!options.resume) throw new Error('Answers apply to runtime resume')
    args.push('--answer', options.answer)
    if (options.optionId) args.push('--option', options.optionId)
  }
  if (options.reject) {
    if (!options.resume || !options.reason?.trim()) throw new Error('A rejection applies to runtime resume and needs a reason')
    args.push('--reject', options.reject, '--reason', options.reason)
  }
  if (options.interruptId) { if (!options.resume) throw new Error('Interrupt selection applies to resume'); args.push('--interrupt-id', options.interruptId) }
  if (options.hostResult) {
    if (!options.resume || !options.interruptId) throw new Error('A host result applies to runtime resume of one selected interrupt')
    if (options.answer !== undefined || options.approve?.length) throw new Error('A host result cannot be combined with a human answer or approval')
    // Private, per-interrupt file beside the frozen context; Core validates it before persisting.
    const directory = join(dirname(options.contextPath), 'host-results')
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    const file = join(directory, createHash('sha256').update(options.interruptId).digest('hex').slice(0, 32) + '.json')
    writeFileSync(file, JSON.stringify(options.hostResult), { mode: 0o600 })
    args.push('--host-result', file)
  }
  if (options.routeOverrides) {
    if (!options.resume || !definitionEngine) throw new Error('Route overrides apply to resuming a workflow definition run')
    if (options.answer !== undefined || options.approve?.length || options.reject || options.hostResult || options.interruptId || options.invalidate?.length) throw new Error('Route overrides resume a stopped run as is; they cannot carry an answer, approval or host result')
    // Private, per-request file beside the frozen context; Core validates and records it. The frozen files stay untouched.
    const directory = join(dirname(options.contextPath), 'route-overrides')
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    const file = join(directory, createHash('sha256').update(options.routeOverrides.requestId).digest('hex').slice(0, 32) + '.json')
    const routeOverrides = await routeOverridesForRetainedCore(options.routeOverrides, { contextPath: options.contextPath, cwd: options.cwd, env: options.env, runId: admittedContext.runId }, options.onLine)
    writeFileSync(file, JSON.stringify(routeOverrides), { mode: 0o600 })
    args.push('--route-overrides', file)
  }
  // A run keeps the Core it started with: one that predates Core's Electron headless
  // guard gets it from Desktop, so app windows its verification opens stay hidden.
  const providerEnv = coreProviderEnv(options.env)
  const headlessGuard = resolveRunHeadlessGuard({ env: providerEnv, runCli: args[0], runtimeDirectory: dirname(options.contextPath), currentCli: findCoreAgentRuntimeCli })
  const coreEnv = headlessGuard.source === 'desktop' ? withElectronHeadlessGuard(providerEnv, headlessGuard.path) : providerEnv
  const guardLine = headlessGuardLogLine(headlessGuard)
  if (guardLine) { try { options.onLine?.(guardLine) } catch { /* Advisory log observer. */ } }
  if (options.resume && options.onHostTask && definitionEngine) inlineHostTasks = await retainedSupportsInlineHostTasks(args[0]!, { cwd: options.cwd, env: options.env, contextPath: options.contextPath, runId: admittedContext.runId })
  if (inlineHostTasks) args.push('--host-tasks', 'inline')
  const started = Date.now()
  writeRuntimeHistory(options.contextPath, { status: 'running' })
  return new Promise<AiStepResult>((resolve) => {
    let result: RuntimeResult | undefined
    let graph: Record<string, unknown> | undefined
    let stderr = '', summary = '', invalidProtocol = false, timedOut = false
    const stepFailures = new Map<string, string>()
    let timer: ReturnType<typeof setTimeout> | undefined
    let deadline: number | undefined
    function arm(ms: number): void {
      deadline = Date.now() + ms
      timer = setTimeout(() => {
        timedOut = true
        if (child.pid) treeKillSafe(child.pid, 'SIGKILL')
      }, ms)
      timer.unref?.()
    }
    // Own process group: a signal aimed at Desktop's group (Ctrl-C, a dev restart) must not
    // reach Core, which treats it as "cancel the run". Desktop stops it by tree-kill only.
    const child = spawn(resolveCoreNodeRuntime(), args, {
      cwd: options.cwd, env: windowsSpawnEnv(coreEnv), shell: false, windowsHide: true,
      stdio: [inlineHostTasks ? 'pipe' : 'ignore', 'pipe', 'pipe'], ...coreChildSpawnOptions(),
    })
    trackCoreChild(child, 'runtime', `${args[0]} ${args[1]}`)
    child.stdin?.on('error', () => { /* Core exited while a reply was in flight; its close settles the run. */ })
    // Always leave a terminal result, including synchronous observer failures.
    let observerError: string | undefined
    try { options.onSpawn?.(child) } catch (error) {
      observerError = error instanceof Error ? error.message : String(error)
      if (child.pid) treeKillSafe(child.pid, 'SIGKILL')
    }
    const observe = (callback: (() => void) | undefined): void => { try { callback?.() } catch { /* Logging cannot replay a workflow. */ } }
    const readableVerification = createVerificationLogProjection()
    const readableLines = (lines: ReturnType<typeof readableVerification.project>): void => {
      for (const line of lines) observe(() => line.attemptId
        ? options.onLine?.(line.text, 'stdout', { attemptId: line.attemptId })
        : options.onLine?.(line.text))
    }
    const lines = createInterface({ input: child.stdout! })
    lines.on('line', line => {
      if (line.length > 2_000_000) { invalidProtocol = true; if (child.pid) treeKillSafe(child.pid, 'SIGKILL'); return }
      let event: Record<string, unknown>
      try { event = JSON.parse(line) as Record<string, unknown> } catch { invalidProtocol = true; return }
      if (!event || typeof event !== 'object') { invalidProtocol = true; return }
      if (event.type === 'agent-event' && event.event && typeof event.event === 'object' && (event.event as { kind?: string }).kind === 'tool-start' && (admittedContext.repositories?.length ?? 0) > 1) {
        const repositories = toolRepositories(event.event, admittedContext.repositories!, admittedContext.artifactRoot ?? options.cwd)
        if (repositories.length) event.repositories = repositories.map(repo => ({ id: repo.id, name: repo.name || repo.id }))
      }
      if (definitionEngine && ((typeof event.runId === 'string' && event.runId !== admittedContext.runId) || (event.type === 'workflow-event' && (event.event as { runId?: unknown })?.runId !== admittedContext.runId))) { invalidProtocol = true; if (child.pid) treeKillSafe(child.pid, 'SIGKILL'); return }
      // Core accepted a route override (routeOverrides): remember it beside the frozen context.
      // Inline host task: Core waits on stdin. The run's timeout stops while the host works (Core is paused).
      if (inlineHostTasks && event.type === 'runtime-host-task') {
        observe(() => options.onRawLine?.(line))
        const interrupts = Array.isArray(event.interrupts) ? event.interrupts as DefinitionInterrupt[] : []
        const remaining = deadline === undefined ? undefined : Math.max(1, deadline - Date.now())
        if (timer) { clearTimeout(timer); timer = undefined }
        void Promise.resolve()
          .then(() => options.onHostTask!(interrupts))
          .catch(() => null)
          .then(reply => {
            if (remaining !== undefined) arm(remaining)
            if (child.stdin && !child.stdin.destroyed) child.stdin.write(JSON.stringify(reply ?? { release: true }) + '\n')
          })
        return
      }
      if (definitionEngine && event.type === 'workflow-event' && (event.event as { type?: unknown })?.type === 'routes_overridden') { try { recordAcceptedRouteOverride(options.contextPath, event.event) } catch { /* advisory record; Core's ledger is authoritative */ } }
      const boundary = event.type === 'workflow-event' || event.type === 'runtime-result'
      // Flush buffered output before the projection advances the current step.
      if (boundary) readableLines(readableVerification.project(event))
      try { options.onRuntimeEvent?.(event) } catch (error) {
        observerError = error instanceof Error ? error.message : String(error)
        if (child.pid) treeKillSafe(child.pid, 'SIGKILL')
        return
      }
      if (event.type === 'runtime-graph') graph = event
      observe(() => options.onRawLine?.(event.repositories ? JSON.stringify(event) : line))
      if (!boundary) readableLines(readableVerification.project(event))
      if (event.type === 'runtime-result') {
        if (result) invalidProtocol = true
        result = event as unknown as RuntimeResult
      } else if (event.type === 'workflow-event') {
        const payload = event.event as { type?: string; stepId?: string; nodePath?: string; scopeId?: string; message?: string; outcome?: string; reason?: unknown; reasons?: unknown; error?: { message?: string } }
        const kind = payload?.type === 'step_succeeded' && payload.outcome === 'fail' ? 'verification_failed' : payload?.type
        const completionDetail = payload?.type === 'workflow_failed' && Array.isArray(payload.reasons)
          ? payload.reasons.filter(reason => typeof reason === 'string' && reason.trim()).join('; ').slice(0, 4_000) : undefined
        const rawDetail = payload?.error?.message ?? payload?.message ?? completionDetail
        const detail = payload?.type === 'step_failed' && typeof rawDetail === 'string' ? withTurnLimitHint(rawDetail, payload.stepId) : rawDetail
        const stepKey = JSON.stringify([payload?.scopeId ?? null, payload?.nodePath ?? payload?.stepId ?? null])
        if (payload?.type === 'step_failed' && typeof detail === 'string' && detail.trim()) {
          stepFailures.delete(stepKey)
          stepFailures.set(stepKey, detail.trim().slice(0, 4_000))
        } else if (payload?.type === 'step_succeeded') stepFailures.delete(stepKey)
        // Core (paired) names why a check sent the run back; show it under the failed step.
        const failReason = kind === 'verification_failed' && typeof payload.reason === 'string' && payload.reason.trim()
          ? payload.reason.trim().slice(0, 4_000).split('\n').map(line => '  ' + line.trimEnd()).join('\n') + '\n' : ''
        if (kind) observe(() => options.onLine?.(`[runtime] ${kind}${payload.stepId ? ': ' + payload.stepId : ''}${detail ? ' — ' + detail : ''}\n${failReason}`))
      } else if (event.type === 'agent-event') {
        // Contract 5.14: the account's usage-limit state, reported by the role's CLI.
        observe(() => observeQuotaFrame(options.providerOverride?.provider ?? options.defaultProvider ?? 'claude', event))
        const payload = event.event as { kind?: string; text?: string; tool?: string; detail?: string }
        const role = typeof event.role === 'string' ? event.role : 'agent'
        if (payload?.kind === 'text' && typeof payload.text === 'string') {
          summary = (summary + payload.text).slice(-32_000)
          observe(() => options.onLine?.(payload.text + '\n'))
        } else if (payload?.kind === 'tool-start' && typeof payload.tool === 'string') {
          // Live tool activity keeps a long developer turn from looking hung.
          const repositories = event.repositories as Array<{ name: string }> | undefined
          const scope = repositories?.length ? ` [${repositories.map(repo => repo.name).join(' + ')}]` : ''
          observe(() => options.onLine?.(`[${role}]${scope} ${payload.tool}${payload.detail ? ' ' + payload.detail : ''}\n`))
        }
      } else if (event.type === 'span') {
        // Trace spans are telemetry; the raw line is already recorded for diagnostics.
      }
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString('utf8')).slice(-32_000)
      observe(() => options.onLine?.(chunk.toString('utf8'), 'stderr'))
    })
    child.on('error', error => { stderr = error.message })
    if (options.timeoutMs && options.timeoutMs > 0) arm(options.timeoutMs)
    child.on('close', code => {
      if (timer) clearTimeout(timer)
      lines.close()
      readableLines(readableVerification.flush())
      const usage = result?.invocationUsage
      const known = (value: unknown): number | undefined => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
      const cost = known(usage?.costUsd), tokensIn = known(usage?.inputTokens), tokensOut = known(usage?.outputTokens)
      if (result?.status === 'succeeded' && result.runId !== admittedContext.runId) invalidProtocol = true
      if (definitionEngine && result?.status === 'succeeded' && (!result.completion || typeof result.completion.ok !== 'boolean' || typeof result.completion.verified !== 'boolean' || (!Array.isArray(result.completion.reasons) || result.completion.reasons.some(reason => typeof reason !== 'string')))) invalidProtocol = true
      if (definitionEngine && result?.status === 'paused' && result.runId !== admittedContext.runId) invalidProtocol = true
      const acceptanceBlocked = definitionEngine && result?.status === 'succeeded' && result.completion && (!result.completion.ok || requiresVerified && !result.completion.verified)
      const validPause = definitionEngine && code === 2 && result?.status === 'paused'
      const hostPause = validPause ? readHostPause(result?.pause) : undefined
      const failed = (!validPause && (code !== 0 || result?.status !== 'succeeded')) || invalidProtocol || timedOut || Boolean(observerError) || Boolean(acceptanceBlocked)
      const runtimeError = typeof result?.error === 'string' ? result.error : runtimeErrorText(result?.error)
      const completionError = Array.isArray(result?.completion?.reasons) ? result.completion.reasons.filter(reason => typeof reason === 'string' && reason.trim()).join('; ').slice(0, 4_000) : ''
      const runtimeStatus: AiStepResult['runtimeStatus'] = invalidProtocol || timedOut || observerError || (result?.status === 'paused' && !validPause) || (result?.status === 'succeeded' && code !== 0) ? 'failed' : acceptanceBlocked ? 'blocked' : ['succeeded', 'paused', 'failed', 'blocked', 'cancelled'].includes(result?.status ?? '') ? result!.status as AiStepResult['runtimeStatus'] : 'failed'
      const errorText = observerError ?? (timedOut ? 'Programmatic workflow timed out; inspect its checkpoint before recovery'
        : invalidProtocol ? 'Core returned an invalid runtime event stream'
        : acceptanceBlocked ? result?.completion?.reasons.join('; ') || 'Core workflow acceptance or required verification is not satisfied'
        : runtimeError ?? (result?.status === 'paused' ? hostPause ? `Workflow paused by the host (${hostPause.reason})` : hostTaskName(result?.pendingInterrupts) ? `Workflow waits for the host task ${hostTaskName(result?.pendingInterrupts)}` : (typeof result.pendingQuestion?.question === 'string' && result.pendingQuestion.question.trim()
          ? `Workflow awaits an answer in Agent Runtime settings: ${result.pendingQuestion.question.trim().slice(0, 500)}`
          : 'Workflow awaits approval in Agent Runtime settings')
        : failed ? completionError || [...stepFailures.values()].at(-1) || stderr || 'Core exited without a successful programmatic workflow result' : undefined))
      try { writeRuntimeHistory(options.contextPath, invalidProtocol || timedOut || observerError || !result ? { status: 'failed', error: errorText } : { ...result, ...(failed && errorText ? { error: errorText } : {}) }) } catch { /* Projection failure cannot replay a completed execution. */ }
      resolve({
        text: summary || (failed ? errorText ?? '' : definitionEngine ? 'Workflow execution completed.' : 'Programmatic implementation verified and archived.'),
        provider: 'agent-runtime', model: 'per-role', failed, errorText,
        ...(definitionEngine ? { runtimeStatus, ...(result?.failure !== undefined ? { failure: result.failure } : {}), ...(result?.stop !== undefined ? { stop: result.stop } : {}), completion: result?.completion, pendingInterrupts: result?.pendingInterrupts, pendingQuestion: result?.pendingQuestion, pendingApproval: result?.pendingApproval, ...(hostPause ? { pause: hostPause } : {}), graph } : {}),
        cost, tokensIn, tokensOut, tokens: tokensIn === undefined || tokensOut === undefined ? undefined : tokensIn + tokensOut,
        estimated: cost === undefined, durationMs: definitionEngine ? known(result?.usage?.durationMs) : Date.now() - started,
      })
    })
  })
}

/** The task of the first pending machine interrupt; host tasks are never presented as awaiting a person. */
function hostTaskName(pending: DefinitionInterrupt[] | undefined): string | undefined {
  const value = pending?.find(item => item.kind === 'host-task')?.value as { task?: unknown } | undefined
  return typeof value?.task === 'string' ? value.task : undefined
}

// ─── Retained-runtime control verbs (fork / cancel) ──────────────────────────

interface AgentRuntimeControlBase {
  contextPath: string
  cwd: string
  env: NodeJS.ProcessEnv
  /** The run the frozen context belongs to; a mismatch never spawns. */
  runId: string
  timeoutMs?: number
  onLine?: (line: string, source?: 'stdout' | 'stderr') => void
}
export type AgentRuntimeControlInvocation =
  | (AgentRuntimeControlBase & { kind: 'fork'; childRunId: string; fromNodePath: string; scopeId?: string; visit?: number; state?: Record<string, unknown>; requestId?: string
    /** Core `forkRouteOverrides`: the child starts with these roles moved to another provider (`--route-overrides`). */
    routeOverrides?: DefinitionRouteOverride })
  | (AgentRuntimeControlBase & { kind: 'cancel'; requestId: string })
  | (AgentRuntimeControlBase & { kind: 'signal'; requestId: string; text: string })
  | (AgentRuntimeControlBase & { kind: 'pause'; requestId: string; reason: string })
export interface AgentRuntimeForkResult {
  kind: 'fork'
  runId: string
  forkOf: string
  fromNodePath: string
  scopeId: string | null
  visit: number | null
  revision: number | null
  /** Core's private run directory of the child (`.../pipeline/<child>/agent-workflow`). */
  directory: string
  contextPath: string
  runtimeDirectory: string
  definitionPath: string
  configPath: string
  context: Record<string, unknown>
  /** The route override Core recorded on the child (`forkRouteOverrides`), when the fork moved roles. */
  routesOverridden?: DefinitionRouteOverride
}
export interface AgentRuntimeCancelResult { kind: 'cancel'; requestId: string | null; accepted: Record<string, unknown> }
export interface AgentRuntimeSignalResult { kind: 'signal'; id: string; acceptedAt: string }
/** Core's `runtime pause` outcome. `requested`: a live owner finishes its
 *  current step, records `paused` and exits 2; `paused`: an ownerless run was
 *  parked directly; the rest are reported no-ops. */
export type AgentRuntimePauseOutcome = 'requested' | 'paused' | 'already-paused' | 'not-running' | 'terminal'
export interface AgentRuntimePauseResult { kind: 'pause'; requestId: string; reason: string; outcome: AgentRuntimePauseOutcome; status: string }
const PAUSE_OUTCOMES: readonly AgentRuntimePauseOutcome[] = ['requested', 'paused', 'already-paused', 'not-running', 'terminal']
const PAUSE_REASON = /^[a-z][a-z0-9_-]{0,63}$/

function readHostPause(value: unknown): DefinitionHostPause | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const pause = value as Record<string, unknown>
  return typeof pause.requestId === 'string' && typeof pause.reason === 'string' && typeof pause.at === 'string'
    ? { requestId: pause.requestId, reason: pause.reason, at: pause.at } : undefined
}

/** How the run's retained Core moves roles to another provider: on resume (`routeOverrides`) and on fork (`forkRouteOverrides`). */
export interface RouteOverrideSupport { resume: boolean; fork: boolean }
export async function retainedRuntimeRouteOverrideSupport(options: AgentRuntimeControlBase): Promise<RouteOverrideSupport> {
  try {
    const capabilities = await retainedRuntimeCapabilities(options)
    return { resume: capabilities?.routeOverrides === 1, fork: capabilities?.routeOverrides === 1 && capabilities?.forkRouteOverrides === 1 }
  } catch { return { resume: false, fork: false } }
}

/** What the run's retained Core announces (`runtime api`). Throws when that Core cannot be asked. */
async function retainedRuntimeCapabilities(options: AgentRuntimeControlBase): Promise<Record<string, unknown> | undefined> {
  const cli = await resolveRetainedAgentRuntime(options.contextPath)
  const events = await runControlProcess([cli, 'api'], options)
  return events.find(event => event.type === 'runtime-api')?.capabilities as Record<string, unknown> | undefined
}

/**
 * The route override as the run's retained Core takes it. An `effortMode` is sent only to a Core
 * that advertises `effortPreference`; for any other (or one that cannot be asked) the mark goes,
 * and an effort that was only a preference with it, and the run log says so. The retained Core is
 * asked only when the request carries a mark.
 */
async function routeOverridesForRetainedCore(request: DefinitionRouteOverride, control: AgentRuntimeControlBase, onLine: ((line: string) => void) | undefined): Promise<DefinitionRouteOverride> {
  if (!Object.values(request.routes).some(route => route.effortMode !== undefined)) return request
  const capabilities = await retainedRuntimeCapabilities({ contextPath: control.contextPath, cwd: control.cwd, env: control.env, runId: control.runId }).catch(() => undefined)
  const { override, dropped } = gateRouteOverrideEffortMode(request, capabilities)
  if (dropped.length) { try { onLine?.(`[runtime] Reasoning effort: the preferred effort of ${dropped.join(', ')} is not sent (this run's Core does not advertise effortPreference); those roles run at the provider default.\n`) } catch { /* Advisory log observer. */ } }
  return override
}

/** True when the run's retained Core moves roles to another provider on resume (`routeOverrides`). */
export async function retainedRuntimeSupportsRouteOverrides(options: AgentRuntimeControlBase): Promise<boolean> {
  return (await retainedRuntimeRouteOverrideSupport(options)).resume
}

/** True when the run's retained Core announces cooperative pause (`pauseRuns`). */
export async function retainedRuntimeSupportsPause(options: AgentRuntimeControlBase): Promise<boolean> {
  const cli = await resolveRetainedAgentRuntime(options.contextPath)
  const events = await runControlProcess([cli, 'api'], options)
  const capabilities = events.find(event => event.type === 'runtime-api')?.capabilities as Record<string, unknown> | undefined
  return capabilities?.pauseRuns === 1
}

const CONTROL_RUN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const CONTROL_TIMEOUT_MS = 60_000

/** Check the retained package before recording a host operation that requires
 * recoverable publication. Older forks cannot safely retry a lost receipt. */
export async function assertRetainedForkSupport(options: AgentRuntimeControlBase): Promise<void> {
  const cli = await resolveRetainedAgentRuntime(options.contextPath)
  const events = await runControlProcess([cli, 'api'], options)
  const api = events.find(event => event.type === 'runtime-api')
  const capabilities = api?.capabilities as Record<string, unknown> | undefined
  if (capabilities?.forkIdempotency !== 1) throw new Error('engine_unsupported: Retained Core does not support recoverable fork publication')
}

function controlError(event: Record<string, unknown> | undefined, fallback: string): Error {
  const error = event?.error as string | { code?: string; message?: string } | undefined
  if (typeof error === 'string') return new Error(error)
  if (error && typeof error === 'object') return new Error([error.code, error.message].filter(Boolean).join(': ') || fallback)
  return new Error(fallback)
}

function runControlProcess(args: string[], options: AgentRuntimeControlBase, input?: string): Promise<Array<Record<string, unknown>>> {
  return new Promise((resolve, reject) => {
    const events: Array<Record<string, unknown>> = []
    let stderr = '', invalid = false, timedOut = false
    const child = spawn(resolveCoreNodeRuntime(), args, { cwd: options.cwd, env: windowsSpawnEnv(withoutDesktopCoreSelection(options.env)), shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    child.stdin!.on('error', () => { /* An early Core rejection is handled through its exit/result. */ })
    child.stdin!.end(input)
    let bytes = 0
    child.stdout!.on('data', (chunk: Buffer) => {
      bytes += chunk.length
      if (bytes > 4 * 1024 * 1024) { invalid = true; if (child.pid) treeKillSafe(child.pid, 'SIGKILL') }
    })
    const lines = createInterface({ input: child.stdout! })
    lines.on('line', line => {
      if (invalid || !line.trim()) return
      try {
        const event = JSON.parse(line) as unknown
        if (!event || typeof event !== 'object' || Array.isArray(event)) { invalid = true; return }
        events.push(event as Record<string, unknown>)
      } catch { invalid = true }
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString('utf8')).slice(-32_000)
      try { options.onLine?.(chunk.toString('utf8'), 'stderr') } catch { /* advisory */ }
    })
    child.on('error', error => { stderr = error.message })
    const timer = setTimeout(() => { timedOut = true; if (child.pid) treeKillSafe(child.pid, 'SIGKILL') }, options.timeoutMs && options.timeoutMs > 0 ? options.timeoutMs : CONTROL_TIMEOUT_MS)
    timer.unref?.()
    child.on('close', code => {
      clearTimeout(timer)
      lines.close()
      const failure = events.find(event => event.type === 'runtime-result' && event.status === 'failed')
      if (timedOut) return reject(new Error('timeout: Core control command did not finish in time'))
      if (failure) return reject(controlError(failure, 'Core control command failed'))
      if (invalid) return reject(new Error('Core returned an invalid control event stream'))
      if (code !== 0) return reject(new Error(stderr.trim() || `Core control command exited with code ${code}`))
      resolve(events)
    })
  })
}

function swapRunId(file: string, runId: string): string {
  const parsed = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
  return JSON.stringify({ ...parsed, runId }, null, 2) + '\n'
}

/** Freeze the child's Desktop-side files from the SOURCE run's frozen files, never from live project settings. */
function materializeForkedRun(sourceContextPath: string, childRunId: string, childContextPath: string): Pick<AgentRuntimeForkResult, 'contextPath' | 'runtimeDirectory' | 'definitionPath' | 'configPath' | 'context'> {
  const source = dirname(sourceContextPath), target = dirname(childContextPath)
  mkdirSync(target, { recursive: true, mode: 0o700 })
  const write = (name: string, content: string): string => {
    const file = join(target, name)
    if (existsSync(file)) {
      if (readFileSync(file, 'utf8') !== content) throw new Error(`Fork frozen input conflicts: ${name}`)
    } else writeFileSync(file, content, { flag: 'wx', mode: 0o600 })
    return file
  }
  const copy = (name: string, required = false): string | undefined => {
    const from = join(source, name)
    if (!existsSync(from)) { if (required) throw new Error(`Source run is missing ${name}`); return undefined }
    return write(name, readFileSync(from, 'utf8'))
  }
  const context = swapRunId(sourceContextPath, childRunId)
  write('desktop-context.json', context)
  copy('desktop-runtime-package.json', true)
  const hostFile = join(source, 'desktop-runtime-host.json')
  if (existsSync(hostFile)) {
    const host = JSON.parse(readFileSync(hostFile, 'utf8')) as { env?: Record<string, string> }
    if (host.env && typeof host.env === 'object' && host.env.SPECRAILS_EXECUTION_CONTEXT !== undefined) host.env = { ...host.env, SPECRAILS_EXECUTION_CONTEXT: childContextPath }
    write('desktop-runtime-host.json', JSON.stringify(host, null, 2) + '\n')
  }
  const configPath = copy('desktop-runtime-config.json') ?? join(target, 'desktop-runtime-config.json')
  const definitionPath = copy('desktop-workflow-definition.json') ?? join(target, 'desktop-workflow-definition.json')
  if (existsSync(join(source, 'desktop-runtime-selection.json'))) write('desktop-runtime-selection.json', swapRunId(join(source, 'desktop-runtime-selection.json'), childRunId))
  return { contextPath: childContextPath, runtimeDirectory: target, definitionPath, configPath, context: JSON.parse(context) as Record<string, unknown> }
}

/**
 * Fork, cancel, signal or pause a retained Core run. Every verb uses the ORIGINAL retained
 * runtime and the frozen context: current project settings never enter. Fork
 * produces the child's Core database through Core and then freezes the child's
 * Desktop files as copies of the source's frozen inputs; the source directory
 * is only read. Cancel is Core's idempotent inbox request.
 */
export async function runAgentRuntimeControl(options: AgentRuntimeControlInvocation & { kind: 'fork' }): Promise<AgentRuntimeForkResult>
export async function runAgentRuntimeControl(options: AgentRuntimeControlInvocation & { kind: 'cancel' }): Promise<AgentRuntimeCancelResult>
export async function runAgentRuntimeControl(options: AgentRuntimeControlInvocation & { kind: 'signal' }): Promise<AgentRuntimeSignalResult>
export async function runAgentRuntimeControl(options: AgentRuntimeControlInvocation & { kind: 'pause' }): Promise<AgentRuntimePauseResult>
export async function runAgentRuntimeControl(options: AgentRuntimeControlInvocation): Promise<AgentRuntimeForkResult | AgentRuntimeCancelResult | AgentRuntimeSignalResult | AgentRuntimePauseResult> {
  const cli = await resolveRetainedAgentRuntime(options.contextPath)
  const admitted = JSON.parse(readFileSync(options.contextPath, 'utf8')) as { runId?: unknown }
  if (typeof admitted.runId !== 'string' || admitted.runId !== options.runId) throw new Error('runtime_scope_changed: Frozen context belongs to another run')
  const args = [cli, options.kind, '--context', options.contextPath]
  if (options.kind === 'signal') {
    if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(options.requestId) || typeof options.text !== 'string' || !options.text.trim() || options.text.length > 20_000) throw new Error('invalid_arguments: Steering requires a safe request id and 1–20,000 characters')
    args.push('--request-id', options.requestId, '--stdin')
    const events = await runControlProcess(args, options, options.text)
    const accepted = events.find(event => event.type === 'runtime-signal-accepted')
    if (accepted?.id !== options.requestId || typeof accepted.acceptedAt !== 'string' || !Number.isFinite(Date.parse(accepted.acceptedAt))) throw new Error('Core did not acknowledge the steering request')
    return { kind: 'signal', id: accepted.id as string, acceptedAt: accepted.acceptedAt }
  }
  if (options.kind === 'pause') {
    if (typeof options.requestId !== 'string' || !options.requestId.trim() || options.requestId.length > 256 || options.requestId.includes('\0')) throw new Error('invalid_arguments: Pause requires a request id of 1–256 characters')
    if (!PAUSE_REASON.test(options.reason)) throw new Error('invalid_arguments: Pause reason must be a lowercase token')
    // An older retained Core has no pause verb: say so instead of failing the spawn.
    if (!await retainedRuntimeSupportsPause(options)) throw new Error('engine_unsupported: Retained Core does not support cooperative pause')
    args.push('--request-id', options.requestId, '--reason', options.reason)
    const events = await runControlProcess(args, options)
    const paused = events.find(event => event.type === 'runtime-pause-result')
    if (paused?.requestId !== options.requestId || paused.runId !== options.runId || !PAUSE_OUTCOMES.includes(paused.outcome as AgentRuntimePauseOutcome)) throw new Error('Core did not acknowledge the pause request')
    return { kind: 'pause', requestId: options.requestId, reason: options.reason, outcome: paused.outcome as AgentRuntimePauseOutcome, status: typeof paused.status === 'string' ? paused.status : 'unknown' }
  }
  if (options.kind === 'cancel') {
    if (typeof options.requestId !== 'string' || !options.requestId.trim() || options.requestId.length > 256 || options.requestId.includes('\0')) throw new Error('invalid_arguments: Cancellation requires a request id of 1–256 characters')
    args.push('--request-id', options.requestId)
    const events = await runControlProcess(args, options)
    const accepted = events.find(event => event.type === 'runtime-cancellation-accepted')
    if (accepted?.requestId !== options.requestId || typeof accepted.createdAt !== 'string' || !Number.isFinite(Date.parse(accepted.createdAt))) throw new Error('Core did not acknowledge the cancellation request')
    return { kind: 'cancel', requestId: options.requestId, accepted }
  }
  if (!CONTROL_RUN_ID.test(options.childRunId) || options.childRunId === options.runId) throw new Error('invalid_arguments: Fork requires a distinct child run id')
  if (typeof options.fromNodePath !== 'string' || !options.fromNodePath.trim()) throw new Error('invalid_arguments: Fork requires a node path')
  if (options.visit !== undefined && (!Number.isSafeInteger(options.visit) || options.visit < 1)) throw new Error('invalid_arguments: Fork visit must be a positive integer')
  if (options.scopeId !== undefined && (typeof options.scopeId !== 'string' || !options.scopeId)) throw new Error('invalid_arguments: Fork scope must be a non-empty string')
  const childContextPath = join(dirname(dirname(options.contextPath)), options.childRunId, 'desktop-context.json')
  const childRuntimeDirectory = dirname(childContextPath)
  if (options.requestId !== undefined && !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(options.requestId)) throw new Error('invalid_arguments: Fork requires a safe request id')
  if (options.requestId) await assertRetainedForkSupport(options)
  if (existsSync(childRuntimeDirectory) && !options.requestId) throw new Error('run_exists: A run directory already exists for the fork child')
  args.push('--from', options.fromNodePath, '--run-id', options.childRunId)
  if (options.requestId) args.push('--request-id', options.requestId)
  if (options.scopeId !== undefined) args.push('--scope-id', options.scopeId)
  if (options.visit !== undefined) args.push('--visit', String(options.visit))
  // forkRouteOverrides: an older retained Core would reject the flag; say so before spawning the fork.
  if (options.routeOverrides && !(await retainedRuntimeRouteOverrideSupport(options)).fork) throw new Error('engine_unsupported: Retained Core cannot move routes on a fork')
  let staged: string | undefined
  if (options.state !== undefined) {
    if (!options.state || typeof options.state !== 'object' || Array.isArray(options.state)) throw new Error('invalid_arguments: Fork state must be an object')
    staged = mkdtempSync(join(tmpdir(), 'specrails-fork-'))
    const stateFile = join(staged, 'state.json')
    writeFileSync(stateFile, JSON.stringify(options.state), { mode: 0o600 })
    args.push('--state', stateFile)
  }
  if (options.routeOverrides) {
    staged ??= mkdtempSync(join(tmpdir(), 'specrails-fork-'))
    const routesFile = join(staged, 'route-overrides.json')
    writeFileSync(routesFile, JSON.stringify(await routeOverridesForRetainedCore(options.routeOverrides, options, options.onLine)), { mode: 0o600 })
    args.push('--route-overrides', routesFile)
  }
  try {
    const events = await runControlProcess(args, options)
    const forked = events.find(event => event.type === 'runtime-forked') as { runId?: unknown; forkOf?: unknown; fromNodePath?: unknown; scopeId?: unknown; visit?: unknown; revision?: unknown; directory?: unknown } | undefined
    if (!forked || forked.runId !== options.childRunId || forked.forkOf !== options.runId || typeof forked.directory !== 'string') throw new Error('Core returned an invalid fork result')
    if (!existsSync(join(forked.directory, 'run.sqlite')) || realpathSync(dirname(forked.directory)) !== realpathSync(childRuntimeDirectory)) throw new Error('Core placed the fork outside the expected run directory')
    const frozen = materializeForkedRun(options.contextPath, options.childRunId, childContextPath)
    // The child replays the overrides its source accepted before the cut, then the one this fork carried:
    // record both beside its frozen context (advisory; Core's ledger is authoritative).
    const accepted = (forked as { routesOverridden?: unknown }).routesOverridden
    try {
      for (const inherited of acceptedRouteOverrides(options.contextPath)) recordAcceptedRouteOverride(childContextPath, inherited)
      if (options.routeOverrides && accepted && typeof accepted === 'object') recordAcceptedRouteOverride(childContextPath, accepted)
    } catch { /* advisory record */ }
    return { kind: 'fork', runId: options.childRunId, forkOf: options.runId, fromNodePath: options.fromNodePath,
      scopeId: typeof forked.scopeId === 'string' ? forked.scopeId : null, visit: typeof forked.visit === 'number' ? forked.visit : null,
      revision: typeof forked.revision === 'number' ? forked.revision : null, directory: forked.directory, ...frozen,
      ...(options.routeOverrides && accepted && typeof accepted === 'object' ? { routesOverridden: accepted as DefinitionRouteOverride } : {}) }
  } finally {
    // Core owns publication/cleanup. A lost acknowledgement or host-file error
    // must preserve a published child for the same idempotent request to retry.
    if (staged) rmSync(staged, { recursive: true, force: true })
  }
}
