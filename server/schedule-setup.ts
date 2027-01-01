/** Puts together what is left for an hour: the schedule over the projects, the rails, the plans and the clock of this computer. */
import { setScheduledWork } from './modules/inbox/adapters/schedule-source'
import type { Router } from 'express'
import type { DbInstance } from './db'
import { createInternalApi } from './internal-api'
import { createLaunchCheck } from './launch-check'
import { builderEngine, mergePortsFor } from './project-router-tickets-build'
import type { ProjectRegistry } from './project-registry'
import { isProviderUsable } from './provider-selection'
import { createScheduleLaunch } from './schedule-door'
import { createScheduleHost, type ScheduleHost } from './schedule-host'
import { createSchedulePlans, type SchedulePlansDeps } from './schedule-plans'
import type { WsMessage } from './types'
import { defaultGitRunner } from './worktree-manager'
import { getAgentConversation } from './modules/agents/runtime/agent-store'
import { defaultExec } from './modules/delivery/runtime/pr-publisher'
import type { BuildEnv } from './modules/harness/runtime/build-service'
import { chainEngineOf, loadChain } from './modules/harness/runtime/chain-service'
import { finishWithoutChecks, type RailPorts } from './modules/harness/runtime/rail-supervisor'
import { chainMergeView, specMergeView } from './modules/harness/runtime/spec-merge'
import { currentPlanStep } from './modules/missions/runtime/mission-plan'
import { getPowerController } from './modules/power/registry'
import { createScheduleRouter } from './modules/schedule/adapters/http'
import type { Gap } from './modules/schedule'
import { lastEditedOf, lastStartedOf } from './modules/specs/runtime/spec-history'
import { readSpecRecord } from './modules/specs/runtime/spec-record-store'

export interface ScheduleSetup {
  registry: ProjectRegistry
  port: number
  broadcast(message: WsMessage): void
  envOf(projectId: string): BuildEnv | null
  rails: RailPorts
  awake: { isSettled(): boolean; gaps(): readonly Gap[] }
  quotaResumeAt(provider: string): string | null
  usage: Pick<SchedulePlansDeps, 'snapshot' | 'refresh'>
  /** Its project is of a profile that is shared, and nobody is signed in to it. */
  isSignedOut(projectId: string): boolean
}

export function setUpSchedule({ registry, port, broadcast, envOf, rails, awake, quotaResumeAt, usage, isSignedOut }: ScheduleSetup): ScheduleHost & { router: Router } {
  const db = registry.desktopDb
  let isOpen = false
  void registry.whenWarm().finally(() => { isOpen = true })
  const need = (projectId: string): BuildEnv => { const env = envOf(projectId); if (!env) throw new Error('The project is not loaded.'); return env }
  /** What is asked of the history of a project many times in each round, ready. One that is opened again has another database. */
  const ready = new Map<string, { db: DbInstance; started: ReturnType<typeof lastStartedOf>; edited: ReturnType<typeof lastEditedOf> }>()
  function historyOf(projectId: string): { started: ReturnType<typeof lastStartedOf>; edited: ReturnType<typeof lastEditedOf> } | undefined {
    const own = registry.getContext(projectId)?.db, has = ready.get(projectId)
    if (!own || has?.db === own) return own && has
    const made = { db: own, started: lastStartedOf(own), edited: lastEditedOf(own) }
    ready.set(projectId, made)
    return made
  }
  const modelled = ({ provider, model }: { provider: string; model?: string | null }) => ({ provider, model: model ?? null })
  const builder: Parameters<typeof createScheduleHost>[0]['builder'] = (projectId, what) => {
    const project = registry.getContext(projectId)?.project ?? registry.listProjects().find(({ id }) => id === projectId), env = envOf(projectId), usual = { provider: project?.provider ?? 'claude' }
    if (!env || !project) return modelled(usual)
    try {
      if ('spec' in what) return modelled(builderEngine(db, env, what.spec, [], project))
      const chosen = chainEngineOf(env, loadChain(env, what.chain))
      return modelled(chosen && isProviderUsable(chosen.provider) ? chosen : usual)
    } catch { return modelled(usual) }
  }
  const mission = (id: string) => { const found = getAgentConversation(db, id); return found ? { provider: found.provider, model: found.model ?? null } : null }
  const api = createInternalApi({ port, caller: { kind: 'schedule' } })
  const host: ScheduleHost = createScheduleHost({
    db, rails, awake, quotaResumeAt, mission, builder, isOpen: () => isOpen,
    // What is closed is known by its name until it opens.
    projects: () => registry.listProjects().map(({ id, name }) => ({ id, name, env: registry.getContext(id) ? envOf(id) : null })),
    dayLimit: projectId => { const spent = registry.getContext(projectId)?.dailyBudgetRejection?.(); return spent ? { ...(spent.resetsAt ? { until: spent.resetsAt } : {}) } : null },
    hasDayLimit: () => registry.listContexts().some(context => context.budgetCaps?.().length),
    lastStarted: (projectId, spec) => historyOf(projectId)?.started(spec), lastEdited: (projectId, spec) => historyOf(projectId)?.edited(spec),
    plans: createSchedulePlans({ ...usage, isUsable: isProviderUsable }), isUsable: isProviderUsable, power: () => getPowerController()?.status() ?? null,
    step: (conversationId, since) => currentPlanStep(conversationId, since) ?? undefined,
    merge: async (projectId, what) => {
      const context = registry.getContext(projectId), env = need(projectId)
      if (!context) throw new Error('The project is not loaded.')
      return 'spec' in what ? specMergeView(env, what.spec, mergePortsFor(context.project, db)) : chainMergeView(env, what.chain, mergePortsFor(context.project, db))
    },
    async setBudget(projectId, spec, value) {
      const answer = await api.call('PUT', `/projects/${encodeURIComponent(projectId)}/tickets/${spec}/record/rules/budget`, { value })
      if (!answer.ok) throw new Error(`The limits of Spec ${spec} were not written (${answer.status}).`)
    },
    door: {
      launch: createScheduleLaunch({ api: item => createInternalApi({ port, caller: { kind: 'schedule', item } }), envOf: need }),
      goOnPastChecks: (projectId, spec) => { const env = envOf(projectId); if (env) finishWithoutChecks(env, spec, new Date().toISOString()) },
    },
    look: createLaunchCheck({
      context: projectId => registry.getContext(projectId), envOf, git: defaultGitRunner, exec: defaultExec, facts: rails.conversation, quotaResumeAt, isSignedOut,
      engineOf: (projectId, what) => {
        const env = envOf(projectId), conversationId = env && 'spec' in what ? readSpecRecord(env.projectHome, what.spec)?.conversationId : undefined
        return (conversationId ? mission(conversationId) : null) ?? builder(projectId, what)
      },
    }),
    changed: lists => broadcast({ type: 'desktop.schedule', lists: [...lists] } as WsMessage),
  })
  setScheduledWork(() => {
    const { waiting, marks } = host.schedule.forPerson(), hours = new Set(marks.map(({ projectId, what }) => `${projectId}/${'spec' in what ? what.spec : what.chain}`))
    return { waiting, hasHour: (projectId, what) => hours.has(`${projectId}/${'spec' in what ? what.spec : what.chain}`) }
  })
  return { ...host, router: createScheduleRouter(host.schedule) }
}
