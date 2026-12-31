/**
 * The checks of a project over HTTP (`/:projectId/agent-runtime/*`): reading
 * and saving its verification and setup commands, what Specrails can suggest
 * for each repository without a model call, and the environment plan a
 * repository's pinned interpreter calls for.
 */
import { existsSync } from 'node:fs'
import { callerOf, onlyPersonHere } from '../../../caller'
import type { ProjectRoutesDeps } from '../../../project-router-helpers'
import { projectHomeDir } from '../../../install-config-path'
import { getProjectRepositories } from '../../../project-repositories'
import { commandLine } from '../../accepted-commands/domain/command-line'
import { CHECK_LISTS, createProjectCommands, variablesShown, type ProjectCommands } from '../../accepted-commands/runtime/project-commands'
import { gateToVerificationCommand, type ProjectRulesInventory } from '../../project-rules/domain'
import { readProjectRulesInventory } from '../../project-rules/runtime/rules-store'
import { findCoreAgentRuntimeEntry } from './agent-runtime-loader'
import { AgentRuntimeConfigError, agentRuntimeConfigPath, type ProjectChecks } from './agent-runtime-settings'
import { environmentPlanApplied, mergeEnvironmentPlan, pythonEnvironmentPlan, suggestVerificationCommands, type VerificationSuggestion } from './agent-runtime-verification-suggestions'
import { corePhase3Capabilities } from './core-capabilities'

/** The inventory's gates as verification suggestions (plain commands only). */
function rulesGateSuggestions(inventory: ProjectRulesInventory | null, repositoryId: string): VerificationSuggestion[] {
  return (inventory?.gates ?? []).flatMap((gate) => {
    const command = gateToVerificationCommand(gate)
    return command ? [{ repositoryId, ...command, reason: `project rules gate "${gate.id}" (${gate.kind})` }] : []
  })
}

/** The API always answers `setup` as a list; the file keeps it absent until a person saves one. */
function withSetupList(checks: ProjectChecks): Required<ProjectChecks> {
  return { ...checks, setup: checks.setup ?? [] }
}

/** A refused value answers 400 (422 when it was read from the file); anything else is a 500 that never carries file content. */
function fail(res: { status(code: number): { json(body: unknown): void } }, err: unknown, action: 'read' | 'write'): void {
  const validation = err instanceof AgentRuntimeConfigError
  res.status(validation ? (action === 'read' ? 422 : 400) : 500).json({
    error: validation ? 'invalid_runtime_config' : `runtime_config_${action}_failed`,
    message: validation ? err.message : action === 'read' ? 'Could not read the project checks' : 'Could not save the project checks',
  })
}

