/**
 * What the app does for what the person asks of this computer from another one, or from their phone (`runtime/orders.ts` of
 * server/modules/cloud-profiles): its own routes, with their checks, and what has to be there before a build begins with nobody in front of it.
 */
import fs from 'fs'
import type { DbInstance } from './db'
import { getProjectSettings } from './db'
import { fetchOrigin, resolveIntegrationBranch } from './integration-branch'
import { createInternalApi } from './internal-api'
import { getProjectRepositories } from './project-repositories'
import { acceptShownCommands, builderEngine } from './project-router-tickets-build'
import type { ProjectRegistry } from './project-registry'
import { createAnswerPeer } from './cloud-live-peer'
import { MissionFrames } from './mobile/mission-frames'
import { getMobileEventBus } from './mobile/mobile-event-bus'
import { answerPhoneFromAfar, type MobileMcpCall } from './mobile/mobile-mcp'
import { missionOf } from './mobile/mobile-ws'
import { getDetectionSnapshot } from './provider-detection'
import { isProviderUsable } from './provider-selection'
import { getAdapter, hasAdapter } from './providers'
import { railPlaces } from './rail-places'
import { defaultGitRunner } from './worktree-manager'
import { getAgentConversation } from './modules/agents/runtime/agent-store'
import type { MissionWatcher, OrderHost } from './modules/cloud-profiles/runtime/orders'
import type { BuildEnv } from './modules/harness/runtime/build-service'
import { chainEngineOf, loadChain } from './modules/harness/runtime/chain-service'
import { commandsToAccept } from './modules/harness/runtime/launch-commands'
import { endOfJob, specJobs } from './modules/harness/runtime/running-jobs'
import { hasAgentInput } from './modules/missions/runtime/agent-input-store'
import type { ChainEngine } from './modules/specs/domain/spec-chain'
import type { Buildable } from './modules/specs/domain/spec-ownership'
import { listSpecRecords } from './modules/specs/runtime/spec-record-store'
import { buildsHere, loadSpec } from './modules/specs/runtime/spec-records'

export interface OrderHostDeps {
  registry: ProjectRegistry
  db: DbInstance
  port: number
  version: string
  envOf(projectId: string): BuildEnv | null
  /** The tools, for a phone. Null until they are up. */
  mcpCall(): MobileMcpCall | null
  git?: typeof defaultGitRunner
  detection?: typeof getDetectionSnapshot
}

export function createOrderHost({ registry, db, port, version, envOf, mcpCall, git = defaultGitRunner, detection = getDetectionSnapshot }: OrderHostDeps): OrderHost {
  function need(projectId: string): { context: NonNullable<ReturnType<ProjectRegistry['getContext']>>; env: BuildEnv } {
    const context = registry.getContext(projectId), env = envOf(projectId)
    if (!context || !env) throw new Error('The project is not loaded.')
    return { context, env }
  }
  /** The one that builds it when the person says nothing: what the routes that start it choose. */
  function usual(projectId: string, item: Buildable): ChainEngine {
    const { context: { project }, env } = need(projectId)
    if ('spec' in item) return builderEngine(db, env, item.spec, [loadSpec(env, item.spec).record.conversationId], project)
    const chosen = chainEngineOf(env, loadChain(env, item.chain))
    return chosen && isProviderUsable(chosen.provider) ? chosen : { provider: project.provider ?? 'claude' }
  }
  /** The ones that can work here now. What is not known of a session does not leave its agent out: it is known when it works. */
  const ready = async (): Promise<Array<{ id: string; displayName: string }>> => Object.values((await detection()).providers).filter(one => one.usable && one.authState !== 'unauthenticated' && hasAdapter(one.id))

  return {
    version: () => version,
    call: async (from, method, route, body) => createInternalApi({ port, caller: { kind: 'order', device: from } }).call(method, route, body),
    phone: (device, projectId, tool, args) => answerPhoneFromAfar({ db, call: mcpCall }, device, projectId, tool, args),
    slug: projectId => need(projectId).context.project.slug,
    answerPeer: createAnswerPeer(),
    followMissions(followers, tell) {
      const frames = new MissionFrames<MissionWatcher>({
        clock: Date.now, projectOf: mission => getAgentConversation(db, mission)?.pinned_project_id ?? null, followersOf: followers,
        send: (watcher, frame) => tell(watcher, JSON.parse(frame) as Record<string, unknown>),
      })
      const forget = getMobileEventBus().onMessage(message => { const mission = missionOf(message); if (mission) frames.hear(mission, message) })
      return { tellNow: () => frames.tellNow(), stop: () => { forget(); frames.stop() } }
    },
    deliveryOf: (projectId, spec) => endOfJob(`${specJobs(projectId, spec)}deliver`),
    async preflight(projectId, item, engine) {
      const { context } = need(projectId), spent = context.dailyBudgetRejection?.()
      if (spent) return { code: 'limit', detail: spent.detail }
      const { provider } = engine ?? usual(projectId, item), agents = await ready()
      if (!agents.some(({ id }) => id === provider)) return { code: 'agent', detail: hasAdapter(provider) ? getAdapter(provider).displayName : provider }
      const repositories = getProjectRepositories(context.project).filter(({ kind }) => kind === 'git')
      const away = repositories.filter(({ path }) => !fs.existsSync(path))
      if (!repositories.length || away.length) return { code: 'repository', detail: away.map(({ name }) => name).join(', ') }
      // One after another, and all of them before anything begins: what is built here has to start from what the other computers have.
      for (const { path, name, isPrimary, integrationBranch } of repositories) {
        const fetched = await fetchOrigin(git, path)
        if (!fetched.ok) return { code: 'fetch', detail: name }
        const { branch } = await resolveIntegrationBranch(git, { repoDir: path, projectSetting: integrationBranch ?? (isPrimary ? getProjectSettings(context.db).integrationBranch : undefined) })
        if ((await git.run(['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}`], path)).code !== 0) return { code: 'base_branch', detail: `${name}: ${branch}` }
      }
      return null
    },
    toAccept: (projectId, item) => commandsToAccept(need(projectId).env, item).map(({ hash, line }) => ({ hash, line })),
    accept(projectId, item, hashes) { const { context, env } = need(projectId); acceptShownCommands(context, env, item, { commands: hashes }) },
    async agents(projectId, item) {
      const agents = await ready()
      let chosen: string | undefined
      try { chosen = usual(projectId, item).provider } catch { /* It has not arrived here yet: there is nobody to build it. */ }
      return agents.slice(0, 50).map(({ id, displayName }) => {
        const { modelCatalog, capabilities } = getAdapter(id)
        return {
          id, name: displayName, ...(id === chosen ? { usual: true as const } : {}), efforts: [...capabilities.reasoningEfforts ?? []].slice(0, 20),
          models: modelCatalog().filter(({ archived }) => !archived).slice(0, 200).map(model => ({ id: model.value.slice(0, 200), name: model.label.slice(0, 200), ...(model.default ? { usual: true as const } : {}) })),
        }
      })
    },
    places() {
      const { running, most } = railPlaces(db, registry.listContexts().flatMap(({ project }) => envOf(project.id) ?? []))
      return { total: most, taken: running }
    },
    isRail(projectId, mission) { const { env } = need(projectId); return listSpecRecords(env.projectHome).some(({ id, state, mode, conversationId }) => conversationId === mission && mode === 'alone' && state === 'building' && buildsHere(env, { spec: id })) },
    hasMessage: (mission, order) => !!getAgentConversation(db, mission) && hasAgentInput(db, mission, order),
  }
}
