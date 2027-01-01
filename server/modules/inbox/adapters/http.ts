import type { Router } from 'express'
import type { ProjectRegistry } from '../../../project-registry'
import { collectInbox } from '../application'
import type { ProjectInboxSource } from '../ports'
import { createProjectInboxSource } from './project-source'
import { sharedMissionCards } from './mission-source'
import { readScheduledWork } from './schedule-source'
import { mapInSlices, replay, settle } from '../../../util/event-loop-slices'
import { buildEnvOf } from '../../../project-router-tickets-build'
import { resolveProjectTicketsPath } from '../../../workspace-resolution'
import { getHarnessConversationFacts } from '../../harness/runtime/harness-hosts'
import { getAgentConversation } from '../../agents/runtime/agent-store'
import { GIT, isSignature } from '../../../delivery-failure'
import { listAdapters } from '../../../providers'
import { waitingOnLimit } from './spec-source'
import type { LimitWaiting } from '../domain'

/** What is typed to sign in, when that is enough. To deliver, only for GitHub: another server, and the key that signs, have their own way, and what git said is what tells it. */
const signInCommand = (of: string, said: string): string | undefined =>
  of === GIT ? (/github|gh auth/i.test(said) && !isSignature(said) ? 'gh auth login' : undefined) : listAdapters().find((adapter) => adapter.id === of)?.signInCommand

/**
 * One inbox source per registered project, each read through its own context,
 * database and Spec records.
 */
export function createInboxSources(registry: Pick<ProjectRegistry, 'listContexts'> & { desktopDb?: ProjectRegistry['desktopDb'] }, now?: () => number): ProjectInboxSource[] {
  const contexts = registry.listContexts()
  // Mission cards live in the app database: one read serves every project of this request (reading it
  // once per project scanned the same messages again for each), and each source gets only its own cards.
  const missionCards = registry.desktopDb
    ? sharedMissionCards(registry.desktopDb, contexts.map((ctx) => ({ id: ctx.project.id, name: ctx.project.name })))
    : null
  const desktopDb = registry.desktopDb
  const isAway = (conversationId: string): boolean => { const mission = getAgentConversation(desktopDb!, conversationId); return !mission || !!mission.deleted_at || !!mission.archivedAt || !!mission.elsewhere }
  const specs = desktopDb ? contexts.map((ctx) => ({ project: ctx.project, env: buildEnvOf(ctx, resolveProjectTicketsPath({ slug: ctx.project.slug, path: ctx.project.path }), desktopDb), facts: getHarnessConversationFacts(), isAway, signInCommand })) : null
  // What waits behind an app-wide limit, every project's: read only when such a limit is spent.
  const appWaiting = specs ? (): LimitWaiting => specs.reduce((sum, handle) => {
    try { const one = waitingOnLimit(handle); return { rails: sum.rails + one.rails, chains: sum.chains + one.chains } } catch { return sum }
  }, { rails: 0, chains: 0 }) : undefined
  const scheduled = readScheduledWork()
  // An app-wide limit belongs to no project: the first project speaks for it so it appears once.
  return contexts.map((ctx, index) => createProjectInboxSource({
    project: { id: ctx.project.id, name: ctx.project.name },
    db: ctx.db,
    ...(specs ? { specs: specs[index]! } : {}),
    ...(appWaiting && index === 0 ? { appWaiting } : {}),
    ...(scheduled ? { scheduled } : {}),
    caps: () => (ctx.budgetCaps?.() ?? []).filter((cap) => cap.scope === 'project' || index === 0),
    ...(missionCards ? { missionCards: (nowMs: number) => missionCards(ctx.project.id, nowMs) } : {}),
  }, now))
}

/**
 * Read every source once, a project at a time, giving the event loop a turn
 * between slices. The returned sources replay what was read (or the failure,
 * which `collectInbox` isolates), so the projection itself stays synchronous.
 */
async function readInboxSourcesInSlices(sources: readonly ProjectInboxSource[]): Promise<ProjectInboxSource[]> {
  return mapInSlices(sources, (source) => {
    const result = settle(() => source.collect())
    return { projectId: source.projectId, projectName: source.projectName, collect: () => replay(result) }
  })
}

/**
 * GET /api/inbox — the "Needs you" read-model across projects. Nothing is
 * cached or shared between projects, and the response is a pure projection.
 */
export function registerInboxRoutes(router: Router, registry: ProjectRegistry): void {
  router.get('/inbox', (_req, res, next) => {
    registry.withSpendSnapshot(async () => {
      res.json(collectInbox(await readInboxSourcesInSlices(createInboxSources(registry))))
    }).catch(next)
  })
}