export function registerAgentRuntimeSettingsRoutes({ router, ctx }: Pick<ProjectRoutesDeps, 'router' | 'ctx'>): void {
  type Request = Parameters<typeof ctx>[0]
  const commandsOf = (req: Request): ProjectCommands => { const { db, project } = ctx(req); return createProjectCommands({ db, project: () => project, projectHome: projectHomeDir(project.slug) }) }
  /** `waiting`: the checks in `config` came from another computer or a phone, and until they are accepted here `inUse` are the ones that run. `commands`: the ones to accept, as they are shown. */
  function shown(req: Request): object {
    const commands = commandsOf(req), waiting = commands.waiting()
    return {
      configured: existsSync(agentRuntimeConfigPath(ctx(req).project)), config: withSetupList(commands.published()), runtimeAvailable: findCoreAgentRuntimeEntry() !== null,
      ...(waiting ? { waiting: { id: waiting.id, at: waiting.at, from: waiting.from, inUse: withSetupList(commands.inUse()), commands: commands.waitingChecks().map(({ list, check }) => ({ list, line: commandLine({ ...check, env: variablesShown(check.env ?? {}, waiting.from) }) })) } } : {}),
    }
  }
  const tell = (req: Request): void => { const { broadcast, project } = ctx(req); broadcast({ type: 'project.settings_changed', projectId: project.id, keys: ['checks'], timestamp: new Date().toISOString() }) }
  /** The project's checks. `runtimeAvailable` says whether the paired Core that runs them was found. */
  router.get('/:projectId/agent-runtime/config', (req, res) => {
    try { res.json(shown(req)) } catch (err) { fail(res, err, 'read') }
  })
  /**
   * Saves the checks: only `verification` and `setup` are read from the body, and only they change in the file. `only`: the
   * lists that this writes, when the other one stays as it is. Whoever writes a command here accepts it, but for a phone:
   * what it writes waits.
   */
  router.put('/:projectId/agent-runtime/config', (req, res) => {
    try {
      const { verification = [], setup, only } = (req.body ?? {}) as { verification?: unknown; setup?: unknown; only?: unknown }, commands = commandsOf(req)
      const lists = CHECK_LISTS.filter(list => !Array.isArray(only) || only.includes(list)), sent = Object.fromEntries(Object.entries({ verification, setup }).filter(([list]) => (lists as string[]).includes(list))) as Partial<ProjectChecks>
      if (callerOf(req).kind === 'phone') { if (commands.offer({ ...commands.published(), ...sent }, { phone: true })) tell(req) }
      else commands.change(checks => ({ ...checks, ...sent }), checks => lists.flatMap(list => checks[list] ?? []))
      res.json(shown(req))
    } catch (err) { fail(res, err, 'write') }
  })
  /** The person accepts the checks that wait, as they were shown (`id`): from here on they are the ones that run. */
  router.post('/:projectId/agent-runtime/config/accept', onlyPersonHere, (req, res) => {
    try {
      if (!commandsOf(req).acceptWaiting(String(req.body?.id ?? ''))) { res.status(409).json({ error: 'checks_changed', message: 'These checks are not the ones that wait any more. Look at them again.' }); return }
      tell(req)
      res.json(shown(req))
    } catch (err) { fail(res, err, 'write') }
  })
  /** Offline detection of each repository's own checks; never invokes a model.
   *  Checks stay optional: a repository without any falls back to its standard check when a Spec is verified. */
  router.get('/:projectId/agent-runtime/verification-suggestions', async (req, res) => {
    try {
      const project = ctx(req).project
      const repositories = getProjectRepositories(project).map((repository) => ({ id: repository.id, name: repository.name, path: repository.path, workspacePath: repository.workspacePath, workspacePaths: repository.workspacePaths }))
      // The gates Core's rules inventory discovered come first, so they become
      // the default plan of a project with no checks.
      const primary = getProjectRepositories(project).find((repository) => repository.isPrimary) ?? repositories[0]
      const gates = primary && (await corePhase3Capabilities()).rulesInventory
        ? rulesGateSuggestions(readProjectRulesInventory(project), primary.id) : []
      const detected = suggestVerificationCommands(repositories)
      const key = (item: { repositoryId: string; command: string; args: string[] }) => JSON.stringify([item.repositoryId, item.command, item.args])
      const seen = new Set(gates.map(key))
      res.json({ repositories: repositories.map(({ id, name }) => ({ id, name })), suggestions: [...gates, ...detected.filter((item) => !seen.has(key(item)))] })
    } catch {
      res.status(500).json({ error: 'verification_suggestions_failed', message: 'Could not inspect the project repositories' })
    }
  })
  /** Environment remedies: per repository, the venv setup and checks its pinned interpreter calls for (offline). */
  const environmentPlans = (project: Parameters<typeof getProjectRepositories>[0]) => getProjectRepositories(project)
    .filter((repository) => !repository.workspacePaths?.length && !repository.workspacePath)
    .flatMap((repository) => { const plan = pythonEnvironmentPlan({ id: repository.id, path: repository.path }); return plan ? [{ repositoryId: repository.id, name: repository.name, plan }] : [] })
  router.get('/:projectId/agent-runtime/environment-plan', (req, res) => {
    try {
      const project = ctx(req).project
      const checks = commandsOf(req).published()
      res.json({ plans: environmentPlans(project).map(({ repositoryId, name, plan }) => ({ repositoryId, name, ...plan, applied: environmentPlanApplied(checks, plan) })) })
    } catch { res.status(500).json({ error: 'environment_plan_failed', message: 'Could not inspect the project repositories' }) }
  })
  /** Applies one repository's plan to the project's checks (read, merge, save: same validation as a save). */
  router.post('/:projectId/agent-runtime/environment-plan/apply', (req, res) => {
    try {
      const project = ctx(req).project
      const repositoryId = typeof req.body?.repositoryId === 'string' ? req.body.repositoryId : ''
      const entry = environmentPlans(project).find((item) => item.repositoryId === repositoryId)
      if (!entry) { res.status(404).json({ error: 'environment_plan_unavailable', message: 'No environment plan applies to this repository' }); return }
      const saved = commandsOf(req).change(checks => mergeEnvironmentPlan(checks, entry.plan), () => [...entry.plan.setup, ...entry.plan.verification])
      res.json({ applied: true, config: withSetupList(saved) })
    } catch (err) { fail(res, err, 'write') }
  })
}
